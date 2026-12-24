import { expect, it } from 'vitest';
import { archipelagoSettlements } from './archipelago-settlements';
import { atlas, imperialCapitalId, startingRealmProvinces } from './atlas';
import type { Point } from './atlas';
import { autoResolveBattle, createBattle, withdrawBattleSide } from './battle';
import { battleGateStrength, BATTLE_FRONT_GATE } from './battle-navigation';
import { getDiplomaticPair } from './diplomacy';
import { commodityTradeQuote } from './realm-commerce';
import { realmProvinceEventChoices } from './realm-events';
import {
  cityDevelopment, cityFortification, cityGateCapacity, cityProduction, cityProjectQuote, cityRecruitQuote, cityRecruitmentRequirement,
  developmentIncome, migrateRealmDevelopment, provinceStock,
} from './realm-development';
import { prepareRealmLandBattle, province, realmBattleTerrain, refreshRealmSight } from './realm-land';
import { actRealm, createRealm, realmIncome, realmRecruitKinds } from './realm';
import type { RealmAction, RealmState } from './realm';
import { cityTrainingProjectEffect, realmTrainingQuote } from './realm-training';

function act(state: RealmState, action: RealmAction) {
  if (action.type === 'end-turn' && state.turn === state.player) {
    for (const { id } of realmProvinceEventChoices(state)) state = act(state, { type: 'answer-province-event', eventId: id, choice: 'decline' });
  }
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
  expect(state.factions[0].ledger).toMatchObject({ production: { food: 7 }, foodUse: 6, foodShortage: 0 });
  expect(provinceStock(state.factions[0])).toMatchObject({ food: 31, timber: 29 });
});

it('queues one upgrade, deducts materials immediately, and unlocks elite recruitment only after the new district opens', () => {
  let state = createRealm({ player: 1, opponents: [4] });
  const city = () => state.cities.find(({ id }) => id === 'P01')!;
  city().development!.districts['sword-school'] = 1;
  const school = { kind: 'district', district: 'sword-school' } as const;
  const order = { type: 'build-city', cityId: 'P01', project: school } as const;
  expect(cityDevelopment(city()).level).toBe(3);
  expect(cityProjectQuote(city(), { kind: 'district', district: 'stables' })?.reason).toContain('4');
  expect(cityRecruitmentRequirement(city(), 'H')).toBe('Sword school lvl. 2');
  expect(actRealm(state, { type: 'recruit', cityId: 'P01', kind: 'H' }).error).toContain('Sword school');
  const before = state.factions[0];
  const price = cityProjectQuote(city(), school)!;
  state = act(state, order);
  expect(state.factions[0].gold).toBe(before.gold - price.gold);
  expect(provinceStock(state.factions[0]).timber).toBe(provinceStock(before).timber - price.supplies.timber!);
  expect(provinceStock(state.factions[0]).iron).toBe(provinceStock(before).iron - price.supplies.iron!);
  expect(cityDevelopment(city()).project?.remainingTurns).toBe(3);
  expect(actRealm(state, { type: 'build-city', cityId: 'P01', project: { kind: 'level' } }).error).toContain('Work is underway');
  state = nextOwnTurn(JSON.parse(JSON.stringify(state)), 1);
  expect(cityDevelopment(city()).project?.remainingTurns).toBe(2);
  expect(cityRecruitmentRequirement(city(), 'H')).toBeDefined();
  state = nextOwnTurn(nextOwnTurn(state, 1), 1);
  expect(cityDevelopment(city())).toMatchObject({ districts: { 'sword-school': 2 }, project: null });
  state = act(state, { type: 'recruit', cityId: 'P01', kind: 'H' });
  expect(state.armies.find(({ id }) => id === city().armyId)?.units.some(({ kind }) => kind === 'H')).toBe(false);
  state = nextOwnTurn(nextOwnTurn(state, 1), 1);
  expect(state.armies.find(({ id }) => id === city().armyId)?.units.some(({ kind }) => kind === 'H')).toBe(true);
});

it.each([
  ['RS', 4, { stables: 1 }, 'Stables', 105, 15, 9],
  ['RW', 4, { stables: 1, forge: 1 }, 'Stables', 115, 16, 10],
  ['RB', 5, { stables: 2 }, 'Stables', 115, 17, 10],
  ['ENG', 3, { forge: 1 }, 'Armory', 90, 14, 7],
  ['RAM', 5, { forge: 1, workshop: 1 }, 'Siege workshop', 110, 18, 10],
  ['BAL', 6, { forge: 1, workshop: 2 }, 'Siege workshop', 143, 22, 12],
] as const)('unlocks %s at the right district rank, charging the quoted recruitment and upkeep', (kind, level, districts, requirement, gold, reserves, upkeep) => {
  const state = createRealm({ player: 1, opponents: [4] });
  const city = state.cities.find(({ id }) => id === 'P01')!;
  const army = state.armies.find(({ id }) => id === city.armyId)!;
  const owner = state.factions.find(({ id }) => id === 1)!;
  const action = { type: 'recruit', cityId: city.id, kind } as const;
  const denied = actRealm(state, action);
  expect(denied.state).toBe(state);
  expect(denied.error).toContain(requirement);
  if (kind === 'RW') {
    city.development!.districts.stables = 1;
    expect(actRealm(state, action).error).toContain('Armory');
  }
  city.development!.level = level;
  Object.assign(city.development!.districts, districts);
  expect(cityRecruitmentRequirement(city, kind)).toBeUndefined();
  expect(cityRecruitQuote(city, kind)).toEqual({ gold, reserves, upkeep });
  let trained = act(state, action);
  const paying = trained.factions.find(({ id }) => id === owner.id)!;
  expect(paying).toMatchObject({ gold: owner.gold - gold, reserves: owner.reserves - reserves });
  expect(trained.armies.find(({ id }) => id === army.id)).toMatchObject({ movement: army.movement, units: army.units });
  const turns = trained.cities.find(({ id }) => id === city.id)!.training![0].turns;
  for (let turn = 0; turn < turns; turn++) trained = nextOwnTurn(trained, 1);
  expect(trained.armies.find(({ id }) => id === army.id)).toMatchObject({
    units: [...army.units, expect.objectContaining({ kind, strength: 100 })],
  });
  expect(realmIncome(trained, 1).landUpkeep - realmIncome(state, 1).landUpkeep).toBe(upkeep);
});

it.each([
  { kind: 'CAT', rank: 2, turns: 2, gold: 170, reserves: 24, upkeep: 13, materials: { timber: 10, iron: 4 } },
  { kind: 'TREB', rank: 3, turns: 3, gold: 235, reserves: 32, upkeep: 18, materials: { timber: 16, iron: 7 } },
] as const)('builds a $kind at the matching local workshop and preserves a paid order on reload', ({ kind, rank, turns, gold, reserves, upkeep, materials }) => {
  const state = createRealm({ player: 1, opponents: [4] });
  const city = state.cities.find(({ id }) => id === 'P01')!;
  const owner = state.factions.find(({ id }) => id === 1)!;
  city.development!.level = 6;
  city.development!.districts = { ...city.development!.districts, forge: 1, workshop: rank - 1 };
  const request = { type: 'recruit', kind } as const;
  expect(realmTrainingQuote(state, city.id, request)).toMatchObject({ status: 'unavailable', requirement: { district: 'workshop', level: rank, current: rank - 1 } });
  expect(cityTrainingProjectEffect(city, { kind: 'district', district: 'workshop' }).landUnlocks).toContain(kind);
  city.development!.districts.workshop = rank;
  expect(realmTrainingQuote(state, city.id, request)).toMatchObject({ status: 'start', gold, reserves, upkeep, turns, materials, slot: { kind: 'workshop' } });
  const paid = act(state, { ...request, cityId: city.id });
  expect(paid.factions.find(({ id }) => id === owner.id)).toMatchObject({
    gold: owner.gold - gold, reserves: owner.reserves - reserves,
    stock: { timber: provinceStock(owner).timber - materials.timber, iron: provinceStock(owner).iron - materials.iron },
  });
  let restored = JSON.parse(JSON.stringify(paid)) as RealmState;
  for (let turn = 1; turn <= turns; turn++) {
    restored = nextOwnTurn(restored, owner.id);
    expect(restored.armies.find(({ id }) => id === city.armyId)!.units.some((unit) => unit.kind === kind)).toBe(turn === turns);
  }
  expect(realmIncome(restored, 1).landUpkeep - realmIncome(state, 1).landUpkeep).toBe(upkeep);
});

it('keeps First Bell and the upkeep of saved legacy units while recruiting specialists in the full campaign', () => {
  const regular = createRealm({ player: 1, opponents: [4] });
  const city = regular.cities.find(({ id }) => id === 'P01')!;
  const starting = regular.armies.find(({ id }) => id === city.armyId)!;
  expect(starting.units.map(({ kind }) => kind)).toEqual(['L', 'L', 'P', 'B']);
  expect(realmRecruitKinds()).toEqual(['M', 'L', 'P', 'H', 'B', 'R', 'RS', 'RW', 'RB', 'ENG', 'S', 'RAM', 'BAL', 'CAT', 'TREB']);
  expect(realmRecruitKinds(true)).not.toContain('CAT');
  expect(realmRecruitKinds(true)).not.toContain('TREB');
  city.development!.districts = { ...city.development!.districts, stables: 1, workshop: 1 };
  for (const kind of ['R', 'S'] as const) {
    const ordered = act(regular, { type: 'recruit', cityId: city.id, kind });
    expect(ordered.cities.find(({ id }) => id === city.id)?.training?.[0]).toMatchObject({ request: { kind }, paid: expect.anything() });
  }
  starting.units[2].kind = 'R';
  starting.units[3].kind = 'S';
  const saved = JSON.parse(JSON.stringify(regular)) as RealmState;
  expect(realmIncome(saved, 1).landUpkeep).toBe(27);
  expect(nextOwnTurn(saved, 1).armies.find(({ id }) => id === starting.id)?.units).toEqual(starting.units);

  const tutorial = createRealm({ player: 1, tutorial: true });
  expect(realmRecruitKinds(true)).toEqual(['M', 'L', 'P', 'H', 'B', 'R', 'S']);
  expect(actRealm(tutorial, { type: 'recruit', cityId: city.id, kind: 'RAM' }).state).toBe(tutorial);
  const militia = act(tutorial, { type: 'recruit', cityId: city.id, kind: 'M' });
  expect(militia.armies[0].units).toEqual(tutorial.armies[0].units);
  expect(nextOwnTurn(militia, 1).armies[0].units.at(-1)?.kind).toBe('M');
  const ordered = act(tutorial, { type: 'recruit', cityId: city.id, kind: 'S' });
  expect(ordered.armies[0].units).toEqual(tutorial.armies[0].units);
  const trained = nextOwnTurn(nextOwnTurn(ordered, 1), 1);
  expect(trained.armies[0].units.at(-1)?.kind).toBe('S');
});

it('lets a standalone ram march but requires a fighting escort to begin a siege', () => {
  let state = createRealm({ player: 1, opponents: [4] });
  const army = state.armies[0];
  const leftBehind = army.units[1];
  army.units = [{ ...army.units[0], kind: 'RAM' }];
  const target = province('P03');
  state = act(state, { type: 'march', armyId: army.id, target: target.gate });
  const siege = { type: 'siege', armyId: army.id, cityId: target.id } as const;
  expect(actRealm(state, siege).state).toBe(state);
  const arrived = state.armies.find(({ id }) => id === army.id)!;
  expect(arrived.position).not.toEqual(army.position);
  arrived.units.push(leftBehind);
  state = act(state, siege);
  expect(state.cities.find(({ id }) => id === target.id)?.siegeArmyId).toBe(army.id);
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
  expect(commodityTradeQuote(state, overseas)).toMatchObject({ voyage: { market: 'overseas' }, reason: 'Overseas trade requires a trade agreement.' });
  expect(actRealm(state, overseas).error).toBe('Overseas trade requires a trade agreement.');
  getDiplomaticPair(state.diplomacy, 1, 2)!.treaties.push({ kind: 'trade', signedRound: 1 });
  expect(commodityTradeQuote(state, overseas)).toMatchObject({ voyage: { market: 'overseas' }, reason: undefined });
  const quote = commodityTradeQuote(state, order)!;
  expect(quote).toMatchObject({ voyage: { market: 'local', portId: 'P01', partnerPortId: 'P17' }, amount: 5, payment: 15, shipping: 2 });
  const buyer = state.factions.find(({ id }) => id === 1)!;
  const seller = state.factions.find(({ id }) => id === 5)!;
  state = act(state, order);
  expect(state.factions.find(({ id }) => id === 1)).toMatchObject({ gold: buyer.gold - 17, stock: { food: provinceStock(buyer).food + 5 } });
  expect(state.factions.find(({ id }) => id === 5)).toMatchObject({ gold: seller.gold + 15, stock: { food: provinceStock(seller).food - 5 } });
  expect(actRealm(state, order).error).toContain('already traded');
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
  if (!result.gateStrength && !unfortified.gateStrength) expect(opening(result)).toBeGreaterThan(opening(unfortified));
  else expect(result.gateStrength).toBeGreaterThan(unfortified.gateStrength);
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
    expect(palaceState().flankGateDamage?.['gate-inner-front'] ?? 0).toBe(Math.max(0, 50 - gate));
  }
  state = act(state, { type: 'assault', cityId: city.id, armyId: reinforced.id });
  state = act(state, { type: 'answer-battle', choice: 'auto' });
  if (state.pending?.kind !== 'land') throw new Error('Expected the palace assault');
  const battle = autoResolveBattle(state.pending.battle, realmBattleTerrain(state.pending));
  expect(battle.result?.winner).toBe('attacker');
  state = act(state, { type: 'apply-land-battle', battle });
  state = act(state, { type: 'dismiss-report' });
  state = act(state, { type: 'resolve-occupation', id: state.occupation!.id, choice: 'annex' });
  expect(palaceState().owner).toBe(1);
  expect(cityDevelopment(palaceState())).toMatchObject({ level: 6, districts });
  expect(palaceState().garrison).toHaveLength(5);
}, 90_000);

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

it('preserves separate gate and wall damage across a failed assault, a save and the next repair', () => {
  let state = createRealm({ player: 1, opponents: [4] });
  const place = province(imperialCapitalId);
  const road = atlas.roads.find(({ to }) => to === place.id)!;
  const army = { ...state.armies[0], position: road.centerline.at(-2)!, cityId: null };
  const city = () => state.cities.find(({ id }) => id === place.id)!;
  city().gate = 12;
  const encounter = prepareRealmLandBattle(state, 'failed-flank', army, 'assault', undefined, city())!;
  const battle = createBattle(encounter.battle);
  const [damaged, untouched] = battle.spec.siege!.entries.filter(({ kind, id }) => kind === 'gate' && id !== BATTLE_FRONT_GATE);
  const [breached, unwounded] = battle.spec.siege!.sections!;
  expect(battleGateStrength(battle)).toBe(12);
  expect(battleGateStrength(battle, damaged.id)).toBeGreaterThan(60);
  expect(battleGateStrength(battle, untouched.id)).toBeGreaterThan(60);
  expect(damaged.capacity).toBe(damaged.strength);
  expect(damaged.capacity).toBeLessThan(100);
  battle.gateStrengths![damaged.id] = 0;
  battle.wallSectionStrengths![breached.id] = 0;
  battle.gateStrength = 7;
  withdrawBattleSide(battle, 'attacker');
  state.pending = { ...encounter, phase: 'manual' };
  state.phase = 'interruption';
  state = act(state, { type: 'apply-land-battle', battle });
  expect(city()).toMatchObject({ gate: 7, flankGateDamage: { [damaged.id]: damaged.strength } });
  expect(city().flankGateDamage?.[untouched.id]).toBeUndefined();
  expect(city().fortificationDamage).toEqual({ [breached.id]: breached.capacity });
  state = JSON.parse(JSON.stringify(state)) as RealmState;
  const retry = () => createBattle(prepareRealmLandBattle(state, 'retry-flank', army, 'assault', undefined, city())!.battle);
  expect(battleGateStrength(retry(), damaged.id)).toBe(0);
  expect(retry().spec.siege!.entries.find(({ id }) => id === damaged.id)?.capacity).toBe(damaged.capacity);
  expect(battleGateStrength(retry(), untouched.id)).toBe(untouched.strength);
  expect(retry().wallSectionStrengths).toMatchObject({ [breached.id]: 0, [unwounded.id]: unwounded.strength });
  state = act(state, { type: 'dismiss-report' });
  state = nextOwnTurn(state, 1);
  expect(battleGateStrength(retry())).toBe(7 + cityFortification(city()).repair);
  expect(battleGateStrength(retry(), damaged.id)).toBe(cityFortification(city()).repair);
  expect(battleGateStrength(retry(), untouched.id)).toBe(untouched.strength);
  expect(retry().wallSectionStrengths).toMatchObject({ [breached.id]: cityFortification(city()).repair, [unwounded.id]: unwounded.strength });
});
