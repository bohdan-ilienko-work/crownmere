import { atlas } from './atlas-layout';
import type { Point } from './atlas-layout';

export interface BattleWindow {
  origin: Point;
  size: Point;
}

function clamp(value: number, lower: number, upper: number): number {
  return Math.min(upper, Math.max(lower, value));
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function interpolate(a: Point, b: Point, fraction: number): Point {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

export function unitVector(from: Point, to: Point): Point {
  const length = distance(from, to);
  return [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
}

export function offset(point: Point, direction: Point, length: number): Point {
  return [point[0] + direction[0] * length, point[1] + direction[1] * length];
}

export function normal(direction: Point): Point {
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

export function distanceToSegmentSquared(point: Point, start: Point, end: Point): number {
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

export function polygon(ring: readonly Point[]) {
  const xs = ring.map((point) => point[0]);
  const zs = ring.map((point) => point[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  return (point: Point) => point[0] >= minX && point[0] <= maxX && point[1] >= minZ && point[1] <= maxZ && contains(ring, point);
}

export function strip(centerline: readonly Point[], width: number) {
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

export function inWindow(point: Point, { origin, size }: BattleWindow): boolean {
  return point[0] >= origin[0] && point[0] <= origin[0] + size[0]
    && point[1] >= origin[1] && point[1] <= origin[1] + size[1];
}
