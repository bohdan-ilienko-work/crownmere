import { atlas, imperialCapitalId } from './atlas';
import type { LandUnitKind } from './battle';
import { factionTraditionBonus } from './faction-traditions';
import { realmRecruitOptions } from './realm-model';
import type { RealmCity, RealmFaction, RealmState, RealmUnit } from './realm-model';
import { provinceWeatherRules, realmProvinceWeatherKind } from './realm-weather';
import type { CityWeather } from './realm-weather';

export type { CityWeather } from './realm-weather';

export const provinceCommodities = ['food', 'timber', 'stone', 'iron'] as const;
export type ProvinceCommodity = typeof provinceCommodities[number];
export type ProvinceStock = Record<ProvinceCommodity, number>;

export const commodityNames: Record<ProvinceCommodity, string> = {
  food: 'Food', timber: 'Timber', stone: 'Stone', iron: 'Iron',
};

export const districtTypes = ['works', 'barracks', 'sword-school', 'spear-school', 'forge', 'stables', 'workshop', 'walls'] as const;
export type DistrictType = typeof districtTypes[number];

export const districtNames: Record<DistrictType, string> = {
  works: 'Production', barracks: 'Archery range', 'sword-school': 'Sword school', 'spear-school': 'Spear school',
  forge: 'Armory', stables: 'Stables', workshop: 'Siege workshop', walls: 'Fortifications',
};

export type CityDemolitionDistrict = DistrictType | 'market' | 'unique';
export type CityProjectRequest = { kind: 'level' } | { kind: 'district'; district: DistrictType }
  | { kind: 'irrigation' } | { kind: 'repair-irrigation' } | { kind: 'repair-port' } | { kind: 'port' } | { kind: 'market' } | { kind: 'unique' }
  | { kind: 'demolish'; district: CityDemolitionDistrict };
export interface QueuedCityProject {
  id: string;
  faction: number;
  request: CityProjectRequest;
  target: number;
}
export interface CityProjectPayment {
  gold: number;
  supplies: Partial<ProvinceStock>;
}
export interface CityProject {
  request: CityProjectRequest;
  target: number;
  remainingTurns: number;
  id?: string;
  payment?: CityProjectPayment;
  turns?: number;
}

export interface CityDevelopment {
  level: number;
  districts: Partial<Record<DistrictType, number>>;
  project: CityProject | null;
  projectQueue?: QueuedCityProject[];
  portLevel?: number;
  marketLevel?: number;
  uniqueLevel?: number;
  tradedTurn?: number;
  spotTradePartners?: number[];
  provision?: CityProvision;
}

export interface CityProvision {
  growth: number;
  irrigation: number;
  irrigationCondition?: number;
  hunger: number;
  population?: number;
  dockCondition?: number;
  weather?: CityWeather;
  weatherRound?: number;
  provisionRound?: number;
}

export interface ProvinceSpecialty {
  commodity: ProvinceCommodity;
  landmark: string;
  districtName: string;
  base: number;
}

const production: Record<ProvinceCommodity, Omit<ProvinceSpecialty, 'commodity'>> = {
  food: { landmark: 'Floodplain fields', districtName: 'Canals and granaries', base: 6 },
  timber: { landmark: 'Timber industry', districtName: 'Sawmill', base: 5 },
  stone: { landmark: 'Quarries', districtName: 'Stoneworks', base: 4 },
  iron: { landmark: 'Iron ore', districtName: 'Ore yard', base: 3 },
};

const specialties: Record<string, ProvinceCommodity> = {
  P01: 'stone', P02: 'food', P03: 'iron', P04: 'timber',
  P05: 'food', P06: 'timber', P07: 'iron', P08: 'stone',
  P09: 'stone', P10: 'timber', P11: 'iron', P12: 'food',
  P13: 'iron', P14: 'timber', P15: 'food', P16: 'stone',
  P17: 'stone', P18: 'timber', P19: 'iron', P20: 'food',
  P21: 'iron', P22: 'food', P23: 'stone', P24: 'timber',
  P25: 'timber', P26: 'food', P27: 'stone',
};

const provinces = new Map(atlas.provinces.map((province) => [province.id, province]));

export type UniqueDistrictKind = 'shipyard' | 'saltworks' | 'granary' | 'foundry' | 'stoneworks' | 'forestry';

export const uniqueDistricts: Record<UniqueDistrictKind, { name: string; detail: string; output: Partial<ProvinceStock>; supplies: Partial<ProvinceStock> }> = {
  shipyard: { name: 'Shipyard', detail: 'Each level adds 2 timber and 3 gold from an operating port.',
    output: { timber: 2 }, supplies: { timber: 12, iron: 4 } },
  saltworks: { name: 'Saltworks', detail: 'Each level adds 2 food and 3 gold.',
    output: { food: 2 }, supplies: { timber: 8, stone: 8 } },
  granary: { name: 'Communal granaries', detail: 'Each level adds 4 food from stockpiles, even during droughts.',
    output: { food: 4 }, supplies: { timber: 9, stone: 5 } },
  foundry: { name: 'Foundry', detail: 'Each level adds 2 iron and a 4% discount on heavy swordsmen and recruitment from the Armory and Siege Workshop.',
    output: { iron: 2 }, supplies: { stone: 8, iron: 5 } },
  stoneworks: { name: 'Stoneworks', detail: 'Each level adds 3 stone and 5 gate repair points.',
    output: { stone: 3 }, supplies: { stone: 11, timber: 6 } },
  forestry: { name: 'Timber yard', detail: 'Each level adds 4 timber and saves 2 timber on city projects.',
    output: { timber: 4 }, supplies: { timber: 9, food: 5 } },
};

const inlandDistrict: Record<ProvinceCommodity, UniqueDistrictKind> = { food: 'granary', timber: 'forestry', stone: 'stoneworks', iron: 'foundry' };
const districtNamesByPlace: Record<string, Partial<Record<UniqueDistrictKind, string>>> = {
  P01: { saltworks: 'Silt Court saltworks' }, P05: { shipyard: 'Crimson shipyard' }, P11: { foundry: 'Crown Court foundry' },
  P25: { shipyard: 'Cedar shipyard' }, P27: { saltworks: 'Amber saltworks' },
};

type CityDevelopmentRef = Pick<RealmCity, 'id' | 'development'>;

function uniqueDistrictKind(cityId: string): UniqueDistrictKind {
  const place = provinces.get(cityId);
  const { commodity } = provinceSpecialty(cityId);
  if (!place?.dock) return inlandDistrict[commodity];
  return commodity === 'timber' || place.sector === 2 || place.sector === 6 ? 'shipyard' : 'saltworks';
}

function districtLevel(level: number | undefined, minimum: 0 | 1): number {
  return typeof level === 'number' && Number.isFinite(level) ? Math.min(3, Math.max(minimum, Math.trunc(level))) : minimum;
}

export function cityPortLevel(city: CityDevelopmentRef): number {
  return provinces.get(city.id)?.dock ? districtLevel(city.development?.portLevel, 1) : 0;
}

export function cityMarketLevel(city: CityDevelopmentRef): number {
  const level = city.development?.marketLevel;
  return level === 0 ? 0 : districtLevel(level, 1);
}

export function cityUniqueDistrict(city: CityDevelopmentRef): { kind: UniqueDistrictKind; name: string; level: number; detail: string } {
  const kind = uniqueDistrictKind(city.id);
  const { name, detail } = uniqueDistricts[kind];
  return { kind, name: districtNamesByPlace[city.id]?.[kind] ?? name, detail, level: districtLevel(city.development?.uniqueLevel, 0) };
}

function uniqueLevelFor(city: CityDevelopmentRef, kind: UniqueDistrictKind): number {
  const level = districtLevel(city.development?.uniqueLevel, 0);
  return level > 0 && uniqueDistrictKind(city.id) === kind ? level : 0;
}

function uniqueProduction(city: CityDevelopmentRef): Partial<ProvinceStock> {
  const level = districtLevel(city.development?.uniqueLevel, 0);
  return level ? uniqueDistricts[uniqueDistrictKind(city.id)].output : {};
}

export function provinceSpecialty(cityId: string): ProvinceSpecialty {
  const place = provinces.get(cityId);
  const region = place ? Math.floor(place.gate[0] / 65) + Math.floor(place.gate[1] / 43) : 0;
  const commodity = specialties[cityId] ?? (place?.dock && region % 2 === 0 ? 'food' : provinceCommodities[region % provinceCommodities.length]);
  return { commodity, ...production[commodity] };
}

export function emptyProvinceStock(): ProvinceStock {
  return { food: 0, timber: 0, stone: 0, iron: 0 };
}

export function startingProvinceStock(): ProvinceStock {
  return { food: 30, timber: 24, stone: 18, iron: 8 };
}

export function provinceStock(faction: Pick<RealmFaction, 'stock'>): ProvinceStock {
  return faction.stock ?? emptyProvinceStock();
}

export function initialCityDevelopment(cityId: string, capitalSeat = false): CityDevelopment {
  const type = provinces.get(cityId)?.type;
  const starting = { project: null, marketLevel: 1, uniqueLevel: 0, ...(provinces.get(cityId)?.dock ? { portLevel: 1 } : {}) };
  if (cityId === imperialCapitalId) return { level: 6, districts: { works: 2, barracks: 3, walls: 3, forge: 2 }, ...starting };
  if (type === 'capital' || capitalSeat) return { level: 3, districts: { works: 1, barracks: 2, walls: 1 }, ...starting };
  if (type === 'settlement' || type === 'marketTown') return { level: 2, districts: { barracks: 1 }, ...starting };
  return { level: 1, districts: {}, ...starting };
}

export function cityDevelopment(city: Pick<RealmCity, 'id' | 'development' | 'capitalSeat'>): CityDevelopment {
  return city.development ?? initialCityDevelopment(city.id, city.capitalSeat);
}

export function cityProvision(city: Pick<RealmCity, 'development'>): Readonly<CityProvision> {
  return city.development?.provision ?? { growth: 0, irrigation: 0, hunger: 0 };
}

export function ensureCityProvision(city: RealmCity): CityProvision {
  const development = city.development ??= initialCityDevelopment(city.id, city.capitalSeat);
  return development.provision ??= { growth: 0, irrigation: 0, hunger: 0 };
}

export function cityIrrigationCondition(city: Pick<RealmCity, 'development'>): number {
  const { irrigation, irrigationCondition } = cityProvision(city);
  return irrigation ? irrigationCondition ?? 100 : 0;
}

export function cityIrrigationActiveLevel(city: Pick<RealmCity, 'development'>): number {
  return cityIrrigationCondition(city) >= 50 ? cityProvision(city).irrigation : 0;
}

export function damageCityIrrigation(city: RealmCity): boolean {
  if (!cityIrrigationCondition(city)) return false;
  ensureCityProvision(city).irrigationCondition = 0;
  return true;
}

export function cityPortCondition(city: Pick<RealmCity, 'development'>): number {
  return cityProvision(city).dockCondition ?? 100;
}

export function cityPortCapacity(city: Pick<RealmCity, 'development'>): 0 | 0.5 | 1 {
  const condition = cityPortCondition(city);
  return condition < 45 ? 0 : condition < 80 ? 0.5 : 1;
}

export function cityPortTradeCapacity(city: CityDevelopmentRef, weather = cityProvision(city).weather ?? null): number {
  const level = cityPortLevel(city);
  const base = (level ? 15 + level * 10 : 0) + uniqueLevelFor(city, 'shipyard') * 3;
  const wind = weather === 'tailwind' ? provinceWeatherRules.tailwindTradeFactor : 1;
  return base * cityPortCapacity(city) * wind / 25;
}

export function cityFoodUpkeep(city: Pick<RealmCity, 'id' | 'development' | 'garrison'>, weather = cityProvision(city).weather ?? null): number {
  const { level, districts } = cityDevelopment(city);
  const otherDistricts = districtTypes.filter((district) => district !== 'walls').reduce((total, key) => total + (districts[key] ?? 0), 0);
  const frost = weather === 'frost' ? provinceWeatherRules.frostFood : 0;
  return Math.ceil(level / 2) + (districts.walls ?? 0) + Math.floor(otherDistricts / 3)
    + Math.floor(Math.max(0, city.garrison.length - 2) / 2) + frost;
}

type ProducingCity = Pick<RealmCity, 'id' | 'development'> & { siegeArmyId?: string | null };

function provinceOutput(city: ProducingCity, base: number): number {
  const { level, districts } = cityDevelopment(city);
  return base + level - 1 + [0, 3, 7, 12][districts.works ?? 0];
}

export function cityHarvest(city: ProducingCity): number {
  const specialty = provinceSpecialty(city.id);
  const { weather } = cityProvision(city);
  const irrigation = cityIrrigationActiveLevel(city);
  const dedicated = specialty.commodity === 'food' ? provinceOutput(city, specialty.base) : 0;
  let harvest = dedicated + irrigation * (dedicated ? 2 : 3);
  if (weather === 'drought') harvest = Math.floor(harvest * (0.50 + irrigation * 0.22));
  if (weather === 'rain') harvest += dedicated ? 3 + irrigation : 2;
  if (weather === 'storm') harvest += 2;
  harvest += (uniqueProduction(city).food ?? 0) * districtLevel(city.development?.uniqueLevel, 0);
  return city.siegeArmyId ? Math.floor(harvest / 2) : harvest;
}

export function cityProduction(city: ProducingCity) {
  const { base, commodity, districtName, landmark } = provinceSpecialty(city.id);
  const total = provinceOutput(city, base) + (uniqueProduction(city)[commodity] ?? 0) * districtLevel(city.development?.uniqueLevel, 0);
  const amount = commodity === 'food' ? cityHarvest(city) : city.siegeArmyId ? Math.floor(total / 2) : total;
  return { commodity, amount, landmark, districtName };
}

export function cityGateCapacity(_city: Pick<RealmCity, 'id'>): number {
  return 100;
}

export function cityFortification(city: Pick<RealmCity, 'development'> & Partial<Pick<RealmCity, 'id'>>) {
  const level = city.development?.level ?? 1;
  const walls = city.development?.districts.walls ?? 0;
  const keepLevels = Math.max(0, level - 3);
  return {
    repair: 25 + walls * 5 + (city.id ? uniqueLevelFor({ id: city.id, development: city.development }, 'stoneworks') * 5 : 0),
    siegeResistance: Math.min(15, Math.max(0, level - 2) * 2 + walls * 3),
    gateProtection: walls * 0.12 + keepLevels * 0.03,
    garrisonShield: walls * (2 + 2 * keepLevels),
  };
}

export function cityFieldCapacity(city: Pick<RealmCity, 'garrison'>): number {
  return 8 - city.garrison.length;
}

export function cityGuardKinds(cityId: string, development?: CityDevelopment, capitalSeat = false): LandUnitKind[] {
  const type = provinces.get(cityId)?.type;
  const capital = type === 'capital' || capitalSeat;
  if (!development) return capital ? ['P', 'B'] : ['P'];
  const { level, districts } = development;
  if (cityId === imperialCapitalId) return ['H', 'P', 'B', 'H', 'P'];
  if (capital) return (districts.walls ?? 0) >= 2 ? ['P', 'B', 'H', 'P'] : ['P', 'B', 'H'];
  const guards: LandUnitKind[] = ['P'];
  if (level >= 3 || (districts.walls ?? 0) >= 2) guards.push('B');
  if (level >= 5 || (districts.walls ?? 0) >= 3) guards.push('H');
  return guards;
}

export function syncCityGarrison(city: RealmCity, armySize: number, strength = 25) {
  if (!city.development) return;
  const desired = cityGuardKinds(city.id, city.development, city.capitalSeat).slice(0, Math.max(city.garrison.length, 8 - armySize));
  for (const [index, kind] of desired.entries()) {
    const existing = city.garrison[index];
    if (!existing) city.garrison.push({ id: `${city.id}-guard-${index}`, kind, strength });
    else if (existing.kind !== kind) existing.kind = kind;
  }
}

export const recruitDistricts: Partial<Record<LandUnitKind, readonly (readonly [DistrictType, number])[]>> = {
  L: [['sword-school', 1]], H: [['sword-school', 2]], P: [['spear-school', 1]], B: [['barracks', 1]], R: [['stables', 1]], S: [['workshop', 1]],
  RS: [['stables', 1]], RW: [['stables', 1], ['forge', 1]], RB: [['stables', 2]],
  ENG: [['forge', 1]], RAM: [['workshop', 1]], BAL: [['workshop', 2]], CAT: [['workshop', 2]], TREB: [['workshop', 3]],
};

export const trainingDistrictTypes = ['barracks', 'sword-school', 'spear-school', 'forge', 'stables', 'workshop'] as const;

export function cityRecruitmentDistrict(kind: LandUnitKind): DistrictType | undefined {
  return recruitDistricts[kind]?.[0]?.[0];
}

export function cityRecruitmentLock(city: CityDevelopmentRef, kind: LandUnitKind) {
  const { districts } = cityDevelopment(city);
  const missing = recruitDistricts[kind]?.find(([district, level]) => (districts[district] ?? 0) < level);
  return missing ? { district: missing[0], level: missing[1], current: districts[missing[0]] ?? 0 } : undefined;
}

export function cityRecruitmentRequirement(city: Pick<RealmCity, 'id' | 'development'>, kind: LandUnitKind, tutorial = false) {
  if (tutorial) return undefined;
  const lock = cityRecruitmentLock(city, kind);
  return lock ? `${districtNames[lock.district]} lvl. ${lock.level}` : undefined;
}

export function cityRecruitQuote(city: Pick<RealmCity, 'id' | 'development'>, kind: LandUnitKind, tutorial = false) {
  const price = realmRecruitOptions[kind];
  if (tutorial) return price;
  const ranks = cityDevelopment(city).districts;
  const specialty = recruitDistricts[kind]?.[0]?.[0];
  const specialtyTier = specialty && specialty !== 'barracks' ? ranks[specialty] : 0;
  const foundry = kind === 'H' || recruitDistricts[kind]?.some(([district]) => district === 'forge' || district === 'workshop')
    ? uniqueLevelFor(city, 'foundry') : 0;
  const reduction = Math.max(0, (ranks.barracks ?? 0) - 2) * 0.06 + Math.max(0, (specialtyTier ?? 0) - 1) * 0.08 + foundry * 0.04;
  return { ...price, gold: Math.round(price.gold * (1 - reduction)) };
}

interface ProjectCost {
  gold: number;
  supplies: Partial<ProvinceStock>;
  turns: number;
}

const levelCosts: Record<number, ProjectCost> = {
  2: { gold: 90, supplies: { food: 10, timber: 8 }, turns: 1 },
  3: { gold: 140, supplies: { food: 16, timber: 12, stone: 10 }, turns: 2 },
  4: { gold: 200, supplies: { food: 24, timber: 18, stone: 18 }, turns: 2 },
  5: { gold: 285, supplies: { food: 32, timber: 25, stone: 26, iron: 6 }, turns: 3 },
  6: { gold: 395, supplies: { food: 42, timber: 34, stone: 36, iron: 10 }, turns: 4 },
};

export const districtCosts: Record<DistrictType, ProjectCost & { cityLevel: number; requires?: readonly [DistrictType, number] }> = {
  works: { cityLevel: 1, gold: 55, supplies: { timber: 8, food: 6 }, turns: 2 },
  barracks: { cityLevel: 1, gold: 70, supplies: { timber: 10, food: 8 }, turns: 2 },
  'sword-school': { cityLevel: 1, gold: 70, supplies: { timber: 8, iron: 3 }, turns: 2 },
  'spear-school': { cityLevel: 1, gold: 65, supplies: { timber: 10, food: 6 }, turns: 2 },
  forge: { cityLevel: 3, gold: 110, supplies: { stone: 12, iron: 6 }, turns: 2, requires: ['sword-school', 1] },
  stables: { cityLevel: 4, gold: 125, supplies: { food: 16, timber: 12 }, turns: 2 },
  workshop: { cityLevel: 5, gold: 165, supplies: { timber: 17, stone: 12, iron: 8 }, turns: 2, requires: ['forge', 1] },
  walls: { cityLevel: 2, gold: 85, supplies: { stone: 14, timber: 8 }, turns: 2 },
};

const harborCosts: Record<number, ProjectCost & { cityLevel: number }> = {
  2: { cityLevel: 2, gold: 115, supplies: { timber: 18, stone: 12 }, turns: 2 },
  3: { cityLevel: 4, gold: 185, supplies: { timber: 26, stone: 24, iron: 8 }, turns: 3 },
};

const marketCosts: Record<number, ProjectCost & { cityLevel: number }> = {
  1: { cityLevel: 1, gold: 55, supplies: { timber: 8, stone: 5 }, turns: 2 },
  2: { cityLevel: 2, gold: 80, supplies: { timber: 12, stone: 8 }, turns: 3 },
  3: { cityLevel: 4, gold: 140, supplies: { food: 10, timber: 20, stone: 16 }, turns: 4 },
};

export function cityProjectName(cityId: string, request: CityProjectRequest): string {
  if (request.kind === 'level') return 'City development';
  if (request.kind === 'irrigation') return 'Irrigation';
  if (request.kind === 'repair-irrigation') return 'Repair irrigation';
  if (request.kind === 'repair-port') return 'Pier repairs';
  if (request.kind === 'port') return 'Seaport';
  if (request.kind === 'market') return 'Market district';
  if (request.kind === 'unique') return cityUniqueDistrict({ id: cityId }).name;
  if (request.kind === 'demolish') return `Demolition · ${cityProjectName(cityId, request.district === 'unique' || request.district === 'market'
    ? { kind: request.district } : { kind: 'district', district: request.district })}`;
  return request.district === 'works' ? provinceSpecialty(cityId).districtName : districtNames[request.district];
}

export function cityProjectResultLabel(request: CityProjectRequest, target: number): string {
  return request.kind === 'repair-port' || request.kind === 'repair-irrigation' ? `${target}%` : request.kind === 'demolish' ? 'demolition complete' : `lv. ${target}`;
}

export function cityProjectRank(city: CityDevelopmentRef, request: CityProjectRequest): number {
  if (request.kind === 'port') return cityPortLevel(city);
  if (request.kind === 'market') return cityMarketLevel(city);
  if (request.kind === 'unique') return cityUniqueDistrict(city).level;
  if (request.kind === 'irrigation') return cityProvision(city).irrigation;
  if (request.kind === 'repair-irrigation') return cityIrrigationCondition(city);
  if (request.kind === 'repair-port') return cityPortCondition(city);
  if (request.kind === 'level') return cityDevelopment(city).level;
  if (request.district === 'market') return cityMarketLevel(city);
  if (request.district === 'unique') return cityUniqueDistrict(city).level;
  return cityDevelopment(city).districts[request.district] ?? 0;
}

function quoteCityProject(city: CityDevelopmentRef, request: CityProjectRequest) {
  const { level, districts } = cityDevelopment(city);
  if (request.kind === 'demolish') {
    const { district } = request;
    if (district !== 'market' && district !== 'unique' && !Object.hasOwn(districtCosts, district)) return undefined;
    const rank = district === 'market' ? cityMarketLevel(city) : district === 'unique' ? cityUniqueDistrict(city).level : districts[district] ?? 0;
    if (rank <= 0) return undefined;
    const dependent = districtTypes.find((kind) => districtCosts[kind].requires?.[0] === district && (districts[kind] ?? 0) > 0);
    return { target: 0, gold: 0, supplies: {}, turns: rank >= 2 ? 2 : 1,
      reason: dependent ? `Demolish the dependent district “${districtNames[dependent]}” first.` : undefined };
  }
  if (request.kind === 'level') {
    const cost = levelCosts[level + 1];
    return cost ? { ...cost, target: level + 1, reason: undefined } : undefined;
  }
  if (request.kind === 'irrigation') {
    const target = cityProvision(city).irrigation + 1;
    if (target > 2) return undefined;
    return {
      target, gold: target === 1 ? 60 : 100, supplies: { timber: 5 + target * 4, stone: 3 + target * 4 },
      turns: target, reason: target > 1 && cityIrrigationCondition(city) < 100 ? 'Restore the canals first.'
        : target === 2 && level < 2 ? 'Requires city level 2.' : undefined,
    };
  }
  if (request.kind === 'repair-irrigation') {
    const built = cityProvision(city).irrigation;
    if (!built || cityIrrigationCondition(city) >= 100) return undefined;
    return { target: 100, gold: 30 + built * 10, supplies: { timber: 3 + built * 2, stone: 3 + built * 2 },
      turns: built, reason: undefined };
  }
  if (request.kind === 'repair-port') {
    const damage = 100 - cityPortCondition(city);
    if (!provinces.get(city.id)?.dock || damage <= 0) return undefined;
    return {
      target: 100, gold: Math.max(25, Math.ceil(damage * 0.69)),
      supplies: { timber: Math.ceil(damage / 5), stone: Math.ceil(damage / 8) }, turns: damage >= 56 ? 2 : 1, reason: undefined,
    };
  }
  if (request.kind === 'port' || request.kind === 'market') {
    const port = request.kind === 'port';
    const current = port ? cityPortLevel(city) : cityMarketLevel(city);
    if (port && current === 0) return undefined;
    const target = current + 1;
    const cost = (port ? harborCosts : marketCosts)[target];
    if (!cost) return undefined;
    const { cityLevel, ...price } = cost;
    return { ...price, target, reason: level < cityLevel ? `Requires city level ${cityLevel}.` : undefined };
  }
  if (request.kind === 'unique') {
    const { kind, level: rank } = cityUniqueDistrict(city);
    if (rank >= 3) return undefined;
    const target = rank + 1;
    const cityLevel = 1 + rank * 2;
    const supplies = Object.fromEntries(Object.entries(uniqueDistricts[kind].supplies).map(([item, amount]) =>
      [item, Math.ceil(amount * (1 + rank * 0.6))])) as Partial<ProvinceStock>;
    return { target, gold: 70 + rank * 45, supplies, turns: target + 1, reason: level < cityLevel ? `Requires city level ${cityLevel}.` : undefined };
  }
  const district = districtCosts[request.district];
  const tier = (districts[request.district] ?? 0) + 1;
  if (tier > 3) return undefined;
  const minLevel = Math.min(6, district.cityLevel + tier - 1);
  const requirement = district.requires;
  const reason = level < minLevel ? `Requires city level ${minLevel}.` : requirement && (districts[requirement[0]] ?? 0) < requirement[1]
    ? `Requires a level ${requirement[1]} “${districtNames[requirement[0]]}” district.` : undefined;
  const multiplier = 1 + (tier - 1) * 0.65;
  const supplies = Object.fromEntries(provinceCommodities.flatMap((commodity) => {
    const amount = district.supplies[commodity];
    return amount ? [[commodity, Math.ceil(amount * multiplier)]] : [];
  })) as Partial<ProvinceStock>;
  return { target: tier, gold: Math.round(district.gold * multiplier), supplies, turns: district.turns + tier - 1, reason };
}

export function cityProjectQuote(city: CityDevelopmentRef, request: CityProjectRequest) {
  const quote = quoteCityProject(city, request);
  if (!quote || !quote.supplies.timber || request.kind === 'repair-port') return quote;
  const saving = uniqueLevelFor(city, 'forestry') * 2;
  return saving ? { ...quote, supplies: { ...quote.supplies, timber: Math.max(1, quote.supplies.timber - saving) } } : quote;
}

export function damageCityDevelopment(city: RealmCity): void {
  const development = city.development ??= initialCityDevelopment(city.id, city.capitalSeat);
  const level = Math.max(1, development.level - 1);
  development.level = level;
  for (const district of districtTypes) {
    const rank = development.districts[district];
    if (rank) development.districts[district] = Math.min(rank, Math.max(0, level - districtCosts[district].cityLevel + 1));
  }
  if (development.portLevel) development.portLevel = Math.min(development.portLevel, level >= 4 ? 3 : level >= 2 ? 2 : 1);
  if (development.marketLevel) development.marketLevel = Math.min(development.marketLevel, level >= 4 ? 3 : level >= 2 ? 2 : 1);
  if (development.uniqueLevel) development.uniqueLevel = Math.min(development.uniqueLevel, Math.ceil(level / 2));
  if (development.provision?.irrigation === 2 && level === 1) development.provision.irrigation = 1;
}

export function canAffordCityProject(faction: Pick<RealmFaction, 'gold' | 'stock'>, cost: ProjectCost) {
  const stock = provinceStock(faction);
  return faction.gold >= cost.gold && provinceCommodities.every((item) => stock[item] >= (cost.supplies[item] ?? 0));
}

export function beginCityProject(state: RealmState, cityId: string, request: CityProjectRequest,
  priced?: ReturnType<typeof cityProjectQuote>): string | undefined {
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === state.turn);
  const faction = state.factions.find(({ id }) => id === state.turn);
  if (state.tutorial || !city || !faction || city.servicesBlocked || city.siegeArmyId || city.servicesTurn !== state.turnSerial) {
    return 'Construction is currently unavailable.';
  }
  const development = city.development ??= initialCityDevelopment(city.id);
  if (development.project) return 'Construction is already underway in the city.';
  if ((request.kind === 'port' || request.kind === 'repair-port') && !cityPortLevel(city)) return 'The city has no seaport.';
  if (request.kind === 'repair-port' && state.blockades.some(({ portId }) => portId === cityId)) return 'Repairs are suspended by the naval blockade.';
  const quote = priced ?? cityProjectQuote(city, request);
  if (!quote) return 'Maximum level reached.';
  if (quote.reason) return quote.reason;
  if (!canAffordCityProject(faction, quote)) return 'Insufficient gold or materials.';
  faction.gold -= quote.gold;
  const stock = faction.stock ??= emptyProvinceStock();
  for (const item of provinceCommodities) stock[item] -= quote.supplies[item] ?? 0;
  development.project = { request, target: quote.target, remainingTurns: quote.turns };
}

export function applyCityProjectResult(city: RealmCity, { request, target }: Pick<CityProject, 'request' | 'target'>): void {
  const development = city.development;
  if (!development) return;
  if (request.kind === 'level') {
    development.level = target;
    if (development.provision) development.provision.growth = 0;
  } else if (request.kind === 'district') development.districts[request.district] = target;
  else if (request.kind === 'irrigation') {
    const provision = ensureCityProvision(city);
    provision.irrigation = target;
    provision.irrigationCondition = 100;
  } else if (request.kind === 'repair-irrigation') ensureCityProvision(city).irrigationCondition = target;
  else if (request.kind === 'repair-port') ensureCityProvision(city).dockCondition = target;
  else if (request.kind === 'port' && provinces.get(city.id)?.dock) development.portLevel = target;
  else if (request.kind === 'market') development.marketLevel = target;
  else if (request.kind === 'unique') development.uniqueLevel = target;
  else if (request.kind === 'demolish') {
    if (request.district === 'market') development.marketLevel = 0;
    else if (request.district === 'unique') development.uniqueLevel = 0;
    else delete development.districts[request.district];
  }
}

export function advanceCityProject(city: RealmCity, blockaded = city.marineBlocked, progress = 1): CityProject | undefined {
  const development = city.development;
  const project = development?.project;
  if (!development || !project || city.siegeArmyId || (blockaded && project.request.kind === 'repair-port')) return undefined;
  project.remainingTurns = Math.max(0, project.remainingTurns - progress);
  if (project.remainingTurns > 0) return undefined;
  applyCityProjectResult(city, project);
  if (project.request.kind === 'level'
    || ((project.request.kind === 'district' || project.request.kind === 'demolish') && project.request.district === 'walls')) {
    delete city.fortificationDamage;
  }
  if (project.request.kind === 'demolish' && project.request.district === 'walls') {
    city.garrison.length = Math.min(city.garrison.length, cityGuardKinds(city.id, development).length);
    delete city.flankGateDamage;
  }
  // Demolishing a damaged quarter deliberately abandons its former rank.
  if (project.request.kind === 'demolish' && city.structuralDamage) {
    const { district } = project.request;
    if (district === 'market') city.structuralDamage.market = 0;
    else if (district === 'unique') city.structuralDamage.industry = 0;
    else delete city.structuralDamage.districts[district];
  }
  development.project = null;
  return project;
}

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
