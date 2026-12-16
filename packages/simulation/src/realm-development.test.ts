import { expect, it } from 'vitest';
import { archipelagoSettlements } from './archipelago-settlements';
import { atlas, imperialCapitalId, startingRealmProvinces } from './atlas';
import type { Point } from './atlas';
import { autoResolveBattle } from './battle';
import { getDiplomaticPair } from './diplomacy';
import { commodityTradeQuote } from './realm-commerce';
import {
  cityDevelopment, cityFortification, cityGateCapacity, cityProduction, cityProjectQuote, cityRecruitmentRequirement,
  developmentIncome, migrateRealmDevelopment, provinceStock,
} from './realm-development';
import { prepareRealmLandBattle, province, realmBattleTerrain, refreshRealmSight } from './realm-land';
import { actRealm, createRealm } from './realm';
import type { RealmAction, RealmState } from './realm';

function act(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function nextOwnTurn(state: RealmState, faction: number) {
  const turns = state.factions.find(({ id }) => id === faction)!.turns;
  for (let index = 0; index < 7; index += 1) {
    state = act(state, { type: 'end-turn' });
    if (state.turn === faction && state.factions.find(({ id }) => id === faction)!.turns > turns) return state;
  }
  throw new Error('The active faction did not receive another turn');
}

it('assigns asymmetrical starting territories, productive districts and chartered neutral expansions', () => {
  const state = createRealm({ player: 1 });
  expect(state.factions.map(({ id }) => state.cities.filter(({ owner }) => owner === id).length)).toEqual([3, 4, 3, 3, 4, 4]);
  expect(state.cities.filter(({ owner }) => owner === null).map(({ id }) => id)).toEqual([
    'P03', imperialCapitalId, 'P15', 'P25', 'P26', 'P27', ...archipelagoSettlements.map(({ id }) => id),
  ]);
  expect(startingRealmProvinces(3)).not.toContain(imperialCapitalId);
  expect(cityProduction(state.cities.find(({ id }) => id === 'P02')!)).toMatchObject({ commodity: 'food', amount: 7 });
  expect(cityProduction(state.cities.find(({ id }) => id === 'P04')!)).toMatchObject({ commodity: 'timber', amount: 5 });
  expect(developmentIncome(state, 1)).toMatchObject({ supportGold: 14, supportReserves: 3 });
  expect(developmentIncome(state, 2)).toMatchObject({ supportGold: 0, supportReserves: 0 });
  expect(provinceStock(state.factions[0])).toMatchObject({ food: 37, timber: 29 });
});

it('queues one upgrade, deducts materials immediately, and unlocks elite recruitment only after the new district opens', () => {
  let state = createRealm({ player: 1, opponents: [4] });
  const city = () => state.cities.find(({ id }) => id === 'P01')!;
  const forge = { kind: 'district', district: 'forge' } as const;
  const order = { type: 'build-city', cityId: 'P01', project: forge } as const;
  expect(cityDevelopment(city()).level).toBe(3);
  expect(cityProjectQuote(city(), { kind: 'district', district: 'stables' })?.reason).toContain('4');
  expect(cityRecruitmentRequirement(city(), 'H')).toBe('Оружейная');
  expect(actRealm(state, { type: 'recruit', cityId: 'P01', kind: 'H' }).error).toContain('Оружейная');
  const before = state.factions[0];
  state = act(state, order);
  expect(state.factions[0].gold).toBe(before.gold - 110);
  expect(provinceStock(state.factions[0]).stone).toBe(provinceStock(before).stone - 12);
  expect(provinceStock(state.factions[0]).iron).toBe(provinceStock(before).iron - 6);
  expect(cityDevelopment(city()).project?.remainingTurns).toBe(2);
  expect(actRealm(state, { type: 'build-city', cityId: 'P01', project: { kind: 'level' } }).error).toContain('уже');
  state = nextOwnTurn(JSON.parse(JSON.stringify(state)), 1);
  expect(cityDevelopment(city()).project?.remainingTurns).toBe(1);
  state = nextOwnTurn(state, 1);
  expect(cityDevelopment(city())).toMatchObject({ districts: { forge: 1 }, project: null });
  state = act(state, { type: 'recruit', cityId: 'P01', kind: 'H' });
  expect(state.armies.find(({ id }) => id === city().armyId)?.units.some(({ kind }) => kind === 'H')).toBe(true);
});

it('uses two working ports for commodities and requires an overseas treaty', () => {
  let state = createRealm({ player: 1 });
  const order = { type: 'trade-commodity', cityId: 'P01', partnerId: 5, commodity: 'food', direction: 'buy' } as const;
  const overseas = { ...order, partnerId: 2 };
  expect(commodityTradeQuote(state, { ...order, cityId: 'P02' })).toBeUndefined();
  expect(commodityTradeQuote(state, overseas)).toBeUndefined();
  state.armies.find(({ faction }) => faction === 1)!.position = province('P05').gate;
  state.fleets.find(({ faction }) => faction === 1)!.position = province('P17').dock!;
  refreshRealmSight(state);
  expect(commodityTradeQuote(state, overseas)).toMatchObject({ voyage: { market: 'overseas' }, reason: 'Для заморской сделки нужен торговый договор.' });
  expect(actRealm(state, overseas).error).toBe('Для заморской сделки нужен торговый договор.');
  getDiplomaticPair(state.diplomacy, 1, 2)!.treaties.push({ kind: 'trade', signedRound: 1 });
  expect(commodityTradeQuote(state, overseas)).toMatchObject({ voyage: { market: 'overseas' }, reason: undefined });
  const quote = commodityTradeQuote(state, order)!;
  expect(quote).toMatchObject({ voyage: { market: 'local', portId: 'P01', partnerPortId: 'P17' }, amount: 5, payment: 15, shipping: 2 });
  const buyer = state.factions.find(({ id }) => id === 1)!;
  const seller = state.factions.find(({ id }) => id === 5)!;
  state = act(state, order);
  expect(state.factions.find(({ id }) => id === 1)).toMatchObject({ gold: buyer.gold - 17, stock: { food: provinceStock(buyer).food + 5 } });
  expect(state.factions.find(({ id }) => id === 5)).toMatchObject({ gold: seller.gold + 15, stock: { food: provinceStock(seller).food - 5 } });
  expect(actRealm(state, order).error).toContain('уже провёл обмен');
});

it('defends the level-six palace against a starting army and preserves its quarters after a siege', () => {
  let state = createRealm({ player: 1, opponents: [4] });
  const city = state.cities.find(({ id }) => id === imperialCapitalId)!;
  const palace = atlas.provinces.find(({ id }) => id === city.id)!;
  const approach = atlas.roads.find(({ to }) => to === palace.id)!.centerline;
  const origin = approach[approach.length - 2];
  const dx = origin[0] - palace.gate[0];
  const dy = origin[1] - palace.gate[1];
  const outward: Point = [palace.gate[0] + dx * 7 / Math.hypot(dx, dy), palace.gate[1] + dy * 7 / Math.hypot(dx, dy)];
  const starter = { ...state.armies[0], position: outward, cityId: null };
  expect(city).toMatchObject({ owner: null, gate: cityGateCapacity(city) });
  expect(cityDevelopment(city).level).toBe(6);
  expect(city.garrison).toHaveLength(5);
  expect(cityFortification(city)).toMatchObject({ siegeResistance: 15, garrisonShield: 24 });
  expect(cityFortification(city).gateProtection).toBeCloseTo(0.45);
  const assault = prepareRealmLandBattle(state, 'palace-test', starter, 'assault', undefined, city)!;
  expect(assault.battle.units.filter(({ side }) => side === 'defender')).toHaveLength(5);
  expect(assault.battle.units.filter(({ side }) => side === 'defender').every(({ shield }) => shield === 24)).toBe(true);
  const terrain = realmBattleTerrain(assault);
  const result = autoResolveBattle(assault.battle, terrain);
  expect(result.result?.winner).toBe('defender');
  const unfortified = autoResolveBattle({ ...assault.battle, gate: { ...assault.battle.gate!, damageResistance: 0 } }, terrain);
  const opening = (battle: typeof result) => battle.logs.find(({ type }) => type === 'gate-open')?.tick ?? Infinity;
  expect(opening(result)).toBeGreaterThan(opening(unfortified));
  const veterans = ['H', 'H', 'P', 'H', 'B', 'B', 'R', 'S'] as const;
  const reinforced = { ...starter, units: veterans.map((kind, index) => ({ id: `veteran-${index}`, kind, strength: 100 })) };
  const districts = { ...cityDevelopment(city).districts };
  state.cities.find(({ id }) => id === state.armies[0].cityId)!.armyId = null;
  state.armies[0] = reinforced;
  state = act(state, { type: 'siege', cityId: city.id, armyId: reinforced.id });
  const palaceState = () => state.cities.find(({ id }) => id === city.id)!;
  for (let gate = 90; gate >= 0; gate -= 10) {
    state = nextOwnTurn(state, 1);
    expect(palaceState().gate).toBe(gate);
  }
  state = act(state, { type: 'assault', cityId: city.id, armyId: reinforced.id });
  state = act(state, { type: 'answer-battle', choice: 'auto' });
  if (state.pending?.kind !== 'land') throw new Error('Expected the palace assault');
  const battle = autoResolveBattle(state.pending.battle, realmBattleTerrain(state.pending));
  expect(battle.result?.winner).toBe('attacker');
  state = act(state, { type: 'apply-land-battle', battle });
  expect(palaceState().owner).toBe(1);
  expect(cityDevelopment(palaceState())).toMatchObject({ level: 6, districts });
  expect(palaceState().garrison).toHaveLength(5);
});

it('normalizes old saves without moving provinces or unlocking scripted tutorial districts', () => {
  const original = createRealm({ player: 1, opponents: [4] });
  const legacy: RealmState = JSON.parse(JSON.stringify(original));
  for (const city of legacy.cities) delete city.development;
  for (const faction of legacy.factions) delete faction.stock;
  const before = legacy.cities.map(({ owner }) => owner);
  const upgraded = migrateRealmDevelopment(legacy);
  expect(upgraded.cities.map(({ owner }) => owner)).toEqual(before);
  expect(upgraded.cities.every(({ development }) => development)).toBe(true);
  expect(upgraded.factions.every(({ stock }) => stock)).toBe(true);
  expect(migrateRealmDevelopment(upgraded)).toBe(upgraded);
  const tutorial = createRealm({ player: 1, tutorial: true });
  expect(migrateRealmDevelopment(tutorial)).toBe(tutorial);
  expect(tutorial.cities.every(({ development }) => !development)).toBe(true);
});
