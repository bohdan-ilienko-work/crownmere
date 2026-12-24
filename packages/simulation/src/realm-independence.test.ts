import { describe, expect, it } from 'vitest';
import { advanceDiplomacy, canEnterLand, clearLegacyIndependenceWars, diplomaticStatus, getDiplomaticPair, hasTreaty, independenceAvailability,
  relationship, vassalageBetween } from './diplomacy';
import type { NegotiationTerm } from './diplomacy';
import { actRealm, createRealm } from './realm';
import { realmFaction } from './realm-land';
import { realmAidNeeds } from './realm-diplomatic-aid';
import { advanceRealmNegotiations, payRealmTributes, proposeRealmNegotiation, realmNegotiationQuote, respondRealmNegotiation,
  scoreRealmNegotiation } from './realm-negotiation';
import { realmRulerProfile } from './realm-dynasty';
import type { RealmState } from './realm-model';

const free = { kind: 'independence', vassal: 1, suzerain: 2 } as const;
const payment = (gold: number, resource?: 'iron' | 'stone' | 'timber' | 'food', turns = 1): NegotiationTerm =>
  ({ kind: 'tribute', from: 1, to: 2, gold, resource, turns });
function game(atWar = false) {
  const state = createRealm({ player: 1, opponents: [2, 4], campaignStart: { mode: 'scenario', seed: 0 } });
  if (!atWar) getDiplomaticPair(state.diplomacy, 2, 4)!.status = 'peace';
  return state;
}
function negotiate(state: RealmState, extra: NegotiationTerm[] = [], intent: 'demand' | 'offer' = 'offer') {
  const result = actRealm(state, { type: 'negotiate', target: 2, terms: [free, ...extra], intent });
  expect(result.error).toBeUndefined();
  return result.state;
}

describe('the vassal controls the decision to secede', () => {
  it('can buy freedom after giving orders and negotiating this round, ending the levy and automatic passage immediately', () => {
    const state = game();
    state.firstOrder = true;
    getDiplomaticPair(state.diplomacy, 1, 2)!.offeredRound = state.round;
    state.diplomacy.vassalages![0].tradeLevy = 10;
    const gold = realmFaction(state, 1)!.gold;
    expect(canEnterLand(state.diplomacy, 2, 1)).toBe(true);
    const next = negotiate(state, [payment(150)]);
    expect(realmFaction(next, 1)!.gold).toBe(gold - 150);
    expect(vassalageBetween(next.diplomacy, 1, 2)).toBeUndefined();
    expect(canEnterLand(next.diplomacy, 2, 1)).toBe(false);
    expect(diplomaticStatus(next.diplomacy, 1, 2)).toBe('peace');
    expect(next.diplomacy.history.filter(({ kind }) => kind === 'independence-recognized')).toHaveLength(1);
    expect(next.log.some(({ text }) => text.includes('gained independence'))).toBe(true);
  });

  it('negotiates as equals with a fixed independence term and keeps freedom when the alliance expires', () => {
    const state = game();
    const alliance = { kind: 'treaty', treaty: 'alliance', duration: 6 } as const;
    expect(proposeRealmNegotiation(state, 1, 2, [free, alliance]).ok).toBe(true);
    const id = state.diplomacy.negotiation!.id;
    expect(respondRealmNegotiation(state, 2, id, { kind: 'counter', terms: [payment(50)] }).ok).toBe(false);
    expect(respondRealmNegotiation(state, 2, id, { kind: 'counter', terms: [free, alliance, payment(50)] }).ok).toBe(true);
    const restored = JSON.parse(JSON.stringify(state)) as RealmState;
    const next = actRealm(restored, { type: 'answer-negotiation', id: restored.diplomacy.negotiation!.id, response: { kind: 'accept' } }).state;
    expect(hasTreaty(next.diplomacy, 1, 2, 'alliance')).toBe(true);
    expect(vassalageBetween(next.diplomacy, 1, 2)).toBeUndefined();
    next.round = 7;
    advanceDiplomacy(next.diplomacy, next.round);
    advanceRealmNegotiations(next);
    expect(hasTreaty(next.diplomacy, 1, 2, 'alliance')).toBe(false);
    expect(vassalageBetween(next.diplomacy, 1, 2)).toBeUndefined();
  });

  it('lets a ruler refuse an ultimatum, then lets the vassal consciously break even a protected peace', () => {
    const state = game();
    const pair = getDiplomaticPair(state.diplomacy, 1, 2)!;
    pair.warAllowedRound = state.round + 4;
    expect(proposeRealmNegotiation(state, 1, 2, [free], 'demand').ok).toBe(true);
    const id = state.diplomacy.negotiation!.id;
    expect(respondRealmNegotiation(state, 2, id, { kind: 'reject' }).ok).toBe(true);
    expect(pair.status).toBe('peace');
    expect(relationship(state.diplomacy, 1, 2)).toBeLessThan(-42);
    expect(vassalageBetween(state.diplomacy, 1, 2)).toBeDefined();
    expect(independenceAvailability(state.diplomacy, 1, 2).reason).toBe('confirm-breach');
    const before = realmRulerProfile(state, 1)!.honor;
    const next = actRealm(state, { type: 'independence', target: 2, confirmBreach: true }).state;
    expect(vassalageBetween(next.diplomacy, 1, 2)).toBeUndefined();
    expect(diplomaticStatus(next.diplomacy, 1, 2)).toBe('war');
    expect(getDiplomaticPair(next.diplomacy, 1, 2)?.warAllowedRound).toBeUndefined();
    expect(realmRulerProfile(next, 1)!.honor).toBeLessThan(before);
  });

  it('accepts a credible ultimatum under pressure without starting a war', () => {
    const state = game(true);
    const master = realmFaction(state, 2)!;
    master.gold = 5;
    const border = state.armies.find(({ faction }) => faction === 2)!.position;
    state.seen[2] = [{ id: 'muster', owner: 1, kind: 'army', visible: true, position: border, strength: 1500, round: 1 }];
    const next = negotiate(state, [], 'demand');
    expect(vassalageBetween(next.diplomacy, 1, 2)).toBeUndefined();
    expect(diplomaticStatus(next.diplomacy, 1, 2)).toBe('peace');
  });

  it('does not allow another party to claim independence or charge for a relationship that has ended', () => {
    const state = game();
    expect(realmNegotiationQuote(state, 1, 4, [free]).ok).toBe(false);
    expect(realmNegotiationQuote(state, 2, 1, [free], 'demand').ok).toBe(false);
    expect(realmNegotiationQuote(state, 1, 2, [{ ...free, suzerain: 1, vassal: 2 }]).ok).toBe(false);
    expect(realmNegotiationQuote(state, 1, 2, [free, free]).ok).toBe(false);
    const treasury = realmFaction(state, 1)!.gold;
    expect(proposeRealmNegotiation(state, 1, 2, [free, payment(100)]).ok).toBe(true);
    state.diplomacy.vassalages = [];
    expect(respondRealmNegotiation(state, 2, state.diplomacy.negotiation!.id, { kind: 'accept' }).ok).toBe(false);
    expect(realmFaction(state, 1)!.gold).toBe(treasury);
  });

  it('cleans up the obsolete war flag on load without releasing unrelated vassals', () => {
    const state = game();
    state.diplomacy.vassalages![0].independenceSince = 1;
    state.diplomacy.vassalages!.push({ suzerain: 1, vassal: 4, sinceRound: 1 });
    getDiplomaticPair(state.diplomacy, 1, 2)!.status = 'war';
    clearLegacyIndependenceWars(state.diplomacy);
    expect(state.diplomacy.vassalages).toEqual([{ suzerain: 1, vassal: 4, sinceRound: 1 }]);
    expect(diplomaticStatus(state.diplomacy, 1, 2)).toBe('war');
  });
});

describe('emergency aid in exchange for recognition', () => {
  it('can be enough for a broke ruler at war even when a secure ruler would ask for more', () => {
    const peace = game();
    const war = game(true);
    realmFaction(peace, 2)!.gold = 400;
    realmFaction(war, 2)!.gold = 10;
    const terms = [payment(25)];
    expect(negotiate(peace, terms).diplomacy.negotiation?.terms).toContainEqual(free);
    const accepted = negotiate(war, terms);
    expect(realmFaction(accepted, 2)!.gold).toBe(35);
    expect(vassalageBetween(accepted.diplomacy, 1, 2)).toBeUndefined();
    expect(scoreRealmNegotiation(war, 2, 1, [free, payment(25)])).toBeGreaterThan(scoreRealmNegotiation(war, 2, 1, [free, payment(5, undefined, 5)]));
  });

  it.each(['food', 'iron', 'stone', 'timber'] as const)('asks for scarce %s and receives it on signature', (resource) => {
    const state = game(true);
    const master = realmFaction(state, 2)!;
    master.stock![resource] = 0;
    master.gold = 400;
    const offer = negotiate(state);
    const counter = offer.diplomacy.negotiation!;
    expect(counter.terms).toContainEqual(free);
    const demand = counter.terms.find(t => t.kind === 'tribute');
    expect(demand).toMatchObject({ resource, from: 1, to: 2 });
    const answer = actRealm(offer, { type: 'answer-negotiation', id: counter.id, response: { kind: 'accept' } });
    expect(answer.error).toBeUndefined();
    expect(realmFaction(answer.state, 2)!.stock![resource]).toBe(demand!.gold);
    expect(realmFaction(answer.state, 2)!.gold).toBe(400);
    expect(vassalageBetween(answer.state.diplomacy, 1, 2)).toBeUndefined();
  });

  it('reserves the next shipment and never rolls independence back when a later shipment fails', () => {
    const state = game();
    const stock = realmFaction(state, 1)!;
    stock.stock!.iron = 10;
    expect(proposeRealmNegotiation(state, 1, 2, [free, payment(4, 'iron', 3)]).ok).toBe(true);
    expect(respondRealmNegotiation(state, 2, state.diplomacy.negotiation!.id, { kind: 'accept' }).ok).toBe(true);
    expect(realmAidNeeds(state, 1).surplus.iron).toBe(0);
    stock.turns++;
    expect(payRealmTributes(state, 1)).toMatchObject([{ resource: 'iron', gold: 4, paid: true }]);
    expect(payRealmTributes(state, 1)).toEqual([]);
    stock.turns++;
    expect(payRealmTributes(state, 1)).toMatchObject([{ resource: 'iron', paid: false }]);
    expect(vassalageBetween(state.diplomacy, 1, 2)).toBeUndefined();
  });

  it('separates delivered timber from the gold balance on the following payer turn', () => {
    const state = game();
    const normal = actRealm(state, { type: 'end-turn' }).state;
    const shipment = { kind: 'tribute', from: 2, to: 1, resource: 'timber', gold: 3, turns: 2 } as const;
    expect(proposeRealmNegotiation(state, 1, 2, [shipment]).ok).toBe(true);
    expect(respondRealmNegotiation(state, 2, state.diplomacy.negotiation!.id, { kind: 'accept' }).ok).toBe(true);
    const next = actRealm(state, { type: 'end-turn' }).state;
    const ledger = realmFaction(next, 2)!.ledger!;
    expect(ledger.materialTributePaid?.timber).toBe(3);
    expect(ledger.tributePaid).toBe(0);
    expect(ledger.net).toBe(realmFaction(normal, 2)!.ledger!.net);
    expect(realmFaction(next, 2)!.stock!.timber).toBe(realmFaction(normal, 2)!.stock!.timber - 6);
    expect(realmFaction(next, 2)!.gold).toEqual(realmFaction(normal, 2)!.gold);
  });
});
