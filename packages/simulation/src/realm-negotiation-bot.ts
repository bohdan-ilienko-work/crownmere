import { diplomaticStatus, evaluateAgreement, relationship, warAvailability } from './diplomacy';
import type { NegotiationIntent, NegotiationOffer, NegotiationTerm } from './diplomacy';
import { scoreRealmIndependence } from './realm-ai-independence';
import { aidPaymentScore, priceRelease, realmAidNeeds } from './realm-diplomatic-aid';
import { quoteRealmHostage, realmRulerProfile } from './realm-dynasty';
import { realmFaction } from './realm-land';
import type { RealmState } from './realm-model';
import { respondRealmNegotiation } from './realm-negotiation-offers';
import {
  clamp, distance, failure, foreignActionConflict, knowsWar, MAX_NEGOTIATION_COUNTERS, militaryAidConflict,
  provinces, realmNegotiationPressure, resourceConflict, termSignature, tractableTerms, treatyConflict,
} from './realm-negotiation-terms';
import type {
  ForeignTerm, MilitaryAidTerm, RealmNegotiationDecision, RealmNegotiationTerms, Tribute,
} from './realm-negotiation-terms';
import { realmAgreementForecast } from './realm-turn';

export function scoreRealmForeignAction(state: RealmState, actor: number, other: number, term: ForeignTerm): number {
  const { action, target } = term;
  const attitude = relationship(state.diplomacy, actor, target);
  const trust = relationship(state.diplomacy, actor, other);
  const opinion = clamp(attitude / 3, -18, 18);
  const ownEnemy = diplomaticStatus(state.diplomacy, actor, target) === 'war';
  if (term.actor !== actor) {
    const trouble = ownEnemy ? 22 : attitude < -20 ? 10 : -9;
    if (action === 'declare-war') return trouble + 11 + clamp(trust / 8, -8, 8);
    if (action === 'break-alliance') return trouble + 6;
    return trouble * 0.65 + (action === 'revoke-passage' ? 4 : 0);
  }
  const otherFightsTarget = knowsWar(state, actor, other, target);
  const sharedEnemy = state.diplomacy.factionIds.some(enemy => ![actor, target].includes(enemy)
    && diplomaticStatus(state.diplomacy, actor, enemy) === 'war' && knowsWar(state, actor, target, enemy));
  if (action === 'declare-war') {
    const activeWars = state.diplomacy.factionIds.filter(enemy => diplomaticStatus(state.diplomacy, actor, enemy) === 'war').length;
    const pressure = realmNegotiationPressure(state, actor, target);
    const treasury = realmFaction(state, actor)?.gold ?? 0;
    return -40 - opinion - activeWars * 7 - (treasury < 90 ? 10 : 0)
      + (pressure === 'ours' ? 12 : pressure === 'theirs' ? -14 : 0) + (otherFightsTarget ? 13 : 0);
  }
  if (action === 'break-alliance') return -32 - opinion - (sharedEnemy ? 22 : 0) + (otherFightsTarget && trust >= 18 ? 9 : 0);
  if (action === 'end-trade') return -16 - opinion * 0.75 + (otherFightsTarget ? 4 : 0);
  const suspiciousGuests = (state.seen[actor] ?? []).some(record => record.visible && record.kind === 'army' && record.owner === target
    && state.cities.some(city => city.owner === actor && distance(provinces.get(city.id)!.gate, record.position) < 20));
  return -11 - opinion * 0.8 + (suspiciousGuests ? 12 : 0);
}

function militaryAidScore(state: RealmState, actor: number, other: number, term: MilitaryAidTerm): number {
  const trust = relationship(state.diplomacy, actor, other);
  const ownTownBesieged = (faction: number) => state.cities.some(city => city.owner === faction && city.siegeArmyId);
  if (term.to === actor) {
    const city = state.cities.find(({ id }) => id === term.cityId);
    const nearThreat = city && (state.seen[actor] ?? []).some(({ visible, owner, position }) =>
      visible && owner === term.enemy && distance(position, provinces.get(city.id)!.gate) <= 35);
    return 17 + (city?.siegeArmyId ? 21 : nearThreat ? 11 : 0) + clamp(trust / 6, -8, 8);
  }
  const sharedWar = diplomaticStatus(state.diplomacy, actor, term.enemy) === 'war';
  return -26 + (sharedWar ? 10 : -8) - (ownTownBesieged(actor) ? 19 : 0) + clamp(trust / 4, -12, 12);
}

export function scoreRealmNegotiation(state: RealmState, actor: number, other: number, terms: RealmNegotiationTerms, intent: NegotiationIntent = 'offer'): number {
  const pressure = realmNegotiationPressure(state, actor, other);
  const profile = realmRulerProfile(state, actor);
  const honor = clamp(profile?.honor ?? 50, 0, 100);
  const trust = relationship(state.diplomacy, actor, other);
  let needs: ReturnType<typeof realmAidNeeds> | undefined;
  const release = terms.find((term) => term.kind === 'independence');
  let score = 5 + clamp(trust / 4, -25, 25);
  for (const term of terms) {
    if (term.kind === 'independence') {
      score += scoreRealmIndependence(state, actor, other, pressure);
    } else if (term.kind === 'tribute') {
      needs ??= realmAidNeeds(state, actor);
      const value = aidPaymentScore(needs, term, term.to === actor, !!release);
      score += term.to === actor ? value : -value;
      if (term.resource && actor === term.from && term.gold > needs.surplus[term.resource] && release) score -= 20;
      if (release && actor === term.from && !term.resource) {
        const treasury = realmFaction(state, actor)!.gold;
        if (treasury - term.gold < needs.goldReserve) score -= 20;
        if (term.gold * term.turns > treasury) score -= 15;
      }
    } else if (term.kind === 'hostage') {
      score += term.from === actor ? -(22 + honor * 0.13 + term.turns * 2) : 14 + term.turns;
    } else if (term.kind === 'foreign-action') {
      score += scoreRealmForeignAction(state, actor, other, term);
    } else if (term.kind === 'military-aid') {
      score += militaryAidScore(state, actor, other, term);
    } else {
      const forecast = realmAgreementForecast(state, actor, other, term.treaty);
      const { interest, leaderPenalty } = evaluateAgreement(state.diplomacy, actor, other, term.treaty, forecast);
      if (term.treaty === 'passage' && term.grantor !== undefined) score += term.grantor === actor ? -10 - term.duration : Math.max(12, interest);
      else score += interest + leaderPenalty / 2;
      if (term.treaty === 'peace' || term.treaty === 'truce') score += pressure === 'theirs' ? 18 : pressure === 'ours' ? -8 : 0;
      if (release?.suzerain === actor) {
        if (term.treaty === 'alliance' && trust >= 10) score += Math.min(10, term.duration * 2);
        if (term.treaty === 'nonaggression') score += Math.min(6, term.duration * 1.5);
      }
    }
  }
  if (profile?.temperament === 'friendly') score += 5;
  if (profile?.temperament === 'honorable' && intent === 'offer') score += (honor - 50) / 10;
  if (profile?.temperament === 'deceitful' && terms.some((term) => term.kind === 'tribute' && term.to === actor)) score += 4;
  if (intent === 'demand') {
    const defiance = (profile?.temperament === 'hotheaded' ? 13 : 0) + honor / 10;
    score += (pressure === 'theirs' ? 33 : pressure === 'ours' ? -18 : pressure === 'balanced' ? -8 : -12) - defiance;
    if (pressure === 'theirs' && terms.some((term) => term.kind === 'foreign-action' || term.kind === 'military-aid')
      && !warAvailability(state.diplomacy, other, actor).ok) score -= 15;
  }
  return score;
}

function counterPackages(state: RealmState, proposal: NegotiationOffer): RealmNegotiationTerms[] {
  const actor = proposal.to;
  const other = proposal.from;
  const status = diplomaticStatus(state.diplomacy, actor, other);
  const treasury = realmFaction(state, actor)?.gold ?? 0;
  const needs = realmAidNeeds(state, actor);
  const pressure = realmNegotiationPressure(state, actor, other);
  const paying = Math.max(0, Math.min(pressure === 'theirs' ? 24 : 12, Math.floor(treasury * 0.25)));
  const peace: NegotiationTerm = { kind: 'treaty', treaty: 'peace', duration: 2 };
  const clean: NegotiationTerm[] = [];
  for (const term of proposal.terms) {
    if (term.kind === 'independence') {
      clean.push(term);
    } else if (term.kind === 'tribute') {
      const available = term.resource ? Math.min(pressure === 'theirs' ? 10 : 6, needs.surplus[term.resource]) : paying;
      if (term.from === actor && available === 0) continue;
      clean.push({ ...term, gold: term.from === actor ? Math.min(available, Math.max(1, Math.floor(term.gold / 2))) : term.gold,
        turns: Math.min(term.turns, 2) });
    } else if (term.kind === 'hostage') {
      // Withdraw a family claim from a counter if its member cannot be offered or the bot would have to part with them.
      if (term.from !== actor && !quoteRealmHostage(state, term.from, term.to, term.characterId)) clean.push({ ...term, turns: Math.min(term.turns, 2) });
    } else if (term.kind === 'foreign-action' || term.kind === 'military-aid') {
      clean.push(term);
    } else {
      const shortened = { ...term, duration: Math.min(term.duration, 3) };
      const needsPeace = status === 'war' && term.treaty !== 'peace' && term.treaty !== 'truce';
      if (!treatyConflict(state, actor, other, needsPeace ? [peace, shortened] : [shortened])) clean.push(shortened);
    }
  }
  if (status === 'war' && !clean.some((term) => term.kind === 'treaty' && (term.treaty === 'peace' || term.treaty === 'truce')))
    clean.unshift({ kind: 'treaty', treaty: 'truce', duration: 2 });
  const withoutCost = clean.filter((term) => term.kind !== 'tribute' || term.from !== actor);
  if (clean.some((term) => term.kind === 'foreign-action' || term.kind === 'military-aid')) {
    const guarantees = withoutCost.filter((term) => term.kind !== 'tribute');
    const missing = 10 - scoreRealmNegotiation(state, actor, other, guarantees);
    const price = missing > 0 && missing <= 58 ? priceRelease(needs, other, actor, missing) : [];
    return [clean, withoutCost, [...guarantees, ...price]];
  }
  const release = clean.find((term) => term.kind === 'independence');
  if (release) {
    // Keep the original guarantees when possible. Price the missing value, never peek at the other treasury.
    const guarantees = withoutCost.filter((term) => term.kind !== 'tribute');
    const offers: RealmNegotiationTerms[] = [clean];
    if (actor === release.suzerain) {
      for (const base of [guarantees, [release]]) {
        const deficit = 10 - scoreRealmNegotiation(state, actor, other, base);
        if (deficit <= 0) offers.push(base);
        else if (deficit <= 42) offers.push([...base, ...priceRelease(needs, other, actor, deficit)]);
      }
    } else {
      const gold = Math.min(Math.floor(treasury / 3), Math.max(0, treasury - 50));
      if (gold) offers.push([...guarantees, { kind: 'tribute', from: actor, to: other, gold, turns: 1 }]);
      offers.push(withoutCost);
    }
    return offers;
  }
  const truce = clean.some((term) => term.kind === 'treaty' && term.treaty === 'truce');
  const concession = withoutCost.filter((term) => term.kind === 'hostage' || term.kind === 'treaty'
    && (!truce || term.treaty === 'truce' || term.treaty === 'passage' || term.treaty === 'nonaggression'));
  const requested: Tribute = needs.deficit.food ? { kind: 'tribute', from: other, to: actor, gold: 8, turns: 2, resource: 'food' }
    : { kind: 'tribute', from: other, to: actor, gold: 24, turns: 2 };
  return [clean, withoutCost, [...concession, requested],
    [{ kind: 'treaty', treaty: status === 'war' ? 'truce' : 'nonaggression', duration: 2 }]];
}

function withinBotAidReserve(state: RealmState, actor: number, terms: RealmNegotiationTerms, intent: NegotiationIntent): boolean {
  if (intent !== 'offer' || terms.some(term => term.kind !== 'tribute' && (term.kind !== 'treaty' || term.treaty !== 'trade'))) return true;
  const outgoing = terms.filter((term): term is Tribute => term.kind === 'tribute' && term.from === actor);
  if (!outgoing.length) return true;
  const reserve = realmAidNeeds(state, actor);
  const gold = realmFaction(state, actor)!.gold - reserve.goldReserve;
  return outgoing.every(term => term.gold <= (term.resource ? reserve.surplus[term.resource] : gold));
}

export function resolveRealmBotNegotiation(state: RealmState, actor: number): RealmNegotiationDecision {
  const proposal = state.diplomacy.negotiation;
  if (!proposal || proposal.to !== actor || actor === state.player) return failure('This participant cannot decide for another.');
  const { from, terms, intent } = proposal;
  if (withinBotAidReserve(state, actor, terms, intent) && scoreRealmNegotiation(state, actor, from, terms, intent) >= 10) {
    const result = respondRealmNegotiation(state, actor, proposal.id, { kind: 'accept' });
    if (result.ok) return result;
  }
  if (proposal.exchange < MAX_NEGOTIATION_COUNTERS) {
    for (const alternative of counterPackages(state, proposal)) {
      if (termSignature(terms) === termSignature(alternative) || tractableTerms(actor, from, alternative, 'offer')
        || treatyConflict(state, actor, from, alternative) || resourceConflict(state, alternative, actor)
        || foreignActionConflict(state, actor, from, alternative, true) || militaryAidConflict(state, actor, from, alternative, true)
        || !withinBotAidReserve(state, actor, alternative, 'offer')
        || scoreRealmNegotiation(state, actor, from, alternative, 'offer') < 10) continue;
      return respondRealmNegotiation(state, actor, proposal.id, { kind: 'counter', terms: alternative });
    }
  }
  return respondRealmNegotiation(state, actor, proposal.id, { kind: 'reject' });
}
