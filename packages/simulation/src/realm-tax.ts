import { atlas, imperialCapitalId, landCost } from './atlas';
import type { Point } from './atlas';
import { landUnitCanFight } from './battle';
import { diplomaticStatus, treatyPartner } from './diplomacy';
import { realmAgentVisible } from './realm-agents';
import { cityDevelopment, cityGateCapacity, cityIrrigationCondition, cityMarketLevel, cityPortCondition, cityPortLevel, cityProvision,
  cityTaxableDevelopmentIncome, cityUniqueDistrict, districtTypes, ensureCityProvision } from './realm-development';
import type { DistrictType } from './realm-development';
import { forecastRealmRations } from './realm-events';
import { directLegal, distance } from './realm-land';
import { realmArmyOnLand, realmCityKind, realmCityYield } from './realm-model';
import type { RealmArmy, RealmCity, RealmState } from './realm-model';
import { realmProvinceFloodTaxLoss } from './realm-weather';
import { settlementGateStrengthFactor, settlementTowerStrength, settlementWallMaterial, settlementWallSectionStrength } from './settlement-plan';

export const realmTaxRates = ['off', 'low', 'normal', 'high'] as const;
export type RealmTaxRate = typeof realmTaxRates[number];

export const realmTaxRateNames: Record<RealmTaxRate, string> = {
  off: 'Без налога', low: 'Низкие', normal: 'Обычные', high: 'Высокие',
};

export const realmTaxRateFactors: Record<RealmTaxRate, number> = { off: 0, low: 0.75, normal: 1, high: 1.35 };

const pressure = {
  off: { loyalty: 7, recoveryLimit: 100, unrest: -14, population: 0.034, growth: 5 },
  low: { loyalty: 5, recoveryLimit: 95, unrest: -10, population: 0.026, growth: 3 },
  normal: { loyalty: 3, recoveryLimit: 85, unrest: -6, population: 0.016, growth: 0 },
  high: { loyalty: -5, recoveryLimit: 0, unrest: 8, population: -0.018, growth: -8 },
} satisfies Record<RealmTaxRate, { loyalty: number; recoveryLimit: number; unrest: number; population: number; growth: number }>;

const sites = new Map(atlas.provinces.map((site) => [site.id, site]));
const settlementSize = { hamlet: 620, settlement: 1_140, marketTown: 1_390, capital: 1_760 };

export interface RealmStructuralDamage {
  level: number;
  districts: Partial<Record<DistrictType, number>>;
  port: number;
  market: number;
  industry: number;
  irrigation: number;
}

/** Damage relative to the intact structure, from 0 to 1. Intact quarters are omitted. */
export type RealmCityDamage = Partial<Record<DistrictType | 'keep' | 'market' | 'unique' | 'port' | 'irrigation', number>>;

export interface RealmCityContentmentFactor {
  id: string;
  label: string;
  loyalty: number;
  unrest: number;
}

function bounded(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function cityKind(city: RealmCity) {
  return realmCityKind(city, sites.get(city.id)?.type ?? 'hamlet');
}

function typicalPopulation(city: RealmCity): number {
  return settlementSize[cityKind(city)] + 320 * (cityDevelopment(city).level - 1);
}

export function realmCityPopulation(city: RealmCity): number {
  return cityProvision(city).population ?? typicalPopulation(city);
}

export function realmPlunderPopulationLoss(city: RealmCity): number {
  return Math.round(realmCityPopulation(city) * 0.14);
}

export function applyRealmPlunderPopulation(city: RealmCity): number {
  const loss = realmPlunderPopulationLoss(city);
  ensureCityProvision(city).population = realmCityPopulation(city) - loss;
  return loss;
}

export function realmCityUnrest(city: RealmCity): number {
  return bounded(city.unrest ?? 0, 0, 100);
}

export function cityTaxLoyalty(city: RealmCity): number {
  return city.loyalty ?? (city.owner === null ? city.id === imperialCapitalId ? 100 : 58 : 78);
}

export function recordRealmStructuralDamage(city: RealmCity): void {
  const development = cityDevelopment(city);
  const previous = city.structuralDamage;
  const districts: RealmStructuralDamage['districts'] = {};
  for (const kind of districtTypes) {
    const rank = Math.max(previous?.districts[kind] ?? 0, development.districts[kind] ?? 0);
    if (rank) districts[kind] = rank;
  }
  city.structuralDamage = { districts, level: Math.max(previous?.level ?? 1, development.level),
    port: Math.max(previous?.port ?? 0, cityPortLevel(city)), market: Math.max(previous?.market ?? 0, cityMarketLevel(city)),
    industry: Math.max(previous?.industry ?? 0, cityUniqueDistrict(city).level),
    irrigation: Math.max(previous?.irrigation ?? 0, cityProvision(city).irrigation) };
}

function missingStructures(city: RealmCity): RealmCityDamage {
  const baseline = city.structuralDamage;
  const damage: RealmCityDamage = {};
  if (!baseline) return damage;
  const { level, districts } = cityDevelopment(city);
  const compare = (key: keyof RealmCityDamage, baselineRank: number, rank: number) => {
    if (baselineRank > rank) damage[key] = (baselineRank - rank) / baselineRank;
  };
  compare('keep', baseline.level, level);
  for (const kind of districtTypes) compare(kind, baseline.districts[kind] ?? 0, districts[kind] ?? 0);
  compare('port', baseline.port, cityPortLevel(city));
  compare('market', baseline.market, cityMarketLevel(city));
  compare('unique', baseline.industry, cityUniqueDistrict(city).level);
  compare('irrigation', baseline.irrigation, cityProvision(city).irrigation);
  return damage;
}

export function realmCityDamage(city: RealmCity): RealmCityDamage {
  const damage = missingStructures(city);
  const record = (key: keyof RealmCityDamage, severity: number) => {
    if (severity > (damage[key] ?? 0)) damage[key] = Math.min(1, severity);
  };
  if (cityPortLevel(city)) record('port', (100 - cityPortCondition(city)) / 100);
  if (cityProvision(city).irrigation) record('irrigation', (100 - cityIrrigationCondition(city)) / 100);

  const gate = cityGateCapacity(city);
  record('walls', (gate - city.gate) / gate);
  for (const [id, loss] of Object.entries(city.flankGateDamage ?? {})) {
    const capacity = Math.ceil(gate * settlementGateStrengthFactor(id));
    record('walls', loss / capacity);
  }
  const { level, districts } = cityDevelopment(city);
  const rank = districts.walls ?? 0;
  for (const [id, loss] of Object.entries(city.fortificationDamage ?? {})) {
    const layer = id.includes('-inner-') ? 'inner' : 'outer';
    const material = settlementWallMaterial(city.id, level, rank, layer);
    const capacity = id.startsWith('tower-') ? settlementTowerStrength(material, level, rank, layer)
      : settlementWallSectionStrength(material, level, rank);
    record('walls', loss / capacity);
  }
  return damage;
}

function validRate(value: unknown): value is RealmTaxRate {
  return realmTaxRates.some((rate) => rate === value);
}

export function realmTaxPolicy(state: RealmState, faction = state.player): RealmTaxRate {
  const rate = state.factions.find(({ id }) => id === faction)?.taxPolicy;
  return !state.tutorial && validRate(rate) ? rate : 'normal';
}

function cityOverride(city: RealmCity): RealmTaxRate | undefined {
  const override = city.taxOverride;
  return override && override.owner === city.owner && validRate(override.rate) ? override.rate : undefined;
}

function cityRate(state: RealmState, city: RealmCity): RealmTaxRate {
  return state.tutorial || city.owner === null ? 'normal' : cityOverride(city) ?? realmTaxPolicy(state, city.owner);
}

export function realmCityTaxIncome(state: RealmState, city: RealmCity): { baseGold: number; gold: number } {
  if (city.owner === null) return { baseGold: 0, gold: 0 };
  const nominal = realmCityYield[cityKind(city)][0] + (state.tutorial ? 0 : cityTaxableDevelopmentIncome(city));
  const wealth = state.tutorial ? 1 : bounded(0.5 + 0.5 * realmCityPopulation(city) / typicalPopulation(city), 0.70, 1.20);
  const baseGold = Math.round(nominal * wealth);
  const taxIncome = Math.round(baseGold * realmTaxRateFactors[cityRate(state, city)]);
  return { baseGold, gold: taxIncome - realmProvinceFloodTaxLoss(state, city, taxIncome) };
}

function fightingOnLand(army: RealmArmy): boolean {
  return realmArmyOnLand(army) && army.units.some(({ strength, kind }) => strength > 0 && landUnitCanFight(kind));
}

function localPresence(state: RealmState, city: RealmCity, owner: number, preview: boolean) {
  const ally = treatyPartner(state.diplomacy, owner, 'alliance');
  const gate = sites.get(city.id)!.gate;
  const near = (point: Point, range: number) => distance(point, gate) <= range
    && directLegal(point, gate, (sample) => Number.isFinite(landCost(sample)));
  const localArmies = state.armies.filter((army) => distance(army.position, gate) <= 20 && fightingOnLand(army));
  const ownArmy = localArmies.some((army) => army.faction === owner && !army.siegeCityId && near(army.position, 20));
  const alliedArmy = ally !== undefined && localArmies.some((army) => army.faction === ally && !army.siegeCityId && near(army.position, 20));
  const hostileArmy = localArmies.some((army) => army.faction !== owner && diplomaticStatus(state.diplomacy, owner, army.faction) === 'war'
    && (!preview || state.seen[owner]?.some(({ id, visible }) => id === army.id && visible)) && near(army.position, 12));
  const allyAgent = (state.agents ?? []).some((agent) => {
    if ((agent.faction !== owner && agent.faction !== ally) || agent.detainedBy || agent.transit) return false;
    if (!agent.armyId) return near(agent.position, 14) && realmAgentVisible(state, owner, agent);
    const escort = localArmies.find((army) => army.id === agent.armyId && army.faction === agent.faction && !army.siegeCityId);
    return !!escort && near(escort.position, 14);
  });
  return { ownArmy, alliedArmy, hostileArmy, allyAgent };
}

function cityPressure(state: RealmState, city: RealmCity, rate: RealmTaxRate, missingFood: number, preview = false) {
  const { population, loyalty, recoveryLimit, unrest, growth } = pressure[rate];
  const shortage = missingFood > 0 ? Math.min(20, 5 + missingFood * 2) : 0;
  const besieged = city.siegeArmyId ? 2 : 0;
  const illness = cityProvision(city).weather === 'illness' ? 2 : 0;
  const currentLoyalty = cityTaxLoyalty(city);
  const factors: RealmCityContentmentFactor[] = [];
  const add = (id: string, label: string, loyalty: number, unrest: number) => {
    if (loyalty || unrest) factors.push({ id, label, loyalty, unrest });
  };
  const recovery = Math.min(loyalty, Math.max(0, recoveryLimit - currentLoyalty));
  add('tax-rate', `Налоговая ставка · ${realmTaxRateNames[rate].toLowerCase()}`, shortage ? Math.min(0, recovery) : recovery, shortage ? Math.max(0, unrest) : unrest);
  if (shortage) add('food-shortage', `Не хватает продовольствия · ${missingFood}`, -shortage, 8 + shortage);
  else add('food-supply', 'Стабильное снабжение', Number(currentLoyalty < 85), -2);
  const occupationAge = state.round - (city.conqueredRound ?? -Infinity);
  if (occupationAge >= 0 && occupationAge < 3) add('recent-conquest', 'Недавний захват', occupationAge - 4, 7 - 2 * occupationAge);
  const presence = city.owner === null ? undefined : localPresence(state, city, city.owner, preview);
  const uprising = state.factions.some(({ eliminated, uprising }) => !eliminated && uprising?.cityId === city.id
    && uprising.against === city.owner && uprising.foundedRound === undefined);
  if (besieged) add('siege', 'Город в осаде', -2, 8);
  else if (uprising || presence?.hostileArmy) add('armed-resistance', 'Вооружённое сопротивление', -2, 5);
  if (presence?.ownArmy) add('friendly-army', 'Своя армия поблизости', 1, -2);
  if (presence?.alliedArmy) add('allied-army', 'Союзная армия поблизости', 1, -2);
  if ((city.agentProtectedThrough ?? 0) >= state.round) add('agent-protection', 'Город под защитой монаха', 1, -4);
  else if (presence?.allyAgent) add('agent-presence', 'Свой или союзный агент поблизости', 1, -2);
  if (city.structuralDamage && Object.keys(missingStructures(city)).length) add('damaged-districts', 'Разрушенные кварталы', -2, 4);
  if (cityProvision(city).irrigation && cityIrrigationCondition(city) < 50) add('damaged-irrigation', 'Разрушенное орошение', -2, 3);
  else if (cityDevelopment(city).level >= 2 || Object.values(cityDevelopment(city).districts).some((rank) => rank > 0)) {
    add('intact-districts', 'Исправные кварталы', 0, -1);
  }
  if (city.gate < cityGateCapacity(city) * 0.7 || Object.values(city.flankGateDamage ?? {}).some((damage) => damage >= 25)) {
    add('damaged-defenses', 'Повреждённые укрепления', -1, 2);
  }
  if (cityPortLevel(city) && cityPortCondition(city) < 80) add('damaged-port', 'Повреждённый причал', -1, 2);
  if (illness) add('illness', 'Болезнь', -2, 6);
  const nextLoyalty = bounded(currentLoyalty + factors.reduce((sum, factor) => sum + factor.loyalty, 0), 0, 100);
  if (shortage || besieged || uprising || rate === 'high') {
    add('community-tension', 'Острый недостаток лояльности', 0, Math.ceil(Math.max(0, 52 - nextLoyalty) / 8));
  }
  const nextUnrest = bounded(realmCityUnrest(city) + factors.reduce((sum, factor) => sum + factor.unrest, 0), 0, 100);
  const people = realmCityPopulation(city);
  const naturalGrowth = (shortage ? Math.min(0, population) : population) - shortage * 0.004 - besieged * 0.013 - illness * 0.01;
  const populationLimit = Math.round(typicalPopulation(city) * 1.4);
  const movement = Math.round(people * naturalGrowth);
  const populationDelta = movement < 0 ? Math.max(Math.min(people, 50) - people, movement)
    : Math.min(Math.max(0, populationLimit - people), movement);
  return { nextLoyalty, nextUnrest, populationDelta, cityGrowth: growth, factors };
}

function projectCityTaxes(state: RealmState, city: RealmCity, forecast?: ReturnType<typeof forecastRealmRations>) {
  const rate = cityRate(state, city);
  const { baseGold, gold } = realmCityTaxIncome(state, city);
  const { hunger, growth } = cityProvision(city);
  const loyalty = cityTaxLoyalty(city);
  const unrest = realmCityUnrest(city);
  const enabled = !state.tutorial && city.owner !== null;
  const expectedFoodShortage = forecast?.missingByCity.get(city.id) ?? 0;
  const projectedCity = forecast?.state.cities.find((item) => item.id === city.id) ?? city;
  const changes = enabled ? cityPressure(forecast?.state ?? state, projectedCity, rate, expectedFoodShortage, true) : undefined;
  return { cityId: city.id, rate, override: enabled ? cityOverride(city) : undefined, baseGold, gold,
    goldDelta: gold - baseGold, population: realmCityPopulation(city), loyalty, unrest, hunger, growth, expectedFoodShortage,
    loyaltyDelta: changes ? changes.nextLoyalty - loyalty : 0, unrestDelta: changes ? changes.nextUnrest - unrest : 0,
    populationDelta: changes?.populationDelta ?? 0, factors: changes?.factors ?? [] };
}

export function realmCityTaxes(state: RealmState, city: RealmCity) {
  return projectCityTaxes(state, city, city.owner === null ? undefined : forecastRealmRations(state, city.owner));
}

export function realmFactionTaxes(state: RealmState, faction = state.player) {
  const forecast = forecastRealmRations(state, faction);
  const cities = state.cities.filter(({ owner }) => owner === faction).map((city) => projectCityTaxes(state, city, forecast));
  const sum = (field: 'gold' | 'baseGold' | 'goldDelta' | 'population') => cities.reduce((total, city) => total + city[field], 0);
  return { rate: realmTaxPolicy(state, faction), gold: sum('gold'), baseGold: sum('baseGold'), goldDelta: sum('goldDelta'),
    population: sum('population'), overrides: cities.filter(({ override }) => override !== undefined).length,
    discontent: cities.filter(({ unrest }) => unrest >= 50).length, cities };
}

export function setRealmTaxPolicy(state: RealmState, rate: RealmTaxRate, resetCityOverrides = false): string | undefined {
  if (state.tutorial) return 'Налоги доступны в основной кампании.';
  const faction = state.factions.find(({ id, eliminated }) => id === state.turn && !eliminated);
  if (!faction || !validRate(rate)) return 'Эта налоговая ставка недоступна.';
  faction.taxPolicy = rate;
  if (resetCityOverrides) for (const city of state.cities) if (city.owner === faction.id) delete city.taxOverride;
}

export function setRealmCityTax(state: RealmState, cityId: string, rate: RealmTaxRate | null): string | undefined {
  if (state.tutorial) return 'Налоги доступны в основной кампании.';
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === state.turn);
  if (!city) return 'Налоги можно устанавливать только для своего города.';
  if (rate === null) delete city.taxOverride;
  else if (validRate(rate)) city.taxOverride = { owner: state.turn, rate };
  else return 'Эта налоговая ставка недоступна.';
}

export function applyRealmCityTaxTurn(state: RealmState, city: RealmCity, missingFood: number) {
  const initialUnrest = realmCityUnrest(city);
  const { nextLoyalty, nextUnrest, populationDelta, cityGrowth } = cityPressure(state, city, cityRate(state, city), missingFood);
  const provision = ensureCityProvision(city);
  provision.population = realmCityPopulation(city) + populationDelta;
  city.loyalty = nextLoyalty;
  if (city.structuralDamage && !Object.keys(missingStructures(city)).length) delete city.structuralDamage;
  if (nextUnrest) city.unrest = nextUnrest;
  else delete city.unrest;
  const alert = initialUnrest < 80 && nextUnrest >= 80 ? 'Город на грани восстания.'
    : initialUnrest < 50 && nextUnrest >= 50 ? 'В городе растёт недовольство.' : undefined;
  return { cityGrowth, alert };
}

export function prepareRealmBotTaxes(state: RealmState, factionId: number) {
  if (state.tutorial || factionId === state.player) return;
  const faction = state.factions.find(({ id }) => id === factionId);
  const cities = state.cities.filter(({ owner }) => owner === factionId);
  if (!faction || !cities.length) return;
  const needCalm = cities.some((city) => realmCityUnrest(city) >= 55 || cityTaxLoyalty(city) < 52);
  const safeToRaise = cities.every((city) => !city.siegeArmyId && !cityProvision(city).hunger
    && cityTaxLoyalty(city) >= 70 && realmCityUnrest(city) < 18);
  const upkeep = (faction.ledger?.landUpkeep ?? 0) + (faction.ledger?.fleetUpkeep ?? 0);
  if (needCalm) faction.taxPolicy = faction.gold >= upkeep * 2 + 60 ? 'low' : 'normal';
  else if (safeToRaise && faction.gold < upkeep + 35) faction.taxPolicy = 'high';
  else faction.taxPolicy = 'normal';
}
