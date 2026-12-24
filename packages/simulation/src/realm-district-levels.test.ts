import { describe, expect, it } from 'vitest';
import { atlas } from './atlas';
import { cityCommodityPackage, commodityOrderText, commodityTradeQuote, tradeProvinceCommodity } from './realm-commerce';
import {
  advanceCityProject, beginCityProject, cityDevelopment, cityFortification, cityHarvest, cityMarketLevel, cityPortCapacity, cityPortCondition,
  cityPortLevel, cityPortTradeCapacity, cityProduction, cityProjectQuote, cityRecruitQuote, cityUniqueDistrict, developmentIncome, ensureCityProvision,
} from './realm-development';
import type { RealmCity, RealmState } from './realm-model';
import { createRealm, realmPorts } from './realm';
import { refreshRealmSight } from './realm-intel';
import { calculateTrade } from './naval';

const realm = () => createRealm({ player: 1 });
const abundant = () => ({ food: 100, timber: 100, stone: 100, iron: 100 });
const city = (state: RealmState, id: string) => state.cities.find((item) => item.id === id)!;
const owner = (state: RealmState, id: number) => state.factions.find((faction) => faction.id === id)!;

function provision(state: RealmState) {
  owner(state, 1).gold = 800;
  owner(state, 1).stock = abundant();
}

describe('settlement district levels', () => {
  it('gives every authored harbor level one and never creates a port from stale inland save data', () => {
    const state = realm();
    for (const province of atlas.provinces) expect(cityPortLevel(city(state, province.id))).toBe(province.dock ? 1 : 0);
    const inland = city(state, 'P02');
    inland.development!.portLevel = 3;
    expect(cityPortLevel(inland)).toBe(0);
    expect(cityPortTradeCapacity(inland)).toBe(0);
    expect(cityProjectQuote(inland, { kind: 'port' })).toBeUndefined();
    expect(realmPorts(state).some(({ id }) => id === inland.id)).toBe(false);
  });

  it('improves port commerce without repairing damage or collecting income through a blockade', () => {
    const state = realm();
    provision(state);
    const harbor = city(state, 'P01');
    const first = cityProjectQuote(harbor, { kind: 'port' })!;
    expect(first).toMatchObject({ target: 2, turns: 2, reason: undefined });
    expect(cityPortTradeCapacity(harbor)).toBe(1);
    ensureCityProvision(harbor).dockCondition = 61;
    expect(beginCityProject(state, harbor.id, { kind: 'port' })).toBeUndefined();
    expect(owner(state, 1).gold).toBe(800 - first.gold);
    expect(owner(state, 1).stock!.timber).toBe(100 - first.supplies.timber!);
    expect(advanceCityProject(harbor)).toBeUndefined();
    expect(cityPortLevel(harbor)).toBe(1);
    expect(advanceCityProject(harbor)?.target).toBe(2);
    expect(cityPortCondition(harbor)).toBe(61);
    expect(cityPortCapacity(harbor)).toBe(0.5);
    const port = () => realmPorts(state).find(({ id }) => id === harbor.id)!;
    expect(calculateTrade(1, [port()], [], () => false, []).portIncome).toBe(17);
    expect(cityProjectQuote(harbor, { kind: 'port' })?.reason).toContain('4');
    expect(cityProjectQuote(harbor, { kind: 'repair-port' })?.target).toBe(100);
    expect(beginCityProject(state, harbor.id, { kind: 'repair-port' })).toBeUndefined();
    advanceCityProject(harbor);
    expect(cityPortLevel(harbor)).toBe(2);
    expect(calculateTrade(1, [port()], [], () => false, []).portIncome).toBe(35);
    const enemy = state.fleets.find(({ faction }) => faction !== 1)!;
    enemy.position = port().dock;
    expect(calculateTrade(1, [port()], [enemy], (a, b) => a !== b, [{ portId: harbor.id, fleetId: enemy.id }]).portIncome).toBe(0);
  });

  it('retains the first-level trade package and scales actual shipment, income, and display with market upgrades', () => {
    const state = realm();
    provision(state);
    owner(state, 5).stock = abundant();
    state.fleets.find(({ faction }) => faction === 1)!.position = atlas.provinces.find(({ id }) => id === 'P17')!.dock!;
    refreshRealmSight(state);
    const harbor = city(state, 'P01');
    const offer = { cityId: harbor.id, partnerId: 5, commodity: 'food', direction: 'buy' } as const;
    const before = developmentIncome(state, 1).levelIncome;
    expect(cityMarketLevel(harbor)).toBe(1);
    expect(commodityTradeQuote(state, offer)).toMatchObject({ amount: 5, payment: 15 });
    expect(beginCityProject(state, harbor.id, { kind: 'market' })).toBeUndefined();
    expect(advanceCityProject(harbor)).toBeUndefined();
    expect(advanceCityProject(harbor)).toBeUndefined();
    expect(advanceCityProject(harbor)?.target).toBe(2);
    expect(cityCommodityPackage(harbor)).toBe(7);
    expect(commodityTradeQuote(state, offer)).toMatchObject({ amount: 7, payment: 21, shipping: 2 });
    expect(developmentIncome(state, 1).levelIncome).toBe(before + 4);
    expect(tradeProvinceCommodity(state, offer)).toBeUndefined();
    expect(owner(state, 1).stock!.food).toBe(107);
    expect(commodityOrderText(offer, harbor)).toContain('7 units');
    harbor.development!.marketLevel = 3;
    expect(cityCommodityPackage(harbor)).toBe(9);
    expect(developmentIncome(state, 1).levelIncome).toBe(before + 9);
  });

  it('keeps six province-specific families across conquest and applies distinct improvements', () => {
    const state = realm();
    const families = new Map(state.cities.map((settlement) => [cityUniqueDistrict(settlement).kind, settlement]));
    expect([...families.keys()].sort()).toEqual(['forestry', 'foundry', 'granary', 'saltworks', 'shipyard', 'stoneworks']);
    function scaled(kind: 'forestry' | 'foundry' | 'granary' | 'saltworks' | 'shipyard' | 'stoneworks'): RealmCity {
      const settlement = families.get(kind)!;
      expect(cityUniqueDistrict(settlement).level).toBe(0);
      const old = cityUniqueDistrict(settlement);
      settlement.owner = 1;
      expect(cityUniqueDistrict(settlement)).toEqual(old);
      settlement.development = { ...cityDevelopment(settlement), level: 4, uniqueLevel: 0 };
      return settlement;
    }
    const farm = scaled('granary');
    const harvest = cityHarvest(farm);
    farm.development!.uniqueLevel = 2;
    expect(cityHarvest(farm)).toBe(harvest + 8);
    const forest = scaled('forestry');
    const wood = cityProjectQuote(forest, { kind: 'level' })!.supplies.timber!;
    forest.development!.uniqueLevel = 3;
    expect(cityProjectQuote(forest, { kind: 'level' })!.supplies.timber).toBe(wood - 6);
    const foundry = scaled('foundry');
    const recruit = cityRecruitQuote(foundry, 'H').gold;
    const ore = cityProduction(foundry).amount;
    foundry.development!.uniqueLevel = 2;
    expect(cityRecruitQuote(foundry, 'H').gold).toBeLessThan(recruit);
    expect(cityProduction(foundry).amount).toBe(ore + 4);
    const mason = scaled('stoneworks');
    const repair = cityFortification(mason).repair;
    mason.development!.uniqueLevel = 1;
    expect(cityFortification(mason).repair).toBe(repair + 5);
    const shipyard = scaled('shipyard');
    const traffic = cityPortTradeCapacity(shipyard);
    shipyard.development!.uniqueLevel = 2;
    expect(cityPortTradeCapacity(shipyard)).toBeCloseTo(traffic + 6 / 25);
    const salt = scaled('saltworks');
    const income = developmentIncome(state, 1).levelIncome;
    salt.development!.uniqueLevel = 3;
    expect(developmentIncome(state, 1).levelIncome).toBe(income + 9);
  });

  it('builds a unique district over the ordinary project calendar and restores it in progress', () => {
    const state = realm();
    provision(state);
    const farm = city(state, 'P02');
    const harvest = cityHarvest(farm);
    expect(cityUniqueDistrict(farm)).toMatchObject({ kind: 'granary', level: 0 });
    const request = { kind: 'unique' } as const;
    expect(beginCityProject(state, farm.id, request)).toBeUndefined();
    expect(cityUniqueDistrict(farm).level).toBe(0);
    expect(beginCityProject(state, farm.id, { kind: 'market' })).toContain('already underway');
    const restored = city(JSON.parse(JSON.stringify(state)), farm.id);
    expect(advanceCityProject(restored)).toBeUndefined();
    expect(advanceCityProject(restored)).toMatchObject({ request, target: 1 });
    expect(cityHarvest(restored)).toBe(harvest + 4);
    expect(cityProjectQuote(restored, request)).toMatchObject({ target: 2, reason: 'Requires city level 3.' });
  });
});
