import { atlas, imperialCapitalId } from './atlas';
import type { LandUnitKind } from './battle';
import { realmRecruitOptions } from './realm-model';
import type { RealmCity, RealmFaction } from './realm-model';
import { provinceWeatherRules } from './realm-weather';
import type { CityWeather } from './realm-weather';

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

export const provinces = new Map(atlas.provinces.map((province) => [province.id, province]));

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

export type CityDevelopmentRef = Pick<RealmCity, 'id' | 'development'>;

function uniqueDistrictKind(cityId: string): UniqueDistrictKind {
  const place = provinces.get(cityId);
  const { commodity } = provinceSpecialty(cityId);
  if (!place?.dock) return inlandDistrict[commodity];
  return commodity === 'timber' || place.sector === 2 || place.sector === 6 ? 'shipyard' : 'saltworks';
}

export function districtLevel(level: number | undefined, minimum: 0 | 1): number {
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

export function uniqueLevelFor(city: CityDevelopmentRef, kind: UniqueDistrictKind): number {
  const level = districtLevel(city.development?.uniqueLevel, 0);
  return level > 0 && uniqueDistrictKind(city.id) === kind ? level : 0;
}

export function uniqueProduction(city: CityDevelopmentRef): Partial<ProvinceStock> {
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
