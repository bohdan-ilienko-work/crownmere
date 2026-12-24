import type { Material } from '@babylonjs/core/Materials/material';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import {
  atlas, cityCourtyard, crossingOutline, crossings, imperialCapitalId, lakeShoalWidth, landCost, landscape, tributaryWidth,
  portLandingPoint, tacticalCampContains,
  riverMouths, settlementElevation, settlementElevationBounds, settlementHasInnerWall, settlementLaneAt, settlementObstructs, settlementWallHeight,
  settlementWallMaterial, waterCost,
  willowThickets, worldCoastlines, worldContinentAt, worldLandmasses,
  type DistrictType, type Point, type SettlementPlan, type SettlementWallMaterial, type SettlementWallSegment,
  type TacticalCampPlan,
} from '@crownmere/simulation';
import { Surface, color, distance, isWithin, joinRing, offset, rng, tint, type BoardBounds } from './geometry';
import { drawDirtRoad, nearCampaignRoad } from './roads';
import { drawTacticalGroundDetails, drawTacticalStreamDetails } from './tactical-ground-detail';
import { drawTacticalLand, type tacticalRelief } from './tactical-relief';
import { drawHarbor } from './harbor';
import { drawSettlement } from './settlements';
import { settlementPaving, type PavementCut } from './settlement-paving';
import { drawCampaignFarms } from './campaign-farms';
import { drawCampaignRidge } from './campaign-ridges';
import { drawCampaignWater } from './campaign-water';
import { drawCampaignShrub, drawCampaignTree } from './campaign-forest';
import { drawTacticalForest } from './tactical-forest';
import { tacticalVegetation } from './tactical-vegetation';
import { drawTacticalCamp } from './tactical-camp';
import { drawTacticalCourtyard } from './courtyard-details';
import { drawCourtyardFortifications } from './courtyard-fortifications';
import { drawDistrictDamage, type CityDamageVisual, type DistrictDamageSite } from './district-damage';
import { isTrainingWard, trainingWardColors } from './settlement-wards';
import { drawTowerDamage, drawTowerRubble, drawWallDamage, drawWallRubble } from './wall-damage';
import { palisadeFinish, pointedPalisade, timberCurtain, timberFinish, timberRoof, woodenWatchtower,
  type WallFinish, type WallWalk } from './wooden-fortifications';

const palette = {
  clay: '#C5A677',
  shoal: '#60958C',
  water: '#204B61',
  rail: '#564936',
  gravel: '#C9B384',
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

export interface GateVisual {
  id?: string;
  point: Point;
  closed: Mesh;
  opened: Mesh;
}

interface FortificationVisual {
  id: string;
  intactMesh: Mesh;
  setStrength: (strength: number | undefined) => void;
}

export interface CampaignCityProfile {
  id: string;
  portLevel?: number;
  marketLevel?: number;
  uniqueLevel?: number;
  level: number;
  districts: Partial<Record<DistrictType, number>>;
  damage?: CityDamageVisual;
}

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

const bridgeDeckHeight = 0.35;

function bridgeHeight(point: Point, from: Point, to: Point, width: number) {
  const [x, y] = [to[0] - from[0], to[1] - from[1]];
  const length = Math.hypot(x, y);
  if (!length) return 0;
  const [dx, dy] = [point[0] - from[0], point[1] - from[1]];
  const progress = (x * dx + y * dy) / length;
  return progress >= 0 && progress <= length && Math.abs(x * dy - y * dx) <= width * length * 0.5 ? bridgeDeckHeight : 0;
}

export function boardSurfaceHeight(point: Point) {
  for (const { kind, width, centerline: [from, to] } of crossings) {
    if (kind === 'bridge') {
      const height = bridgeHeight(point, from, to, width);
      if (height) return height;
    }
  }
  return 0;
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

function bridgeJoinery(surface: Surface, center: Point, length: number, width: number, angle: number, boards: number) {
  const local = (x: number, y: number) => offset(center, x, y, angle);
  const wood = rng(Math.round(center[0] * 17249 + center[1] * 59387));
  const half = width / 2;
  for (let i = 0; i < boards; ++i) {
    const x = length * ((i + .5) / boards - .5);
    for (const sign of [-1, 1]) {
      surface.disc(local(x, sign * (half - .25)), .05, bridgeDeckHeight + .012, '#695138', 6);
      if (wood() < .72) {
        const shift = (wood() - .5) * .27;
        const to = local(x + shift, sign * (half * .92 - .32));
        const from = local(x + shift * .86, sign * half * wood() * .54);
        surface.ribbon([from, to], .026 + wood() * .022, bridgeDeckHeight + .007, wood() < .5 ? '#9F7049' : '#DCB279');
      }
    }
  }
  for (const sign of [-1, 1]) {
    const y = sign * (half + .11);
    surface.box(local(0, y), length, .22, .90, 1.02, '#AA7848', angle);
    for (const x of [-length * .26, 0, length * .26]) {
      const post = local(x, y);
      surface.tower(post, .07, 1.23, .169, .139, '#765336', 7);
      surface.tower(post, .99, 1.08, .177, .177, '#473B31', 7);
      surface.tower(post, 1.23, 1.26, .136, .09, '#D7AE76', 7);
      // Small arcs of foam form only around the supports in the channel.
      if (x === 0) {
        surface.ribbon([local(-.48, y + sign * .14), local(-.22, y + sign * .25),
          local(.12, y + sign * .33), local(.46, y + sign * .18)], .064, .135, '#93C6B9');
      }
    }
    for (const end of [-1, 1]) {
      const anchor = local(end * (length / 2 - .12), sign * (half + .13));
      surface.tower(anchor, 1.65, 1.72, .161, .11, '#C49762', 5);
      for (const bottom of [.32, .76]) surface.tower(anchor, bottom, bottom + .12, .212, .212, '#4D453B', 6);
      const toe = local(end * (length / 2 + .05), sign * (half + .35));
      surface.box(toe, .82, .58, .08, .32, '#766959', angle);
      surface.box(toe, .73, .52, .32, .47, '#B3A58A', angle);
    }
  }
}

function drawCrossings(surface: Surface, bounds: BoardBounds, tactical: boolean) {
  for (const crossing of crossings) {
    if (!isWithin(crossing.center, bounds, 10)) continue;
    const outline = crossingOutline(crossing);
    const [start, end] = crossing.centerline;
    const length = distance(start, end);
    const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
    if (crossing.kind === 'ford') {
      const depth = tributaryWidth + 0.75;
      surface.box(crossing.center, depth, crossing.width, 0.10, 0.108, '#76A192', angle);
      const random = rng(crossing.center[0] * 73 + crossing.center[1] * 119);
      for (let index = 0; index < 19; index += 1) {
        const stone = offset(crossing.center, (random() - 0.5) * depth, (random() - 0.5) * crossing.width, angle);
        surface.disc(stone, 0.09 + random() * 0.19, 0.112, index % 2 ? '#ABC1A0' : '#679489', 5);
      }
      for (const direction of [-1, 1]) {
        const stake = offset(crossing.center, direction * (length / 2 - 0.1), crossing.width / 2 + 0.15, angle);
        surface.box(stake, 0.35, 0.35, 0.08, 1.2, '#887553');
        surface.box(stake, 0.34, 0.34, 1.2, 1.5, '#EBD9A9');
      }
      continue;
    }
    for (const bank of [start, end]) {
      surface.box(bank, 0.80, crossing.width + 0.44, 0.085, 0.23, '#78735B', angle);
      surface.box(bank, 0.62, crossing.width + 0.29, 0.23, 0.29, '#A19A7E', angle);
    }
    surface.prism(outline, 0.14, 0.30, '#AD7947');
    const boards = Math.ceil(length / 0.5);
    if (tactical) bridgeJoinery(surface, crossing.center, length, crossing.width, angle, boards);
    const shades = ['#BE8E58', '#CB9B63', '#B28552', '#CEA16A'];
    for (let index = 0; index < boards; index += 1) {
      const point = offset(crossing.center, length * ((index + 0.5) / boards - 0.5), 0, angle);
      surface.box(point, length / boards - 0.035, crossing.width, 0.30, bridgeDeckHeight, shades[index % shades.length], angle);
    }
    for (const direction of [-1, 1]) {
      surface.box(offset(crossing.center, 0, direction * (crossing.width / 2 + 0.075), angle), length, 0.15, 0.4, 0.94, '#805F3D', angle);
      for (const tip of [-1, 1]) {
        const stake = offset(crossing.center, tip * (length / 2 - 0.12), direction * (crossing.width / 2 + 0.13), angle);
        surface.tower(stake, 0.19, 1.65, 0.19, 0.16, '#7F6147', 5);
        surface.tower(stake, 1.36, 1.50, 0.19, 0.19, '#D9C08E', 5);
      }
    }
  }
}

function farmhouse(surface: Surface, center: Point, width: number, depth: number, height: number, angle: number, roof: string, bottom = 0.10, shadow = true) {
  if (shadow) surface.disc(offset(center, 0.45, 0.35, angle), width * 0.82, bottom - 0.025, '#727C4F', 7, 0.69);
  surface.box(center, width, depth, bottom, height, '#D8C197', angle);
  const a = offset(center, -width * 0.55, -depth * 0.57, angle);
  const b = offset(center, width * 0.55, -depth * 0.57, angle);
  const c = offset(center, width * 0.55, depth * 0.57, angle);
  const d = offset(center, -width * 0.55, depth * 0.57, angle);
  const tipA = offset(center, -width * 0.55, 0, angle);
  const tipB = offset(center, width * 0.55, 0.04, angle);
  const tip = height + depth * 0.37;
  surface.quad([a[0], a[1], height], [b[0], b[1], height], [tipB[0], tipB[1], tip], [tipA[0], tipA[1], tip], tint(roof, 1.08));
  surface.quad([d[0], d[1], height], [c[0], c[1], height], [tipB[0], tipB[1], tip], [tipA[0], tipA[1], tip], roof);
  surface.triangle([b[0], b[1], height], [c[0], c[1], height], [tipB[0], tipB[1], tip], tint(roof, 0.76));
  surface.triangle([a[0], a[1], height], [d[0], d[1], height], [tipA[0], tipA[1], tip], tint(roof, 0.88));
  if (width > 1.8) {
    const flue = offset(center, width * 0.3, depth * 0.19, angle);
    surface.box(flue, 0.32, 0.32, height, tip + 0.26, '#9E7C64', angle);
    surface.box(flue, 0.4, 0.4, tip + 0.26, tip + 0.39, '#745748', angle);
    for (const sign of [-1, 1]) {
      const window = offset(center, width * 0.27, sign * depth * 0.504, angle);
      surface.box(window, width * 0.14, 0.06, height * 0.41, height * 0.72, '#50412F', angle);
    }
  }
  surface.box(offset(center, -width * 0.16, depth * 0.501, angle), width * 0.26, 0.13, bottom, height * 0.71, '#64523E', angle);
}

const imperialFortification = {
  wall: '#CFB88F', course: '#977755', crown: '#F0D8A5', post: '#C0A480', finial: '#B36044',
  gate: '#684634', strap: '#C1794E', stile: '#9B5E43',
};

const outerMasonry = {
  wall: '#AA9A7F', course: '#7B6D59', crown: '#C5B293', post: '#B6A387', finial: '#856A50',
  gate: '#594336', strap: '#AA8860', stile: '#7E6049',
};

const citadelMasonry = {
  wall: '#D5BE98', course: '#907355', crown: '#E8C994', post: '#B49A75', finial: '#A3583E',
  gate: '#674231', strap: '#C5955E', stile: '#976448',
};

function wallFinish(material: SettlementWallMaterial, layer: 'outer' | 'inner', imperial = false): WallFinish {
  if (material === 'palisade') return palisadeFinish;
  if (material === 'timber') return timberFinish;
  return layer === 'inner' ? citadelMasonry : imperial ? imperialFortification : outerMasonry;
}

function curtainWall(surface: Surface, start: Point, end: Point, finish: WallFinish, height: number, rank: number,
  walk?: WallWalk, layer?: SettlementWallSegment['layer']) {
  const length = distance(start, end);
  if (!length) return;
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const thickness = layer ? 0.60 + rank * 0.035 : 0.49 + rank * 0.07;
  const spans = Math.ceil(length / 1.65);
  const span = length / spans;
  for (let index = 0; index < spans; index += 1) {
    const center = offset(start, (index + 0.5) * span, 0, angle);
    const stone = layer ? tint(finish.wall, 0.95 + (index * 7 % 5) * 0.023) : finish.wall;
    surface.box(center, span, thickness, 0.055, height, stone, angle);
    surface.box(center, span, thickness + 0.12, 0.055, Math.min(0.39, height * 0.17), finish.course, angle);
    if (layer) {
      surface.box(center, span, thickness + 0.055, height * 0.25, height * 0.285, finish.post, angle);
      surface.box(center, span, thickness + 0.08, height * 0.48, height * 0.515, finish.course, angle);
    }
    surface.box(center, span, thickness + 0.095, height * 0.69, height * 0.75, finish.post, angle);
    if (walk) {
      const ledge = offset(center, 0, walk.inside * (walk.depth / 2 - 0.08), angle);
      surface.box(ledge, span, walk.depth, height - 0.30, height, finish.crown, angle);
      surface.box(offset(center, 0, walk.inside * walk.depth * 0.18, angle), span, walk.depth * 0.41,
        height - 0.68, height - 0.27, finish.post, angle);
    } else {
      surface.box(center, span, thickness + 0.115, height - 0.12, height + 0.095, finish.crown, angle);
    }
    if (rank >= 2 && span >= 0.72) {
      for (const direction of [-1, 1]) {
        const slit = offset(center, 0, direction * thickness * 0.502, angle);
        surface.box(slit, 0.10, 0.025, height * 0.46, height * 0.66, '#665346', angle);
      }
    }
  }
  const crenels = Math.max(1, Math.floor(length / 0.77));
  for (let index = 0; index < crenels; index += 1) {
    const point = offset(start, length * (index + 0.5) / crenels, walk ? -walk.inside * thickness * 0.36 : 0, angle);
    surface.box(point, Math.min(length * 0.60, 0.38 + rank * 0.02), thickness * 0.82,
      height - (walk ? 0.04 : -0.08), height + 0.42 + rank * 0.07, finish.crown, angle);
  }
}

function bastion(surface: Surface, point: Point, radius: number, height: number, finish: WallFinish) {
  const edges = 8;
  surface.tower(point, 0.048, 0.46, radius, radius * 0.96, finish.course, edges);
  surface.tower(point, 0.44, height * 0.79, radius * 0.91, radius * 0.87, finish.wall, edges);
  surface.tower(point, height * 0.78, height * 0.89, radius * 0.88, radius, finish.post, edges);
  surface.tower(point, height * 0.89, height * 0.92, radius, radius, finish.crown, edges);
  surface.disc(point, radius * 0.71, height * 0.925, '#A89677', edges);
  for (let index = 0; index < edges; index += 1) {
    const angle = index * Math.PI * 2 / edges;
    const crenel = offset(point, Math.cos(angle) * radius * 0.77, Math.sin(angle) * radius * 0.77);
    surface.box(crenel, radius * 0.34, radius * 0.23, height * 0.92, height, finish.crown, angle);
  }
}

function drawWallRun(surface: Surface, start: Point, end: Point, material: SettlementWallMaterial, finish: WallFinish,
  height: number, rank: number, walk?: WallWalk, layer?: SettlementWallSegment['layer']) {
  if (material === 'palisade') pointedPalisade(surface, start, end, height, walk, layer === undefined);
  else if (material === 'timber') timberCurtain(surface, start, end, height, walk, layer === undefined);
  else curtainWall(surface, start, end, finish, height, rank, walk, layer);
}

function gateLeaf(surface: Surface, pivot: Point, angle: number, width: number, direction: number,
  finish: WallFinish, material: SettlementWallMaterial, scale = 1) {
  const center = offset(pivot, width * direction / 2, 0, angle);
  const top = material === 'palisade' ? 1.72 : 1.88;
  surface.box(center, width, 0.27, 0.07, top * scale, finish.gate, angle);
  for (const height of [0.55, 1.31]) {
    surface.box(center, width, 0.33, height * scale, (height + 0.14) * scale, finish.strap, angle);
  }
  const count = Math.max(2, Math.ceil(width / (material === 'palisade' ? 0.21 : 0.32)));
  for (let index = 0; index < count; index += 1) {
    const plank = offset(pivot, width * direction * ((index + 0.5) / count), 0, angle);
    if (material === 'palisade') surface.tower(plank, top * scale, (top + 0.19 + index % 2 * 0.06) * scale, width / count * 0.62, 0,
      index % 2 ? finish.crown : finish.stile, 4);
    surface.box(plank, material === 'palisade' ? width / count * 0.51 : 0.036, 0.285, 0.075, top * scale, finish.stile, angle);
  }
}

const wallSides = ['front', 'right', 'back', 'left'] as const;
type WallSide = typeof wallSides[number];
type GateSite = { id?: string; wall: WallSide; wallId?: string; position: Point; openingWidth: number };
type WallRenderSegment = Pick<SettlementWallSegment, 'from' | 'to' | 'inward'>
  & Partial<Pick<SettlementWallSegment, 'id' | 'layer' | 'height'>> & { side?: WallSide };

function wallSteps(surface: Surface, foot: Point, crest: Point, height: number, finish: WallFinish, stone: boolean) {
  const length = distance(foot, crest);
  if (!length || !height) return;
  const angle = Math.atan2(crest[1] - foot[1], crest[0] - foot[0]);
  const stairs = Math.max(3, Math.ceil(height / 0.26));
  const stride = length / stairs;
  const rise = height / stairs;
  for (let index = 0; index < stairs; index += 1) {
    const center = offset(foot, stride * (index + 0.5), 0, angle);
    const level = rise * (index + 1);
    surface.box(center, stride + 0.018, 0.96, Math.max(0.03, level - (stone ? 0.38 : 0.14)), level,
      index % 2 ? finish.crown : finish.wall, angle);
    if (!stone && index % 4 === 1) for (const side of [-1, 1]) {
      surface.box(offset(center, 0, side * 0.41, angle), 0.12, 0.12, 0.04, level - 0.03, finish.post, angle);
    }
  }
}

function drawGate(foundations: Surface, scene: Scene, material: Material, bounds: BoardBounds, cityId: string,
  gate: GateSite, angle: number, inside: number, scale: number, finish: WallFinish, wallMaterial: SettlementWallMaterial, plan?: SettlementPlan,
  elevation?: (point: Point) => number): GateVisual {
  const { position, openingWidth } = gate;
  const halfGap = openingWidth / 2;
  const hingeSpan = halfGap + 0.21;
  const leftHinge = offset(position, -hingeSpan, 0, angle);
  const rightHinge = offset(position, hingeSpan, 0, angle);
  if (plan?.siege) foundations.box(position, openingWidth, gate.wall === 'front' ? 0.90 : 0.66, 0.045, 0.136, finish.crown, angle);
  const timberGate = wallMaterial === 'timber';
  const masonry = wallMaterial === 'stone';
  const postTop = (masonry ? 2.69 : timberGate ? 2.47 : 2.21) * scale;
  for (const side of [-1, 1]) {
    const post = offset(position, side * (halfGap + 0.29), 0, angle);
    const width = masonry ? 0.62 : timberGate ? 0.38 : 0.43;
    foundations.box(post, width, masonry ? 1.02 : 0.52, 0.09, postTop, finish.post, angle);
    if (masonry) {
      for (const joint of [0.48, 1.23, 1.91]) {
        foundations.box(post, width + 0.026, 1.04, joint * scale, (joint + 0.05) * scale, finish.course, angle);
      }
      foundations.box(post, width + 0.15, 1.15, postTop - 0.15, postTop + 0.10, finish.crown, angle);
    } else if (!timberGate) {
      foundations.tower(post, postTop, postTop + 0.34 * scale, 0.31, 0.014, finish.finial, 4);
    }
    if (!plan || plan.level < 3 || (side === -1 && gate.wall !== 'front')) continue;
    const finial = postTop + (timberGate ? 0.19 : 0.25);
    const pole = offset(post, 0, 0.10 * inside, angle);
    const flag = gate.wall === 'front' ? 1 : 0.70;
    const cloth = gate.wall === 'front' ? (plan.profile === 'coast' ? '#628384' : '#A8614A')
      : gate.wall === 'back' ? '#A38850' : '#617C78';
    const corner = (x: number, height: number) => [...offset(pole, side * x * flag, 0, angle), finial + height * flag] as const;
    foundations.tower(pole, finial - 0.10, finial + 1.29 * flag, 0.069, 0.041, '#816044', 5);
    foundations.quad(corner(0.06, 1.11), corner(0.87, 0.99), corner(0.72, 0.55), corner(0.06, 0.50), cloth);
    foundations.triangle(corner(0.87, 0.99), corner(1.05, 0.75), corner(0.72, 0.55), tint(cloth, 0.87));
  }
  if (timberGate) {
    const spanning = openingWidth + 1.16;
    foundations.box(position, spanning, 0.54, postTop - 0.22, postTop + 0.04, finish.course, angle);
    timberRoof(foundations, position, spanning + 0.14, 1.33, postTop + 0.08, postTop + 0.58, '#684B43', angle);
  }
  const closed = new Surface(bounds, plan ? elevation : undefined);
  const opened = new Surface(bounds, plan ? elevation : undefined);
  const turn = inside * Math.PI / 2;
  gateLeaf(closed, leftHinge, angle, hingeSpan, 1, finish, wallMaterial, scale);
  gateLeaf(closed, rightHinge, angle, hingeSpan, -1, finish, wallMaterial, scale);
  gateLeaf(opened, leftHinge, angle + turn, hingeSpan, 1, finish, wallMaterial, scale);
  gateLeaf(opened, rightHinge, angle - turn, hingeSpan, -1, finish, wallMaterial, scale);
  const name = `${cityId} ${gate.id ?? 'gate'}`;
  const closedMesh = closed.mesh(`${name} closed`, scene, material);
  const openMesh = opened.mesh(`${name} open`, scene, material);
  openMesh.setEnabled(false);
  return { id: gate.id, point: position, closed: closedMesh, opened: openMesh };
}

function stripedTent(surface: Surface, center: Point, width: number, depth: number, angle: number, roof: string, fabric: string) {
  const eaves = 1.48;
  const ridge = 2.45;
  const point = (x: number, y: number, height: number) => {
    const [px, py] = offset(center, x, y, angle);
    return [px, py, height] as const;
  };
  for (const x of [-width * 0.43, width * 0.43]) for (const y of [-depth * 0.42, depth * 0.42]) {
    surface.box(offset(center, x, y, angle), 0.16, 0.16, 0.08, eaves, '#805F42', angle);
  }
  surface.box(center, width * 0.75, depth * 0.44, 0.08, 0.65, '#A97E54', angle);
  for (let stripe = 0; stripe < 7; stripe++) {
    const left = width * (stripe / 7 - 0.5);
    const right = left + width / 7;
    const shade = stripe % 2 ? fabric : roof;
    surface.quad(point(left, -depth / 2, eaves), point(right, -depth / 2, eaves), point(right, 0, ridge), point(left, 0, ridge), tint(shade, 1.06));
    surface.quad(point(left, depth / 2, eaves), point(right, depth / 2, eaves), point(right, 0, ridge), point(left, 0, ridge), shade);
  }
  for (const side of [-1, 1]) {
    const edge = side * width / 2;
    surface.triangle(point(edge, -depth / 2, eaves), point(edge, depth / 2, eaves), point(edge, 0, ridge), tint(roof, 0.83));
  }
}

function settlementScene(surface: Surface, kind: (typeof atlas.provinces)[number]['type'], gate: Point, angle: number, inside: number) {
  const at = (x: number, depth: number) => offset(gate, x, depth * inside, angle);
  if (kind === 'capital') {
    farmhouse(surface, at(-1.35, 6.45), 5.7, 3.25, 3.85, angle, '#984F37');
    farmhouse(surface, at(3.35, 6.8), 2.35, 2.65, 1.85, angle, '#6F6860');
    surface.box(at(0, 3.95), 3.8, 1.4, 0.075, 0.12, '#AF8A5E', angle);
  } else if (kind === 'marketTown') {
    surface.disc(at(0, 4.85), 2.66, 0.091, '#D7C197', 12);
    stripedTent(surface, at(-2.95, 6.35), 3.7, 3.3, angle, '#9E503D', '#F3D9AB');
    stripedTent(surface, at(2.85, 6.65), 2.8, 2.65, angle, '#4D7976', '#EBD19D');
    for (const x of [3.65, 4.24]) surface.box(at(x, 4.7), 0.43, 0.45, 0.08, 0.52, '#946D45', angle);
  } else if (kind === 'hamlet') {
    farmhouse(surface, at(-2.28, 6.65), 4.8, 2.6, 1.45, angle, '#A27C43');
    surface.tower(at(2.45, 6.15), 0.08, 1.72, 1.06, 0.18, '#C7A457', 7);
    surface.tower(at(4.05, 7.47), 0.08, 1.43, 0.85, 0.15, '#E0B967', 7);
    surface.box(at(3.42, 4.75), 1.47, 0.65, 0.07, 0.12, '#D6B887', angle);
  } else {
    surface.box(at(0.25, 5.25), 3.65, 1.5, 0.07, 0.13, '#B79767', angle);
    farmhouse(surface, at(-3.2, 6.15), 2.53, 2.5, 1.95, angle, '#A86847');
    farmhouse(surface, at(3.25, 6.45), 2.4, 2.35, 1.95, angle, '#B37650');
    farmhouse(surface, at(0.3, 7.6), 2.45, 1.9, 1.8, angle, '#AF7049');
  }
}

function dockScene(surface: Surface, gate: Point, dock: Point, detailed = false, level = 1, landing?: Point) {
  const angle = Math.atan2(dock[1] - gate[1], dock[0] - gate[0]);
  const length = distance(gate, dock);
  // Follow the same beachhead as disembarking armies, even on a shallow coastline.
  const deck = landing ? distance(landing, dock) + 0.48 : length * 0.63;
  const approach = offset(dock, landing ? 0.48 - deck / 2 : -length * 0.27, 0, angle);
  const berth = offset(dock, -0.5, 1.5, angle);
  if (landing && distance(gate, landing) > 0.01) {
    surface.ribbon([gate, landing], 1.82, 0.060, '#A78A60');
    surface.ribbon([gate, landing], 1.38, 0.064, '#B89D70');
    for (let run = 3.2; run < deck - 0.65; run += 3.6) {
      for (const side of [-0.88, 0.88]) {
        surface.tower(offset(dock, -run, side, angle), 0.02, 0.58, 0.17, 0.14, '#73543A', 5);
      }
    }
  }
  surface.box(approach, deck, 1.9, 0.11, 0.21, '#9B6F48', angle);
  if (detailed) {
    const boards = Math.ceil(deck / 0.64);
    for (let index = 0; index < boards; index += 1) {
      const step = deck * ((index + 0.5) / boards - 0.5);
      surface.box(offset(approach, step, 0, angle), deck / boards - 0.023, 1.78, 0.208, 0.225,
        index % 3 ? '#B08758' : '#BB9061', angle);
    }
    surface.box(offset(berth, 0.38, 1.64, angle), 0.74, 0.72, 0.28, 1.02, '#96603C', angle);
    surface.tower(offset(berth, 0.47, 0.83, angle), 0.28, 0.84, 0.31, 0.29, '#775335', 7);
  }
  surface.box(berth, 2.3, 5.2, 0.13, 0.28, '#BE9260', angle);
  for (const step of [-2, -1, 0, 1, 2]) {
    surface.box(offset(berth, 0, step * 0.88, angle), 2.20, 0.07, 0.27, 0.295, '#9C744E', angle);
  }
  for (const index of [-2, 0, 2]) {
    const post = offset(dock, -1.0, index + 1.5, angle);
    surface.tower(post, 0.11, 1.02, 0.23, 0.21, '#795B40', 5);
  }
  for (let tier = 2; tier <= level; tier++) {
    const sign = tier === 2 ? -1 : 1;
    surface.box(offset(dock, -4.5, sign * 2.4, angle), 1.94, 5.3, 0.1, 0.3, '#A2734C', angle);
    surface.box(offset(dock, -2.7, sign * 5, angle), 5.4, 1.45, 0.1, 0.35, '#CB9F6A', angle);
    farmhouse(surface, offset(dock, -4.5, sign * 3.3, angle), 1.96, 2.34, 1.76, angle, '#406764');
  }
  const post = offset(dock, -0.85, 3.74, angle);
  surface.tower(post, 0.18, 1.92, 0.21, 0.14, '#6A4D36', 5);
  surface.tower(offset(post, 0.38, 0, angle), 1.26, 1.78, 0.29, 0.10, '#D7AC60', 6);
}

function palaceScene(surface: Surface, gate: Point, angle: number, inside: number) {
  const at = (x: number, depth: number) => offset(gate, x, depth * inside, angle);
  const sandstone = imperialFortification.wall;
  const dressedStone = imperialFortification.crown;
  const granite = '#8C8274';
  const aperture = '#414140';
  const gilding = '#E9B763';
  const box = (x: number, depth: number, width: number, length: number, base: number, top: number, shade: string) => {
    surface.box(at(x, depth), width, length, base, top, shade, angle);
  };
  const terrace = (width: number, front: number, back: number, base: number, top: number, shade: string) => {
    const r = width / 2;
    const bevel = 1.85;
    const ring = [at(-r + bevel, front), at(r - bevel, front), at(r, front + bevel), at(r, back - bevel),
      at(r - bevel, back), at(-r + bevel, back), at(-r, back - bevel), at(-r, front + bevel)];
    surface.prism(ring, base, top, shade);
  };
  const roof = (x: number, depth: number, width: number, length: number, eaves: number, ridge: number) => {
    const corners = (w: number, d: number, height: number) => ([[-w, -d], [w, -d], [w, d], [-w, d]] as const)
      .map(([dx, dz]) => [...at(x + dx, depth + dz), height] as const);
    const lower = corners(width / 2, length / 2, eaves);
    const upper = corners(width * 0.31, length * 0.20, ridge);
    const copper = ['#BE573D', '#98462E', '#833F33', '#C86F47'];
    for (let side = 0; side < 4; side += 1) {
      const next = (side + 1) % 4;
      surface.quad(lower[side], lower[next], upper[next], upper[side], copper[side]);
    }
    box(x, depth, width * 0.63, length * 0.41, ridge - 0.07, ridge + 0.13, '#A65B39');
    box(x, depth, width * 0.63, 0.19, ridge + 0.13, ridge + 0.26, gilding);
    box(x, depth, width, length, eaves - 0.16, eaves + 0.02, gilding);
  };

  // The strategic model starts behind the rear wall of the nine-step battlefield court.
  terrace(28.3, 10.1, 34.8, 0.075, 1.65, granite);
  terrace(28.8, 10.2, 34.9, 1.52, 1.88, sandstone);
  terrace(22.0, 14.2, 33.25, 1.88, 3.22, '#B9A17F');
  terrace(22.35, 14.05, 33.42, 3.08, 3.40, dressedStone);
  for (let step = 0; step < 5; step += 1) {
    box(0, 9.35 + step * 0.56, 6.5 - step * 0.35, 0.6, 0.07, 0.36 + step * 0.39, sandstone);
  }
  box(0, 14.15, 3.25, 5.0, 1.88, 1.96, '#DBC698');

  for (const side of [-1, 1]) {
    box(side * 7.1, 11.55, 10.3, 1.35, 1.88, 5.05, sandstone);
    box(side * 7.1, 11.55, 10.45, 1.55, 4.74, 5.18, dressedStone);
    box(side * 12.2, 21.75, 1.45, 20.25, 1.88, 5.45, sandstone);
    box(side * 12.2, 21.75, 1.63, 20.4, 5.17, 5.59, dressedStone);
    for (const x of [3.2, 5.0, 6.8, 8.6, 10.4]) {
      box(side * x, 11.55, 0.84, 1.2, 5.16, 5.91, dressedStone);
      box(side * x, 10.85, 0.25, 0.12, 3.38, 4.20, aperture);
    }
    for (const depth of [15.3, 17.65, 20.0, 22.35, 24.7, 27.05, 29.4]) {
      box(side * 12.2, depth, 1.3, 1.05, 5.58, 6.32, dressedStone);
    }
    for (const depth of [11.85, 32.0]) {
      const center = at(side * 11.9, depth);
      const crown = depth < 20 ? 8.0 : 9.25;
      surface.tower(center, 0.095, 2.25, 2.76, 2.34, granite, 8);
      surface.tower(center, 2.25, crown, 2.24, 1.94, sandstone, 8);
      surface.tower(center, crown - 0.32, crown, 2.27, 2.49, dressedStone, 8);
      surface.tower(center, crown, crown + 0.48, 2.49, 2.49, '#A09177', 8);
      for (let tooth = 0; tooth < 8; tooth += 1) {
        const bearing = tooth * Math.PI / 4;
        const crenel = offset(center, Math.cos(bearing) * 2.12, Math.sin(bearing) * 2.12);
        surface.box(crenel, 0.74, 0.86, crown + 0.47, crown + 1.35, dressedStone, bearing);
      }
      box(side * 11.9, depth - 1.96, 0.32, 0.18, crown - 2.15, crown - 0.9, aperture);
    }
    box(side * 6.4, 24.4, 5.1, 12.0, 3.4, 7.8, sandstone);
    box(side * 6.4, 18.39, 3.75, 0.22, 6.65, 6.92, dressedStone);
    roof(side * 6.4, 24.4, 5.85, 12.8, 7.8, 9.95);
    for (const x of [5.1, 6.4, 7.7]) {
      for (const depth of [18.41, 30.39]) box(side * x, depth, 0.42, 0.14, 5.21, 6.48, aperture);
    }
    box(side * 3.75, 14.4, 0.26, 0.26, 1.92, 7.1, '#7F694B');
    box(side * 4.48, 14.4, 1.58, 0.16, 5.12, 6.78, '#A44439');
    box(side * 4.48, 14.29, 0.2, 0.12, 5.12, 6.78, gilding);
  }
  box(0, 33.0, 23.8, 1.43, 1.85, 6.08, sandstone);
  box(0, 33.0, 24.2, 1.66, 5.72, 6.23, dressedStone);
  for (const x of [-9, -6.75, -4.5, -2.25, 0, 2.25, 4.5, 6.75, 9]) {
    box(x, 33.0, 1.05, 1.29, 6.22, 7.05, dressedStone);
    box(x, 33.73, 0.38, 0.13, 4.06, 5.20, aperture);
  }

  box(0, 23.9, 12.35, 11.4, 3.40, 9.14, dressedStone);
  box(0, 23.9, 12.5, 11.56, 8.36, 8.67, '#C58D5B');
  box(0, 18.11, 3.3, 0.36, 3.4, 7.22, '#AB8C6C');
  box(0, 17.88, 2.25, 0.24, 3.43, 6.78, aperture);
  surface.tower(at(0, 17.73), 6.37, 7.24, 1.08, 0.15, '#CCAA71', 6);
  for (const x of [-4.6, -2.95, 2.95, 4.6]) {
    for (const depth of [18.07, 29.63]) box(x, depth, 0.53, 0.17, 5.55, 7.72, aperture);
    for (const depth of [17.97, 29.69]) box(x, depth, 0.7, 0.25, 5.45, 5.71, sandstone);
  }
  roof(0, 23.9, 13.42, 12.4, 9.14, 12.38);
  box(0, 24.5, 7.0, 5.25, 11.95, 15.13, dressedStone);
  for (const x of [-2.26, 0, 2.26]) {
    for (const depth of [21.86, 27.14]) box(x, depth, 0.62, 0.16, 12.76, 14.63, aperture);
  }
  roof(0, 24.5, 8.0, 6.13, 15.13, 17.44);
  surface.tower(at(0, 24.5), 17.62, 18.61, 0.48, 0.20, gilding, 6);
  surface.tower(at(0, 24.5), 18.61, 20.38, 0.32, 0, gilding, 6);
}

function damageableFortification(scene: Scene, material: Material, bounds: BoardBounds, elevation: ((point: Point) => number) | undefined,
  { id, name, strength }: { id: string; name: string; strength: number }, intact: Surface,
  drawCracks: (surface: Surface) => void, drawDebris: (surface: Surface) => void): FortificationVisual {
  const intactMesh = intact.mesh(name, scene, material);
  intactMesh.freezeWorldMatrix();
  const build = (damaged: boolean) => {
    const model = new Surface(bounds, elevation);
    if (damaged) drawCracks(model);
    else drawDebris(model);
    const mesh = model.mesh(`${name} ${damaged ? 'cracks' : 'rubble'}`, scene, material);
    mesh.freezeWorldMatrix();
    return mesh;
  };
  let cracks: Mesh | undefined;
  let rubble: Mesh | undefined;
  let visible = 'intact';
  return { id, intactMesh, setStrength(remaining = strength) {
    const next = remaining <= 0 ? 'breached' : remaining <= strength * 0.65 ? 'damaged' : 'intact';
    if (next === visible) return;
    visible = next;
    if (next === 'damaged') cracks ??= build(true);
    if (next === 'breached') rubble ??= build(false);
    intactMesh.setEnabled(next !== 'breached');
    cracks?.setEnabled(next === 'damaged');
    rubble?.setEnabled(next === 'breached');
  } };
}

function cityModels(surface: Surface, scene: Scene, material: Material, bounds: BoardBounds, campaign: boolean,
  settlement?: SettlementPlan, raised?: Surface, elevation?: (point: Point) => number, camp?: TacticalCampPlan) {
  const gates: GateVisual[] = [];
  const wallSections: FortificationVisual[] = [];
  const towers: FortificationVisual[] = [];
  for (const city of atlas.provinces) {
    const plan = settlement?.cityId === city.id ? settlement : undefined;
    if (!plan && camp?.cityId === city.id) continue;
    if (!plan && !isWithin(city.gate, bounds, 32)) continue;
    const imperial = city.id === imperialCapitalId;
    const foundations = raised ?? surface;
    const fortifications = plan?.fortifications;
    const rank = fortifications?.rank ?? 0;
    const level = plan?.level ?? 1;
    const materialOf = (layer: 'outer' | 'inner') => fortifications?.layers?.find(({ id }) => id === layer)?.material
      ?? settlementWallMaterial(city.id, level, rank, layer);
    const courtyard = plan?.court ?? cityCourtyard(city);
    const perimeter = fortifications?.perimeter.length === 4 ? fortifications.perimeter : courtyard;
    const gate = plan?.gate ?? city.gate;
    const [frontLeft, frontRight, backRight, backLeft] = courtyard;
    const angle = Math.atan2(frontRight[1] - frontLeft[1], frontRight[0] - frontLeft[0]);
    const rear: Point = [(backLeft[0] + backRight[0]) / 2, (backLeft[1] + backRight[1]) / 2];
    const clearY = (rear[0] - gate[0]) * -Math.sin(angle) + (rear[1] - gate[1]) * Math.cos(angle);
    const entries = plan?.siege?.entries ?? [];
    const plannedGates = entries.filter(({ kind }) => kind === 'gate');
    const gateSites: readonly GateSite[] = plannedGates.length ? plannedGates : [{
      position: gate, wall: 'front', openingWidth: plan?.openingWidth ?? 8 / atlas.coordinates.tacticalUnitsPerStep,
    }];
    const center = offset(gate, 0, clearY / 2, angle);
    const wallSegments: readonly WallRenderSegment[] = plan?.siege?.walls ?? wallSides.map((side, index) => {
      const from = perimeter[index];
      return { from, to: perimeter[(index + 1) % perimeter.length], side, inward: [center[0] - from[0], center[1] - from[1]] };
    });
    if (!plan) foundations.polygon(courtyard, 0.065, palette.gravel);
    for (const { id, from: start, to: end, height, layer, side, inward } of wallSegments) {
      const length = distance(start, end);
      if (!length) continue;
      const wallAngle = Math.atan2(end[1] - start[1], end[0] - start[0]);
      const cos = Math.cos(wallAngle);
      const sin = Math.sin(wallAngle);
      const lateral = ([x, y]: Point) => (y - start[1]) * cos - (x - start[0]) * sin;
      const along = ([x, y]: Point) => (x - start[0]) * cos + (y - start[1]) * sin;
      const inside = Math.sign(inward[1] * cos - inward[0] * sin) || 1;
      const wallMaterial = materialOf(layer ?? 'outer');
      const finish = wallFinish(wallMaterial, layer ?? 'outer', imperial);
      const touchesWall = (feature: { wallId?: string; wall: WallSide }) => id ? feature.wallId === id : feature.wall === side;
      const stations = plan?.siege?.wallPositions.filter(touchesWall) ?? [];
      const crest = height ?? stations[0]?.elevation ?? settlementWallHeight(level, rank, wallMaterial);
      const walk = (stations.length || (height !== undefined && wallMaterial !== 'palisade')) ? {
        inside, depth: Math.max(1.34, ...stations.map(({ position }) => Math.abs(lateral(position)) + 0.57)),
      } : undefined;
      const onWall = (pin: number) => offset(start, pin, 0, wallAngle);
      const drawWall = (target: Surface, a: number, b: number) => {
        drawWallRun(target, onWall(a), onWall(b), wallMaterial, finish, crest, rank, walk, layer);
      };
      const drawSteps = (target: Surface, station: typeof stations[number]) => {
        wallSteps(target, station.access, station.position, station.elevation, finish, wallMaterial === 'stone');
        target.disc(station.position, 0.29, station.elevation + 0.025, finish.crown, 6);
      };
      const gateGaps = gateSites.filter(touchesWall).map((entry) => {
        const pin = along(entry.position);
        const gateScale = crest / (wallMaterial === 'palisade' ? 1.98 : entry.wall === 'front' ? 2.35 : 2.58);
        gates.push(drawGate(foundations, scene, material, bounds, city.id, entry, wallAngle, inside, gateScale,
          finish, wallMaterial, plan, elevation));
        return { begin: pin - entry.openingWidth / 2, end: pin + entry.openingWidth / 2 };
      });
      const sections = (plan?.siege?.sections ?? []).flatMap((section) => {
        if (section.wallId !== id) return [];
        const from = along(section.from);
        const to = along(section.to);
        const begin = Math.max(0, Math.min(from, to));
        const end = Math.min(length, Math.max(from, to));
        return end > begin + 0.02 ? [{ section, begin, end }] : [];
      });
      const gaps = [...gateGaps, ...sections].sort((a, b) => a.begin - b.begin);
      let cursor = 0;
      for (const gap of gaps) {
        if (gap.begin > cursor) drawWall(foundations, cursor, gap.begin);
        cursor = Math.max(cursor, gap.end);
      }
      if (cursor < length) drawWall(foundations, cursor, length);
      const sectionStations = new Map<string, typeof stations>();
      for (const station of stations) {
        const pin = along(station.position);
        const owner = sections.find(({ begin, end }) => pin >= begin && pin <= end)?.section;
        if (owner) {
          const own = sectionStations.get(owner.id) ?? [];
          sectionStations.set(owner.id, [...own, station]);
        } else drawSteps(foundations, station);
      }
      for (const { section, begin, end } of sections) {
        const intact = new Surface(bounds, elevation);
        drawWall(intact, begin, end);
        for (const station of sectionStations.get(section.id) ?? []) drawSteps(intact, station);
        const wall = { from: onWall(begin), to: onWall(end), height: crest, inside, material: wallMaterial, finish };
        wallSections.push(damageableFortification(scene, material, bounds, elevation,
          { id: section.id, name: `${city.id} ${section.id}`, strength: section.strength }, intact,
          (target) => drawWallDamage(target, wall), (target) => drawWallRubble(target, wall)));
      }
    }
    const siegeTowers = new Map((plan?.siege?.towers ?? []).map((tower) => [tower.id, tower]));
    for (const { id, position, radius, height, layerId } of fortifications?.bastions ?? []) {
      const layer = layerId ?? 'outer';
      const towerMaterial = materialOf(layer);
      const finish = wallFinish(towerMaterial, layer, imperial);
      const siegeTower = id ? siegeTowers.get(id) : undefined;
      const model = siegeTower ? new Surface(bounds, elevation) : foundations;
      if (towerMaterial === 'stone') bastion(model, position, radius, height, finish);
      else woodenWatchtower(model, position, radius, height, towerMaterial === 'timber', angle);
      if (siegeTower) {
        const tower = { point: position, radius, height, material: towerMaterial, finish, angle };
        towers.push(damageableFortification(scene, material, bounds, elevation,
          { id: siegeTower.id, name: `${city.id} ${siegeTower.id}`, strength: siegeTower.strength }, model,
          (target) => drawTowerDamage(target, tower), (target) => drawTowerRubble(target, tower)));
      }
    }

    if (plan && elevation) {
      drawSettlement(surface, foundations, plan, (point) => boardSurfaceHeight(point) + elevation(point));
    } else if (!campaign) {
      const court = { id: city.id, kind: city.type, gate, angle, inward: Math.sign(clearY), imperial };
      drawTacticalCourtyard(foundations, court, farmhouse);
      drawCourtyardFortifications(foundations, { ...court, material: materialOf('outer'), openingWidth: gateSites[0].openingWidth });
    } else if (imperial) palaceScene(surface, city.gate, angle, Math.sign(clearY));
    else settlementScene(surface, city.type, city.gate, angle, Math.sign(clearY));
    if (plan?.port) drawHarbor(foundations, surface, plan.port);
    else if (city.dock) dockScene(surface, city.gate, city.dock);
  }
  return { gates, wallSections, towers };
}

function campaignKeep(surface: Surface, center: Point, angle: number, level: number) {
  const width = 2.92 + level * 0.41;
  const depth = 1.77 + level * 0.29;
  const top = 1.51 + level * 0.59;
  const base = level >= 4 ? 0.39 : 0.14;
  surface.box(center, width, depth, 0.067, base, '#918165', angle);
  farmhouse(surface, center, width * 0.86, depth * 0.85, top, angle, '#97553C', base, false);
  if (level < 3) return;
  surface.box(center, width * 0.89, depth * 0.87, top * 0.64, top * 0.69, '#C1A787', angle);
  for (const side of [-1, 1]) {
    const tower = offset(center, side * width * 0.36, depth * 0.34, angle);
    const radius = 0.30 + level * 0.064;
    surface.tower(tower, base, top * 0.98, radius, radius * 0.93, '#C1AA83', 6);
    surface.tower(tower, top * 0.98, top + 0.45 + level * 0.13, radius * 1.14, 0.025, '#A45D3D', 6);
  }
  for (const u of [-0.28, 0, 0.28]) {
    const window = offset(center, u * width, depth * 0.431, angle);
    surface.box(window, 0.23 + level * 0.031, 0.030, top * 0.73, top * 0.88, '#604D3C', angle);
  }
  if (level >= 5) {
    const ridge = top + depth * 0.85 * 0.37;
    const lantern = offset(center, -width * 0.16, 0.07, angle);
    const radius = 0.32 + level * 0.035;
    surface.tower(lantern, ridge - 0.49, ridge + 0.34, radius, radius * 0.86, '#C7AD85', 6);
    surface.tower(lantern, ridge + 0.32, ridge + 0.75, radius * 1.17, 0.034, '#AD673D', 6);
    surface.tower(lantern, ridge + 0.73, ridge + 0.90, 0.084, 0.025, '#E2B873', 5);
  }
}

function campaignDistrict(surface: Surface, center: Point, angle: number, district: Exclude<DistrictType, 'walls'> | 'market' | 'unique',
  rank: number, available = 1) {
  const size = (0.88 + rank * 0.11) * available;
  const at = (x: number, depth: number) => offset(center, x * size, depth * size, angle);
  const training = isTrainingWard(district) ? trainingWardColors[district] : undefined;
  surface.box(center, 3.9 * size, 2.70 * size, 0.061, 0.096, training?.yard ?? (district === 'stables' ? '#AE975F' : '#B5A384'), angle);
  if (district === 'market') {
    stripedTent(surface, at(-0.88, 0.18), 1.64 * size, 1.48 * size, angle, '#AE6247', '#EDC79A');
    stripedTent(surface, at(0.94, 0.17), 1.59 * size, 1.46 * size, angle, '#578785', '#EBD19D');
  } else if (district === 'unique') {
    farmhouse(surface, at(-0.15, 0.0), 2.45 * size, 1.64 * size, 1.55 + rank * 0.23, angle, '#95563F');
    for (let i = 0; i < rank; i++) surface.tower(at(1.34, (i - 1) * 0.76), 0.10, 1.87 + rank * 0.19, 0.38 * size, 0.29, '#CA9D53', 6);
    surface.tower(at(-0.15, 0), 1.34, 2.9 + rank * 0.25, 0.43 * size, 0.02, '#E7B655', 5);
  } else if (district === 'works') {
    farmhouse(surface, at(-0.62, 0.10), 1.82 * size, 1.56 * size, 1.47, angle, '#98713F');
    for (const y of [-0.56, 0.60]) surface.tower(at(1.02, y), 0.11, 1.56 + rank * 0.18, 0.43 * size, 0.14, '#C7A064', 6);
  } else if (training) {
    farmhouse(surface, at(-0.83, 0.18), 1.59 * size, 1.75 * size, 1.43 + rank * 0.19, angle, training.roof);
    if (district === 'barracks') {
      surface.box(at(0.84, 0.67), 1.38 * size, 0.21 * size, 0.10, 0.43, '#7F694C', angle);
      for (const x of rank > 1 ? [0.33, 0.84, 1.35] : [0.52, 1.16]) {
        surface.box(at(x, 0.57), 0.38 * size, 0.14 * size, 0.32, 0.89, training.trim, angle);
        surface.box(at(x, 0.48), 0.14 * size, 0.08 * size, 0.51, 0.70, '#9C533E', angle);
      }
    } else if (district === 'sword-school') {
      surface.box(at(0.87, 0.02), 1.61 * size, 1.57 * size, 0.10, 0.26, '#8D694D', angle);
      surface.box(at(0.87, 0.02), 1.40 * size, 1.36 * size, 0.26, 0.275, training.trim, angle);
      for (const x of [0.53, 1.21]) {
        surface.tower(at(x, 0.11), 0.27, 0.77, 0.10 * size, 0.09 * size, '#8D694D', 4);
        surface.tower(at(x, 0.11), 0.71, 0.98, 0.23 * size, 0.19 * size, '#BA8B54', 5);
      }
    } else {
      surface.box(at(0.86, 0.54), 1.40 * size, 0.25 * size, 0.10, 0.53, '#82684E', angle);
      for (const x of rank > 1 ? [0.34, 0.68, 1.02, 1.36] : [0.44, 0.85, 1.26]) {
        surface.tower(at(x, 0.44), 0.11, 0.97, 0.043 * size, 0.031 * size, '#977854', 4);
        surface.tower(at(x, 0.44), 0.97, 1.20, 0.09 * size, 0.008, training.trim, 4);
      }
    }
  } else if (district === 'forge') {
    farmhouse(surface, at(-0.37, 0.05), 2.45 * size, 1.76 * size, 1.65 + rank * 0.15, angle, '#615B61');
    surface.tower(at(0.52, -0.36), 0.12, 2.56 + rank * 0.23, 0.29 * size, 0.21, '#76695D', 5);
    surface.disc(at(0.52, -0.36), 0.13, 2.566 + rank * 0.23, '#453B34', 5);
  } else if (district === 'stables') {
    farmhouse(surface, at(-0.84, 0.18), 1.88 * size, 2.14 * size, 1.56 + rank * 0.16, angle, '#AA844E');
    const pen = at(0.99, 0.26);
    surface.box(pen, 1.48 * size, 1.59 * size, 0.10, 0.13, '#927C4F', angle);
    for (const y of [-0.43, 0.93]) surface.box(at(0.99, y), 1.45 * size, 0.14, 0.20, 0.55, '#876346', angle);
    surface.box(at(1.59, 0.25), 0.13, 1.43 * size, 0.22, 0.55, '#866347', angle);
  } else {
    farmhouse(surface, at(-0.65, 0.08), 2.15 * size, 1.86 * size, 1.68 + rank * 0.18, angle, '#56817E');
    for (const y of [-0.52, 0.13, 0.71]) surface.box(at(1.14, y), 0.80 * size, 0.41, 0.10, 0.57, '#8C633B', angle);
  }
}

export function drawCampaignCities(scene: Scene, material: Material, bounds: BoardBounds,
  profiles: readonly CampaignCityProfile[] = [], damageSites: DistrictDamageSite[] = []): Mesh {
  const surface = new Surface(bounds);
  const known = new Map(profiles.map((profile) => [profile.id, profile]));
  for (const city of atlas.provinces) {
    if (!isWithin(city.gate, bounds, 32)) continue;
    const profile = known.get(city.id);
    const imperial = city.id === imperialCapitalId;
    const fort = profile?.districts.walls ?? 0;
    const level = profile?.level ?? 1;
    const outer = settlementWallMaterial(city.id, level, fort, 'outer');
    const finish = wallFinish(outer, 'outer', imperial);
    const outerHeight = settlementWallHeight(level, fort, outer) * 0.83;
    const court = cityCourtyard(city);
    const [left, right, backRight, backLeft] = court;
    const angle = Math.atan2(right[1] - left[1], right[0] - left[0]);
    const rear: Point = [(backLeft[0] + backRight[0]) / 2, (backLeft[1] + backRight[1]) / 2];
    const inside = Math.sign((rear[0] - city.gate[0]) * -Math.sin(angle) + (rear[1] - city.gate[1]) * Math.cos(angle));
    const at = (x: number, depth: number) => offset(city.gate, x, depth * inside, angle);
    const recordDamage = (point: Point, severity: number | undefined, options: Omit<DistrictDamageSite, 'point' | 'severity'> = {}) => {
      if (!severity) return;
      const site = { point, severity, ...options };
      damageSites.push(site);
      drawDistrictDamage(surface, site);
    };
    surface.polygon(court, 0.085, palette.gravel);
    if (!imperial) {
      // The unscouted settlement gets inhabited streets without leaking
      // information about its owner, district upgrades or military strength.
      surface.ribbon([at(0, 0), at(0, 3.9)], 1.42, 0.088, '#D7BF91');
      if (!profile || level < 4) {
        farmhouse(surface, at(-3.52, 2.13), 2.1, 1.8, 1.26, angle, '#66736B', 0.1, false);
        const well = at(3.54, 2.19);
        surface.tower(well, 0.09, 0.55, 0.74, 0.65, '#928262', 7);
        surface.disc(well, 0.561, 0.56, '#486762', 7);
      }
    }
    const walls: readonly (readonly [Point, Point])[] = [[left, at(-0.95, 0)], [at(0.95, 0), right],
      [right, backRight], [backRight, backLeft], [backLeft, left]];
    for (const [start, end] of walls) {
      drawWallRun(surface, start, end, outer, finish, outerHeight, fort);
    }
    if (fort || outer === 'timber') for (const point of fort >= 2 ? court : [left, right]) {
      const radius = 0.54 + fort * 0.17;
      const height = 2.33 + fort * 0.39;
      if (outer === 'stone') bastion(surface, point, radius, height, finish);
      else woodenWatchtower(surface, point, radius, height, outer === 'timber', angle);
    }
    if (!imperial && profile && level >= 5 && fort >= 2 && settlementHasInnerWall({ id: city.id, development: {
      level, districts: profile.districts, portLevel: profile.portLevel, project: null,
    } })) {
      const inner = settlementWallMaterial(city.id, level, fort, 'inner');
      const innerGate = at(0, 3.28);
      const innerHalf = 3.63;
      const ring = [at(-innerHalf, 3.28), at(innerHalf, 3.28), at(innerHalf, 8.53), at(-innerHalf, 8.53)];
      const dry = ring.every((a, index) => {
        const b = ring[(index + 1) % ring.length];
        return [0, 0.25, 0.5, 0.75].every((t) => Number.isFinite(landCost([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])));
      });
      if (dry) {
        const innerFinish = wallFinish(inner, 'inner', imperial);
        const innerHeight = settlementWallHeight(level, fort, inner) * 0.93;
        const lines: readonly (readonly [Point, Point])[] = [[ring[0], at(-0.72, 3.28)], [at(0.72, 3.28), ring[1]],
          [ring[1], ring[2]], [ring[2], ring[3]], [ring[3], ring[0]]];
        for (const [start, end] of lines) drawWallRun(surface, start, end, inner, innerFinish, innerHeight, fort);
        gateLeaf(surface, offset(innerGate, -0.74, 0, angle), angle, 1.48, 1, innerFinish, inner, 0.92);
      }
    }
    gateLeaf(surface, at(-0.95, 0), angle, 1.9, 1, finish, outer, outerHeight / 2.12);
    if (outer === 'timber') timberRoof(surface, city.gate, 2.76, 0.99, outerHeight - 0.12, outerHeight + 0.37, '#684B43', angle);
    if (city.dock) dockScene(surface, city.gate, city.dock, !!profile, profile?.portLevel, portLandingPoint(city));
    if (imperial) palaceScene(surface, city.gate, angle, inside);
    else if (!profile) settlementScene(surface, city.type, city.gate, angle, inside);
    else campaignKeep(surface, at(0, 5.79), angle, profile.level);
    if (!profile) continue;

    const damage = profile.damage ?? {};
    recordDamage(at(1.7, 0.6), damage.walls, { height: outerHeight * 0.8 });
    recordDamage(at(-1.6, 6.15), damage.keep, { height: 1.65 + level * 0.67 });
    if (city.dock) recordDamage(city.dock, damage.port, { height: 0.44, wet: true });
    const districts = (['barracks', 'sword-school', 'spear-school', 'forge', 'stables', 'workshop', 'works'] as const).flatMap((district) => {
      const rank = profile.districts[district];
      return rank || damage[district] ? [{ district, rank: rank ?? 0 }] : [];
    });
    const market = city.type === 'marketTown' || !!city.dock || (profile.marketLevel ?? 1) > 1;
    const layout = [
      ...(market ? [{ district: 'market' as const, rank: profile.marketLevel ?? 1 }] : []),
      ...(profile.uniqueLevel || damage.unique ? [{ district: 'unique' as const, rank: profile.uniqueLevel ?? 0 }] : []),
      ...districts,
    ];
    const occupied: Point[] = [];
    for (const { district, rank } of layout) {
      const lots = district === 'market' ? [[-6.8, 2.9], [6.8, 2.9], [-7.3, 5.7], [7.3, 5.7]]
        : [[-6.8, 7.5], [6.8, 7.5], [-2.45, 10.64], [2.45, 10.64], [-7.5, 3.24], [7.5, 3.24]];
      const spare = [[-7.5, 11.6], [7.5, 11.6], [-3.45, 14.0], [3.45, 14.0], [-9.0, -0.95], [9.0, -0.95]];
      for (const available of [1, 0.75]) {
        const clearance = (district === 'market' ? 1.60 : 1.50) * available;
        const closer = available < 1 ? [[-3.1, 2.2], [3.1, 2.2], [-3.5, 8.6], [3.5, 8.6]] : [];
        const location = [...lots, ...spare, ...closer].map(([x, y]) => at(x, y)).find((point) => {
          if (occupied.some((neighbor) => distance(neighbor, point) < 3.78) ||
            atlas.provinces.some((neighbor) => neighbor.id !== city.id && distance(neighbor.gate, point) < 5.6)) return false;
          return [-1, 0, 1].every((x) => [-1, 0, 1].every((y) => {
            const sample = offset(point, x * 1.38 * clearance, y * clearance, angle);
            const cost = landCost(sample);
            return Number.isFinite(cost) && (x !== 0 || y !== 0 || cost !== 0.7);
          }));
        });
        if (!location) continue;
        if (rank) campaignDistrict(surface, location, angle, district, rank, available);
        const scar = rank ? offset(location, 0, (1.14 + rank * 0.13) * inside * available, angle) : location;
        recordDamage(scar, damage[district], { height: rank ? 1.04 + rank * 0.19 : 0.42, ruin: !rank });
        occupied.push(location);
        break;
      }
    }
    if (damage.irrigation) {
      const point = [[-4.9, 0.5], [4.9, 0.5], [2.4, -2.35], [-2.4, -2.35]].map(([x, y]) => at(x, y))
        .find((point) => Number.isFinite(landCost(point)) && occupied.every((lot) => distance(point, lot) >= 2.8));
      if (point) recordDamage(point, damage.irrigation, { ruin: true, wet: true });
    }
  }
  const mesh = surface.mesh('Campaign city models', scene, material);
  mesh.freezeWorldMatrix();
  return mesh;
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
    : cityModels(surface, scene, material, bounds, campaign, settlement, raised, elevation, camp);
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
