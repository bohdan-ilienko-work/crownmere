import { atlas, findLandRoute, findTerrainRoute, landCost, provinceAt } from './atlas';
import type { LandRoute, Point, Province } from './atlas';
import { canEnterLand, diplomaticStatus } from './diplomacy';
import type { RealmCityIntel } from './realm-intel';
import type { RealmState } from './realm-model';

export const CONTACT_RANGE = 8;
export const CONTACT_COST = 10;
export const EPSILON = 1e-6;
const geography = new Map(atlas.provinces.map((province) => [province.id, province]));

export function province(id: string): Province {
  const city = geography.get(id);
  if (!city) throw new RangeError(`Unknown province ${id}`);
  return city;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function pointAlong(a: Point, b: Point, fraction: number): Point {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

export function add(point: Point, axis: Point, scale: number): Point {
  return [point[0] + axis[0] * scale, point[1] + axis[1] * scale];
}

export function direction(a: Point, b: Point): Point {
  const length = distance(a, b);
  return length ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : [1, 0];
}

export function realmFaction(state: RealmState, id: number | null) {
  return state.factions.find((faction) => faction.id === id);
}

export function cityCount(state: RealmState, faction: number): number {
  return state.cities.filter(({ owner }) => owner === faction).length;
}

export function atWar(state: RealmState, a: number, b: number | null): boolean {
  return b === null || (a !== b && diplomaticStatus(state.diplomacy, a, b) === 'war');
}

export function realmCanEnter(state: RealmState, faction: number, point: Point, known?: Record<string, RealmCityIntel>): boolean {
  if (!Number.isFinite(landCost(point))) return false;
  const territory = provinceAt(point);
  const owner = territory && known ? known[territory.id]?.owner : state.cities.find(({ id }) => id === territory?.id)?.owner;
  return canEnterLand(state.diplomacy, faction, owner ?? null);
}

const strategicRoutes = new Map<string, LandRoute | null>();

function rememberRoute(start: Point, target: Point, closed: ReadonlySet<string>, find: () => LandRoute | null): LandRoute | null {
  const key = `${start[0]},${start[1]}:${target[0]},${target[1]}:${[...closed].sort().join(',')}`;
  const known = strategicRoutes.get(key);
  if (known !== undefined) return known;
  const route = find();
  if (strategicRoutes.size >= 256) strategicRoutes.delete(strategicRoutes.keys().next().value!);
  strategicRoutes.set(key, route);
  return route;
}

const openTerrain = new Set<string>();
export const realmTerrainRoute = (start: Point, target: Point) => rememberRoute(start, target, openTerrain, () => findLandRoute(start, target));

export function authorizedRealmRoute(state: RealmState, faction: number, start: Point, target: Point, passage?: number, known?: Record<string, RealmCityIntel>): LandRoute | null {
  const territories = known ? Object.entries(known).map(([id, { owner }]) => ({ id, owner })) : state.cities;
  const closed = new Set(territories.filter(({ owner }) => owner !== undefined && owner !== passage && !canEnterLand(state.diplomacy, faction, owner)).map(({ id }) => id));
  if (!closed.size) return realmTerrainRoute(start, target);
  return rememberRoute(start, target, closed, () => {
    const memo = new Map<string, number>();
    const costAt = (point: Point) => {
      const key = `${point[0]},${point[1]}`;
      const cached = memo.get(key);
      if (cached !== undefined) return cached;
      const base = landCost(point);
      const region = Number.isFinite(base) ? provinceAt(point)?.id : undefined;
      const cost = region && closed.has(region) ? Infinity : base;
      memo.set(key, cost);
      return cost;
    };
    return findTerrainRoute(start, target, { costAt, minCost: 0.7 });
  });
}

export function directLegal(a: Point, b: Point, pass: (point: Point) => boolean, interval = 0.4): boolean {
  const steps = Math.max(1, Math.ceil(distance(a, b) / interval));
  for (let i = 0; i <= steps; i++) if (!pass(pointAlong(a, b, i / steps))) return false;
  return true;
}
