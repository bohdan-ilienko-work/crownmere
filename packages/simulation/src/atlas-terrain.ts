import { archipelagoLandscape } from './archipelago-landscape';
import { frontierSettlements, northernShoreSettlements } from './archipelago-settlements';
import { distance, distanceToSegmentSquared, inWindow, interpolate, normal, offset, polygon, strip, unitVector } from './atlas-geometry';
import type { BattleWindow } from './atlas-geometry';
import { atlas, authored, lakeShoalWidth, riverMouths, roadAnchors, setAtlasRoads, tributaryWidth, willowThickets } from './atlas-layout';
import type { Point, Province, Road, Tributary } from './atlas-layout';
import { buildContinentWorld, previousEasternCoast, worldIslands } from './continent-world';
import type { WorldLandmass } from './continent-world';
import { generateLandscape } from './landscape';
import { windRoadCenterline } from './road-centerline';

export interface Crossing {
  kind: 'bridge' | 'ford';
  center: Point;
  centerline: readonly [Point, Point];
  width: number;
  costPerStep: number;
}

function crossingVertex(line: readonly Point[], center: Point): number {
  const index = line.findIndex((point) => point[0] === center[0] && point[1] === center[1]);
  if (index < 0) throw new Error('Crossing center is missing from its centerline');
  return index;
}

function localDirection(line: readonly Point[], center: Point): Point {
  const index = crossingVertex(line, center);
  return unitVector(line[Math.max(0, index - 1)], line[Math.min(line.length - 1, index + 1)]);
}

function bridgeDirection(river: Tributary, road: Road): Point {
  const center = river.bridge.center;
  const index = crossingVertex(river.centerline, center);
  const incoming = unitVector(river.centerline[index - 1], center);
  const outgoing = unitVector(center, river.centerline[index + 1]);
  const bankToBank = normal(unitVector([0, 0], [incoming[0] + outgoing[0], incoming[1] + outgoing[1]]));
  const roadDirection = localDirection(road.centerline, center);
  return bankToBank[0] * roadDirection[0] + bankToBank[1] * roadDirection[1] >= 0
    ? bankToBank : offset([0, 0], bankToBank, -1);
}

function bridgeHalfSpan(river: Tributary, direction: Point): number {
  const wet = strip(river.centerline, tributaryWidth);
  const across = normal(direction);
  const { center, width } = river.bridge;
  for (let span = tributaryWidth + 1; span <= 14; span += 0.5) {
    const dryFootings = [-span, span].every((end) => {
      const footing = offset(center, direction, end - Math.sign(end) * 0.75);
      return [-width / 2, 0, width / 2].every((side) => !wet(offset(footing, across, side)));
    });
    if (dryFootings) return span;
  }
  throw new Error(`No dry bridge footing for ${river.id}`);
}

function makeCrossing(kind: Crossing['kind'], center: Point, width: number, direction: Point, costPerStep: number,
  overhang = tributaryWidth + 1): Crossing {
  return { kind, center, width, costPerStep, centerline: [offset(center, direction, -overhang), offset(center, direction, overhang)] };
}

export const crossings: readonly Crossing[] = atlas.water.tributaries.flatMap((tributary) => {
  const { bridge, ford } = tributary;
  const road = atlas.roads.find(({ id }) => id === bridge.onRoad);
  if (!road) throw new Error(`Unknown bridge road ${bridge.onRoad}`);
  const direction = bridgeDirection(tributary, road);
  return [
    makeCrossing('bridge', bridge.center, bridge.width, direction, road.costPerStep, bridgeHalfSpan(tributary, direction)),
    makeCrossing('ford', ford.center, ford.width, normal(localDirection(tributary.centerline, ford.center)), ford.costPerStep),
  ];
});

function bridgeApproach(center: Point, footing: Point, continuation: Point): Point[] {
  const axis = unitVector(center, footing);
  const lead = offset(footing, axis, 2.5);
  const join = offset(center, unitVector(center, continuation), Math.min(21, distance(center, continuation) / 2));
  const control = distance(join, lead) / 3;
  const enter = offset(join, unitVector(join, center), control);
  const exit = offset(lead, axis, control);
  const bend = [0.25, 0.5, 0.75].map((t) => {
    const alongStart = interpolate(join, enter, t);
    const betweenControls = interpolate(enter, exit, t);
    const alongEnd = interpolate(exit, lead, t);
    return interpolate(interpolate(alongStart, betweenControls, t), interpolate(betweenControls, alongEnd, t), t);
  });
  return [join, ...bend, lead];
}

function alignBridgeRoad(road: Road, crossing: Crossing): Road {
  const { center, centerline: [near, far] } = crossing;
  const index = crossingVertex(road.centerline, center);
  return { ...road, centerline: [
    ...road.centerline.slice(0, index),
    ...bridgeApproach(center, near, road.centerline[index - 1]),
    near, center, far,
    ...bridgeApproach(center, far, road.centerline[index + 1]).reverse(),
    ...road.centerline.slice(index + 1),
  ] };
}

export function crossingOutline(crossing: Pick<Crossing, 'centerline' | 'width'>): Point[] {
  const [a, b] = crossing.centerline;
  const edge = normal(unitVector(a, b));
  const halfWidth = crossing.width / 2;
  return [offset(a, edge, -halfWidth), offset(a, edge, halfWidth), offset(b, edge, halfWidth), offset(b, edge, -halfWidth)];
}

export function cityCourtyard(city: Province): Point[] {
  const road = atlas.roads.find(({ from, to }) => from === city.id || to === city.id);
  const approach = road?.from === city.id ? road.centerline[1] : road?.centerline.at(-2);
  const inward = approach ? unitVector(approach, city.gate) : [0, -1] as const;
  const edge = normal(inward);
  const left = offset(city.gate, edge, -5.5);
  const right = offset(city.gate, edge, 5.5);
  return [left, right, offset(right, inward, 9), offset(left, inward, 9)];
}

interface TerrainRegion<T> {
  points: readonly Point[];
  margin?: number;
  contains(point: Point): boolean;
  value: T;
}

function indexRegions<T>(regions: TerrainRegion<T>[]) {
  const cellSize = regionCellSize;
  const [width, height] = atlas.coordinates.dimensions;
  const columns = Math.floor(width / cellSize) + 1;
  const rows = Math.floor(height / cellSize) + 1;
  const grid = Array.from({ length: columns * rows }, () => [] as TerrainRegion<T>[]);
  for (const region of regions) {
    const xs = region.points.map(([x]) => x);
    const zs = region.points.map(([, z]) => z);
    const margin = region.margin ?? 0;
    const left = Math.max(0, Math.floor((Math.min(...xs) - margin) / cellSize));
    const top = Math.max(0, Math.floor((Math.min(...zs) - margin) / cellSize));
    const right = Math.min(columns - 1, Math.floor((Math.max(...xs) + margin) / cellSize));
    const bottom = Math.min(rows - 1, Math.floor((Math.max(...zs) + margin) / cellSize));
    for (let z = top; z <= bottom; z++) {
      for (let x = left; x <= right; x++) grid[z * columns + x].push(region);
    }
  }
  return ([x, z]: Point) => grid[Math.floor(z / cellSize) * columns + Math.floor(x / cellSize)];
}

const regionCellSize = 24;
export const worldContinents = buildContinentWorld(authored.water.lakeOuterRing);
export const worldLandmasses: readonly WorldLandmass[] = [...worldContinents, ...worldIslands];
export const worldCoastlines = worldLandmasses.map(({ ring }) => ring);
const priorEasternLand = polygon(previousEasternCoast(authored.water.lakeOuterRing));

export function previousEasternLandAt(point: Point): boolean {
  return priorEasternLand(point);
}


const coastEdges = indexRegions(worldCoastlines.flatMap((ring) => ring.map((a, index) => {
  const b = ring[(index + 1) % ring.length];
  return { points: [a, b], margin: lakeShoalWidth, value: true,
    contains: (point: Point) => distanceToSegmentSquared(point, a, b) <= lakeShoalWidth ** 2 };
})));
const containingLand = worldCoastlines.map(polygon);
const [worldWidth, worldHeight] = atlas.coordinates.dimensions;
const regionColumns = Math.floor(worldWidth / regionCellSize) + 1;
const regionRows = Math.floor(worldHeight / regionCellSize) + 1;
const inlandCells = new Int16Array(regionColumns * regionRows).fill(-2);

function inWorld([x, z]: Point): boolean {
  return x >= 0 && x <= worldWidth && z >= 0 && z <= worldHeight;
}

export function landIndex(point: Point): number {
  if (!inWorld(point)) return -1;
  if (coastEdges(point).length) return containingLand.findIndex((containsPoint) => containsPoint(point));
  const column = Math.floor(point[0] / regionCellSize);
  const row = Math.floor(point[1] / regionCellSize);
  const index = row * regionColumns + column;
  if (inlandCells[index] === -2) {
    const center: Point = [column * regionCellSize + regionCellSize / 2, row * regionCellSize + regionCellSize / 2];
    inlandCells[index] = containingLand.findIndex((containsPoint) => containsPoint(center));
  }
  return inlandCells[index];
}

export function worldContinentAt(point: Point): WorldLandmass | undefined {
  return worldLandmasses[landIndex(point)];
}

// The northern towns follow the established coast and foothills, so rerolling
// the terrain survey would move unrelated ridges and woods on existing saves.
const addedSites = new Set([...northernShoreSettlements, ...frontierSettlements].map(({ id }) => id));
const landscapeSurvey = atlas.provinces.filter(({ id }) => !addedSites.has(id));
export const landscape = generateLandscape({
  width: atlas.coordinates.dimensions[0],
  height: atlas.coordinates.dimensions[1],
  lake: authored.water.lakeOuterRing,
  roads: roadAnchors.filter(({ from, to }) => !addedSites.has(from) && !addedSites.has(to)).map(({ centerline }) => centerline),
  waterways: atlas.water.tributaries,
  settlements: landscapeSurvey.map(({ gate }) => gate),
  shores: landscapeSurvey.flatMap(({ dock }) => dock ? [dock] : []),
  land: (point) => worldContinentAt(point) !== undefined,
  preserve: atlas.water.tributaries.flatMap(({ bridge, ford }) => [bridge.center, ford.center]),
  guide: archipelagoLandscape,
});
export const previousWorldTerrainVersion = `${atlas.version}-open-sea-3`;
export const worldTerrainVersion = `${atlas.version}-archipelago-8`;
const rockRegions = indexRegions(landscape.crags.map(({ ring }) => ({
  points: ring, contains: polygon(ring), value: true,
})));

export function terrainBlocksSight(from: Point, to: Point): boolean {
  const count = Math.max(1, Math.ceil(distance(from, to) * 3));
  for (let index = 0; index <= count; index += 1) {
    const point = interpolate(from, to, index / count);
    if (rockRegions(point)?.some((region) => region.contains(point))) return true;
  }
  return false;
}
const riverStrips = [
  ...atlas.water.tributaries.map(({ centerline }) => ({
    points: centerline, margin: tributaryWidth / 2, contains: strip(centerline, tributaryWidth), value: Infinity,
  })),
  ...riverMouths.flatMap(({ channels }) => channels.map(({ ring }) => ({ points: ring, contains: polygon(ring), value: Infinity }))),
];
const indexedRivers = indexRegions(riverStrips);
const streamStrips = landscape.streams.map(({ centerline, width }) => ({
  points: centerline, margin: width / 2, contains: strip(centerline, width), value: Infinity,
}));
const roadObstacles = indexRegions([...riverStrips, ...streamStrips]);
const fixedRoads = new Set(['R01', 'R03', 'R04']);
const roadBridges = new Map(atlas.water.tributaries.map(({ bridge }) =>
  [bridge.onRoad, crossings.find(({ center }) => center === bridge.center)!]));
setAtlasRoads(roadAnchors.map((road) => {
  const bridge = roadBridges.get(road.id);
  if (bridge) return alignBridgeRoad(road, bridge);
  if (fixedRoads.has(road.id)) return road;
  const landmass = landIndex(road.centerline[0]);
  const costAt = (point: Point) => landIndex(point) !== landmass || roadObstacles(point).some((area) => area.contains(point))
    || rockRegions(point).some((area) => area.contains(point)) ? Infinity : 1;
  const centerline = windRoadCenterline(road.centerline, { id: road.id, costAt, width: road.width, variation: 1.15 });
  return centerline ? { ...road, centerline } : road;
}));

const landRegions = indexRegions([
  ...crossings.map((crossing) => {
    const points = crossingOutline(crossing);
    return { points, contains: polygon(points), value: crossing.costPerStep };
  }),
  ...riverStrips,
  ...streamStrips,
  ...landscape.crags.map(({ ring }) => ({ points: ring, contains: polygon(ring), value: Infinity })),
  ...atlas.roads.map(({ centerline, width, costPerStep }) => ({
    points: centerline, margin: width / 2, contains: strip(centerline, width), value: costPerStep,
  })),
  ...willowThickets.map((points) => ({ points, contains: polygon(points), value: 1.5 })),
  ...landscape.forests.map(({ ring }) => ({ points: ring, contains: polygon(ring), value: 1.5 })),
]);
const courtyards = indexRegions(atlas.provinces.map((city) => {
  const points = cityCourtyard(city);
  return { points, contains: polygon(points), value: city.id };
}));

export interface TerrainOptions {
  window?: BattleWindow;
  cityId?: string;
  gateOpen?: boolean;
  ignoreCourtyards?: boolean;
  bypassCourtyard?: string;
}

export const worldWindow: BattleWindow = { origin: [0, 0], size: atlas.coordinates.dimensions };


export function landCost(point: Point, options: TerrainOptions = {}): number {
  if (!inWindow(point, worldWindow) || (options.window && !inWindow(point, options.window))) return Infinity;
  if (options.window && !options.ignoreCourtyards && courtyards(point).some((yard) => (
    yard.value !== options.bypassCourtyard && !(yard.value === options.cityId && options.gateOpen) && yard.contains(point)
  ))) return Infinity;
  if (landIndex(point) < 0) return Infinity;
  return landRegions(point).find((region) => region.contains(point))?.value ?? 1;
}

export function worldForestAt(point: Point): boolean {
  return landCost(point) === 1.5;
}

export function waterCost(point: Point): number {
  if (!inWorld(point) || landIndex(point) >= 0) return Infinity;
  return coastEdges(point).some((edge) => edge.contains(point)) ? 2 : 1;
}

export function portLandingPoint(city: Province): Point | undefined {
  if (!city.dock) return undefined;
  const length = distance(city.gate, city.dock);
  for (let inland = 0.25; inland < length; inland += 0.25) {
    const shore = interpolate(city.dock, city.gate, inland / length);
    if (landIndex(shore) < 0) continue;
    const beachhead = interpolate(city.dock, city.gate, Math.min(1, (inland + 1.5) / length));
    if (Number.isFinite(landCost(beachhead))) return beachhead;
  }
}

const provincesByLandmass = new Map(worldLandmasses.map(({ id }) =>
  [id, atlas.provinces.filter(province => province.landmassId === id)] as const));

export function provinceAt(point: Point): Province | undefined {
  const continent = worldContinentAt(point);
  if (!continent || indexedRivers(point).some((river) => river.contains(point))) return undefined;
  let closest: Province | undefined;
  let best = Infinity;
  for (const city of provincesByLandmass.get(continent.id) ?? []) {
    const distanceSquared = (city.gate[0] - point[0]) ** 2 + (city.gate[1] - point[1]) ** 2;
    if (distanceSquared < best || (distanceSquared === best && closest && city.id < closest.id)) {
      best = distanceSquared;
      closest = city;
    }
  }
  return closest;
}

export function nearestWorldPosition(origin: Point, available: (point: Point) => boolean, maxRadius = 96): Point | undefined {
  if (inWorld(origin) && available(origin)) return origin;
  for (let radius = 1; radius <= maxRadius; radius += 1) {
    for (let bearing = 0; bearing < 360; bearing += 15) {
      const angle = bearing * Math.PI / 180;
      const candidate = offset(origin, [Math.cos(angle), Math.sin(angle)], radius);
      if (inWorld(candidate) && available(candidate)) return candidate;
    }
  }
}
