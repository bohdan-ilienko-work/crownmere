import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';
import {
  atlas, cityCourtyard, lakeShoalWidth, landCost, landscape, tributaryWidth,
  tacticalCampContains, riverMouths, settlementElevation, settlementElevationBounds, settlementLaneAt, settlementObstructs, waterCost,
  willowThickets, worldCoastlines, worldContinentAt, worldLandmasses, type Point, type SettlementPlan, type TacticalCampPlan,
} from '@crownmere/simulation';
import { Surface, color, distance, isWithin, joinRing, offset, rng, tint, type BoardBounds } from './geometry';
import { drawDirtRoad, nearCampaignRoad } from './roads';
import { drawTacticalGroundDetails, drawTacticalStreamDetails } from './tactical-ground-detail';
import { drawTacticalLand, type tacticalRelief } from './tactical-relief';
import { settlementPaving, type PavementCut } from './settlement-paving';
import { drawCampaignFarms } from './campaign-farms';
import { drawCampaignRidge } from './campaign-ridges';
import { drawCampaignWater } from './campaign-water';
import { drawCampaignShrub, drawCampaignTree } from './campaign-forest';
import { drawTacticalForest } from './tactical-forest';
import { tacticalVegetation } from './tactical-vegetation';
import { drawTacticalCamp } from './tactical-camp';
import { drawCrossings } from './terrain-crossings';
import { drawTerrainCities } from './terrain-city-models';

export { boardSurfaceHeight } from './terrain-crossings';
export { drawCampaignCities, type CampaignCityProfile } from './terrain-city-models';
export type { GateVisual } from './settlement-fortification-models';

const palette = {
  shoal: '#60958C',
  water: '#204B61',
};

const continentalGround = {
  west: { base: '#768C68', moist: '#9CA97C' },
  east: { base: '#A09369', moist: '#B9AD7A' },
  cedar: { base: '#778A64', moist: '#A4A877' },
  amber: { base: '#9C8D65', moist: '#B4A778' },
  crags: { base: '#857E68', moist: '#8E9180' },
};

const woodlandGround = { pine: '#506650', mixed: '#64754F', wetland: '#637E5D' };

function contains(point: Point, ring: readonly Point[]) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [x, y] = ring[index];
    const [beforeX, beforeY] = ring[previous];
    if ((y > point[1]) !== (beforeY > point[1]) &&
        point[0] < x + (beforeX - x) * (point[1] - y) / (beforeY - y)) inside = !inside;
  }
  return inside;
}

function extents(points: readonly Point[]): BoardBounds {
  return { minX: Math.min(...points.map(([x]) => x)), minY: Math.min(...points.map(([, y]) => y)),
    maxX: Math.max(...points.map(([x]) => x)), maxY: Math.max(...points.map(([, y]) => y)) };
}

function intersects(a: BoardBounds, b: BoardBounds) {
  return a.minX <= b.maxX && a.minY <= b.maxY && a.maxX >= b.minX && a.maxY >= b.minY;
}

const forestAreas = landscape.forests.map((forest) => ({ ...forest, bounds: extents(forest.ring) }));
const landAreas = worldLandmasses.map(({ id, ring }) => ({ id, ring, bounds: extents(ring) }));
const decorWindow = { origin: [0, 0] as const, size: atlas.coordinates.dimensions };

function forestAt(point: Point, forests: typeof forestAreas) {
  return forests.find(({ bounds, ring }) => isWithin(point, bounds) && contains(point, ring));
}

export const WORLD_BOUNDS: BoardBounds = { minX: 0, minY: 0, maxX: atlas.coordinates.dimensions[0], maxY: atlas.coordinates.dimensions[1] };

export interface ProvinceColor {
  provinceId: string;
  color: string;
}

type Triangle = readonly [Point, Point, Point];

function sideOf(a: Point, b: Point, p: Point) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

function areaOf(ring: readonly Point[]) {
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

const landPieces = worldLandmasses.flatMap(({ ring, id }) => landTriangles(ring)
  .map((triangle) => ({ triangle, bounds: extents(triangle), id })));

function limitPolygon(subject: readonly Point[], clip: readonly Point[]) {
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

function provinceBorders(surface: Surface, bounds: BoardBounds) {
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

function oceanTiles(surface: Surface, bounds: BoardBounds) {
  const { minX, minY, maxX, maxY } = bounds;
  const swell = 65;
  // At atlas zoom one depth-buffer step can exceed the old 0.012
  // clearance below the land. Lower only the continuous sea bed.
  const seaLevel = -0.084;
  const anchor = (x: number, y: number) => {
    const random = rng(x * 887 + y * 179 + 43);
    return [x + swell * (random() - 0.5) * 0.48, y + swell * (random() - 0.5) * 0.48, seaLevel] as const;
  };
  for (let x = Math.floor(minX / swell) * swell - swell; x <= maxX + swell; x += swell) {
    for (let y = Math.floor(minY / swell) * swell - swell; y <= maxY + swell; y += swell) {
      const random = rng(x * 731 + y * 1531 + 41);
      const light = 0.942 + 0.056 * Math.sin(x * 0.007 + y * 0.012)
        + 0.038 * Math.cos(x * 0.018 - y * 0.015) + random() * 0.078;
      const a = anchor(x, y);
      const b = anchor(x + swell, y);
      const c = anchor(x + swell, y + swell);
      const d = anchor(x, y + swell);
      surface.triangle(a, b, d, tint(palette.water, light));
      surface.triangle(b, c, d, tint(palette.water, light + random() * 0.055));
    }
  }
}

function drawGroundBands(surface: Surface, source: readonly Point[], offsets: readonly number[],
  shades: readonly (string | ReturnType<typeof tint>)[], height: number, closed = false) {
  const points = source.filter((point, index) => !index || distance(point, source[index - 1]) > 1e-8);
  if (points.length < 2) return;
  const normal = (from: Point, to: Point): Point => {
    const length = distance(from, to);
    return length ? [(from[1] - to[1]) / length, (to[0] - from[0]) / length] : [0, 0];
  };
  const stations = points.map((point, index) => {
    const previous = points[index - 1] ?? (closed ? points.at(-1)! : point);
    const next = points[index + 1] ?? (closed ? points[0] : point);
    const left = normal(previous, point);
    const right = normal(point, next);
    const [x, y] = [left[0] + right[0], left[1] + right[1]];
    const length = Math.hypot(x, y);
    const along = next === point ? left : right;
    const projection = (x * along[0] + y * along[1]) / (length || 1);
    const scale = length ? 1 / (length * Math.max(0.57, projection)) : 0;
    return offsets.map((offset) => [point[0] + x * scale * offset, point[1] + y * scale * offset, height] as const);
  });
  const segments = closed ? stations.length : stations.length - 1;
  for (let index = 0; index < segments; index++) {
    const start = stations[index];
    const end = stations[(index + 1) % stations.length];
    for (let band = 0; band < shades.length; band++) {
      surface.quad(start[band], end[band], end[band + 1], start[band + 1], shades[band]);
    }
  }
}

function groundTiles(surface: Surface, bounds: BoardBounds, campaign: boolean) {
  const { minX, minY, maxX, maxY } = bounds;
  for (const { id, ring, bounds: area } of landAreas) {
    if (!intersects({ minX: minX - 18, minY: minY - 18, maxX: maxX + 18, maxY: maxY + 18 }, area)) continue;
    const outside = -Math.sign(areaOf(ring));
    drawGroundBands(surface, ring, [0, 1.2, lakeShoalWidth, lakeShoalWidth * 2.05].map((width) => width * outside),
      ['#B1A276', tint(palette.shoal, 0.91), '#2D6271'], 0.009, true);
    surface.polygon(ring, 0.012, campaign
      ? tint(continentalGround[id].base, 0.75).add(tint(continentalGround[id].moist, 0.25))
      : continentalGround[id].base);
  }
  const step = 12;
  const lattice = (x: number, y: number) => {
    const random = rng(x * 9277 + y * 6803 + 81);
    return [x + step * (random() * 0.49 - 0.245), y + step * (random() * 0.49 - 0.245), 0.020] as const;
  };
  for (let x = Math.floor(bounds.minX / step) * step - step; x < bounds.maxX + step; x += step) {
    for (let y = Math.floor(bounds.minY / step) * step - step; y < bounds.maxY + step; y += step) {
      const random = rng(x * 9277 + y * 6803 + 41);
      const humidity = 0.5 + 0.21 * Math.sin(x * 0.018 + y * 0.011) + 0.18 * Math.cos(y * 0.019 - x * 0.009);
      const broad = 0.06 * (Math.cos(x * 0.037 + y * 0.029) + Math.sin(y * 0.043 - x * 0.012));
      const shade = 1.00 + broad + random() * 0.06;
      const tiling = [x + step * (0.32 + random() * 0.35), y + step * (0.32 + random() * 0.35), 0.020] as const;
      const sample: Point = [tiling[0], tiling[1]];
      const land = landAreas.find(({ ring, bounds: area }) => isWithin(sample, area) && contains(sample, ring));
      if (!land) continue;
      const { base, moist } = continentalGround[land.id];
      const earth = color(base).scale(1 - humidity * 0.39).add(color(moist).scale(humidity * 0.39));
      const biome = campaign && (forestAt(sample, forestAreas)?.palette
        ?? (willowThickets.some(ring => contains(sample, ring)) ? 'wetland' : undefined));
      const terrainColor = biome ? earth.scale(0.39).add(tint(woodlandGround[biome], 0.61)) : earth;
      const corners = [lattice(x, y), lattice(x + step, y), lattice(x + step, y + step), lattice(x, y + step)];
      const inside = corners.map(([u, v]) => contains([u, v], land.ring));
      for (let index = 0; index < corners.length; index += 1) {
        const a = corners[index];
        const b = corners[(index + 1) % corners.length];
        if (inside[index] && inside[(index + 1) % corners.length]) {
          surface.triangle(a, b, tiling, tint(terrainColor, shade + random() * 0.04));
        } else if (campaign) {
          // Follow the coastline instead of ending in a stepped band of
          // dark triangles where a lattice vertex falls over the sea.
          const cell: Point[] = [[a[0], a[1]], [b[0], b[1]], sample];
          const bounds = extents(cell);
          const paint = tint(terrainColor, shade + random() * 0.04);
          for (const piece of landPieces) {
            if (piece.id !== land.id || !intersects(piece.bounds, bounds)) continue;
            const face = limitPolygon(cell, piece.triangle);
            if (face.length >= 3) surface.polygon(face, tiling[2], paint);
          }
        }
      }
    }
  }
}

function waterAndRoads(surface: Surface, bounds: BoardBounds, campaign: boolean, roads = surface,
  curtain?: readonly Point[], cut?: PavementCut, inCourtyard?: (point: Point) => boolean) {
  if (campaign) {
    provinceBorders(surface, bounds);
    drawCampaignWater(surface, bounds);
  }
  const visibleForests = forestAreas.filter((forest) => intersects(forest.bounds, bounds));
  const curtainBounds = curtain && extents(curtain);
  const crossesWard = curtainBounds || inCourtyard ? (point: Point) =>
    Boolean(curtain && curtainBounds && isWithin(point, curtainBounds) && contains(point, curtain)) || !!inCourtyard?.(point) : undefined;
  for (const road of atlas.roads) if (intersects(extents(road.centerline), bounds)) {
    drawDirtRoad(roads, road, (point) => Boolean(forestAt(point, visibleForests)), campaign ? undefined : bounds, crossesWard, cut);
  }
  for (const river of landscape.streams) {
    stream(surface, river.centerline, river.width, -0.009);
    if (!campaign) drawTacticalStreamDetails(surface, bounds, river.centerline, river.width, -0.009);
  }
  for (const river of atlas.water.tributaries) {
    const channel = river.centerline.slice(0, -1);
    stream(surface, channel, tributaryWidth);
    if (!campaign) drawTacticalStreamDetails(surface, bounds, channel, tributaryWidth);
  }
}

function stream(surface: Surface, points: readonly Point[], width: number, elevation = 0) {
  if (points.length < 2) return;
  const height = 0.091 + elevation;
  const edges = [width * 0.135, width * 0.35, width / 2, width / 2 + 0.46, width / 2 + 1.6];
  const colors = ['#487473', '#4D7975', '#729587', '#AC9B72', '#78855F'];
  drawGroundBands(surface, points, [...[...edges].reverse().map((width) => -width), ...edges],
    [...colors.slice(1).reverse(), ...colors], height);
  for (const [center, neighbor] of [[points[0], points[1]], [points.at(-1)!, points.at(-2)!]]) {
    const direction = Math.atan2(center[1] - neighbor[1], center[0] - neighbor[0]);
    const point = (angle: number, radius: number) =>
      [center[0] + Math.cos(angle) * radius, center[1] + Math.sin(angle) * radius, height] as const;
    for (let step = 0; step < 8; step++) {
      const start = direction + Math.PI * (step / 8 - 0.5);
      const end = start + Math.PI / 8;
      surface.triangle([center[0], center[1], height], point(start, edges[0]), point(end, edges[0]), colors[0]);
      for (let band = 1; band < edges.length; band++) {
        surface.quad(point(start, edges[band - 1]), point(start, edges[band]), point(end, edges[band]), point(end, edges[band - 1]), colors[band]);
      }
    }
  }
}

function drawRiverMouth(surface: Surface, { centerline, ring }: (typeof riverMouths)[number]['channels'][number]) {
  const count = centerline.length;
  const sea = color(palette.water);
  const shades = [color('#729587'), color('#4D7975'), color('#487473')];
  const fade = centerline.map((point, index) => {
    if (index === count - 1) return 1;
    if (!worldContinentAt(point)) return index / (count - 1);
    return index / (count - 1) * 0.54;
  });
  function crossSection(index: number, lateral: number): Point {
    const center = centerline[index];
    const bank = lateral < 0 ? ring[index] : ring[ring.length - 1 - index];
    const reach = Math.abs(lateral);
    return [center[0] + (bank[0] - center[0]) * reach, center[1] + (bank[1] - center[1]) * reach];
  }
  for (let index = 1; index < count; index++) {
    const steps = Math.ceil(distance(centerline[index - 1], centerline[index]) / 2.4);
    for (let step = 0; step < steps; step++) {
      const progress = (step + 0.5) / steps;
      const salt = fade[index - 1] + (fade[index] - fade[index - 1]) * progress;
      const vertex = (lateral: number, fraction: number, height: number) => {
        const from = crossSection(index - 1, lateral);
        const to = crossSection(index, lateral);
        return [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction, height] as const;
      };
      const opacity = 1 - Math.pow(salt, 1.65);
      const band = (left: number, right: number, height: number, shade: ReturnType<typeof color>) => {
        surface.quad(vertex(left, step / steps, height), vertex(left, (step + 1) / steps, height),
          vertex(right, (step + 1) / steps, height), vertex(right, step / steps, height), shade, opacity);
      };
      const [x, y] = vertex(0, progress, 0);
      if (worldContinentAt([x, y])) {
        const bank = color('#9E9470').scale(1 - salt).add(shades[0].scale(salt));
        band(-1.09, -1, 0.113, bank);
        band(1, 1.09, 0.113, bank);
      }
      const outer = shades[0].scale(1 - salt).add(sea.scale(salt));
      const inner = shades[1].scale(1 - salt).add(sea.scale(salt));
      band(-1, -0.7, 0.113, outer);
      band(0.7, 1, 0.113, outer);
      band(-0.7, -0.27, 0.113, inner);
      band(0.27, 0.7, 0.113, inner);
      band(-0.27, 0.27, 0.113, shades[2].scale(1 - salt).add(sea.scale(salt)));
    }
  }
}

type Crag = (typeof landscape.crags)[number];
type Elevation = readonly [number, number, number];

function ridgePoint(crag: Crag, origin: Point) {
  let closest = { point: crag.center, height: crag.height };
  let shortest = Infinity;
  for (let index = 1; index < crag.ridgeline.length; index += 1) {
    const [a, b] = [crag.ridgeline[index - 1], crag.ridgeline[index]];
    const [dx, dy] = [b.point[0] - a.point[0], b.point[1] - a.point[1]];
    const lengthSq = dx * dx + dy * dy;
    if (!lengthSq) continue;
    const t = Math.max(0, Math.min(1, ((origin[0] - a.point[0]) * dx + (origin[1] - a.point[1]) * dy) / lengthSq));
    const point: Point = [a.point[0] + dx * t, a.point[1] + dy * t];
    const total = distance(point, origin);
    if (total < shortest) {
      shortest = total;
      closest = { point, height: a.height + (b.height - a.height) * t };
    }
  }
  return closest;
}

function rockFace(surface: Surface, a: Elevation, b: Elevation, c: Elevation, shade: string, bright: number) {
  const [dx, dy, dh] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [ex, ey, eh] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const [nx, ny, nh] = [dy * eh - dh * ey, dh * ex - dx * eh, dx * ey - dy * ex];
  const length = Math.hypot(nx, ny, nh);
  if (!length) return;
  const light = (nx * -0.46 + ny * -0.44 + nh * 0.77) * Math.sign(nh || 1) / length;
  surface.triangle(a, b, c, tint(shade, 0.80 + Math.max(-0.3, light) * 0.27 + bright));
}

const rockSkirts = [
  ['#777B60', '#858367', '#71785D'],
  ['#838472', '#93907C', '#797B6E'],
  ['#948E7F', '#A6A08E', '#818476'],
  ['#9E998A', '#AAA593', '#8F9080'],
  ['#A6A091', '#B4AC9A', '#8F9282'],
  ['#9C9C8E', '#B5AE9E', '#989A8A'],
] as const;

function drawTacticalCrag(surface: Surface, crag: Crag) {
  const perimeter = crag.ring.flatMap((from, index) => {
    const to = crag.ring[(index + 1) % crag.ring.length];
    const count = Math.max(1, Math.ceil(distance(from, to) / 4.1));
    return Array.from({ length: count }, (_, station): Point => [
      from[0] + (to[0] - from[0]) * station / count,
      from[1] + (to[1] - from[1]) * station / count,
    ]);
  });
  const contours = perimeter.map((foot, index) => {
    const ridge = ridgePoint(crag, foot);
    const random = rng(Math.floor(foot[0] * 1723 + foot[1] * 379 + index));
    const stoneAt = (t: number, height: number): Elevation => [foot[0] + (ridge.point[0] - foot[0]) * t,
      foot[1] + (ridge.point[1] - foot[1]) * t, ridge.height * 0.89 * height + 0.035];
    const strata = Math.sin(foot[0] * 0.31 + foot[1] * 0.22) * 0.045;
    const breaks = (random() - 0.5) * 0.08;
    return [stoneAt(0, 0), stoneAt(0.13 + breaks, 0.07), stoneAt(0.28 + strata, 0.20 + breaks),
      stoneAt(0.46 + strata, 0.44 + breaks), stoneAt(0.68 + breaks, 0.66 + strata),
      stoneAt(0.82 + strata, 0.86 + breaks), stoneAt(1, 1)];
  });
  for (let index = 0; index < contours.length; index += 1) {
    const left = contours[index];
    const right = contours[(index + 1) % contours.length];
    const random = rng(Math.floor(crag.center[0] * 29 + crag.center[1] * 91 + index * 7109));
    for (let level = 0; level < left.length - 1; level += 1) {
      const shades = rockSkirts[level];
      const shade = shades[Math.floor(random() * shades.length)];
      const grain = level % 2 !== 0 ? 0.045 : 0;
      rockFace(surface, left[level], right[level], left[level + 1], shade, random() * 0.10 + grain);
      rockFace(surface, left[level + 1], right[level], right[level + 1], shade, random() * 0.08 + grain);
    }
  }
}

function reeds(surface: Surface, point: Point, random: () => number) {
  const shades = ['#65784A', '#8F9562', '#A2A365', '#4E6945'];
  for (let index = 0; index < 5; index += 1) {
    const root = offset(point, (random() - 0.5) * 0.94, (random() - 0.5) * 0.76);
    const height = 0.68 + random() * 1.33;
    surface.triangle([root[0] - 0.085, root[1], 0.092], [root[0] + 0.085, root[1], 0.092],
      [root[0] + random() * 0.36, root[1] - height * 0.22, height], shades[index % shades.length]);
  }
}

function bankDetails(surface: Surface, bounds: BoardBounds, line: readonly Point[], halfWater: number, shoreSide?: number) {
  for (let index = 1; index < line.length; index += 1) {
    const from = line[index - 1];
    const to = line[index];
    const length = distance(from, to);
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const random = rng(Math.round(from[0] * 4951 + from[1] * 7927));
    for (let advance = 1.4; advance < length - 0.6; advance += 1.55 + random() * 2.4) {
      const side = shoreSide ?? (random() < 0.5 ? -1 : 1);
      const shore = offset(from, advance, side * (halfWater + 0.35 + random() * 0.91), angle);
      if (!isWithin(shore, bounds, 2)) continue;
      const move = landCost(shore, { window: decorWindow });
      if (!(move === 1 || move === 1.5)) continue;
      const grove = 0.42 + Math.sin(shore[0] * 0.082 + shore[1] * 0.081) * 0.36;
      if (random() < grove || (shoreSide === undefined && random() < 0.23)) reeds(surface, shore, random);
      else if (random() < 0.39) {
        const radius = 0.18 + random() * 0.49;
        surface.tower(shore, 0.089, radius * 0.63 + 0.06, radius, radius * 0.35, '#ADA987', 6);
      }
    }
  }
}

function foliageAndRipples(surface: Surface, bounds: BoardBounds, excluded?: (point: Point) => boolean, shadows?: Surface) {
  const campaignTrees = !!shadows;
  const step = 3.8;
  const towns = campaignTrees ? atlas.provinces.filter(city => isWithin(city.gate, bounds, 20)).map(city => {
    const court = cityCourtyard(city);
    return [(court[0][0] + court[2][0]) / 2, (court[0][1] + court[2][1]) / 2] as Point;
  }) : [];
  const visibleForests = campaignTrees ? forestAreas.filter(({ bounds: forestBounds }) => intersects(bounds, forestBounds)) : [];
  for (let x = Math.floor(bounds.minX / step) * step; x < bounds.maxX; x += step) {
    for (let y = Math.floor(bounds.minY / step) * step; y < bounds.maxY; y += step) {
      // Avalanche the cell coordinates before the first random draw. A
      // linear seed and a linear generator align whole diagonals of trees.
      const cell = Math.imul(Math.round(x / step), 0x9e3779b1) ^ Math.imul(Math.round(y / step), 0x85ebca77);
      const mixed = Math.imul(cell ^ (cell >>> 16), 0x7feb352d);
      const random = rng(campaignTrees ? mixed ^ (mixed >>> 15) : Math.round(x * 161291 + y * 23447 + 1921));
      const point: Point = [x + random() * step, y + random() * step];
      if (point[0] < bounds.minX || point[0] >= bounds.maxX || point[1] < bounds.minY || point[1] >= bounds.maxY) continue;
      if (excluded?.(point)) continue;
      const chance = random();
      const water = waterCost(point);
      if (Number.isFinite(water)) {
        if (chance > 0.13) continue;
        const width = 0.9 + random() * 4.8;
        const shade = water === 1 ? '#386D78' : '#78A3A0';
        surface.ribbon([offset(point, -width / 2, -width * 0.045), offset(point, width / 2, width * 0.045)],
          0.12 + random() * 0.18, 0.015, shade);
        if (water === 2 && chance < 0.061) {
          surface.disc(offset(point, 0.65, 0.45), 0.31 + random() * 0.72, 0.016, '#718E60', 5, 0.78);
        }
        continue;
      }
      if (!campaignTrees) continue;
      const cost = landCost(point, { window: decorWindow });
      if (cost !== 1 && cost !== 1.5) continue;
      const forest = forestAt(point, visibleForests);
      const biome = forest?.palette ?? (cost === 1.5 ? 'wetland' : 'mixed');
      const grove = 0.4 + Math.sin(x * 0.093 + y * 0.117) * Math.cos(y * 0.072 - x * 0.043) * 0.6;
      const density = forest ? forest.density * (0.82 + Math.max(0, grove) * 0.24) : cost === 1.5 ? 0.88 : 0.10 * Math.max(0, grove);
      if (towns.some(center => distance(point, center) < 11.6)) continue;
      if (shadows && chance < density) {
        const canopy = forest ? 1.21 + random() * 1.35 + grove * 0.29 : 0.58 + random() * 1.24;
        const verge = nearCampaignRoad(point, canopy + 0.85);
        drawCampaignTree(surface, shadows, point, biome, verge ? canopy * 0.58 : canopy, grove, random);
      } else if ((forest || grove > 0.58) && random() < (forest ? 0.74 : 0.095)) {
        drawCampaignShrub(surface, point, random);
      } else if (chance < 0.13) {
        const width = 0.20 + random() * 0.36;
        surface.tower(point, 0.034, width * 0.43, width, width * 0.54, '#A8A17B', 5);
      } else if (chance > 0.76) {
        const blade = 0.32 + random() * 0.63;
        const shade = chance < 0.82 ? '#788753' : '#A1A773';
        surface.triangle([point[0] - 0.09, point[1], 0.03], [point[0] + 0.10, point[1], 0.03],
          [point[0] + 0.22, point[1] - 0.11, blade], shade);
      }
    }
  }
}

function foliageMeshes(scene: Scene, material: Material, bounds: BoardBounds, campaign: boolean,
  excluded?: (point: Point) => boolean, elevation?: (point: Point) => number) {
  if (!campaign) {
    const surface = new Surface(bounds, elevation);
    drawTacticalForest(surface, bounds, excluded);
    foliageAndRipples(surface, bounds, excluded);
    surface.mesh('Tactical woodland and ground details', scene, material).freezeWorldMatrix();
    return;
  }
  // Keep the campaign scenery static, while allowing Babylon to skip foliage beyond the camera.
  const shadows = new Surface(bounds);
  const width = 136.8;
  const height = 114;
  for (let x = bounds.minX; x < bounds.maxX; x += width) {
    for (let y = bounds.minY; y < bounds.maxY; y += height) {
      const tile = { minX: x, minY: y, maxX: Math.min(x + width, bounds.maxX), maxY: Math.min(y + height, bounds.maxY) };
      const surface = new Surface(bounds);
      foliageAndRipples(surface, tile, excluded, shadows);
      surface.mesh('Campaign vegetation and ripples', scene, material).freezeWorldMatrix();
    }
  }
  shadows.mesh('Woodland shade', scene, material).freezeWorldMatrix();
}

export function battleBackdrop(bounds: BoardBounds, aspect: number, verticalProjection: number): BoardBounds {
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  // Reserve enough painted terrain for a live landscape/portrait resize at the same camera scale.
  const wide = Math.max(3, Math.min(5, aspect));
  const tall = Math.min(0.45, Math.max(0.25, aspect));
  const marginX = Math.max(24, (height * wide * verticalProjection * 1.08 - width) / 2 + width * 0.1);
  const marginY = Math.max(24, (width * 1.08 / (tall * verticalProjection) - height) / 2 + height * 0.1);
  return { minX: bounds.minX - marginX, minY: bounds.minY - marginY,
    maxX: bounds.maxX + marginX, maxY: bounds.maxY + marginY };
}

function tacticalPerimeter(surface: Surface, { minX, minY, maxX, maxY }: BoardBounds) {
  const corners: readonly Point[] = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]];
  for (let index = 0; index < corners.length; index += 1) {
    const [x, y] = corners[index];
    const [nextX, nextY] = corners[(index + 1) % corners.length];
    const length = Math.hypot(nextX - x, nextY - y);
    const [dx, dy] = [(nextX - x) / length, (nextY - y) / length];
    for (let travel = 0; travel < length; travel += 5.6) {
      const end = Math.min(travel + 2.4, length);
      surface.ribbon([[x + dx * travel, y + dy * travel], [x + dx * end, y + dy * end]], 0.15, 0.176, '#D7CFAD');
    }
  }
}

function cityGround(surface: Surface, bounds: BoardBounds, plan: SettlementPlan, elevation: (point: Point) => number) {
  const hill = settlementElevationBounds(plan);
  const step = 1.15;
  const sample = (x: number, y: number) => {
    const random = rng(Math.round(x * 9277 + y * 6803 + 81));
    const point: Point = [x + (random() - 0.5) * step * 0.48, y + (random() - 0.5) * step * 0.48];
    return { point, dry: Number.isFinite(landCost(point)), height: elevation(point) };
  };
  const startX = Math.floor(Math.max(bounds.minX, hill.minX) / step) * step;
  const startY = Math.floor(Math.max(bounds.minY, hill.minY) / step) * step;
  const endX = Math.min(bounds.maxX, hill.maxX);
  const endY = Math.min(bounds.maxY, hill.maxY);
  const landAroundHill = landAreas.filter(({ bounds: area }) => intersects(area, hill));
  const hillStone = color(plan.profile === 'coast' ? '#9B947E' : plan.profile === 'ridge' ? '#888779' : '#A79070');
  for (let x = startX; x <= endX; x += step) {
    for (let y = startY; y <= endY; y += step) {
      const points = [sample(x, y), sample(x + step, y), sample(x + step, y + step), sample(x, y + step)];
      const center: Point = [x + step / 2, y + step / 2];
      const land = landAroundHill.find(({ ring, bounds: area }) => isWithin(center, area) && contains(center, ring));
      if (!land) continue;
      const forest = forestAt(center, forestAreas);
      const { base, moist } = continentalGround[land.id];
      const humidity = 0.5 + 0.21 * Math.sin(x * 0.018 + y * 0.011) + 0.18 * Math.cos(y * 0.019 - x * 0.009);
      const broad = 0.06 * (Math.cos(x * 0.037 + y * 0.029) + Math.sin(y * 0.043 - x * 0.012));
      const natural = color(base).scale(1 - humidity * 0.39).add(color(moist).scale(humidity * 0.39));
      const pigment = forest ? woodlandGround[forest.palette] : natural;
      const [northwest, northeast, southeast, southwest] = points;
      const eastward = (northeast.height + southeast.height - northwest.height - southwest.height) / (step * 2);
      const southward = (southeast.height + southwest.height - northeast.height - northwest.height) / (step * 2);
      const grade = Math.hypot(eastward, southward);
      const rock = Math.min(0.82, Math.max(0, (grade - 0.10) * 3.4));
      for (const [a, b, c] of [[points[0], points[1], points[3]], [points[1], points[2], points[3]]]) {
        if (!(a.dry && b.dry && c.dry) || a.height + b.height + c.height < 0.003) continue;
        const face = (point: Point): Elevation => [point[0], point[1], 0.035];
        const height = Math.max(a.height, b.height, c.height);
        const exposure = (eastward * 0.22 + southward * 0.19) * Math.min(1, height * 4);
        const seams = Math.sin((a.height + b.height + c.height) * 1.65 + x * 0.13 - y * 0.17) * 0.085;
        const shade = color(pigment).scale(1 - rock).add(hillStone.scale(rock * (1 + seams)));
        surface.triangle(face(a.point), face(b.point), face(c.point), tint(shade, 1.04 + broad + exposure));
      }
    }
  }
}

function builtArea(plan: SettlementPlan) {
  const clearAreas = [...plan.citadel.terraces, ...plan.districts.map(({ outline }) => outline),
    ...(plan.markets ?? []).map(({ outline }) => outline), ...(plan.neighborhoods ?? []).map(({ outline }) => outline)];
  const yards = clearAreas.map((ring) => ({ ring, bounds: extents(ring) }));
  const industry = plan.unique?.outline;
  const industryBounds = industry?.length ? extents(industry) : undefined;
  const ramparts = plan.siege?.walls?.map(({ from, to }) => {
    const length = distance(from, to);
    return { from, length, dx: (to[0] - from[0]) / length, dy: (to[1] - from[1]) / length, bounds: extents([from, to]) };
  });
  return (point: Point) => !!(plan.port && distance(point, plan.port.center) < distance(plan.port.shore, plan.port.center) + 6.5)
    || Boolean(industryBounds && isWithin(point, industryBounds, 1.65))
    || settlementLaneAt(plan, point) || settlementObstructs(plan, point)
    || yards.some(({ ring, bounds }) => isWithin(point, bounds) && contains(point, ring))
    || ramparts?.some(({ from, length, dx, dy, bounds }) => {
      if (!isWithin(point, bounds, 1.25)) return false;
      const x = point[0] - from[0];
      const y = point[1] - from[1];
      const run = x * dx + y * dy;
      return run >= -0.5 && run <= length + 0.5 && Math.abs(x * dy - y * dx) < 1.25;
    }) === true;
}

function backdropCourtyards(bounds: BoardBounds, settlement?: SettlementPlan, camp?: TacticalCampPlan) {
  const yards = atlas.provinces.filter(({ id, gate }) => id !== settlement?.cityId && id !== camp?.cityId && isWithin(gate, bounds, 32))
    .map((city) => {
      const ring = cityCourtyard(city);
      return { ring, bounds: extents(ring) };
    });
  if (yards.length) return (point: Point) =>
    yards.some(({ bounds: outline, ring }) => isWithin(point, outline) && contains(point, ring));
}

export function drawTerrain(scene: Scene, material: Material, bounds: BoardBounds, campaign: boolean,
  arena?: BoardBounds, settlement?: SettlementPlan, dynamicCampaignCities = false, relief?: ReturnType<typeof tacticalRelief>,
  camp?: TacticalCampPlan) {
  const surface = new Surface(bounds);
  const elevation = settlement || relief ? (point: Point) => (relief?.height(point) ?? 0)
    + (settlement ? settlementElevation(settlement, point) : 0) : undefined;
  const raised = elevation ? new Surface(bounds, elevation) : surface;
  const inCourtyard = campaign ? undefined : backdropCourtyards(bounds, settlement, camp);
  const settlementArea = settlement ? builtArea(settlement) : undefined;
  const developed = camp || settlementArea || inCourtyard
    ? (point: Point) => Boolean((camp && tacticalCampContains(camp, point)) || settlementArea?.(point) || inCourtyard?.(point))
    : undefined;
  let vegetation: ReturnType<typeof tacticalVegetation>;
  if (campaign) {
    // The camera can pan past the shoreline even with the whole atlas in view.
    const width = bounds.maxX - bounds.minX;
    const oceanBounds = { minX: bounds.minX - width, maxX: bounds.maxX + width,
      minY: bounds.minY - width * 2, maxY: bounds.maxY + width * 2 };
    const ocean = new Surface(oceanBounds);
    oceanTiles(ocean, oceanBounds);
    ocean.mesh('Open sea beyond the atlas', scene, material).freezeWorldMatrix();
  } else {
    oceanTiles(surface, bounds);
  }
  groundTiles(surface, bounds, campaign);
  const farmland = campaign ? drawCampaignFarms(surface, bounds) : undefined;
  if (relief && settlement) {
    // The finer city mesh supplies the mound. Coarse natural-relief triangles stay below it.
    const naturalLand = new Surface(bounds, relief.height);
    drawTacticalLand(naturalLand, relief);
    naturalLand.mesh('Tactical natural relief', scene, material).freezeWorldMatrix();
  } else if (relief) drawTacticalLand(raised, relief);
  if (settlement && elevation) cityGround(raised, bounds, settlement, elevation);
  if (!campaign && arena) {
    const apron = { minX: Math.max(bounds.minX, arena.minX - 18), minY: Math.max(bounds.minY, arena.minY - 18),
      maxX: Math.min(bounds.maxX, arena.maxX + 18), maxY: Math.min(bounds.maxY, arena.maxY + 18) };
    const planted = drawTacticalGroundDetails(raised, apron, developed, elevation);
    vegetation = tacticalVegetation(scene, material, apron, (point) => !!developed?.(point) || planted(point), elevation);
  }
  // The siege plan supplies its own streets and gate approaches inside the curtain.
  waterAndRoads(surface, bounds, campaign, raised, settlement?.musterGrounds && settlement.fortifications?.perimeter,
    settlement ? settlementPaving(settlement).cut : undefined, inCourtyard);
  if (camp) drawTacticalCamp(raised, camp);
  for (const crag of landscape.crags) if (intersects(extents(crag.ring), bounds)) {
    if (campaign) drawCampaignRidge(surface, crag);
    else drawTacticalCrag(raised, crag);
  }
  if (campaign) {
    for (const ring of worldCoastlines) bankDetails(surface, bounds, joinRing(ring), 0.2, Math.sign(areaOf(ring)));
    for (const river of atlas.water.tributaries) bankDetails(surface, bounds, river.centerline.slice(0, -1), tributaryWidth / 2);
    for (const river of landscape.streams) bankDetails(surface, bounds, river.centerline, river.width / 2);
  }
  drawCrossings(surface, bounds, !campaign);
  const models = campaign && dynamicCampaignCities ? { gates: [], wallSections: [], towers: [] }
    : drawTerrainCities(surface, scene, material, bounds, campaign, settlement, raised, elevation, camp);
  if (arena) tacticalPerimeter(raised, arena);
  surface.mesh('Crownmere atlas terrain', scene, material).freezeWorldMatrix();
  if (raised !== surface) raised.mesh('Tactical relief and roads', scene, material).freezeWorldMatrix();
  const outlets = riverMouths.flatMap(({ channels }) => channels).filter(({ ring }) => intersects(extents(ring), bounds));
  if (outlets.length) {
    const mouths = new Surface(bounds);
    for (const outlet of outlets) drawRiverMouth(mouths, outlet);
    mouths.mesh('River mouths', scene, material).freezeWorldMatrix();
  }
  const decor = arena ? {
    minX: Math.max(bounds.minX, arena.minX - 40), minY: Math.max(bounds.minY, arena.minY - 38),
    maxX: Math.min(bounds.maxX, arena.maxX + 40), maxY: Math.min(bounds.maxY, arena.maxY + 38),
  } : bounds;
  foliageMeshes(scene, material, decor, campaign, farmland ?? developed, elevation);
  return { ...models, vegetation };
}
