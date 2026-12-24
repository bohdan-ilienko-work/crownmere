import {
  cityDevelopment, cityGuardKinds, cityIrrigationCondition, cityMarketLevel, cityPortCondition, cityPortLevel,
  cityProvision, cityUniqueDistrict, districtNames, districtTypes, emptyProvinceStock, ensureCityProvision,
  initialCityDevelopment, provinceCommodities, provinces, provinceSpecialty, provinceStock, uniqueDistricts,
  uniqueLevelFor,
} from './realm-city-development';
import type {
  CityDevelopmentRef, CityProject, CityProjectRequest, DistrictType, ProvinceStock,
} from './realm-city-development';
import type { RealmCity, RealmFaction, RealmState } from './realm-model';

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
