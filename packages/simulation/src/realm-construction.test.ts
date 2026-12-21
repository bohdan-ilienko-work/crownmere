import { describe, expect, it } from 'vitest';
import { actRealm, createRealm } from './realm';
import { realmCityConstruction, realmConstructionQuote } from './realm-construction';
import { transferRealmCity } from './realm-combat';
import { cityFortification, cityMarketLevel, cityPortLevel, cityProduction, cityProjectQuote, cityUniqueDistrict, provinceCommodities } from './realm-development';
import type { CityDemolitionDistrict, CityProjectRequest } from './realm-development';
import { realmProvinceEventChoices } from './realm-events';
import { realmCityTraining } from './realm-training';
import { planSettlement } from './settlement-plan';
import type { RealmAction, RealmState } from './realm-model';

const capitalId = 'P01';
const city = (state: RealmState, id = capitalId) => state.cities.find((city) => city.id === id)!;
const faction = (state: RealmState) => state.factions.find(({ id }) => id === 1)!;
const jobs = (state: RealmState, id = capitalId) => realmCityConstruction(state, id);
const swordSchool = { kind: 'district', district: 'sword-school' } as const;
const spearSchool = { kind: 'district', district: 'spear-school' } as const;

function fixture() {
  const state = createRealm({ player: 1, opponents: [4] });
  city(state).development = { level: 3, districts: {}, project: null, marketLevel: 1, portLevel: 1 };
  faction(state).gold = 1000;
  faction(state).reserves = 150;
  faction(state).stock = { food: 100, timber: 100, stone: 100, iron: 100 };
  return state;
}

function act(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function nextTurn(state: RealmState): RealmState {
  const turn = faction(state).turns;
  for (let attempt = 0; attempt < 8; attempt++) {
    for (const offer of realmProvinceEventChoices(state)) state = act(state, { type: 'answer-province-event', eventId: offer.id, choice: 'decline' });
    state = act(state, { type: 'end-turn' });
    if (state.turn === 1 && faction(state).turns > turn) return state;
  }
  throw new Error('Expected the next owner turn');
}

const order = (project: CityProjectRequest, queue = false, cityId = capitalId): RealmAction => ({ type: 'build-city', cityId, project, queue });
const demolish = (district: CityDemolitionDistrict): CityProjectRequest => ({ kind: 'demolish', district });

function master(state: RealmState, cityId = capitalId) {
  state.provinceEffects = [{ id: 'master-builder', cityId, faction: 1, kind: 'master-builder', title: 'Мастер-строитель',
    effects: [{ kind: 'construction-speed', amount: 1, label: 'Дополнительный этап' }, { kind: 'construction-discount', amount: 20, label: 'Скидка' }],
    startsTurn: faction(state).turns, throughTurn: faction(state).turns + 5 }];
}

describe('city construction queue', () => {
  it('queues consecutive ranks and a second school, charges each only when it starts, and restores the calendar', () => {
    let state = fixture();
    state = act(state, order(swordSchool));
    expect(realmConstructionQuote(state, capitalId, swordSchool)).toMatchObject({ status: 'waiting', current: 1, target: 2, effect: { landUnlocks: ['H'] } });
    const paid = faction(state).gold;
    const stock = faction(state).stock;
    expect(actRealm(state, order(swordSchool)).state).toBe(state);
    state = act(act(state, order(swordSchool, true)), order(spearSchool, true));
    expect(faction(state)).toMatchObject({ gold: paid, stock });
    expect(jobs(state).map(({ status, target }) => [status, target])).toEqual([['active', 1], ['waiting', 2], ['waiting', 1]]);
    expect(jobs(state)[1].refund).toEqual({ gold: 0, supplies: {} });
    const restored = JSON.parse(JSON.stringify(state)) as RealmState;
    state = nextTurn(state);
    expect(nextTurn(restored)).toEqual(state);
    expect(jobs(state)[0]).toMatchObject({ status: 'active', target: 1, remainingTurns: 1 });
    state = nextTurn(state);
    expect(city(state).development).toMatchObject({ districts: { 'sword-school': 1 } });
    expect(jobs(state).map(({ status, target, remainingTurns }) => [status, target, remainingTurns])).toEqual([
      ['active', 2, 3], ['waiting', 1, undefined],
    ]);
    expect(city(state).development!.project?.payment).toMatchObject({ gold: 116 });
    state = nextTurn(nextTurn(nextTurn(state)));
    expect(city(state).development).toMatchObject({ districts: { 'sword-school': 2 } });
    expect(jobs(state)[0]).toMatchObject({ status: 'active', request: spearSchool, remainingTurns: 2 });
    state = nextTurn(nextTurn(state));
    expect(city(state).development).toMatchObject({ project: null, districts: { 'sword-school': 2, 'spear-school': 1 } });
    expect(jobs(state)).toHaveLength(0);
  });

  it('holds a paid project under siege and refunds only its unspent share on cancellation', () => {
    let state = fixture();
    city(state).development!.districts['sword-school'] = 1;
    const forge = { kind: 'district', district: 'forge' } as const;
    state = act(state, order(forge));
    const active = jobs(state)[0];
    state = nextTurn(state);
    expect(jobs(state)[0]).toMatchObject({ remainingTurns: 1, refund: { gold: 55, supplies: { stone: 6, iron: 3 } } });
    city(state).siegeArmyId = 'siege';
    const before = faction(state);
    state = act(state, order(spearSchool, true));
    expect(faction(state).gold).toBe(before.gold);
    expect(jobs(state)[1]).toMatchObject({ status: 'waiting', reason: expect.stringContaining('осадой') });
    state = nextTurn(state);
    expect(jobs(state)[0]).toMatchObject({ status: 'paused', remainingTurns: 1 });
    const beforeRefund = faction(state);
    state = act(state, { type: 'cancel-construction', cityId: capitalId, orderId: active.id });
    expect(faction(state)).toMatchObject({ gold: beforeRefund.gold + 55, stock: { iron: beforeRefund.stock!.iron + 3 } });
    expect(jobs(state).map(({ status }) => status)).toEqual(['waiting']);
    city(state).siegeArmyId = null;
    state = nextTurn(state);
    expect(jobs(state)[0]).toMatchObject({ status: 'active', request: spearSchool, remainingTurns: 2 });
  });

  it('keeps the affected district operating during demolition, then pauses its paid training without replacing the troops', () => {
    let state = fixture();
    city(state).development!.districts['sword-school'] = 2;
    const request = demolish('sword-school');
    state = act(state, { type: 'recruit', cityId: capitalId, kind: 'H' });
    const training = realmCityTraining(state, capitalId).orders[0];
    const beforeRoster = state.armies.find(({ id }) => id === city(state).armyId)!.units;
    state = act(state, order(request));
    expect(realmCityTraining(state, capitalId).orders[0].status).toBe('active');
    expect(city(state).development!.districts['sword-school']).toBe(2);
    master(state);
    state = nextTurn(state);
    expect(city(state).development!.districts['sword-school']).toBe(2);
    expect(jobs(state)[0]).toMatchObject({ status: 'active', remainingTurns: 1 });
    state = nextTurn(state);
    expect(city(state).development!.districts['sword-school']).toBeUndefined();
    expect(realmCityTraining(state, capitalId).orders[0]).toMatchObject({ id: training.id, status: 'paused', remainingTurns: 1, paid: training.paid });
    expect(state.armies.find(({ id }) => id === city(state).armyId)!.units).toEqual(beforeRoster);
  });

  it('rejects demolition of ports, keeps and supporting districts and removes a market at the end of its work', () => {
    let state = fixture();
    city(state).development!.districts = { 'sword-school': 1, forge: 1, workshop: 1, walls: 1 };
    city(state).development!.marketLevel = 2;
    const fort = cityFortification(city(state));
    expect(realmConstructionQuote(state, capitalId, demolish('sword-school'))).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('Оружейная') });
    expect(realmConstructionQuote(state, capitalId, demolish('forge'))).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('Осадная мастерская') });
    for (const district of ['port', 'level']) {
      expect(actRealm(state, order(demolish(district as CityDemolitionDistrict), true)).state).toBe(state);
    }
    expect(planSettlement(city(state)).markets.length).toBeGreaterThan(0);
    state = act(state, order(demolish('market')));
    state = nextTurn(state);
    expect(cityMarketLevel(city(state))).toBe(2);
    state = nextTurn(state);
    expect(cityMarketLevel(city(state))).toBe(0);
    expect(planSettlement(city(state)).markets).toHaveLength(0);
    expect(cityPortLevel(city(state))).toBe(1);
    expect(city(state).development!.level).toBe(3);
    expect(cityFortification(city(state))).toEqual(fort);
    expect(realmConstructionQuote(state, capitalId, { kind: 'market' })).toMatchObject({ current: 0, target: 1, status: 'start' });
  });

  it('applies the local master’s discount once and completes two stages on the next own turn', () => {
    let state = fixture();
    const neighbor = state.cities.find(({ id, owner }) => id !== capitalId && owner === 1)!;
    neighbor.development = { level: 3, districts: { 'sword-school': 1 }, project: null };
    city(state).development!.districts['sword-school'] = 1;
    master(state);
    const forge = { kind: 'district', district: 'forge' } as const;
    expect(realmConstructionQuote(state, capitalId, forge)).toMatchObject({ gold: 88, turns: 1, discount: 20, speedBonus: 1 });
    expect(realmConstructionQuote(state, neighbor.id, forge)).toMatchObject({ gold: 110, turns: 2, speedBonus: 0 });
    state = act(act(state, order(forge)), order(forge, false, neighbor.id));
    expect(faction(state).gold).toBe(1000 - 88 - 110);
    expect(jobs(state)[0]).toMatchObject({ remainingTurns: 2, readyTurn: faction(state).turns + 1 });
    state = nextTurn(state);
    expect(city(state).development?.districts.forge).toBe(1);
    expect(jobs(state, neighbor.id)[0]).toMatchObject({ remainingTurns: 1 });
  });

  it('does not count the master’s speed after expiry, even when the last discount can still be applied', () => {
    let state = fixture();
    city(state).development!.districts['sword-school'] = 1;
    master(state);
    state.provinceEffects![0].throughTurn = faction(state).turns;
    const forge = { kind: 'district', district: 'forge' } as const;
    const correctlyPriced = { gold: 88, turns: 2, speedBonus: 0, readyTurn: faction(state).turns + 2 };
    expect(realmConstructionQuote(state, capitalId, forge)).toMatchObject(correctlyPriced);
    state = act(state, order(forge));
    expect(jobs(state)[0]).toMatchObject({ readyTurn: correctlyPriced.readyTurn, remainingTurns: 2 });
    state = nextTurn(state);
    expect(city(state).development!.districts.forge).toBeUndefined();
    expect(jobs(state)[0]).toMatchObject({ remainingTurns: 1 });
    state = nextTurn(state);
    expect(city(state).development!.districts.forge).toBe(1);
  });

  it('skips an unaffordable order, preserves the paid improvements on capture and gives no refund to either faction', () => {
    let state = fixture();
    const foundry = cityUniqueDistrict(city(state));
    city(state).development!.uniqueLevel = 1;
    city(state).development!.districts.works = 1;
    const production = cityProduction(city(state)).amount;
    faction(state).stock!.iron = 0;
    state = act(state, order(swordSchool, true));
    expect(jobs(state)[0]).toMatchObject({ status: 'waiting', reason: expect.stringContaining('материалов') });
    state = act(state, order(spearSchool, true));
    expect(jobs(state).map(({ status }) => status)).toEqual(['active', 'waiting']);
    expect(jobs(state)[0].request).toEqual(spearSchool);
    state = act(state, order(demolish('works'), true));
    const before = state.factions.map(({ id, gold }) => ({ id, gold }));
    transferRealmCity(state, city(state), 4, 'construction-captured');
    expect(jobs(state)).toHaveLength(0);
    expect(city(state).development!.districts.works).toBe(1);
    expect(cityProduction(city(state)).amount).toBe(production);
    expect(cityUniqueDistrict(city(state))).toMatchObject({ kind: foundry.kind, level: 1 });
    expect(state.factions.map(({ id, gold }) => ({ id, gold }))).toEqual(before);
  });

  it('starts a material-starved waiting job after income without counting the turn on which it starts', () => {
    let state = fixture();
    const needed = cityProjectQuote(city(state), spearSchool)!.supplies;
    for (const commodity of provinceCommodities) if (needed[commodity]) faction(state).stock![commodity] = 0;
    state = act(state, order(spearSchool, true));
    expect(jobs(state)[0]).toMatchObject({ status: 'waiting', refund: { gold: 0, supplies: {} } });
    faction(state).stock = { food: 100, timber: 100, stone: 100, iron: 100 };
    state = nextTurn(state);
    expect(jobs(state)[0]).toMatchObject({ status: 'active', remainingTurns: 2 });
    expect(city(state).development!.districts['spear-school']).toBeUndefined();
    state = nextTurn(nextTurn(state));
    expect(city(state).development!.districts['spear-school']).toBe(1);
  });
});
