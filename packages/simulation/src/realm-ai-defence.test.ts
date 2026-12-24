import { expect, it } from 'vitest';
import { provinceAt, worldForestAt } from './atlas';
import type { Point } from './atlas';
import { createBattle, battleUnitVisibleTo, stepBattle } from './battle';
import { declareWar, getDiplomaticPair } from './diplomacy';
import { heroForGroup } from './heroes';
import { actRealm, advanceRealmBot, createRealm } from './realm';
import { chooseRealmBotAction } from './realm-ai';
import { planRealmDefence } from './realm-ai-defence';
import { realmCitiesIntel, refreshRealmSight } from './realm-intel';
import { authorizedRealmRoute, CONTACT_RANGE, distance, MAX_RELIEF_COST, province, realmBattleTerrain, REINFORCEMENT_RANGE } from './realm-land';
import type { RealmState } from './realm-model';
import { realmPortReliefProblem } from './realm-port-actions';

function fixture(cityId = 'P01') {
  const state = createRealm({ player: 2, opponents: [1, 3] });
  const city = state.cities.find(({ id }) => id === cityId)!;
  const army = state.armies.find(({ faction }) => faction === state.turn)!;
  const foe = state.armies.find(({ faction }) => faction === 2)!;
  const gate = province(city.id).gate;
  state.cities.find(({ id }) => id === army.cityId)!.armyId = null;
  state.cities.find(({ id }) => id === foe.cityId)!.armyId = null;
  foe.cityId = null;
  city.owner = state.turn;
  army.cityId = city.id;
  city.armyId = army.id;
  army.position = gate;
  state.botActions = 1;
  expect(declareWar(state.diplomacy, state.turn, 2).ok).toBe(true);
  const position = (point: Point, force: number) => {
    foe.position = point;
    foe.units = Array.from({ length: force }, (_, index) => ({ id: 'enemy-' + index, kind: 'P', strength: 100 }));
    refreshRealmSight(state);
  };
  return { state, army, city, gate, foe, position };
}

function strategy(state: RealmState) {
  return planRealmDefence(state, state.cities.filter(({ owner }) => owner === state.turn), state.armies.filter(({ faction }) => faction === state.turn),
    realmCitiesIntel(state, state.turn));
}

function approach(state: RealmState, armyId: string, target: Point) {
  const turn = actRealm(state, { type: 'end-turn' });
  expect(turn.error).toBeUndefined();
  expect(turn.state.turn).toBe(2);
  const marched = actRealm(turn.state, { type: 'march', armyId, target });
  expect(marched.error).toBeUndefined();
  return marched.state;
}

it('withdraws an outnumbered commander beyond the battle, leaving the permanent watch behind', () => {
  const { state, army, city, gate, position, foe } = fixture('P02');
  army.units = army.units.slice(0, 1);
  position([331, 66], 7);
  const officer = heroForGroup(state.heroes, army.id)!;
  officer.experience = 12;
  officer.skills = { profession: 2, logistics: 1 };
  expect(strategy(state).response?.intent).toBe('evacuate');
  const moved = advanceRealmBot(state);
  const safe = moved.armies.find(({ id }) => id === army.id)!;
  expect(distance(safe.position, gate)).toBeGreaterThan(REINFORCEMENT_RANGE);
  expect(distance(safe.position, foe.position)).toBeGreaterThan(distance(gate, foe.position));
  expect(heroForGroup(moved.heroes, safe.id)?.id).toBe(officer.id);
  expect(moved.cities.find(({ id }) => id === city.id)).toMatchObject({ garrison: city.garrison, armyId: null });
  const restored = JSON.parse(JSON.stringify(moved)) as RealmState;
  expect(strategy(restored).committed.has(army.id)).toBe(true);
  expect(chooseRealmBotAction(restored)).toEqual(chooseRealmBotAction(moved));
  const attack = actRealm(approach(restored, foe.id, gate), { type: 'assault', armyId: foe.id, cityId: city.id });
  expect(attack.error).toBeUndefined();
  const battle = attack.state.pending;
  if (battle?.kind !== 'land') throw new Error('Expected a siege');
  expect(battle.defenderId).toBeNull();
  expect(battle.battle.reinforcements?.some(({ armyId }) => armyId === army.id)).not.toBe(true);
});

it('stays put without a valuable officer, with too little movement or on the final province', () => {
  const { state, army, city, position } = fixture('P02');
  army.units = army.units.slice(0, 1);
  position([331, 66], 7);
  expect(strategy(state).response?.intent).toBe('evacuate');
  const officer = heroForGroup(state.heroes, army.id)!;
  officer.groupId = null;
  army.commanderId = '';
  expect(strategy(state).response).toBeUndefined();
  expect(strategy(state).committed.has(army.id)).toBe(true);
  officer.groupId = army.id;
  army.commanderId = officer.id;
  army.movement = 8;
  expect(strategy(state).response).toBeUndefined();
  army.movement = 100;
  for (const other of state.cities) if (other.owner === 1 && other !== city) other.owner = null;
  expect(strategy(state).response?.intent).not.toBe('evacuate');
});

it('keeps a reserve in range and actually sends it into a subsequent assault', () => {
  const { state, army, city, gate, position, foe } = fixture();
  army.units = army.units.slice(0, 1);
  position([399, 138], 4);
  expect(strategy(state).response?.intent).toBe('reserve');
  let bot = advanceRealmBot(state);
  const reserve = bot.armies.find(({ id }) => id === army.id)!;
  expect(reserve.cityId).toBeNull();
  expect(distance(reserve.position, gate)).toBeLessThanOrEqual(REINFORCEMENT_RANGE);
  expect(authorizedRealmRoute(bot, army.faction, reserve.position, gate)?.cost).toBeLessThanOrEqual(MAX_RELIEF_COST);
  while (bot.turn === state.turn && bot.botActions < 16 && chooseRealmBotAction(bot).type !== 'end-turn') {
    const next = advanceRealmBot(bot);
    expect(next).not.toBe(bot);
    expect(next.armies.find(({ id }) => id === army.id)?.position).toEqual(reserve.position);
    bot = next;
  }
  const attack = actRealm(approach(bot, foe.id, gate), { type: 'assault', armyId: foe.id, cityId: city.id });
  expect(attack.error).toBeUndefined();
  const match = attack.state.pending;
  if (match?.kind !== 'land') throw new Error('Expected a siege');
  const wave = match.battle.reinforcements!.find(({ armyId }) => armyId === army.id)!;
  expect(wave.side).toBe('defender');
  const battle = createBattle(match.battle);
  const terrain = realmBattleTerrain(match);
  while (battle.tick < wave.arrivalTick && !battle.result) stepBattle(battle, terrain, []);
  expect(battle.arrivedReinforcements).toContain(army.id);
  expect(battle.units.filter(({ id }) => id === reserve.units[0].id)).toHaveLength(1);
});

it('only detaches a mounted wing on open ground when the remaining defenders can hold', () => {
  const { state, army, position } = fixture('P02');
  army.units = army.units.slice(0, 3);
  const rider = army.units[1];
  rider.kind = 'RS';
  position([331, 66], 4);
  const action = chooseRealmBotAction(state);
  expect(action).toMatchObject({ type: 'march-unit', unitId: rider.id });
  const moved = advanceRealmBot(state);
  const wing = moved.armies.find(({ units }) => units.some(({ id }) => id === rider.id))!;
  const main = moved.armies.find(({ id }) => id === army.id)!;
  expect(wing.id).not.toBe(main.id);
  expect(wing.units).toEqual([rider]);
  expect(worldForestAt(wing.position)).toBe(false);
  expect(main.units).toEqual(army.units.filter(({ id }) => id !== rider.id));
  expect(main.commanderId).toBe(army.commanderId);
  expect(strategy(moved).committed).toEqual(new Set([wing.id, main.id]));
  expect(strategy(moved).response).toBeUndefined();
});

it('intercepts a weaker invader on open ground and engages on the next action', () => {
  const { state, army, position, foe } = fixture('P02');
  position([331, 66], 2);
  expect(chooseRealmBotAction(state)).toEqual({ type: 'march', armyId: army.id, target: foe.position });
  const contact = advanceRealmBot(state);
  expect(chooseRealmBotAction(contact)).toEqual({ type: 'engage', armyId: army.id, targetId: foe.id });
  expect(advanceRealmBot(contact).pending).toMatchObject({ mode: 'field', attackerId: army.id, defenderId: foe.id });
});

it('screens a wooded road, stops the invader before the city and deploys a hidden picket', () => {
  const { state, army, position, gate, foe } = fixture('P02');
  position([292, 105], 3);
  expect(strategy(state).response?.intent).toBe('ambush');
  const moved = advanceRealmBot(state);
  const picket = moved.armies.find(({ id }) => id === army.id)!;
  expect(worldForestAt(picket.position)).toBe(true);
  const blocked = approach(moved, foe.id, gate);
  const enemy = blocked.armies.find(({ id }) => id === foe.id)!;
  expect(distance(enemy.position, gate)).toBeGreaterThan(CONTACT_RANGE);
  const clash = actRealm(blocked, { type: 'engage', armyId: foe.id, targetId: picket.id });
  expect(clash.error).toBeUndefined();
  const match = clash.state.pending;
  if (match?.kind !== 'land') throw new Error('Expected a field battle');
  expect(match.mode).toBe('field');
  const battle = createBattle(match.battle);
  const terrain = realmBattleTerrain(match);
  stepBattle(battle, terrain, ['defender']);
  expect(battle.units.some((unit) => unit.side === 'defender' && unit.ambushReady
    && !battleUnitVisibleTo(battle, unit, 'attacker', terrain))).toBe(true);
});

it('does not react to a hidden field force, a neutral visitor or private march plans', () => {
  const { state, army, foe, gate, position } = fixture('P02');
  army.units = army.units.slice(0, 1);
  position([331, 66], 7);
  const observed = strategy(state);
  expect(observed.response?.intent).toBe('evacuate');
  foe.marchOrder = { target: gate, route: { points: [foe.position, gate], segmentCosts: [39], cost: 39 } };
  foe.units.length = 1;
  expect(strategy(state)).toEqual(observed);
  const seen = state.seen[state.turn].find(({ id }) => id === foe.id)!;
  seen.visible = false;
  expect(strategy(state)).toEqual({ committed: new Set() });
  seen.visible = true;
  seen.owner = 3;
  expect(strategy(state)).toEqual({ committed: new Set() });
});

it('keeps a weak field army behind a besieged gate but sorties when relief changes the odds', () => {
  const { state, army, city, gate, position, foe } = fixture('P02');
  army.units = army.units.slice(0, 1);
  position([gate[0] + 7, gate[1]], 5);
  city.siegeArmyId = foe.id;
  foe.siegeCityId = city.id;
  expect(strategy(state).committed.has(army.id)).toBe(true);
  expect(chooseRealmBotAction(state).type).not.toBe('sortie');
  const relief = { ...army, id: 'outside', cityId: null, commanderId: '', position: [gate[0] - 16, gate[1]] as Point,
    units: Array.from({ length: 5 }, (_, i) => ({ ...army.units[0], id: 'outside-' + i })) };
  state.armies.push(relief);
  for (const other of state.cities) if (other.owner === state.turn && other !== city) other.owner = null;
  expect(chooseRealmBotAction(state)).toEqual({ type: 'sortie', cityId: city.id });
  expect(advanceRealmBot(state).pending).toMatchObject({ mode: 'sortie', attackerId: army.id, defenderId: foe.id });
});

it('weighs a veteran officer and damaged gates differently from a fresh protector in a stronghold', () => {
  const { state, army, city, position } = fixture('P02');
  army.units = army.units.slice(0, 1);
  city.development!.districts.walls = 3;
  const hero = heroForGroup(state.heroes, army.id)!;
  position([331, 66], 4);
  expect(strategy(state).response).toBeUndefined();
  hero.experience = 12;
  expect(strategy(state).response?.intent).toBe('reserve');
  city.gate = 15;
  expect(strategy(state).response?.intent).toBe('evacuate');
});

it('relieves an existing siege from outside without marching the garrison through the walls', () => {
  const { state, army, city, gate, position, foe } = fixture('P02');
  army.units = army.units.slice(0, 1);
  position([gate[0] + 7, gate[1]], 3);
  city.siegeArmyId = foe.id;
  foe.siegeCityId = city.id;
  const relief = { ...army, id: 'outside', cityId: null, commanderId: '', position: [gate[0] - 16, gate[1]] as Point,
    units: Array.from({ length: 5 }, (_, i) => ({ ...army.units[0], id: 'outside-' + i })) };
  state.armies.push(relief);
  const reliefMarch = chooseRealmBotAction(state);
  expect(reliefMarch).toEqual({ type: 'march', armyId: relief.id, target: foe.position });
  const contact = advanceRealmBot(state);
  expect(contact.armies.find(({ id }) => id === army.id)?.cityId).toBe(city.id);
  expect(chooseRealmBotAction(contact)).toEqual({ type: 'engage', armyId: relief.id, targetId: foe.id });
  expect(advanceRealmBot(contact).pending).toMatchObject({ mode: 'field', attackerId: relief.id, defenderId: foe.id });
});

it('scouts outside a trading partner’s gate regardless of its hidden garrison', () => {
  const state = createRealm({ player: 2, opponents: [1] });
  const army = state.armies.find(({ faction }) => faction === state.turn)!;
  const guard = state.armies.find(({ faction }) => faction === 2)!;
  const other = state.cities.find(({ id }) => id === 'P10')!;
  const gate = province(other.id).gate;
  for (const city of state.cities) {
    city.owner = city === other ? 2 : 1;
    city.armyId = city === other ? guard.id : city.id === 'P40' ? army.id : null;
  }
  army.cityId = 'P40';
  army.position = province(army.cityId).gate;
  guard.cityId = other.id;
  guard.position = gate;
  state.fleets = [];
  state.botActions = 1;
  state.factions.find(({ id }) => id === state.turn)!.gold = 0;
  const pair = getDiplomaticPair(state.diplomacy, state.turn, 2)!;
  pair.treaties = [{ kind: 'trade', signedRound: 1 }, { kind: 'passage', signedRound: 1, grantor: 2 }];
  refreshRealmSight(state);
  expect(realmCitiesIntel(state, state.turn)[other.id]).toMatchObject({ status: 'live', source: 'trade' });
  const action = chooseRealmBotAction(state);
  if (action.type !== 'march') throw new Error('Expected a scouting party');
  expect(distance(action.target, gate)).toBeGreaterThan(CONTACT_RANGE);
  expect(distance(action.target, gate)).toBeLessThan(30);
  expect(actRealm(state, action).error).toBeUndefined();
  state.armies = [army];
  other.armyId = null;
  expect(chooseRealmBotAction(state)).toEqual(action);

  pair.treaties = [];
  state.cityIntel = {};
  state.seen[state.turn] = [];
  expect(realmCitiesIntel(state, state.turn)[other.id].status).toBe('unknown');
  const scout = chooseRealmBotAction(state);
  if (scout.type !== 'march') throw new Error('Expected a scouting party');
  expect(provinceAt(scout.target)?.id).toBe(army.cityId);
  expect(distance(scout.target, gate)).toBeGreaterThan(35);
  expect(actRealm(state, scout).error).toBeUndefined();
});

it('does not pull a committed reserve into an incidental port battle under a larger threat', () => {
  const { state, army, foe, gate, city, position } = fixture();
  position([399, 138], 5);
  army.units = army.units.slice(0, 1);
  army.cityId = null;
  city.armyId = null;
  army.position = [gate[0] - 13, gate[1]];
  army.marchPath = [gate, army.position];
  state.botGroups[army.id] = 1;
  const blockader = { ...foe, id: 'outside-blockader', commanderId: '', position: [gate[0] - 6, gate[1]] as Point,
    portBlockadeId: city.id, units: [{ ...foe.units[0], id: 'blockading-spears' }] };
  state.armies.push(blockader);
  refreshRealmSight(state);
  expect(realmPortReliefProblem(state, city.id, army.id, blockader.id)).toBeUndefined();
  expect(strategy(state).committed.has(army.id)).toBe(true);
  expect(chooseRealmBotAction(state).type).not.toBe('relieve-port');
  state.armies = state.armies.filter(({ id }) => id !== foe.id);
  refreshRealmSight(state);
  expect(chooseRealmBotAction(state)).toMatchObject({ type: 'engage', armyId: army.id, targetId: blockader.id });
});

it('does not retry the same blind attack after stopping at an unidentified third-party frontier', () => {
  const state = createRealm({ player: 2, opponents: [1, 3] });
  const army = state.armies.find(({ faction }) => faction === state.turn)!;
  const gate = province('P49').gate;
  army.cityId = 'P48';
  army.position = province(army.cityId).gate;
  state.armies = [army];
  state.fleets = [];
  for (const city of state.cities) {
    city.owner = city.id === army.cityId ? 1 : city.id === 'P49' ? 2 : 3;
    city.armyId = city.id === army.cityId ? army.id : null;
  }
  state.botActions = 1;
  state.factions.find(({ id }) => id === state.turn)!.gold = 0;
  state.cityIntel = { 1: { P49: { owner: 2, round: 1, source: 'vision' } } };
  expect(declareWar(state.diplomacy, state.turn, 2).ok).toBe(true);
  refreshRealmSight(state);
  const march = { type: 'march', armyId: army.id, target: gate } as const;
  expect(chooseRealmBotAction(state)).toEqual(march);
  const first = actRealm(state, march);
  expect(first.error).toBeUndefined();
  const stopped = first.state.armies[0];
  expect(stopped.movement).toBeGreaterThan(40);
  expect(realmCitiesIntel(first.state, state.turn).P37.status).toBe('unknown');
  expect(actRealm(first.state, march).error).toMatch(/Right of passage ends at the border/);
  expect(chooseRealmBotAction(first.state)).not.toEqual(march);
  stopped.movement = 100;
  delete stopped.marchPath;
  expect(chooseRealmBotAction(first.state)).not.toEqual(march);
});
