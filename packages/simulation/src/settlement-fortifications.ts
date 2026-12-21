import type { Point } from './atlas';

export type SettlementWall = 'front' | 'right' | 'back' | 'left';
export type SettlementWallLayer = 'outer' | 'inner';
export type SettlementWallMaterial = 'palisade' | 'timber' | 'stone';

export interface SettlementWallSegment {
  id: string;
  from: Point;
  to: Point;
  layer: SettlementWallLayer;
  height: number;
  inward: Point;
}

export interface SettlementWallSection {
  id: string;
  wallId: string;
  from: Point;
  to: Point;
  strength: number;
  damageResistance: number;
}

export interface SettlementWallRing {
  id: SettlementWallLayer;
  material?: SettlementWallMaterial;
  perimeter: readonly Point[];
  height: number;
}

type Frame = (across: number, inward: number) => Point;
type WallEdge = SettlementWallSegment & { side: SettlementWall; length: number };

export function ringContains(point: Point, ring: readonly Point[]): boolean {
  const [x, y] = point;
  let inside = false;
  for (let index = 0; index < ring.length; index++) {
    const [ax, ay] = ring[index];
    const [bx, by] = ring[(index + 1) % ring.length];
    const side = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (Math.abs(side) <= 1e-8 && x >= Math.min(ax, bx) - 1e-8 && x <= Math.max(ax, bx) + 1e-8
      && y >= Math.min(ay, by) - 1e-8 && y <= Math.max(ay, by) + 1e-8) return true;
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

export function wallSegmentDistance(point: Point, from: Point, to: Point): number {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const x = point[0] - from[0];
  const y = point[1] - from[1];
  const fraction = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - dx * fraction, y - dy * fraction);
}

/** Subdivide each unoccupied part of a curtain, with room for a column to pass. */
export function wallSectionSpans(length: number, reserved: readonly Point[]): Point[] {
  const spans: Point[] = [];
  const minimum = 2.45;
  let start = 0;
  for (const [left, right] of [...reserved, [length, length] as Point].sort(([a], [b]) => a - b)) {
    const end = Math.min(left, length);
    const width = end - start;
    if (width >= minimum) {
      const count = Math.min(Math.floor(width / minimum), Math.max(1, Math.round(width / 3.25)));
      for (let index = 0; index < count; index++) {
        spans.push([start + width * index / count, start + width * (index + 1) / count]);
      }
    }
    start = Math.max(start, right);
  }
  return spans;
}

export function ringDistance(point: Point, ring: readonly Point[]): number {
  let nearest = Infinity;
  for (let index = 0; index < ring.length; index++) {
    nearest = Math.min(nearest, wallSegmentDistance(point, ring[index], ring[(index + 1) % ring.length]));
  }
  return nearest;
}

export function fortifiedRing(at: Frame, half: number, front: number, back: number, seed: number, detail: number): Point[] {
  const depth = back - front;
  const scale = Math.min(half * 0.39, depth * 0.22) * detail;
  const cut = (index: number) => scale * (0.32 + ((seed * (7 + index * 6) + index * 29) % 17) / 22);
  const local: Point[] = [
    [-half + cut(0), front], [half - cut(1), front],
    [half, front + cut(2)], [half, back - cut(3)],
    [half - cut(4), back], [-half + cut(5), back],
    [-half, back - cut(6)], [-half, front + cut(7)],
  ];
  if (half >= 9.5 && depth >= 17 && seed % 3 !== 0) {
    const sign = seed % 2 ? 1 : -1;
    const offset = Math.min(1.6, half * 0.1) * detail;
    const jog: Point[] = [[sign * (half - offset), front + depth * 0.35],
      [sign * (half - offset * 0.52), front + depth * 0.62]];
    local.splice(sign > 0 ? 3 : 7, 0, ...(sign > 0 ? jog : jog.reverse()));
  }
  return local.map(([x, y]) => at(x, y));
}

export function ringEdges(ring: SettlementWallRing, facing: Point): WallEdge[] {
  return ring.perimeter.map((from, index) => {
    const to = ring.perimeter[(index + 1) % ring.perimeter.length];
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    const inward: Point = [dy / length, -dx / length];
    const depth = inward[0] * facing[0] + inward[1] * facing[1];
    const across = -inward[0] * facing[1] + inward[1] * facing[0];
    const side = Math.abs(depth) > Math.abs(across) ? depth > 0 ? 'front' : 'back' : across > 0 ? 'left' : 'right';
    const id = `${ring.id}-${index}`;
    return { id, from, to, layer: ring.id, height: ring.height, inward, side, length };
  });
}
