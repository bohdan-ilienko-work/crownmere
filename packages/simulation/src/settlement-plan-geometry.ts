import type { Point } from './atlas';
import { ringContains } from './settlement-fortifications';

export type Frame = (across: number, inward: number) => Point;
export type Box = { minX: number; minY: number; maxX: number; maxY: number };

export const distance = (a: Point, b: Point) => {
  const x = a[0] - b[0];
  const y = a[1] - b[1];
  return Math.sqrt(x * x + y * y);
};
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const add = (point: Point, axis: Point, length: number): Point => [point[0] + axis[0] * length, point[1] + axis[1] * length];

export function boxOf(points: readonly Point[]): Box {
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

export function boxesOverlap(a: Box, b: Box, gap = 0): boolean {
  return a.minX <= b.maxX + gap && a.maxX + gap >= b.minX && a.minY <= b.maxY + gap && a.maxY + gap >= b.minY;
}

function cross([ax, ay]: Point, [bx, by]: Point, [px, py]: Point): number {
  return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
}

export function inFootprint(point: Point, footprint: readonly Point[]): boolean {
  return footprint.every((vertex, index) => cross(vertex, footprint[(index + 1) % footprint.length], point) <= 1e-8);
}

export function segmentCrosses(a: Point, b: Point, c: Point, d: Point): boolean {
  return Math.min(a[0], b[0]) <= Math.max(c[0], d[0]) && Math.max(a[0], b[0]) >= Math.min(c[0], d[0])
    && Math.min(a[1], b[1]) <= Math.max(c[1], d[1]) && Math.max(a[1], b[1]) >= Math.min(c[1], d[1])
    && cross(a, b, c) * cross(a, b, d) <= 0
    && cross(c, d, a) * cross(c, d, b) <= 0;
}

export function segmentHits(a: Point, b: Point, footprint: readonly Point[]): boolean {
  return ringContains(a, footprint) || ringContains(b, footprint)
    || footprint.some((vertex, index) => segmentCrosses(a, b, vertex, footprint[(index + 1) % footprint.length]));
}

export function outlinesCross(a: readonly Point[], b: readonly Point[]): boolean {
  return a.some((vertex, index) => b.some((other, edge) =>
    segmentCrosses(vertex, a[(index + 1) % a.length], other, b[(edge + 1) % b.length])));
}

export function wardOutline(points: readonly Point[]): Point[] {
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

export function closestOnSegment([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): Point {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? clamp(((x - ax) * dx + (y - ay) * dy) / length, 0, 1) : 0;
  return [ax + t * dx, ay + t * dy];
}

export function lineDistance(point: Point, line: readonly Point[]): number {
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

export function sampleFootprint(at: Frame, across: number, inward: number, width: number, depth: number, accepts: (point: Point) => boolean, spacing = 0.5): boolean {
  const columns = Math.max(2, Math.ceil(width / spacing));
  const rows = Math.max(2, Math.ceil(depth / spacing));
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
    if (!accepts(at(across + (column / columns - 0.5) * width, inward + (row / rows - 0.5) * depth))) return false;
  }
  return true;
}

export function rectangle(at: Frame, across: number, inward: number, width: number, depth: number): Point[] {
  const x = width / 2;
  const y = depth / 2;
  return [at(across - x, inward - y), at(across + x, inward - y), at(across + x, inward + y), at(across - x, inward + y)];
}

export function bastionOutline([x, y]: Point, radius: number): Point[] {
  return Array.from({ length: 8 }, (_, index) => {
    const angle = -Math.PI * index / 4;
    return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
  });
}
