import { atlas, landCost } from './atlas';
import type { BattleWindow, Point } from './atlas';

export const whiteBraidCampCity = 'P14';

export const CAMP_PROP_FOOTPRINTS = {
  pavilion: [5.2, 5],
  tent: [3.8, 4],
  canopy: [4, 3],
  rack: [2.4, 1.3],
  supplies: [2, 1.9],
  banner: [1, 0.8],
  hearth: [2, 2],
  bench: [1.8, 0.7],
  wagon: [3.2, 5.2],
  cart: [2.4, 3.4],
  workbench: [2.2, 1.35],
} as const;

export type TacticalCampPropKind = keyof typeof CAMP_PROP_FOOTPRINTS;
export type TacticalCampLayout = 'original' | 'populated';
export interface TacticalCampProp {
  kind: TacticalCampPropKind;
  center: Point;
  angle?: number;
  scale?: number;
  seed?: number;
  accent?: 'navy' | 'rust' | 'olive';
}

export interface TacticalCampWall {
  from: Point;
  to: Point;
  width: number;
  height: number;
  style: 'palisade' | 'fence';
}

export interface TacticalCampGate {
  position: Point;
  outside: Point;
  inside: Point;
  width: number;
}

export interface TacticalCampPlan {
  cityId: string;
  center: Point;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  outline: readonly Point[];
  lanes: readonly (readonly Point[])[];
  walls: readonly TacticalCampWall[];
  gates: readonly TacticalCampGate[];
  props: readonly TacticalCampProp[];
  obstacles: readonly (readonly Point[])[];
  sightObstacles: readonly (readonly Point[])[];
}

const campOutline: readonly Point[] = [
  [-10.7, -6.5], [-7.4, -9.3], [3.9, -9.05], [9.1, -6.8], [10.5, -0.8],
  [9.0, 5.7], [3.1, 8.5], [-6.6, 8.65], [-10.2, 4.65], [-11.1, -0.4],
];
const gateWidth = 6.7;
const worldWindow = { origin: [0, 0] as const, size: atlas.coordinates.dimensions };
const eps = 1e-8;

function rotateAt(center: Point, [x, y]: Point, angle: number): Point {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [center[0] + x * c - y * s, center[1] + x * s + y * c];
}

function between(a: Point, b: Point, fraction: number): Point {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

function distance(a: Point, b: Point) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function sideOf(a: Point, b: Point, point: Point) {
  return (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);
}

function contains(ring: readonly Point[], point: Point) {
  return ring.every((from, index) => sideOf(from, ring[(index + 1) % ring.length], point) >= -eps);
}

function edgeDistance(point: Point, from: Point, to: Point) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = dx * dx + dy * dy;
  const along = length ? Math.max(0, Math.min(1, ((point[0] - from[0]) * dx + (point[1] - from[1]) * dy) / length)) : 0;
  return Math.hypot(point[0] - from[0] - along * dx, point[1] - from[1] - along * dy);
}

function intersects(a: Point, b: Point, c: Point, d: Point) {
  return Math.max(a[0], b[0]) + eps >= Math.min(c[0], d[0]) && Math.max(c[0], d[0]) + eps >= Math.min(a[0], b[0])
    && Math.max(a[1], b[1]) + eps >= Math.min(c[1], d[1]) && Math.max(c[1], d[1]) + eps >= Math.min(a[1], b[1])
    && sideOf(a, b, c) * sideOf(a, b, d) <= eps && sideOf(c, d, a) * sideOf(c, d, b) <= eps;
}

function segmentsDistance(a: Point, b: Point, c: Point, d: Point) {
  return intersects(a, b, c, d) ? 0
    : Math.min(edgeDistance(a, c, d), edgeDistance(b, c, d), edgeDistance(c, a, b), edgeDistance(d, a, b));
}

function footprint(center: Point, width: number, depth: number, angle: number) {
  return [[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2]]
    .map(([x, y]) => rotateAt(center, [x, y], angle));
}

function gateAt(from: Point, to: Point): TacticalCampGate {
  const position = between(from, to, 0.5);
  const length = distance(from, to);
  const outside: Point = [(to[1] - from[1]) / length, (from[0] - to[0]) / length];
  return {
    position, width: gateWidth,
    outside: [position[0] + outside[0] * 3.6, position[1] + outside[1] * 3.6],
    inside: [position[0] - outside[0] * 3.2, position[1] - outside[1] * 3.2],
  };
}

type RoadSpan = { from: Point; to: Point; halfWidth: number };
function roadsNear(gate: Point): RoadSpan[] {
  return atlas.roads.flatMap(({ centerline, width }) => centerline.slice(1).flatMap((to, i) => {
    const from = centerline[i];
    return edgeDistance(gate, from, to) <= 46 ? [{ from, to, halfWidth: width / 2 }] : [];
  }));
}

function roadFree(ring: readonly Point[], roads: readonly RoadSpan[]) {
  return roads.every(({ from, to, halfWidth }) => !contains(ring, from) && !contains(ring, to)
    && ring.every((point, index) => segmentsDistance(point, ring[(index + 1) % ring.length], from, to) > halfWidth + 0.75));
}

function dry(point: Point) {
  return landCost(point, { window: worldWindow }) === 1;
}

function usableSite(center: Point, angle: number, ring: readonly Point[], roads: readonly RoadSpan[]) {
  if (!dry(center) || !ring.every(dry) || !roadFree(ring, roads)) return false;
  for (let x = -10.25; x < 10.5; x += 1.35) {
    for (let y = -8.75; y < 8.8; y += 1.35) {
      const point = rotateAt(center, [x, y], angle);
      if (contains(ring, point) && !dry(point)) return false;
    }
  }
  for (const index of [1, 6]) {
    const gate = gateAt(ring[index], ring[index + 1]);
    const theta = Math.atan2(gate.outside[1] - gate.position[1], gate.outside[0] - gate.position[0]);
    for (const length of [0.55, 1.6, 2.65, 3.55]) {
      for (const lane of [-2.7, -1.35, 0, 1.35, 2.7]) {
        const point = rotateAt(gate.position, [length, lane], theta);
        const cost = landCost(point, { window: worldWindow });
        if (!(cost === 1 || (cost > 0 && cost < 1))) return false;
      }
    }
  }
  return true;
}

function roadWalk(gates: readonly TacticalCampGate[], outline: readonly Point[], roads: readonly RoadSpan[]) {
  function safeLeg(from: Point, to: Point, angle: number) {
    const steps = Math.max(1, Math.ceil(distance(from, to) / 0.6));
    for (let index = 0; index <= steps; index++) {
      const point = between(from, to, index / steps);
      for (const side of [-0.62, 0, 0.62]) {
        const sample = rotateAt(point, [0, side], angle);
        if (landCost(sample, { window: worldWindow }) > 1 || contains(outline, sample)) return false;
      }
    }
    return true;
  }
  let best: readonly Point[] | undefined;
  let shortest = 9.5;
  for (const gate of gates) {
    const tangent = Math.atan2(gate.outside[1] - gate.position[1], gate.outside[0] - gate.position[0]);
    const lead = rotateAt(gate.outside, [1.12, 0], tangent);
    if (!safeLeg(gate.outside, lead, tangent)) continue;
    for (const { from, to } of roads) {
      const dx = to[0] - from[0];
      const dy = to[1] - from[1];
      const squared = dx * dx + dy * dy;
      if (!squared) continue;
      const turn = Math.max(0, Math.min(1, ((lead[0] - from[0]) * dx + (lead[1] - from[1]) * dy) / squared));
      const join = between(from, to, turn);
      const length = distance(gate.outside, join);
      if (length < 1.8 || length >= shortest) continue;
      const direction = Math.atan2(join[1] - lead[1], join[0] - lead[0]);
      if (Math.cos(direction - tangent) < -0.22 || !safeLeg(lead, join, direction)) continue;
      shortest = length;
      best = [gate.outside, lead, between(lead, join, 0.46), join];
    }
  }
  return best;
}

type CampPropSlot = readonly [TacticalCampPropKind, Point, number, number, NonNullable<TacticalCampProp['accent']>];

const originalLayout: readonly CampPropSlot[] = [
  ['pavilion', [5.15, -4.7], 0.12, 0.9, 'navy'],
  ['tent', [6.35, 1.75], -0.18, 0.88, 'rust'],
  ['tent', [-7.7, 2.5], 0.25, 0.82, 'navy'],
  ['canopy', [-6.9, -4.55], 0.06, 0.75, 'olive'],
  ['supplies', [-8.05, -0.95], -0.10, 0.76, 'rust'],
  ['rack', [8.2, -1.30], Math.PI / 2, 0.72, 'navy'],
  ['hearth', [2.95, 4.4], 0, 0.82, 'navy'],
  ['bench', [4.6, 5.1], 0.22, 0.79, 'olive'],
  ['banner', [2.3, -7.1], 0, 0.88, 'navy'],
];

const populatedLayout: readonly CampPropSlot[] = [
  // The western tent line opens onto the road through camp. Its supply awning sits near the north gate.
  ['tent', [-7.55, -0.85], 1.48, 0.68, 'navy'],
  ['tent', [-7.55, 2.6], 1.68, 0.79, 'olive'],
  ['tent', [-6.48, 5.82], 1.54, 0.61, 'navy'],
  ['canopy', [-7.0, -4.74], 0.17, 0.75, 'olive'],
  ['cart', [-6.53, -7.20], 1.56, 0.64, 'olive'],
  ['workbench', [-5.91, -2.82], 0.08, 0.60, 'navy'],
  ['supplies', [-9.55, -2.72], -0.21, 0.58, 'rust'],
  ['supplies', [-9.7, 0.96], 0.14, 0.50, 'olive'],
  // The command tents leave space for the eastern wagon and its unloading shelter.
  ['pavilion', [4.45, -5.10], -0.06, 0.89, 'navy'],
  ['tent', [8.02, -1.02], -1.47, 0.60, 'rust'],
  ['tent', [4.00, 0.95], -1.5, 0.76, 'navy'],
  ['tent', [7.46, 2.14], -1.74, 0.55, 'rust'],
  ['canopy', [6.92, 4.90], -0.26, 0.61, 'rust'],
  ['wagon', [3.63, 5.78], 1.55, 0.68, 'rust'],
  ['bench', [2.45, 3.09], 0.27, 0.68, 'navy'],
  ['hearth', [7.78, -4.98], 0.16, 0.61, 'rust'],
  ['supplies', [2.46, 7.72], -0.2, 0.42, 'olive'],
  ['banner', [1.89, -7.93], 0.01, 0.78, 'navy'],
];

function ringClearance(a: readonly Point[], b: readonly Point[], clearance: number) {
  return !contains(a, b[0]) && !contains(b, a[0])
    && a.every((from, i) => b.every((to, j) =>
      segmentsDistance(from, a[(i + 1) % a.length], to, b[(j + 1) % b.length]) >= clearance));
}

function laneClearance(ring: readonly Point[], lane: readonly Point[], clearance: number) {
  return lane.every((from, index) => {
    const to = lane[index + 1];
    return !contains(ring, from) && (!to || ring.every((a, i) =>
      segmentsDistance(a, ring[(i + 1) % ring.length], from, to) >= clearance));
  });
}

function buildCamp(cityId: string, center: Point, angle: number, outline: readonly Point[], roads: readonly RoadSpan[],
  layout: TacticalCampLayout): TacticalCampPlan {
  const walls: TacticalCampWall[] = [];
  const gates: TacticalCampGate[] = [];
  for (let index = 0; index < outline.length; index += 1) {
    const from = outline[index];
    const to = outline[(index + 1) % outline.length];
    const style = index >= 6 ? 'fence' : 'palisade';
    const profile = { style, width: style === 'palisade' ? 0.48 : 0.36, height: style === 'palisade' ? 1.48 : 0.96 } as const;
    if (index === 1 || index === 6) {
      const opening = gateWidth / (2 * distance(from, to));
      walls.push({ from, to: between(from, to, 0.5 - opening), ...profile },
        { from: between(from, to, 0.5 + opening), to, ...profile });
      gates.push(gateAt(from, to));
    } else {
      walls.push({ from, to, ...profile });
    }
  }
  const at = (point: Point) => rotateAt(center, point, angle);
  const [front, back] = gates;
  const mainLane = [front.outside, front.position, front.inside, at([-1.65, -0.6]),
    back.inside, back.position, back.outside];
  const approach = roadWalk(gates, outline, roads);
  const lanes = approach ? [mainLane, approach] : [mainLane];
  const bounds = {
    minX: Math.min(...outline.map(([x]) => x)) - 0.25, minY: Math.min(...outline.map(([, y]) => y)) - 0.25,
    maxX: Math.max(...outline.map(([x]) => x)) + 0.25, maxY: Math.max(...outline.map(([, y]) => y)) + 0.25,
  };
  const wallFootprints = walls.map(({ from, to, width }) =>
    footprint(between(from, to, 0.5), distance(from, to) + width * 0.40, width, Math.atan2(to[1] - from[1], to[0] - from[0])));
  const props: TacticalCampProp[] = [];
  const obstacles = [...wallFootprints];
  const sightObstacles = wallFootprints.filter((_, index) => walls[index].style === 'palisade');
  for (const [kind, local, rotation, scale, accent] of layout === 'original' ? originalLayout : populatedLayout) {
    const prop = { kind, center: at(local), angle: angle + rotation, seed: props.length * 971 + 1381, scale, accent };
    const [width, depth] = CAMP_PROP_FOOTPRINTS[kind];
    const ring = footprint(prop.center, width * scale, depth * scale, prop.angle);
    if (!ring.every((point) => contains(outline, point))) continue;
    if (layout === 'populated' && (!laneClearance(ring, mainLane, 3.04)
      || obstacles.some((occupied) => !ringClearance(ring, occupied, 0.11)))) continue;
    props.push(prop);
    if (kind !== 'banner') obstacles.push(ring);
    if (kind === 'tent' || kind === 'pavilion' || kind === 'canopy') sightObstacles.push(ring);
  }
  return { cityId, center, bounds, outline, lanes, walls, gates, props, obstacles, sightObstacles };
}

function chooseCamp(cityId: string, layout: TacticalCampLayout): TacticalCampPlan | undefined {
  const city = atlas.provinces.find(({ id }) => id === cityId);
  if (!city) return;
  const roads = roadsNear(city.gate);
  for (let radius = 11; radius <= 27; radius += 2) {
    for (let index = 0; index < 24; index += 1) {
      const bearing = Math.PI / 2 + index * Math.PI / 12;
      const center = rotateAt(city.gate, [radius, 0], bearing);
      const road = roads.reduce<RoadSpan | undefined>((near, span) => !near
        || edgeDistance(center, span.from, span.to) < edgeDistance(center, near.from, near.to) ? span : near, undefined);
      const angle = road ? Math.atan2(road.to[1] - road.from[1], road.to[0] - road.from[0]) : bearing - Math.PI / 2;
      for (const turn of [0.11, -0.25, 0.41]) {
        const facing = angle + turn;
        const outline = campOutline.map((point) => rotateAt(center, point, facing));
        if (usableSite(center, facing, outline, roads)) return buildCamp(city.id, center, facing, outline, roads, layout);
      }
    }
  }
}

const camps = new Map<string, TacticalCampPlan | undefined>();
export function planTacticalCamp(field: BattleWindow, cityId: string, layout: TacticalCampLayout = 'populated'): TacticalCampPlan | undefined {
  const key = `${cityId}/${layout}`;
  if (!camps.has(key)) camps.set(key, chooseCamp(cityId, layout));
  const camp = camps.get(key);
  if (!camp) return;
  const [x, y] = field.origin;
  const [width, depth] = field.size;
  const { minX, minY, maxX, maxY } = camp.bounds;
  return maxX >= x && minX <= x + width && maxY >= y && minY <= y + depth ? camp : undefined;
}

function within({ minX, minY, maxX, maxY }: TacticalCampPlan['bounds'], [x, y]: Point, margin = 0) {
  return x >= minX - margin && x <= maxX + margin && y >= minY - margin && y <= maxY + margin;
}

export function tacticalCampObstructs(plan: TacticalCampPlan, point: Point) {
  return within(plan.bounds, point) && plan.obstacles.some((ring) => contains(ring, point));
}

export function tacticalCampContains(plan: TacticalCampPlan, point: Point, margin = 0) {
  if (!within(plan.bounds, point, margin)) return false;
  return contains(plan.outline, point) || (margin > 0 && plan.outline.some((from, index) =>
    edgeDistance(point, from, plan.outline[(index + 1) % plan.outline.length]) <= margin));
}

export function tacticalCampBlocksSight(plan: TacticalCampPlan, from: Point, to: Point) {
  const { minX, minY, maxX, maxY } = plan.bounds;
  if (Math.max(from[0], to[0]) < minX || Math.min(from[0], to[0]) > maxX
    || Math.max(from[1], to[1]) < minY || Math.min(from[1], to[1]) > maxY) return false;
  return plan.sightObstacles.some((ring) => contains(ring, from) || contains(ring, to)
    || ring.some((point, index) => intersects(from, to, point, ring[(index + 1) % ring.length])));
}
