import { realmUprisingOrder } from './realm-rebellion';
import { realmPassageLocked } from './realm-passage';
import { atlas, imperialCapitalId, landCost, limitRoute, minLandCost, provinceAt, worldContinentAt } from './atlas';
import type { LandRoute, Point } from './atlas';
import { landUnitCanFight, landUnitIsCavalry } from './battle';
import type { LandUnitKind } from './battle';
import { landUnitIsHeavyEngine } from './battle-siege-weapons';
import { AGREEMENTS, agreementAvailability, canEnterLand, evaluateAgreement, getDiplomaticPair, warAvailability } from './diplomacy';
import { availableSkills, nextBotSkillBranch } from './heroes';
import { chooseRealmAgentOrder } from './realm-agents';
import { canBlockade, findWaterRoute, fleetDockedAt, NAVAL_SHIPS, navalContact, planFleetApproach } from './naval';
import type { Fleet, NavalPort } from './naval';
import { atWar, cityCount, clipRealmLandMarch, CONTACT_RANGE, directLegal, distance, planRealmMarch, planRealmMarchJourney,
  province, realmArmyInContact, realmFaction, realmTerrainRoute } from './realm-land';
import { canAffordCityProject, cityDevelopment, cityFieldCapacity, cityFoodUpkeep, cityIrrigationCondition, cityPortCapacity, cityProjectQuote, cityProvision,
  developmentIncome, provinceStock } from './realm-development';
import type { CityProjectRequest } from './realm-development';
import { allowsRealmDock, realmArmyOnLand, realmCityKind, realmRecruitOptions } from './realm-model';
import { HOSTILE_LANDING_COST, planRealmDisembark, planRealmSeaPassage, realmEmbarkProblem, realmFleetCargo, realmFleetTransportCapacity, realmFleetTransportLoad } from './realm-transport';
import type { RealmAction, RealmArmy, RealmCity, RealmState, RealmUnit } from './realm-model';
import { fleetAtPort, realmAgreementForecast, realmPorts } from './realm-turn';
import { realmCitiesIntel, realmCityIntel } from './realm-intel';
import { realmIrrigationRaidProblem, realmLandPortBlockadeAvailability, realmPortReliefProblem } from './realm-port-actions';
import { realmPortBlockaders } from './realm-port-blockades';
import type { PortBlockadePolicy } from './realm-port-blockades';
import type { RealmCityIntel } from './realm-intel';
import { chooseRealmBotCouncil, evaluateRealmWarCost } from './realm-ai-council';
import { armyCombatStrength, assessRealmFronts } from './realm-ai-fronts';
import { planRealmDefence } from './realm-ai-defence';
import { planRealmLandOperation, type RealmLandOperation } from './realm-ai-operations';
import { avoidRepeatedNavalTimeout, navalStrength, planRealmFleetDefence } from './realm-ai-fleet';
import { realmSortieProblem } from './realm-combat';
import { realmTrainingQuote, realmUnitTraining } from './realm-training';
import { realmConstructionQuote } from './realm-construction';
import { realmArmyMarchBudget, realmFleetMarchBudget } from './realm-movement';

const END: RealmAction = { type: 'end-turn' };
type Fronts = ReturnType<typeof assessRealmFronts>;
interface WarBid { score: number; target: number; breach: boolean }

type CityIntel = Record<string, RealmCityIntel>;

const knownHoldings = (intel: CityIntel, faction: number) => Object.values(intel).filter(({ owner }) => owner === faction).length;

function fightingUnit({ kind, strength }: RealmUnit): boolean {
  return strength > 0 && landUnitCanFight(kind);
}

function relieveDeficit(state: RealmState): RealmAction {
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

function councilOrder(state: RealmState, intel: CityIntel): RealmAction | undefined {
  if (state.firstOrder || state.botActions > 0) return;
  const own = state.cities.filter(({ owner }) => owner === state.turn);
  const negotiation = state.tutorial ? undefined : chooseRealmBotCouncil(state, intel);
  if (negotiation?.urgent) return negotiation.action;
  if (own.length > 1 || own.length === 1 && !own[0].siegeArmyId) {
    const fronts = assessRealmFronts(state, intel);
    const land = projectedWar(state, intel, fronts);
    const sea = projectedSeaWar(state, own.length, fronts);
    const bid = land && land.score >= (sea?.score ?? 0) ? land : sea;
    if (bid && (!negotiation || bid.score > negotiation.value)) {
      return { type: 'war', target: bid.target, confirmBreach: bid.breach };
    }
  }
  if (negotiation) return negotiation.action;
  if (!state.tutorial || (state.round + state.turn) % 3 !== 0) return;
  const neighbors = state.factions.filter(({ id, eliminated }) => id !== state.turn && !eliminated)
    .sort((a, b) => knownHoldings(intel, b.id) - knownHoldings(intel, a.id) || a.id - b.id);
  let best: { score: number; action: RealmAction } | undefined;
  for (const treaty of AGREEMENTS) for (const neighbor of neighbors) {
    if (!agreementAvailability(state.diplomacy, state.turn, neighbor.id, treaty).ok) continue;
    const forecast = realmAgreementForecast(state, state.turn, neighbor.id, treaty);
    const decision = evaluateAgreement(state.diplomacy, state.turn, neighbor.id, treaty, forecast);
    if (decision.accepted && (!best || decision.score > best.score)) best = { score: decision.score, action: { type: 'offer', target: neighbor.id, treaty } };
  }
  return best?.action;
}

function projectedWar(state: RealmState, intel: CityIntel, fronts: Fronts): WarBid | undefined {
  const cities = Object.entries(intel).flatMap(([id, report]) => report.status !== 'unknown' && report.owner !== state.turn
    ? [{ id, owner: report.owner, ...fronts.objective(id) }] : []);
  const projectedStates = new Map<number, RealmState>();
  const consequences = new Map<number, ReturnType<typeof evaluateRealmWarCost>>();
  for (const opponent of state.factions) {
    if (opponent.eliminated || !warAvailability(state.diplomacy, state.turn, opponent.id, true).ok) continue;
    const pair = getDiplomaticPair(state.diplomacy, state.turn, opponent.id)!;
    const key = Object.keys(state.diplomacy.pairs).find((id) => state.diplomacy.pairs[id] === pair)!;
    const pairs = { ...state.diplomacy.pairs, [key]: { ...pair, status: 'war' as const, treaties: [] } };
    projectedStates.set(opponent.id, { ...state, diplomacy: { ...state.diplomacy, pairs } });
    consequences.set(opponent.id, evaluateRealmWarCost(state, state.turn, opponent.id));
  }
  let best: WarBid | undefined;
  for (const army of fronts.mobile) {
    const horizon = realmArmyMarchBudget(army.faction) + army.movement;
    const landmass = worldContinentAt(army.position)?.id;
    let bestFree = 0;
    const choices: WarBid[] = [];
    const consideredByOwner = new Map<number | null, number>();
    const nearby = [...cities].sort((a, b) => distance(army.position, province(a.id).gate) - distance(army.position, province(b.id).gate) || a.id.localeCompare(b.id));
    for (const city of nearby) {
      const location = province(city.id);
      const lowerBound = Math.max(0, distance(army.position, location.gate) - CONTACT_RANGE) * 0.7 + 10;
      if (lowerBound > horizon) break;
      if (city.details?.sieged || location.landmassId !== landmass) continue;
      const opponent = realmFaction(state, city.owner);
      const notAtWar = city.owner !== null && !atWar(state, state.turn, city.owner);
      const projected = notAtWar ? projectedStates.get(city.owner!) : state;
      if (!projected) continue;
      const objective = city.assault(army);
      if (objective.outmatched) continue;
      const consequencesForTarget = notAtWar && opponent ? consequences.get(opponent.id) : undefined;
      const conflictCost = consequencesForTarget && opponent ? consequencesForTarget.cost + fronts.openingCost(opponent.id, army) : 0;
      const base = objective.score - conflictCost;
      const upperBound = base - Math.ceil(lowerBound / 25) * 5;
      if (upperBound <= bestFree || (notAtWar && best && upperBound <= best.score)) continue;
      const examined = consideredByOwner.get(city.owner) ?? 0;
      if (examined >= 2) continue;
      consideredByOwner.set(city.owner, examined + 1);
      const inContact = !army.cityId && distance(army.position, location.gate) <= CONTACT_RANGE + 0.00001
        && directLegal(army.position, location.gate, (point) => Number.isFinite(landCost(point)));
      const plan = inContact ? null : planRealmMarch({
        ...projected, armies: projected.armies.map((candidate) => candidate.id === army.id ? { ...army, movement: horizon } : candidate),
      }, army.id, location.gate);
      if (!inContact && (!plan || plan.contact?.kind !== 'city' || plan.contact.id !== city.id || plan.movement + 0.00001 < 10)) continue;
      const path = (plan?.route.cost ?? 0) + 10;
      const score = base - Math.ceil(path / 25) * 5;
      if (!notAtWar) bestFree = Math.max(bestFree, score);
      else if (opponent) {
        choices.push({ target: opponent.id, score, breach: consequencesForTarget?.breach ?? false });
      }
    }
    for (const candidate of choices) {
      if (candidate.score <= bestFree || (best && candidate.score <= best.score)) continue;
      best = candidate;
    }
  }
  return best;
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

function provisions(state: RealmState, armies: RealmArmy[], cities: RealmCity[], intel: CityIntel): RealmAction | undefined {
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

function sendGarrisonSupport(state: RealmState, armies: RealmArmy[], cities: RealmCity[]): RealmAction | undefined {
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

function knownArmyAt(state: RealmState, army: RealmArmy, point: Point): boolean {
  return state.armies.some((other) => realmArmyOnLand(other) && other.id !== army.id && distance(other.position, point) < 0.1
    && (other.faction === army.faction || state.seen[state.turn]?.some(({ id, visible }) => id === other.id && visible)));
}

function landTravelPenalty(cost: number, army: RealmArmy): number {
  const laterTurns = Math.ceil(Math.max(0, cost - army.movement) / realmArmyMarchBudget(army.faction));
  return Math.ceil(cost / 45) * 2 + laterTurns * 3;
}

function landOrder(state: RealmState, armies: RealmArmy[], intel: CityIntel, assignedCity?: string): RealmAction | undefined {
  const available = armies.filter((army) => !army.held && army.movement > 0.01 && (state.botGroups[army.id] ?? 0) < 3 && army.units.some(fightingUnit));
  if (!available.length) return;
  const visible = (state.seen[state.turn] ?? []).filter(({ visible }) => visible);
  const garrisonArmyIds = new Set(state.cities.map(({ armyId }) => armyId));
  const contacts = visible.filter(({ kind, owner, id }) => kind === 'army' && atWar(state, state.turn, owner) && !garrisonArmyIds.has(id));
  const slots = state.difficulty === 'calm' ? 2 : state.difficulty === 'flood' ? 6 : 4;
  const ownCount = cityCount(state, state.turn);
  const occupied = new Set(armies.filter(({ siegeCityId }) => siegeCityId).map(({ siegeCityId }) => siegeCityId));
  const fronts = assessRealmFronts(state, intel);
  const targets = Object.entries(intel).flatMap(([id, report]) => {
    if (id === assignedCity || report.status === 'unknown' || !atWar(state, state.turn, report.owner)) return [];
    const target = province(id);
    return [{ target, ...fronts.objective(id) }];
  });
  let best: { score: number; cost: number; key: string; action: RealmAction } | undefined;
  const consider = (score: number, cost: number, key: string, action: RealmAction) => {
    if (!best || score > best.score || (score === best.score && (cost < best.cost || (cost === best.cost && key < best.key)))) best = { score, cost, key, action };
  };
  for (const army of available) {
    const strength = armyCombatStrength(army);
    const ownCity = state.cities.find(({ id }) => id === army.cityId);
    if (ownCity?.siegeArmyId && !realmSortieProblem(state, ownCity.id)) {
      consider(ownCount === 1 ? 200 : 65, 10, army.id, { type: 'sortie', cityId: ownCity.id });
    }
    for (const contact of contacts) {
      const range = distance(army.position, contact.position);
      if (range <= CONTACT_RANGE + 0.00001 && army.movement >= 10 && !army.cityId
        && directLegal(army.position, contact.position, (point) => Number.isFinite(landCost(point)))) {
        consider(42 - (contact.strength > strength ? 25 : 0), 10, `${contact.id}/${army.id}`, { type: 'engage', armyId: army.id, targetId: contact.id });
      }
    }
    const landmass = worldContinentAt(army.position)?.id;
    const marches: { id: string; gate: Point; score: number; upperBound: number }[] = [];
    for (const { target, details, assault } of targets) {
      const { id, gate: position } = target;
      if ((details?.sieged || occupied.has(id)) && army.siegeCityId !== id) continue;
      if (landmass !== target.landmassId) continue;
      const range = distance(army.position, position);
      const inReach = range <= CONTACT_RANGE + 0.00001 && army.movement + 0.00001 >= 10 && !army.cityId;
      if (!inReach && (army.siegeCityId || army.marchOrder)) continue;
      const { score, outmatched, ready } = assault(army);
      if (outmatched && army.siegeCityId !== id) continue;
      if (inReach && directLegal(army.position, position, (point) => Number.isFinite(landCost(point)))) {
        if (ready) {
          consider(score + 14, 10, `${id}/${army.id}`, { type: 'assault', armyId: army.id, cityId: id });
        } else if (!details?.sieged) {
          consider(score + 10, 10, `${id}/${army.id}`, { type: 'siege', armyId: army.id, cityId: id });
        }
      } else if (!army.siegeCityId && !army.marchOrder) {
        marches.push({ id, gate: position, score, upperBound: score - landTravelPenalty(range * minLandCost, army) });
      }
    }
    marches.sort((a, b) => b.upperBound - a.upperBound || a.id.localeCompare(b.id));
    for (const city of marches.slice(0, slots)) {
      if (city.upperBound <= 0 || city.upperBound < (best?.score ?? 0)) break;
      const journey = planRealmMarchJourney(state, army, city.gate, true);
      if (!journey || journey.reason || journey.route.cost <= 0.01) continue;
      // A previous order can have stopped exactly on an uncharted border.
      // Do not keep crossing it blindly before scouts reveal the owner.
      const firstStep = limitRoute(journey.route, 0.4 * minLandCost).points.at(-1)!;
      const next = provinceAt(firstStep)?.id;
      if (next && next !== provinceAt(army.position)?.id && intel[next]?.status !== 'live') continue;
      const score = city.score - landTravelPenalty(journey.route.cost, army);
      if (score <= 0 || score < (best?.score ?? 0)) continue;
      const plan = clipRealmLandMarch(state, army, journey, true);
      if (plan.route.cost <= 0.01 || knownArmyAt(state, army, plan.stop)) continue;
      // A distant detour around a closed frontier can end at another
      // uncharted border. Secure its known first leg before committing to it.
      let target = city.gate;
      const direct = realmTerrainRoute(army.position, target);
      if (direct && direct.cost < journey.route.cost - 0.01 && journey.route.cost > army.movement) {
        const waypoint = stagingPoint(state, army, journey.route, intel);
        if (!waypoint) continue;
        const leg = planRealmMarch(state, army.id, waypoint);
        if (!leg || distance(leg.stop, waypoint) > 0.01 || knownArmyAt(state, army, leg.stop)) continue;
        target = waypoint;
      }
      consider(score, journey.route.cost, `${city.id}/${army.id}`, { type: 'march', armyId: army.id, target });
    }
  }
  if (best && best.score > 0) return best.action;
  if (ownCount <= 1) return;
  return frontierOrder(state, available, intel);
}

// A scout only needs sight of the approaches. A trade report says nothing
// about a garrison at the gate, and an unobserved border may be closed.
// Leave room for other scouts approaching the same line from the far bank.
function stagingPoint(state: RealmState, army: RealmArmy, route: LandRoute, intel: CityIntel, gate?: Point): Point | undefined {
  const start = provinceAt(army.position)?.id;
  let spent = 0;
  for (let i = 0; i < route.segmentCosts.length; i++) {
    const a = route.points[i], b = route.points[i + 1];
    const steps = Math.ceil(distance(a, b) / 0.4);
    for (let j = 1; j <= steps; j++) {
      const t = j / steps;
      const point: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const cost = spent + route.segmentCosts[i] * t;
      const region = provinceAt(point)?.id;
      const blocked = region && region !== start && (intel[region]?.status !== 'live'
        || !canEnterLand(state.diplomacy, state.turn, intel[region].owner));
      if (blocked || cost >= army.movement || (gate && distance(point, gate) < CONTACT_RANGE * 2)) {
        return cost > 14 ? limitRoute(route, cost - 2).points.at(-1) : undefined;
      }
    }
    spent += route.segmentCosts[i];
  }
}

function frontierOrder(state: RealmState, armies: RealmArmy[], intel: CityIntel): RealmAction | undefined {
  const foreign = Object.entries(intel).flatMap(([id, { owner }]) => owner === undefined || (owner !== null && owner !== state.turn
    && (atWar(state, state.turn, owner) || warAvailability(state.diplomacy, state.turn, owner, true).ok)) ? [{ id }] : []);
  let best: { score: number; cost: number; key: string; action: RealmAction } | undefined;
  for (const army of armies) {
    if (army.siegeCityId || army.marchOrder || army.movement < 20 || army.units.reduce((total, { strength }) => total + strength, 0) < 170) continue;
    for (const city of [...foreign].sort((a, b) => distance(army.position, province(a.id).gate) - distance(army.position, province(b.id).gate)).slice(0, 3)) {
      const gate = province(city.id).gate;
      const proximity = distance(army.position, gate);
      if (proximity > 170) continue;
      const road = realmTerrainRoute(army.position, gate);
      const target = road && stagingPoint(state, army, road, intel, gate);
      if (!target || proximity - distance(target, gate) < 18) continue;
      const plan = planRealmMarch(state, army.id, target);
      if (!plan || plan.contact || plan.route.cost < 12 || distance(plan.stop, target) > 0.01) continue;
      if (knownArmyAt(state, army, plan.stop)) continue;
      const score = 12 - Math.ceil(plan.route.cost / 25) * 2;
      const key = `${city.id}/${army.id}`;
      if (!best || score > best.score || (score === best.score && (plan.route.cost < best.cost || (plan.route.cost === best.cost && key < best.key)))) {
        best = { score, cost: plan.route.cost, key, action: { type: 'march', armyId: army.id, target } };
      }
    }
  }
  return best?.action;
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

function constructionOrder(state: RealmState, cities: RealmCity[]): RealmAction | undefined {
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

function harborContinent(port: NavalPort) {
  return worldContinentAt(province(port.id).gate)?.id;
}

function opponentFleetVisible(state: RealmState, fleet: Fleet, port: NavalPort, prospectiveEnemy?: number): Fleet | undefined {
  const seen = new Set((state.seen[fleet.faction] ?? []).filter(({ visible }) => visible).map(({ id }) => id));
  return state.fleets.find((other) => !other.held && seen.has(other.id) && (other.faction === prospectiveEnemy || atWar(state, fleet.faction, other.faction))
    && distance(port.dock, other.position) <= 8 && other.ships.some(({ condition }) => condition > 0));
}

function projectedSeaWar(state: RealmState, holdings: number, fronts: Fronts): WarBid | undefined {
  if (state.botActions > 0 || state.round < 4 || holdings < 3) return;
  const ports = realmPorts(state, state.turn, true);
  let best: WarBid | undefined;
  for (const origin of ports.filter(({ owner }) => owner === state.turn)) {
    const fleet = fleetAtPort(state, origin.id, state.turn);
    const army = fronts.mobile.find(group => group.cityId === origin.id && armyCombatStrength(group) >= 250);
    if (!fleet || !army || fleet.marchOrder || realmPassageLocked(state, fleet.id) || realmFleetTransportLoad(state, fleet.id)
      || realmEmbarkProblem(state, army.id, fleet.id, origin.id)) continue;
    const horizon = fleet.movement + realmFleetMarchBudget(fleet.faction);
    for (const destination of ports) {
      const target = destination.owner;
      if (target === null || target === state.turn || harborContinent(origin) === harborContinent(destination)
        || !warAvailability(state.diplomacy, state.turn, target, true).ok) continue;
      const lower = distance(origin.dock, destination.dock) + HOSTILE_LANDING_COST - 8;
      if (lower > horizon) continue;
      const { breach, cost } = evaluateRealmWarCost(state, state.turn, target);
      const city = fronts.objective(destination.id);
      const landing = city.assault(army);
      if (city.details?.sieged || landing.outmatched) continue;
      const base = landing.score + (holdings >= 8 ? 20 : 10) - cost - fronts.openingCost(target, army);
      const defender = opponentFleetVisible(state, fleet, destination, target);
      if (defender && navalStrength(defender) * 1.15 >= navalStrength(fleet)) continue;
      const risk = defender ? Math.ceil(8 * navalStrength(defender) / navalStrength(fleet)) : 0;
      if (base - risk - Math.ceil(lower / 25) * 5 <= (best?.score ?? 0)) continue;
      const voyage = findWaterRoute(origin.dock, destination.dock);
      if (!voyage || voyage.cost + HOSTILE_LANDING_COST - 8 > horizon) continue;
      const score = base - risk - Math.ceil((voyage.cost + HOSTILE_LANDING_COST - 8) / 25) * 5;
      if (score > (best?.score ?? 0)) best = { score, target, breach };
    }
  }
  return best;
}

function ferryDestination(state: RealmState, fleet: Fleet, origin: NavalPort, ports: NavalPort[]): NavalPort | undefined {
  const home = harborContinent(origin);
  const overseas = ports.filter((port) => port.id !== origin.id && harborContinent(port) !== home);
  const opponents = overseas.filter(({ owner }) => atWar(state, fleet.faction, owner));
  const palace = realmCityIntel(state, fleet.faction, imperialCapitalId);
  const palaceContinent = (palace.owner === undefined || atWar(state, fleet.faction, palace.owner))
    ? worldContinentAt(province(imperialCapitalId).gate)?.id : undefined;
  if (!opponents.length && (!palaceContinent || palaceContinent === home)) return undefined;
  const accessible = overseas.filter((port) => {
    if (allowsRealmDock(state, fleet.faction, port.owner)) return palaceContinent === harborContinent(port)
      || opponents.some((enemy) => harborContinent(enemy) === harborContinent(port));
    if (!atWar(state, fleet.faction, port.owner)) return false;
    const defender = opponentFleetVisible(state, fleet, port);
    return !defender || (!avoidRepeatedNavalTimeout(state, fleet, defender) && navalStrength(fleet) > navalStrength(defender) * 1.15);
  });
  return accessible.sort((a, b) => {
    const ferryWeight = (port: NavalPort) => distance(origin.dock, port.dock) - (allowsRealmDock(state, fleet.faction, port.owner) ? 45 : 0);
    return ferryWeight(a) - ferryWeight(b) || a.id.localeCompare(b.id);
  })[0];
}

function transportOrder(state: RealmState, armies: RealmArmy[], ports: NavalPort[], defence: ReturnType<typeof planRealmFleetDefence>): RealmAction | undefined {
  const fleets = state.fleets.filter(({ faction, held, id }) => !held && faction === state.turn
    && !defence.committed.has(id) && !realmPassageLocked(state, id) && (state.botGroups[id] ?? 0) < 3);
  for (const fleet of fleets) {
    const cargo = realmFleetCargo(state, fleet.id);
    if (!cargo.length) continue;
    const destinations = ports.filter(({ owner }) => allowsRealmDock(state, fleet.faction, owner) || atWar(state, fleet.faction, owner))
      .sort((a, b) => Number(b.id === fleet.transportPortId) - Number(a.id === fleet.transportPortId)
        || distance(fleet.position, a.dock) - distance(fleet.position, b.dock));
    const army = cargo.find(({ id }) => (state.botGroups[id] ?? 0) < 3);
    if (!army) continue;
    for (const port of destinations.slice(0, 3)) {
      if (planRealmDisembark(state, army.id, fleet.id, port.id)) return { type: 'disembark', armyId: army.id, fleetId: fleet.id, portId: port.id };
      if (fleet.movement <= 0) break;
      const defender = opponentFleetVisible(state, fleet, port);
      if (defender && (avoidRepeatedNavalTimeout(state, fleet, defender) || navalStrength(fleet) <= navalStrength(defender) * 1.15)) continue;
      if (defender && fleet.movement >= 10 && navalContact(fleet, defender, (a, b) => atWar(state, a, b))) {
        return { type: 'engage-fleet', fleetId: fleet.id, targetId: defender.id };
      }
      if (!allowsRealmDock(state, fleet.faction, port.owner) && distance(fleet.position, port.dock) <= 8.00001 && fleet.movement < HOSTILE_LANDING_COST) break;
      const plan = planRealmSeaPassage(state, fleet, port.dock);
      if (plan && plan.route.cost > 0.01 && !defence.enemies.some(enemy =>
        distance(plan.stop, enemy.position) < 30 && navalStrength(fleet) < navalStrength(enemy) * 1.25)) {
        return { type: 'fleet-march', fleetId: fleet.id, target: port.dock };
      }
    }
  }
  if (cityCount(state, state.turn) <= 1) return;
  const staging = armies.filter((army) => army.movement > 0 && !army.siegeCityId && !army.marchOrder && (state.botGroups[army.id] ?? 0) < 3
    && armyCombatStrength(army) >= 210);
  for (const fleet of fleets) {
    if (realmFleetTransportLoad(state, fleet.id) || realmFleetTransportCapacity(fleet) < 3) continue;
    const origin = ports.find((port) => fleetDockedAt(fleet, port.dock) && allowsRealmDock(state, fleet.faction, port.owner));
    if (!origin) continue;
    const destination = ferryDestination(state, fleet, origin, ports);
    if (!destination || defence.enemies.some(enemy => distance(origin.dock, enemy.position) < 40
      && navalStrength(fleet) < navalStrength(enemy) * 1.25)) continue;
    const gate = province(origin.id).gate;
    for (const army of staging.filter(({ units }) => units.length <= realmFleetTransportCapacity(fleet))
      .sort((a, b) => distance(a.position, gate) - distance(b.position, gate)).slice(0, 2)) {
      if (distance(army.position, gate) < 0.1) {
        if (!realmEmbarkProblem(state, army.id, fleet.id, origin.id)) {
          return { type: 'embark', armyId: army.id, fleetId: fleet.id, portId: origin.id, destinationPortId: destination.id };
        }
        continue;
      }
      if (distance(army.position, gate) > 85) continue;
      const approach = planRealmMarch(state, army.id, gate);
      if (approach && !approach.contact && approach.route.cost > 0.01 && !knownArmyAt(state, army, approach.stop)) {
        return { type: 'march', armyId: army.id, target: gate };
      }
    }
  }
}

function navalOrder(state: RealmState, ownCities: RealmCity[], intel: CityIntel, ports: NavalPort[], defence: ReturnType<typeof planRealmFleetDefence>): RealmAction | undefined {
  const fleets = state.fleets.filter((fleet) => !fleet.held && fleet.faction === state.turn && !realmFleetTransportLoad(state, fleet.id)
    && fleet.movement >= 10 && (state.botGroups[fleet.id] ?? 0) < 3 && !defence.committed.has(fleet.id)
    && !fleet.marchOrder && !realmPassageLocked(state, fleet.id));
  const war = (a: number, b: number) => atWar(state, a, b);
  const observed = defence.enemies;
  for (const fleet of fleets) {
    const dangerous = observed.filter(other => navalStrength(other) > navalStrength(fleet) || avoidRepeatedNavalTimeout(state, fleet, other));
    const unsafe = (point: Point) => dangerous.some(other => distance(other.position, point) < 32);
    if (state.blockades.some(({ fleetId }) => fleetId === fleet.id)) continue;
    const hostilePorts = ports.filter(({ owner }) => owner !== null && war(state.turn, owner));
    for (const port of hostilePorts) {
      if (!canBlockade(fleet, port, port.owner, war, state.fleets, state.blockades)) {
        return { type: 'blockade', fleetId: fleet.id, portId: port.id, policy: botBlockadePolicy(state) };
      }
    }
    const options = {
      blocked: observed.map(({ position }) => position),
      occupied: state.fleets.filter(({ id, faction, held }) => !held && id !== fleet.id && faction === fleet.faction).map(({ position }) => position),
      forbiddenDocks: ports.filter(({ owner }) => owner !== state.turn).map(({ dock }) => dock),
    };
    const destinations = hostilePorts.filter(({ id, dock }) => !state.blockades.some(({ portId }) => portId === id) && !unsafe(dock))
      .sort((a, b) => distance(a.dock, fleet.position) - distance(b.dock, fleet.position));
    for (const { dock: point } of destinations.slice(0, 2)) {
      if (distance(point, fleet.position) > fleet.movement + 42) continue;
      const plan = planFleetApproach(fleet, point, options);
      if (plan && plan.route.cost > 1 && !unsafe(plan.stop)) return { type: 'fleet-march', fleetId: fleet.id, target: point };
    }
    const scout = atlas.provinces.flatMap(({ id, dock }) => dock && intel[id]?.status === 'unknown' ? [dock] : [])
      .sort((a, b) => distance(a, fleet.position) - distance(b, fleet.position)).slice(0, 2);
    for (const dock of scout) {
      if (distance(dock, fleet.position) > fleet.movement + 42) continue;
      const plan = planFleetApproach(fleet, dock, options);
      if (plan && plan.route.cost > 1 && !unsafe(plan.stop)) return { type: 'fleet-march', fleetId: fleet.id, target: plan.stop };
    }
  }
  for (const city of ownCities.filter(({ id }) => province(id).dock && !state.blockades.some(({ portId }) => portId === id))) {
    const fleet = fleetAtPort(state, city.id, state.turn);
    const ship = fleet?.ships.find(({ condition }) => condition < 80);
    if (ship && city.servicesTurn === state.turnSerial && !city.siegeArmyId && !city.shipRefillUsed && !city.servicesBlocked && cityPortCapacity(city) > 0 && (realmFaction(state, state.turn)?.gold ?? 0) >= 5) {
      return { type: 'repair-ship', cityId: city.id, shipId: ship.id };
    }
    const cash = realmFaction(state, state.turn);
    const atConflict = state.factions.some(({ id, eliminated }) => !eliminated && war(state.turn, id));
    if (city.servicesBlocked || !cash || !atConflict) continue;
    const ordered = city.training?.filter(({ request }) => request.type === 'ship').length ?? 0;
    const port = ports.find(({ id }) => id === city.id);
    const threatened = port && observed.some(enemy => distance(enemy.position, port.dock) <= 48);
    const priority = threatened ? ['boat', 'swift', 'barge'] as const
      : fleet && realmFleetTransportCapacity(fleet) >= 3 ? ['swift', 'boat', 'barge'] as const : ['barge', 'swift', 'boat'] as const;
    const kind = priority.find((kind) => {
      const quote = realmTrainingQuote(state, city.id, { type: 'ship', kind });
      return quote.status === 'start' && cash.gold >= quote.gold + 30;
    });
    if (!kind) continue;
    if (fleet && fleet.ships.length + ordered < (threatened ? 4 : 3)) return { type: 'recruit-ship', cityId: city.id, kind };
    const dockOccupied = port && state.fleets.some((group) => !group.held && fleetDockedAt(group, port.dock));
    const localFleets = port && state.fleets.filter((group) => !group.held && group.faction === state.turn && distance(group.position, port.dock) <= 65);
    if (port && !dockOccupied && !localFleets?.length && !ordered && cash.gold >= NAVAL_SHIPS[kind].gold + 50) {
      return { type: 'recruit-ship', cityId: city.id, kind };
    }
  }
}

function botBlockadePolicy(state: RealmState): PortBlockadePolicy {
  const faction = realmFaction(state, state.turn)!;
  const foodUse = faction.ledger?.foodUse ?? cityCount(state, state.turn) * 2;
  if (provinceStock(faction).food < foodUse) return 'food';
  return faction.gold < 250 ? 'tribute' : 'closed';
}

function blockadeOrder(state: RealmState, cities: readonly RealmCity[], armies: readonly RealmArmy[]): RealmAction | undefined {
  for (const city of cities) {
    for (const blockader of realmPortBlockaders(state, city.id, state.turn)) {
      if (blockader.kind === 'land') {
        const foe = state.armies.find(({ id }) => id === blockader.groupId);
        const army = foe && armies.find((candidate) => armyCombatStrength(candidate) >= armyCombatStrength(foe) * 0.9
          && !realmPortReliefProblem(state, city.id, candidate.id, blockader.groupId));
        if (army) return { type: 'relieve-port', portId: city.id, groupId: army.id, blockaderId: blockader.groupId };
      }
    }
  }
  for (const army of armies) {
    const city = army.siegeCityId && state.cities.find(({ id }) => id === army.siegeCityId);
    if (!city) continue;
    if (province(city.id).dock && army.portBlockadePolicy === undefined && army.movement > 0) {
      const policy = botBlockadePolicy(state);
      if (policy !== 'closed') return { type: 'port-blockade-policy', portId: city.id, groupId: army.id, policy };
    }
    if (army.movement >= 25 && !realmIrrigationRaidProblem(state, army.id, city.id)) {
      return { type: 'raid-irrigation', armyId: army.id, cityId: city.id };
    }
  }
  const policy = botBlockadePolicy(state);
  if (state.tutorial || state.round < 3 || policy === 'closed') return;
  for (const army of armies) {
    if (army.cityId || army.siegeCityId || army.portBlockadeId || army.movement < 20) continue;
    const port = state.cities.find((city) => {
      const report = realmCityIntel(state, state.turn, city.id);
      return report.status === 'live' && report.owner != null && atWar(state, state.turn, report.owner)
        && cityPortCapacity(city) > 0 && !realmLandPortBlockadeAvailability(state, army.id, city.id);
    });
    if (port) return { type: 'blockade-land', armyId: army.id, portId: port.id, policy };
  }
}

export function chooseRealmBotAction(state: RealmState, rememberOperation?: (operation: RealmLandOperation | null) => void): RealmAction {
  if (state.phase === 'deficit') return relieveDeficit(state);
  const uprising = realmUprisingOrder(state);
  if (uprising) return uprising;
  if (state.botActions >= 16) return END;
  const intel = realmCitiesIntel(state, state.turn);
  const council = councilOrder(state, intel);
  if (council) return council;
  const army = state.armies.filter((group) => group.faction === state.turn && realmArmyOnLand(group));
  const mobile = army.filter((group) => !realmPassageLocked(state, group.id) && !group.dispatch && !group.units.some(({ id }) => realmUnitTraining(state, id)?.order.paid));
  const cities = state.cities.filter(({ owner }) => owner === state.turn);
  const active = new Set([...army, ...state.fleets].filter(({ held, faction }) => !held && faction === state.turn).map(({ id }) => id));
  const hero = state.heroes.heroes.find((candidate) => candidate.factionId === state.turn && candidate.groupId
    && active.has(candidate.groupId) && availableSkills(candidate) > 0);
  if (hero) {
    const guardedCity = cities.find((city) => city.armyId === hero.groupId && city.siegeArmyId);
    const guardedPort = hero.profession === 'admiral' && cities.some((city) => province(city.id).dock
      && fleetAtPort(state, city.id, state.turn)?.id === hero.groupId);
    const branch = nextBotSkillBranch(hero, Boolean(guardedCity || guardedPort));
    if (branch) return { type: 'learn-skill', heroId: hero.id, branch };
  }
  const defence = planRealmDefence(state, cities, mobile, intel);
  if (defence.response) return defence.response.action;
  const flexible = mobile.filter(({ id }) => !defence.committed.has(id));
  if (cities.length === 1 && flexible.some(({ id }) => id === cities[0].armyId) && !realmSortieProblem(state, cities[0].id)) {
    return { type: 'sortie', cityId: cities[0].id };
  }
  const activeOperation = state.botLandOperations?.[state.turn]
    ? planRealmLandOperation(state, flexible, assessRealmFronts(state, intel), intel) : undefined;
  const free = activeOperation ? flexible.filter(({ id }) => !activeOperation.committed.has(id)) : flexible;
  const ports = realmPorts(state, state.turn, true);
  const navy = planRealmFleetDefence(state, ports);
  const routine = navy.action ?? blockadeOrder(state, cities, free) ?? sendGarrisonSupport(state, free, cities) ?? constructionOrder(state, cities)
    ?? transportOrder(state, free, ports, navy)
    ?? provisions(state, army, cities, intel) ?? chooseRealmAgentOrder(state);
  if (routine) return routine;
  const operation = activeOperation ?? planRealmLandOperation(state, free, assessRealmFronts(state, intel), intel);
  if (operation.update !== undefined) rememberOperation?.(operation.update);
  return operation.action ?? landOrder(state, activeOperation ? free : free.filter(({ id }) => !operation.committed.has(id)), intel, operation.objective)
    ?? navalOrder(state, cities, intel, ports, navy) ?? chooseRealmAgentOrder(state, true) ?? END;
}
