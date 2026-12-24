import { landCost, limitRoute, minLandCost, provinceAt, worldContinentAt } from './atlas';
import type { LandRoute, Point } from './atlas';
import { landUnitCanFight } from './battle';
import { canEnterLand, warAvailability } from './diplomacy';
import { armyCombatStrength, assessRealmFronts } from './realm-ai-fronts';
import type { CityIntel } from './realm-ai-war-planning';
import { realmSortieProblem } from './realm-combat';
import {
  atWar, cityCount, clipRealmLandMarch, CONTACT_RANGE, directLegal, distance, planRealmMarch,
  planRealmMarchJourney, province, realmTerrainRoute,
} from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmArmy, RealmState, RealmUnit } from './realm-model';
import { realmArmyMarchBudget } from './realm-movement';

export function fightingUnit({ kind, strength }: RealmUnit): boolean {
  return strength > 0 && landUnitCanFight(kind);
}

export function knownArmyAt(state: RealmState, army: RealmArmy, point: Point): boolean {
  return state.armies.some((other) => realmArmyOnLand(other) && other.id !== army.id && distance(other.position, point) < 0.1
    && (other.faction === army.faction || state.seen[state.turn]?.some(({ id, visible }) => id === other.id && visible)));
}

function landTravelPenalty(cost: number, army: RealmArmy): number {
  const laterTurns = Math.ceil(Math.max(0, cost - army.movement) / realmArmyMarchBudget(army.faction));
  return Math.ceil(cost / 45) * 2 + laterTurns * 3;
}

export function landOrder(state: RealmState, armies: RealmArmy[], intel: CityIntel, assignedCity?: string): RealmAction | undefined {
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
