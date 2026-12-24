import { landUnitIsCavalry } from './battle';
import type { LandUnitKind } from './battle';
import { landUnitIsHeavyEngine } from './battle-siege-weapons';
import { NAVAL_SHIPS } from './naval';
import { fightingUnit, knownArmyAt } from './realm-ai-land-orders';
import type { CityIntel } from './realm-ai-war-planning';
import { realmConstructionQuote } from './realm-construction';
import {
  canAffordCityProject, cityDevelopment, cityFieldCapacity, cityFoodUpkeep, cityIrrigationCondition,
  cityPortCapacity, cityProjectQuote, cityProvision, developmentIncome, provinceStock,
} from './realm-development';
import type { CityProjectRequest } from './realm-development';
import { atWar, distance, planRealmMarch, province, realmArmyInContact, realmFaction } from './realm-land';
import { realmCityKind, realmRecruitOptions } from './realm-model';
import type { RealmAction, RealmArmy, RealmCity, RealmState, RealmUnit } from './realm-model';
import { realmTrainingQuote, realmUnitTraining } from './realm-training';
import { realmFleetCargo, realmFleetTransportCapacity } from './realm-transport';

export function relieveDeficit(state: RealmState): RealmAction {
  const faction = realmFaction(state, state.turn)!;
  const ledger = faction.ledger!;
  const groups = state.armies.filter((army) => army.faction === state.turn);
  const expenses = [
    ...groups.flatMap((group) => group.units.map((unit) => ({
      id: unit.id, fleet: null, cost: realmRecruitOptions[unit.kind].upkeep,
      preserve: fightingUnit(unit) && group.units.filter(fightingUnit).length <= 1,
    }))),
    ...state.fleets.filter((fleet) => fleet.faction === state.turn).flatMap((fleet) => fleet.ships.map((ship) => ({
      id: ship.id, fleet, cost: NAVAL_SHIPS[ship.kind].upkeep, preserve: false,
    }))),
  ].sort((a, b) => Number(a.preserve) - Number(b.preserve) || b.cost - a.cost || a.id.localeCompare(b.id));
  let unpaid = ledger.landUpkeep + ledger.fleetUpkeep - faction.gold;
  const unitIds = new Set<string>();
  for (let pass = 0; pass < 2 && unpaid > 0; pass++) {
    for (const expense of expenses) {
      if (unpaid <= 0) break;
      if (unitIds.has(expense.id)) continue;
      if (expense.fleet) {
        const ships = expense.fleet.ships.filter(({ id }) => id !== expense.id && !unitIds.has(id));
        const stillLoaded = realmFleetCargo(state, expense.fleet.id).reduce((total, { units }) =>
          total + units.filter(({ id }) => !unitIds.has(id)).length, 0);
        if (stillLoaded > realmFleetTransportCapacity({ ships })) continue;
      }
      unpaid -= expense.cost;
      unitIds.add(expense.id);
    }
  }
  return { type: 'disband', unitIds: [...unitIds] };
}

function observedLandThreats(state: RealmState) {
  return (state.seen[state.turn] ?? []).filter(({ kind, visible, owner }) => kind === 'army' && visible && atWar(state, state.turn, owner));
}

function recruitFrontier(state: RealmState, armies: RealmArmy[], city: RealmCity, threats: ReturnType<typeof observedLandThreats>, intel: CityIntel): boolean {
  const active = armies.filter(({ held }) => !held);
  if (active.length < 2) return true;
  const gate = province(city.id).gate;
  if (threats.some(({ position }) => distance(position, gate) <= 48)) return true;
  if (active.some(({ position }) => distance(position, gate) < 70)) return false;
  return Object.entries(intel).some(([id, { owner }]) => owner !== undefined && owner !== state.turn && atWar(state, state.turn, owner)
    && distance(province(id).gate, gate) <= 100);
}

function recruitPreferences(units: readonly RealmUnit[], tutorial: boolean, siegePriorities: readonly LandUnitKind[]): readonly LandUnitKind[] {
  const kinds = new Set(units.map(({ kind }) => kind));
  if (!kinds.has('P') && !kinds.has('RS')) return ['RS', 'P', 'L'];
  if (!kinds.has('B') && !kinds.has('RB')) return ['RB', 'B', 'L', 'P'];
  if (units.length < 3) return ['L', 'P'];
  const prefersSiege = units.length >= 4 && !units.some(({ kind, strength }) => strength > 0 && landUnitIsHeavyEngine(kind));
  if (tutorial) return [prefersSiege ? 'S' : 'H', 'L', 'P'];
  const siege = prefersSiege ? siegePriorities : [];
  const cavalry: LandUnitKind[] = units.some(({ kind }) => landUnitIsCavalry(kind)) ? [] : ['RB', 'RW', 'RS'];
  const specialists: LandUnitKind[] = kinds.has('ENG') ? [] : ['ENG'];
  return [...siege, ...cavalry, ...specialists, 'H', 'L', 'P'];
}

export function provisions(state: RealmState, armies: RealmArmy[], cities: RealmCity[], intel: CityIntel): RealmAction | undefined {
  const faction = realmFaction(state, state.turn)!;
  const nextUpkeep = armies.flatMap(({ units }) => units).reduce((sum, { kind }) => sum + realmRecruitOptions[kind].upkeep, 0)
    + state.fleets.filter(({ faction }) => faction === state.turn).flatMap(({ ships }) => ships)
      .reduce((sum, { kind }) => sum + NAVAL_SHIPS[kind].upkeep, 0);
  const reserve = Math.max(nextUpkeep, (faction.ledger?.landUpkeep ?? 0) + (faction.ledger?.fleetUpkeep ?? 0));
  const atConflict = state.factions.some(({ id, eliminated }) => !eliminated && atWar(state, state.turn, id));
  if (faction.gold < reserve + 5 || faction.reserves < 2) return;
  const threats = observedLandThreats(state);
  const available = cities.filter((city) => !city.servicesBlocked && !city.siegeArmyId && city.servicesTurn === state.turnSerial);
  const closestThreat = (city: RealmCity) => Math.min(49, ...threats.map(({ position }) => distance(position, province(city.id).gate)));
  available.sort((a, b) => closestThreat(a) - closestThreat(b));
  for (const city of available) {
    const occupying = armies.find(({ id }) => id === city.armyId);
    const damaged = occupying?.units.filter(({ strength }) => strength < 80).sort((a, b) => a.strength - b.strength)[0];
    if (damaged && !city.refillUsed) return { type: 'refill', cityId: city.id, unitId: damaged.id };
  }
  for (const city of available) {
    const occupying = armies.find(({ id }) => id === city.armyId);
    const orders = (city.training ?? []).flatMap(({ id, request }) => request.type === 'recruit' ? [{ id, kind: request.kind, strength: 100 }] : []);
    const afford = (kind: LandUnitKind) => {
      const quote = realmTrainingQuote(state, city.id, { type: 'recruit', kind });
      return quote.status === 'start' && faction.gold >= reserve + quote.gold;
    };
    if (!occupying && recruitFrontier(state, armies, city, threats, intel)) {
      if (orders.length) continue;
      const kind = (['L', 'M'] as const).find(afford);
      if (kind) return { type: 'recruit', cityId: city.id, kind };
      continue;
    }
    if (!occupying) continue;
    const militia = occupying.units.find(({ id, kind }) => kind === 'M' && !realmUnitTraining(state, id));
    if (!state.tutorial && militia && (occupying.movement < 10 || closestThreat(city) < 38)) {
      const kind = (['L', 'P', 'B'] as const).find((kind) => {
        const quote = realmTrainingQuote(state, city.id, { type: 'retrain', kind, unitId: militia.id });
        return quote.status === 'start' && faction.gold >= reserve + quote.gold;
      });
      if (kind) return { type: 'retrain', cityId: city.id, kind, unitId: militia.id };
    }
    const planned = [...occupying.units, ...orders];
    if (planned.length >= Math.min(cityFieldCapacity(city), atConflict ? 5 : 3)) continue;
    // Keep an inexpensive direct-fire option near the front. A protected city can invest in heavier siege support later.
    const siegePriorities: readonly LandUnitKind[] = state.round >= 10 && closestThreat(city) >= 38
      ? ['TREB', 'CAT', 'BAL', 'RAM'] : ['BAL', 'CAT', 'RAM'];
    const kind = [...recruitPreferences(planned, state.tutorial, siegePriorities), ...(state.tutorial ? [] : ['M'] as const)].find(afford);
    if (kind) return { type: 'recruit', cityId: city.id, kind };
  }
}

export function sendGarrisonSupport(state: RealmState, armies: RealmArmy[], cities: RealmCity[]): RealmAction | undefined {
  const threats = observedLandThreats(state);
  if (!threats.length) return;
  const eligible = armies.filter((army) => !army.held && army.units.filter(fightingUnit).length >= 3 && army.movement >= 10
    && !army.siegeCityId && (state.botGroups[army.id] ?? 0) < 3 && !realmArmyInContact(state, army, true));
  for (const city of cities.filter(({ armyId, siegeArmyId }) => !armyId && !siegeArmyId)) {
    const target = province(city.id).gate;
    const threat = threats.filter(({ position }) => distance(position, target) < 55)
      .sort((a, b) => distance(a.position, target) - distance(b.position, target))[0];
    if (!threat) continue;
    const guards = city.garrison.reduce((total, { strength }) => total + strength, 0);
    const candidates = eligible.filter((army) => distance(army.position, target) <= army.movement / 0.7)
      .sort((a, b) => distance(a.position, target) - distance(b.position, target));
    for (const army of candidates.slice(0, 2)) {
      const squad = army.units.filter(fightingUnit)
        .sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id))[0];
      if (guards + squad.strength < threat.strength * 0.8) continue;
      const route = planRealmMarch(state, army.id, target);
      if (!route || route.contact || distance(route.stop, target) > 0.0001 || knownArmyAt(state, army, route.stop)) continue;
      return { type: 'march-unit', armyId: army.id, unitId: squad.id, target };
    }
  }
}

const militaryMilestones = [
  { round: 4, cityLevel: 4, district: 'stables', rank: 1 },
  { round: 6, cityLevel: 5, district: 'workshop', rank: 1 },
  { round: 8, cityLevel: 5, district: 'stables', rank: 2 },
  { round: 10, cityLevel: 6, district: 'workshop', rank: 2 },
] as const;

function militaryDistrictProject(state: RealmState, city: RealmCity): CityProjectRequest | undefined {
  const { level, districts } = cityDevelopment(city);
  const milestone = militaryMilestones.find(({ round, district, rank }) => state.round >= round && (districts[district] ?? 0) < rank);
  if (!milestone) return undefined;
  return level < milestone.cityLevel ? { kind: 'level' } : { kind: 'district', district: milestone.district };
}

export function constructionOrder(state: RealmState, cities: RealmCity[]): RealmAction | undefined {
  if (state.tutorial || state.firstOrder || state.botActions > 0) return;
  const faction = realmFaction(state, state.turn)!;
  const reserve = Math.max(140, (faction.ledger?.landUpkeep ?? 0) + (faction.ledger?.fleetUpkeep ?? 0) + 90);
  const threats = observedLandThreats(state);
  const { production, foodUse } = developmentIncome(state, faction.id);
  const needsFood = production.food < foodUse && provinceStock(faction).food < foodUse * 2;
  const projects = cities.flatMap((city) => {
    if (city.servicesBlocked || city.siegeArmyId || city.servicesTurn !== state.turnSerial) return [];
    const developments = cityDevelopment(city);
    if (developments.projectQueue?.length) return [];
    const place = province(city.id);
    const capital = realmCityKind(city, place.type) === 'capital';
    const threatened = threats.some(({ position }) => distance(position, place.gate) <= 52);
    const { level, districts } = developments;
    const repair = Boolean(place.dock) && cityPortCapacity(city) < 1 && !state.blockades.some(({ portId }) => portId === city.id);
    const irrigationRepair = cityProvision(city).irrigation > 0 && cityIrrigationCondition(city) < 100;
    const irrigation = needsFood && cityProvision(city).irrigation < 2;
    const reduction = needsFood && cityProvision(city).hunger >= 2 && !capital && !threatened && !city.training?.length
      ? (['workshop', 'forge', 'stables'] as const).find((district) => {
        if (!districts[district]) return false;
        const cheaper = { ...city, development: { ...developments, districts: { ...districts, [district]: 0 } } };
        return cityFoodUpkeep(cheaper) < cityFoodUpkeep(city) && !cityProjectQuote(city, { kind: 'demolish', district })?.reason;
      }) : undefined;
    const canInvest = (proposal: CityProjectRequest) => {
      const quote = realmConstructionQuote(state, city.id, proposal);
      return quote.status !== 'unavailable' && faction.gold - quote.gold >= reserve && canAffordCityProject(faction, quote);
    };
    // Keep war preparations and famine relief ahead of long-term investments.
    const canDevelop = !threatened && !needsFood;
    const civic = canDevelop && state.round >= 5
      ? (['port', 'unique', 'market'] as const).map((kind) => ({ kind })).find(canInvest) : undefined;
    const upgradeWorkshop = { kind: 'district', district: 'workshop' } as const;
    const lateWorkshop = capital && canDevelop && state.round >= 14 && districts.workshop === 2 && canInvest(upgradeWorkshop)
      ? upgradeWorkshop : undefined;
    const request: CityProjectRequest | undefined = repair ? { kind: 'repair-port' }
      : irrigationRepair ? { kind: 'repair-irrigation' }
      : reduction ? { kind: 'demolish', district: reduction }
      : irrigation ? { kind: 'irrigation' }
      : threatened && (districts.walls ?? 0) < 2
      ? { kind: 'district', district: 'walls' }
      : (capital || threatened) && (districts['sword-school'] ?? 0) === 0 ? { kind: 'district', district: 'sword-school' }
      : capital && (districts['spear-school'] ?? 0) === 0 ? { kind: 'district', district: 'spear-school' }
      : capital && (districts.barracks ?? 0) < 2 ? { kind: 'district', district: 'barracks' }
      : capital && (districts.forge ?? 0) === 0 ? { kind: 'district', district: 'forge' }
        : (capital ? militaryDistrictProject(state, city) : undefined) ?? lateWorkshop ?? civic;
    if (!request) return [];
    const preferred = realmConstructionQuote(state, city.id, request);
    const project: CityProjectRequest = preferred.status === 'unavailable' && preferred.target !== undefined && level < 3 ? { kind: 'level' } : request;
    const quote = project === request ? preferred : realmConstructionQuote(state, city.id, project);
    const waiting = quote.status === 'waiting' && !!developments.project;
    if (quote.status === 'unavailable' || (quote.status === 'waiting' && !waiting) || (project.kind !== 'demolish' && faction.gold - quote.gold < reserve)
      || !canAffordCityProject(faction, quote)) return [];
    return [{ cityId: city.id, project, waiting, priority: repair || irrigationRepair ? 4 : irrigation || reduction ? 3 : threatened ? 2 : project === civic ? 0 : 1 }];
  }).sort((a, b) => b.priority - a.priority || a.cityId.localeCompare(b.cityId));
  const first = projects[0];
  return first ? { type: 'build-city', cityId: first.cityId, project: first.project, ...(first.waiting ? { queue: true } : {}) } : undefined;
}
