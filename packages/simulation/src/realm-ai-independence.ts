import { landUnitCanFight } from './battle';
import { agreementAvailability, diplomaticStatus, independenceAvailability, relationship, treatyPartner, vassalageBetween } from './diplomacy';
import type { NegotiationTerm, RealmVassalage } from './diplomacy';
import { commodityPrices } from './realm-commerce';
import { provinceCommodities } from './realm-development';
import type { ProvinceStock } from './realm-development';
import { priceRelease, realmAidNeeds } from './realm-diplomatic-aid';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { realmRulerProfile } from './realm-dynasty';
import { realmFaction } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmState } from './realm-model';
import type { NegotiationPressure } from './realm-negotiation';

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function recentlyIndependent(state: RealmState, a: number, b: number, rounds = 3): boolean {
  const { history } = state.diplomacy;
  for (let i = history.length - 1; i >= 0; i--) {
    const { round, kind, from, to } = history[i];
    if (state.round - round >= rounds) break;
    if ((kind === 'independence-recognized' || kind === 'vassalage-released')
      && (from === a && to === b || from === b && to === a)) return true;
  }
  return false;
}

// Evaluate both sides' decisions from their own intelligence. An empty map
// means uncertainty, not an undefended capital. Reports lose value with age.
function assess(state: RealmState, actor: number, relation: RealmVassalage, pressure: NegotiationPressure) {
  const subject = relation.vassal === actor;
  const other = subject ? relation.suzerain : relation.vassal;
  const house = realmFaction(state, actor)!;
  const ruler = realmRulerProfile(state, actor);
  const needs = realmAidNeeds(state, actor);
  const { deficit, surplus, goldReserve } = needs;
  const besieged = state.cities.some(city => city.owner === actor && city.siegeArmyId);
  const hunger = deficit.food > 0;
  const spare = house.gold - goldReserve;
  let mobile = 0;
  for (const army of state.armies) {
    if (army.faction !== actor || !realmArmyOnLand(army) || army.dispatch || army.siegeCityId || army.portBlockadeId) continue;
    for (const unit of army.units) if (landUnitCanFight(unit.kind)) mobile += unit.strength;
  }
  let wars = 0, common = false, distracted = 0, alliedCover = 0;
  for (const id of state.diplomacy.factionIds) {
    if (id === actor || id === other) continue;
    const fighting = diplomaticStatus(state.diplomacy, actor, id) === 'war';
    if (fighting) wars++;
    const report = realmDiplomaticIntel(state, actor, other, id);
    if (!report) continue;
    const weight = clamp(1 - (state.round - report.learnedRound) / 6, 0, 1) * (report.quality === 'full' ? 1 : 0.6);
    if (report.pair.treaties.some(t => t.kind === 'alliance' && (t.terminatesAfter ?? Infinity) >= state.round))
      alliedCover = Math.max(alliedCover, weight);
    if (report.pair.status !== 'war') continue;
    if (!fighting) distracted += weight;
    else if (weight > 0.3) common = true;
  }
  const visible = (state.seen[actor] ?? []).reduce((total, sighting) => sighting.owner === other
    && sighting.visible && sighting.kind === 'army' ? total + sighting.strength : total, 0);
  const front = pressure === 'ours' ? 11 : pressure === 'theirs' ? -16 : pressure === 'balanced' ? 0 : -5;
  const strain = 7 * wars + 14 * Number(besieged) + 8 * Number(hunger);
  const readiness = clamp((mobile - 300) / 40, -8, 8) + clamp((spare - 50) / 35, -6, 4)
    - clamp((visible - mobile) / 40, 0, 12) - strain;
  const confidence = readiness + front + Math.min(12, distracted * 8) - alliedCover * 9;
  const burden = (relation.tradeLevy ?? 0) * 0.4 + (subject ? Math.min(6, (house.ledger?.tradeLevyPaid ?? 0) / 2) : 0);
  const attitude = relationship(state.diplomacy, actor, other);
  const age = state.round - relation.sinceRound;
  return { subject, other, attitude, age, spare, surplus, needs, besieged, hunger, wars, common, campaigning: common || distracted > 0.3,
    mobile, confidence, burden, alliedCover, honor: ruler?.honor ?? 50, temperament: ruler?.temperament };
}

// Marginal value in negotiation points. The package scorer adds trust,
// temperament, credibility of a threat and the value of other terms once.
export function scoreRealmIndependence(state: RealmState, actor: number, other: number, pressure: NegotiationPressure): number {
  const relation = vassalageBetween(state.diplomacy, actor, other);
  if (!relation) return -Infinity;
  const { subject, confidence, burden, common } = assess(state, actor, relation, pressure);
  return subject ? clamp(32 + burden + confidence * 0.3 - (common ? 5 : 0), 17, 44)
    : clamp(-14 - burden * 0.55 - confidence * 0.7 + (common ? 4 : 0), -32, 15);
}

type IndependenceChoice = {
  action: Extract<RealmAction, { type: 'negotiate' | 'independence' | 'release-vassal' }>;
  value: number;
  urgent: boolean;
};

// Price a single shipment by our own surplus. The recipient's inventory is
// private, so let its council decide whether to accept or name another price.
function offerSupplies(surplus: ProvinceStock, from: number, to: number, price: number): NegotiationTerm | undefined {
  const [resource] = provinceCommodities.filter(item => surplus[item] * commodityPrices[item] >= price)
    .sort((a, b) => surplus[b] * commodityPrices[b] - surplus[a] * commodityPrices[a]);
  if (resource) return { kind: 'tribute', from, to, resource, gold: Math.ceil(price / commodityPrices[resource]), turns: 1 };
}

export function considerIndependence(state: RealmState, relation: RealmVassalage, pressure: NegotiationPressure,
  allowOffer: boolean): IndependenceChoice | undefined {
  const actor = state.turn;
  const { subject, other, attitude, age, spare, surplus, needs, besieged, hunger, wars, common, campaigning,
    mobile, confidence, burden, alliedCover, honor, temperament } = assess(state, actor, relation, pressure);
  if (age < 2) return;
  const canAsk = allowOffer && !state.diplomacy.history.some(h => h.from === actor && h.to === other && h.subject === 'independence'
    && h.round >= relation.sinceRound && state.round - h.round < 5);
  if (!subject) {
    // Honour service under arms, or defuse a revolt the crown cannot contain.
    const service = state.diplomacy.memories.some(m => m.from === actor && m.to === other && m.kind === 'help' && m.round >= relation.sinceRound);
    const reward = service && age >= 4 && attitude >= 30 && honor >= 65 && !burden && !wars;
    const overextended = pressure === 'theirs' && confidence < -23 - burden && (besieged || wars > 0)
      && !common && (attitude < 0 || !burden) && temperament !== 'hotheaded';
    if (reward || overextended) {
      return { action: { type: 'release-vassal', target: other }, value: overextended ? 37 : 27, urgent: false };
    }
    // Let the subject choose whether to rescue us. Do not assume it can pay or inspect its stock.
    const shortage = hunger || needs.goldGap >= 30 || (needs.urgent && needs.deficit[needs.urgent] >= 5);
    if (canAsk && shortage && (wars || besieged || hunger) && (!common || besieged) && confidence < 5) {
      const missing = clamp(19 + burden * 0.55 + confidence * 0.7 - attitude / 4, 12, 42);
      const terms: NegotiationTerm[] = [{ kind: 'independence', vassal: other, suzerain: actor },
        ...priceRelease(needs, other, actor, missing)];
      return { action: { type: 'negotiate', target: other, terms }, value: besieged || hunger ? 39 : 30, urgent: false };
    }
    return;
  }
  if (besieged || hunger || mobile < 150 || confidence < -10) return;
  const terms: NegotiationTerm[] = [{ kind: 'independence', vassal: actor, suzerain: other }];
  const refusal = state.diplomacy.memories.some(m => m.from === actor && m.to === other && m.kind === 'refusal'
    && m.subject === 'independence' && m.round >= relation.sinceRound && m.round < state.round);
  const bold = temperament === 'hotheaded' ? 6 : temperament === 'deceitful' ? 3 : 0;
  const grievance = Math.max(0, -attitude * 0.32) + burden + (refusal ? 9 : 0);
  const resolve = 5 + Math.min(12, age) + grievance + clamp(confidence, -10, 18) + bold;
  const mandate = independenceAvailability(state.diplomacy, actor, other);
  const breachCost = mandate.reason === 'confirm-breach' ? 9 + honor * 0.24 - bold : 0;
  const canFight = confidence >= 7 && mobile >= 275 && spare >= 20 && wars <= 1 && !common;
  if (canFight && grievance >= 18 && resolve >= 48 + breachCost
    && (refusal || attitude <= -50 || temperament === 'hotheaded')
    && independenceAvailability(state.diplomacy, actor, other, true).ok) {
    return { action: { type: 'independence', target: other, confirmBreach: true }, value: resolve, urgent: true };
  }

  // A refusal can make war more attractive on a later turn. It never
  // starts a war automatically or prompts another identical offer at once.
  if (!canAsk) return;
  if (canFight && pressure === 'ours' && grievance >= 10 && resolve >= 34 && (attitude < -12 || bold)) {
    return { action: { type: 'negotiate', target: other, intent: 'demand', terms }, value: resolve, urgent: false };
  }
  const friendship = attitude >= 25 && age >= 5;
  if (resolve + (friendship ? 8 : 0) < 20) return;
  // Only the other council can confirm whether a secret alliance precludes
  // our offer. It may counter with different terms instead.
  if (friendship && (common || attitude >= 40) && !alliedCover && state.diplomacy.factionIds.length >= 3
    && diplomaticStatus(state.diplomacy, actor, other) === 'peace' && !treatyPartner(state.diplomacy, actor, 'alliance')) {
    terms.push({ kind: 'treaty', treaty: 'alliance', duration: 6 });
  } else if (attitude >= 10 && agreementAvailability(state.diplomacy, actor, other, 'nonaggression').ok) {
    terms.push({ kind: 'treaty', treaty: 'nonaggression', duration: 5 });
  } else if (attitude < 10) {
    // Leave upkeep and one emergency levy untouched even if the next harvest fails.
    const price = Math.min(100, 65 + Math.ceil(burden * 2));
    const shipment = campaigning && offerSupplies(surplus, actor, other, price);
    if (shipment) terms.push(shipment);
    else if (spare >= 60) terms.push({ kind: 'tribute', from: actor, to: other, gold: Math.min(price, Math.floor(spare * 0.5)), turns: 1 });
  }
  return { action: { type: 'negotiate', target: other, terms }, value: clamp(resolve + (friendship ? 8 : 0), 25, 39), urgent: false };
}
