import { expect, it } from 'vitest';
import { atlas, worldContinentAt } from './atlas';
import { declareWar } from './diplomacy';
import { atWar, distance, province, realmCanEnter } from './realm-land';
import { chooseRealmBotAction } from './realm-ai';
import { actRealm, createRealm } from './realm';
import { realmCityIntel } from './realm-intel';
import { forecastRealmMarch } from './realm-movement';
import type { RealmState } from './realm-model';

function distantLandTarget() {
  const state = createRealm({ player: 2, opponents: [1, 3] });
  const army = state.armies.find(({ faction }) => faction === state.turn)!;
  const target = province('P17');
  const concealed = province('P04');
  for (const city of state.cities) if (worldContinentAt(province(city.id).gate)?.id === 'west') {
    city.owner = city.id === target.id ? 2 : distance(province(city.id).gate, concealed.gate) <= 56 ? 3 : state.turn;
  }
  state.fleets = [];
  state.armies = state.armies.filter(({ faction, id }) => faction !== state.turn || id === army.id);
  state.factions.find(({ id }) => id === state.turn)!.gold = 20;
  state.botActions = 1;
  state.cityIntel = { [state.turn]: { [target.id]: { owner: 2, round: state.round, source: 'vision' } } };
  state.seen[state.turn] = [];
  expect(state.turn).toBe(1);
  expect(declareWar(state.diplomacy, state.turn, 2).ok).toBe(true);
  return { state, army, target, concealed };
}

it('orders a bot army beyond one turn without using the hidden owner of a closer city', () => {
  const { state, army, target, concealed } = distantLandTarget();
  expect(realmCityIntel(state, state.turn, target.id).owner).toBe(2);
  expect(realmCityIntel(state, state.turn, concealed.id).status).toBe('unknown');
  const action = { type: 'march', armyId: army.id, target: target.gate } as const;
  expect(chooseRealmBotAction(state)).toEqual(action);
  state.cities.find(({ id }) => id === concealed.id)!.owner = 2;
  expect(realmCityIntel(state, state.turn, concealed.id).status).toBe('unknown');
  expect(chooseRealmBotAction(state)).toEqual(action);

  const first = actRealm(state, action);
  expect(first.error).toBeUndefined();
  const marching = first.state.armies.find(({ id }) => id === army.id)!;
  expect(marching.position).not.toEqual(army.position);
  expect(marching.marchOrder?.target).toEqual(target.gate);
  expect(forecastRealmMarch(first.state, army.id)!.legs.length).toBeGreaterThan(1);

  let next = JSON.parse(JSON.stringify(first.state)) as RealmState;
  const firstTurn = next.turnSerial;
  for (let attempt = 0; attempt < next.factions.length * 2 && (next.turn !== state.turn || next.turnSerial === firstTurn); attempt++) {
    const outcome = actRealm(next, { type: 'end-turn' });
    expect(outcome.error).toBeUndefined();
    next = outcome.state;
  }
  expect(next.turn).toBe(state.turn);
  const advanced = next.armies.find(({ id }) => id === army.id)!;
  expect(advanced.position).not.toEqual(marching.position);
  expect(advanced.marchOrder?.target).toEqual(target.gate);
  expect(advanced.marchPath?.[0]).toEqual(marching.position);
});

it('keeps the assigned route with movement left and can engage at observed contact', () => {
  const { state, army, target } = distantLandTarget();
  const first = actRealm(state, { type: 'march', armyId: army.id, target: target.gate });
  expect(first.error).toBeUndefined();
  const marching = first.state.armies.find(({ id }) => id === army.id)!;
  expect(marching.marchOrder?.target).toEqual(target.gate);
  marching.movement = 35;
  expect(chooseRealmBotAction(first.state).type).not.toBe('march');

  const enemy = first.state.armies.find(({ faction }) => faction === 2)!;
  first.state.cities.find(({ armyId }) => armyId === enemy.id)!.armyId = null;
  enemy.cityId = null;
  const [x, z] = marching.position;
  const previous = marching.marchPath!.at(-2)!;
  const fraction = Math.min(1, 4 / distance(previous, marching.position));
  enemy.position = [x + (previous[0] - x) * fraction, z + (previous[1] - z) * fraction];
  first.state.seen[state.turn] = [{ id: enemy.id, kind: 'army', owner: enemy.faction, position: enemy.position,
    round: state.round, visible: true, strength: 120 }];
  const action = chooseRealmBotAction(first.state);
  expect(action).toEqual({ type: 'engage', armyId: army.id, targetId: enemy.id });
  const contact = actRealm(first.state, action);
  expect(contact.error).toBeUndefined();
  expect(contact.state.pending).toBeTruthy();
  expect(contact.state.armies.find(({ id }) => id === army.id)?.marchOrder).toBeUndefined();
});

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

it('gives a port guard logistics before a professional skill', () => {
  const state = createRealm({ player: 2 });
  const docked = state.fleets.find(({ faction }) => faction === state.turn)!;
  const admiral = state.heroes.heroes.find(({ groupId }) => groupId === docked.id)!;
  admiral.experience = 12;
  state.botActions = 1;
  for (const branch of ['logistics', 'logistics', 'profession'] as const) {
    const action = chooseRealmBotAction(state);
    expect(action).toEqual({ type: 'learn-skill', heroId: admiral.id, branch });
    admiral.skills[branch]++;
  }
});

it('sends an individual squad to bolster a threatened city while keeping the main army intact', () => {
  const state = createRealm({ player: 2 });
  const army = state.armies.find(({ faction }) => faction === state.turn)!;
  const town = atlas.provinces.find(({ id }) => id === 'P02')!;
  const opponent = state.armies.find(({ faction }) => faction === 2)!;
  const source = state.cities.find(({ id }) => id === opponent.cityId)!;
  source.armyId = null;
  opponent.cityId = null;
  opponent.position = [town.gate[0] - 22, town.gate[1] - 24];
  expect(declareWar(state.diplomacy, state.turn, 2).ok).toBe(true);
  state.seen[state.turn] = [{
    id: opponent.id, kind: 'army', owner: opponent.faction, position: opponent.position, round: state.round, visible: true, strength: 120,
  }];
  state.botActions = 1;
  const action = chooseRealmBotAction(state);
  expect(action).toMatchObject({ type: 'march-unit', armyId: army.id, target: town.gate });
  const outcome = actRealm(state, action);
  expect(outcome.error).toBeUndefined();
  const reserve = outcome.state.armies.find(({ cityId }) => cityId === town.id)!;
  expect(reserve.units).toHaveLength(1);
  expect(outcome.state.armies.find(({ id }) => id === army.id)?.units).toHaveLength(3);
});

it('recruits a fifth independent field army when the frontier has no support', () => {
  const state = createRealm({ player: 2 });
  const capital = state.armies.find(({ faction }) => faction === state.turn)!;
  const town = atlas.provinces.find(({ id }) => id === 'P02')!;
  const rival = state.armies.find(({ faction }) => faction === 2)!;
  capital.units = capital.units.slice(0, 1);
  for (let i = 1; i <= 3; i++) state.armies.push({
    ...capital, id: `army-reserve-${i}`, cityId: null, position: [capital.position[0] + i, capital.position[1]],
    units: [{ ...capital.units[0], id: `reserve-unit-${i}` }],
  });
  expect(declareWar(state.diplomacy, state.turn, 2).ok).toBe(true);
  state.seen[state.turn] = [{
    id: rival.id, kind: 'army', owner: rival.faction, position: [town.gate[0] - 25, town.gate[1]], round: state.round,
    visible: true, strength: 120,
  }];
  state.botActions = 1;
  const action = chooseRealmBotAction(state);
  expect(action).toEqual({ type: 'recruit', cityId: town.id, kind: 'M' });
  const side = state.turn;
  let recruited = actRealm(state, action);
  expect(recruited.error).toBeUndefined();
  expect(recruited.state.armies.filter(({ faction }) => faction === side)).toHaveLength(4);
  do recruited = actRealm(recruited.state, { type: 'end-turn' }); while (!recruited.error && recruited.state.turn !== side);
  expect(recruited.error).toBeUndefined();
  expect(recruited.state.armies.filter(({ faction }) => faction === side)).toHaveLength(5);
});

it('starts one affordable core-city project while preserving gold for the army', () => {
  const state = createRealm({ player: 2 });
  const faction = state.factions.find(({ id }) => id === state.turn)!;
  faction.gold = 800;
  faction.stock = { food: 80, timber: 80, stone: 80, iron: 80 };
  const action = chooseRealmBotAction(state);
  expect(action).toMatchObject({ type: 'build-city', cityId: 'P01' });
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  const town = result.state.cities.find(({ id }) => id === 'P01')!;
  expect(town.development?.project).toBeTruthy();
  expect(result.state.factions.find(({ id }) => id === state.turn)!.gold).toBeGreaterThanOrEqual(140);
  expect(chooseRealmBotAction(result.state).type).not.toBe('build-city');
});

it('starts the stables before more expensive siege workshops when the capital can afford it', () => {
  const state = createRealm({ player: 2 });
  const capital = state.cities.find(({ id }) => id === 'P01')!;
  const faction = state.factions.find(({ id }) => id === state.turn)!;
  faction.gold = 800;
  faction.stock = { food: 80, timber: 80, stone: 80, iron: 80 };
  capital.development!.level = 4;
  capital.development!.districts.forge = 1;
  capital.development!.districts['sword-school'] = 1;
  capital.development!.districts['spear-school'] = 1;
  state.round = 4;
  const action = chooseRealmBotAction(state);
  expect(action).toEqual({ type: 'build-city', cityId: capital.id, project: { kind: 'district', district: 'stables' } });
  expect(actRealm(state, action).error).toBeUndefined();
});

it.each([
  ['ENG', { forge: 1 }, 1],
  ['RS', { stables: 1 }, 1],
  ['RW', { forge: 1, stables: 1 }, 1],
  ['RB', { forge: 1, stables: 2 }, 1],
  ['RAM', { forge: 1, stables: 2, workshop: 1 }, 1],
  ['BAL', { forge: 1, stables: 2, workshop: 2 }, 1],
  ['CAT', { forge: 1, stables: 2, workshop: 2 }, 10],
  ['TREB', { forge: 1, stables: 2, workshop: 3 }, 14],
] as const)('recruits %s when a developed wartime capital can support the cost', (kind, districts, round) => {
  const state = createRealm({ player: 2 });
  const capital = state.cities.find(({ id }) => id === 'P01')!;
  const faction = state.factions.find(({ id }) => id === state.turn)!;
  faction.gold = 800;
  Object.assign(capital.development!.districts, districts);
  capital.development!.level = 6;
  state.round = round;
  state.firstOrder = true;
  state.botActions = 1;
  expect(declareWar(state.diplomacy, state.turn, 2).ok).toBe(true);
  const action = chooseRealmBotAction(state);
  expect(action).toEqual({ type: 'recruit', cityId: capital.id, kind });
  expect(actRealm(state, action).error).toBeUndefined();
});

it('uses an affordable siege engine and prefers support when the army already has one', () => {
  const state = createRealm({ player: 2 });
  const city = state.cities.find(({ id }) => id === 'P01')!;
  const army = state.armies.find(({ id }) => id === city.armyId)!;
  state.factions.find(({ id }) => id === state.turn)!.gold = 245;
  city.development!.level = 6;
  Object.assign(city.development!.districts, { forge: 1, workshop: 3 });
  state.round = 14;
  state.firstOrder = true;
  state.botActions = 1;
  expect(declareWar(state.diplomacy, state.turn, 2).ok).toBe(true);
  expect(chooseRealmBotAction(state)).toEqual({ type: 'recruit', cityId: city.id, kind: 'CAT' });

  army.units[0].kind = 'CAT';
  expect(chooseRealmBotAction(state)).toEqual({ type: 'recruit', cityId: city.id, kind: 'ENG' });
});
