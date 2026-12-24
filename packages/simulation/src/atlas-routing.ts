import { distance, inWindow, interpolate } from './atlas-geometry';
import type { BattleWindow } from './atlas-geometry';
import { atlas } from './atlas-layout';
import type { Point } from './atlas-layout';
import { crossings, landCost, landIndex, worldWindow } from './atlas-terrain';
import type { TerrainOptions } from './atlas-terrain';

export interface LandRoute {
  points: Point[];
  cost: number;
  segmentCosts: number[];
}

export const minLandCost = Math.min(1, ...atlas.roads.map(({ costPerStep }) => costPerStep), ...crossings.map(({ costPerStep }) => costPerStep));
const tolerance = 1e-8;

export interface TerrainRouteOptions {
  window?: BattleWindow;
  costAt(point: Point): number;
  minCost: number;
  validEdge?(from: Point, to: Point): boolean;
  gridStep?: number;
  sampleSize?: number;
}

function segmentCost(start: Point, end: Point, options: TerrainRouteOptions, visit?: (fraction: number, costPerStep: number) => void): number {
  if (options.validEdge && !options.validEdge(start, end)) return Infinity;
  const length = distance(start, end);
  const slices = Math.max(1, Math.ceil(length / (options.sampleSize ?? 0.5)));
  const step = length / slices;
  let total = 0;
  for (let i = 0; i < slices; i++) {
    const cost = options.costAt(interpolate(start, end, (i + 0.5) / slices));
    if (!Number.isFinite(cost)) return Infinity;
    total += cost * step;
    visit?.((i + 1) / slices, cost);
  }
  return total;
}

function makeRoute(waypoints: Point[], options: TerrainRouteOptions): LandRoute {
  const route: LandRoute = { points: [waypoints[0]], segmentCosts: [], cost: 0 };
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1];
    const b = waypoints[i];
    if (distance(a, b) === 0) continue;
    let lastRate: number | undefined;
    route.cost += segmentCost(a, b, options, (fraction, rate) => {
      const point = interpolate(a, b, fraction);
      if (rate === lastRate) {
        route.points[route.points.length - 1] = point;
        route.segmentCosts[route.segmentCosts.length - 1] = rate * distance(route.points[route.points.length - 2], point);
      } else {
        route.segmentCosts.push(rate * distance(route.points[route.points.length - 1], point));
        route.points.push(point);
      }
      lastRate = rate;
    });
  }
  return route;
}

interface Frontier {
  id: number;
  cost: number;
  estimate: number;
}

// A binary min-heap lets the search explore free movement away from roads.
class RouteQueue {
  private items: Frontier[] = [];

  push(item: Frontier): void {
    let index = this.items.length;
    this.items.push(item);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent].estimate <= item.estimate) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }

  pop(): Frontier | undefined {
    const first = this.items[0];
    const last = this.items.pop();
    if (!last || !this.items.length) return first;
    let index = 0;
    while (2 * index + 1 < this.items.length) {
      const left = 2 * index + 1;
      const right = left + 1;
      const child = right < this.items.length && this.items[right].estimate < this.items[left].estimate ? right : left;
      if (last.estimate <= this.items[child].estimate) break;
      this.items[index] = this.items[child];
      index = child;
    }
    this.items[index] = last;
    return first;
  }
}

function reduceWaypoints(path: Point[], options: TerrainRouteOptions): Point[] {
  const reduced = [path[0]];
  let anchor = 0;
  let subtotal = 0;
  for (let i = 1; i < path.length; i++) {
    const edgeCost = segmentCost(path[i - 1], path[i], options);
    const candidate = segmentCost(path[anchor], path[i], options);
    if (i - anchor > 1 && candidate > subtotal + edgeCost + tolerance) {
      anchor = i - 1;
      reduced.push(path[anchor]);
      subtotal = 0;
    }
    subtotal += edgeCost;
  }
  reduced.push(path[path.length - 1]);
  return reduced;
}

export function findLandRoute(start: Point, target: Point, options: TerrainOptions = {}): LandRoute | null {
  const startLand = landIndex(start);
  const targetLand = landIndex(target);
  if (startLand < 0 || targetLand < 0 || startLand !== targetLand) return null;
  return findTerrainRoute(start, target, { window: options.window, costAt: (point) => landCost(point, options), minCost: minLandCost });
}

export function findTerrainRoute(start: Point, target: Point, options: TerrainRouteOptions): LandRoute | null {
  return findTerrainRouteToAny(start, [target], options);
}

/** Finds an approach to a group of nearby endpoints with a single terrain search. */
export function findTerrainRouteToAny(start: Point, targets: readonly Point[], options: TerrainRouteOptions): LandRoute | null {
  const window = options.window ?? worldWindow;
  if (!inWindow(start, window) || !Number.isFinite(options.costAt(start))) return null;
  const destinations = targets.filter(target => inWindow(target, window) && Number.isFinite(options.costAt(target)));
  if (!destinations.length) return null;
  let bestCost = Infinity;
  let bestTarget: Point | undefined;
  let lowerBound = Infinity;
  for (const target of destinations) {
    lowerBound = Math.min(lowerBound, distance(start, target) * options.minCost);
    const cost = segmentCost(start, target, options);
    if (cost < bestCost) {
      bestCost = cost;
      bestTarget = target;
    }
  }
  if (bestTarget && bestCost <= lowerBound + tolerance) return makeRoute([start, bestTarget], options);

  const { origin, size } = window;
  const gridStep = options.gridStep ?? 2;
  const columns = Math.floor(size[0] / gridStep) + 1;
  const rows = Math.floor(size[1] / gridStep) + 1;
  const gridId = (column: number, row: number) => row * columns + column;
  const gridPoint = (id: number): Point => [origin[0] + (id % columns) * gridStep, origin[1] + Math.floor(id / columns) * gridStep];
  const nearby = (point: Point, radius: number): number[] => {
    const column = Math.round((point[0] - origin[0]) / gridStep);
    const row = Math.round((point[1] - origin[1]) / gridStep);
    const neighbors: number[] = [];
    for (let z = Math.max(0, row - radius); z <= Math.min(rows - 1, row + radius); z++) {
      for (let x = Math.max(0, column - radius); x <= Math.min(columns - 1, column + radius); x++) {
        neighbors.push(gridId(x, z));
      }
    }
    return neighbors;
  };

  const entryId = columns * rows;
  const costs = new Float64Array(entryId + 1).fill(Infinity);
  const parents = new Int32Array(entryId).fill(-1);
  const queue = new RouteQueue();
  const exitNeighbors = new Map<number, Point[]>();
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const target of destinations) {
    minX = Math.min(minX, target[0]); maxX = Math.max(maxX, target[0]);
    minZ = Math.min(minZ, target[1]); maxZ = Math.max(maxZ, target[1]);
    for (const id of nearby(target, 1)) {
      const nearbyTargets = exitNeighbors.get(id);
      if (nearbyTargets) nearbyTargets.push(target);
      else exitNeighbors.set(id, [target]);
    }
  }
  const heuristic = ([x, z]: Point) => options.minCost
    * Math.hypot(Math.max(minX - x, 0, x - maxX), Math.max(minZ - z, 0, z - maxZ));
  let bestNode = entryId;
  costs[entryId] = 0;
  queue.push({ id: entryId, cost: 0, estimate: heuristic(start) });

  for (let node = queue.pop(); node; node = queue.pop()) {
    if (node.estimate >= bestCost - tolerance) break;
    if (node.cost > costs[node.id]) continue;
    const point = node.id === entryId ? start : gridPoint(node.id);
    for (const target of exitNeighbors.get(node.id) ?? []) {
      const cost = node.cost + segmentCost(point, target, options);
      if (cost >= bestCost - tolerance) continue;
      bestCost = cost;
      bestTarget = target;
      bestNode = node.id;
    }
    for (const neighbor of nearby(point, 1)) {
      if (neighbor === node.id) continue;
      const destination = gridPoint(neighbor);
      const leastCost = node.cost + options.minCost * distance(point, destination);
      if (leastCost >= costs[neighbor] - tolerance || !Number.isFinite(options.costAt(destination))) continue;
      const cost = node.cost + segmentCost(point, destination, options);
      if (cost >= costs[neighbor] - tolerance) continue;
      costs[neighbor] = cost;
      parents[neighbor] = node.id;
      queue.push({ id: neighbor, cost, estimate: cost + heuristic(destination) });
    }
  }

  if (!bestTarget) return null;
  const path = [bestTarget];
  for (let node = bestNode; node !== entryId; node = parents[node]) path.push(gridPoint(node));
  path.push(start);
  path.reverse();
  return makeRoute(reduceWaypoints(path, options), options);
}

export function limitRoute(route: LandRoute, budget: number): LandRoute {
  const available = Math.max(0, budget);
  if (route.cost <= available) return route;
  const result: LandRoute = { points: [route.points[0]], segmentCosts: [], cost: 0 };
  for (let i = 0; i < route.segmentCosts.length && result.cost < available; i++) {
    const cost = route.segmentCosts[i];
    const remaining = available - result.cost;
    const spent = Math.min(cost, remaining);
    result.points.push(interpolate(route.points[i], route.points[i + 1], spent / cost));
    result.segmentCosts.push(spent);
    result.cost += spent;
  }
  return result;
}
