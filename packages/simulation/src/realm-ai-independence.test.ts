import { describe, expect, it } from 'vitest';
import { advanceDiplomacy, declareWar, diplomaticStatus, getDiplomaticPair, recordDiplomaticMemory, vassalageBetween } from './diplomacy';
import { actRealm, advanceRealmBot, createRealm } from './realm';
import { acceptRealmBotVassalage, chooseRealmBotCouncil } from './realm-ai-council';
import { recentlyIndependent, scoreRealmIndependence } from './realm-ai-independence';
import { commodityPrices } from './realm-commerce';
import { ensureCityProvision } from './realm-development';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { realmCitiesIntel } from './realm-intel';
import { realmFaction } from './realm-land';
import type { RealmState } from './realm-model';

const relation = { vassal: 4, suzerain: 1, sinceRound: 1 };
const independence = { kind: 'independence', vassal: 4, suzerain: 1 };

function campaign(attitude: number, subjects = true) {
  const state = createRealm({ player: 1, opponents: [3, 4] });
  state.turn = 4;
  state.round = 9;
  advanceDiplomacy(state.diplomacy, state.round);
  state.diplomacy.vassalages = [subjects ? { ...relation } : { suzerain: 4, vassal: 1, sinceRound: 1 }];
  recordDiplomaticMemory(state.diplomacy, 'attitude', 4, 1, 'history', attitude, 20);
  realmFaction(state, 4)!.gold = 350;
  const dynasty = state.dynasties!.find(family => family.factionId === 4)!;
  dynasty.members.find(member => member.id === dynasty.rulerId)!.temperament = 'honorable';
  dynasty.honor = 85;
  state.seen[4] = [];
  return state;
}

function observe(state: RealmState, strength: number) {
  const army = state.armies.find(a => a.faction === 4)!;
  army.units = Array.from({ length: 7 }, (_, i) => ({ kind: 'H', id: 'muster-' + i, strength: 100 }));
  state.seen[4] = [{ id: 'scouts', kind: 'army', owner: 1, position: army.position, strength, visible: true, round: state.round }];
}

function choice(state: RealmState) {
  return chooseRealmBotCouncil(state, realmCitiesIntel(state, 4))?.action;
}

function report(state: RealmState) {
  const details = structuredClone(realmDiplomaticIntel(state, 1, 1, 3)!);
  const intel = { ...details, source: 'report' as const };
  state.diplomaticIntel = { meetings: [], observers: { 4: { leads: [], results: [], reports: { '1/3': { order: 1, intel } } } } };
  return intel;
}

describe('independence on the campaign map', () => {
  it('proposes an affordable lump sum to leave, but keeps its reserve and waits after setbacks', () => {
    const state = campaign(-25);
    state.diplomacy.vassalages![0].tradeLevy = 20;
    expect(choice(state)).toMatchObject({ type: 'negotiate', target: 1, terms: [independence,
      { kind: 'tribute', from: 4, to: 1, turns: 1, gold: 81 }] });
    realmFaction(state, 4)!.gold = 70;
    expect(choice(state)).toMatchObject({ type: 'negotiate', terms: [independence] });
    observe(state, 2300);
    expect(choice(state)).toBeUndefined();
    observe(state, 100);
    ensureCityProvision(state.cities.find(c => c.owner === 4)!).hunger++;
    expect(choice(state)).toBeUndefined();
  });

  it('keeps friends as equal allies and offers a pact if its alliance is already committed', () => {
    const state = campaign(45);
    expect(choice(state)).toMatchObject({ type: 'negotiate', terms: [independence, { treaty: 'alliance', duration: 6 }] });
    getDiplomaticPair(state.diplomacy, 4, 3)!.treaties.push({ kind: 'alliance', signedRound: 2 });
    expect(choice(state)).toMatchObject({ type: 'negotiate', terms: [independence, { treaty: 'nonaggression' }] });
  });

  it('only adapts to a third-party alliance after receiving intelligence about it', () => {
    const state = campaign(45);
    observe(state, 100);
    const proposal = choice(state);
    expect(proposal).toMatchObject({ type: 'negotiate', terms: [independence, { treaty: 'alliance' }] });
    getDiplomaticPair(state.diplomacy, 1, 3)!.treaties.push({ kind: 'alliance', signedRound: 2 });
    expect(choice(state)).toEqual(proposal);
    report(state);
    expect(choice(state)).toMatchObject({ type: 'negotiate', terms: [independence, { treaty: 'nonaggression' }] });
  });

  it('lets two bots settle a buyout without involving the player and accounts for both purses', () => {
    const state = campaign(-25);
    state.player = 3;
    recordDiplomaticMemory(state.diplomacy, 'trust', 1, 4, 'history', 50, 20);
    const agreed = advanceRealmBot(state);
    expect(agreed.diplomacy.negotiation).toBeUndefined();
    expect(agreed.phase).toBe('orders');
    expect(vassalageBetween(agreed.diplomacy, 4, 1)).toBeUndefined();
    expect(diplomaticStatus(agreed.diplomacy, 4, 1)).toBe('peace');
    const cost = realmFaction(state, 4)!.gold - realmFaction(agreed, 4)!.gold;
    expect(cost).toBeGreaterThan(0);
    expect(realmFaction(agreed, 1)!.gold - realmFaction(state, 1)!.gold).toBe(cost);
    expect(recentlyIndependent(agreed, 1, 4)).toBe(true);
  });

  it('waits after a declined petition instead of repeatedly interrupting the player', () => {
    const state = campaign(-25);
    const petition = advanceRealmBot(state);
    const reply = actRealm(petition, { type: 'answer-negotiation', id: petition.diplomacy.negotiation!.id, response: { kind: 'reject' } });
    expect(reply.error).toBeUndefined();
    const next = reply.state;
    next.seen[4] = [];
    for (let round = state.round + 1; round <= state.round + 4; round++) {
      advanceDiplomacy(next.diplomacy, next.round = round);
      expect(choice(next)).not.toMatchObject({ type: 'negotiate', terms: expect.arrayContaining([independence]) });
    }
    advanceDiplomacy(next.diplomacy, ++next.round);
    expect(choice(next)).toMatchObject({ type: 'negotiate', terms: expect.arrayContaining([independence]) });
  });

  it('weighs a heavy levy and only escalates a rejected demand if the military advantage holds', () => {
    const state = campaign(-24);
    observe(state, 100);
    expect(choice(state)).not.toMatchObject({ intent: 'demand' });
    state.diplomacy.vassalages![0].tradeLevy = 30;
    const demand = advanceRealmBot(state);
    expect(demand.diplomacy.negotiation).toMatchObject({ from: 4, to: 1, intent: 'demand', terms: [independence] });
    const answer = actRealm(demand, { type: 'answer-negotiation', id: demand.diplomacy.negotiation!.id, response: { kind: 'reject' } });
    expect(answer.error).toBeUndefined();
    const next = answer.state;
    expect(vassalageBetween(next.diplomacy, 4, 1)).toBeDefined();
    expect(diplomaticStatus(next.diplomacy, 4, 1)).toBe('peace');
    advanceDiplomacy(next.diplomacy, ++next.round);
    next.botActions = 0;
    observe(next, 2000);
    expect(choice(next)).not.toMatchObject({ type: 'independence' });
    observe(next, 100);
    expect(choice(next)).toMatchObject({ type: 'independence', target: 1 });
  });

  it('will fight a peaceful overlord immediately under severe oppression but weighs broken promises', () => {
    const state = campaign(-65);
    observe(state, 100);
    const rebel = advanceRealmBot(state);
    expect(vassalageBetween(rebel.diplomacy, 4, 1)).toBeUndefined();
    expect(diplomaticStatus(rebel.diplomacy, 4, 1)).toBe('war');
    getDiplomaticPair(state.diplomacy, 4, 1)!.warAllowedRound = state.round + 2;
    expect(choice(state)).toMatchObject({ type: 'negotiate', intent: 'demand' });
  });

  it('only treats a war on another front as an opportunity when fresh intelligence reaches the vassal', () => {
    const state = campaign(-60);
    state.diplomacy.vassalages![0].tradeLevy = 30;
    const initial = choice(state);
    expect(initial).toMatchObject({ type: 'negotiate' });
    expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
    state.armies.find(a => a.faction === 1)!.units = [];
    expect(choice(state)).toEqual(initial);
    const intel = report(state);
    expect(choice(state)).toMatchObject({ type: 'independence' });
    intel.learnedRound -= 7;
    expect(choice(state)).toEqual(initial);
  });

  it.each(['timber', 'stone', 'food', 'iron'] as const)('offers surplus %s in place of gold when an overseas war is reported', resource => {
    const state = campaign(-25);
    realmFaction(state, 4)!.stock![resource] = 170;
    expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
    expect(choice(state)).toMatchObject({ type: 'negotiate', terms: [independence, { gold: 65 }] });
    report(state);
    const terms = [independence, { kind: 'tribute', from: 4, to: 1, resource, turns: 1, gold: Math.ceil(65 / commodityPrices[resource]) }];
    expect(choice(state)).toMatchObject({ type: 'negotiate', terms });
    realmFaction(state, 1)!.stock![resource] = 1000;
    expect(advanceRealmBot(state).diplomacy.negotiation).toMatchObject({ terms });
    realmFaction(state, 4)!.stock![resource] = resource === 'food' ? 30 : 7;
    expect(choice(state)).toMatchObject({ type: 'negotiate', terms: [independence, { gold: 65 }] });
  });

  it('values the same concession differently when the crown is pressed or collecting a large levy', () => {
    const state = campaign(5, false);
    const baseline = scoreRealmIndependence(state, 4, 1, 'unknown');
    state.diplomacy.vassalages![0].tradeLevy = 30;
    expect(scoreRealmIndependence(state, 4, 1, 'unknown')).toBeLessThan(baseline);
    observe(state, 1600);
    expect(scoreRealmIndependence(state, 4, 1, 'theirs')).toBeGreaterThan(baseline);
  });

  it('releases a loyal subject after military aid and resists immediately recreating the dependency', () => {
    const state = campaign(25, false);
    expect(choice(state)).not.toMatchObject({ type: 'release-vassal' });
    recordDiplomaticMemory(state.diplomacy, 'aid', 4, 1, 'help', 30, 6);
    expect(choice(state)).toEqual({ type: 'release-vassal', target: 1 });
    const freed = advanceRealmBot(state);
    expect(vassalageBetween(freed.diplomacy, 4, 1)).toBeUndefined();
    expect(recentlyIndependent(freed, 1, 4)).toBe(true);
    expect(acceptRealmBotVassalage(freed, { kind: 'vassalage', id: 'renew', from: 1, to: 4, suzerain: 4, vassal: 1 })).toBe(false);
  });

  it('defuses a likely uprising when its reduced treasury cannot sustain a second front', () => {
    const state = campaign(-15, false);
    observe(state, 2400);
    realmFaction(state, 4)!.gold = 20;
    expect(choice(state)).not.toMatchObject({ type: 'release-vassal' });
    expect(declareWar(state.diplomacy, 4, 3).ok).toBe(true);
    expect(choice(state)).toEqual({ type: 'release-vassal', target: 1 });
  });

  it('can offer a subject independence for emergency iron without knowing their stock or forcing the sale', () => {
    const state = campaign(0, false);
    expect(declareWar(state.diplomacy, 4, 3).ok).toBe(true);
    realmFaction(state, 4)!.stock!.iron = 0;
    realmFaction(state, 1)!.stock!.iron = 0;
    const offer = choice(state);
    expect(offer).toMatchObject({ type: 'negotiate', target: 1, terms: [
      { kind: 'independence', vassal: 1, suzerain: 4 },
      { kind: 'tribute', resource: 'iron', from: 1, to: 4, turns: 1 },
    ] });
    realmFaction(state, 1)!.stock!.iron = 20;
    expect(choice(state)).toEqual(offer);
    const pending = advanceRealmBot(state);
    const id = pending.diplomacy.negotiation!.id;
    const refusal = actRealm(pending, { type: 'answer-negotiation', id, response: { kind: 'reject' } });
    expect(vassalageBetween(refusal.state.diplomacy, 4, 1)).toBeDefined();
    expect(realmFaction(refusal.state, 4)!.stock!.iron).toBe(0);
    const accepted = actRealm(pending, { type: 'answer-negotiation', id, response: { kind: 'accept' } });
    expect(accepted.error).toBeUndefined();
    expect(realmFaction(accepted.state, 4)!.stock!.iron).toBeGreaterThan(0);
    expect(vassalageBetween(accepted.state.diplomacy, 4, 1)).toBeUndefined();
  });
});
