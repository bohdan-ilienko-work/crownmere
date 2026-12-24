import { describe, expect, it } from 'vitest';
import { atlas, portLandingPoint, worldContinentAt } from './atlas';
import { declareWar, offerAgreement, respondToAgreement } from './diplomacy';
import { heroAvailability } from './heroes';
import { actRealm, createRealm, planRealmDisembark, planRealmFleet, planRealmMarch, realmDisembarkProblem, realmEmbarkProblem, realmFleetCargo,
  realmFleetTransportCapacity, realmFleetTransportLoad, realmIncome, realmTradeHarborPair } from './realm';
import type { RealmAction, RealmState } from './realm';
import { chooseRealmBotAction } from './realm-ai';
import { refreshRealmSight, realmVisibleTo } from './realm-land';
import { buildRealmFleet } from './realm-turn';

const port = (id: string) => atlas.provinces.find((entry) => entry.id === id)!;

function commit(state: RealmState, action: RealmAction): RealmState {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function nextOwnTurn(state: RealmState): RealmState {
  do state = commit(state, { type: 'end-turn' }); while (state.turn !== state.player);
  return state;
}

function starter() {
  const state = createRealm({ player: 1, opponentCount: 1 });
  const army = state.armies.find(({ faction }) => faction === 1)!;
  const fleet = state.fleets.find(({ faction }) => faction === 1)!;
  return { state, army, fleet };
}

function embark(state: RealmState, armyId: string, fleetId: string) {
  return commit(state, { type: 'embark', armyId, fleetId, portId: 'P01' });
}

describe('naval army transport', () => {
  it.each(['P05', 'P25', 'P27'])('loads the whole army, survives a saved voyage, and lands at neutral harbor %s', (destination) => {
    const setup = starter();
    const { army, fleet } = setup;
    expect(realmFleetTransportCapacity(fleet)).toBe(4);
    const upkeep = realmIncome(setup.state, 1).landUpkeep;
    let state = embark(setup.state, army.id, fleet.id);
    expect(realmFleetTransportLoad(state, fleet.id)).toBe(4);
    expect(realmFleetCargo(state, fleet.id)[0]).toMatchObject({ id: army.id, commanderId: army.commanderId, units: army.units, cityId: null, embarkedOn: fleet.id });
    expect(state.cities.find(({ id }) => id === 'P01')?.armyId).toBeNull();
    expect(realmIncome(state, 1).landUpkeep).toBe(upkeep);
    expect(planRealmMarch(state, army.id, port('P02').gate)).toBeNull();
    const goal = port(destination);
    expect(worldContinentAt(port('P01').gate)?.id).not.toBe(worldContinentAt(goal.gate)?.id);
    expect(realmDisembarkProblem(state, army.id, fleet.id, goal.id)).toBeTruthy();
    for (let turn = 0; turn < 7 && !planRealmDisembark(state, army.id, fleet.id, goal.id); turn++) {
      const route = planRealmFleet(state, fleet.id, goal.dock!);
      if (route && route.route.cost > 0) {
        state = commit(state, { type: 'fleet-march', fleetId: fleet.id, target: goal.dock! });
        const moving = state.fleets.find(({ id }) => id === fleet.id)!;
        expect(moving.marchPath?.at(-1)).toEqual(moving.position);
        expect(realmFleetCargo(state, fleet.id)[0].position).toEqual(moving.position);
      }
      if (!planRealmDisembark(state, army.id, fleet.id, goal.id)) state = nextOwnTurn(JSON.parse(JSON.stringify(state)));
    }
    const preview = planRealmDisembark(state, army.id, fleet.id, goal.id)!;
    expect(preview).toMatchObject({ position: portLandingPoint(goal), hostile: true, movementCost: 10 });
    const before = state.fleets.find(({ id }) => id === fleet.id)!.movement;
    state = commit(state, { type: 'disembark', armyId: army.id, fleetId: fleet.id, portId: goal.id });
    expect(state.fleets.find(({ id }) => id === fleet.id)?.movement).toBeCloseTo(before - 10);
    expect(state.armies.find(({ id }) => id === army.id)).toMatchObject({
      position: preview.position, commanderId: army.commanderId, units: army.units, movement: 0, cityId: null,
    });
    expect(realmFleetCargo(state, fleet.id)).toEqual([]);
    expect(state.cities.find(({ id }) => id === goal.id)?.owner).toBeNull();
    state = nextOwnTurn(state);
    expect(planRealmMarch(state, army.id, goal.gate)?.contact).toMatchObject({ kind: 'city', id: goal.id });
  });

  it('requires sufficient capacity and passage to use a peaceful foreign harbor', () => {
    const { state, army, fleet } = starter();
    const starterShips = fleet.ships;
    fleet.ships = starterShips.slice(0, 1);
    expect(realmEmbarkProblem(state, army.id, fleet.id, 'P01')).toBe('The fleet has too little room for the whole army.');
    fleet.ships = starterShips;
    let crossing = embark(state, army.id, fleet.id);
    const guestPort = port('P13');
    const defending = crossing.fleets.find(({ faction }) => faction === 4)!;
    defending.position = [guestPort.dock![0], guestPort.dock![1] - 12];
    crossing.fleets.find(({ id }) => id === fleet.id)!.position = guestPort.dock!;
    expect(realmDisembarkProblem(crossing, army.id, fleet.id, guestPort.id)).toContain('right of passage');
    expect(offerAgreement(crossing.diplomacy, 1, 4, 'passage').ok).toBe(true);
    expect(respondToAgreement(crossing.diplomacy, 4, crossing.diplomacy.pending!.id, true).ok).toBe(true);
    expect(planRealmDisembark(crossing, army.id, fleet.id, guestPort.id)).toMatchObject({ hostile: false, movementCost: 0 });
    crossing = commit(crossing, { type: 'disembark', armyId: army.id, fleetId: fleet.id, portId: guestPort.id });
    expect(crossing.cities.find(({ id }) => id === guestPort.id)?.owner).toBe(4);
  });

  it('keeps embarked armies out of the land sight layer and transfers cargo without changing identities', () => {
    const { state, army, fleet } = starter();
    const second = buildRealmFleet(state, 1, [fleet.position[0], fleet.position[1] + 5], [
      { id: 'cargo-s1', kind: 'boat', condition: 100 }, { id: 'cargo-s2', kind: 'boat', condition: 100 },
    ]);
    second.movement = 100;
    let loaded = embark(state, army.id, fleet.id);
    loaded = commit(loaded, { type: 'transfer-cargo', armyId: army.id, fromFleetId: fleet.id, toFleetId: second.id });
    expect(realmFleetCargo(loaded, fleet.id)).toEqual([]);
    expect(realmFleetCargo(loaded, second.id)[0]).toMatchObject({ id: army.id, units: army.units, commanderId: army.commanderId, position: second.position });
    expect(loaded.seen[4]?.some(({ id }) => id === army.id)).toBe(false);
    const detachedFromFleet = { ...loaded, fleets: [] };
    expect(realmVisibleTo(detachedFromFleet, 1, [second.position[0], second.position[1] + 47])).toBe(false);
  });

  it('prevents breaking up a loaded carrier and moves cargo intact when whole fleets merge', () => {
    const { state, army, fleet } = starter();
    const target = buildRealmFleet(state, 1, [fleet.position[0], fleet.position[1] + 4], [{ id: 'merge-reserve', kind: 'boat', condition: 100 }]);
    target.movement = 100;
    const loaded = embark(state, army.id, fleet.id);
    expect(actRealm(loaded, { type: 'disband', unitIds: [fleet.ships[0].id] })).toMatchObject({ state: loaded, error: expect.any(String) });
    const divided = actRealm(loaded, { type: 'transfer-ships', fleetId: fleet.id, shipIds: [fleet.ships[0].id], targetFleetId: target.id });
    expect(divided.state).toBe(loaded);
    expect(divided.error).toContain('too little room');
    const merged = commit(loaded, { type: 'transfer-ships', fleetId: fleet.id, shipIds: fleet.ships.map(({ id }) => id), targetFleetId: target.id });
    expect(merged.fleets.find(({ id }) => id === fleet.id)).toBeUndefined();
    expect(realmFleetCargo(merged, target.id)[0]).toMatchObject({ id: army.id, position: target.position, units: army.units, commanderId: army.commanderId });
  });

  it('carries the same army and commander along with a surviving retreating fleet', () => {
    const { state, army, fleet } = starter();
    let loaded = embark(state, army.id, fleet.id);
    loaded = commit(loaded, { type: 'fleet-march', fleetId: fleet.id, target: [360, 200] });
    expect(declareWar(loaded.diplomacy, 1, 4).ok).toBe(true);
    const opponent = loaded.fleets.find(({ faction }) => faction === 4)!;
    opponent.position = [360, 206];
    loaded = commit(loaded, { type: 'engage-fleet', fleetId: fleet.id, targetId: opponent.id });
    loaded = commit(loaded, { type: 'answer-battle', choice: 'auto' });
    const result = {
      id: loaded.pending!.id, winner: 'defender' as const, reason: 'timeout' as const, tick: 3000,
      ships: Object.fromEntries([...fleet.ships, ...opponent.ships].map((ship) => [ship.id, 80])),
    };
    const escaped = commit(loaded, { type: 'apply-naval-battle', result });
    expect(escaped.fleets.find(({ id }) => id === fleet.id)).toMatchObject({ position: [360, 176], retreated: true, movement: 0 });
    expect(realmFleetCargo(escaped, fleet.id)[0]).toMatchObject({ id: army.id, commanderId: army.commanderId, units: army.units, position: [360, 176] });
  });

  it.each([true, false])('loses boarded troops in combat when their fleet sinks or remaining capacity is insufficient (%s)', (sink) => {
    const { state, army, fleet } = starter();
    let loaded = embark(state, army.id, fleet.id);
    expect(declareWar(loaded.diplomacy, 1, 4).ok).toBe(true);
    const opponent = loaded.fleets.find(({ faction }) => faction === 4)!;
    opponent.position = [fleet.position[0], fleet.position[1] + 6];
    loaded = commit(loaded, { type: 'engage-fleet', fleetId: fleet.id, targetId: opponent.id });
    loaded = commit(loaded, { type: 'answer-battle', choice: 'auto' });
    const id = loaded.pending!.id;
    const result = {
      id, winner: sink ? 'defender' as const : 'attacker' as const, reason: 'destroyed' as const, tick: 20,
      ships: Object.fromEntries([...fleet.ships.map((ship, index) => [ship.id, !sink && index === 0 ? 50 : 0]),
        ...opponent.ships.map((ship) => [ship.id, sink ? 80 : 0])]),
    };
    loaded = commit(loaded, { type: 'apply-naval-battle', result });
    expect(loaded.armies.find(({ id }) => id === army.id)).toBeUndefined();
    expect(Boolean(loaded.fleets.find(({ id }) => id === fleet.id))).toBe(!sink);
    const commander = loaded.heroes.heroes.find(({ id }) => id === army.commanderId)!;
    expect(commander.groupId).toBeNull();
    expect(heroAvailability(commander, loaded.factions.find(({ id }) => id === 1)!.turns + 1)).toBe('wounded');
    const reapplied = commit(loaded, { type: 'apply-naval-battle', result });
    expect(reapplied.log).toEqual(loaded.log);
  });

  it('has a bot load its army and sail toward a wartime harbor on another continent', () => {
    let state = createRealm({ player: 2 });
    const army = state.armies.find(({ faction }) => faction === 1)!;
    const fleet = state.fleets.find(({ faction }) => faction === 1)!;
    const defender = state.fleets.find(({ faction }) => faction === 2)!;
    defender.position = [658, 95];
    const east = port('P05').dock!;
    buildRealmFleet(state, 1, [east[0] - 22, east[1]], [{ id: 'observer', kind: 'boat', condition: 100 }]).movement = 0;
    refreshRealmSight(state);
    expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
    state.botActions = 1;
    const board = chooseRealmBotAction(state);
    expect(board).toEqual({ type: 'embark', armyId: army.id, fleetId: fleet.id, portId: 'P01', destinationPortId: 'P05' });
    state = commit(state, board);
    const sail = chooseRealmBotAction(state);
    expect(sail).toEqual({ type: 'fleet-march', fleetId: fleet.id, target: port('P05').dock });
    state = commit(state, sail);
    expect(state.fleets.find(({ id }) => id === fleet.id)!.position).not.toEqual(fleet.position);
    expect(realmFleetCargo(state, fleet.id)[0].id).toBe(army.id);
  });

  it('can recruit a fourth fleet and needs an open port on both sides of intercontinental trade', () => {
    let state = createRealm({ player: 1 });
    const dock = port('P01').dock!;
    state.fleets.find(({ faction }) => faction === 1)!.position = [dock[0], dock[1] + 10];
    for (const offset of [2, 4]) buildRealmFleet(state, 1, [dock[0] + offset, dock[1] + 12], [{ id: `reserve-${offset}`, kind: 'boat', condition: 100 }]);
    state = commit(state, { type: 'recruit-ship', cityId: 'P01', kind: 'boat' });
    expect(state.fleets.filter(({ faction }) => faction === 1)).toHaveLength(3);
    do state = commit(state, { type: 'end-turn' }); while (state.turn !== 1);
    expect(state.fleets.filter(({ faction }) => faction === 1)).toHaveLength(4);
    expect(realmTradeHarborPair(state, 1, 4, false, 'P01')).toMatchObject({ market: 'overseas', portId: 'P01', partnerPortId: 'P13' });
    expect(declareWar(state.diplomacy, 2, 4).ok).toBe(true);
    const hostile = state.fleets.find(({ faction }) => faction === 2)!;
    const partnerDock = port('P13').dock!;
    hostile.position = [partnerDock[0], partnerDock[1] - 6];
    expect(realmTradeHarborPair(state, 1, 4)).toBeNull();
    // Both the capital and the secondary coastal province retain their local voyages.
    expect(realmIncome(state, 1).portIncome).toBe(50);
  });
});
