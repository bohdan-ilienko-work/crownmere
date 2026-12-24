import { expect, it } from 'vitest';
import { atlas } from './atlas';
import { actRealm, createRealm, realmIncome } from './realm';
import type { RealmState } from './realm';
import { cityFoodUpkeep, cityHarvest, cityTaxableDevelopmentIncome, ensureCityProvision } from './realm-development';
import { advanceRealmProvinceEvents, applyRealmFoodAndGrowth } from './realm-events';
import { realmSightAreas } from './realm-intel';
import { realmCityTaxes } from './realm-tax';
import { realmTradeRoutes } from './realm-trade-routes';
import { provinceFloodSeverities, provinceWeather, provinceWeatherRules, realmProvinceWeatherList, realmProvinceWeatherStatus } from './realm-weather';
import type { CityWeather } from './realm-weather';

const seed = 41;
function matchWeather(cityId: string, weather: CityWeather) {
  const rounds = Array.from({ length: 60 }, (_, index) => index + 3);
  const round = rounds.find((round) => provinceWeather(cityId, round, seed) === weather);
  if (round === undefined) throw new Error(`${cityId} has no ${weather} in the fixture calendar`);
  return round;
}
function onWeather(cityId: string, kind: CityWeather) {
  const state = createRealm({ player: 1, opponents: [5] });
  state.eventSeed = seed;
  state.round = matchWeather(cityId, kind);
  const city = state.cities.find(({ id }) => id === cityId)!;
  return { state, city };
}

it('seeds complete regional weather terms for one to three rounds and preserves unseeded calendars', () => {
  const state = createRealm({ player: 1, opponents: [5] });
  const kinds = new Set<CityWeather>();
  const lengths = new Set<number>();
  const floods = new Set<number>();
  const floodEpisodes = new Map<string, number>();
  for (const eventSeed of [seed, 530]) {
    state.eventSeed = eventSeed;
    for (const { id, dock, gate } of atlas.provinces) {
      for (let round = 3; round <= 38; round++) {
        state.round = round;
        const status = realmProvinceWeatherStatus(state, id);
        if (!status) continue;
        kinds.add(status.kind);
        lengths.add(status.duration);
        const { kind, startsRound, throughRound, remaining, duration } = status;
        expect(remaining).toBe(throughRound - round + 1);
        expect(duration).toBe(throughRound - startsRound + 1);
        expect(startsRound).toBeLessThanOrEqual(round);
        expect(throughRound).toBeGreaterThanOrEqual(round);
        if (kind === 'tailwind' || kind === 'storm') expect(dock).not.toBeNull();
        if (kind === 'flood') {
          const episode = `${eventSeed}/${id}/${startsRound}`;
          const severity = status.flood!;
          expect(provinceFloodSeverities).toContainEqual(severity);
          expect(severity.percent).toBe(floodEpisodes.get(episode) ?? severity.percent);
          floods.add(severity.percent);
          floodEpisodes.set(episode, severity.percent);
        }
        if (kind === 'frost') {
          expect(dock).toBeNull();
          expect(gate[1]).toBeLessThanOrEqual(atlas.coordinates.dimensions[1] * 0.53);
        }
        expect(['fog', 'frost', 'flood', 'tailwind']).not.toContain(provinceWeather(id, round));
      }
    }
  }
  expect([...kinds].sort()).toEqual(['drought', 'flood', 'fog', 'frost', 'illness', 'rain', 'storm', 'tailwind']);
  expect([...lengths].sort()).toEqual([1, 2, 3]);
  expect([...floods].sort((a, b) => a - b)).toEqual([8, 14, 22]);
  const { state: seeded } = onWeather('P01', 'fog');
  const restored = JSON.parse(JSON.stringify(seeded)) as RealmState;
  expect(realmProvinceWeatherList(restored)).toEqual(realmProvinceWeatherList(seeded));
  expect(realmProvinceWeatherList(createRealm({ player: 1, tutorial: true })).length).toBe(0);
});

it('keeps already applied weather on load and announces a multi-round front once', () => {
  const { state, city } = onWeather('P02', 'frost');
  const status = realmProvinceWeatherStatus(state, city.id)!;
  expect(status.startsRound).toBe(state.round);
  expect(status.remaining).toBeGreaterThanOrEqual(2);
  const first = advanceRealmProvinceEvents(state, 1);
  expect(first.filter(({ cityId, kind }) => cityId === city.id && kind === 'weather-frost')).toHaveLength(1);
  const restored = JSON.parse(JSON.stringify(state)) as RealmState;
  expect(realmProvinceWeatherStatus(restored, city.id)).toEqual(status);
  expect(advanceRealmProvinceEvents(restored, 1).some(({ cityId }) => cityId === city.id)).toBe(false);
  restored.round++;
  expect(advanceRealmProvinceEvents(restored, 1).some(({ cityId, kind }) => cityId === city.id && kind === 'weather-frost')).toBe(false);
  expect(realmProvinceWeatherStatus(restored, city.id)?.remaining).toBe(status.remaining - 1);
  const legacyCity = restored.cities.find(({ id }) => id === city.id)!;
  const legacy = ensureCityProvision(legacyCity);
  legacy.weather = 'drought';
  legacy.weatherRound = restored.round;
  expect(realmProvinceWeatherStatus(restored, city.id)).toMatchObject({ kind: 'drought', remaining: 1 });
  expect(advanceRealmProvinceEvents(restored, 1).some(({ cityId }) => cityId === city.id)).toBe(false);
});

it('keeps a legacy save’s current round and adds new weather alongside its original calendar at the next round', () => {
  const legacy = createRealm({ player: 1, opponents: [5] });
  legacy.round = 7;
  const city = legacy.cities.find(({ id }) => id === 'P01')!;
  const applied = ensureCityProvision(city);
  applied.weather = 'storm';
  applied.weatherRound = legacy.round;
  let state = JSON.parse(JSON.stringify(legacy)) as RealmState;
  expect(realmProvinceWeatherStatus(state, city.id)).toMatchObject({ kind: 'storm', remaining: 1 });
  expect(state.weatherExtrasFromRound).toBeUndefined();
  for (let step = 0; step < 3 && state.round === legacy.round; step++) {
    const moved = actRealm(state, { type: 'end-turn' });
    expect(moved.error).toBeUndefined();
    state = moved.state;
  }
  expect(state.weatherExtrasFromRound).toBe(8);
  expect(state.eventSeed).toBeUndefined();
  const added = new Set<CityWeather>();
  for (let round = 9; round <= 38; round++) {
    state.round = round;
    for (const { id } of atlas.provinces) {
      const classic = provinceWeather(id, round);
      const now = realmProvinceWeatherStatus(state, id)?.kind;
      if (classic) expect(now).toBe(classic);
      else if (now) added.add(now);
    }
  }
  expect([...added].sort()).toEqual(['flood', 'fog', 'frost', 'tailwind']);
});

it('reduces actual strategic sight for both the fogbound city and ships near its harbor', () => {
  const { state } = onWeather('P01', 'fog');
  const copy = { ...state, eventSeed: undefined };
  const gate = atlas.provinces.find(({ id }) => id === 'P01')!.gate;
  const dock = atlas.provinces.find(({ id }) => id === 'P01')!.dock!;
  function radius(realm: RealmState, position: readonly [number, number]) {
    return Math.max(...realmSightAreas(realm, 1).filter(({ point }) => point[0] === position[0] && point[1] === position[1])
      .map(({ range }) => range));
  }
  expect(radius(state, gate)).toBe(Math.round(radius(copy, gate) * provinceWeatherRules.fogSightFactor));
  expect(radius(state, dock)).toBe(Math.round(radius(copy, dock) * provinceWeatherRules.fogSightFactor));
  expect(realmProvinceWeatherList(state, 5).some(({ cityId }) => cityId === 'P01')).toBe(false);
});

it('charges extra food and slows growth for the full frost term', () => {
  const { state, city } = onWeather('P02', 'frost');
  const faction = state.factions.find(({ id }) => id === 1)!;
  for (const town of state.cities) if (town.id !== city.id && town.owner === 1) town.owner = null;
  faction.stock!.food = 100;
  ensureCityProvision(city).growth = 30;
  const oldUse = cityFoodUpkeep(city);
  advanceRealmProvinceEvents(state, 1);
  const frostUse = oldUse + provinceWeatherRules.frostFood;
  expect(cityFoodUpkeep(city)).toBe(frostUse);
  expect(realmIncome(state, 1).foodUse).toBe(frostUse);
  const modifier = cityHarvest(city) >= frostUse + 3 ? 4 : 0;
  applyRealmFoodAndGrowth(state, 1);
  expect(faction.stock!.food).toBe(100 - frostUse);
  expect(city.development?.provision?.growth).toBe(30 + 6 + modifier + provinceWeatherRules.frostGrowth);
});

it('closes road trade across a flood region and takes the reported gold from actual income', () => {
  const { state, city } = onWeather('P03', 'flood');
  city.owner = 1;
  const clear = { ...state, eventSeed: undefined };
  expect(realmTradeRoutes(clear).some(({ owner, fromCityId, mode }) => owner === 1 && fromCityId === city.id && mode === 'land')).toBe(true);
  expect(realmTradeRoutes(state).some(({ fromCityId, toCityId, mode }) => mode === 'land' && (fromCityId === city.id || toCityId === city.id))).toBe(false);
  for (const other of state.cities) if (other.owner === 1 && other !== city) other.owner = null;
  city.development!.level = 4;
  city.development!.marketLevel = 3;
  const owner = state.factions.find(({ id }) => id === 1)!;
  const status = realmProvinceWeatherStatus(state, city.id)!;
  const severity = status.flood!;
  expect(status.description).toContain(`${severity.percent}%`);
  for (const rate of ['normal', 'high', 'off'] as const) {
    owner.taxPolicy = rate;
    const usual = realmIncome(clear, 1);
    const flooded = realmIncome(state, 1);
    const loss = Math.round(realmCityTaxes(clear, city).gold * severity.percent / 100);
    expect(flooded.gold).toBe(usual.gold - loss);
    expect(flooded.taxGold).toBe(realmCityTaxes(state, city).gold);
    expect(flooded.levelIncome).toBe(cityTaxableDevelopmentIncome(city));
  }
  const notice = advanceRealmProvinceEvents(state, 1).find(({ kind }) => kind === 'weather-flood');
  expect(notice?.details).toContain(`${severity.percent}%`);
  const restored = JSON.parse(JSON.stringify(state)) as RealmState;
  expect(realmProvinceWeatherStatus(restored, city.id)).toEqual(status);
  const legacy = { ...restored, eventSeed: undefined };
  expect(realmProvinceWeatherStatus(legacy, city.id)).toMatchObject({ kind: 'flood', flood: expect.any(Object) });
});

it('boosts a running sea voyage while leaving a closed harbor at zero income', () => {
  const { state, city } = onWeather('P01', 'tailwind');
  const open = realmIncome(state, 1).voyages?.find(({ portId }) => portId === city.id);
  expect(open?.income).toBe(30);
  expect(realmProvinceWeatherStatus(state, city.id)?.duration).toBe(1);
  ensureCityProvision(city).dockCondition = 0;
  expect(realmIncome(state, 1).voyages?.find(({ portId }) => portId === city.id)).toMatchObject({ income: 0, reason: 'damaged' });
});
