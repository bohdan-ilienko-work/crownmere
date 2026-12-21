import { agreementAvailability, diplomaticStatus, evaluateAgreement, evaluateAllianceCall, getDiplomaticPair, hasActiveCompact,
  relationship, treatyTerminationAvailability, vassalageAvailability, warAvailability } from './diplomacy';
import type { Agreement, DiplomaticPair, DiplomacyPending, NegotiationTerm } from './diplomacy';
import { realmRulerProfile } from './realm-dynasty';
import type { RealmCityIntel } from './realm-intel';
import { realmFaction } from './realm-land';
import type { RealmAction, RealmState } from './realm-model';
import { realmNegotiationFood, realmNegotiationPressure, scoreRealmNegotiation } from './realm-negotiation';
import { realmAgreementForecast, realmIndependenceForecast, realmKnownCommonEnemy } from './realm-turn';

type CityIntel = Record<string, RealmCityIntel>;
type CouncilAction = Extract<RealmAction, { type: 'negotiate' | 'terminate-treaty' | 'independence' | 'propose-vassalage' | 'war' }>;
interface CouncilChoice { action: CouncilAction; value: number; urgent: boolean }

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function canOpenCouncil(state: RealmState, pair: DiplomaticPair, target: number, urgent: boolean): boolean {
  if (pair.offeredRound !== undefined && state.round - pair.offeredRound < (urgent ? 2 : 3)) return false;
  if (target !== state.player) return true;
  // Incoming replies to the player belong to their existing exchange and never use this limit.
  return !state.diplomacy.history.some(({ kind, round, from, to }) => (kind === 'package-offer' || kind === 'package-demand')
    && from !== state.player && to === state.player && state.round - round < (urgent ? 1 : 2));
}

function evaluateWithdrawal(state: RealmState, actor: number, target: number, pair: DiplomaticPair, trust: number, threatened: boolean): CouncilChoice | undefined {
  if (pair.status !== 'peace' || trust > -15) return;
  const ruler = realmRulerProfile(state, actor);
  for (const { kind, signedRound } of pair.treaties) {
    if (state.round - signedRound < 2 || !treatyTerminationAvailability(state.diplomacy, actor, target, kind).ok) continue;
    if (kind === 'alliance' && realmKnownCommonEnemy(state, actor, actor, target) && trust > -45) continue;
    if (kind === 'trade' && trust > -30) continue;
    const willing = (kind === 'passage' && threatened) || trust < (ruler?.temperament === 'hotheaded' ? -23 : -32);
    if (willing) return { action: { type: 'terminate-treaty', target, treaty: kind }, value: 24 + Math.min(20, -trust / 3), urgent: threatened };
  }
}

export function chooseRealmBotCouncil(state: RealmState, intel: CityIntel): CouncilChoice | undefined {
  const actor = state.turn;
  const ruler = realmRulerProfile(state, actor);
  const treasury = realmFaction(state, actor)!;
  const food = realmNegotiationFood(state, actor);
  const ownSiege = state.cities.some(({ owner, siegeArmyId }) => owner === actor && siegeArmyId);
  const ordinarySlot = (state.round + actor) % 2 === 0;
  const enemies = state.diplomacy.factionIds.filter((id) => diplomaticStatus(state.diplomacy, actor, id) === 'war');
  let best: CouncilChoice | undefined;
  function offer(target: number, terms: NegotiationTerm[], value: number, urgent = false, demand = false) {
    if (value < 13 || (best && best.value >= value)) return;
    best = { action: { type: 'negotiate', target, terms, ...(demand ? { intent: 'demand' } : {}) }, value, urgent };
  }

  for (const target of state.diplomacy.factionIds) {
    if (target === actor || realmFaction(state, target)?.eliminated) continue;
    const pair = getDiplomaticPair(state.diplomacy, actor, target);
    if (!pair) continue;
    const trust = relationship(state.diplomacy, actor, target);
    const seenForce = (state.seen[actor] ?? []).some(({ visible, owner, kind }) => visible && owner === target && kind === 'army');
    const alliedInterest = realmKnownCommonEnemy(state, actor, actor, target);
    const knownPlaces = Object.values(intel).filter(({ owner }) => owner === target).length;
    const pressure = seenForce ? realmNegotiationPressure(state, actor, target) : 'unknown';
    const tradeGrievance = state.diplomacy.memories.some(({ from, to, kind, round }) =>
      from === actor && to === target && kind === 'trade-interception' && state.round - round <= 2);
    if (tradeGrievance && trust < -25 && enemies.length === 0 && !ownSiege && treasury.gold >= 80
      && warAvailability(state.diplomacy, actor, target).ok) {
      const observedFleet = (state.seen[actor] ?? []).filter(({ visible, owner, kind }) => visible && owner === target && kind === 'fleet')
        .reduce((total, { strength }) => total + strength, 0);
      const ownFleet = state.fleets.filter(({ faction, held }) => faction === actor && !held).flatMap(({ ships }) => ships)
        .reduce((total, { condition }) => total + condition, 0);
      if (pressure === 'ours' || observedFleet > 0 && ownFleet >= observedFleet * 1.25) {
        return { action: { type: 'war', target }, value: 38, urgent: true };
      }
    }
    const independence = realmIndependenceForecast(state, actor, target, true);
    if (independence.ok && !enemies.length && (trust < -32 || ruler?.temperament === 'hotheaded')
      && (pressure === 'ours' || pressure === 'balanced' || (state.round >= 3 && pressure !== 'theirs' && treasury.gold >= 130))) {
      return { action: { type: 'independence', target, confirmBreach: true }, value: 44, urgent: true };
    }
    const note = evaluateWithdrawal(state, actor, target, pair, trust, pressure === 'theirs');
    if (note && (!best || note.value > best.value)) best = note;

    if (pair.status === 'war') {
      const recentDeclaration = state.diplomacy.history.some(({ kind, round, from, to }) => kind === 'war' && round === state.round
        && (from === actor && to === target || from === target && to === actor));
      if (recentDeclaration) continue;
      const loss = realmAgreementForecast(state, actor, target, 'peace').recentLoss;
      const siege = ownSiege && realmAgreementForecast(state, actor, target, 'truce').underSiege;
      const urgent = Boolean(loss || siege || pressure === 'theirs' && enemies.length > 1);
      if (!canOpenCouncil(state, pair, target, urgent) || (!urgent && !ordinarySlot)) continue;
      const exhausted = enemies.length >= 2 && treasury.gold < 85;
      const treaty = loss && !siege && enemies.length > 1 ? 'peace' : 'truce';
      const value = (siege ? 43 : loss ? 29 : exhausted ? 24 : 0) + (pressure === 'theirs' ? 13 : pressure === 'ours' ? -13 : 0)
        + Number(enemies.length > 1) * 7 + clamp(trust / 8, -8, 8);
      const terms: NegotiationTerm[] = [{ kind: 'treaty', treaty, duration: treaty === 'peace' ? 4 : 3 }];
      if (siege && treasury.gold < 125 && food.surplus >= 8) {
        terms.push({ kind: 'tribute', from: actor, to: target, gold: 8, turns: 2, resource: 'food' });
      } else if (siege && treasury.gold >= 105) terms.push({ kind: 'tribute', from: actor, to: target, gold: 12, turns: 2 });
      offer(target, terms, value, urgent);
      continue;
    }
    if (pair.status !== 'peace' || !ordinarySlot || !canOpenCouncil(state, pair, target, false)) continue;

    if (state.campaignStart && state.round >= 3 && knownPlaces > 0) {
      const as = pressure === 'theirs' && trust >= 18 && enemies.length > 0 ? 'vassal'
        : pressure === 'ours' && trust >= 20 && knownPlaces <= 3 ? 'suzerain' : undefined;
      if (as && vassalageAvailability(state.diplomacy, as === 'suzerain' ? actor : target, as === 'vassal' ? actor : target).ok
        && (!best || best.value < 28)) best = { action: { type: 'propose-vassalage', target, as }, value: 28, urgent: false };
    }

    if (state.round >= 4 && pressure === 'ours' && !pair.treaties.length && !hasActiveCompact(state.diplomacy, actor, target)
      && (ruler?.temperament === 'deceitful' || ruler?.temperament === 'hotheaded') && trust < 19 && enemies.length <= 1) {
      const demand: NegotiationTerm = food.shortage
        ? { kind: 'tribute', from: target, to: actor, gold: clamp(food.need, 6, 12), turns: 2, resource: 'food' }
        : { kind: 'tribute', from: target, to: actor, gold: treasury.gold < 100 ? 16 : 22, turns: 2 };
      offer(target, [demand], 30 - trust / 9, false, true);
    }

    if (food.shortage && treasury.gold >= 60 && knownPlaces > 0 && trust >= 8 && !hasActiveCompact(state.diplomacy, actor, target)) {
      const quantity = clamp(food.need, 6, 12);
      offer(target, [{ kind: 'tribute', from: target, to: actor, resource: 'food', gold: quantity, turns: 2 },
        { kind: 'tribute', from: actor, to: target, gold: quantity * 2, turns: 2 }], 25 + clamp(trust / 7, 0, 7));
    }

    if (alliedInterest && agreementAvailability(state.diplomacy, actor, target, 'alliance').ok) {
      offer(target, [{ kind: 'treaty', treaty: 'alliance', duration: 6 }],
        27 + clamp(trust / 5, -12, 12) + (ownSiege ? 5 : 0) - (knownPlaces >= 10 ? 22 : 0));
    }
    if (agreementAvailability(state.diplomacy, actor, target, 'trade').ok && (knownPlaces || alliedInterest)) {
      const forecast = realmAgreementForecast(state, actor, target, 'trade');
      if (forecast.openPorts?.[actor] && forecast.openPorts[target]) {
        offer(target, [{ kind: 'treaty', treaty: 'trade', duration: 6 }], evaluateAgreement(state.diplomacy, actor, target, 'trade', forecast).score + 7);
      }
    }
    if (enemies.length && knownPlaces && treasury.gold >= 65 && agreementAvailability(state.diplomacy, actor, target, 'passage').ok
      && realmAgreementForecast(state, actor, target, 'passage').shorterRoute) {
      offer(target, [{ kind: 'treaty', treaty: 'passage', duration: 4, grantor: target },
        { kind: 'tribute', from: actor, to: target, gold: 15, turns: 2 }], 22 + clamp(trust / 5, -8, 8));
    }
    if (agreementAvailability(state.diplomacy, actor, target, 'nonaggression').ok && knownPlaces && (seenForce || alliedInterest || trust >= 12)) {
      offer(target, [{ kind: 'treaty', treaty: 'nonaggression', duration: 5 }],
        9 + (enemies.length ? 6 : 0) + (pressure === 'theirs' ? 8 : 0) + clamp(trust / 4, -10, 12));
    }
  }
  return best;
}

export function acceptRealmBotVassalage(state: RealmState, proposal: Extract<DiplomacyPending, { kind: 'vassalage' }>): boolean {
  const { from, to, suzerain } = proposal;
  const attitude = relationship(state.diplomacy, to, from);
  const pressure = realmNegotiationPressure(state, to, from);
  if (to === suzerain) return attitude >= -12 && pressure !== 'theirs';
  const threat = state.diplomacy.factionIds.some((enemy) => enemy !== from && diplomaticStatus(state.diplomacy, to, enemy) === 'war');
  return attitude >= 14 && pressure === 'theirs' && (threat || attitude >= 34);
}

export function evaluateRealmWarCost(state: RealmState, actor: number, target: number): { breach: boolean; cost: number } {
  const breach = warAvailability(state.diplomacy, actor, target).reason === 'confirm-breach';
  if (state.tutorial) return { breach, cost: breach ? 25 : 10 };
  const trust = relationship(state.diplomacy, actor, target);
  if (!breach) return { breach, cost: 10 + clamp(trust / 9, -6, 9) };
  const ruler = realmRulerProfile(state, actor);
  const alliance = getDiplomaticPair(state.diplomacy, actor, target)?.treaties.some(({ kind }) => kind === 'alliance');
  const attitude = ruler?.temperament === 'deceitful' ? -8 : ruler?.temperament === 'hotheaded' ? -4 : ruler?.temperament === 'honorable' ? 8 : 3;
  const cost = 15 + (ruler?.honor ?? 50) * 0.19 + attitude + (alliance ? 12 : 0) + clamp(trust / 6, -8, 12);
  return { breach, cost };
}

export function acceptRealmBotAgreement(state: RealmState, actor: number, other: number, treaty: Agreement): boolean {
  const basic = evaluateAgreement(state.diplomacy, actor, other, treaty, realmAgreementForecast(state, actor, other, treaty));
  if (state.tutorial) return basic.accepted;
  return !basic.unavailable && scoreRealmNegotiation(state, actor, other, [{ kind: 'treaty', treaty, duration: 4 }]) >= 10;
}

export function acceptRealmBotAllianceCall(state: RealmState, ally: number, defender: number, aggressor: number): boolean {
  const basic = evaluateAllianceCall(state.diplomacy, ally, defender, aggressor);
  if (state.tutorial) return basic.accepted;
  const ruler = realmRulerProfile(state, ally);
  const honor = (ruler?.honor ?? 50) / 5 - 8;
  const pressure = realmNegotiationPressure(state, ally, aggressor);
  const siege = state.cities.some(({ owner, siegeArmyId }) => owner === ally && siegeArmyId);
  const allianceCost = evaluateRealmWarCost(state, ally, aggressor);
  const wars = state.diplomacy.factionIds.filter((id) => diplomaticStatus(state.diplomacy, ally, id) === 'war').length;
  const score = basic.score + honor + (ruler?.temperament === 'deceitful' ? -10 : 4)
    + (pressure === 'theirs' ? -20 : pressure === 'ours' ? 9 : 0) - (siege ? 16 : 0) - wars * 7
    - (allianceCost.breach ? Math.max(0, allianceCost.cost - 25) : 0);
  return warAvailability(state.diplomacy, ally, aggressor, true).ok && score >= 0;
}
