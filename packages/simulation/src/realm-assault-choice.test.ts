import { expect, it } from 'vitest';
import { atlas } from './atlas';
import { actRealm, createRealm, realmAssaultProblem } from './realm';
import { distance } from './realm-land';

function reachGates() {
  const opening = createRealm({ player: 1, opponentCount: 1 });
  const result = actRealm(opening, { type: 'march', armyId: opening.armies[0].id, target: atlas.provinces[2].gate });
  expect(result.error).toBeUndefined();
  const action = { type: 'assault', armyId: opening.armies[0].id, cityId: 'P03' } as const;
  const army = result.state.armies[0];
  expect(distance(army.position, atlas.provinces[2].gate)).toBeCloseTo(8);
  expect(realmAssaultProblem(result.state, army.id, 'P03')).toBeUndefined();
  return { state: result.state, army, action };
}

it('uses the same contact budget for the assault button and the simulation', () => {
  const { state, army, action } = reachGates();
  army.movement = 9;
  expect(realmAssaultProblem(state, army.id, action.cityId)).toContain('10');
  expect(actRealm(state, action).state).toBe(state);
  expect(actRealm(state, { ...action, type: 'siege' }).state).toBe(state);
});

it('can convert an assault to a siege after reload, without paying twice or deploying troops', () => {
  const { state, army, action } = reachGates();
  army.movement = 10;
  const pending = actRealm(state, action).state;
  expect(pending.pending).toMatchObject({ mode: 'assault', phase: 'choice' });
  const siege = actRealm(JSON.parse(JSON.stringify(pending)), { type: 'reconsider-assault', choice: 'siege' });
  expect(siege.error).toBeUndefined();
  expect(siege.state).toMatchObject({ pending: null, phase: 'orders' });
  expect(siege.state.armies[0]).toMatchObject({ movement: 0, siegeCityId: 'P03', units: army.units });
  expect(siege.state.cities[2]).toMatchObject({ siegeArmyId: army.id, gate: 100, garrison: state.cities[2].garrison });
  expect(siege.state.applied).toEqual([]);
  expect(actRealm(siege.state, { type: 'reconsider-assault', choice: 'withdraw' }).state).toBe(siege.state);
});

it('withdraws the besieger to a valid position without casualties before battle only', () => {
  const { state, army, action } = reachGates();
  army.siegeCityId = 'P03';
  state.cities[2].siegeArmyId = army.id;
  const pending = actRealm(state, action).state;
  const withdraw = { type: 'reconsider-assault', choice: 'withdraw' } as const;
  const result = actRealm(pending, withdraw);
  expect(result.error).toBeUndefined();
  expect(result.state.cities[2].siegeArmyId).toBeNull();
  expect(result.state.armies[0]).toMatchObject({ siegeCityId: null, units: army.units, movement: 0, retreated: true });
  expect(distance(result.state.armies[0].position, army.position)).toBeCloseTo(24);
  for (const choice of ['manual', 'auto'] as const) {
    const started = actRealm(pending, { type: 'answer-battle', choice }).state;
    expect(actRealm(started, withdraw).state).toBe(started);
    expect(actRealm(started, { ...withdraw, choice: 'siege' }).state).toBe(started);
  }
});
