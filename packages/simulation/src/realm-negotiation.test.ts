import { describe, expect, it } from 'vitest';
import { atlas } from './atlas';
import { advanceDiplomacy, canEnterLand, declareWar, getDiplomaticPair, hasTreaty, relationship, treatyPartner, warAvailability } from './diplomacy';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { initializeRealmDynasties, realmHostageCandidates, realmHostages, realmRulerProfile } from './realm-dynasty';
import type { RealmState } from './realm-model';
import {
  advanceRealmNegotiations, MAX_NEGOTIATION_COUNTERS, payRealmTributes, proposeRealmNegotiation, realmNegotiationPressure,
  realmForeignActionOptions, realmMilitaryAidOptions, realmNegotiationQuote, resolveRealmBotNegotiation, respondRealmNegotiation,
} from './realm-negotiation';
import type { NegotiationOffer, NegotiationTerm } from './realm-negotiation';
import { actRealm, realmDiplomacyActor } from './realm';
import { initializeRealm } from './realm-turn';

const realm = () => initializeRealm({ player: 1, opponents: [3, 4] });
const faction = (state: RealmState, id: number) => state.factions.find((faction) => faction.id === id)!;
const pending = (state: RealmState) => state.diplomacy.negotiation!;

function propose(state: RealmState, terms: NegotiationTerm[], intent?: NegotiationOffer['intent']) {
  expect(proposeRealmNegotiation(state, 1, 4, terms, intent)).toMatchObject({ ok: true, outcome: 'proposed' });
  return pending(state);
}

function round(state: RealmState, next: number) {
  state.round = next;
  advanceDiplomacy(state.diplomacy, next);
  advanceRealmNegotiations(state);
}

function learn(state: RealmState, viewer: number, a: number, b: number) {
  const source = structuredClone(realmDiplomaticIntel(state, a, a, b)!);
  const observers = (state.diplomaticIntel ??= { meetings: [], observers: {} }).observers;
  const observer = (observers[viewer] ??= { reports: {}, leads: [], results: [] });
  observer.reports[`${Math.min(a, b)}/${Math.max(a, b)}`] = { order: state.diplomacy.sequence, intel: { ...source, source: 'report' } };
}

describe('third-party package clauses', () => {
  it('starts a ratified war via the normal call and keeps an ultimatum idle until the recipient accepts', () => {
    const state = initializeRealm({ player: 1, opponents: [3, 4, 5] });
    getDiplomaticPair(state.diplomacy, 3, 5)!.treaties.push({ kind: 'alliance', signedRound: 1 });
    learn(state, 1, 4, 3);
    const clause = { kind: 'foreign-action', actor: 4, target: 3, action: 'declare-war' } as const;
    const refusal = propose(state, [clause], 'demand');
    expect(getDiplomaticPair(state.diplomacy, 4, 3)?.status).toBe('peace');
    expect(state.diplomacy.pending).toBeNull();
    expect(respondRealmNegotiation(state, 4, refusal.id, { kind: 'reject' }).outcome).toBe('rejected');
    expect(getDiplomaticPair(state.diplomacy, 4, 3)?.status).toBe('peace');

    round(state, 2);
    const accepted = propose(state, [clause], 'demand');
    expect(respondRealmNegotiation(state, 4, accepted.id, { kind: 'accept' })).toMatchObject({
      outcome: 'accepted', foreignActions: [{ war: { from: 4, to: 3 }, alliance: 'available' }],
    });
    expect(state.diplomacy.pending).toMatchObject({ kind: 'call', aggressor: 4, defender: 3, ally: 5 });
  });

  it.each([['end-trade', 'trade'], ['revoke-passage', 'passage'], ['break-alliance', 'alliance']] as const)
    ('schedules %s using the existing notice period', (action, treaty) => {
      const state = realm();
      getDiplomaticPair(state.diplomacy, 1, 3)!.treaties.push({ kind: treaty, signedRound: 1,
        ...(treaty === 'passage' ? { grantor: 1 } : {}) });
      const gold = faction(state, 1).gold;
      const offer = propose(state, [{ kind: 'foreign-action', actor: 1, target: 3, action },
        { kind: 'tribute', from: 4, to: 1, gold: 25, turns: 1 }]);
      expect(faction(state, 1).gold).toBe(gold);
      expect(respondRealmNegotiation(state, 4, offer.id, { kind: 'accept' })).toMatchObject({
        outcome: 'accepted', foreignActions: [{ termination: { from: 1, to: 3, treaty, effectiveRound: 3 } }],
      });
      expect(faction(state, 1).gold).toBe(gold + 25);
      round(state, 2);
      expect(hasTreaty(state.diplomacy, 1, 3, treaty, 2)).toBe(true);
      round(state, 3);
      expect(hasTreaty(state.diplomacy, 1, 3, treaty, 3)).toBe(false);
    });

  it('does not expose foreign treaties without intelligence or let the beneficiary revoke another ruler’s rights', () => {
    const state = realm();
    const pair = getDiplomaticPair(state.diplomacy, 4, 3)!;
    pair.treaties.push({ kind: 'trade', signedRound: 1 }, { kind: 'passage', signedRound: 1, grantor: 3 });
    expect(realmForeignActionOptions(state, 1, 4, 4, 'end-trade')).toEqual([]);
    learn(state, 1, 4, 3);
    expect(realmForeignActionOptions(state, 1, 4, 4, 'end-trade')).toEqual([3]);
    expect(realmForeignActionOptions(state, 1, 4, 4, 'revoke-passage')).toEqual([]);
    expect(realmForeignActionOptions(state, 1, 4, 4, 'declare-war')).toEqual([]);
  });

  it('rolls back payment and treaty if a promised third-party action becomes stale', () => {
    const state = realm();
    const third = getDiplomaticPair(state.diplomacy, 1, 3)!;
    third.treaties.push({ kind: 'trade', signedRound: 1 });
    const offer = propose(state, [
      { kind: 'foreign-action', actor: 1, target: 3, action: 'end-trade' },
      { kind: 'tribute', from: 4, to: 1, gold: 25, turns: 2 },
      { kind: 'treaty', treaty: 'trade', duration: 3 },
    ]);
    third.treaties = [];
    const before = structuredClone(state);
    expect(respondRealmNegotiation(state, 4, offer.id, { kind: 'accept' })).toMatchObject({ ok: false });
    expect(state).toEqual(before);
  });

  it('lets a bot counter by pricing the same third-party concession', () => {
    const state = realm();
    getDiplomaticPair(state.diplomacy, 4, 3)!.treaties.push({ kind: 'trade', signedRound: 1 });
    learn(state, 1, 4, 3);
    const term = { kind: 'foreign-action', actor: 4, target: 3, action: 'end-trade' } as const;
    propose(state, [term]);
    expect(resolveRealmBotNegotiation(state, 4)).toMatchObject({ outcome: 'countered' });
    expect(pending(state).terms).toEqual(expect.arrayContaining([term, expect.objectContaining({ kind: 'tribute', from: 1, to: 4 })]));
  });

  it('announces an accepted third-party declaration via the ordinary campaign effects', () => {
    const state = realm();
    const result = actRealm(state, { type: 'negotiate', target: 4, terms: [
      { kind: 'foreign-action', actor: 1, target: 3, action: 'declare-war' },
      { kind: 'tribute', from: 1, to: 4, gold: 70, turns: 1 },
    ] });
    expect(result.error).toBeUndefined();
    expect(getDiplomaticPair(result.state.diplomacy, 1, 3)?.status).toBe('war');
    expect(result.state.log).toContainEqual(expect.objectContaining({ type: 'diplomacy', faction: 1, visibleTo: [1, 3, 4],
      text: expect.stringContaining('declared war'), details: expect.stringContaining('under a negotiated agreement') }));
  });

  it('records a non-allied relief pledge, including when a package creates the common enemy', () => {
    const state = realm();
    expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
    learn(state, 1, 4, 3);
    const cityId = state.cities.find(({ owner }) => owner === 1)!.id;
    const aid = { kind: 'military-aid', from: 4, to: 1, enemy: 3, cityId } as const;
    const war = { kind: 'foreign-action', actor: 4, target: 3, action: 'declare-war' } as const;
    expect(realmMilitaryAidOptions(state, 1, 4, 4)).toEqual([]);
    expect(realmMilitaryAidOptions(state, 1, 4, 4, [war])).toContainEqual({ enemy: 3, cityId });
    const offer = propose(state, [aid, war, { kind: 'tribute', from: 1, to: 4, gold: 50, turns: 1 }]);
    expect(state.landAidPledges).toBeUndefined();
    expect(respondRealmNegotiation(state, 4, offer.id, { kind: 'accept' })).toMatchObject({ outcome: 'accepted' });
    expect(treatyPartner(state.diplomacy, 4, 'alliance')).toBeUndefined();
    expect(state.landAidPledges).toMatchObject([{ donor: 4, beneficiary: 1, enemy: 3, cityId, expiresRound: 5 }]);
    const restored = JSON.parse(JSON.stringify(state)) as RealmState;
    expect(restored.diplomacy.compacts?.at(-1)?.status).toBe('active');
    round(restored, 6);
    expect(restored.landAidPledges).toEqual([]);
    expect(restored.diplomacy.compacts?.at(-1)?.status).toBe('fulfilled');
  });
});

describe('negotiated packages', () => {
  it('ratifies a conditional treaty, exchange and installments together, then restores and expires each term', () => {
    const state = realm();
    const relative = realmHostageCandidates(state, 1)[0];
    const from = faction(state, 1).gold;
    const to = faction(state, 4).gold;
    const proposal = propose(state, [
      { kind: 'treaty', treaty: 'passage', duration: 4, grantor: 4 },
      { kind: 'tribute', from: 1, to: 4, gold: 13, turns: 3 },
      { kind: 'hostage', from: 1, to: 4, characterId: relative.id, turns: 2 },
    ]);
    expect(canEnterLand(state.diplomacy, 1, 4)).toBe(false);
    expect(faction(state, 1).gold).toBe(from);
    expect(realmHostages(state, 4)).toEqual([]);
    expect(respondRealmNegotiation(state, 4, proposal.id, { kind: 'accept' })).toMatchObject({ ok: true, outcome: 'accepted' });
    expect(canEnterLand(state.diplomacy, 1, 4)).toBe(true);
    expect(canEnterLand(state.diplomacy, 4, 1)).toBe(false);
    expect(faction(state, 1).gold).toBe(from - 13);
    expect(faction(state, 4).gold).toBe(to + 13);
    expect(realmHostages(state, 4)).toMatchObject([{ id: relative.id, holder: 4, releaseRound: 3 }]);
    expect(realmHostages(state, 3)).toEqual([]);
    expect(respondRealmNegotiation(state, 4, proposal.id, { kind: 'accept' }).ok).toBe(false);

    const restored = JSON.parse(JSON.stringify(state)) as RealmState;
    round(restored, 2);
    faction(restored, 1).turns++;
    expect(payRealmTributes(restored, 1)).toMatchObject([{ from: 1, to: 4, gold: 13, paid: true }]);
    expect(payRealmTributes(restored, 1)).toEqual([]);
    round(restored, 3);
    expect(realmHostages(restored, 4)).toEqual([]);
    expect(canEnterLand(restored.diplomacy, 1, 4)).toBe(true);
    faction(restored, 1).turns++;
    expect(payRealmTributes(restored, 1)).toMatchObject([{ paid: true }]);
    expect(faction(restored, 4).gold).toBe(to + 39);
    expect(restored.diplomacy.compacts![0].status).toBe('active');
    round(restored, 5);
    expect(canEnterLand(restored.diplomacy, 1, 4)).toBe(false);
    expect(restored.diplomacy.compacts![0].status).toBe('fulfilled');
  });

  it('does not partially sign a package if promised resources are unavailable on acceptance', () => {
    const state = realm();
    const badId = realmRulerProfile(state, 4)!.id;
    const proposal = propose(state, [
      { kind: 'treaty', treaty: 'passage', duration: 3 },
      { kind: 'tribute', from: 1, to: 4, gold: 8, turns: 2 },
      { kind: 'hostage', from: 4, to: 1, characterId: badId, turns: 2 },
    ]);
    const before = structuredClone(state);
    expect(respondRealmNegotiation(state, 4, proposal.id, { kind: 'accept' }).ok).toBe(false);
    expect(state).toEqual(before);
    expect(respondRealmNegotiation(state, 1, proposal.id, { kind: 'reject' }).ok).toBe(false);
    expect(respondRealmNegotiation(state, 4, proposal.id, { kind: 'reject' }).outcome).toBe('rejected');
  });

  it('defaults the connected clauses once when a payer runs out of gold', () => {
    const state = realm();
    const relative = realmHostageCandidates(state, 1)[0];
    const proposal = propose(state, [
      { kind: 'treaty', treaty: 'passage', duration: 5 },
      { kind: 'tribute', from: 1, to: 4, gold: 25, turns: 3 },
      { kind: 'hostage', from: 1, to: 4, characterId: relative.id, turns: 4 },
    ]);
    const honor = realmRulerProfile(state, 1)!.honor;
    expect(respondRealmNegotiation(state, 4, proposal.id, { kind: 'accept' }).ok).toBe(true);
    faction(state, 1).gold = 1;
    faction(state, 1).turns++;
    expect(payRealmTributes(state, 1)).toMatchObject([{ from: 1, to: 4, gold: 25, paid: false }]);
    expect(payRealmTributes(state, 1)).toEqual([]);
    expect(faction(state, 1).gold).toBe(1);
    expect(state.diplomacy.compacts![0].status).toBe('breached');
    expect(realmHostages(state, 4)).toEqual([]);
    expect(canEnterLand(state.diplomacy, 1, 4)).toBe(false);
    expect(relationship(state.diplomacy, 4, 1)).toBeLessThan(0);
    expect(realmRulerProfile(state, 1)!.honor).toBe(honor - 8);
    expect(state.diplomacy.history.filter(({ kind }) => kind === 'tribute-default')).toHaveLength(1);
  });

  it('lets a peace clause enable trade and sets a finite guarantee before ordinary peace', () => {
    const state = realm();
    expect(declareWar(state.diplomacy, 1, 4).ok).toBe(true);
    const proposal = propose(state, [{ kind: 'treaty', treaty: 'peace', duration: 2 }, { kind: 'treaty', treaty: 'trade', duration: 3 }]);
    expect(respondRealmNegotiation(state, 4, proposal.id, { kind: 'accept' })).toMatchObject({ peace: { from: 1, to: 4 } });
    expect(treatyPartner(state.diplomacy, 1, 'trade')).toBe(4);
    round(state, 2);
    expect(warAvailability(state.diplomacy, 1, 4, true).reason).toBe('war-protected');
    round(state, 3);
    expect(warAvailability(state.diplomacy, 1, 4, false).reason).toBe('confirm-breach');
    round(state, 4);
    expect(warAvailability(state.diplomacy, 1, 4).ok).toBe(true);
    expect(getDiplomaticPair(state.diplomacy, 1, 4)?.status).toBe('peace');
    expect(treatyPartner(state.diplomacy, 1, 'trade')).toBeUndefined();
  });

  it('can exchange a short ceasefire for one-way passage in a single package', () => {
    const state = realm();
    expect(declareWar(state.diplomacy, 1, 4).ok).toBe(true);
    const proposal = propose(state, [{ kind: 'treaty', treaty: 'truce', duration: 2 }, { kind: 'treaty', treaty: 'passage', duration: 3, grantor: 4 }]);
    expect(respondRealmNegotiation(state, 4, proposal.id, { kind: 'accept' })).toMatchObject({ peace: { from: 1, to: 4 } });
    expect(getDiplomaticPair(state.diplomacy, 1, 4)?.status).toBe('truce');
    expect(canEnterLand(state.diplomacy, 1, 4)).toBe(true);
    expect(canEnterLand(state.diplomacy, 4, 1)).toBe(false);
    round(state, 3);
    expect(getDiplomaticPair(state.diplomacy, 1, 4)?.status).toBe('peace');
    expect(canEnterLand(state.diplomacy, 1, 4)).toBe(true);
    round(state, 4);
    expect(canEnterLand(state.diplomacy, 1, 4)).toBe(false);
  });

  it('writes and accepts a meaningful bot counter to a payout it cannot fulfil', () => {
    const state = realm();
    faction(state, 4).gold = 5;
    const proposal = propose(state, [{ kind: 'tribute', from: 4, to: 1, gold: 100, turns: 6 }], 'demand');
    expect(relationship(state.diplomacy, 4, 1)).toBeLessThan(0);
    expect(resolveRealmBotNegotiation(state, 4)).toMatchObject({ ok: true, outcome: 'countered' });
    const counter = pending(state);
    expect(counter).toMatchObject({ from: 4, to: 1, counterOf: proposal.id, exchange: 1 });
    expect(counter.terms).not.toEqual(proposal.terms);
    expect(counter.terms.some((term) => term.kind === 'tribute' && term.from === 4 && term.gold > 5)).toBe(false);
    expect(respondRealmNegotiation(state, 4, counter.id, { kind: 'accept' }).ok).toBe(false);
    expect(respondRealmNegotiation(state, 1, counter.id, { kind: 'accept' })).toMatchObject({ ok: true, outcome: 'accepted' });
    expect(state.diplomacy.history.map(({ kind }) => kind)).toEqual(expect.arrayContaining(['package-demand', 'package-counter', 'package-accepted']));
  });

  it('lets the player counter incoming packages and bounds back-and-forth offers', () => {
    const state = realm();
    expect(proposeRealmNegotiation(state, 4, 1, [{ kind: 'treaty', treaty: 'passage', duration: 6 }]).ok).toBe(true);
    for (let exchange = 1; exchange <= MAX_NEGOTIATION_COUNTERS; exchange++) {
      const { id, to } = pending(state);
      expect(respondRealmNegotiation(state, to, id, { kind: 'counter', terms: [{ kind: 'treaty', treaty: 'passage', duration: 6 - exchange }] }))
        .toMatchObject({ ok: true, outcome: 'countered' });
      expect(pending(state).exchange).toBe(exchange);
    }
    const { id, to } = pending(state);
    expect(respondRealmNegotiation(state, to, id, { kind: 'counter', terms: [{ kind: 'treaty', treaty: 'passage', duration: 1 }] }).ok).toBe(false);
    expect(respondRealmNegotiation(state, to, id, { kind: 'accept' }).ok).toBe(true);
    expect(proposeRealmNegotiation(state, 1, 4, [{ kind: 'tribute', from: 1, to: 4, gold: 1, turns: 1 }]).ok).toBe(false);
  });

  it('bases coercion on disclosed frontier sightings rather than unseen armies', () => {
    const state = realm();
    const gate = atlas.provinces.find(({ id }) => id === 'P01')!.gate;
    const attacker = state.armies.find(({ faction }) => faction === 4)!;
    state.armies.find(({ faction }) => faction === 1)!.position = gate;
    const threats: NegotiationTerm[] = [{ kind: 'tribute', from: 4, to: 1, gold: 5, turns: 2 }];
    state.seen[1] = [];
    expect(realmNegotiationQuote(state, 1, 4, threats, 'demand').pressure).toBe('unknown');
    attacker.position = gate;
    attacker.units = Array.from({ length: 10 }, (_, n) => ({ id: `hidden-${n}`, kind: 'H', strength: 100 }));
    expect(realmNegotiationQuote(state, 1, 4, threats, 'demand').pressure).toBe('unknown');
    state.seen[1] = [{ id: attacker.id, kind: 'army', owner: 4, position: gate, strength: 1000, round: 1, visible: true }];
    expect(realmNegotiationPressure(state, 1, 4)).toBe('theirs');
    state.seen[1][0].visible = false;
    expect(realmNegotiationPressure(state, 1, 4)).toBe('unknown');
  });

  it('lets visible strength and the active ruler change the answer to an identical demand', () => {
    function answer(temperament: 'friendly' | 'hotheaded', honor: number, seen: boolean) {
      const state = realm();
      initializeRealmDynasties(state);
      const dynasty = state.dynasties!.find(({ factionId }) => factionId === 4)!;
      dynasty.honor = honor;
      dynasty.members.find(({ id }) => id === dynasty.rulerId)!.temperament = temperament;
      const city = state.cities.find(({ owner }) => owner === 4)!;
      const gate = atlas.provinces.find(({ id }) => id === city.id)!.gate;
      state.seen[4] = [{ id: 'muster', kind: 'army', owner: 1, position: gate, strength: 2600, round: 1, visible: seen }];
      propose(state, [{ kind: 'tribute', from: 4, to: 1, gold: 35, turns: 2 }], 'demand');
      return resolveRealmBotNegotiation(state, 4).outcome;
    }
    expect(answer('friendly', 20, true)).toBe('accepted');
    expect(answer('hotheaded', 100, true)).not.toBe('accepted');
    expect(answer('friendly', 20, false)).not.toBe('accepted');
  });

  it('resumes normal campaign orders after the player accepts the bot counter', () => {
    const state = realm();
    faction(state, 4).gold = 5;
    const offered = actRealm(state, { type: 'negotiate', target: 4, intent: 'demand', terms: [{ kind: 'tribute', from: 4, to: 1, gold: 100, turns: 6 }] });
    expect(offered.error).toBeUndefined();
    expect(offered.state.phase).toBe('interruption');
    expect(realmDiplomacyActor(offered.state)).toBe(1);
    const counter = pending(offered.state);
    const agreed = actRealm(offered.state, { type: 'answer-negotiation', id: counter.id, response: { kind: 'accept' } });
    expect(agreed.error).toBeUndefined();
    expect(agreed.state).toMatchObject({ phase: 'orders', turn: state.turn });
    expect(agreed.state.diplomacy.negotiation).toBeUndefined();
    expect(agreed.state.diplomacy.compacts).toMatchObject([{ terms: counter.terms }]);
  });

  it('collects an installment through the campaign calendar only on the next payer turn', () => {
    let state = realm();
    const before = faction(state, 1).gold;
    const oldTurns = faction(state, 1).turns;
    const offer = actRealm(state, { type: 'negotiate', target: 4, intent: 'offer', terms: [{ kind: 'tribute', from: 1, to: 4, gold: 20, turns: 2 }] });
    expect(offer.error).toBeUndefined();
    expect(offer.state.phase).toBe('orders');
    state = offer.state;
    expect(faction(state, 1).gold).toBe(before - 20);
    for (let n = 0; n < state.factions.length * 2 && faction(state, 1).turns === oldTurns; n++) {
      const step = actRealm(state, { type: 'end-turn' });
      expect(step.error).toBeUndefined();
      state = step.state;
    }
    expect(faction(state, 1).turns).toBe(oldTurns + 1);
    expect(faction(state, 1).ledger?.tributePaid).toBe(20);
    expect(state.diplomacy.compacts![0].status).toBe('fulfilled');
    expect(state.diplomacy.history.filter(({ kind }) => kind === 'tribute-paid')).toHaveLength(2);
  });
});
