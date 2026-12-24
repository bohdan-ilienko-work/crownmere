import { isWithin } from './geometry';
import type { BoardBounds } from './geometry';
import { atlas, landscape, worldLandmasses } from '@crownmere/simulation';
import type { Point } from '@crownmere/simulation';

export function contains(point: Point, ring: readonly Point[]) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [x, y] = ring[index];
    const [beforeX, beforeY] = ring[previous];
    if ((y > point[1]) !== (beforeY > point[1]) &&
        point[0] < x + (beforeX - x) * (point[1] - y) / (beforeY - y)) inside = !inside;
  }
  return inside;
}

export function extents(points: readonly Point[]): BoardBounds {
  return { minX: Math.min(...points.map(([x]) => x)), minY: Math.min(...points.map(([, y]) => y)),
    maxX: Math.max(...points.map(([x]) => x)), maxY: Math.max(...points.map(([, y]) => y)) };
}

export function intersects(a: BoardBounds, b: BoardBounds) {
  return a.minX <= b.maxX && a.minY <= b.maxY && a.maxX >= b.minX && a.maxY >= b.minY;
}

export const forestAreas = landscape.forests.map((forest) => ({ ...forest, bounds: extents(forest.ring) }));

export const landAreas = worldLandmasses.map(({ id, ring }) => ({ id, ring, bounds: extents(ring) }));

export const decorWindow = { origin: [0, 0] as const, size: atlas.coordinates.dimensions };

export function forestAt(point: Point, forests: typeof forestAreas) {
  return forests.find(({ bounds, ring }) => isWithin(point, bounds) && contains(point, ring));
}

export const WORLD_BOUNDS: BoardBounds = { minX: 0, minY: 0, maxX: atlas.coordinates.dimensions[0], maxY: atlas.coordinates.dimensions[1] };
