import { landCost, limitRoute, provinceAt } from './atlas';
import type { LandRoute, Point } from './atlas';
import { canEnterLand } from './diplomacy';
import { realmCitiesIntel } from './realm-intel';
import type { RealmCityIntel } from './realm-intel';
import { add, atWar, authorizedRealmRoute, CONTACT_RANGE, directLegal, direction, distance, EPSILON,
  pointAlong, province, realmCanEnter, realmTerrainRoute } from './realm-land-routes';
import { realmArmyOnLand } from './realm-model';
import type { RealmArmy, RealmMarchPlan, RealmState } from './realm-model';

interface Contact {
  kind: 'army' | 'city';
  id: string;
  center: Point;
}

function legalContacts(state: RealmState, faction: number, perspective = false, known?: Record<string, RealmCityIntel>): Contact[] {
  const territories = known ? Object.entries(known).map(([id, { owner }]) => ({ id, owner })) : state.cities;
  return [
    ...state.armies.filter((army) => realmArmyOnLand(army) && !army.cityId && atWar(state, faction, army.faction) && (!perspective
      || state.seen[faction]?.some((item) => item.id === army.id && item.visible)))
      .map((army) => ({ kind: 'army' as const, id: army.id, center: army.position })),
    ...territories.filter(({ owner }) => owner !== undefined && owner !== faction && atWar(state, faction, owner))
      .map((city) => ({ kind: 'city' as const, id: city.id, center: province(city.id).gate })),
  ];
}

export function realmArmyInContact(state: RealmState, army: RealmArmy, visibleOnly = false): boolean {
  const known = visibleOnly ? realmCitiesIntel(state, army.faction) : undefined;
  return realmArmyOnLand(army) && legalContacts(state, army.faction, visibleOnly, known).some(({ center }) => distance(army.position, center) <= CONTACT_RANGE + EPSILON
    && directLegal(army.position, center, (point) => Number.isFinite(landCost(point))));
}

function entryFraction(start: Point, end: Point, center: Point): number | undefined {
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const mx = start[0] - center[0];
  const mz = start[1] - center[1];
  const a = dx * dx + dz * dz;
  const b = mx * dx + mz * dz;
  const c = mx * mx + mz * mz - CONTACT_RANGE ** 2;
  if (c <= EPSILON) return b < -EPSILON ? 0 : undefined;
  const discriminant = b * b - a * c;
  if (discriminant < 0 || !a) return undefined;
  const t = (-b - Math.sqrt(discriminant)) / a;
  return t >= 0 && t <= 1 ? t : undefined;
}

function legalPrefix(state: RealmState, army: RealmArmy, route: LandRoute, visibleOnly: boolean, known?: Record<string, RealmCityIntel>, stopAtContact = true) {
  let used = 0;
  const contacts = stopAtContact ? legalContacts(state, army.faction, visibleOnly, known) : [];
  for (let i = 0; i < route.segmentCosts.length; i++) {
    const start = route.points[i];
    const end = route.points[i + 1];
    const steps = Math.max(1, Math.ceil(distance(start, end) / 0.4));
    let fraction = 1;
    let stop: RealmMarchPlan['contact'] = null;
    let explanation: string | undefined;
    let deniedOwner: number | undefined;
    for (let j = 1; j <= steps; j++) {
      const sample = pointAlong(start, end, j / steps);
      if (!realmCanEnter(state, army.faction, sample, known)) {
        const area = provinceAt(sample)?.id;
        const owner = area && (known ? known[area]?.owner : state.cities.find(({ id }) => id === area)?.owner);
        if (typeof owner === 'number' && !canEnterLand(state.diplomacy, army.faction, owner)) deniedOwner = owner;
        let legal = (j - 1) / steps;
        let denied = j / steps;
        for (let refinement = 0; refinement < 9; refinement++) {
          const mid = (legal + denied) / 2;
          if (realmCanEnter(state, army.faction, pointAlong(start, end, mid), known)) legal = mid;
          else denied = mid;
        }
        fraction = legal;
        explanation = 'Right of passage ends at the border ahead.';
        break;
      }
    }
    for (const contact of contacts) {
      const entry = entryFraction(start, end, contact.center);
      if (entry === undefined || entry > fraction || !directLegal(pointAlong(start, end, entry), contact.center,
        (point) => Number.isFinite(landCost(point)))) continue;
      fraction = entry;
      stop = { kind: contact.kind, id: contact.id };
      explanation = undefined;
      deniedOwner = undefined;
    }
    if (fraction < 1 || stop) return { cost: used + route.segmentCosts[i] * fraction, contact: stop, explanation, deniedOwner };
    used += route.segmentCosts[i];
  }
  return { cost: route.cost, contact: null, explanation: undefined, deniedOwner: undefined };
}

export function planRealmMarchJourney(state: RealmState, army: RealmArmy, target: Point, visibleOnly: boolean) {
  if (!realmArmyOnLand(army) || distance(army.position, target) < EPSILON) return null;
  if (state.cities.some(({ id, siegeArmyId }) => id === army.cityId && siegeArmyId)) return null;
  let route = realmTerrainRoute(army.position, target);
  if (!route) return null;
  const known = visibleOnly ? realmCitiesIntel(state, army.faction) : undefined;
  let prefix = legalPrefix(state, army, route, visibleOnly, known, false);
  if (prefix.explanation && realmCanEnter(state, army.faction, target, known)) {
    const alternative = authorizedRealmRoute(state, army.faction, army.position, target, undefined, known);
    if (alternative) {
      const rerouted = legalPrefix(state, army, alternative, visibleOnly, known, false);
      if (!rerouted.explanation) {
        route = alternative;
        prefix = rerouted;
      }
    }
  }
  return { target, route: limitRoute(route, prefix.cost), ...(prefix.explanation ? { reason: prefix.explanation } : {}), deniedOwner: prefix.deniedOwner };
}

export function realmLandRouteContact(state: RealmState, army: RealmArmy, route: LandRoute, visibleOnly: boolean) {
  const known = visibleOnly ? realmCitiesIntel(state, army.faction) : undefined;
  return legalPrefix(state, army, route, visibleOnly, known);
}

export function clipRealmLandMarch(state: RealmState, army: RealmArmy, journey: { target: Point; route: LandRoute; reason?: string },
  visibleOnly: boolean): RealmMarchPlan {
  const { target, route } = journey;
  const prefix = realmLandRouteContact(state, army, route, visibleOnly);
  const clipped = limitRoute(route, Math.min(army.movement, prefix.cost));
  const march = clipped === route ? { ...route, points: [...route.points], segmentCosts: [...route.segmentCosts] } : clipped;
  return {
    target, route: march, stop: march.points.at(-1) ?? army.position, movement: Math.max(0, army.movement - march.cost),
    contact: prefix.cost <= army.movement + EPSILON ? prefix.contact : null,
    explanation: prefix.cost > army.movement + EPSILON ? 'There are enough movement points to reach the marked stop.' : prefix.explanation ?? (!prefix.contact ? journey.reason : undefined),
  };
}

export function planRealmMarch(state: RealmState, armyId: string, target: Point, visibleOnly = true): RealmMarchPlan | null {
  const army = state.armies.find(({ id }) => id === armyId);
  if (!army || army.faction !== state.turn || army.movement <= 0) return null;
  const journey = planRealmMarchJourney(state, army, target, visibleOnly);
  return journey && clipRealmLandMarch(state, army, journey, visibleOnly);
}

export function landRetreatOptions(state: RealmState, army: RealmArmy, opponent: Point, ignoredId?: string, fallback?: Point): Point[] {
  const axis = distance(opponent, army.position) > EPSILON ? direction(opponent, army.position) : fallback ?? [1, 0];
  const base = Math.atan2(axis[1], axis[0]);
  const contacts = legalContacts(state, army.faction).filter(({ id }) => id !== ignoredId);
  const result: Point[] = [];
  for (const angle of [0, ...Array.from({ length: 60 }, (_, i) => [i + 1, -i - 1]).flat()]) {
    const phi = base + angle * Math.PI / 180;
    const end = add(army.position, [Math.cos(phi), Math.sin(phi)], 24);
    if (!directLegal(army.position, end, (point) => realmCanEnter(state, army.faction, point))) continue;
    if (state.armies.some((other) => realmArmyOnLand(other) && other.id !== army.id && distance(end, other.position) < 1)
      || state.cities.some((city) => distance(end, province(city.id).gate) < 1)) continue;
    const denied = contacts.some(({ center }) => {
      const startDistance = distance(army.position, center);
      if (startDistance <= CONTACT_RANGE) return distance(end, center) <= CONTACT_RANGE
        || distance(pointAlong(army.position, end, 0.001), center) < startDistance;
      return entryFraction(army.position, end, center) !== undefined;
    });
    if (!denied) result.push(end);
  }
  return result;
}
