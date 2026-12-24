import { Surface } from './geometry';
import type { BoardBounds } from './geometry';
import { extents, intersects } from './terrain-spatial';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';
import { atlas, worldLandmasses } from '@crownmere/simulation';
import type { Point } from '@crownmere/simulation';

export interface ProvinceColor {
  provinceId: string;
  color: string;
}

type Triangle = readonly [Point, Point, Point];

function sideOf(a: Point, b: Point, p: Point) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

export function areaOf(ring: readonly Point[]) {
  return ring.reduce((signed, [x, y], index) => {
    const [nextX, nextY] = ring[(index + 1) % ring.length];
    return signed + x * nextY - y * nextX;
  }, 0);
}

function landTriangles(outline: readonly Point[]): Triangle[] {
  const ring = areaOf(outline) > 0 ? [...outline] : [...outline].reverse();
  const triangles: Triangle[] = [];
  while (ring.length > 2) {
    const index = ring.findIndex((middle, current) => {
      const start = ring[(current + ring.length - 1) % ring.length];
      const end = ring[(current + 1) % ring.length];
      return sideOf(start, middle, end) > 1e-8 && !ring.some((point) => point !== start && point !== middle && point !== end &&
        sideOf(start, middle, point) > 1e-8 && sideOf(middle, end, point) > 1e-8 && sideOf(end, start, point) > 1e-8);
    });
    if (index < 0) break;
    triangles.push([ring[(index + ring.length - 1) % ring.length], ring[index], ring[(index + 1) % ring.length]]);
    ring.splice(index, 1);
  }
  return triangles;
}

export const landPieces = worldLandmasses.flatMap(({ ring, id }) => landTriangles(ring)
  .map((triangle) => ({ triangle, bounds: extents(triangle), id })));

export function limitPolygon(subject: readonly Point[], clip: readonly Point[]) {
  const direction = Math.sign(areaOf(clip));
  let polygon = [...subject];
  for (let index = 0; index < clip.length && polygon.length; index += 1) {
    const a = clip[index];
    const b = clip[(index + 1) % clip.length];
    const next: Point[] = [];
    let from = polygon[polygon.length - 1];
    let before = direction * sideOf(a, b, from);
    for (const to of polygon) {
      const after = direction * sideOf(a, b, to);
      if ((before < 0) !== (after < 0)) {
        const weight = before / (before - after);
        next.push([from[0] + (to[0] - from[0]) * weight, from[1] + (to[1] - from[1]) * weight]);
      }
      if (after >= 0) next.push(to);
      from = to;
      before = after;
    }
    polygon = next;
  }
  return polygon;
}

function limitLine(a: Point, b: Point, triangle: Triangle) {
  let min = 0;
  let max = 1;
  for (let index = 0; index < triangle.length; index += 1) {
    const from = triangle[index];
    const to = triangle[(index + 1) % triangle.length];
    const start = sideOf(from, to, a);
    const end = sideOf(from, to, b);
    if (start < 0 && end < 0) return undefined;
    if (start < 0) min = Math.max(min, start / (start - end));
    if (end < 0) max = Math.min(max, start / (start - end));
  }
  const along = (at: number): Point => [a[0] + (b[0] - a[0]) * at, a[1] + (b[1] - a[1]) * at];
  return max > min ? [along(min), along(max)] as const : undefined;
}

export function provinceBorders(surface: Surface, bounds: BoardBounds) {
  const visible = landPieces.filter((piece) => intersects(bounds, piece.bounds));
  for (const province of atlas.provinces) {
    const ring = province.unclippedLandCell;
    for (let index = 0; index < ring.length; index += 1) {
      const edge = [ring[index], ring[(index + 1) % ring.length]] as const;
      const edgeBounds = extents(edge);
      for (const piece of visible) {
        if (piece.id !== province.landmassId || !intersects(edgeBounds, piece.bounds)) continue;
        const line = limitLine(...edge, piece.triangle);
        if (line) surface.ribbon(line, 0.60, 0.028, '#697957');
      }
    }
  }
}

export function drawOwnership(scene: Scene, material: Material, bounds: BoardBounds, ownership: readonly ProvinceColor[]) {
  const surface = new Surface(bounds);
  const colors = new Map(ownership.map(({ provinceId, color }) => [provinceId, color]));
  for (const province of atlas.provinces) {
    const shade = colors.get(province.id);
    if (!shade) continue;
    const provinceBounds = extents(province.unclippedLandCell);
    for (const { triangle, bounds: pieceBounds, id } of landPieces) {
      if (id !== province.landmassId || !intersects(provinceBounds, pieceBounds)) continue;
      const cell = limitPolygon(triangle, province.unclippedLandCell);
      if (cell.length >= 3) surface.polygon(cell, 0.033, shade);
    }
  }
  const mesh = surface.mesh('Province ownership overlay', scene, material);
  mesh.freezeWorldMatrix();
  return mesh;
}
