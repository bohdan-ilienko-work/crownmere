import { atlas, battleWindow, cityCourtyard, findTerrainRoute, imperialCapitalId, landscape, landCost, tacticalToWorld, terrainBlocksSight, worldContinentAt, worldForestAt } from './atlas';
import type { BattleWindow, Point, Province } from './atlas';
import type { BattleTerrain } from './battle';
import { cityDevelopment, cityProjectName, districtTypes } from './realm-development';
import type { DistrictType } from './realm-development';
import type { RealmCity } from './realm-model';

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
}

export interface SettlementNeighborhood extends SettlementMarket {
  style: 'rowhouses' | 'shops' | 'terraces';
}

export interface SettlementBuilding {
  id: string;
  kind: DistrictType | 'house' | 'hall' | 'tower' | 'market';
  footprint: readonly Point[];
  height: number;
  trim: number;
  role?: 'stable-barn' | 'stable-stalls' | 'stable-storage' | 'market-stall' | 'market-hall' | 'market-storage'
    | 'rowhouse' | 'street-shop' | 'court-house';
}

export interface SettlementBastion {
  position: Point;
  radius: number;
  height: number;
}

export type SettlementWall = 'front' | 'right' | 'back' | 'left';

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
}

export interface SettlementWallPosition {
  id: string;
  wall: SettlementWall;
  position: Point;
  access: Point;
  elevation: number;
}

export interface SettlementSiege {
  entries: readonly SettlementSiegeEntry[];
  wallPositions: readonly SettlementWallPosition[];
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
  neighborhoods?: readonly SettlementNeighborhood[];
  buildings: SettlementBuilding[];
  citadel: { origin: Point; tier: number; terraces: readonly (readonly Point[])[] };
  fortifications?: { rank: number; perimeter: readonly Point[]; bastions: readonly SettlementBastion[]; label: Point };
  siege?: SettlementSiege;
}

type Frame = (across: number, inward: number) => Point;
type Box = { minX: number; minY: number; maxX: number; maxY: number };

const places = new Map(atlas.provinces.map((province) => [province.id, province]));
const distance = ([ax, ay]: Point, [bx, by]: Point) => Math.hypot(ax - bx, ay - by);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const walls: readonly SettlementWall[] = ['front', 'right', 'back', 'left'];
const add = (point: Point, axis: Point, length: number): Point => [point[0] + axis[0] * length, point[1] + axis[1] * length];

export function settlementWallHeight(level: number, rank: number): number {
  const scale = 1 + (level - 1) * 0.065;
  return rank ? 1.52 + scale * 0.45 + rank * 0.43 : 1.87 * scale;
}

function boxOf(points: readonly Point[]): Box {
  return {
    minX: Math.min(...points.map(([x]) => x)),
    minY: Math.min(...points.map(([, y]) => y)),
    maxX: Math.max(...points.map(([x]) => x)),
    maxY: Math.max(...points.map(([, y]) => y)),
  };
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
  return boxesOverlap(boxOf([a, b]), boxOf([c, d])) && cross(a, b, c) * cross(a, b, d) <= 0
    && cross(c, d, a) * cross(c, d, b) <= 0;
}

function segmentHits(a: Point, b: Point, footprint: readonly Point[]): boolean {
  return inFootprint(a, footprint) || inFootprint(b, footprint)
    || footprint.some((vertex, index) => segmentCrosses(a, b, vertex, footprint[(index + 1) % footprint.length]));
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
    nearest = Math.min(nearest, distance(point, closestOnSegment(point, line[index - 1], line[index])));
  }
  return nearest;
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

export function planSettlement(city: Pick<RealmCity, 'id' | 'development'>): SettlementPlan {
  const place = places.get(city.id);
  if (!place) throw new RangeError(`Unknown settlement ${city.id}`);
  const { gate } = place;
  const { level, districts: ranks } = cityDevelopment(city);
  const serial = Number.parseInt(city.id.slice(1), 10);
  const profile = profileOf(place);
  const authoredCourt = cityCourtyard(place);
  const rear: Point = [(authoredCourt[2][0] + authoredCourt[3][0]) / 2, (authoredCourt[2][1] + authoredCourt[3][1]) / 2];
  const length = distance(gate, rear);
  const facing: Point = [(rear[0] - gate[0]) / length, (rear[1] - gate[1]) / length];
  const at: Frame = (across, inward) => [gate[0] + facing[0] * inward - facing[1] * across, gate[1] + facing[1] * inward + facing[0] * across];
  const wallRank = ranks.walls ?? 0;
  const tier = clamp(Math.ceil((level + Number(wallRank >= 2)) / 2), 1, 3);
  const growth = Math.max(0, level - 2);
  const imperial = city.id === imperialCapitalId;
  const width = 11 + growth * (imperial ? 4.65 : 2.55) + wallRank * 1.81;
  const depth = 9 + growth * (imperial ? 3.18 : 2.12) + wallRank * 1.6;
  const priorWidth = 11 + growth * (imperial ? 3.56 : 2.1) + wallRank * 1.65;
  const priorDepth = 9 + growth * (imperial ? 2.7 : 1.8) + wallRank * 1.55;
  const options = [[width, depth], [width * 0.88, depth], [width, depth * 0.84], [width * 0.86, depth * 0.82],
    [priorWidth, priorDepth], [priorWidth * 0.88, priorDepth], [priorWidth, priorDepth * 0.84], [priorWidth * 0.86, priorDepth * 0.82],
    [width * 0.76, depth * 0.73], [width * 0.67, depth * 0.67], [width * 0.62, depth * 0.57], [11, 9], [10, 8.75], [9, 8.5], [8, 8]];
  const frame = battleWindow(gate);
  const buildable = (point: Point) => Number.isFinite(landCost(point, { window: frame, cityId: city.id, gateOpen: true }));
  const [courtWidth, courtDepth] = options.find(([width, depth]) =>
    width >= 8 && depth >= 8 && sampleFootprint(at, 0, depth / 2, width, depth, buildable)) ?? [11, 9];
  const court = rectangle(at, 0, courtDepth / 2, courtWidth, courtDepth);
  const objectiveDepth = Math.min(courtDepth - 2, Math.max(6.7, courtDepth * 0.49));
  const objective = at(0, objectiveDepth);
  const perimeter: Box = { minX: -courtWidth / 2, minY: 0, maxX: courtWidth / 2, maxY: courtDepth };
  const innerTown = level >= 4 && courtWidth >= 13.5 && courtDepth >= 12;
  const openingWidth = tier >= 2 && dryLine([at(0, -1.5), at(0, 2)], 1.25) ? 2.5 : 2;
  const lanes: SettlementLane[] = [];
  const avenue = [at(0, -7), gate, objective];
  if (dryLine(avenue, 1)) lanes.push({ centerline: avenue, width: 2 });
  else lanes.push({ centerline: [gate, objective], width: 1.8 });
  const roads = atlas.roads.filter(({ centerline }) => lineDistance(gate, centerline) <= 46);
  for (const side of [-1, 1]) {
    if (level >= 3) {
      const gap = Math.min(innerTown ? imperial ? 3.1 : 3.65 : 4.5, courtWidth / 2 - 1.4) * side;
      const end = innerTown ? objectiveDepth + 0.7 : courtDepth - 2.1;
      const line = [at(0, 1), at(gap, 3), at(gap, end), objective];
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
  function freeLot(across: number, inward: number, width: number, depth: number, gap = 1.05, inside = false): Box | undefined {
    const center = at(across, inward);
    if (!buildable(center) || (inward < -2 && inward > -15 && Math.abs(across) <= 1.8 + width / 2)
      || nearby.some(({ gate: pin }) => distance(center, pin) < 11)) return undefined;
    const bounds = { minX: across - width / 2, minY: inward - depth / 2, maxX: across + width / 2, maxY: inward + depth / 2 };
    if (inside) {
      const verge = 1.08;
      if (bounds.minX < perimeter.minX + verge || bounds.maxX > perimeter.maxX - verge || bounds.minY < verge
        || bounds.maxY > perimeter.maxY - verge || boxesOverlap(bounds, parade, 0.26)) return undefined;
    } else if (boxesOverlap(bounds, perimeter, gap)) return undefined;
    if (occupied.some((other) => boxesOverlap(bounds, other, gap))) return undefined;
    const margin = 0.32;
    const legal = sampleFootprint(at, across, inward, width + margin * 2, depth + margin * 2, (point) =>
      buildable(point)
      && (inside || roads.every(({ width: roadWidth, centerline }) => lineDistance(point, centerline) > roadWidth / 2 + 0.4))
      && lanes.every(({ width: laneWidth, centerline }) => lineDistance(point, centerline) > laneWidth / 2 + 0.5)
      && siegeClearance.every(({ width: wayWidth, centerline }) => lineDistance(point, centerline) > wayWidth / 2 + 0.55));
    return legal ? bounds : undefined;
  }

  function addBuilding(kind: SettlementBuilding['kind'], across: number, inward: number, width: number, depth: number,
    height: number, role?: SettlementBuilding['role']) {
    const footprint = rectangle(at, across, inward, width, depth);
    const trim = (serial + buildings.length * 5) % 6;
    const building = { id: `${city.id}-${kind}-${buildings.length}`, kind, footprint, height, trim, ...(role ? { role } : {}) };
    buildings.push(building);
    return { center: at(across, inward), across, inward, footprint, building };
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

  function placeBlock(kind: DistrictType | 'market', rank: number, candidates: readonly Point[], largest: number,
    inside = false): (SettlementMarket & { paddocks?: readonly (readonly Point[])[] }) | undefined {
    const stable = kind === 'stables';
    const market = kind === 'market';
    const standardWidth = market ? 2.0 : stable ? 2.7 + rank * 0.22 : kind === 'workshop' ? 2.45 : 2.2;
    const standardDepth = market ? 1.45 : kind === 'works' || stable ? 2.25 : 1.85;
    for (const scale of [1, 0.8, 0.63, 0.49, 0.42, 0.38].filter((size) => size <= largest)) {
      const minimum = rank === 1 ? 3 : rank === 2 ? 5 : 6;
      const count = minimum + (market && scale >= 0.8 ? 2 : 0);
      const rows = Math.ceil(count / 2);
      const houseWidth = standardWidth * scale;
      const houseDepth = standardDepth * scale;
      const courtGap = Math.max(1.22, (market ? 3.8 : stable ? 2.85 : 2.15) * scale);
      const separation = Math.max(0.26, 0.56 * scale);
      const margin = 0.27;
      const width = houseWidth * 2 + courtGap + margin * 2;
      const apron = (stable ? 2.1 + rank * 0.25 : market ? 2.45 : 0) * scale;
      const barnExtension = stable ? (scale >= 0.63 ? 1.45 + rank * 0.27 : 0.7) * scale : 0;
      const depth = houseDepth * rows + separation * (rows - 1) + margin * 2 + apron + barnExtension;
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
          const x = across + side * (courtGap + houseWidth) / 2;
          const extension = stable && index === 0 ? barnExtension : 0;
          const y = inward + depth / 2 - margin - houseDepth / 2 - Math.floor(index / 2) * (houseDepth + separation) - barnExtension + extension / 2;
          const role = stable ? (index === 0 ? 'stable-barn' : index % 4 === 3 ? 'stable-storage' : 'stable-stalls')
            : market ? (level >= 4 && index === 0 ? 'market-hall' : level >= 4 && index === 1 ? 'market-storage' : 'market-stall') : undefined;
          const height = market ? role === 'market-stall' ? 1.12 + (index % 2) * 0.22 : 1.7 + 0.35 * scale
            : (index === 0 ? 1.55 + rank * 0.53 : 1.12 + rank * 0.27 + (index % 3) * 0.19) * (0.53 + 0.47 * scale);
          const stall = role === 'market-stall';
          ids.push(addBuilding(kind, x, y, stall ? houseWidth * 0.79 : houseWidth,
            stall ? houseDepth * 0.78 : houseDepth + extension, height, role).building.id);
        }
        const front = inward - depth / 2;
        const paddocks = stable ? sides.map((sign) => rectangle(at, across + sign * (courtGap + houseWidth) / 2,
          front + margin + apron / 2, houseWidth, apron * 0.85)) : undefined;
        const sections = market ? sides.map((sign) => rectangle(at, across + sign * (courtGap + houseWidth) / 2,
          inward + apron / 2, houseWidth + margin, depth - apron - margin)) : undefined;
        return { center: at(across, inward), outline: rectangle(at, across, inward, width, depth),
          entrance: at(across, front),
          yard: rectangle(at, across, inward, courtGap, depth), buildingIds: ids,
          ...(paddocks ? { paddocks } : {}), ...(sections ? { sections } : {}) };
      }
    }
  }

  const hallWidth = 3.2 + tier * 1.42 + level * 0.4;
  const hallDepth = 2.8 + tier * 0.92 + level * 0.33;
  const hallHeight = 2.4 + tier * 1.25 + level * 0.55;
  const rearLots = (depth: number): Point[] => [0, ...sides.flatMap((sign) => [sign * 2.5, sign * 5.5])].flatMap((x) =>
    [0.55, 1.8, 3.5, 5.5].map((gap): Point => [x, courtDepth + depth / 2 + gap]));
  const hallBehind = compactLots.filter(([, inward]) => inward >= courtDepth + 1.8);
  const innerKeep = (depth: number): Point[] => [0, ...sides.flatMap((sign) => [sign * 2.4, sign * 4.5])].map((x) =>
    [x, courtDepth - depth / 2 - 1.18]);
  const interiorHall = innerTown ? placeBuilding('hall', innerKeep(hallDepth), hallWidth, hallDepth, hallHeight, 0.56, true)
    ?? placeBuilding('hall', innerKeep(3.35), hallWidth, 3.35, hallHeight, 0.56, true)
    ?? placeBuilding('hall', innerKeep(2.45), 4.1 + tier * 0.7, 2.45, hallHeight, 0.54, true)
    ?? placeBuilding('hall', insideLots, 3.1, 2.25, hallHeight, 0.53, true) : undefined;
  const hall = interiorHall ?? placeBuilding('hall', rearLots(hallDepth), hallWidth, hallDepth, hallHeight, 0.28)
    ?? placeBuilding('hall', rearLots(3.8), hallWidth, 3.8, hallHeight, 0.28)
    ?? placeBuilding('hall', rearLots(3.2), Math.min(hallWidth, 5.4), 3.2, hallHeight, 0.28)
    ?? placeBuilding('hall', hallBehind, 3.6, 3.0, hallHeight)
    ?? placeBuilding('hall', compactLots, 3.5, 3, hallHeight);
  const terraces: Point[][] = [];
  if (hall) {
    for (let layer = 0; layer < tier; layer++) {
      const margin = (tier - layer) * 0.78;
      const width = distance(hall.footprint[0], hall.footprint[1]) + margin * 2;
      const depth = distance(hall.footprint[1], hall.footprint[2]) + margin * 2;
      if (!sampleFootprint(at, hall.across, hall.inward, width, depth, (point) => buildable(point)
        && (interiorHall ? inFootprint(point, court) : roads.every((road) => lineDistance(point, road.centerline) > road.width / 2)))) continue;
      terraces.push(rectangle(at, hall.across, hall.inward, width, depth));
    }
  }
  const completed = districtTypes.filter((kind) => kind !== 'walls' && (ranks[kind] ?? 0) > 0);
  const trades = Boolean(place.type === 'marketTown' || place.dock || level >= 4);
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
      const rank = level >= 4 ? 2 : 1;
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
      if (district) districts.push({ ...district, kind, name: cityProjectName(city.id, { kind: 'district', district: kind }), rank });
    }
    if (districts.length === completed.length && (!trades || markets.length)) break;
  }
  districts.sort((a, b) => districtTypes.indexOf(a.kind) - districtTypes.indexOf(b.kind));
  function connectBlock(entrance: Point, maxGap = 17): SettlementLane | undefined {
    const apron: Point = [entrance[0] - facing[0] * 1.15, entrance[1] - facing[1] * 1.15];
    const connections = [...lanes, ...roads].flatMap(({ centerline }) =>
      centerline.slice(1).map((end, index) => closestOnSegment(apron, centerline[index], end)))
      .filter((point) => distance(apron, point) < maxGap).sort((a, b) => distance(apron, a) - distance(apron, b));
    const inside = inFootprint(entrance, court);
    const towerBases = (planForBroaderTown?.fortifications?.bastions ?? []).map(({ position, radius }) => bastionOutline(position, radius));
    const footprints = [...(inside ? [] : [court]), ...towerBases, ...buildings.map(({ footprint }) => footprint)];
    for (const connection of connections) {
      const link = [entrance, apron, connection];
      if ((inside && !link.every((point) => inFootprint(point, court))) || !dryLine(link, 0.47) || footprints.some((footprint) =>
        segmentHits(entrance, apron, footprint) || segmentHits(apron, connection, footprint))) continue;
      return { centerline: link, width: 0.94 };
    }
  }
  let planForBroaderTown: SettlementPlan | undefined;
  for (const { entrance } of [...districts, ...markets]) {
    const street = connectBlock(entrance);
    if (street) lanes.push(street);
  }
  if (hall && tier >= 2) {
    const towerLots: Point[] = sides.map((sign) => [hall.across + sign * (hallWidth / 2 + 2.3), hall.inward - 1]);
    for (const site of towerLots.slice(0, tier - 1)) placeBuilding('tower', [site], 2.1, 2.1, 3.7 + tier * 0.8);
  }
  if (level < 4) {
    for (let house = 0; house < 2 + level + serial % 3; house++) {
      placeBuilding('house', [...lots.slice(house * 3), ...lots.slice(0, house * 3)], 2.2 + (house % 3) * 0.3,
        2 + ((house + 1) % 3) * 0.27, 1.6 + ((serial + house) % 4) * 0.3);
    }
  }

  const towerPins = [...court];
  if (wallRank >= 2 && courtDepth >= 12) towerPins.push(at(-courtWidth / 2, courtDepth / 2), at(courtWidth / 2, courtDepth / 2));
  if (wallRank >= 3 && courtWidth >= 16) towerPins.push(at(0, courtDepth), at(-courtWidth * 0.26, 0), at(courtWidth * 0.26, 0));
  const bastions = wallRank ? towerPins.flatMap((position) => {
    const radius = [0.83 + wallRank * 0.27, 0.8, 0.54].find((candidate) =>
      bastionOutline(position, candidate).every(buildable) && lanes.every(({ centerline, width }) =>
        lineDistance(position, centerline) >= candidate + width * 0.5 + 0.1));
    return radius ? [{ position, radius, height: 2.1 + wallRank * 0.96 + level * 0.23 }] : [];
  }) : [];
  const fortifications = { rank: wallRank, perimeter: court, bastions, label: at(-courtWidth * 0.31, 0) };
  const plan: SettlementPlan = { version: 1, cityId: city.id, level, profile, gate, facing, court, objective, openingWidth,
    lanes, districts, markets, buildings, neighborhoods, citadel: { origin: hall?.center ?? rear, tier, terraces }, fortifications };
  planForBroaderTown = plan;
  if (wallRank > 0 || level >= 4) {
    plan.siege = settlementSiege(plan);
    for (const entry of plan.siege.entries) {
      if (entry.wall !== 'front') lanes.push({ centerline: entry.approach, width: 1.25 });
      siegeClearance.push({ centerline: [entry.outside, entry.position, entry.inside], width: Math.max(1.3, entry.openingWidth) });
    }
    for (const { position, access } of plan.siege.wallPositions) siegeClearance.push({ centerline: [position, access], width: 1.4 });
  }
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
    hitShapes.delete(plan);
  }
  return plan;

  function placeNeighborhood(style: SettlementNeighborhood['style'], sites: readonly Point[], inside: boolean): SettlementNeighborhood | undefined {
    const seen = new Set<string>();
    for (const scale of [1, 0.85, 0.71, 0.58, 0.48]) {
      const count = scale >= 0.85 ? imperial ? 8 : 6 : scale >= 0.58 ? 6 : 5;
      const rows = Math.ceil(count / 2);
      const houseWidth = (style === 'terraces' ? 2.25 : 2.45) * scale;
      const houseDepth = (style === 'shops' ? 2.35 : 2.05) * scale;
      const yardWidth = Math.max(1.28, 1.9 * scale);
      const spacing = 0.33 + scale * 0.12;
      const plotWidth = houseWidth * 2 + yardWidth + 0.62;
      const plotDepth = houseDepth * rows + spacing * (rows - 1) + 1.0;
      const ordered = sites.map((site) => ({ site, streetDistance: lotStreetDistance(site, plotDepth) }))
        .filter(({ streetDistance }) => streetDistance <= 18).sort((a, b) => a.streetDistance - b.streetDistance);
      for (const { site: [across, inward] } of ordered) {
        const key = `${across}:${inward}:${scale}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const fore = inward - plotDepth / 2;
        const entrance = at(across, fore);
        const footprint = freeLot(across, inward, plotWidth, plotDepth, 0.8, inside);
        if (!footprint) continue;
        const newBuildings = buildings.length;
        const ids: string[] = [];
        for (let row = 0; row < rows; row++) for (const side of [-1, 1]) {
          if (ids.length >= count) break;
          const x = across + side * (yardWidth + houseWidth) / 2;
          const y = fore + 0.53 + houseDepth / 2 + row * (houseDepth + spacing);
          const role = row === 0 && style === 'shops' ? 'street-shop' : style === 'rowhouses' ? 'rowhouse' : 'court-house';
          const height = (1.84 + level * 0.23 + ((serial + row + side) % 4) * 0.27) * (0.63 + 0.37 * scale);
          ids.push(addBuilding('house', x, y, houseWidth, houseDepth, height, role).building.id);
        }
        const street = connectBlock(entrance, 20);
        if (!street) {
          buildings.length = newBuildings;
          continue;
        }
        occupied.push(footprint);
        lanes.push(street);
        return { center: at(across, inward), outline: rectangle(at, across, inward, plotWidth, plotDepth), entrance,
          yard: rectangle(at, across, inward, yardWidth, plotDepth), buildingIds: ids, style };
      }
    }
  }

  function lotStreetDistance([across, inward]: Point, plotDepth: number): number {
    const frontage = at(across, inward - plotDepth / 2 - 1.15);
    return [...roads, ...lanes].reduce((minimum, { centerline }) => Math.min(minimum, lineDistance(frontage, centerline)), Infinity);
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
    shapes = [...plan.buildings.map(({ footprint }) => footprint), ...towers].map((footprint) => ({ footprint, bounds: boxOf(footprint) }));
    hitShapes.set(plan, shapes);
  }
  return shapes;
}

export function settlementObstructs(plan: SettlementPlan, [x, y]: Point): boolean {
  return settlementShapes(plan).some(({ footprint, bounds }) => x >= bounds.minX && x <= bounds.maxX
    && y >= bounds.minY && y <= bounds.maxY && inFootprint([x, y], footprint));
}

export function settlementBlocksSight(plan: SettlementPlan, from: Point, to: Point): boolean {
  const bounds = boxOf([from, to]);
  return settlementShapes(plan).some((shape) => boxesOverlap(bounds, shape.bounds) && segmentHits(from, to, shape.footprint));
}

function settlementSiege(plan: SettlementPlan): SettlementSiege {
  const frame = battleWindow(plan.gate);
  const rank = plan.fortifications?.rank ?? 0;
  const elevation = settlementWallHeight(plan.level, rank);
  const solid = (point: Point) => !Number.isFinite(landCost(point, { window: frame, cityId: plan.cityId, gateOpen: true }))
    || settlementObstructs(plan, point);
  const across: Point = [-plan.facing[1], plan.facing[0]];
  const at: Frame = (side, inward) => add(add(plan.gate, across, side), plan.facing, inward);
  const [frontLeft, frontRight, backRight] = plan.court;
  const halfWidth = distance(frontLeft, frontRight) / 2;
  const courtDepth = distance(frontRight, backRight);
  const within = (point: Point) => inFootprint(point, plan.court);
  const clearance: readonly Point[] = [[0, 0], [0.55, 0], [-0.55, 0], [0, 0.55], [0, -0.55]];
  const legalLine = (a: Point, b: Point, clearanceWidth: number, side?: boolean) => {
    const length = distance(a, b);
    const steps = Math.max(1, Math.ceil(length * 3));
    const normal: Point = length > 0 ? [-(b[1] - a[1]) / length, (b[0] - a[0]) / length] : [1, 0];
    for (let step = 0; step <= steps; step++) {
      const progress = step / steps;
      const center: Point = [a[0] + (b[0] - a[0]) * progress, a[1] + (b[1] - a[1]) * progress];
      for (const offset of [-clearanceWidth, 0, clearanceWidth]) {
        const point = add(center, normal, offset);
        if (solid(point) || (side !== undefined && within(point) !== side)) return false;
      }
    }
    return true;
  };
  const paths = (inside: boolean) => {
    const memo = new Map<string, number>();
    const costAt = (point: Point) => {
      const key = `${point[0]},${point[1]}`;
      const found = memo.get(key);
      if (found !== undefined) return found;
      const cost = clearance.every((offset) => {
        const probe = add(point, offset, 1);
        return !solid(probe) && within(probe) === inside;
      }) ? 1 : Infinity;
      memo.set(key, cost);
      return cost;
    };
    return (start: Point, end: Point) => {
      if (legalLine(start, end, 0.56, inside)) return [start, end];
      if (!inside) {
        const relative = add(end, plan.gate, -1);
        const side = relative[0] * across[0] + relative[1] * across[1] < 0 ? -1 : 1;
        const inward = relative[0] * plan.facing[0] + relative[1] * plan.facing[1];
        for (const verge of [2.4, 4.7, 7.3]) {
          const x = side * (halfWidth + verge);
          const via = inward > courtDepth + 0.8 ? [start, at(x, -verge), at(x, courtDepth + verge), end]
            : [start, at(x, -verge), end];
          if (via.slice(1).every((point, index) => legalLine(via[index], point, 0.56, false))) return via;
        }
      }
      const bounds = boxOf([start, end, ...plan.court]);
      const pad = inside ? 1 : 12;
      const origin: Point = [Math.max(frame.origin[0], bounds.minX - pad), Math.max(frame.origin[1], bounds.minY - pad)];
      const edgeX = Math.min(frame.origin[0] + frame.size[0], bounds.maxX + pad);
      const edgeY = Math.min(frame.origin[1] + frame.size[1], bounds.maxY + pad);
      const window = { origin, size: [edgeX - origin[0], edgeY - origin[1]] as Point };
      const route = findTerrainRoute(start, end, { window, costAt, minCost: 1, gridStep: inside ? 1.45 : 1.9, sampleSize: 0.45 });
      return route && route.cost <= distance(start, end) + (inside ? 14 : 33)
        && route.points.slice(1).every((point, index) => legalLine(route.points[index], point, 0.49, inside)) ? route.points : null;
    };
  };
  const fromOutside = paths(false);
  const fromInside = paths(true);
  const frontOutside = [-2.7, -2.05, -1.45].map((step) => add(plan.gate, plan.facing, step))
    .find((point) => !solid(point)) ?? add(plan.gate, plan.facing, -1.45);
  const frontStage = [-7.8, -6.2, -4.7, -3.4].map((step) => add(plan.gate, plan.facing, step))
    .find((point) => legalLine(point, frontOutside, 0.55, false)) ?? frontOutside;
  const entries: SettlementSiegeEntry[] = [{ id: 'gate-front', kind: 'gate', wall: 'front', position: plan.gate,
    outside: frontOutside, inside: add(plan.gate, plan.facing, 1.7), openingWidth: plan.openingWidth,
    approach: distance(frontStage, frontOutside) > 0.01 ? [frontStage, frontOutside] : [frontOutside], strengthFactor: 1 }];
  const wallPositions: SettlementWallPosition[] = [];
  const high = plan.level >= 4 && rank >= 2;
  function geometry(wall: SettlementWall, fraction: number, inner = 1.72) {
    const index = walls.indexOf(wall);
    const a = plan.court[index];
    const b = plan.court[(index + 1) % plan.court.length];
    const length = distance(a, b);
    const tangent: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const inward: Point = [tangent[1], -tangent[0]];
    const position = add(a, tangent, length * fraction);
    return { position, inward, length, outside: add(position, inward, -2.1), inside: add(position, inward, inner) };
  }

  function addEntry(wall: SettlementWall, kind: SettlementSiegeEntry['kind']): boolean {
    const fractions = wall === 'left' ? [0.74, 0.63, 0.32, 0.21, 0.45, 0.55]
      : wall === 'right' ? [0.26, 0.37, 0.68, 0.79, 0.55, 0.45]
        : [0.25, 0.76, 0.37, 0.65, 0.13, 0.87];
    for (const fraction of fractions) {
      const { position, outside, inside, inward, length } = geometry(wall, fraction);
      if (length * Math.min(fraction, 1 - fraction) < (kind === 'gate' ? 2.45 : 1.7)
        || entries.some((entry) => distance(position, entry.position) < (kind === 'gate' ? 4.3 : 3.45))) continue;
      const openingWidth = kind === 'gate' ? plan.level >= 6 ? 2.25 : 1.95 : 0;
      if (!legalLine(outside, inside, openingWidth ? openingWidth / 2 + 0.15 : 0.66)) continue;
      const entryStreet = fromInside(inside, plan.objective);
      if (!entryStreet) continue;
      const approach = fromOutside(frontStage, outside);
      if (!approach) continue;
      const entry: SettlementSiegeEntry = { id: `${kind}-${wall}`, kind, wall, position, outside, inside, openingWidth, approach };
      if (kind === 'gate') entry.strengthFactor = wall === 'back' ? 0.65 : 0.78;
      else {
        const access = add(position, inward, 2.5);
        const station = add(position, inward, 0.88);
        if (!legalLine(station, access, 0.43, true)) continue;
        const stationStreet = fromInside(access, plan.objective);
        if (!stationStreet) continue;
        const stationId = `wall-${wall}-ladder`;
        entry.elevation = elevation;
        entry.stationId = stationId;
        wallPositions.push({ id: stationId, wall, position: station, access, elevation });
        plan.lanes.push({ centerline: stationStreet, width: 0.95 });
      }
      entries.push(entry);
      plan.lanes.push({ centerline: entryStreet, width: 1.1 });
      return true;
    }
    return false;
  }
  if (high) {
    addEntry('left', 'gate');
    addEntry('right', 'gate');
    if (entries.length < 3) addEntry('back', 'gate');
  }
  if (plan.level >= 3 && rank > 0) {
    for (const side of ['left', 'right'] as const) addEntry(side, 'ladder');
    if (!entries.some(({ kind }) => kind === 'ladder')) addEntry('back', 'ladder') || addEntry('front', 'ladder');
  }
  for (const wall of walls) {
    if (rank === 0 || wallPositions.some((position) => position.wall === wall)) continue;
    for (const fraction of [0.32, 0.68, 0.44, 0.55]) {
      const { position, inward, length } = geometry(wall, fraction);
      if (length * Math.min(fraction, 1 - fraction) < 1.9 || entries.some((entry) => distance(position, entry.position) < 2.1)) continue;
      const station = add(position, inward, 0.93);
      const access = add(position, inward, 2.35);
      if (!legalLine(station, access, 0.43, true)) continue;
      const stationStreet = fromInside(access, plan.objective);
      if (!stationStreet) continue;
      wallPositions.push({ id: `wall-${wall}`, wall, position: station, access, elevation });
      plan.lanes.push({ centerline: stationStreet, width: 0.95 });
      break;
    }
  }
  return { entries, wallPositions };
}

export function settlementLaneAt(plan: SettlementPlan, point: Point): boolean {
  if (distance(plan.gate, point) > 66) return false;
  return inFootprint(point, plan.court)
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
  return hill * hill * slope + keep * keep * plan.citadel.tier * 0.36;
}

export function settlementElevationBounds(plan: SettlementPlan): Box {
  const [x, y] = plan.objective;
  const [keepX, keepY] = plan.citadel.origin;
  const radius = 20 + plan.citadel.tier * 2;
  return {
    minX: Math.min(x - radius, keepX - 16), minY: Math.min(y - radius, keepY - 16),
    maxX: Math.max(x + radius, keepX + 16), maxY: Math.max(y + radius, keepY + 16),
  };
}

export function tacticalSettlementTerrain(field: BattleWindow,
  { cityId, gateOpen, settlement }: { cityId?: string; gateOpen?: boolean; settlement?: SettlementPlan } = {}): BattleTerrain {
  const world = (point: Point) => tacticalToWorld(point, field);
  return {
    costAt: (point) => {
      const place = world(point);
      if (settlement && settlementObstructs(settlement, place)) return Infinity;
      const cost = landCost(place, { window: field, cityId, gateOpen });
      return cost === 1.5 && settlement && settlementLaneAt(settlement, place) ? 1 : cost;
    },
    blocksSight: (from, to) => {
      const a = world(from);
      const b = world(to);
      return Boolean(settlement && settlementBlocksSight(settlement, a, b)) || terrainBlocksSight(a, b);
    },
    forestAt: (point) => {
      const place = world(point);
      return worldForestAt(place) && !(settlement && settlementLaneAt(settlement, place));
    },
    ...(settlement ? { elevationAt: (point: Point) => settlementElevation(settlement, world(point)) } : {}),
  };
}
