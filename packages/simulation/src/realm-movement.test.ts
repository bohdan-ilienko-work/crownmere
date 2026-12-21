import { describe, expect, it } from 'vitest';
import { findLandRoute, limitRoute, provinceAt, worldContinentAt } from './atlas';
import type { Point } from './atlas';
import { declareWar, getDiplomaticPair } from './diplomacy';
import { actRealm, createRealm } from './realm';
import { distance, province, refreshRealmSight } from './realm-land';
import type { RealmAction, RealmState } from './realm-model';
import { forecastRealmFleetMarch, forecastRealmMarch, reconcileRealmMarchPermissions } from './realm-movement';
import { realmPassageDecision } from './realm-passage';
import { buildRealmArmy, buildRealmFleet } from './realm-turn';

const home = 'P01';
const destination = province('P17').gate;
const seaGoal: Point = [650, 350];
const at = (state: RealmState, id: string) => state.cities.find((city) => city.id === id)!;
const faction = (state: RealmState) => state.factions.find(({ id }) => id === 1)!;
const army = (state: RealmState, id: string) => state.armies.find((army) => army.id === id)!;
const fleet = (state: RealmState, id: string) => state.fleets.find((fleet) => fleet.id === id)!;

function fixture() {
  const state = createRealm({ player: 1, opponents: [4] });
  for (const city of state.cities) if (worldContinentAt(province(city.id).gate)?.id === 'west') city.owner = 1;
  return state;
}

function act(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function ownTurn(state: RealmState) {
  const turn = faction(state).turns;
  for (let attempt = 0; attempt < 8; attempt++) {
    state = act(state, { type: 'end-turn' });
    if (state.turn === 1 && faction(state).turns > turn) return state;
  }
  throw new Error('Expected another turn for the first faction');
}

function passage(state: RealmState) {
  getDiplomaticPair(state.diplomacy, 1, 4)!.treaties = [{ kind: 'passage', signedRound: state.round, grantor: 4 }];
}

function closePassage(state: RealmState) {
  getDiplomaticPair(state.diplomacy, 1, 4)!.treaties = [];
  reconcileRealmMarchPermissions(state);
}

describe('scheduled strategic marches', () => {
  it('uses the displayed land legs on successive own turns, including after loading a save', () => {
    let state = fixture();
    const id = at(state, home).armyId!;
    const forecast = forecastRealmMarch(state, id, destination)!;
    expect(forecast.legs.map(({ turn }) => turn)).toEqual([0, 1, 2, 3]);
    expect(forecast.stop).toEqual(destination);
    expect(forecast.legs[0].cost).toBeCloseTo(100);
    for (let index = 1; index < forecast.legs.length; index++) {
      expect(forecast.legs[index].points[0]).toEqual(forecast.legs[index - 1].points.at(-1));
    }
    state = act(state, { type: 'march', armyId: id, target: destination });
    expect(army(state, id).position).toEqual(forecast.legs[0].points.at(-1));
    expect(forecastRealmMarch(state, id)!.legs.map(({ turn }) => turn)).toEqual([1, 2, 3]);
    const saved = JSON.parse(JSON.stringify(state)) as RealmState;
    state = ownTurn(state);
    expect(ownTurn(saved)).toEqual(state);
    expect(army(state, id).position).toEqual(forecast.legs[1].points.at(-1));
    state = ownTurn(ownTurn(state));
    expect(army(state, id).position).toEqual(destination);
    expect(at(state, 'P17').armyId).toBe(id);
    expect(army(state, id).marchOrder).toBeUndefined();
  });

  it('moves a detached squad independently and lets the owner cancel its future legs', () => {
    let state = fixture();
    const origin = at(state, home).armyId!;
    const squad = army(state, origin).units[0];
    const forecast = forecastRealmMarch(state, origin, destination, squad.id)!;
    state = act(state, { type: 'march-unit', armyId: origin, unitId: squad.id, target: destination });
    const column = state.armies.find((group) => group.id !== origin && group.units.some(({ id }) => id === squad.id))!;
    expect(column.position).toEqual(forecast.legs[0].points.at(-1));
    expect(column.units).toEqual([squad]);
    expect(army(state, origin).position).toEqual(province(home).gate);
    expect(army(state, origin).marchOrder).toBeUndefined();
    state = ownTurn(state);
    expect(army(state, column.id).position).toEqual(forecast.legs[1].points.at(-1));
    const stop = army(state, column.id).position;
    state = ownTurn(act(state, { type: 'cancel-march', groupId: column.id }));
    expect(army(state, column.id).position).toEqual(stop);
    expect(army(state, column.id).marchOrder).toBeUndefined();
  });

  it('revalidates later territory before reaching its border and cancels instead of silently diverting', () => {
    let state = fixture();
    const id = at(state, home).armyId!;
    at(state, 'P21').owner = 4;
    passage(state);
    refreshRealmSight(state);
    state = act(state, { type: 'march', armyId: id, target: destination });
    const stop = army(state, id).position;
    expect(provinceAt(stop)?.id).not.toBe('P21');
    expect(army(state, id).marchOrder?.route.points.some((point) => provinceAt(point)?.id === 'P21')).toBe(true);
    closePassage(state);
    expect(army(state, id).marchOrder).toBeUndefined();
    expect(army(state, id).position).toEqual(stop);
    const notice = realmPassageDecision(state)!;
    expect(notice).toMatchObject({ stage: 'notice', owner: 4, armyId: id });
    reconcileRealmMarchPermissions(state);
    expect(state.passages).toHaveLength(1);
    state = ownTurn(act(state, { type: 'answer-passage', id: notice.id, choice: 'acknowledge' }));
    expect(army(state, id).position).toEqual(stop);
  });

  it('cancels a guest already inside closed territory and hands its position to the withdrawal system', () => {
    let state = fixture();
    const id = at(state, home).armyId!;
    at(state, 'P21').owner = 4;
    passage(state);
    state = act(state, { type: 'march', armyId: id, target: destination });
    state = ownTurn(state);
    const inside = army(state, id).position;
    expect(provinceAt(inside)?.id).toBe('P21');
    closePassage(state);
    expect(army(state, id).position).toEqual(inside);
    expect(army(state, id).marchOrder).toBeUndefined();
    expect(realmPassageDecision(state)).toMatchObject({ stage: 'visitor', owner: 4, armyId: id, provinceId: 'P21' });
  });

  it('revalidates the previously chosen route of a dispatch column when passage expires', () => {
    let state = fixture();
    const source = at(state, home).armyId!;
    const target = buildRealmArmy(state, 1, destination, [{ id: 'target', kind: 'P', strength: 100 }], null);
    at(state, 'P21').owner = 4;
    passage(state);
    state = act(state, { type: 'transfer', armyId: source, unitIds: [army(state, source).units[0].id], targetArmyId: target.id });
    const column = state.armies.find(({ dispatch }) => dispatch?.destinationArmyId === target.id)!;
    expect(column.dispatch?.route?.points.some((point) => provinceAt(point)?.id === 'P21')).toBe(true);
    closePassage(state);
    expect(army(state, column.id).dispatch).toBeUndefined();
    expect(army(state, column.id).position).toEqual(column.position);
    expect(army(state, column.id).units).toEqual(column.units);
    expect(realmPassageDecision(state)).toMatchObject({ stage: 'notice', owner: 4, armyId: column.id });
  });

  it('stops a scheduled army at newly encountered enemies and leaves the encounter to the player', () => {
    let state = fixture();
    const id = at(state, home).armyId!;
    state = act(state, { type: 'march', armyId: id, target: destination });
    const next = limitRoute(army(state, id).marchOrder!.route, 48).points.at(-1)!;
    const enemy = buildRealmArmy(state, 4, next, [{ id: 'enemy', kind: 'L', strength: 100 }], null);
    expect(declareWar(state.diplomacy, 4, 1).ok).toBe(true);
    state = ownTurn(state);
    expect(distance(army(state, id).position, army(state, enemy.id).position)).toBeCloseTo(8);
    expect(army(state, id).marchOrder).toBeUndefined();
    expect(state.pending).toBeNull();
  });

  it('advances a fleet along its own water legs and stops at a newly positioned hostile fleet', () => {
    let state = fixture();
    const id = state.fleets.find(({ faction }) => faction === 1)!.id;
    const forecast = forecastRealmFleetMarch(state, id, seaGoal)!;
    expect(forecast.legs.map(({ turn }) => turn)).toEqual([0, 1, 2]);
    expect(forecast.stop).toEqual(seaGoal);
    state = act(state, { type: 'fleet-march', fleetId: id, target: seaGoal });
    expect(fleet(state, id).position).toEqual(forecast.legs[0].points.at(-1));
    const atSea = state;
    state = ownTurn(state);
    expect(fleet(state, id).position).toEqual(forecast.legs[1].points.at(-1));
    const completed = ownTurn(state);
    expect(fleet(completed, id).position).toEqual(seaGoal);
    expect(fleet(completed, id).marchOrder).toBeUndefined();

    const route = fleet(atSea, id).marchOrder!.route;
    const next = limitRoute(route, 48).points.at(-1)!;
    const enemy = buildRealmFleet(atSea, 4, next, [{ id: 'enemy-boat', kind: 'boat', condition: 100 }]);
    expect(declareWar(atSea.diplomacy, 4, 1).ok).toBe(true);
    const stopped = ownTurn(atSea);
    expect(distance(fleet(stopped, id).position, fleet(stopped, enemy.id).position)).toBeCloseTo(8);
    expect(fleet(stopped, id).marchOrder).toBeUndefined();
    expect(stopped.pending).toBeNull();
  });

  it('cancels an approved sea destination when that specific foreign berth closes', () => {
    let state = fixture();
    const id = state.fleets.find(({ faction }) => faction === 1)!.id;
    passage(state);
    const dock = province('P13').dock!;
    state = act(state, { type: 'fleet-march', fleetId: id, target: dock });
    expect(fleet(state, id).marchOrder?.dockId).toBe('P13');
    const stop = fleet(state, id).position;
    closePassage(state);
    expect(fleet(state, id).position).toEqual(stop);
    expect(fleet(state, id).marchOrder).toBeUndefined();
    expect(realmPassageDecision(state)).toMatchObject({ stage: 'notice', owner: 4, armyId: id, fleet: true, provinceId: 'P13' });
  });

  it('can schedule a new route after exhausting movement and cancels it with an explicit order', () => {
    let state = fixture();
    const id = at(state, home).armyId!;
    army(state, id).movement = 0;
    const first = findLandRoute(army(state, id).position, destination)!;
    const old = limitRoute(first, 192).points.at(-1)!;
    state = act(state, { type: 'march', armyId: id, target: old });
    expect(forecastRealmMarch(state, id)?.legs[0].turn).toBe(1);
    state = act(state, { type: 'march', armyId: id, target: destination });
    expect(army(state, id).marchOrder?.target).toEqual(destination);
    state = ownTurn(act(state, { type: 'cancel-march', groupId: id }));
    expect(army(state, id).position).toEqual(province(home).gate);
  });
});
