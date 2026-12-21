import { describe, expect, it } from 'vitest';
import { atlas } from './atlas';
import { advanceDiplomacy, canEnterLand, declareWar, evaluateAgreement, getDiplomaticPair, independenceAvailability, recordDiplomaticMemory,
  relationship, treatyPartner } from './diplomacy';
import { chooseRealmBotAction } from './realm-ai';
import { chooseRealmBotCouncil, evaluateRealmWarCost } from './realm-ai-council';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { changeRealmHonor, realmRulerProfile } from './realm-dynasty';
import { realmCitiesIntel, realmVisibleLog, refreshRealmSight } from './realm-intel';
import { province } from './realm-land';
import type { RealmState } from './realm-model';
import { advanceRealmNegotiations, proposeRealmNegotiation, respondRealmNegotiation } from './realm-negotiation';
import type { NegotiationTerm } from './realm-negotiation';
import { actRealm, advanceRealmBot, createRealm, realmDiplomacyActor } from './realm';
import { realmAgreementForecast, realmIndependenceForecast } from './realm-turn';

const campaign = () => createRealm({ player: 1, opponents: [3, 4, 5] });

function prepareTurn(state: RealmState, actor: number, round: number) {
  state.turn = actor;
  state.round = round;
  state.botActions = 0;
  state.firstOrder = false;
  advanceDiplomacy(state.diplomacy, round);
  advanceRealmNegotiations(state);
}

function sign(state: RealmState, actor: number, target: number, terms: NegotiationTerm[]) {
  expect(proposeRealmNegotiation(state, actor, target, terms).ok).toBe(true);
  expect(respondRealmNegotiation(state, target, state.diplomacy.negotiation!.id, { kind: 'accept' }).ok).toBe(true);
}

function learnWar(state: RealmState, viewer: number, a: number, b: number) {
  const source = structuredClone(realmDiplomaticIntel(state, a, a, b)!);
  const intel = state.diplomaticIntel ??= { meetings: [], observers: {} };
  const observer = intel.observers[viewer] ??= { reports: {}, leads: [], results: [] };
  observer.reports[`${Math.min(a, b)}/${Math.max(a, b)}`] = { order: state.diplomacy.sequence, intel: { ...source, source: 'report' } };
}

describe('autonomous campaign diplomacy', () => {
  it('lets two bots form an alliance over a common enemy without interrupting the player', () => {
    const state = campaign();
    expect(declareWar(state.diplomacy, 3, 5).ok).toBe(true);
    expect(declareWar(state.diplomacy, 4, 5).ok).toBe(true);
    prepareTurn(state, 3, 3);
    expect(chooseRealmBotAction(state)).not.toMatchObject({ type: 'negotiate', terms: [{ kind: 'treaty', treaty: 'alliance' }] });
    learnWar(state, 3, 4, 5);
    learnWar(state, 4, 3, 5);
    const choice = chooseRealmBotAction(state);
    expect(choice).toMatchObject({ type: 'negotiate', target: 4, terms: [{ kind: 'treaty', treaty: 'alliance' }] });
    const next = advanceRealmBot(state);
    expect(next.phase).toBe('orders');
    expect(next.turn).toBe(3);
    expect(next.diplomacy.negotiation).toBeUndefined();
    expect(realmDiplomacyActor(next)).toBeUndefined();
    expect(treatyPartner(next.diplomacy, 3, 'alliance')).toBe(4);
    expect(next.diplomacy.history.map(({ kind }) => kind)).toEqual(expect.arrayContaining(['package-offer', 'package-accepted']));
    expect(realmVisibleLog(next, state.player).some(({ text }) => text.includes('заключили союз'))).toBe(true);
    expect(chooseRealmBotAction(next).type).not.toBe('negotiate');
  });

  it('delivers an incoming bot package to the player and spaces new bot approaches', () => {
    const state = campaign();
    for (const actor of [1, 3, 4]) expect(declareWar(state.diplomacy, actor, 5).ok).toBe(true);
    prepareTurn(state, 3, 3);
    learnWar(state, 3, 1, 5);
    learnWar(state, 4, 1, 5);
    const request = advanceRealmBot(state);
    expect(request.phase).toBe('interruption');
    expect(realmDiplomacyActor(request)).toBe(1);
    expect(request.diplomacy.negotiation).toMatchObject({ from: 3, to: 1 });
    const reply = actRealm(request, { type: 'answer-negotiation', id: request.diplomacy.negotiation!.id, response: { kind: 'reject' } });
    expect(reply.error).toBeUndefined();
    expect(reply.state).toMatchObject({ phase: 'orders', turn: 3 });
    expect(chooseRealmBotAction(reply.state).type).not.toBe('negotiate');

    prepareTurn(reply.state, 4, 4);
    const other = chooseRealmBotCouncil(reply.state, realmCitiesIntel(reply.state, 4));
    expect(other?.action).not.toMatchObject({ type: 'negotiate', target: 1 });
    prepareTurn(reply.state, 3, 5);
    expect(chooseRealmBotCouncil(reply.state, realmCitiesIntel(reply.state, 3))?.action).not.toMatchObject({ type: 'negotiate', target: 1 });
    prepareTurn(reply.state, 4, 6);
    expect(chooseRealmBotCouncil(reply.state, realmCitiesIntel(reply.state, 4))?.action).toMatchObject({ type: 'negotiate', target: 1 });
  });

  it('uses observed military superiority to issue an actual demand without using hidden regiments', () => {
    const state = campaign();
    prepareTurn(state, 4, 4);
    const ownCity = state.cities.find(({ owner }) => owner === 4)!;
    const gate = province(ownCity.id).gate;
    const own = state.armies.find(({ faction }) => faction === 4)!;
    own.position = gate;
    own.units = Array.from({ length: 8 }, (_, index) => ({ id: `muster-${index}`, kind: 'H', strength: 100 }));
    const staging = { id: 'foreign-probe', kind: 'army' as const, owner: 1, position: gate, strength: 100, round: state.round, visible: true };
    state.seen[4] = [staging];
    const seen = advanceRealmBot(state);
    expect(seen.diplomacy.negotiation).toMatchObject({ intent: 'demand', from: 4, to: 1, terms: [{ kind: 'tribute', from: 1, to: 4 }] });
    expect(seen.diplomacy.history.some(({ kind, from }) => kind === 'package-demand' && from === 4)).toBe(true);
    staging.visible = false;
    const hidden = chooseRealmBotCouncil(state, realmCitiesIntel(state, 4));
    expect(hidden?.action).not.toMatchObject({ intent: 'demand', target: 1 });
  });

  it('uses the particular observer’s last reports for common enemies and independence forecasts', () => {
    const state = campaign();
    expect(declareWar(state.diplomacy, 1, 5).ok).toBe(true);
    expect(declareWar(state.diplomacy, 4, 5).ok).toBe(true);
    const potentialAlliance = (observer: number) => evaluateAgreement(state.diplomacy, 4, 1, 'alliance',
      realmAgreementForecast(state, 4, 1, 'alliance', observer)).interest;
    expect(potentialAlliance(1)).toBe(-5);
    expect(potentialAlliance(4)).toBe(-5);
    learnWar(state, 1, 4, 5);
    expect(potentialAlliance(1)).toBe(15);
    expect(potentialAlliance(4)).toBe(-5);

    state.diplomacy.vassalages = [{ suzerain: 4, vassal: 3, sinceRound: state.round }];
    expect(independenceAvailability(state.diplomacy, 3, 4).ok).toBe(true);
    expect(realmIndependenceForecast(state, 3, 4)).toMatchObject({ ok: false, reason: 'suzerain-at-peace' });
    learnWar(state, 3, 4, 5);
    expect(realmIndependenceForecast(state, 3, 4).ok).toBe(true);
    getDiplomaticPair(state.diplomacy, 4, 5)!.status = 'peace';
    expect(independenceAvailability(state.diplomacy, 3, 4).ok).toBe(false);
    expect(realmIndependenceForecast(state, 3, 4).ok).toBe(true);
    expect(potentialAlliance(1)).toBe(15);
  });

  it('lets a besieged bot propose a ceasefire to the player even outside its ordinary council slot', () => {
    const state = campaign();
    expect(declareWar(state.diplomacy, 1, 4).ok).toBe(true);
    prepareTurn(state, 4, 3);
    const city = state.cities.find(({ owner }) => owner === 4)!;
    const besieger = state.armies.find(({ faction }) => faction === 1)!;
    city.siegeArmyId = besieger.id;
    besieger.siegeCityId = city.id;
    const start = advanceRealmBot(state);
    expect(start.phase).toBe('interruption');
    expect(start.diplomacy.negotiation).toMatchObject({ from: 4, to: 1, terms: expect.arrayContaining([expect.objectContaining({ treaty: 'truce' })]) });
    const finished = actRealm(start, { type: 'answer-negotiation', id: start.diplomacy.negotiation!.id, response: { kind: 'accept' } });
    expect(finished.error).toBeUndefined();
    expect(finished.state.cities.find(({ id }) => id === city.id)?.siegeArmyId).toBeNull();
    expect(realmVisibleLog(finished.state, 3).some(({ text }) => text.includes('заключили перемирие'))).toBe(true);
  });

  it('utters notice before withdrawing from a hostile compact and ends linked terms on its due round', () => {
    const state = campaign();
    sign(state, 4, 1, [{ kind: 'treaty', treaty: 'passage', duration: 7 }, { kind: 'tribute', from: 1, to: 4, gold: 10, turns: 6 }]);
    prepareTurn(state, 4, 3);
    recordDiplomaticMemory(state.diplomacy, 'fixture-hostility', 4, 1, 'threat', -60, 6);
    expect(chooseRealmBotAction(state)).toEqual({ type: 'terminate-treaty', target: 1, treaty: 'passage' });
    const result = advanceRealmBot(state);
    expect(result.diplomacy.history.at(-1)).toMatchObject({ kind: 'termination', from: 4, to: 1, treaty: 'passage' });
    expect(result.diplomacy.compacts![0]).toMatchObject({ status: 'active', termination: { by: 4, effectiveRound: 5 } });
    prepareTurn(result, 4, 4);
    expect(canEnterLand(result.diplomacy, 1, 4)).toBe(true);
    prepareTurn(result, 4, 5);
    expect(result.diplomacy.compacts![0].status).toBe('breached');
    expect(canEnterLand(result.diplomacy, 1, 4)).toBe(false);
  });

  it('can deliberately betray a compact without a treaty and pays the honor and reputation cost', () => {
    const state = campaign();
    prepareTurn(state, 4, 2);
    const target = province('P03');
    for (const city of state.cities) city.owner = city.id === target.id ? 1 : 4;
    const city = state.cities.find(({ id }) => id === target.id)!;
    city.armyId = null;
    city.garrison.forEach((unit) => { unit.strength = 15; });
    const force = state.armies.find(({ faction }) => faction === 4)!;
    const source = state.cities.find(({ id }) => id === force.cityId);
    if (source) source.armyId = null;
    const road = atlas.roads.find(({ to }) => to === target.id)!;
    const outward = road.centerline.at(-2)!;
    const length = Math.hypot(outward[0] - target.gate[0], outward[1] - target.gate[1]);
    force.position = [target.gate[0] + (outward[0] - target.gate[0]) * 5 / length, target.gate[1] + (outward[1] - target.gate[1]) * 5 / length];
    force.cityId = null;
    force.movement = 85;
    force.units = Array.from({ length: 8 }, (_, index) => ({ id: `field-${index}`, kind: 'H', strength: 100 }));
    refreshRealmSight(state);
    sign(state, 4, 1, [{ kind: 'tribute', from: 1, to: 4, gold: 10, turns: 4 }]);
    const honor = realmRulerProfile(state, 4)!.honor;
    expect(evaluateRealmWarCost(state, 4, 1).breach).toBe(true);
    expect(getDiplomaticPair(state.diplomacy, 4, 1)?.treaties).toHaveLength(0);
    expect(chooseRealmBotAction(state)).toEqual({ type: 'war', target: 1, confirmBreach: true });
    const duel = advanceRealmBot(state);
    const restored = advanceRealmBot(JSON.parse(JSON.stringify(state)) as RealmState);
    expect(restored).toEqual(duel);
    expect(duel.diplomacy.history).toContainEqual(expect.objectContaining({ kind: 'betrayal', from: 4, to: 1 }));
    expect(duel.diplomacy.compacts![0].status).toBe('dissolved');
    expect(realmRulerProfile(duel, 4)!.honor).toBe(honor - 12);
    expect(relationship(duel.diplomacy, 3, 4)).toBeLessThan(0);
  });

  it('lets a threatened opportunistic ally refuse its call, breaking the alliance and its linked passage', () => {
    const state = campaign();
    sign(state, 3, 4, [{ kind: 'treaty', treaty: 'alliance', duration: 6 }, { kind: 'treaty', treaty: 'passage', duration: 6 }]);
    const dynasty = state.dynasties!.find(({ factionId }) => factionId === 3)!;
    dynasty.members.find(({ id }) => id === dynasty.rulerId)!.temperament = 'deceitful';
    changeRealmHonor(state, 3, 20 - dynasty.honor);
    const nativeCity = state.cities.find(({ owner }) => owner === 3)!;
    state.seen[3] = [{ id: 'muster', owner: 1, position: province(nativeCity.id).gate, visible: true, kind: 'army', strength: 3000, round: 1 }];
    const { state: result, error } = actRealm(state, { type: 'war', target: 4 });
    expect(error).toBeUndefined();
    expect(result.phase).toBe('orders');
    expect(result.diplomacy.history).toContainEqual(expect.objectContaining({ kind: 'alliance-refusal', from: 3, to: 4 }));
    expect(getDiplomaticPair(result.diplomacy, 1, 3)?.status).toBe('peace');
    expect(treatyPartner(result.diplomacy, 4, 'alliance')).toBeUndefined();
    expect(canEnterLand(result.diplomacy, 4, 3)).toBe(false);
    expect(result.diplomacy.compacts![0].status).toBe('breached');
    expect(realmRulerProfile(result, 3)?.honor).toBe(10);
  });
});
