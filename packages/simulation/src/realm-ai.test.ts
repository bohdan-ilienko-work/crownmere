import { expect, it } from 'vitest';
import { atlas } from './atlas';
import { atWar, realmCanEnter } from './realm-land';
import { chooseRealmBotAction } from './realm-ai';
import { actRealm, createRealm } from './realm';

it('scouts a reachable frontier even after every neutral city has been claimed', () => {
  const state = createRealm({ player: 2 });
  for (const city of state.cities) city.owner = atlas.provinces.find(({ id }) => id === city.id)!.sector;
  const army = state.armies.find(({ faction }) => faction === state.turn)!;
  const reserveTown = atlas.provinces.find(({ id }) => id === 'P04')!;
  const reserve = {
    ...army, id: 'reserve', cityId: reserveTown.id, position: reserveTown.gate,
    units: army.units.map((unit) => ({ ...unit, id: `reserve-${unit.id}` })),
  };
  state.armies.push(reserve);
  state.cities.find(({ id }) => id === reserveTown.id)!.armyId = reserve.id;
  state.botActions = 1;

  const action = chooseRealmBotAction(state);
  expect(action).toMatchObject({ type: 'march', armyId: army.id });
  const outcome = actRealm(state, action);
  expect(outcome.error).toBeUndefined();
  const position = outcome.state.armies.find(({ id }) => id === army.id)!.position;
  expect(position).not.toEqual(army.position);
  expect(realmCanEnter(outcome.state, state.turn, position)).toBe(true);
  expect(atWar(outcome.state, state.turn, 2)).toBe(false);
});
