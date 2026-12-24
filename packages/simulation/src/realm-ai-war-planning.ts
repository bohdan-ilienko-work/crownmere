import { landCost, worldContinentAt } from './atlas';
import { getDiplomaticPair, warAvailability } from './diplomacy';
import { findWaterRoute } from './naval';
import type { Fleet, NavalPort } from './naval';
import { evaluateRealmWarCost } from './realm-ai-council';
import { navalStrength } from './realm-ai-fleet';
import { armyCombatStrength, assessRealmFronts } from './realm-ai-fronts';
import type { RealmCityIntel } from './realm-intel';
import { atWar, CONTACT_RANGE, directLegal, distance, planRealmMarch, province, realmFaction } from './realm-land';
import type { RealmState } from './realm-model';
import { realmArmyMarchBudget, realmFleetMarchBudget } from './realm-movement';
import { realmPassageLocked } from './realm-passage';
import { HOSTILE_LANDING_COST, realmEmbarkProblem, realmFleetTransportLoad } from './realm-transport';
import { fleetAtPort, realmPorts } from './realm-turn';

type Fronts = ReturnType<typeof assessRealmFronts>;

interface WarBid { score: number; target: number; breach: boolean }

export type CityIntel = Record<string, RealmCityIntel>;

export const knownHoldings = (intel: CityIntel, faction: number) => Object.values(intel).filter(({ owner }) => owner === faction).length;

export function projectedWar(state: RealmState, intel: CityIntel, fronts: Fronts): WarBid | undefined {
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

export function harborContinent(port: NavalPort) {
  return worldContinentAt(province(port.id).gate)?.id;
}

export function opponentFleetVisible(state: RealmState, fleet: Fleet, port: NavalPort, prospectiveEnemy?: number): Fleet | undefined {
  const seen = new Set((state.seen[fleet.faction] ?? []).filter(({ visible }) => visible).map(({ id }) => id));
  return state.fleets.find((other) => !other.held && seen.has(other.id) && (other.faction === prospectiveEnemy || atWar(state, fleet.faction, other.faction))
    && distance(port.dock, other.position) <= 8 && other.ships.some(({ condition }) => condition > 0));
}

export function projectedSeaWar(state: RealmState, holdings: number, fronts: Fronts): WarBid | undefined {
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
