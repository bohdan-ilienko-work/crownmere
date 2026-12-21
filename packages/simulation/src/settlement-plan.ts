import { atlas, battleWindow, cityCourtyard, findTerrainRoute, imperialCapitalId, landscape, landCost, tacticalToWorld, terrainBlocksSight, worldContinentAt, worldForestAt } from './atlas';
import { createTacticalRelief } from './tactical-relief';
import { planTacticalCamp, tacticalCampBlocksSight, tacticalCampObstructs, whiteBraidCampCity } from './tactical-camp';
import type { BattleWindow, Point, Province } from './atlas';
import type { BattleSpec, BattleTerrain } from './battle';
import { cityDevelopment, cityMarketLevel, cityProjectName, cityUniqueDistrict, districtTypes, provinceSpecialty } from './realm-development';
import type { DistrictType, ProvinceCommodity } from './realm-development';
import type { RealmCity } from './realm-model';
import { fortifiedRing, ringContains, ringDistance, ringEdges } from './settlement-fortifications';
import type { SettlementWall, SettlementWallLayer, SettlementWallMaterial, SettlementWallRing, SettlementWallSegment } from './settlement-fortifications';
import { neighborhoodLayout } from './settlement-neighborhoods';
import { planSettlementPort } from './settlement-port';
import type { SettlementPort } from './settlement-port';

export type { SettlementWall, SettlementWallLayer, SettlementWallMaterial, SettlementWallRing, SettlementWallSegment } from './settlement-fortifications';
export type { SettlementPort } from './settlement-port';

export type SettlementProfile = 'coast' | 'river' | 'ridge' | 'vale';

export interface SettlementLane {
  centerline: readonly Point[];
  width: number;
}

export interface SettlementMarket {
  center: Point;
  outline: readonly Point[];
  entrance: Point;
  yard: readonly Point[];
  buildingIds: readonly string[];
  sections?: readonly (readonly Point[])[];
}

export interface SettlementDistrict extends SettlementMarket {
  kind: DistrictType;
  name: string;
  rank: number;
  paddocks?: readonly (readonly Point[])[];
  specialty?: ProvinceCommodity;
}

export interface SettlementNeighborhood extends SettlementMarket {
  style: 'rowhouses' | 'shops' | 'terraces';
}

export interface SettlementBuilding {
  id: string;
  kind: DistrictType | 'house' | 'hall' | 'tower' | 'market' | 'industry';
  footprint: readonly Point[];
  height: number;
  trim: number;
  role?: 'stable-barn' | 'stable-stalls' | 'stable-storage' | 'market-stall' | 'market-hall' | 'market-storage'
    | 'market-canopy' | 'market-frontage' | 'rowhouse' | 'street-shop' | 'court-house' | 'longhouse' | 'workyard' | 'annex'
    | ReturnType<typeof cityUniqueDistrict>['kind'];
}

export interface SettlementBastion {
  position: Point;
  radius: number;
  height: number;
  layerId?: SettlementWallLayer;
}

export interface SettlementSiegeEntry {
  id: string;
  kind: 'gate' | 'ladder';
  wall: SettlementWall;
  position: Point;
  outside: Point;
  inside: Point;
  openingWidth: number;
  approach: readonly Point[];
  strengthFactor?: number;
  elevation?: number;
  stationId?: string;
  wallId?: string;
}

export interface SettlementWallPosition {
  id: string;
  wall: SettlementWall;
  position: Point;
  access: Point;
  elevation: number;
  wallId?: string;
}

export interface SettlementSiege {
  entries: readonly SettlementSiegeEntry[];
  wallPositions: readonly SettlementWallPosition[];
  walls?: readonly SettlementWallSegment[];
}

export interface SettlementPlan {
  version: 1;
  cityId: string;
  level: number;
  profile: SettlementProfile;
  gate: Point;
  facing: Point;
  court: readonly Point[];
  objective: Point;
  openingWidth: number;
  lanes: SettlementLane[];
  districts: SettlementDistrict[];
  markets: SettlementMarket[];
  marketLevel?: number;
  unique?: ReturnType<typeof cityUniqueDistrict> & Partial<SettlementMarket>;
  port?: SettlementPort;
  neighborhoods?: readonly SettlementNeighborhood[];
  buildings: SettlementBuilding[];
  citadel: { origin: Point; tier: number; terraces: readonly (readonly Point[])[] };
  fortifications?: {
    rank: number;
    perimeter: readonly Point[];
    bastions: readonly SettlementBastion[];
    label: Point;
    layers?: readonly SettlementWallRing[];
  };
  siege?: SettlementSiege;
}

type Frame = (across: number, inward: number) => Point;
type Box = { minX: number; minY: number; maxX: number; maxY: number };

const places = new Map(atlas.provinces.map((province) => [province.id, province]));
const distance = (a: Point, b: Point) => {
  const x = a[0] - b[0];
  const y = a[1] - b[1];
  return Math.sqrt(x * x + y * y);
};
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const walls: readonly SettlementWall[] = ['front', 'right', 'back', 'left'];
const add = (point: Point, axis: Point, length: number): Point => [point[0] + axis[0] * length, point[1] + axis[1] * length];

export const settlementWallNames: Record<SettlementWallMaterial, string> = {
  palisade: 'Частокол', timber: 'Бревенчатая стена', stone: 'Каменная стена',
};

// Quarries can supply masonry earlier. Woodland towns keep their log rampart
// when the keep is rebuilt in stone. Neither conquest nor a new battle rerolls it.
export function settlementWallMaterial(cityId: string, level: number, walls: number, layer: SettlementWallLayer): SettlementWallMaterial {
  if (cityId === imperialCapitalId) return 'stone';
  const { commodity } = provinceSpecialty(cityId);
  if (layer === 'inner') return commodity === 'timber' && walls < 3 ? 'timber' : 'stone';
  if (commodity === 'stone' && (walls > 0 || level >= 3)) return 'stone';
  if (commodity === 'iron' && (walls >= 2 || level >= 5)) return 'stone';
  if (commodity !== 'timber' && walls >= 3 && level >= 6) return 'stone';
  if ((commodity === 'timber' && level >= 2) || walls > 0 || level >= 3) return 'timber';
  return 'palisade';
}

export function settlementWallHeight(level: number, rank: number, material: SettlementWallMaterial = 'stone'): number {
  const scale = 1 + (level - 1) * 0.065;
  const height = rank ? 1.52 + scale * 0.45 + rank * 0.43 : 1.87 * scale;
  return height * (material === 'palisade' ? 0.80 : material === 'timber' ? 0.93 : 1);
}

function boxOf(points: readonly Point[]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

function boxesOverlap(a: Box, b: Box, gap = 0): boolean {
  return a.minX <= b.maxX + gap && a.maxX + gap >= b.minX && a.minY <= b.maxY + gap && a.maxY + gap >= b.minY;
}

function cross([ax, ay]: Point, [bx, by]: Point, [px, py]: Point): number {
  return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
}

function inFootprint(point: Point, footprint: readonly Point[]): boolean {
  return footprint.every((vertex, index) => cross(vertex, footprint[(index + 1) % footprint.length], point) <= 1e-8);
}

function segmentCrosses(a: Point, b: Point, c: Point, d: Point): boolean {
  return Math.min(a[0], b[0]) <= Math.max(c[0], d[0]) && Math.max(a[0], b[0]) >= Math.min(c[0], d[0])
    && Math.min(a[1], b[1]) <= Math.max(c[1], d[1]) && Math.max(a[1], b[1]) >= Math.min(c[1], d[1])
    && cross(a, b, c) * cross(a, b, d) <= 0
    && cross(c, d, a) * cross(c, d, b) <= 0;
}

function segmentHits(a: Point, b: Point, footprint: readonly Point[]): boolean {
  return ringContains(a, footprint) || ringContains(b, footprint)
    || footprint.some((vertex, index) => segmentCrosses(a, b, vertex, footprint[(index + 1) % footprint.length]));
}

function outlinesCross(a: readonly Point[], b: readonly Point[]): boolean {
  return a.some((vertex, index) => b.some((other, edge) =>
    segmentCrosses(vertex, a[(index + 1) % a.length], other, b[(edge + 1) % b.length])));
}

function wardOutline(points: readonly Point[]): Point[] {
  const sorted = [...points].sort(([x, y], [a, b]) => x - a || y - b);
  const hull = (line: Point[]) => {
    const side: Point[] = [];
    for (const point of line) {
      while (side.length >= 2 && cross(side[side.length - 2], side[side.length - 1], point) <= 1e-8) side.pop();
      side.push(point);
    }
    return side.slice(0, -1);
  };
  return [...hull(sorted), ...hull(sorted.reverse())].reverse();
}

function closestOnSegment([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): Point {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? clamp(((x - ax) * dx + (y - ay) * dy) / length, 0, 1) : 0;
  return [ax + t * dx, ay + t * dy];
}

function lineDistance(point: Point, line: readonly Point[]): number {
  let nearest = Infinity;
  for (let index = 1; index < line.length; index++) {
    const start = line[index - 1];
    const end = line[index];
    const x = point[0] - start[0];
    const y = point[1] - start[1];
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const length = dx * dx + dy * dy;
    const fraction = length ? clamp((x * dx + y * dy) / length, 0, 1) : 0;
    const offsetX = x - dx * fraction;
    const offsetY = y - dy * fraction;
    nearest = Math.min(nearest, offsetX * offsetX + offsetY * offsetY);
  }
  return Math.sqrt(nearest);
}

function dryLine(line: readonly Point[], halfWidth = 0): boolean {
  return line.slice(1).every((end, index) => {
    const [ax, ay] = line[index];
    const dx = end[0] - ax;
    const dy = end[1] - ay;
    const length = Math.hypot(dx, dy);
    if (!length) return Number.isFinite(landCost(end));
    const samples = Math.ceil(length * 2);
    for (let step = 0; step <= samples; step++) {
      for (const margin of halfWidth ? [-halfWidth, 0, halfWidth] : [0]) {
        if (!Number.isFinite(landCost([ax + dx * step / samples - dy / length * margin,
          ay + dy * step / samples + dx / length * margin]))) return false;
      }
    }
    return true;
  });
}

function profileOf(place: Province): SettlementProfile {
  const { gate } = place;
  if (place.dock || Array.from({ length: 12 }, (_, index) => {
    const angle = index * Math.PI / 6;
    return [gate[0] + Math.cos(angle) * 15, gate[1] + Math.sin(angle) * 15] as Point;
  }).some((point) => !worldContinentAt(point))) return 'coast';
  if (atlas.water.tributaries.some(({ centerline }) => lineDistance(gate, centerline) < 28)
    || landscape.streams.some(({ centerline }) => lineDistance(gate, centerline) < 13)) return 'river';
  if (landscape.crags.some(({ ridgeline }) => lineDistance(gate, ridgeline.map(({ point }) => point)) < 36)) return 'ridge';
  return 'vale';
}

function sampleFootprint(at: Frame, across: number, inward: number, width: number, depth: number, accepts: (point: Point) => boolean): boolean {
  const columns = Math.max(2, Math.ceil(width * 2));
  const rows = Math.max(2, Math.ceil(depth * 2));
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
    if (!accepts(at(across + (column / columns - 0.5) * width, inward + (row / rows - 0.5) * depth))) return false;
  }
  return true;
}

function rectangle(at: Frame, across: number, inward: number, width: number, depth: number): Point[] {
  const x = width / 2;
  const y = depth / 2;
  return [at(across - x, inward - y), at(across + x, inward - y), at(across + x, inward + y), at(across - x, inward + y)];
}

function fortifiedSite(city: Pick<RealmCity, 'id' | 'development'>) {
  const place = places.get(city.id);
  if (!place) throw new RangeError(`Unknown settlement ${city.id}`);
  const { gate } = place;
  const { level, districts: ranks } = cityDevelopment(city);
  const serial = Number.parseInt(city.id.slice(1), 10);
  const authoredCourt = cityCourtyard(place);
  const rear: Point = [(authoredCourt[2][0] + authoredCourt[3][0]) / 2, (authoredCourt[2][1] + authoredCourt[3][1]) / 2];
  const length = distance(gate, rear);
  const facing: Point = [(rear[0] - gate[0]) / length, (rear[1] - gate[1]) / length];
  const at: Frame = (across, inward) => [gate[0] + facing[0] * inward - facing[1] * across, gate[1] + facing[1] * inward + facing[0] * across];
  const wallRank = ranks.walls ?? 0;
  const tier = clamp(Math.ceil((level + Number(wallRank >= 2)) / 2), 1, 3);
  const growth = Math.max(0, level - 2);
  const imperial = city.id === imperialCapitalId;
  const width = Math.max(12 + level * 0.75, 11 + growth * (imperial ? 4.65 : 2.55) + wallRank * 1.81);
  const depth = Math.max(11 + level * 0.7, 9 + growth * (imperial ? 3.18 : 2.12) + wallRank * 1.6);
  const priorWidth = 11 + growth * (imperial ? 3.56 : 2.1) + wallRank * 1.65;
  const priorDepth = 9 + growth * (imperial ? 2.7 : 1.8) + wallRank * 1.55;
  const options = [...(imperial && level >= 5 ? [[width + 4.5, depth + 1.75], [width + 4.5, depth], [width + 2.2, depth]] : []),
    [width, depth], [width * 0.88, depth], [width, depth * 0.84], [width * 0.86, depth * 0.82],
    [priorWidth, priorDepth], [priorWidth * 0.88, priorDepth], [priorWidth, priorDepth * 0.84], [priorWidth * 0.86, priorDepth * 0.82],
    [width * 0.76, depth * 0.73], [width * 0.67, depth * 0.67], [width * 0.62, depth * 0.57], [11, 11], [11, 9]];
  const frame = battleWindow(gate);
  const dry = (point: Point) => Number.isFinite(landCost(point, { window: frame, cityId: city.id, gateOpen: true }));
  const hallWidth = 3.2 + tier * 1.42 + level * 0.4;
  const hallDepth = 2.8 + tier * 0.92 + level * 0.33;
  const hallHeight = 2.4 + tier * 1.25 + level * 0.55;
  const ringIsDry = (ring: readonly Point[]) => ring.every((vertex, index) => {
    const end = ring[(index + 1) % ring.length];
    const samples = Math.ceil(distance(vertex, end) * 3);
    for (let step = 0; step <= samples; step++) {
      const progress = step / samples;
      if (!dry([vertex[0] + (end[0] - vertex[0]) * progress, vertex[1] + (end[1] - vertex[1]) * progress])) return false;
    }
    return true;
  });
  // A diagonal segment can cross a thin strip of water between the dry
  // samples of a rectangular lot. Try a smaller ward before giving up.
  let courtWidth = 11;
  let courtDepth = 9;
  let outer: Point[] | undefined;
  for (const [span, length] of options) {
    if (span < 11 || length < 9 || !sampleFootprint(at, 0, length / 2, span, length, dry)) continue;
    const ring = [1, 0.72, 0.4].map((detail) => fortifiedRing(at, span / 2, 0, length, serial, detail)).find(ringIsDry);
    if (!ring) continue;
    courtWidth = span;
    courtDepth = length;
    outer = ring;
    break;
  }
  const court = rectangle(at, 0, courtDepth / 2, courtWidth, courtDepth);
  const outerMaterial = settlementWallMaterial(city.id, level, wallRank, 'outer');
  const wallElevation = settlementWallHeight(level, wallRank, outerMaterial);
  const layers: SettlementWallRing[] = outer ? [{ id: 'outer', material: outerMaterial, perimeter: outer, height: wallElevation }] : [];
  const innerFront = Math.max(5.5, courtDepth * 0.4);
  const innerBack = courtDepth - 3.55;
  const innerHalf = Math.min(courtWidth * (imperial ? 0.195 : 0.31), courtWidth / 2 - 3.65);
  const innerObjectiveDepth = innerFront + 2.05;
  const enclosedHallDepth = Math.min(hallDepth, innerBack - innerObjectiveDepth - 2.6);
  const enclosedHallWidth = Math.min(hallWidth, innerHalf * 2 - 2.85);
  const inner = outer && level >= 5 && wallRank >= 2 && innerHalf >= 4.65 && enclosedHallDepth >= 2.2
    ? fortifiedRing(at, innerHalf, innerFront, innerBack, serial + 17, 0.75) : undefined;
  const innerKeepCenter = innerBack - 1.15 - enclosedHallDepth / 2;
  const enclosure = inner && outer && ringIsDry(inner) && inner.every((vertex) => ringContains(vertex, outer) && ringDistance(vertex, outer) >= 2.65)
    && rectangle(at, 0, innerKeepCenter, enclosedHallWidth, enclosedHallDepth).every((point) =>
      dry(point) && ringContains(point, inner) && ringDistance(point, inner) >= 0.72) ? inner : undefined;
  if (enclosure) {
    const material = settlementWallMaterial(city.id, level, wallRank, 'inner');
    layers.push({ id: 'inner', material, perimeter: enclosure, height: settlementWallHeight(level, wallRank, material) + 0.95 });
  }
  // The keep owns the rear of the innermost ward. Reserve it and a clear
  // approach before laying out any streets, even in a small coastal fort.
  const keepWidth = enclosure ? enclosedHallWidth : Math.min(hallWidth, courtWidth * 0.54);
  const keepDepth = enclosure ? enclosedHallDepth : Math.min(hallDepth, Math.max(2.4, courtDepth - 8.35));
  const keepCenter = enclosure ? innerKeepCenter : courtDepth - 1.15 - keepDepth / 2;
  const squareLimit = keepCenter - keepDepth / 2 - 1.2;
  const objectiveDepth = enclosure ? innerObjectiveDepth : Math.min(squareLimit, Math.max(5, courtDepth * 0.49));
  return { place, gate, level, ranks, serial, facing, at, wallRank, tier, imperial, dry, keepWidth, keepDepth,
    hallHeight, courtWidth, courtDepth, court, outer, wallElevation, layers, innerFront, objectiveDepth, keepCenter, enclosure };
}

// This is also the strategic miniature's test. Do not generate any of the
// streets, docks, houses or tactical navigation to look up the second wall.
export function settlementHasInnerWall(city: Pick<RealmCity, 'id' | 'development'>): boolean {
  const { level, districts } = cityDevelopment(city);
  return level >= 5 && (districts.walls ?? 0) >= 2 && !!fortifiedSite(city).enclosure;
}

export function planSettlement(city: Pick<RealmCity, 'id' | 'development'>): SettlementPlan {
  const { place, gate, level, ranks, serial, facing, at, wallRank, tier, imperial, dry, keepWidth, keepDepth,
    hallHeight, courtWidth, courtDepth, court, outer, wallElevation, layers, innerFront, objectiveDepth, keepCenter, enclosure } = fortifiedSite(city);
  const profile = profileOf(place);
  const parcel = (across: number, inward: number, angle: number, frame: Frame = at): Frame => {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    return (x, y) => frame(across + x * cosine - y * sine, inward + x * sine + y * cosine);
  };
  const harbor = planSettlementPort(place, city, court);
  const harborObstacles = harbor?.obstacles ?? [];
  const marketLevel = cityMarketLevel(city);
  const unique = cityUniqueDistrict(city);
  const buildable = (point: Point) => dry(point) && !harborObstacles.some((footprint) => ringContains(point, footprint));
  const objective = at(0, objectiveDepth);
  const perimeter: Box = { minX: -courtWidth / 2, minY: 0, maxX: courtWidth / 2, maxY: courtDepth };
  const innerTown = level >= 4 && courtWidth >= 13.5 && courtDepth >= 12;
  const openingWidth = tier >= 2 && dryLine([at(0, -1.5), at(0, 2)], 1.25) ? 2.5 : 2;
  const lanes: SettlementLane[] = [];
  if (harbor?.lane && dryLine(harbor.lane.centerline, harbor.lane.width / 2)) lanes.push(harbor.lane);
  const outerSquare = enclosure ? at(0, innerFront - 2.25) : objective;
  const avenue = [at(0, -7), gate, outerSquare];
  if (dryLine(avenue, 1)) lanes.push({ centerline: avenue, width: 2 });
  else lanes.push({ centerline: [gate, outerSquare], width: 1.8 });
  const roads = atlas.roads.filter(({ centerline }) => lineDistance(gate, centerline) <= 46);
  for (const side of [-1, 1]) {
    if (level >= 3) {
      const gap = Math.min(innerTown ? imperial ? 3.1 : 3.65 : 4.5, courtWidth / 2 - 1.4) * side;
      const end = enclosure ? innerFront - 2.5 : Math.min(objectiveDepth + 0.7, keepCenter - keepDepth / 2 - 1);
      const line = [at(0, 1), at(gap * 0.83, 2.8), at(gap, end), outerSquare];
      if (dryLine(line, 0.8)) lanes.push({ centerline: line, width: 1.6 });
    }
    const corner = (courtWidth / 2 + 5.5) * side;
    const line = [at(0, -5.5), at(corner * 0.7, -5 - (serial + side) % 4),
      at(corner, 2), at(corner * (profile === 'coast' ? 0.84 : 1.18), courtDepth + 7)];
    if (dryLine(line, 1)) lanes.push({ centerline: line, width: 1.8 });
  }
  const buildings: SettlementBuilding[] = [];
  const districts: SettlementDistrict[] = [];
  const markets: SettlementMarket[] = [];
  const neighborhoods: SettlementNeighborhood[] = [];
  const siegeClearance: SettlementLane[] = [];
  const occupied: Box[] = [];
  const parade: Box = { minX: -4.02, minY: 0, maxX: 4.02, maxY: objectiveDepth + 1.5 };
  const nearby = atlas.provinces.filter(({ id, gate: pin }) => id !== city.id && distance(gate, pin) < 60);
  const sides = serial % 2 ? [-1, 1] : [1, -1];
  const centerlineOffsets = profile === 'coast' ? [10, 15, 21, 28, 35] : [10, 16, 23, 30, 36];
  const depths = profile === 'ridge' ? [12, 20, -7, 29, -15, 4]
    : profile === 'river' ? [12, -8, 20, 3, 28, -15]
      : profile === 'coast' ? [4, 12, 18, -9, 25, -18] : [12, -7, 5, 21, -16, 29];
  const lots: Point[] = centerlineOffsets.flatMap((offset) => depths.flatMap((depth) => sides.map((side): Point => [
    side * (offset + ((serial + Math.floor(depth)) % 5) * 0.42), depth,
  ])));
  const compactLots: Point[] = [];
  for (let inward = -42; inward <= 44; inward += 2) {
    for (let across = -46; across <= 46; across += 2) {
      if (inward < 0 && Math.abs(across) < 4) continue;
      compactLots.push([across, inward]);
    }
  }
  compactLots.sort(([ax, ay], [bx, by]) => Math.hypot(ax, ay) - Math.hypot(bx, by));
  const insideLots = compactLots.filter(([across, inward]) => Math.abs(across) < courtWidth / 2 - 1
    && inward > 3 && inward < courtDepth - 1)
    .sort(([ax, ay], [bx, by]) => Math.abs(ay - objectiveDepth) - Math.abs(by - objectiveDepth) || Math.abs(bx) - Math.abs(ax));
  function freeLot(across: number, inward: number, width: number, depth: number, gap = 1.05, inside = false, rotation = 0): Box | undefined {
    const center = at(across, inward);
    if ((inward < -2 && inward > -15 && Math.abs(across) <= 1.8 + width / 2)
      || nearby.some(({ gate: pin }) => distance(center, pin) < 11)) return undefined;
    const lot = parcel(across, inward, rotation);
    const bounds = rotation ? boxOf(rectangle(parcel(across, inward, rotation, (x, y) => [x, y]), 0, 0, width, depth))
      : { minX: across - width / 2, minY: inward - depth / 2, maxX: across + width / 2, maxY: inward + depth / 2 };
    if (inside) {
      const verge = 1.08;
      if (bounds.minX < perimeter.minX + verge || bounds.maxX > perimeter.maxX - verge || bounds.minY < verge
        || bounds.maxY > perimeter.maxY - verge || boxesOverlap(bounds, parade, 0.26)) return undefined;
    } else if (boxesOverlap(bounds, perimeter, gap)) return undefined;
    if (occupied.some((other) => boxesOverlap(bounds, other, gap))) return undefined;
    const margin = 0.32;
    if (inside && outer) {
      const verge = rectangle(lot, 0, 0, width + 1.76, depth + 1.76);
      if (!verge.every((point) => ringContains(point, outer)) || outlinesCross(verge, outer)) return undefined;
    }
    if (inside && enclosure) {
      const verge = rectangle(lot, 0, 0, width + 2.08, depth + 2.08);
      if (verge.some((point) => ringContains(point, enclosure)) || enclosure.some((vertex) => inFootprint(vertex, verge))
        || outlinesCross(verge, enclosure)) return undefined;
    }
    if (harborObstacles.length) {
      const verge = rectangle(lot, 0, 0, width + 0.8, depth + 0.8);
      if (harborObstacles.some((obstacle) => outlinesCross(verge, obstacle)
        || verge.some((point) => ringContains(point, obstacle)) || obstacle.some((point) => inFootprint(point, verge)))) return undefined;
    }
    const radius = Math.hypot(width / 2 + margin, depth / 2 + margin);
    const near = ({ centerline, width }: SettlementLane) => lineDistance(center, centerline) <= radius + width / 2 + 0.55;
    const localRoads = inside ? [] : roads.filter(near);
    const localLanes = lanes.filter(near);
    const localEntrances = siegeClearance.filter(near);
    const freeGround = (point: Point) =>
      buildable(point)
      && localRoads.every(({ width: roadWidth, centerline }) => lineDistance(point, centerline) > roadWidth / 2 + 0.4)
      && localLanes.every(({ width: laneWidth, centerline }) => lineDistance(point, centerline) > laneWidth / 2 + 0.5)
      && localEntrances.every(({ width: wayWidth, centerline }) => lineDistance(point, centerline) > wayWidth / 2 + 0.55);
    const legal = freeGround(center) && rectangle(lot, 0, 0, width + margin * 2, depth + margin * 2).every(freeGround)
      && sampleFootprint(lot, 0, 0, width + margin * 2, depth + margin * 2, freeGround);
    return legal ? bounds : undefined;
  }

  function addBuilding(kind: SettlementBuilding['kind'], across: number, inward: number, width: number, depth: number,
    height: number, role?: SettlementBuilding['role'], frame: Frame = at) {
    const footprint = rectangle(frame, across, inward, width, depth);
    const trim = (serial + buildings.length * 5) % 6;
    const building = { id: `${city.id}-${kind}-${buildings.length}`, kind, footprint, height, trim, ...(role ? { role } : {}) };
    buildings.push(building);
    return { center: frame(across, inward), across, inward, footprint, building };
  }

  function placeBuilding(kind: SettlementBuilding['kind'], candidates: readonly Point[], width: number, depth: number, height: number,
    gap?: number, inside = false) {
    for (const [across, inward] of candidates) {
      const bounds = freeLot(across, inward, width, depth, gap, inside);
      if (!bounds) continue;
      occupied.push(bounds);
      return addBuilding(kind, across, inward, width, depth, height);
    }
  }

  function placeBlock(kind: DistrictType | 'market' | 'industry', rank: number, candidates: readonly Point[], largest: number,
    inside = false): (SettlementMarket & { paddocks?: readonly (readonly Point[])[] }) | undefined {
    const stable = kind === 'stables';
    const market = kind === 'market';
    const industry = kind === 'industry';
    const standardWidth = market ? 1.86 + rank * 0.13 : stable ? 2.7 + rank * 0.22 : industry ? 2.6 : kind === 'workshop' ? 2.45 : 2.2;
    const standardDepth = market ? 1.48 : kind === 'works' || stable || industry ? 2.25 : 1.85;
    for (const scale of [1, 0.8, 0.63, 0.49, 0.42, 0.38].filter((size) => size <= largest)) {
      const count = market ? rank === 1 ? scale >= 0.8 ? 5 : 3 : rank === 2 ? 8 : scale >= 0.8 ? 12 : 10
        : rank === 1 ? 3 : rank === 2 ? 5 : industry ? 8 : 6;
      const rows = Math.ceil(count / 2);
      const houseWidth = standardWidth * scale;
      const houseDepth = standardDepth * scale;
      const courtGap = Math.max(1.22, (market ? 3.8 : stable ? 2.85 : 2.15) * scale);
      const separation = Math.max(0.26, 0.56 * scale);
      const margin = 0.27;
      const width = houseWidth * 2 + courtGap + margin * 2;
      const apron = (stable ? 2.1 + rank * 0.25 : market ? 2.25 + rank * 0.32 : industry ? 1.8 : 0) * scale;
      const barnExtension = stable ? (scale >= 0.63 ? 1.45 + rank * 0.27 : 0.7) * scale : 0;
      const hallExtension = market && rank >= 2 ? 0.85 * scale : 0;
      const depth = houseDepth * rows + separation * (rows - 1) + margin * 2 + apron + barnExtension + hallExtension;
      let sites = inside || scale >= 0.8 ? candidates : [...candidates, ...compactLots];
      if (inside && (stable || market)) {
        const wallSide = Math.max(0, courtWidth / 2 - width / 2 - 1.24);
        const front = depth / 2 + 1.27;
        const rear = courtDepth - depth / 2 - 1.27;
        const order = market ? [...sides].reverse() : sides;
        const wingSites = order.flatMap((sign) => [0.51, 0.65, 0.36, 0.8, 0.2, 1, 0]
          .map((progress): Point => [sign * wallSide, front + (rear - front) * progress]));
        sites = [...wingSites, ...sites];
      }
      for (const [across, inward] of sites) {
        const bounds = freeLot(across, inward, width, depth, scale > 0.63 ? 1.05 : 0.78, inside);
        if (!bounds) continue;
        occupied.push(bounds);
        const ids: string[] = [];
        for (let index = 0; index < count; index++) {
          const side = index % 2 === 0 ? sides[0] : sides[1];
          const row = Math.floor(index / 2);
          const x = across + side * (courtGap + houseWidth) / 2;
          const extension = stable && index === 0 ? barnExtension : market && index === 0 ? hallExtension : 0;
          const y = inward + depth / 2 - margin - houseDepth / 2 - row * (houseDepth + separation)
            - barnExtension - hallExtension + extension / 2;
          const role = stable ? (index === 0 ? 'stable-barn' : index % 4 === 3 ? 'stable-storage' : 'stable-stalls')
            : market ? (rank >= 2 && index === 0 ? 'market-hall' : rank >= 2 && index === 1 ? 'market-storage'
              : rank >= 2 && index === 2 ? 'market-canopy' : rank >= 3 && index === count - 1 ? 'market-frontage' : 'market-stall')
              : industry ? index === 0 ? unique.kind : 'workyard' : undefined;
          const height = market ? role === 'market-stall' ? 1.12 + (index % 2) * 0.22 : 1.7 + 0.35 * scale
            : (index === 0 ? 1.55 + rank * 0.53 : 1.12 + rank * 0.27 + (index % 3) * 0.19) * (0.53 + 0.47 * scale);
          const stall = role === 'market-stall';
          const breadth = houseWidth * (stall ? 0.62 + (index % 3) * 0.105 : index > 1 ? 0.81 + (index % 3) * 0.08 : 1);
          const length = stall ? houseDepth * (0.63 + (index % 3) * 0.11) : houseDepth + extension;
          const shift = side * Math.min((houseWidth - breadth) / 3, 0.22) * (row % 2 === 0 ? 1 : -1);
          const offset = (houseDepth + extension - length) * ((index % 3) - 1) * 0.31;
          const rotation = (index > 1 ? ((serial + index * 2) % 5 - 2) * 0.063 : 0) * (inside ? 0.7 : 1);
          ids.push(addBuilding(kind, 0, 0, breadth, length, height, role, parcel(x + shift, y + offset, rotation)).building.id);
        }
        const front = inward - depth / 2;
        const paddocks = stable ? sides.map((sign) => rectangle(at, across + sign * (courtGap + houseWidth) / 2,
          front + margin + apron / 2, houseWidth, apron * 0.85)) : undefined;
        const sections = market ? sides.map((sign) => rectangle(at, across + sign * (courtGap + houseWidth) / 2,
          inward + apron / 2, houseWidth + margin, depth - apron - margin)) : undefined;
        const yard = [at(across - courtGap * 0.44, front), at(across + courtGap * 0.44, front),
          at(across + courtGap * 0.5, inward + depth * 0.15), at(across + courtGap * 0.43, inward + depth / 2),
          at(across - courtGap * 0.47, inward + depth / 2), at(across - courtGap * 0.5, inward + depth * 0.14)];
        return { center: at(across, inward), outline: rectangle(at, across, inward, width, depth),
          entrance: at(across, front), yard, buildingIds: ids,
          ...(paddocks ? { paddocks } : {}), ...(sections ? { sections } : {}) };
      }
    }
  }

  const hall = addBuilding('hall', 0, keepCenter, keepWidth, keepDepth, hallHeight);
  occupied.push({ minX: -keepWidth / 2, maxX: keepWidth / 2, minY: keepCenter - keepDepth / 2, maxY: keepCenter + keepDepth / 2 });
  const terraces: Point[][] = [];
  const keepRing = enclosure ?? outer ?? court;
  for (let layer = 0; layer < tier; layer++) {
    const margin = (tier - layer) * 0.78;
    const outline = rectangle(at, 0, keepCenter, keepWidth + margin * 2, keepDepth + margin * 2);
    if (outline.every((point) => ringContains(point, keepRing) && ringDistance(point, keepRing) >= 0.16 && buildable(point))
      && !outlinesCross(outline, keepRing)) {
      terraces.push(outline);
    }
  }
  const completed = districtTypes.filter((kind) => kind !== 'walls' && (ranks[kind] ?? 0) > 0);
  const trades = marketLevel > 0 && Boolean(place.type === 'marketTown' || place.dock || level >= 4 || marketLevel >= 2);
  const marketLots = place.dock
    ? [...lots].sort(([a, b], [x, y]) => distance(at(a, b), place.dock!) - distance(at(x, y), place.dock!))
    : [...lots].sort((a, b) => Math.abs(a[1] + 4) - Math.abs(b[1] + 4));
  const foundationCount = occupied.length;
  const keepBuildings = buildings.length;
  for (const largest of [1, 0.8, 0.63, 0.49, 0.42, 0.38]) {
    buildings.length = keepBuildings;
    occupied.length = foundationCount;
    districts.length = 0;
    markets.length = 0;
    if (completed.includes('stables')) {
      const rank = ranks.stables!;
      const stable = (innerTown ? placeBlock('stables', rank, insideLots, imperial ? 1 : largest, true) : undefined)
        ?? placeBlock('stables', rank, lots, largest);
      if (stable) districts.push({ ...stable, kind: 'stables', name: cityProjectName(city.id, { kind: 'district', district: 'stables' }), rank });
    }
    if (trades) {
      const rank = marketLevel;
      const plaza = (innerTown ? placeBlock('market', rank, insideLots, imperial ? 1 : largest, true) : undefined)
        ?? placeBlock('market', rank, marketLots, largest);
      if (plaza) markets.push(plaza);
    }
    for (const [index, kind] of completed.entries()) {
      if (kind === 'stables') continue;
      const rank = ranks[kind]!;
      const sign = sides[index % 2];
      const sorted = [...lots].sort((a, b) => Number(a[0] * sign < 0) - Number(b[0] * sign < 0));
      const inside = innerTown && (kind === 'barracks' || kind === 'forge');
      const district = (inside ? placeBlock(kind, rank, insideLots, largest, true) : undefined)
        ?? placeBlock(kind, rank, sorted, largest);
      if (district) districts.push({ ...district, kind, name: cityProjectName(city.id, { kind: 'district', district: kind }), rank,
        ...(kind === 'works' ? { specialty: provinceSpecialty(city.id).commodity } : {}) });
    }
    if (districts.length === completed.length && (!trades || markets.length)) break;
  }
  districts.sort((a, b) => districtTypes.indexOf(a.kind) - districtTypes.indexOf(b.kind));
  const industryAnchor = harbor?.shore ?? at(sides[0] * (courtWidth / 2 + 11), courtDepth * 0.75);
  const industry = unique.level ? placeBlock('industry', unique.level, [...lots, ...compactLots]
    .map((point) => ({ point, distance: distance(at(...point), industryAnchor) }))
    .sort((a, b) => a.distance - b.distance).map(({ point }) => point), 1) : undefined;
  function connectBlock(entrance: Point, maxGap = 17, approach = facing): SettlementLane | undefined {
    const apron = add(entrance, approach, -1.15);
    const connections = [...lanes, ...roads].flatMap(({ centerline }) =>
      centerline.slice(1).map((end, index) => closestOnSegment(apron, centerline[index], end)))
      .filter((point) => distance(apron, point) < maxGap).sort((a, b) => distance(apron, a) - distance(apron, b));
    const boundary = outer ?? court;
    const inside = ringContains(entrance, boundary);
    const towerBases = (planForBroaderTown?.fortifications?.bastions ?? []).map(({ position, radius }) => bastionOutline(position, radius));
    const footprints = [...(inside ? [] : [boundary]), ...(enclosure ? [enclosure] : []), ...harborObstacles,
      ...towerBases, ...buildings.map(({ footprint }) => footprint)];
    for (const connection of connections) {
      const bend = Math.min(1.7, distance(apron, connection) * 0.19);
      const middle = add(apron, add(connection, apron, -1), 0.52);
      const normal: Point = [-approach[1], approach[0]];
      for (const offset of bend > 0.42 ? [bend, -bend, 0] : [0]) {
        const link = offset ? [entrance, apron, add(middle, normal, offset), connection] : [entrance, apron, connection];
        if ((inside && !link.every((point) => ringContains(point, boundary))) || !dryLine(link, 0.47)) continue;
        if (link.slice(1).some((end, index) => {
          const start = link[index];
          return (inside && boundary.some((vertex, edge) => segmentCrosses(start, end, vertex, boundary[(edge + 1) % boundary.length])))
            || footprints.some((footprint) => segmentHits(start, end, footprint));
        })) continue;
        return { centerline: link, width: 0.94 };
      }
    }
  }
  let planForBroaderTown: SettlementPlan | undefined;
  for (const { entrance } of [...districts, ...markets, ...(industry ? [industry] : [])]) {
    const street = connectBlock(entrance);
    if (street) lanes.push(street);
  }
  if (tier >= 2 && !enclosure) {
    const towerLots: Point[] = sides.map((sign) => [sign * (keepWidth / 2 + 2.3), hall.inward - 1]);
    for (const site of towerLots.slice(0, tier - 1)) placeBuilding('tower', [site], 2.1, 2.1, 3.7 + tier * 0.8, 0.5, true);
  }
  if (level < 4) {
    for (let house = 0; house < 2 + level + serial % 3; house++) {
      placeBuilding('house', [...lots.slice(house * 3), ...lots.slice(0, house * 3)], 2.2 + (house % 3) * 0.3,
        2 + ((house + 1) % 3) * 0.27, 1.6 + ((serial + house) % 4) * 0.3);
    }
  }

  const towerRings = layers.length ? layers : [{ id: 'outer' as const, perimeter: court, height: wallElevation }];
  const bastions = wallRank ? towerRings.flatMap(({ id, perimeter: ring, height }) => ring.flatMap((position, index) => {
    if (wallRank < 3 && index % 2 !== 0 || (id === 'inner' && index % 2 !== 0)) return [];
    const largest = courtDepth <= 10.5 ? 0.94 : 0.83 + wallRank * 0.27;
    const radius = [largest, 0.8, 0.54].find((candidate) =>
      bastionOutline(position, candidate).every(buildable) && lanes.every(({ centerline, width }) =>
        lineDistance(position, centerline) >= candidate + width * 0.5 + 0.1)
      && buildings.every(({ footprint }) => !inFootprint(position, footprint) && ringDistance(position, footprint) >= candidate + 0.15));
    return radius ? [{ position, radius, height: height + 1.05 + wallRank * 0.21, layerId: id }] : [];
  })) : [];
  const fortifications = { rank: wallRank, perimeter: outer ?? court, bastions, label: at(-courtWidth * 0.31, 0),
    ...(layers.length ? { layers } : {}) };
  const plan: SettlementPlan = { version: 1, cityId: city.id, level, profile, gate, facing, court, objective, openingWidth,
    lanes, districts, markets, marketLevel, unique: { ...unique, ...industry }, ...(harbor ? { port: harbor } : {}), buildings, neighborhoods,
    citadel: { origin: hall.center, tier, terraces }, fortifications };
  planForBroaderTown = plan;
  plan.siege = settlementSiege(plan);
  for (const entry of plan.siege.entries) {
    if (entry.id !== 'gate-front' && entry.approach.length > 1) lanes.push({ centerline: entry.approach, width: 1.25 });
    siegeClearance.push({ centerline: [entry.outside, entry.position, entry.inside], width: Math.max(1.3, entry.openingWidth) });
  }
  for (const { position, access } of plan.siege.wallPositions) siegeClearance.push({ centerline: [position, access], width: 1.4 });
  if (level >= 4) {
    const population = imperial ? 8 : level >= 6 ? 5 : 3;
    for (let index = 0; index < population; index++) {
      const style: SettlementNeighborhood['style'] = (profile === 'coast' || profile === 'river') && index % 3 === 0 ? 'shops'
        : profile === 'ridge' || index % 3 === 2 ? 'terraces' : 'rowhouses';
      const inside = innerTown && index % 3 === 1;
      const block = (inside ? placeNeighborhood(style, insideLots, true) : undefined)
        ?? placeNeighborhood(style, [...lots, ...compactLots], false);
      if (block) neighborhoods.push(block);
    }
  }
  fillStreetFronts();
  hitShapes.delete(plan);
  return plan;

  function fillStreetFronts() {
    const approaches = roads.filter(({ from, to }) => from === city.id || to === city.id);
    const localStreets = lanes.filter(({ centerline }) => centerline.length >= 2 && centerline
      .some((point) => distance(point, gate) < courtWidth * 0.7 + 7));
    const streets = [...approaches, ...localStreets];
    const parcels = streets.flatMap(({ centerline, width }, streetIndex) => {
      return centerline.slice(1).flatMap((end, index) => {
        const start = centerline[index];
        const length = distance(start, end);
        const separation = streetIndex < approaches.length ? 4.65 : 5.6;
        const samples = Math.floor(length / separation);
        if (!samples) return [];
        const along: Point = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
        return Array.from({ length: samples }, (_, step) => {
          const progress = (step + 0.5) * length / samples;
          return { edge: add(start, along, progress), along, width, streetIndex, step };
        });
      });
    }).filter(({ edge }) => distance(edge, gate) >= 5.5 && distance(edge, gate) <= (imperial ? 44 : 33));
    parcels.sort((a, b) => distance(a.edge, gate) - distance(b.edge, gate) || a.streetIndex - b.streetIndex);
    const desired = level >= 4 ? level * (imperial ? 4 : 3) : level + 1;
    let placed = 0;
    for (const { edge, along, width: streetWidth, streetIndex, step } of parcels) {
      if (placed >= desired) break;
      const variant = (serial + streetIndex * 3 + step) % 7;
      const totalWidth = variant < 3 ? 5.2 + variant * 0.52 : 3.15 + (variant - 2) * 0.39;
      const totalDepth = variant < 3 ? 3.1 : 2.45 + variant * 0.095;
      for (const bank of sides) {
        const normal: Point = [-along[1] * bank, along[0] * bank];
        const center = add(edge, normal, streetWidth / 2 + totalDepth / 2 + (variant % 2 ? 0.97 : 1.24));
        const dx = center[0] - gate[0];
        const dy = center[1] - gate[1];
        const across = dy * facing[0] - dx * facing[1];
        const inward = dx * facing[0] + dy * facing[1];
        const rotation = Math.atan2(normal[0] * -facing[1] + normal[1] * facing[0], normal[0] * facing[0] + normal[1] * facing[1]);
        const plot = parcel(across, inward, -rotation);
        const doorway = plot(0, -totalDepth / 2 - 0.18);
        const inside = ringContains(center, outer ?? court);
        const bounds = freeLot(across, inward, totalWidth, totalDepth, 0.46, inside, -rotation);
        if (!bounds || !dryLine([doorway, edge], 0.43)
          || buildings.some(({ footprint }) => segmentHits(doorway, edge, footprint))
          || harborObstacles.some((footprint) => segmentHits(doorway, edge, footprint))) continue;
        occupied.push(bounds);
        const height = 1.45 + level * 0.31 + variant * 0.14;
        if (variant < 3) {
          const wing = totalWidth * (variant === 2 ? 0.38 : 0.29);
          const main = totalWidth - wing;
          const sign = variant % 2 ? -1 : 1;
          addBuilding('house', -sign * wing / 2, 0, main, totalDepth, height,
            variant === 0 ? 'street-shop' : 'longhouse', plot);
          addBuilding('house', sign * main / 2, variant === 1 ? 0.15 : 0.45, wing, totalDepth * 0.67,
            height * 0.68, 'annex', plot);
        } else {
          addBuilding('house', 0, 0, totalWidth, totalDepth, height,
            variant % 2 ? 'street-shop' : 'longhouse', plot);
        }
        lanes.push({ centerline: [edge, doorway], width: variant < 3 ? 0.94 : 0.78 });
        placed++;
      }
    }
  }

  function placeNeighborhood(style: SettlementNeighborhood['style'], sites: readonly Point[], inside: boolean): SettlementNeighborhood | undefined {
    const seen = new Set<string>();
    for (const scale of [1, 0.87, 0.74, 0.63, 0.54, 0.46]) {
      const desired = (imperial ? [12, 8, 10, 5, 10, 8, 5, 12] : [8, 5, 10, 8, 3])[neighborhoods.length];
      const count = Math.min(desired, scale >= 0.74 ? 12 : scale >= 0.54 ? 8 : 5);
      const seed = serial + neighborhoods.length * 5 + (style === 'shops' ? 1 : 0);
      const layout = neighborhoodLayout(seed, count);
      const plotWidth = (count > 8 ? 12.35 : 10.1) * scale;
      const plotDepth = 11.6 * scale;
      const ordered = sites.map((site) => ({ site, streetDistance: lotStreetDistance(site, plotDepth) }))
        .filter(({ streetDistance }) => streetDistance <= 18).sort((a, b) => a.streetDistance - b.streetDistance);
      for (const { site: [across, inward] } of ordered) {
        const key = `${across}:${inward}:${scale}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const angle = streetAngle(at(across, inward - plotDepth / 2));
        for (const rotation of [angle, -angle * 0.68, 0]) {
          const block = parcel(across, inward, rotation);
          const alleys = layout.alley.map(([x, y]) => block(x * scale, y * scale));
          const entrance = alleys[0];
          const frontage = alleys[1];
          const approach = add(frontage, entrance, -1);
          const length = distance(entrance, frontage);
          const alleyHeading: Point = [approach[0] / length, approach[1] / length];
          const footprint = freeLot(across, inward, plotWidth, plotDepth, 0.8, inside, rotation);
          if (!footprint) continue;
          const newBuildings = buildings.length;
          const ids: string[] = [];
          for (const [index, [x, y, width, depth, turn, connected]] of layout.homes.entries()) {
            const role = connected ?? (y < -2.6 && style === 'shops' ? 'street-shop'
              : width > 2.7 ? 'longhouse' : style === 'rowhouses' ? 'rowhouse' : 'court-house');
            const height = (1.6 + level * 0.23 + ((serial + index * 3) % 5) * 0.3)
              * (0.57 + 0.43 * scale) * (connected ? 0.64 : 1);
            const local = parcel(x * scale, y * scale, turn, block);
            ids.push(addBuilding('house', 0, 0, width * scale, depth * scale, height, role, local).building.id);
          }
          const street = connectBlock(entrance, 20, alleyHeading);
          if (!street) {
            buildings.length = newBuildings;
            continue;
          }
          occupied.push(footprint);
          lanes.push(street, { centerline: alleys, width: Math.max(0.68, 1.35 * scale) });
          const center = block(0, 0);
          const yard = layout.yard.map(([x, y]) => block(x * scale, y * scale));
          const shape = [...buildings.slice(newBuildings).flatMap(({ footprint }) => footprint), ...yard, entrance];
          const outline = wardOutline(shape.map((point) => add(point, add(point, center, -1), 0.045)));
          return { center, outline, entrance, yard, buildingIds: ids, style };
        }
      }
    }
  }

  function lotStreetDistance([across, inward]: Point, plotDepth: number): number {
    const frontage = at(across, inward - plotDepth / 2 - 1.15);
    return [...roads, ...lanes].reduce((minimum, { centerline }) => Math.min(minimum, lineDistance(frontage, centerline)), Infinity);
  }

  function streetAngle(entrance: Point): number {
    const streets = [...lanes, ...roads].flatMap(({ centerline }) =>
      centerline.slice(1).map((end, index) => ({ start: centerline[index], end })));
    let bestDistance = Infinity;
    let rotation = 0;
    for (const { start, end } of streets) {
      if (distance(start, end) < 0.45) continue;
      const gap = distance(entrance, closestOnSegment(entrance, start, end));
      if (gap >= bestDistance) continue;
      const [x, y] = add(end, start, -1);
      const forward = x * facing[0] + y * facing[1];
      const sideways = y * facing[0] - x * facing[1];
      rotation = Math.atan2(forward, sideways);
      if (rotation > Math.PI / 2) rotation -= Math.PI;
      if (rotation < -Math.PI / 2) rotation += Math.PI;
      bestDistance = gap;
    }
    const variation = ((serial + neighborhoods.length * 3) % 7 - 3) * 0.041;
    return clamp(rotation * 0.64 + variation, -0.39, 0.39);
  }
}

function bastionOutline([x, y]: Point, radius: number): Point[] {
  return Array.from({ length: 8 }, (_, index) => {
    const angle = -Math.PI * index / 4;
    return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
  });
}

const hitShapes = new WeakMap<SettlementPlan, { footprint: readonly Point[]; bounds: Box }[]>();

function settlementShapes(plan: SettlementPlan) {
  let shapes = hitShapes.get(plan);
  if (!shapes) {
    const towers = plan.fortifications?.bastions.map(({ position, radius }) => bastionOutline(position, radius)) ?? [];
    shapes = [...plan.buildings.map(({ footprint }) => footprint), ...towers, ...(plan.port?.obstacles ?? [])]
      .map((footprint) => ({ footprint, bounds: boxOf(footprint) }));
    hitShapes.set(plan, shapes);
  }
  return shapes;
}

export function settlementObstructs(plan: SettlementPlan, [x, y]: Point): boolean {
  return settlementShapes(plan).some(({ footprint, bounds }) => x >= bounds.minX && x <= bounds.maxX
    && y >= bounds.minY && y <= bounds.maxY && ringContains([x, y], footprint));
}

export function settlementBlocksSight(plan: SettlementPlan, from: Point, to: Point): boolean {
  const bounds = boxOf([from, to]);
  return settlementShapes(plan).some((shape) => boxesOverlap(bounds, shape.bounds) && segmentHits(from, to, shape.footprint));
}

function settlementSiege(plan: SettlementPlan): SettlementSiege {
  const frame = battleWindow(plan.gate);
  const rank = plan.fortifications?.rank ?? 0;
  const height = settlementWallHeight(plan.level, rank, settlementWallMaterial(plan.cityId, plan.level, rank, 'outer'));
  const layers = plan.fortifications?.layers ?? [{ id: 'outer', perimeter: plan.court, height }];
  const [outer, inner] = layers;
  const edges = layers.flatMap((layer) => ringEdges(layer, plan.facing));
  const solid = (point: Point) => !Number.isFinite(landCost(point, { window: frame, cityId: plan.cityId, gateOpen: true }))
    || settlementObstructs(plan, point);
  const across: Point = [-plan.facing[1], plan.facing[0]];
  const at: Frame = (side, inward) => add(add(plan.gate, across, side), plan.facing, inward);
  const [frontLeft, frontRight, backRight] = plan.court;
  const halfWidth = distance(frontLeft, frontRight) / 2;
  const courtDepth = distance(frontRight, backRight);
  type Zone = 'outside' | 'ward' | 'keep';
  const zoneAt = (point: Point): Zone => !ringContains(point, outer.perimeter) ? 'outside'
    : inner && ringContains(point, inner.perimeter) ? 'keep' : 'ward';
  const clearance: readonly Point[] = [[0, 0], [0.55, 0], [-0.55, 0], [0, 0.55], [0, -0.55]];
  const legalLine = (a: Point, b: Point, width: number, zone?: Zone) => {
    const length = distance(a, b);
    const steps = Math.max(1, Math.ceil(length * 3));
    const normal: Point = length > 0 ? [-(b[1] - a[1]) / length, (b[0] - a[0]) / length] : [1, 0];
    for (let step = 0; step <= steps; step++) {
      const progress = step / steps;
      const center: Point = [a[0] + (b[0] - a[0]) * progress, a[1] + (b[1] - a[1]) * progress];
      for (const offset of [-width, 0, width]) {
        const point = add(center, normal, offset);
        if (solid(point) || (zone && zoneAt(point) !== zone)) return false;
      }
    }
    return true;
  };
  const paths = (zone: Zone) => {
    const memo = new Map<string, number>();
    const costAt = (point: Point) => {
      const key = `${point[0]},${point[1]}`;
      const found = memo.get(key);
      if (found !== undefined) return found;
      const cost = clearance.every((offset) => {
        const probe = add(point, offset, 1);
        return !solid(probe) && zoneAt(probe) === zone;
      }) ? 1 : Infinity;
      memo.set(key, cost);
      return cost;
    };
    return (start: Point, end: Point) => {
      if (legalLine(start, end, 0.56, zone)) return [start, end];
      if (zone === 'outside') {
        const relative = add(end, plan.gate, -1);
        const side = relative[0] * across[0] + relative[1] * across[1] < 0 ? -1 : 1;
        const inward = relative[0] * plan.facing[0] + relative[1] * plan.facing[1];
        for (const verge of [2.4, 4.7, 7.3]) {
          const x = side * (halfWidth + verge);
          const via = inward > courtDepth + 0.8 ? [start, at(x, -verge), at(x, courtDepth + verge), end]
            : [start, at(x, -verge), end];
          if (via.slice(1).every((point, index) => legalLine(via[index], point, 0.56, zone))) return via;
        }
      }
      const bounds = boxOf([start, end, ...outer.perimeter]);
      const pad = zone === 'outside' ? 12 : 1;
      const origin: Point = [Math.max(frame.origin[0], bounds.minX - pad), Math.max(frame.origin[1], bounds.minY - pad)];
      const edgeX = Math.min(frame.origin[0] + frame.size[0], bounds.maxX + pad);
      const edgeY = Math.min(frame.origin[1] + frame.size[1], bounds.maxY + pad);
      const window = { origin, size: [edgeX - origin[0], edgeY - origin[1]] as Point };
      const route = findTerrainRoute(start, end, { window, costAt, minCost: 1, gridStep: zone === 'outside' ? 1.9 : 1.15, sampleSize: 0.42 });
      return route && route.cost <= distance(start, end) + (zone === 'outside' ? 35 : 21)
        && route.points.slice(1).every((point, index) => legalLine(route.points[index], point, 0.49, zone)) ? route.points : null;
    };
  };
  const routeIn = { outside: paths('outside'), ward: paths('ward'), keep: paths('keep') };
  const frontOutside = [-2.7, -2.05, -1.45].map((step) => add(plan.gate, plan.facing, step))
    .find((point) => !solid(point)) ?? add(plan.gate, plan.facing, -1.45);
  const frontStage = [-7.8, -6.2, -4.7, -3.4].map((step) => add(plan.gate, plan.facing, step))
    .find((point) => legalLine(point, frontOutside, 0.55, 'outside')) ?? frontOutside;
  const primary: SettlementSiegeEntry = { id: 'gate-front', kind: 'gate', wall: 'front', position: plan.gate,
    outside: frontOutside, inside: add(plan.gate, plan.facing, 1.7), openingWidth: plan.openingWidth,
    approach: distance(frontStage, frontOutside) > 0.01 ? [frontStage, frontOutside] : [frontOutside], strengthFactor: 1,
    ...(plan.fortifications?.layers ? { wallId: edges[0].id } : {}) };
  const entries = [primary];
  const wallPositions: SettlementWallPosition[] = [];
  const high = plan.level >= 4 && rank >= 2;
  const innerFront = inner && edges.find(({ layer, side }) => layer === 'inner' && side === 'front');
  let wardSquare = plan.objective;
  if (innerFront) {
    const offset = add(innerFront.from, plan.gate, -1);
    const start = at(0, offset[0] * plan.facing[0] + offset[1] * plan.facing[1]);
    wardSquare = add(start, plan.facing, -2.25);
    const inside = add(start, plan.facing, 1.25);
    const approach = routeIn.ward(primary.inside, wardSquare) ?? [wardSquare];
    entries.push({ id: 'gate-inner-front', kind: 'gate', wall: 'front', wallId: innerFront.id,
      position: start, outside: wardSquare, inside, openingWidth: 2.45, approach, strengthFactor: 0.91 });
    plan.lanes.push({ centerline: [wardSquare, start, plan.objective], width: 2.1 });
  }
  const layerZones = (layer: SettlementWallLayer): [Zone, Zone] => layer === 'outer' ? ['outside', 'ward'] : ['ward', 'keep'];
  const markStation = (edge: typeof edges[number], position: Point, id: string, linked?: SettlementSiegeEntry) => {
    const { inward, height: elevation, side: wall, layer } = edge;
    const [, zone] = layerZones(layer);
    const projected = add(position, inward, 0.88);
    for (const depth of [2.35, 1.85, 2.85]) {
      const access = add(position, inward, depth);
      if (!legalLine(projected, access, 0.43, zone)) continue;
      const street = routeIn[zone](access, layer === 'outer' ? wardSquare : plan.objective);
      if (!street) continue;
      wallPositions.push({ id, wall, position: projected, access, elevation,
        ...(plan.fortifications?.layers ? { wallId: edge.id } : {}) });
      plan.lanes.push({ centerline: street, width: 0.95 });
      if (linked) {
        linked.elevation = elevation;
        linked.stationId = id;
      }
      return true;
    }
    return false;
  };
  function positions(layer: SettlementWallLayer, wall: SettlementWall, fractions: readonly number[], compact = false) {
    return edges.filter((edge) => edge.layer === layer && edge.side === wall).sort((a, b) => b.length - a.length)
      .flatMap((edge) => {
        // Short spans may only have room between the gate and a corner.
        const margin = 1.56 / edge.length;
        const sites = compact && margin <= 0.5 ? [...fractions, margin, 0.5, 1 - margin] : fractions;
        return sites.map((fraction) => ({ edge, fraction,
          position: [edge.from[0] + (edge.to[0] - edge.from[0]) * fraction,
            edge.from[1] + (edge.to[1] - edge.from[1]) * fraction] as Point }));
      });
  }
  function addEntry(wall: SettlementWall, kind: SettlementSiegeEntry['kind'], layer: SettlementWallLayer, postern = false): boolean {
    const fractions = wall === 'left' ? [0.74, 0.63, 0.32, 0.21, 0.45, 0.55]
      : wall === 'right' ? [0.26, 0.37, 0.68, 0.79, 0.55, 0.45] : [0.25, 0.76, 0.37, 0.65, 0.13, 0.87];
    const [externalZone, internalZone] = layerZones(layer);
    const target = layer === 'outer' ? wardSquare : plan.objective;
    const stage = layer === 'outer' ? frontStage : wardSquare;
    for (const { edge, fraction, position } of positions(layer, wall, fractions, kind === 'ladder')) {
      if (edge.length * Math.min(fraction, 1 - fraction) < (kind === 'gate' ? 2.3 : 1.55)
        || entries.some((entry) => distance(position, entry.position) < (kind === 'gate' ? 4.1 : 3.15))) continue;
      const openingWidth = kind === 'gate' ? plan.level >= 6 ? 2.25 : 1.95 : 0;
      const outside = add(position, edge.inward, -1.95);
      const inside = add(position, edge.inward, 1.7);
      if (zoneAt(outside) !== externalZone || zoneAt(inside) !== internalZone
        || !legalLine(outside, inside, openingWidth ? openingWidth / 2 + 0.13 : 0.62)) continue;
      const entryStreet = routeIn[internalZone](inside, target);
      if (!entryStreet) continue;
      const approach = routeIn[externalZone](stage, outside);
      if (!approach) continue;
      const prefix = layer === 'inner' ? 'inner-' : '';
      const id = `${kind}-${prefix}${wall}${postern ? '-postern' : ''}`;
      const entry: SettlementSiegeEntry = { id, kind, wall, position, outside, inside, openingWidth, approach,
        ...(plan.fortifications?.layers ? { wallId: edge.id } : {}) };
      if (kind === 'gate') entry.strengthFactor = layer === 'inner' ? 0.84 : wall === 'back' ? 0.65 : 0.78;
      else if (!markStation(edge, position, `wall-${prefix}${wall}-ladder`, entry)) continue;
      entries.push(entry);
      plan.lanes.push({ centerline: entryStreet, width: 1.1 });
      return true;
    }
    return false;
  }
  if (high) {
    addEntry('left', 'gate', 'outer');
    addEntry('right', 'gate', 'outer');
    const mainGates = () => entries.filter(({ kind, id }) => kind === 'gate' && !id.includes('inner')).length;
    if (mainGates() < 3) addEntry('back', 'gate', 'outer');
    if (mainGates() < 2) addEntry('front', 'gate', 'outer', true);
  }
  if (plan.level >= 3 && rank > 0) {
    for (const side of ['left', 'right'] as const) addEntry(side, 'ladder', 'outer');
    if (!entries.some(({ kind }) => kind === 'ladder')) addEntry('back', 'ladder', 'outer') || addEntry('front', 'ladder', 'outer');
  } else addEntry('left', 'ladder', 'outer') || addEntry('right', 'ladder', 'outer') || addEntry('front', 'ladder', 'outer')
    || addEntry('back', 'ladder', 'outer');
  if (inner) {
    addEntry('left', 'gate', 'inner') || addEntry('right', 'gate', 'inner') || addEntry('back', 'gate', 'inner')
      || addEntry('front', 'gate', 'inner', true);
    addEntry('right', 'ladder', 'inner') || addEntry('left', 'ladder', 'inner') || addEntry('front', 'ladder', 'inner');
  }
  // Even a palisade needs accessible fighting platforms. Spread additional
  // posts along long curtains without putting a stair across a gateway.
  for (const { id: layer } of layers) for (const wall of walls) {
    const maximum = layer === 'outer' && rank > 0 ? 2 : 1;
    const prefix = `wall-${layer === 'inner' ? 'inner-' : ''}${wall}`;
    let count = wallPositions.filter(({ id }) => id.startsWith(prefix)).length;
    // On a narrow curtain a single guard can fit between a gate and a corner.
    const compact = count === 0;
    for (const { edge, fraction, position } of positions(layer, wall, [0.32, 0.68, 0.44, 0.55, 0.22, 0.78], compact)) {
      if (count >= maximum) break;
      if (edge.length * Math.min(fraction, 1 - fraction) < (compact ? 1.55 : 1.7)
        || entries.some((entry) => distance(position, entry.position) < entry.openingWidth / 2 + (compact ? 1.25 : 1.55))
        || wallPositions.some((post) => distance(position, post.position) < 5)) continue;
      if (markStation(edge, position, count ? `${prefix}-2` : prefix)) count++;
    }
  }
  return { entries, wallPositions,
    ...(plan.fortifications?.layers ? { walls: edges.map(({ id, from, to, layer, height, inward }) => ({ id, from, to, layer, height, inward })) } : {}) };
}

export function settlementLaneAt(plan: SettlementPlan, point: Point): boolean {
  if (distance(plan.gate, point) > 66) return false;
  return ringContains(point, plan.fortifications?.layers?.[0]?.perimeter ?? plan.court)
    || plan.lanes.some(({ centerline, width }) => lineDistance(point, centerline) <= width / 2)
    || plan.districts.some(({ yard, paddocks }) => (yard && inFootprint(point, yard))
      || paddocks?.some((paddock) => inFootprint(point, paddock)))
    || Boolean(plan.neighborhoods?.some(({ yard }) => inFootprint(point, yard)))
    || Boolean(plan.markets?.some(({ yard }) => inFootprint(point, yard)));
}

export function settlementElevation(plan: SettlementPlan, point: Point): number {
  const slope = plan.profile === 'ridge' ? 1.8 : plan.profile === 'river' ? 0.76 : plan.profile === 'coast' ? 0.63 : 1.1;
  const hill = clamp(1 - distance(plan.objective, point) / (20 + plan.citadel.tier * 2), 0, 1);
  const keep = clamp(1 - distance(plan.citadel.origin, point) / 16, 0, 1);
  const standard = hill * hill * slope + keep * keep * plan.citadel.tier * 0.36;
  if (!plan.fortifications?.layers?.length) return standard;
  const { radius, breadth, rise } = fortressHill(plan);
  const offset = add(point, plan.citadel.origin, -1);
  const depth = offset[0] * plan.facing[0] + offset[1] * plan.facing[1];
  const across = offset[1] * plan.facing[0] - offset[0] * plan.facing[1];
  const footing = clamp(1 - Math.hypot(depth / radius, across / breadth), 0, 1);
  return standard + rise * footing * footing * (3 - 2 * footing);
}

function fortressHill(plan: SettlementPlan) {
  const double = (plan.fortifications?.layers?.length ?? 0) > 1;
  const ridge = plan.profile === 'ridge';
  return {
    radius: (double ? 24 : 15) + (ridge ? 6 : 0),
    breadth: (double ? 18 : 12) + (ridge ? 1.5 : 0),
    rise: (double ? 3.8 : 0.45) + (ridge ? 0.95 : 0) + (plan.citadel.tier - 1) * 0.48,
  };
}

export function settlementElevationBounds(plan: SettlementPlan): Box {
  const [x, y] = plan.objective;
  const [keepX, keepY] = plan.citadel.origin;
  const radius = 20 + plan.citadel.tier * 2;
  const hill = plan.fortifications?.layers?.length ? fortressHill(plan) : undefined;
  const keepRadius = Math.max(16, hill?.radius ?? 0, hill?.breadth ?? 0);
  return {
    minX: Math.min(x - radius, keepX - keepRadius), minY: Math.min(y - radius, keepY - keepRadius),
    maxX: Math.max(x + radius, keepX + keepRadius), maxY: Math.max(y + radius, keepY + keepRadius),
  };
}

export function tacticalSettlementTerrain(field: BattleWindow,
  { cityId, gateOpen, settlement, naturalRelief, fieldCamp }: {
    cityId?: string; gateOpen?: boolean; settlement?: SettlementPlan; naturalRelief?: boolean; fieldCamp?: BattleSpec['fieldCamp'];
  } = {}): BattleTerrain {
  const world = (point: Point) => tacticalToWorld(point, field);
  const [minX, minY] = field.origin;
  const relief = naturalRelief ? createTacticalRelief({
    minX, minY, maxX: minX + field.size[0], maxY: minY + field.size[1],
  }, settlement && settlementElevationBounds(settlement), true) : undefined;
  const camp = fieldCamp ? planTacticalCamp(field, whiteBraidCampCity, fieldCamp === true ? 'original' : 'populated') : undefined;
  const landOptions = { window: field, cityId, gateOpen, bypassCourtyard: camp?.cityId };
  const elevationAt = (point: Point) => {
    const place = world(point);
    return (relief?.height(place) ?? 0) + (settlement ? settlementElevation(settlement, place) : 0);
  };
  return {
    costAt: (point) => {
      const place = world(point);
      if (settlement && settlementObstructs(settlement, place)) return Infinity;
      if (camp && tacticalCampObstructs(camp, place)) return Infinity;
      const cost = landCost(place, landOptions);
      return cost === 1.5 && settlement && settlementLaneAt(settlement, place) ? 1 : cost;
    },
    blocksSight: (from, to) => {
      const a = world(from);
      const b = world(to);
      return Boolean(settlement && settlementBlocksSight(settlement, a, b)) ||
        Boolean(camp && tacticalCampBlocksSight(camp, a, b)) || terrainBlocksSight(a, b);
    },
    forestAt: (point) => {
      const place = world(point);
      return worldForestAt(place) && !(settlement && settlementLaneAt(settlement, place));
    },
    ...(settlement || relief ? { elevationAt } : {}),
  };
}
