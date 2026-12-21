import source from './Crownmere-Atlas.json';
import { archipelagoLandscape } from './archipelago-landscape';
import { archipelagoRoads, archipelagoSettlements, frontierSettlements, northernShoreSettlements } from './archipelago-settlements';
import {
  buildContinentWorld, easternFactions, previousEasternCoast, provinceLandCell, relocateEasternPoint, shippingExits,
  worldDimensions, worldIslands, type WorldLandmass,
} from './continent-world';
import { generateLandscape } from './landscape';
import { buildRiverMouths } from './river-mouths';
import { windRoadCenterline } from './road-centerline';
export { relocateEasternPoint, worldIslands } from './continent-world';
export type { WorldContinent, WorldIsland, WorldLandmass } from './continent-world';
export type { RiverMouth, RiverMouthChannel } from './river-mouths';

export type Point = readonly [number, number];

export interface Province {
  id: string;
  name: string;
  sector: number;
  landmassId: WorldLandmass['id'];
  type: 'capital' | 'settlement' | 'marketTown' | 'hamlet';
  gate: Point;
  dock: Point | null;
  unclippedLandCell: readonly Point[];
}

interface Road {
  id: string;
  from: string;
  to: string;
  width: number;
  costPerStep: number;
  centerline: readonly Point[];
}

interface Tributary {
  id: string;
  fleetAccess: false;
  centerline: readonly Point[];
  ford: { center: Point; width: number; costPerStep: number };
  bridge: { center: Point; width: number; onRoad: string };
}

type AuthoredAtlas = Omit<typeof source, 'coordinates' | 'example' | 'provinces' | 'roads' | 'water'> & {
  coordinates: Omit<typeof source.coordinates, 'dimensions' | 'windowSizes'> & {
    dimensions: Point;
    windowSizes: readonly Point[];
  };
  example: Omit<typeof source.example, 'origin' | 'window' | 'tacticalSize' | 'landmarks'> & {
    origin: Point;
    window: Point;
    tacticalSize: Point;
    landmarks: readonly { kind: string; world: Point; tactical: Point }[];
  };
  provinces: readonly Omit<Province, 'landmassId'>[];
  roads: readonly Road[];
  water: Pick<typeof source.water, 'tradeEntranceNoParkingRadius'> & {
    lakeOuterRing: readonly Point[];
    tributaries: readonly Tributary[];
  };
};

export const imperialCapitalId = 'P11';
const authored = source as unknown as AuthoredAtlas;
const onEasternMainland = (sector: number) => easternFactions.some((id) => id === sector);
// Anchorage points in final world coordinates. Each faces a dry landing in its own province.
const coastalDocks: Partial<Record<string, Point>> = {
  P03: [459, 87], P04: [388, 9], P06: [713, 276], P15: [663, 607], P42: [1100, 461], P49: [960, 235],
};
const settlementSites: readonly Omit<Province, 'unclippedLandCell'>[] = [
  ...authored.provinces.map((city) => ({
    ...city,
    name: city.id === imperialCapitalId ? 'Венечный двор' : city.name,
    ...(onEasternMainland(city.sector)
      ? { landmassId: 'east' as const, gate: relocateEasternPoint(city.gate), dock: city.dock && relocateEasternPoint(city.dock) }
      : { landmassId: 'west' as const }),
  })),
  { id: 'P25', name: 'Кедровая гавань', sector: 1, landmassId: 'cedar', type: 'marketTown', gate: [522, 305], dock: [508, 281] },
  { id: 'P26', name: 'Соляной мыс', sector: 6, landmassId: 'cedar', type: 'hamlet', gate: [570, 320], dock: [600, 342] },
  { id: 'P27', name: 'Янтарный рейд', sector: 3, landmassId: 'amber', type: 'marketTown', gate: [510, 558], dock: [514, 521] },
  ...archipelagoSettlements,
];
const settlements = settlementSites.map((city) => ({ ...city, dock: coastalDocks[city.id] ?? city.dock }));

const mainlandRoads = authored.roads.flatMap((road): Road[] => {
  const from = settlements.find(({ id }) => id === road.from);
  const to = settlements.find(({ id }) => id === road.to);
  if (!from || !to || from.landmassId !== to.landmassId) return [];
  return [from.landmassId === 'east' ? { ...road, centerline: road.centerline.map(relocateEasternPoint) } : road];
});

const easternRiverIds = new Set(['S2', 'S3', 'S4']);
const tributaries = authored.water.tributaries.map((river) => easternRiverIds.has(river.id) ? {
  ...river, centerline: river.centerline.map(relocateEasternPoint),
  bridge: { ...river.bridge, center: relocateEasternPoint(river.bridge.center) },
  ford: { ...river.ford, center: relocateEasternPoint(river.ford.center) },
} : river);

const settlementGates = new Map(settlements.map(({ id, gate }) => [id, gate]));
const roadAnchors: readonly Road[] = [...mainlandRoads, {
  id: 'R31', from: 'P25', to: 'P26', width: 3, costPerStep: 0.7, centerline: [[522, 305], [546, 312], [570, 320]],
}, ...archipelagoRoads.map(([from, to, via], index) => ({
  id: `R${index + 32}`, from, to, width: 3.2, costPerStep: 0.7, centerline: [settlementGates.get(from)!, ...via, settlementGates.get(to)!],
}))];

let mappedRoads = roadAnchors;

export const atlas = {
  ...authored,
  coordinates: { ...authored.coordinates, dimensions: worldDimensions },
  provinceRule: {
    ...authored.provinceRule,
    clipping: 'Границы проходят по ближайшим городским воротам на том же материке или острове и заканчиваются на побережье.',
  },
  provinces: settlements.map((province): Province => ({
    ...province,
    unclippedLandCell: provinceLandCell(province.gate, settlements
      .filter(({ landmassId }) => landmassId === province.landmassId).map(({ gate }) => gate)),
  })),
  get roads() { return mappedRoads; },
  water: {
    tradeEntrances: shippingExits.map((point, index) => ({ id: index + 1, point })),
    tradeEntranceNoParkingRadius: authored.water.tradeEntranceNoParkingRadius,
    tributaries,
  },
};

export function startingRealmProvinces(factionId: number): readonly string[] {
  const faction = atlas.factions.find(({ id }) => id === factionId);
  if (!faction) return [];
  const holdings = [...faction.startIfActive];
  const extra = factionId === 2 || factionId === 5 || factionId === 6 ? ['hamlet', 'marketTown'] : ['hamlet'];
  const home = onEasternMainland(factionId) ? 'east' : 'west';
  for (const kind of extra) {
    const province = atlas.provinces.find(({ sector, type, id, landmassId }) =>
      sector === factionId && type === kind && landmassId === home && id !== imperialCapitalId);
    if (province) holdings.push(province.id);
  }
  return holdings;
}
export const tributaryWidth = 4;
export const riverMouths = buildRiverMouths(tributaries, tributaryWidth);
export const lakeShoalWidth = 5;
export const willowBridge = atlas.water.tributaries[0].bridge.center;
export const willowFord = atlas.water.tributaries[0].ford.center;

// The atlas supplies landmark positions and centerlines. These prototype
// outlines complete the common terrain without changing those positions.
export const willowThickets: readonly (readonly Point[])[] = [
  [[370, 77], [382, 73], [389, 79], [390, 91], [382, 100], [372, 96], [368, 86]],
  [[376, 110], [381, 112], [383, 119], [378, 126], [370, 124], [368, 118]],
];

export interface BattleWindow {
  origin: Point;
  size: Point;
}

function clamp(value: number, lower: number, upper: number): number {
  return Math.min(upper, Math.max(lower, value));
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function interpolate(a: Point, b: Point, fraction: number): Point {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

function unitVector(from: Point, to: Point): Point {
  const length = distance(from, to);
  return [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
}

function offset(point: Point, direction: Point, length: number): Point {
  return [point[0] + direction[0] * length, point[1] + direction[1] * length];
}

function normal(direction: Point): Point {
  return [-direction[1], direction[0]];
}

export function battleWindow(center: Point, sizeIndex = 0): BattleWindow {
  const size = atlas.coordinates.windowSizes[sizeIndex];
  if (!size) throw new RangeError(`Unknown battle window size ${sizeIndex}`);
  const [width, height] = atlas.coordinates.dimensions;
  return {
    origin: [clamp(center[0] - size[0] / 2, 0, width - size[0]), clamp(center[1] - size[1] / 2, 0, height - size[1])],
    size,
  };
}

export function worldToTactical(world: Point, window: BattleWindow): Point {
  const scale = atlas.coordinates.tacticalUnitsPerStep;
  return [(world[0] - window.origin[0]) * scale, (world[1] - window.origin[1]) * scale];
}

export function tacticalToWorld(tactical: Point, window: BattleWindow): Point {
  const scale = atlas.coordinates.tacticalUnitsPerStep;
  return [window.origin[0] + tactical[0] / scale, window.origin[1] + tactical[1] / scale];
}

export function clipLineToWindow(start: Point, end: Point, window: BattleWindow): readonly [Point, Point] | null {
  let first = 0;
  let last = 1;
  for (const axis of [0, 1] as const) {
    const delta = end[axis] - start[axis];
    const min = window.origin[axis];
    const max = min + window.size[axis];
    if (delta === 0) {
      if (start[axis] < min || start[axis] > max) return null;
      continue;
    }
    const a = (min - start[axis]) / delta;
    const b = (max - start[axis]) / delta;
    first = Math.max(first, Math.min(a, b));
    last = Math.min(last, Math.max(a, b));
    if (first > last) return null;
  }
  return [interpolate(start, end, first), interpolate(start, end, last)];
}

export function clipPolygonToWindow(ring: readonly Point[], window: BattleWindow): Point[] {
  let clipped = [...ring];
  for (const axis of [0, 1] as const) {
    for (const sign of [1, -1]) {
      const boundary = window.origin[axis] + (sign < 0 ? window.size[axis] : 0);
      const input = clipped;
      clipped = [];
      for (let i = 0; i < input.length; i++) {
        const a = input[(i + input.length - 1) % input.length];
        const b = input[i];
        const aInside = sign * (a[axis] - boundary) >= 0;
        const bInside = sign * (b[axis] - boundary) >= 0;
        if (aInside !== bInside) {
          const cross = interpolate(a, b, (boundary - a[axis]) / (b[axis] - a[axis]));
          clipped.push(axis === 0 ? [boundary, cross[1]] : [cross[0], boundary]);
        }
        if (bInside) clipped.push(b);
      }
    }
  }
  return clipped;
}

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

function distanceToSegmentSquared(point: Point, start: Point, end: Point): number {
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const lengthSquared = dx * dx + dz * dz;
  const projection = lengthSquared === 0 ? 0
    : clamp(((point[0] - start[0]) * dx + (point[1] - start[1]) * dz) / lengthSquared, 0, 1);
  return (point[0] - start[0] - projection * dx) ** 2 + (point[1] - start[1] - projection * dz) ** 2;
}

function contains(ring: readonly Point[], point: Point): boolean {
  const [x, z] = point;
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (distanceToSegmentSquared(point, a, b) < 1e-14) return true;
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function polygon(ring: readonly Point[]) {
  const xs = ring.map((point) => point[0]);
  const zs = ring.map((point) => point[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  return (point: Point) => point[0] >= minX && point[0] <= maxX && point[1] >= minZ && point[1] <= maxZ && contains(ring, point);
}

function strip(centerline: readonly Point[], width: number) {
  const radius = width / 2;
  const segments = centerline.slice(1).map((b, i) => {
    const a = centerline[i];
    return {
      a, b,
      minX: Math.min(a[0], b[0]) - radius,
      maxX: Math.max(a[0], b[0]) + radius,
      minZ: Math.min(a[1], b[1]) - radius,
      maxZ: Math.max(a[1], b[1]) + radius,
    };
  });
  return (point: Point) => segments.some(({ a, b, minX, maxX, minZ, maxZ }) => (
    point[0] >= minX && point[0] <= maxX && point[1] >= minZ && point[1] <= maxZ && distanceToSegmentSquared(point, a, b) <= radius ** 2
  ));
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

export function previousDockForProvince(id: string): Point | undefined {
  return authored.provinces.find((province) => province.id === id)?.dock ?? undefined;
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

function landIndex(point: Point): number {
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
const roadBridges = new Map(tributaries.map(({ bridge }) =>
  [bridge.onRoad, crossings.find(({ center }) => center === bridge.center)!]));
mappedRoads = roadAnchors.map((road) => {
  const bridge = roadBridges.get(road.id);
  if (bridge) return alignBridgeRoad(road, bridge);
  if (fixedRoads.has(road.id)) return road;
  const landmass = landIndex(road.centerline[0]);
  const costAt = (point: Point) => landIndex(point) !== landmass || roadObstacles(point).some((area) => area.contains(point))
    || rockRegions(point).some((area) => area.contains(point)) ? Infinity : 1;
  const centerline = windRoadCenterline(road.centerline, { id: road.id, costAt, width: road.width, variation: 1.15 });
  return centerline ? { ...road, centerline } : road;
});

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

const worldWindow: BattleWindow = { origin: [0, 0], size: atlas.coordinates.dimensions };

function inWindow(point: Point, { origin, size }: BattleWindow): boolean {
  return point[0] >= origin[0] && point[0] <= origin[0] + size[0]
    && point[1] >= origin[1] && point[1] <= origin[1] + size[1];
}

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
