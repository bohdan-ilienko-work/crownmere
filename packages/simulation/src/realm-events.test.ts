import { describe, expect, it } from 'vitest';
import { actRealm, createRealm, realmIncome } from './realm';
import {
  advanceCityProject, beginCityProject, cityDevelopment, cityFoodUpkeep, cityHarvest, cityPortCapacity,
  cityPortCondition, cityProvision, developmentIncome, ensureCityProvision,
} from './realm-development';
import type { CityWeather } from './realm-development';
import { advanceRealmProvinceEvents, applyRealmFoodAndGrowth, provinceWeather } from './realm-events';

function droughtOrStorm(cityId: string, weather: CityWeather) {
  const round = Array.from({ length: 28 }, (_, index) => index + 3).find((round) => provinceWeather(cityId, round) === weather);
  if (round === undefined) throw new Error(`Fixture ${cityId} has no ${weather}`);
  return round;
}

describe('province food and growth', () => {
  it('deterministically changes local crop output and lets irrigation protect an existing farm', () => {
    const state = createRealm({ player: 1, opponents: [4] });
    const farm = state.cities.find(({ id }) => id === 'P02')!;
    const normal = cityHarvest(farm);
    state.round = droughtOrStorm(farm.id, 'drought');
    const copy = structuredClone(state);
    const first = advanceRealmProvinceEvents(state, 1);
    expect(advanceRealmProvinceEvents(copy, 1)).toEqual(first);
    expect(advanceRealmProvinceEvents(state, 1)).toEqual([]);
    expect(cityHarvest(farm)).toBeLessThan(normal);

    const faction = state.factions.find(({ id }) => id === 1)!;
    faction.gold += 500;
    faction.stock!.stone = 30;
    faction.stock!.timber = 30;
    expect(beginCityProject(state, farm.id, { kind: 'irrigation' })).toBeUndefined();
    expect(advanceCityProject(farm)?.request).toEqual({ kind: 'irrigation' });
    expect(cityProvision(farm).irrigation).toBe(1);
    expect(cityHarvest(farm)).toBeGreaterThan(cityHarvest(copy.cities.find(({ id }) => id === farm.id)!));

    state.round = droughtOrStorm(farm.id, 'rain');
    advanceRealmProvinceEvents(state, 1);
    expect(cityProvision(farm).weather).toBe('rain');
    expect(cityHarvest(farm)).toBeGreaterThan(normal);
  });

  it('deducts city-dependent provisions once and causes famine when the grain is gone', () => {
    const state = createRealm({ player: 1, opponents: [4] });
    const capital = state.cities.find(({ id }) => id === 'P01')!;
    const faction = state.factions.find(({ id }) => id === 1)!;
    const previousUpkeep = cityFoodUpkeep(capital);
    const development = cityDevelopment(capital);
    development.level = 6;
    development.districts.walls = 3;
    development.districts.forge = 2;
    expect(cityFoodUpkeep(capital)).toBeGreaterThan(previousUpkeep);
    ensureCityProvision(capital).growth = 75;
    state.round = 9;
    faction.stock!.food = 0;
    const guard = capital.garrison[0];
    const strength = guard.strength;
    expect(applyRealmFoodAndGrowth(state, 1).some(({ cityId, text }) => cityId === capital.id && text.includes('Famine'))).toBe(true);
    expect(cityProvision(capital)).toMatchObject({ hunger: 1, growth: 63 });
    expect(applyRealmFoodAndGrowth(state, 1)).toEqual([]);
    expect(faction.stock!.food).toBe(0);
    state.round += 1;
    applyRealmFoodAndGrowth(state, 1);
    expect(guard.strength).toBeLessThan(strength);
    expect(cityProvision(capital).hunger).toBe(2);
    state.round += 1;
    faction.stock!.food = 200;
    const upkeep = developmentIncome(state, 1).foodUse;
    expect(applyRealmFoodAndGrowth(state, 1).some(({ text }) => text.includes('Famine has ended'))).toBe(true);
    expect(faction.stock!.food).toBe(200 - upkeep);
    expect(cityProvision(capital).hunger).toBe(0);
  });

  it('raises a well-fed city level after sustained growth and keeps the tutorial isolated', () => {
    const state = createRealm({ player: 1, opponents: [4] });
    const capital = state.cities.find(({ id }) => id === 'P01')!;
    state.round = 8;
    state.factions.find(({ id }) => id === 1)!.stock!.food = 200;
    ensureCityProvision(capital).growth = 97;
    const level = cityDevelopment(capital).level;
    expect(applyRealmFoodAndGrowth(state, 1).some(({ cityId, text }) => cityId === capital.id && text.includes('The city grew'))).toBe(true);
    expect(cityDevelopment(capital).level).toBe(level + 1);
    expect(cityProvision(capital).growth).toBe(0);

    const tutorial = createRealm({ player: 1, opponents: [4], tutorial: true });
    const prior = structuredClone(tutorial);
    expect(advanceRealmProvinceEvents(tutorial, 1)).toEqual([]);
    expect(applyRealmFoodAndGrowth(tutorial, 1)).toEqual([]);
    expect(tutorial).toEqual(prior);
  });
});

it('retains storm damage and permits repair even with no working port capacity', () => {
  const state = createRealm({ player: 1, opponents: [4] });
  const town = state.cities.find(({ id }) => id === 'P01')!;
  const faction = state.factions.find(({ id }) => id === 1)!;
  expect(cityPortCapacity(town)).toBe(1);
  ensureCityProvision(town).dockCondition = 68;
  const normalHarvest = cityHarvest(town);
  expect(cityPortCapacity(town)).toBe(0.5);
  state.round = droughtOrStorm(town.id, 'storm');
  expect(advanceRealmProvinceEvents(state, 1).find(({ cityId }) => cityId === town.id)?.details).toContain('port closed');
  expect(cityHarvest(town)).toBe(normalHarvest + 2);
  const damage = cityPortCondition(town);
  expect(cityPortCapacity(town)).toBe(0);
  state.round += 1;
  advanceRealmProvinceEvents(state, 1);
  expect(cityPortCondition(town)).toBe(damage);

  faction.gold += 500;
  faction.stock!.stone = 50;
  faction.stock!.timber = 50;
  expect(beginCityProject(state, town.id, { kind: 'repair-port' })).toBeUndefined();
  expect(advanceCityProject(town)).toBeUndefined();
  expect(cityPortCapacity(town)).toBe(0);
  expect(advanceCityProject(town)?.request).toEqual({ kind: 'repair-port' });
  expect(cityPortCondition(town)).toBe(100);
  expect(cityPortCapacity(town)).toBe(1);
});

it('reduces actual trade and reopens the port after a repair ordered in the campaign', () => {
  let state = createRealm({ player: 1, opponents: [4] });
  const town = state.cities.find(({ id }) => id === 'P01')!;
  const owner = state.factions.find(({ id }) => id === 1)!;
  const provision = ensureCityProvision(town);
  const voyage = () => realmIncome(state, 1).voyages?.find(({ portId }) => portId === town.id);
  expect(voyage()).toMatchObject({ income: 25, reason: 'open' });
  provision.dockCondition = 61;
  expect(voyage()).toMatchObject({ income: 12, reason: 'open' });
  provision.dockCondition = 20;
  expect(voyage()).toMatchObject({ income: 0, reason: 'damaged' });
  owner.gold += 500;
  owner.stock!.stone = 50;
  owner.stock!.timber = 50;
  const order = actRealm(state, { type: 'build-city', cityId: town.id, project: { kind: 'repair-port' } });
  expect(order.error).toBeUndefined();
  state = JSON.parse(JSON.stringify(order.state));
  const turns = owner.turns;
  for (let index = 0; index < 6; index += 1) {
    const advance = actRealm(state, { type: 'end-turn' });
    expect(advance.error).toBeUndefined();
    state = advance.state;
    if (state.turn === 1 && state.factions.find(({ id }) => id === 1)!.turns === turns + 2) break;
  }
  expect(voyage()).toMatchObject({ income: 25, reason: 'open' });
  expect(state.log.some(({ text, visibleTo }) => text.includes('Pier repairs 100%') && visibleTo?.length === 1 && visibleTo[0] === 1)).toBe(true);
});
