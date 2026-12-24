import { expect, it } from 'vitest';
import { landCost } from './atlas';
import { createBattle, withdrawBattleSide } from './battle';
import { declareWar } from './diplomacy';
import { createNavalBattle, waterLineCost, withdrawNavalSide } from './naval';
import { actRealm, createRealm, realmIncome } from './realm';
import { advanceCityProject, beginCityProject, cityHarvest, cityIrrigationActiveLevel, cityIrrigationCondition, ensureCityProvision } from './realm-development';
import { applyRealmFoodAndGrowth } from './realm-events';
import { directLegal, province } from './realm-land';
import type { RealmAction, RealmState } from './realm-model';
import { realmPortReliefProblem } from './realm-port-actions';
import { realmPortBlockaders } from './realm-port-blockades';
import { collectRealmTradeRoutes } from './realm-trade-routes';
import { clearRealmSiege } from './realm-turn';

const port = 'P05';
function setup() {
  const state = createRealm({ player: 2, opponents: [1] });
  state.turn = 2;
  const city = state.cities.find(({ id }) => id === port)!;
  const defender = state.armies.find(({ faction }) => faction === 2)!;
  const besieger = state.armies.find(({ faction }) => faction === 1)!;
  const { gate, dock } = province(port);
  const approach = ([ [4, 0], [0, 4], [-4, 0], [0, -4] ] as const)
    .map(([dx, dy]) => [gate[0] + dx, gate[1] + dy] as const)
    .find((point) => directLegal(point, gate, (candidate) => Number.isFinite(landCost(candidate))))!;
  expect(approach).toBeDefined();
  for (const other of state.cities) if (other.armyId === defender.id || other.armyId === besieger.id) other.armyId = null;
  city.owner = 2;
  city.armyId = defender.id;
  defender.cityId = city.id;
  defender.position = gate;
  defender.movement = 100;
  besieger.cityId = null;
  besieger.position = approach;
  besieger.movement = 100;
  besieger.units = [{ id: 'enemy-spear', kind: 'P', strength: 100 }];
  const [ours, enemy] = [2, 1].map((id) => state.fleets.find(({ faction }) => faction === id)!);
  state.fleets = [ours];
  ours.position = dock!;
  ours.movement = 100;
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  return { state, city, gate, dock: dock!, defender, besieger, ours, enemy };
}

function act(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

it('closes a besieged coastal port or collects its trading toll only once', () => {
  const { state, city, besieger } = setup();
  state.turn = 1;
  let next = act(state, { type: 'siege', cityId: city.id, armyId: besieger.id });
  const voyage = (realm: RealmState) => realmIncome(realm, 2).voyages?.find(({ portId }) => portId === city.id);
  expect(voyage(next)).toMatchObject({ income: 0, reason: 'blockade' });
  next = act(next, { type: 'port-blockade-policy', portId: city.id, groupId: besieger.id, policy: 'tribute' });
  expect(voyage(next)).toMatchObject({ reason: 'open', blockadeCollectors: [1] });
  const recipient = next.factions.find(({ id }) => id === 1)!;
  const gold = recipient.gold;
  const ledger = realmIncome(next, 2);
  const expected = Math.floor(voyage(next)!.income / 4);
  expect(expected).toBeGreaterThan(0);
  collectRealmTradeRoutes(next, 2, ledger);
  collectRealmTradeRoutes(next, 2, ledger);
  expect(recipient.gold - gold).toBe(expected);
  expect(ledger.tradeTributePaid).toBe(expected);

  next = act(next, { type: 'port-blockade-policy', portId: city.id, groupId: besieger.id, policy: 'food' });
  const payer = next.factions.find(({ id }) => id === 2)!;
  payer.stock!.food = 90;
  const stock = next.factions.find(({ id }) => id === 1)!.stock!.food;
  applyRealmFoodAndGrowth(next, 2);
  applyRealmFoodAndGrowth(next, 2);
  expect(next.factions.find(({ id }) => id === 1)!.stock!.food).toBe(stock + 3);
});

it('raids built irrigation once, loses agricultural benefit and restores it through construction', () => {
  const { state, city, besieger } = setup();
  const provision = ensureCityProvision(city);
  provision.irrigation = 2;
  provision.weather = 'drought';
  state.turn = 1;
  let next = act(state, { type: 'siege', cityId: city.id, armyId: besieger.id });
  const target = () => next.cities.find(({ id }) => id === city.id)!;
  next.armies.find(({ id }) => id === besieger.id)!.movement = 100;
  const harvest = cityHarvest(target());
  const raid = { type: 'raid-irrigation', cityId: city.id, armyId: besieger.id } as const;
  next = act(next, raid);
  expect(cityIrrigationCondition(target())).toBe(0);
  expect(cityHarvest(target())).toBeLessThan(harvest);
  expect(actRealm(next, raid).error).toMatch(/canals|channels/);
  clearRealmSiege(next, next.armies.find(({ id }) => id === besieger.id)!);
  next.turn = 2;
  target().servicesBlocked = false;
  target().servicesTurn = next.turnSerial;
  Object.assign(next.factions.find(({ id }) => id === 2)!.stock!, { timber: 100, stone: 100 });
  expect(beginCityProject(next, city.id, { kind: 'repair-irrigation' })).toBeUndefined();
  expect(advanceCityProject(target())).toBeUndefined();
  expect(advanceCityProject(target())?.request).toEqual({ kind: 'repair-irrigation' });
  expect(cityIrrigationActiveLevel(target())).toBe(2);
});

it('allows a port sortie to be canceled or fought and lifts land blockade only after victory', () => {
  const { state, city, defender, besieger } = setup();
  city.siegeArmyId = besieger.id;
  besieger.siegeCityId = city.id;
  const relief = { type: 'relieve-port', portId: city.id, groupId: defender.id, blockaderId: besieger.id } as const;
  expect(realmPortReliefProblem(state, city.id, defender.id, besieger.id)).toBeUndefined();
  const ready = act(state, relief);
  expect(ready.pending).toMatchObject({ kind: 'land', mode: 'sortie', reliefPortId: city.id, phase: 'choice' });
  expect(realmPortBlockaders(act(ready, { type: 'answer-battle', choice: 'retreat' }), city.id)).toHaveLength(1);
  const admitted = act(ready, { type: 'answer-battle', choice: 'auto' });
  if (admitted.pending?.kind !== 'land') throw new Error('Expected a land encounter');
  const battle = createBattle(admitted.pending.battle);
  withdrawBattleSide(battle, 'defender');
  expect(realmPortBlockaders(act(admitted, { type: 'apply-land-battle', battle }), city.id)).toHaveLength(0);
});

it('opens coastal trade under a sea toll and lifts a blockade through a naval encounter', () => {
  const { state, city, dock, ours, enemy } = setup();
  enemy.position = dock;
  const nearby = ([[4, 0], [0, 4], [-4, 0], [0, -4]] as const).map(([dx, dy]) => [dock[0] + dx, dock[1] + dy] as const)
    .find((point) => Number.isFinite(waterLineCost(point, dock)))!;
  expect(nearby).toBeDefined();
  ours.position = nearby;
  state.fleets.push(enemy);
  state.blockades.push({ portId: city.id, fleetId: enemy.id, policy: 'tribute' });
  enemy.retreated = true;
  expect(realmIncome(state, 2).voyages?.find(({ portId }) => portId === city.id))
    .toMatchObject({ reason: 'open', blockadeCollectors: [enemy.faction] });
  const ready = act(state, { type: 'relieve-port', portId: city.id, groupId: ours.id, blockaderId: enemy.id });
  expect(ready.pending).toMatchObject({ kind: 'naval', reliefPortId: city.id, phase: 'choice' });
  const fighting = act(ready, { type: 'answer-battle', choice: 'manual' });
  if (fighting.pending?.kind !== 'naval') throw new Error('Expected a naval encounter');
  const battle = createNavalBattle(fighting.pending.spec);
  withdrawNavalSide(battle, 'defender');
  const settled = act(fighting, { type: 'apply-naval-battle', result: battle.result! });
  expect(realmPortBlockaders(settled, city.id)).toHaveLength(0);
});
