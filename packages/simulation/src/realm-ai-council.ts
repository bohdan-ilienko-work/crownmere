import { FOREIGN_ACTIONS, agreementAvailability, diplomaticStatus, evaluateAgreement, evaluateAllianceCall, getDiplomaticPair, hasActiveCompact,
  relationship, treatyTerminationAvailability, vassalageAvailability, vassalageBetween, warAvailability } from './diplomacy';
import type { Agreement, DiplomaticPair, DiplomacyPending, ForeignAction, NegotiationTerm } from './diplomacy';
import { considerIndependence, recentlyIndependent } from './realm-ai-independence';
import { commodityPrices } from './realm-commerce';
import { provinceCommodities, provinceSpecialty, type ProvinceCommodity } from './realm-development';
import { aidPaymentScore, realmAidNeeds } from './realm-diplomatic-aid';
import { realmRulerProfile } from './realm-dynasty';
import type { RealmCityIntel } from './realm-intel';
import { realmFaction } from './realm-land';
import type { RealmAction, RealmState } from './realm-model';
import { realmForeignActionOptions, realmMilitaryAidOptions, realmNegotiationFood, realmNegotiationPressure,
  scoreRealmForeignAction, scoreRealmNegotiation } from './realm-negotiation';
import { realmAgreementForecast, realmKnownCommonEnemy } from './realm-turn';

type CityIntel = Record<string, RealmCityIntel>;
type CouncilAction = Extract<RealmAction, { type: 'negotiate' | 'terminate-treaty' | 'independence' | 'release-vassal' | 'propose-vassalage' | 'war' }>;
interface CouncilChoice { action: CouncilAction; value: number; urgent: boolean }
type Payment = Extract<NegotiationTerm, { kind: 'tribute' }>;
type AidNeeds = ReturnType<typeof realmAidNeeds>;
interface EconomicShortage { resource?: ProvinceCommodity; amount: number; priority: number }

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

function economicShortages(state: RealmState, actor: number, needs: AidNeeds): EconomicShortage[] {
  if (state.tutorial || state.round < 2) return [];
  const expected = new Map<ProvinceCommodity | undefined, number>();
  for (const compact of state.diplomacy.compacts ?? []) {
    if (compact.status !== 'active') continue;
    for (const installment of compact.tribute) {
      const term = compact.terms[installment.index];
      if (installment.remaining > 0 && term?.kind === 'tribute' && term.to === actor)
        expected.set(term.resource, (expected.get(term.resource) ?? 0) + term.gold);
    }
  }
  const shortages: EconomicShortage[] = [];
  const goldGap = needs.goldGap - (expected.get(undefined) ?? 0);
  if (goldGap >= 24) {
    shortages.push({ amount: clamp(Math.ceil(goldGap / 2), 16, 48), priority: 12 + Math.min(19, goldGap * 0.26) });
  }
  for (const resource of provinceCommodities) {
    const gap = needs.deficit[resource] - (expected.get(resource) ?? 0);
    if (gap < (resource === 'food' ? 6 : 4)) continue;
    const priority = resource === 'food' ? 24 + Math.min(10, gap * 0.45) : 11 + Math.min(15, gap * commodityPrices[resource] / 4);
    shortages.push({ resource, amount: clamp(Math.ceil(gap), 4, resource === 'food' ? 14 : 10), priority });
  }
  return shortages.sort((a, b) => b.priority - a.priority);
}

function economicAidPackage(state: RealmState, actor: number, partner: number, shortage: EconomicShortage,
  needs: AidNeeds, trust: number, commonEnemy: boolean): NegotiationTerm[] | undefined {
  const { resource, amount } = shortage;
  const request: Payment = { kind: 'tribute', from: partner, to: actor, gold: amount, turns: 1, ...(resource ? { resource } : {}) };
  const treasury = realmFaction(state, actor)!;
  const value = amount * (resource ? commodityPrices[resource] : 1);
  const candidates: Payment[] = [];
  const gold = Math.ceil(value * 0.85);
  if (resource && treasury.gold - needs.goldReserve >= gold) candidates.push({ kind: 'tribute', from: actor, to: partner, gold, turns: 1 });
  for (const supplied of provinceCommodities) {
    if (supplied === resource) continue;
    const quantity = Math.ceil(value * (resource ? 0.85 : 1.1) / commodityPrices[supplied]);
    if (quantity <= Math.floor(needs.surplus[supplied] * 0.65)) candidates.push({
      kind: 'tribute', from: actor, to: partner, resource: supplied, gold: quantity, turns: 1,
    });
  }
  const payoff = aidPaymentScore(needs, request, true, true);
  const cost = (payment: Payment) => aidPaymentScore(needs, payment, false, false);
  const payment = candidates.sort((a, b) => cost(a) - cost(b))[0];
  if (payment && payoff > cost(payment)) return [request, payment];

  if (agreementAvailability(state.diplomacy, actor, partner, 'trade').ok) {
    const { openPorts } = realmAgreementForecast(state, actor, partner, 'trade');
    if (openPorts?.[actor] && openPorts[partner]) return [request, { kind: 'treaty', treaty: 'trade', duration: 3 }];
  }
  if (trust >= 36 || commonEnemy && trust >= 23) return [request];
}

export function chooseRealmBotCouncil(state: RealmState, intel: CityIntel): CouncilChoice | undefined {
  const actor = state.turn;
  const ruler = realmRulerProfile(state, actor);
  const treasury = realmFaction(state, actor)!;
  const food = realmNegotiationFood(state, actor);
  const aidNeeds = realmAidNeeds(state, actor);
  const shortages = economicShortages(state, actor, aidNeeds);
  const solicitedRecently = state.diplomacy.history.some(({ kind, from, round }) =>
    from === actor && state.round - round < 2 && (kind === 'package-offer' || kind === 'package-demand'));
  const ownSiege = state.cities.some(({ owner, siegeArmyId }) => owner === actor && siegeArmyId);
  const ordinarySlot = (state.round + actor) % 2 === 0;
  const enemies = state.diplomacy.factionIds.filter((id) => diplomaticStatus(state.diplomacy, actor, id) === 'war');
  let best: CouncilChoice | undefined;
  function offer(target: number, terms: NegotiationTerm[], value: number, urgent = false, demand = false) {
    if (value < 13 || (best && best.value >= value)) return;
    best = { action: { type: 'negotiate', target, terms, ...(demand ? { intent: 'demand' } : {}) }, value, urgent };
  }
  const prices: Record<ForeignAction, number> = { 'declare-war': 100, 'break-alliance': 76, 'end-trade': 46, 'revoke-passage': 34 };

  for (const target of state.diplomacy.factionIds) {
    if (target === actor || realmFaction(state, target)?.eliminated) continue;
    const pair = getDiplomaticPair(state.diplomacy, actor, target);
    if (!pair) continue;
    const trust = relationship(state.diplomacy, actor, target);
    const seenForce = (state.seen[actor] ?? []).some(({ visible, owner, kind }) => visible && owner === target && kind === 'army');
    const alliedInterest = realmKnownCommonEnemy(state, actor, actor, target);
    const knownPlaces = Object.values(intel).filter(({ owner }) => owner === target).length;
    const relation = vassalageBetween(state.diplomacy, actor, target);
    const pressure = seenForce || relation ? realmNegotiationPressure(state, actor, target) : 'unknown';
    const tradeGrievance = state.diplomacy.memories.some(({ from, to, kind, round }) =>
      from === actor && to === target && kind === 'trade-interception' && state.round - round <= 2);
    if (tradeGrievance && trust < -25 && enemies.length === 0 && !ownSiege && treasury.gold >= 80
      && !recentlyIndependent(state, actor, target) && warAvailability(state.diplomacy, actor, target).ok) {
      const observedFleet = (state.seen[actor] ?? []).filter(({ visible, owner, kind }) => visible && owner === target && kind === 'fleet')
        .reduce((total, { strength }) => total + strength, 0);
      const ownFleet = state.fleets.filter(({ faction, held }) => faction === actor && !held).flatMap(({ ships }) => ships)
        .reduce((total, { condition }) => total + condition, 0);
      if (pressure === 'ours' || observedFleet > 0 && ownFleet >= observedFleet * 1.25) {
        return { action: { type: 'war', target }, value: 38, urgent: true };
      }
    }
    if (relation && pair.status !== 'war') {
      const independence = considerIndependence(state, relation, pressure, canOpenCouncil(state, pair, target, false));
      if (independence?.urgent) return independence;
      if (independence) {
        if (!best || best.value < independence.value) best = independence;
        continue;
      }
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
    if (!ordinarySlot || !canOpenCouncil(state, pair, target, false)) continue;

    if (!solicitedRecently && shortages.length && knownPlaces > 0 && trust >= 8) {
      const specialties = new Set(Object.entries(intel).flatMap(([cityId, entry]) =>
        entry.owner === target && (entry.status === 'live' || entry.status === 'remembered' && entry.age <= 4)
          ? [provinceSpecialty(cityId).commodity] : []));
      for (const shortage of shortages) {
        const producer = shortage.resource !== undefined && specialties.has(shortage.resource);
        if (shortage.resource && !producer && trust < 24 && !alliedInterest) continue;
        const terms = economicAidPackage(state, actor, target, shortage, aidNeeds, trust, alliedInterest);
        if (!terms) continue;
        const urgent = ownSiege && (!shortage.resource || shortage.resource === 'food');
        offer(target, terms, shortage.priority + Number(producer) * 5 + clamp(trust / 7, 0, 8)
          + Number(alliedInterest) * 3 + Number(urgent) * 5, urgent);
      }
    }
    if (pair.status !== 'peace') continue;

    if (state.round >= 3 && enemies.length) {
      const coercion = state.round >= 4 && pressure === 'ours' && trust < 15 && enemies.length <= 1
        && (ruler?.temperament === 'hotheaded' || ruler?.temperament === 'deceitful')
        && warAvailability(state.diplomacy, actor, target).ok;
      const besiegedAid = realmMilitaryAidOptions(state, actor, target, target).find(({ enemy, cityId }) =>
        enemies.includes(enemy) && state.cities.some(city => city.id === cityId && city.siegeArmyId
          && state.armies.some(army => army.id === city.siegeArmyId && army.faction === enemy)));
      if (besiegedAid && !state.landAidPledges?.some(({ beneficiary, cityId, expiresRound }) =>
        beneficiary === actor && cityId === besiegedAid.cityId && expiresRound >= state.round)) {
        const request: NegotiationTerm = { kind: 'military-aid', from: target, to: actor, ...besiegedAid };
        if (coercion) offer(target, [request], 49, true, true);
        else if (treasury.gold >= 115 && trust >= 6) offer(target, [request,
          { kind: 'tribute', from: actor, to: target, gold: 46, turns: 1 }], 47 + clamp(trust / 8, 0, 7), true);
        else if (trust >= 35) offer(target, [request], 44, true);
      }

      for (const action of FOREIGN_ACTIONS) {
        for (const enemy of realmForeignActionOptions(state, actor, target, target, action)) {
          if (!enemies.includes(enemy)) continue;
          const request = { kind: 'foreign-action', actor: target, target: enemy, action } as const;
          const value = scoreRealmForeignAction(state, actor, target, request);
          const urgent = ownSiege && (action === 'declare-war' || action === 'break-alliance');
          if (coercion && (urgent || action === 'break-alliance' || action === 'revoke-passage')) {
            offer(target, [request], value + 10 + Number(urgent) * 9, urgent, true);
            continue;
          }
          const price = prices[action];
          if (treasury.gold < price + 65 || trust < (action === 'break-alliance' ? 2 : 8)) continue;
          offer(target, [request, { kind: 'tribute', from: actor, to: target, gold: price, turns: 1 }],
            value + Number(urgent) * 10 + clamp(trust / 6, 0, 8) - price * 0.045, urgent);
        }
      }
    }

    if (state.campaignStart && state.round >= 3 && knownPlaces > 0 && !relation && !recentlyIndependent(state, actor, target, 8)) {
      const as = pressure === 'theirs' && trust >= 18 && enemies.length > 0 ? 'vassal'
        : pressure === 'ours' && trust >= 20 && knownPlaces <= 3 ? 'suzerain' : undefined;
      if (as && vassalageAvailability(state.diplomacy, as === 'suzerain' ? actor : target, as === 'vassal' ? actor : target).ok
        && (!best || best.value < 28)) best = { action: { type: 'propose-vassalage', target, as }, value: 28, urgent: false };
    }

    if (state.round >= 4 && pressure === 'ours' && !relation && !recentlyIndependent(state, actor, target)
      && !pair.treaties.length && !hasActiveCompact(state.diplomacy, actor, target)
      && (ruler?.temperament === 'deceitful' || ruler?.temperament === 'hotheaded') && trust < 19 && enemies.length <= 1) {
      const demand: NegotiationTerm = food.shortage
        ? { kind: 'tribute', from: target, to: actor, gold: clamp(food.need, 6, 12), turns: 2, resource: 'food' }
        : { kind: 'tribute', from: target, to: actor, gold: treasury.gold < 100 ? 16 : 22, turns: 2 };
      offer(target, [demand], 30 - trust / 9, false, true);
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
  if (recentlyIndependent(state, from, to, 8)) return false;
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
