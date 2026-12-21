import { atlas, battleWindow, cityCourtyard, findTerrainRoute, imperialCapitalId, landscape, landCost, portLandingPoint, tacticalToWorld,
  terrainBlocksSight, worldContinentAt, worldForestAt } from './atlas';
import { createTacticalRelief } from './tactical-relief';
import { planTacticalCamp, tacticalCampBlocksSight, tacticalCampObstructs, whiteBraidCampCity } from './tactical-camp';
import type { BattleWindow, Point, Province } from './atlas';
import type { BattleSpec, BattleTerrain } from './battle';
import { cityDevelopment, cityMarketLevel, cityProjectName, cityUniqueDistrict, districtTypes, provinceSpecialty } from './realm-development';
import type { DistrictType, ProvinceCommodity } from './realm-development';
import type { RealmCity } from './realm-model';
import { fortifiedRing, ringContains, ringDistance, ringEdges, wallSectionSpans } from './settlement-fortifications';
import type { SettlementWall, SettlementWallLayer, SettlementWallMaterial, SettlementWallRing, SettlementWallSection, SettlementWallSegment } from './settlement-fortifications';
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

export interface SettlementCourtWard extends SettlementMarket {
  purpose: 'stores' | 'workyard' | 'homes' | 'garden' | 'guard';
  tier: number;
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
  id?: string;
  position: Point;
  radius: number;
  height: number;
  layerId?: SettlementWallLayer;
}

interface SettlementSiegeTower {
  id: string;
  position: Point;
  radius: number;
  height: number;
  layer: SettlementWallLayer;
  strength: number;
  damageResistance: number;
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
  sections?: readonly SettlementWallSection[];
  towers?: readonly SettlementSiegeTower[];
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
  wards?: readonly SettlementCourtWard[];
  musterGrounds?: readonly (readonly Point[])[];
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

const sectionMaterials = {
  palisade: { strength: 49, resistance: 0.04 },
  timber: { strength: 64, resistance: 0.14 },
  stone: { strength: 82, resistance: 0.28 },
};

export function settlementWallSectionStrength(material: SettlementWallMaterial, level: number, rank: number): number {
  return sectionMaterials[material].strength + rank * 3 + (level - 1) * 2;
}

export function settlementTowerStrength(material: SettlementWallMaterial, level: number, rank: number, layer?: SettlementWallLayer): number {
  return (material === 'stone' ? 100 : 76) + rank * 6 + level * 2 + (layer === 'inner' ? 8 : 0);
}

export function settlementGateStrengthFactor(id: string): number {
  if (id === 'gate-front') return 1;
  if (id === 'gate-inner-front') return 0.91;
  if (id.startsWith('gate-inner-')) return 0.84;
  return id === 'gate-back' ? 0.65 : 0.78;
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

function sampleFootprint(at: Frame, across: number, inward: number, width: number, depth: number, accepts: (point: Point) => boolean, spacing = 0.5): boolean {
  const columns = Math.max(2, Math.ceil(width / spacing));
  const rows = Math.max(2, Math.ceil(depth / spacing));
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

interface FortressGround {
  gate: Point;
  facing: Point;
  width: number;
  depth: number;
  anchorInWard?: boolean;
}

const fortressGrounds = new Map<string, FortressGround>();
const largeFortressGrounds = new Map<string, FortressGround>();
const fortressCourts = new Map<string, { courtWidth: number; courtDepth: number; outer?: Point[] }>();
const fortressHeadings = [0, -12, 12, -24, 24, -39, 39, -55, 55, -72, 72];
const narrowFortressHeadings = [0, -24, 24, -48, 48, -72, 72, -96, 96, -120, 120, -144, 144, 180];
const fortressProportions: readonly Point[] = [
  [1, 1], [1, 0.88], [0.86, 1], [1, 0.75], [0.87, 0.87],
  [0.74, 1], [0.85, 0.73], [0.74, 0.84], [0.65, 0.95], [0.98, 0.62],
  [0.69, 0.76], [0.81, 0.62], [0.59, 0.83], [0.71, 0.62],
  [0.61, 0.64], [0.55, 0.77], [0.63, 0.53], [0.48, 0.88], [0.71, 0.42],
  [0.44, 0.76], [0.50, 0.57], [0.57, 0.48], [0.37, 0.82], [0.36, 0.82], [0.36, 0.80],
  [0.35, 0.80], [0.31, 0.89], [0.67, 0.4],
  [0.43, 0.5], [0.39, 0.6], [0.35, 0.51], [0.4, 0.42],
];

function fortressFrame(gate: Point, facing: Point): Frame {
  return (across, inward) => [gate[0] + facing[0] * inward - facing[1] * across,
    gate[1] + facing[1] * inward + facing[0] * across];
}

function chooseFortressGround(place: Province, dry: (point: Point) => boolean): FortressGround {
  const cached = fortressGrounds.get(place.id);
  if (cached) return cached;
  const authoredCourt = cityCourtyard(place);
  const rear: Point = [(authoredCourt[2][0] + authoredCourt[3][0]) / 2, (authoredCourt[2][1] + authoredCourt[3][1]) / 2];
  const heading = Math.atan2(rear[1] - place.gate[1], rear[0] - place.gate[0]);
  const authoredFacing: Point = [Math.cos(heading), Math.sin(heading)];
  const imperial = place.id === imperialCapitalId;
  const maximumWidth = imperial ? 46 : 39;
  const maximumDepth = imperial ? 36 : 32;
  const shore = portLandingPoint(place);
  const buildable = (point: Point) => dry(point) && (!shore || distance(point, shore) >= 2.45);
  let best: FortressGround = { gate: place.gate, facing: authoredFacing, width: 11, depth: 9 };
  let bestScore = 0;
  const capacity = (width: number, depth: number) => width * depth
    - Math.max(0, 18 - width) * 24 - Math.max(0, 17 - depth) * 22;
  const shapes = fortressProportions.map(([width, depth]) => [maximumWidth * width, maximumDepth * depth] as const)
    .sort(([a, b], [c, d]) => capacity(c, d) - capacity(a, b));

  function consider(gate: Point, offsets: readonly number[], minimumScore = 0, allowInteriorAnchor = false) {
    const shift = distance(gate, place.gate);
    for (const [width, depth] of shapes) {
      const base = capacity(width, depth) - shift * 3.2;
      if (base <= Math.max(minimumScore, bestScore)) break;
      for (const offset of offsets) {
        const score = base - Math.abs(offset) * 1.15;
        if (score <= Math.max(minimumScore, bestScore)) continue;
        const angle = heading + offset * Math.PI / 180;
        const facing: Point = offset ? [Math.cos(angle), Math.sin(angle)] : authoredFacing;
        const [pinX, pinY] = [place.gate[0] - gate[0], place.gate[1] - gate[1]];
        const pinDepth = pinX * facing[0] + pinY * facing[1];
        const pinAcross = pinY * facing[0] - pinX * facing[1];
        const anchorInWard = allowInteriorAnchor && pinDepth >= 1 && pinDepth <= Math.min(9.4, depth * 0.43)
          && Math.abs(pinAcross) < 2.5;
        if (shift && pinDepth > -0.5 && !anchorInWard) continue;
        const at = fortressFrame(gate, facing);
        const approach = [-1.4, 0, 1.4].every((across) => dry(at(across, -1.5)) && dry(at(across, -3.25)));
        if (!approach || !buildable(at(0, depth / 2)) || !buildable(at(0, depth))
          || !rectangle(at, 0, depth / 2, width, depth).every(buildable)) continue;
        // A sparse pass rejects most wet or rocky parcels cheaply. Check every
        // surviving ward at finer intervals before committing to this site.
        const link = anchorInWard ? [place.gate, gate, at(0, -3.25)] : [place.gate, at(0, -3.25), gate];
        if (shift && !dryLine(link, 1)) continue;
        if (!sampleFootprint(at, 0, depth / 2, width, depth, buildable, 1.6)
          || !sampleFootprint(at, 0, depth / 2, width, depth, buildable)) continue;
        best = { gate, facing, width, depth, ...(anchorInWard ? { anchorInWard } : {}) };
        bestScore = score;
        break;
      }
    }
  }

  consider(place.gate, fortressHeadings);
  if (best.width * best.depth < (imperial ? 950 : 680)) {
    // Narrow river mouths and coastal bluffs can place the atlas gate at the
    // edge of a usable lot. The new gate must have a walkable connection to it.
    const at = fortressFrame(place.gate, authoredFacing);
    const alternatives: readonly Point[] = [
      [0, 5], [-5, 0], [5, 0], [-4, 5], [4, 5], [0, 10], [-9, 0], [9, 0],
      [-7, 8], [7, 8], [-11, -5], [11, -5], [-12, 9], [12, 9], [0, 17], [-10, 15], [10, 15],
    ];
    const minimumScore = bestScore + (best.width * best.depth >= 480 ? 120 : 0);
    for (const [across, inward] of alternatives) {
      const gate = at(across, inward);
      if (!dryLine([place.gate, gate], 1)) continue;
      consider(gate, narrowFortressHeadings.slice(0, 9), minimumScore);
      if (best.width * best.depth >= maximumWidth * maximumDepth * 0.94) break;
    }
    if (best.width * best.depth < 620) {
      consider(place.gate, narrowFortressHeadings);
      for (const radius of [5, 10, 15, 21, 28, 35]) {
        for (let bearing = 0; bearing < 360; bearing += 24) {
          const angle = bearing * Math.PI / 180;
          const gate = at(Math.cos(angle) * radius, Math.sin(angle) * radius);
          if (dryLine([place.gate, gate], 0.7)) consider(gate, narrowFortressHeadings, minimumScore);
        }
        if (best.width * best.depth >= 680) break;
      }
      if (best.width * best.depth < 620) {
        const base = best.gate;
        const offset = Math.atan2(best.facing[1], best.facing[0]) - heading;
        const reference = Math.atan2(Math.sin(offset), Math.cos(offset)) * 180 / Math.PI;
        const offsets = [0, -9, 9, -18, 18].map((delta) => reference + delta);
        for (const [x, y] of [[0, 0], [-2.5, 0], [2.5, 0], [0, -2.5], [0, 2.5],
          [-3, -3], [3, -3], [-3, 3], [3, 3]]) {
          const gate = [base[0] + x, base[1] + y] as const;
          if (dryLine([place.gate, gate], 0.7)) consider(gate, offsets, minimumScore);
        }
      }
    }
    if (best.width * best.depth < 360) {
      // Some hamlets have a dry shelf on which the old atlas pin marks the
      // market or yard. Fit the wall around it and keep it on the entrance lane.
      for (let x = -8.75; x <= 8.75; x += 1.75) {
        for (let y = -8.75; y <= 8.75; y += 1.75) {
          const gate = [place.gate[0] + x, place.gate[1] + y] as const;
          if (dryLine([place.gate, gate], 1)) consider(gate, [
            0, -9, 9, -18, 18, -36, 36, -54, 54, -72, 72, -90, 90, -108, 108, -126, 126, -144, 144, -162, 162, 180,
          ], minimumScore, true);
        }
      }
      const base = best.gate;
      const difference = Math.atan2(best.facing[1], best.facing[0]) - heading;
      const direction = Math.atan2(Math.sin(difference), Math.cos(difference)) * 180 / Math.PI;
      const angles = [0, -3, 3, -6, 6].map((delta) => direction + delta);
      for (const x of [-1.25, -0.625, 0, 0.625, 1.25]) {
        for (const y of [-1.25, -0.625, 0, 0.625, 1.25]) {
          consider([base[0] + x, base[1] + y], angles, minimumScore, true);
        }
      }
    }
  }
  fortressGrounds.set(place.id, best);
  return best;
}

function chooseLargeFortressGround(place: Province, standard: FortressGround, dry: (point: Point) => boolean): FortressGround {
  const cached = largeFortressGrounds.get(place.id);
  if (cached) return cached;
  const shore = portLandingPoint(place);
  const buildable = (point: Point) => dry(point) && (!shore || distance(point, shore) >= 2.9);
  const centerHeading = Math.atan2(standard.facing[1], standard.facing[0]);
  const gates = [standard.gate, place.gate];
  for (const radius of [7, 14, 22, 32, 42]) for (let step = 0; step < 16; step++) {
    const angle = centerHeading + step * Math.PI / 8;
    const gate = add(place.gate, [Math.cos(angle), Math.sin(angle)], radius);
    if (dryLine([place.gate, gate], 0.75)) gates.push(gate);
  }
  const headings = [0, -12, 12, -24, 24, -42, 42, -60, 60, -78, 78, -96, 96, -120, 120, -150, 150, 180]
    .map((offset) => {
      const angle = centerHeading + offset * Math.PI / 180;
      return { facing: [Math.cos(angle), Math.sin(angle)] as Point, turn: Math.abs(offset) };
    });
  const ratios = [[1, 1], [1.12, 0.89], [0.89, 1.12], [1.25, 0.80], [0.80, 1.25]] as const;
  const sizes = [1.8, 1.68, 1.56, 1.43, 1.31, 1.19].flatMap((scale) => ratios.map(([width, depth]) =>
    [standard.width * scale * width, standard.depth * scale * depth] as Point));
  let best = standard;
  let bestScore = standard.width * standard.depth;
  for (const [width, depth] of sizes) {
    const area = width * depth;
    if (area <= bestScore || width < 18.5 || depth < 22) continue;
    for (const gate of gates) {
      const shift = distance(gate, place.gate);
      if (area - shift * 3.2 <= bestScore) continue;
      for (const { facing, turn } of headings) {
        const score = area - shift * 3.2 - turn * 1.2;
        if (score <= bestScore) continue;
        const at = fortressFrame(gate, facing);
        const offset = add(place.gate, gate, -1);
        const pinDepth = offset[0] * facing[0] + offset[1] * facing[1];
        const pinAcross = offset[1] * facing[0] - offset[0] * facing[1];
        const anchorInWard = shift > 0.05 && pinDepth >= 1 && pinDepth <= Math.min(20, depth * 0.43)
          && Math.abs(pinAcross) < 3.3;
        if (shift > 0.05 && pinDepth > -0.5 && !anchorInWard) continue;
        if (!rectangle(at, 0, depth / 2, width, depth).every(buildable) || !buildable(at(0, depth / 2))
          || ![-1.45, 0, 1.45].every((across) => dry(at(across, -1.6)) && dry(at(across, -3.25)))) continue;
        if (!sampleFootprint(at, 0, depth / 2, width, depth, buildable, 3.2)
          || !sampleFootprint(at, 0, depth / 2, width, depth, buildable)) continue;
        if (shift > 0.05 && !dryLine(anchorInWard ? [place.gate, gate, at(0, -3.25)]
          : [place.gate, at(0, -3.25), gate], 1)) continue;
        best = { gate, facing, width, depth, ...(anchorInWard ? { anchorInWard } : {}) };
        bestScore = score;
      }
    }
    // At the preferred scale choose the best dry approach; smaller candidates
    // are useful only when the geography rules out the full footprint.
    if (bestScore >= area * 0.96) break;
  }
  largeFortressGrounds.set(place.id, best);
  return best;
}

function fortifiedSite(city: Pick<RealmCity, 'id' | 'development'>) {
  const place = places.get(city.id);
  if (!place) throw new RangeError(`Unknown settlement ${city.id}`);
  const { level, districts: ranks } = cityDevelopment(city);
  const serial = Number.parseInt(city.id.slice(1), 10);
  const wallRank = ranks.walls ?? 0;
  const tier = clamp(Math.ceil((level + Number(wallRank >= 2)) / 2), 1, 3);
  const imperial = city.id === imperialCapitalId;
  const groundAt = (frame: ReturnType<typeof battleWindow>) => (point: Point) =>
    Number.isFinite(landCost(point, { window: frame, cityId: city.id, gateOpen: true }));
  const localDry = groundAt(battleWindow(place.gate));
  const largeDry = groundAt(battleWindow(place.gate, 2));
  const standard = chooseFortressGround(place, localDry);
  const multilayer = level >= 5 && wallRank >= 2 && standard.width >= 15.5 && standard.depth >= 22;
  const ground = multilayer ? chooseLargeFortressGround(place, standard, largeDry) : standard;
  const expanded = ground !== standard;
  const dry = expanded ? largeDry : localDry;
  const { gate, facing } = ground;
  const at = fortressFrame(gate, facing);
  const progress = [0, 0, imperial ? 0.075 : 0.12, 0.29, 0.50, 0.74, 1][level];
  const narrow = ground.width * ground.depth < 620;
  const yardWidth = Math.max(11, Math.min(imperial ? 23 : 21.5, ground.width * (narrow ? 0.88 : 0.82)));
  const yardDepth = Math.min(narrow ? 20 : 18, ground.depth * (narrow ? 0.85 : 0.82));
  const width = yardWidth + (ground.width - yardWidth) * progress;
  const depth = yardDepth + (ground.depth - yardDepth) * progress;
  const options = [[width, depth], [width * 0.96, depth], [width, depth * 0.96], [width * 0.92, depth * 0.92], [11, 9]];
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
  const courtKey = `${city.id}:${level}:${expanded}`;
  let geometry = fortressCourts.get(courtKey);
  if (!geometry) {
    geometry = { courtWidth: 11, courtDepth: 9 };
    for (const [span, length] of options) {
      if (span < 11 || length < 9 || !sampleFootprint(at, 0, length / 2, span, length, dry)) continue;
      const ring = [1, 0.72, 0.4].map((detail) => fortifiedRing(at, span / 2, 0, length, serial, detail)).find(ringIsDry);
      if (!ring) continue;
      geometry = { courtWidth: span, courtDepth: length, outer: ring };
      break;
    }
    fortressCourts.set(courtKey, geometry);
  }
  const { courtWidth, courtDepth, outer } = geometry;
  const court = rectangle(at, 0, courtDepth / 2, courtWidth, courtDepth);
  const outerMaterial = settlementWallMaterial(city.id, level, wallRank, 'outer');
  const wallElevation = settlementWallHeight(level, wallRank, outerMaterial);
  const layers: SettlementWallRing[] = outer ? [{ id: 'outer', material: outerMaterial, perimeter: outer, height: wallElevation }] : [];
  const innerFront = Math.max(5.5, courtDepth * 0.45);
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
  return { place, gate, level, ranks, serial, facing, at, wallRank, tier, imperial, dry, keepWidth, keepDepth, expanded, anchorInWard: ground.anchorInWard,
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
    hallHeight, courtWidth, courtDepth, court, outer, wallElevation, layers, innerFront, objectiveDepth, keepCenter,
    enclosure, anchorInWard, expanded } = fortifiedSite(city);
  const profile = profileOf(place);
  const parcel = (across: number, inward: number, angle: number, frame: Frame = at): Frame => {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    return (x, y) => frame(across + x * cosine - y * sine, inward + x * sine + y * cosine);
  };
  const harbor = planSettlementPort(place, city, outer ?? court, gate);
  const harborObstacles = harbor?.obstacles ?? [];
  const marketLevel = cityMarketLevel(city);
  const unique = cityUniqueDistrict(city);
  const buildable = (point: Point) => dry(point) && !harborObstacles.some((footprint) => ringContains(point, footprint));
  const objective = at(0, objectiveDepth);
  const perimeter: Box = { minX: -courtWidth / 2, minY: 0, maxX: courtWidth / 2, maxY: courtDepth };
  const innerTown = level >= 4 && courtWidth >= 13.5 && courtDepth >= 12;
  const approach = [at(0, -4.5), gate, at(0, 3.2)];
  const preferredOpening = Math.min(3.55 + level * 0.27, courtWidth * 0.31);
  const openingWidth = [preferredOpening, 3.5, 2.75, 2].find((width) =>
    width <= preferredOpening && dryLine(approach, width / 2)) ?? 2;
  const lanes: SettlementLane[] = [];
  if (harbor?.lane && dryLine(harbor.lane.centerline, harbor.lane.width / 2)) lanes.push(harbor.lane);
  const outerSquare = enclosure ? at(0, innerFront - 2.25) : objective;
  const avenue = gate === place.gate || anchorInWard ? [at(0, -7), gate, outerSquare]
    : [place.gate, at(0, -3.25), gate, outerSquare];
  const streetWidth = Math.max(2, openingWidth * 0.69);
  if (dryLine(avenue, streetWidth / 2)) lanes.push({ centerline: avenue, width: streetWidth });
  else {
    if (gate !== place.gate && !anchorInWard) lanes.push({ centerline: avenue.slice(0, 3), width: 2 });
    lanes.push({ centerline: [gate, outerSquare], width: streetWidth });
  }
  if (anchorInWard) lanes.push({ centerline: [place.gate, gate], width: 2 });
  const roads = atlas.roads.filter(({ centerline }) => lineDistance(gate, centerline) <= 46);
  for (const side of [-1, 1]) {
    if (level >= 3) {
      const gap = Math.min(innerTown ? imperial ? 3.1 : 3.65 : 4.5, courtWidth / 2 - 1.4) * side;
      const end = enclosure ? innerFront - 2.5 : Math.min(objectiveDepth + 0.7, keepCenter - keepDepth / 2 - 1);
      const line = [at(0, 1), at(gap * 0.83, 2.8), at(gap, end), outerSquare];
      if (dryLine(line, 0.8)) lanes.push({ centerline: line, width: 1.6 });
    }
    if (expanded && outer && enclosure) {
      const shoulder = courtWidth * side;
      const branch = [at(0, innerFront * 0.61), at(shoulder * 0.21, innerFront * 0.66),
        at(shoulder * 0.40, innerFront - 2.45), at(shoulder * 0.41, courtDepth * 0.69),
        at(shoulder * 0.39, courtDepth * 0.88)];
      if (dryLine(branch, 0.95) && branch.every((point) => ringContains(point, outer))) {
        lanes.push({ centerline: branch, width: 1.9 });
      }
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
  const wards: SettlementCourtWard[] = [];
  const musterGrounds: Point[][] = [];
  const musterReservations: Box[] = [];
  const siegeClearance: SettlementLane[] = [];
  const occupied: Box[] = [];
  const parade: Box = { minX: -4.02, minY: 0, maxX: 4.02, maxY: objectiveDepth + 1.5 };
  const nearby = atlas.provinces.filter(({ id, gate: pin }) => id !== city.id && distance(gate, pin) < 60);
  const sides = serial % 2 ? [-1, 1] : [1, -1];
  const townFringe = Math.max(0, courtWidth / 2 - 11.5);
  const centerlineOffsets = (profile === 'coast' ? [10, 15, 21, 28, 35] : [10, 16, 23, 30, 36])
    .map((offset) => offset + townFringe * 0.62);
  const depths = profile === 'ridge' ? [12, 20, -7, 29, -15, 4]
    : profile === 'river' ? [12, -8, 20, 3, 28, -15]
      : profile === 'coast' ? [4, 12, 18, -9, 25, -18] : [12, -7, 5, 21, -16, 29];
  const lots: Point[] = centerlineOffsets.flatMap((offset) => depths.flatMap((depth) => sides.map((side): Point => [
    side * (offset + ((serial + Math.floor(depth)) % 5) * 0.42), depth,
  ])));
  const compactLots: Point[] = [];
  const suburbWidth = Math.max(46, courtWidth / 2 + 23);
  const suburbDepth = Math.max(44, courtDepth + 13);
  for (let inward = -42; inward <= suburbDepth; inward += 2) {
    for (let across = -Math.ceil(suburbWidth / 2) * 2; across <= suburbWidth; across += 2) {
      if (inward < 0 && Math.abs(across) < 4) continue;
      compactLots.push([across, inward]);
    }
  }
  compactLots.sort(([ax, ay], [bx, by]) => Math.hypot(ax, ay) - Math.hypot(bx, by));
  const insideLots = compactLots.filter(([across, inward]) => Math.abs(across) < courtWidth / 2 - 1
    && inward > 3 && inward < courtDepth - 1)
    .sort(([ax, ay], [bx, by]) => Math.abs(ay - objectiveDepth) - Math.abs(by - objectiveDepth) || Math.abs(bx) - Math.abs(ax));
  function freeLot(across: number, inward: number, width: number, depth: number, gap = 1.05, inside: boolean | 'inner' = false, rotation = 0): Box | undefined {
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
    if (occupied.some((other) => boxesOverlap(bounds, other, gap))
      || (inside && musterReservations.some((ground) => boxesOverlap(bounds, ground, 0.19)))) return undefined;
    const margin = 0.32;
    if (inside && outer) {
      const verge = rectangle(lot, 0, 0, width + 1.76, depth + 1.76);
      if (!verge.every((point) => ringContains(point, outer)) || outlinesCross(verge, outer)) return undefined;
    }
    if (inside && enclosure) {
      const verge = rectangle(lot, 0, 0, width + 2.08, depth + 2.08);
      if (inside === 'inner') {
        if (!verge.every((point) => ringContains(point, enclosure)) || outlinesCross(verge, enclosure)) return undefined;
      } else if (verge.some((point) => ringContains(point, enclosure)) || enclosure.some((vertex) => inFootprint(vertex, verge))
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
  function connectBlock(entrance: Point, maxGap = 17, approach = facing, frontageDepth = 1.15): SettlementLane | undefined {
    const apron = add(entrance, approach, -frontageDepth);
    const connections = [...lanes, ...roads].flatMap(({ centerline }) =>
      centerline.slice(1).map((end, index) => closestOnSegment(apron, centerline[index], end)))
      .filter((point) => distance(apron, point) < maxGap).sort((a, b) => distance(apron, a) - distance(apron, b));
    const curtain = outer ?? court;
    const innerWard = enclosure && ringContains(entrance, enclosure) ? enclosure : undefined;
    const boundary = innerWard ?? curtain;
    const inside = ringContains(entrance, boundary);
    const towerBases = (planForBroaderTown?.fortifications?.bastions ?? []).map(({ position, radius }) => bastionOutline(position, radius));
    const footprints = [...(inside ? [] : [boundary]), ...(enclosure && !innerWard ? [enclosure] : []), ...harborObstacles,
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
    return radius ? [{ id: `tower-${id}-${index + 1}`, position, radius,
      height: height + 1.05 + wallRank * 0.21, layerId: id }] : [];
  })) : [];
  const fortifications = { rank: wallRank, perimeter: outer ?? court, bastions, label: at(-courtWidth * 0.31, 0),
    ...(layers.length ? { layers } : {}) };
  const plan: SettlementPlan = { version: 1, cityId: city.id, level, profile, gate, facing, court, objective, openingWidth,
    lanes, districts, markets, marketLevel, unique: { ...unique, ...industry }, ...(harbor ? { port: harbor } : {}), buildings, neighborhoods,
    citadel: { origin: hall.center, tier, terraces }, fortifications, musterGrounds, wards };
  planForBroaderTown = plan;
  plan.siege = settlementSiege(plan, battleWindow(expanded ? place.gate : gate, expanded ? 2 : 0));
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
        ?? placeNeighborhood(style, [...lots, ...compactLots], false, imperial && index === population - 1);
      if (block) neighborhoods.push(block);
    }
  }
  reserveMusterGrounds();
  fillCourtWards();
  fillStreetFronts();
  hitShapes.delete(plan);
  plan.siege.sections = planWallSections(plan, plan.siege, dry);
  plan.siege.towers = bastions.map(({ id, position, radius, height, layerId: layer }) => {
    const material = settlementWallMaterial(city.id, level, wallRank, layer);
    const stone = material === 'stone';
    const strength = settlementTowerStrength(material, level, wallRank, layer);
    return { id, position, radius, height, layer, strength, damageResistance: stone ? 0.39 : 0.19 };
  });
  return plan;

  function reserveMusterGrounds() {
    const footprint = 5.2;
    const half = footprint / 2;
    const curtain = outer ?? court;
    const goal = expanded ? 10 + Math.floor(courtWidth * courtDepth / 460)
      : Math.min(10, 4 + Math.floor(level * 0.65) + Number(imperial));
    const physicalObstacles = [...buildings.map(({ footprint: outline }) => outline),
      ...bastions.map(({ position, radius }) => bastionOutline(position, radius + 0.26))]
      .map((outline) => ({ outline, bounds: boxOf(outline) }));
    const candidate = (across: number, inward: number) => {
      const bounds = { minX: across - half, maxX: across + half, minY: inward - half, maxY: inward + half };
      const ring = rectangle(at, across, inward, footprint, footprint);
      const verge = rectangle(at, across, inward, footprint + 0.27, footprint + 0.27);
      if (!ring.every((point) => ringContains(point, curtain) && ringDistance(point, curtain) >= 0.65)
        || outlinesCross(ring, curtain)) return undefined;
      if (enclosure && (outlinesCross(verge, enclosure)
        || ringContains(verge[0], enclosure) !== ringContains(at(across, inward), enclosure))) return undefined;
      const vergeBounds = boxOf(verge);
      if (physicalObstacles.some(({ outline, bounds: other }) => boxesOverlap(vergeBounds, other)
        && (outlinesCross(verge, outline) || outline.some((point) => inFootprint(point, verge))
          || verge.some((point) => inFootprint(point, outline))))) return undefined;
      if (!sampleFootprint(at, across, inward, footprint, footprint, buildable)) return undefined;
      return { bounds, ring };
    };
    const spacing = 5.62;
    let best: NonNullable<ReturnType<typeof candidate>>[] = [];
    const layouts: Point[] = [0, spacing / 2, spacing * 0.24, -spacing * 0.24]
      .flatMap((lateral) => [0, 1.15, 2.6].map((depth): Point => [lateral, depth]));
    for (const [lateral, depth] of layouts) {
      const grid: Point[] = [];
      const columns = Math.ceil(courtWidth / spacing / 2);
      for (let column = -columns; column <= columns; column += 1) {
        for (let inward = 3.42 + depth; inward + half < courtDepth - 0.68; inward += spacing) {
          grid.push([lateral + column * spacing, inward]);
        }
      }
      grid.sort((a, b) => Math.abs(a[0]) - Math.abs(b[0]) || a[1] - b[1]);
      const subset = grid.flatMap(([across, inward]) => {
        const found = candidate(across, inward);
        return found ? [found] : [];
      });
      if (subset.length > best.length) best = subset;
      if (best.length >= goal) break;
    }
    for (const { bounds, ring } of best.slice(0, goal)) {
      musterReservations.push(bounds);
      musterGrounds.push(ring);
    }
  }

  function fillCourtWards() {
    const purpose: SettlementCourtWard['purpose'][] = profile === 'coast' ? ['stores', 'guard', 'workyard', 'homes', 'garden']
      : profile === 'ridge' ? ['guard', 'workyard', 'garden', 'stores', 'homes']
        : profile === 'river' ? ['stores', 'homes', 'guard', 'garden', 'workyard']
          : ['guard', 'homes', 'stores', 'garden', 'workyard'];
    const goal = expanded ? Math.min(14, level + Math.round(courtWidth * courtDepth / 540))
      : Math.min(7, level + Number(imperial));
    const courtLots = [...insideLots, ...insideLots.map(([x, y]): Point => [x + 0.96, y - 0.63])]
      .filter(([across]) => Math.abs(across) > 4.4);
    const nearby = courtLots.map(([across, inward]) => ({ across, inward, distance: lotStreetDistance([across, inward], 4.6) }))
      .filter(({ distance }) => distance < 10);
    const wing = (side: number, inner: boolean) => nearby
      .filter(({ across, inward }) => Boolean(enclosure && ringContains(at(across, inward), enclosure)) === inner)
      .sort((a, b) => Number(a.across * side < 0) - Number(b.across * side < 0)
        || a.distance - b.distance || Math.abs(a.inward - objectiveDepth) - Math.abs(b.inward - objectiveDepth));
    for (let index = 0; index < goal; index += 1) {
      const inner = index === 1 && Boolean(enclosure) && level >= 5;
      const kind = inner ? 'garden' : purpose[index % purpose.length];
      const sign = sides[index % 2];
      const outerLots = wing(sign, false);
      const innerLots = wing(sign, true);
      const chosen = (inner ? placeCourtWard(kind, innerLots, 'inner') : undefined)
        ?? placeCourtWard(kind, outerLots, true)
        ?? (enclosure && !inner ? placeCourtWard(kind, innerLots, 'inner') : undefined)
        ?? placeCourtWard(kind, outerLots, true, true)
        ?? (enclosure ? placeCourtWard(kind, innerLots, 'inner', true) : undefined);
      if (chosen) wards.push(chosen);
      else if (index >= 1 && !inner && !expanded) break;
    }
  }

  function placeCourtWard(purpose: SettlementCourtWard['purpose'],
    sites: readonly { across: number; inward: number }[], chamber: true | 'inner', alcove = false): SettlementCourtWard | undefined {
    const scales = alcove ? [1.0, 0.83] : level <= 2 ? [0.83, 0.63] : [1, 0.8, 0.62, 0.48];
    for (const scale of scales) {
      const width = (alcove ? 2.45 : level >= 5 ? 7.15 : level >= 3 ? 5.9 : 5.25) * scale;
      const depth = (alcove ? 2.55 : level >= 5 ? 6.3 : level >= 3 ? 5.25 : 4.7) * scale;
      const margin = 0.22 * scale;
      for (const { across, inward } of sites) for (const turn of [-Math.sign(across) * Math.PI / 2, 0, Math.PI]) {
        const rotation = turn + ((serial + wards.length * 3) % 7 - 3) * .044;
        const bounds = freeLot(across, inward, width, depth, alcove ? .29 : .52, chamber, rotation);
        if (!bounds) continue;
        const shape = parcel(across, inward, rotation);
        const front = -depth / 2;
        const entrance = shape(0, front);
        const yardDepth = depth * (purpose === 'garden' ? .74 : .48);
        const yard = rectangle(shape, 0, front + margin + yardDepth / 2, width * .83, yardDepth);
        const frontage = shape(0, front + .83);
        const axis = add(frontage, entrance, -1);
        const heading: Point = [axis[0] / .83, axis[1] / .83];
        const start = buildings.length;
        const insideWidth = width - margin * 2;
        const back = depth * .275;
        const buildingDepth = depth * (purpose === 'garden' ? .20 : .39);
        const role = purpose === 'stores' ? 'annex' : purpose === 'workyard' ? 'workyard'
          : purpose === 'homes' ? 'court-house' : 'longhouse';
        const houseHeight = 1.26 + tier * .29 + ((serial + wards.length) % 3) * .20;
        if (alcove) {
          addBuilding('house', insideWidth * .12, back, insideWidth * .77, buildingDepth, houseHeight * .74, role, shape);
        } else if (purpose === 'garden') {
          addBuilding('house', insideWidth * .31, depth * .34, insideWidth * .28, buildingDepth, houseHeight * .74, 'annex', shape);
        } else {
          const sign = sides[wards.length % 2];
          addBuilding('house', sign * insideWidth * .21, back, insideWidth * .50, buildingDepth, houseHeight, role, shape);
          addBuilding('house', -sign * insideWidth * .31, back + depth * .033, insideWidth * .26, buildingDepth * .75,
            houseHeight * .73, purpose === 'homes' ? 'rowhouse' : 'annex', shape);
        }
        const street = connectBlock(entrance, 13, heading, alcove ? 0.62 : 1.15);
        if (!street) {
          buildings.length = start;
          continue;
        }
        const outline = rectangle(shape, 0, 0, width, depth);
        occupied.push(bounds);
        lanes.push(street);
        return { center: shape(0, 0), purpose, tier, entrance, yard, outline,
          buildingIds: buildings.slice(start).map(({ id }) => id) };
      }
    }
  }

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

  function placeNeighborhood(style: SettlementNeighborhood['style'], sites: readonly Point[], inside: boolean,
    riverside = false): SettlementNeighborhood | undefined {
    const seen = new Set<string>();
    for (const scale of [1, 0.87, 0.74, 0.63, 0.54, 0.46]) {
      const desired = (imperial ? [12, 8, 10, 5, 10, 8, 5, 12] : [8, 5, 10, 8, 3])[neighborhoods.length];
      const count = Math.min(desired, scale >= 0.74 ? 12 : scale >= 0.54 ? 8 : 5);
      const seed = serial + neighborhoods.length * 5 + (style === 'shops' ? 1 : 0);
      const layout = neighborhoodLayout(seed, count);
      const plotWidth = (count > 8 ? 12.35 : 10.1) * scale;
      const plotDepth = 11.6 * scale;
      const ordered = sites.map((site) => ({ site, streetDistance: lotStreetDistance(site, plotDepth) }))
        .filter(({ streetDistance }) => streetDistance <= (riverside ? 26 : 18))
        .sort((a, b) => riverside ? Number(a.site[0] > -29) - Number(b.site[0] > -29) || a.streetDistance - b.streetDistance
          : a.streetDistance - b.streetDistance);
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
          const street = connectBlock(entrance, riverside ? 26 : 20, alleyHeading);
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

const hitShapes = new WeakMap<SettlementPlan, { footprint: readonly Point[]; bounds: Box; towerId?: string }[]>();

function settlementShapes(plan: SettlementPlan) {
  let shapes = hitShapes.get(plan);
  if (!shapes) {
    const towers = plan.fortifications?.bastions.map(({ id: towerId, position, radius }) => ({
      towerId, footprint: bastionOutline(position, radius),
    })) ?? [];
    const lots = plan.buildings.map(({ footprint }) => ({ footprint }));
    shapes = [...lots, ...towers, ...(plan.port?.obstacles ?? []).map((footprint) => ({ footprint }))]
      .map((shape) => ({ ...shape, bounds: boxOf(shape.footprint) }));
    hitShapes.set(plan, shapes);
  }
  return shapes;
}

export function settlementObstructs(plan: SettlementPlan, [x, y]: Point): boolean {
  return settlementShapes(plan).some(({ footprint, bounds }) => x >= bounds.minX && x <= bounds.maxX
    && y >= bounds.minY && y <= bounds.maxY && ringContains([x, y], footprint));
}

export function settlementBlocksSight(plan: SettlementPlan, from: Point, to: Point, destroyedTowers?: ReadonlySet<string>): boolean {
  const bounds = boxOf([from, to]);
  return settlementShapes(plan).some((shape) => (!shape.towerId || !destroyedTowers?.has(shape.towerId))
    && boxesOverlap(bounds, shape.bounds) && segmentHits(from, to, shape.footprint));
}

function planWallSections(plan: SettlementPlan, siege: SettlementSiege, dry: (point: Point) => boolean): SettlementWallSection[] {
  const fort = plan.fortifications;
  if (!fort || !siege.walls) return [];
  return siege.walls.flatMap(({ id: wallId, from, to, layer, inward }) => {
    const length = distance(from, to);
    const along: Point = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
    const at = (offset: number) => add(from, along, offset);
    const material = fort.layers?.find(({ id }) => id === layer)?.material
      ?? settlementWallMaterial(plan.cityId, plan.level, fort.rank, layer);
    const strength = settlementWallSectionStrength(material, plan.level, fort.rank);
    const damageResistance = sectionMaterials[material].resistance + fort.rank * 0.035 + (layer === 'inner' ? 0.04 : 0);
    const setback = (point: Point) => {
      const tower = fort.bastions.find((item) => item.layerId === layer && distance(item.position, point) < 0.01);
      return tower ? tower.radius + 0.2 : 0.3;
    };
    const reserved: Point[] = [[0, setback(from)], [length - setback(to), length]];
    for (const gate of siege.entries) {
      if (gate.kind !== 'gate' || gate.wallId !== wallId) continue;
      const offset = (gate.position[0] - from[0]) * along[0] + (gate.position[1] - from[1]) * along[1];
      const radius = gate.openingWidth / 2 + 0.32;
      reserved.push([offset - radius, offset + radius]);
    }
    return wallSectionSpans(length, reserved).flatMap(([start, end], index) => {
      const midpoint = at((start + end) / 2);
      // Keep gaps in front of actual ground, rather than a riverbank or a blocked yard.
      for (const lateral of [-0.62, 0, 0.62]) for (const depth of [-1.6, -0.8, 0, 0.8, 1.6]) {
        const point = add(add(midpoint, along, lateral), inward, depth);
        if (!dry(point) || settlementObstructs(plan, point)) return [];
      }
      return [{ id: `section-${wallId}-${index + 1}`, wallId, from: at(start), to: at(end), strength, damageResistance }];
    });
  });
}

function settlementSiege(plan: SettlementPlan, frame: BattleWindow): SettlementSiege {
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
      position: start, outside: wardSquare, inside, openingWidth: 2.45, approach, strengthFactor: settlementGateStrengthFactor('gate-inner-front') });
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
      const outside = add(position, edge.inward, -1.95);
      const inside = add(position, edge.inward, 1.7);
      if (zoneAt(outside) !== externalZone || zoneAt(inside) !== internalZone) continue;
      const standard = Math.min(plan.openingWidth, layer === 'inner' ? 3.2 : 2.8 + plan.level * 0.19);
      const width = kind === 'gate' ? [standard, 2.65, 2.25, 1.95] : [0];
      const openingWidth = width.find((width) => width <= edge.length * Math.min(fraction, 1 - fraction) * 2 - 0.55
        && legalLine(outside, inside, width ? width / 2 + 0.13 : 0.62));
      if (openingWidth === undefined) continue;
      const entryStreet = routeIn[internalZone](inside, target);
      if (!entryStreet) continue;
      const approach = routeIn[externalZone](stage, outside);
      if (!approach) continue;
      const prefix = layer === 'inner' ? 'inner-' : '';
      const id = `${kind}-${prefix}${wall}${postern ? '-postern' : ''}`;
      const entry: SettlementSiegeEntry = { id, kind, wall, position, outside, inside, openingWidth, approach,
        ...(plan.fortifications?.layers ? { wallId: edge.id } : {}) };
      if (kind === 'gate') entry.strengthFactor = settlementGateStrengthFactor(id);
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
    const span = edges.filter((edge) => edge.layer === layer && edge.side === wall).reduce((sum, edge) => sum + edge.length, 0);
    const maximum = Math.min(layer === 'outer' ? 4 : 3, Math.max(layer === 'outer' && rank > 0 ? 2 : 1, Math.floor(span / 9)));
    const prefix = `wall-${layer === 'inner' ? 'inner-' : ''}${wall}`;
    let count = wallPositions.filter(({ id }) => id.startsWith(prefix)).length;
    // On a narrow curtain a single guard can fit between a gate and a corner.
    const compact = count === 0;
    for (const { edge, fraction, position } of positions(layer, wall, [0.32, 0.68, 0.44, 0.55, 0.22, 0.78], compact)) {
      if (count >= maximum) break;
      if (edge.length * Math.min(fraction, 1 - fraction) < (compact ? 1.55 : 1.7)
        || entries.some((entry) => distance(position, entry.position) < entry.openingWidth / 2 + (compact ? 1.25 : 1.55))
        || wallPositions.some((post) => distance(position, post.position) < 5)) continue;
      if (markStation(edge, position, count ? `${prefix}-${count + 1}` : prefix)) count++;
    }
  }
  return { entries, wallPositions,
    ...(plan.fortifications?.layers ? { walls: edges.map(({ id, from, to, layer, height, inward }) => ({ id, from, to, layer, height, inward })) } : {}) };
}

export function settlementLaneAt(plan: SettlementPlan, point: Point): boolean {
  if (distance(plan.gate, point) > Math.max(66, distance(plan.gate, plan.court[2]) + 1)) return false;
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
    blocksSight: (from, to, destroyedTowers) => {
      const a = world(from);
      const b = world(to);
      return Boolean(settlement && settlementBlocksSight(settlement, a, b, destroyedTowers)) ||
        Boolean(camp && tacticalCampBlocksSight(camp, a, b)) || terrainBlocksSight(a, b);
    },
    forestAt: (point) => {
      const place = world(point);
      return worldForestAt(place) && !(settlement && settlementLaneAt(settlement, place));
    },
    ...(settlement || relief ? { elevationAt } : {}),
  };
}
