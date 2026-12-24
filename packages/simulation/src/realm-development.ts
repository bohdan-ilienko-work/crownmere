import { imperialCapitalId } from './atlas';
import { factionTraditionBonus } from './faction-traditions';
import {
  cityDevelopment, cityFoodUpkeep, cityGuardKinds, cityHarvest, cityIrrigationActiveLevel, cityMarketLevel,
  cityProduction, districtLevel, emptyProvinceStock, initialCityDevelopment, provinceCommodities,
  startingProvinceStock, uniqueLevelFor, uniqueProduction,
} from './realm-city-development';
import type { RealmCity, RealmState, RealmUnit } from './realm-model';
import { realmProvinceWeatherKind } from './realm-weather';

export type { CityWeather } from './realm-weather';
export {
  cityDevelopment, cityFieldCapacity, cityFoodUpkeep, cityFortification, cityGateCapacity, cityGuardKinds,
  cityHarvest, cityIrrigationActiveLevel, cityIrrigationCondition, cityMarketLevel, cityPortCapacity,
  cityPortCondition, cityPortLevel, cityPortTradeCapacity, cityProduction, cityProvision,
  cityRecruitmentDistrict, cityRecruitmentLock, cityRecruitmentRequirement, cityRecruitQuote,
  cityUniqueDistrict, commodityNames, damageCityIrrigation, districtNames, districtTypes, emptyProvinceStock,
  ensureCityProvision, initialCityDevelopment, provinceCommodities, provinceSpecialty, provinceStock,
  recruitDistricts, startingProvinceStock, syncCityGarrison, trainingDistrictTypes, uniqueDistricts,
} from './realm-city-development';
export type {
  CityDemolitionDistrict, CityDevelopment, CityProject, CityProjectPayment, CityProjectRequest, CityProvision,
  DistrictType, ProvinceCommodity, ProvinceSpecialty, ProvinceStock, QueuedCityProject, UniqueDistrictKind,
} from './realm-city-development';
export {
  advanceCityProject, applyCityProjectResult, beginCityProject, canAffordCityProject, cityProjectName,
  cityProjectQuote, cityProjectRank, cityProjectResultLabel, damageCityDevelopment, districtCosts,
} from './realm-city-projects';

export function cityTaxableDevelopmentIncome(city: RealmCity): number {
  return city.siegeArmyId ? 0 : Math.max(0, cityDevelopment(city).level - 2) * 4
    + [0, 0, 4, 9][cityMarketLevel(city)] + uniqueLevelFor(city, 'saltworks') * 3;
}

export function developmentIncome(state: RealmState, faction: number) {
  const production = emptyProvinceStock();
  if (state.tutorial) return { production, supportGold: 0, supportReserves: 0, levelIncome: 0, foodUse: 0, foodShortage: 0 };
  const holdings = state.cities.filter(({ owner }) => owner === faction);
  let levelIncome = 0;
  let foodUse = 0;
  let timberBonus = factionTraditionBonus(faction, 'timber');
  let harvestBonus = factionTraditionBonus(faction, 'harvest');
  for (const city of holdings) {
    const weather = realmProvinceWeatherKind(state, city);
    const { commodity, amount } = cityProduction(city);
    production[commodity] += amount;
    if (commodity !== 'food') production.food += cityHarvest(city);
    const bonuses = uniqueProduction(city);
    const rank = districtLevel(city.development?.uniqueLevel, 0);
    for (const item of provinceCommodities) if (item !== commodity && item !== 'food') {
      const output = (bonuses[item] ?? 0) * rank;
      production[item] += city.siegeArmyId ? Math.floor(output / 2) : output;
    }
    if (!city.siegeArmyId) {
      if (timberBonus > 0 && (commodity === 'timber' || bonuses.timber)) {
        production.timber++;
        timberBonus--;
      }
      if (harvestBonus > 0 && (commodity === 'food' || bonuses.food || cityIrrigationActiveLevel(city) > 0)) {
        production.food++;
        harvestBonus--;
      }
    }
    foodUse += cityFoodUpkeep(city, weather ?? null);
    levelIncome += cityTaxableDevelopmentIncome(city);
  }
  const largest = Math.max(holdings.length, ...state.factions.filter(({ eliminated }) => !eliminated)
    .map(({ id }) => state.cities.filter(({ owner }) => owner === id).length));
  const gap = Math.min(3, largest - holdings.length);
  const owner = state.factions.find(({ id }) => id === faction);
  const foodShortage = Math.max(0, foodUse - (owner?.stock?.food ?? 0) - production.food);
  return { production, supportGold: gap * 14, supportReserves: gap * 3, levelIncome, foodUse, foodShortage };
}

export function migrateRealmDevelopment(realm: RealmState): RealmState {
  if (realm.tutorial) return realm;
  if (realm.cities.every(({ development }) => development) && realm.factions.every(({ stock }) => stock)) return realm;
  return { ...realm, cities: realm.cities.map((city) => city.development ? city : { ...city, ...(city.id === imperialCapitalId && city.owner === null
    ? { garrison: cityGuardKinds(city.id, initialCityDevelopment(city.id)).map((kind, index): RealmUnit => ({
      id: `${city.id}-guard-${index}`, kind, strength: 100,
    })) } : {}), development: initialCityDevelopment(city.id) }),
  factions: realm.factions.map((faction) => faction.stock ? faction : { ...faction, stock: startingProvinceStock() }) };
}
