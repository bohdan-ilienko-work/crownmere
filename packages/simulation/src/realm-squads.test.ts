import { describe, expect, it } from 'vitest';
import { atlas } from './atlas';
import type { Point } from './atlas';
import { actRealm, createRealm, planRealmUnitMarch } from './realm';
import type { RealmAction, RealmState } from './realm-model';

function commit(state: RealmState, action: RealmAction): RealmState {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function roadPoint(place: string, steps: number): Point {
  const city = atlas.provinces.find(({ id }) => id === place)!;
  const road = atlas.roads.find(({ from, to }) => from === place || to === place)!;
  const approach = road.from === place ? road.centerline[1] : road.centerline.at(-2)!;
  const dx = approach[0] - city.gate[0];
  const dz = approach[1] - city.gate[1];
  const length = Math.hypot(dx, dz);
  return [city.gate[0] + dx * steps / length, city.gate[1] + dz * steps / length];
}

describe('separate strategic squads', () => {
  it('moves individual squads into real groups with conserved movement and recruits a sixth army', () => {
    let state = createRealm({ player: 1, opponentCount: 1 });
    const source = state.armies.find(({ faction }) => faction === state.player)!;
    source.units.push({ id: 'scenario-reinforcement', kind: 'H', strength: 75 });
    const selected = source.units.slice(0, 4);
    const originalCommander = source.commanderId;
    const city = source.cityId!;
    let charged = 0;
    for (const [index, unit] of selected.entries()) {
      const target = roadPoint(city, 2 * (index + 1));
      const plan = planRealmUnitMarch(state, source.id, unit.id, target)!;
      expect(plan).toMatchObject({ detaches: true, stop: target, movement: 0 });
      charged += plan.route.cost;
      state = commit(state, { type: 'march-unit', armyId: source.id, unitId: unit.id, target });
      const detached = state.armies.find((army) => army.id !== source.id && army.units.some(({ id }) => id === unit.id))!;
      expect(detached).toMatchObject({ position: target, units: [unit], movement: 0 });
      expect(detached.marchPath?.at(-1)).toEqual(target);
      expect(detached.commanderId).not.toBe(originalCommander);
    }
    const remaining = state.armies.find(({ id }) => id === source.id)!;
    expect(remaining).toMatchObject({ commanderId: originalCommander, units: [{ id: 'scenario-reinforcement', strength: 75 }], cityId: city });
    expect(remaining.movement + charged).toBeCloseTo(source.movement);
    const secondTown = state.cities.find(({ owner, id }) => owner === state.player && id !== city)!;
    state = commit(state, { type: 'recruit', cityId: secondTown.id, kind: 'M' });
    expect(state.armies.filter(({ faction }) => faction === state.player)).toHaveLength(5);
    do state = commit(state, { type: 'end-turn' }); while (state.turn !== state.player);
    const owned = state.armies.filter(({ faction }) => faction === state.player);
    expect(owned).toHaveLength(6);
    expect(owned.filter(({ commanderId }) => commanderId).map(({ id }) => id)).toEqual([source.id]);
    expect(state.heroes.heroes.filter(hero => hero.profession === 'general' && hero.factionId === source.faction)).toHaveLength(1);

    const invalid = actRealm(state, { type: 'march-unit', armyId: source.id, unitId: selected[0].id, target: roadPoint(city, 11) });
    expect(invalid.error).toBeDefined();
    expect(invalid.state).toBe(state);
    const one = commit(state, { type: 'march-unit', armyId: source.id, unitId: remaining.units[0].id, target: roadPoint(city, 12) });
    expect(one.armies.filter(({ faction }) => faction === state.player)).toHaveLength(6);
    expect(one.armies.find(({ id }) => id === source.id)).toMatchObject({ commanderId: originalCommander, position: roadPoint(city, 12) });
  });

  it('reserves the encounter fee for a detached combat squad and leaves the parent at its city', () => {
    const state = createRealm({ player: 1, opponentCount: 1 });
    const source = state.armies.find(({ faction }) => faction === state.player)!;
    const unit = source.units[0];
    const goal = atlas.provinces.find(({ id }) => id === 'P03')!;
    expect(planRealmUnitMarch(state, source.id, unit.id, goal.gate)?.contact).toBeNull();
    const plan = planRealmUnitMarch(state, source.id, unit.id, goal.gate, false)!;
    expect(plan).toMatchObject({ detaches: true, contact: { kind: 'city', id: goal.id }, movement: 10 });
    const command = commit(state, { type: 'march-unit', armyId: source.id, unitId: unit.id, target: goal.gate });
    const ready = command.armies.find(({ units }) => units.some(({ id }) => id === unit.id))!;
    expect(ready.movement).toBe(10);
    expect(command.armies.find(({ id }) => id === source.id)).toMatchObject({ cityId: source.cityId });
    expect(plan.parentMovement! + ready.movement + plan.route.cost).toBeCloseTo(source.movement);
    const meeting = commit(command, { type: 'assault', armyId: ready.id, cityId: goal.id });
    expect(meeting.pending?.attackerId).toBe(ready.id);
  });

  it('keeps both groups mobile after an adjacent transfer split', () => {
    const state = createRealm({ player: 1, opponentCount: 1 });
    const source = state.armies.find(({ faction }) => faction === state.player)!;
    const unit = source.units[0];
    const target = roadPoint(source.cityId!, 0.75);
    const changed = commit(state, { type: 'transfer', armyId: source.id, unitIds: [unit.id], target });
    const child = changed.armies.find(({ units }) => units.some(({ id }) => id === unit.id))!;
    const parent = changed.armies.find(({ id }) => id === source.id)!;
    expect(child.movement).toBeGreaterThan(0);
    expect(parent.movement).toBeGreaterThan(child.movement);
    expect(parent.movement + child.movement).toBeLessThan(source.movement);
    const marched = commit(changed, { type: 'march-unit', armyId: child.id, unitId: unit.id, target: roadPoint(source.cityId!, 5) });
    expect(marched.armies.find(({ id }) => id === child.id)?.position).toEqual(roadPoint(source.cityId!, 5));
  });
});
