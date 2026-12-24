import { drawCampaignShrub, drawCampaignTree } from './campaign-forest';
import { distance, isWithin, offset, rng, Surface, tint } from './geometry';
import type { BoardBounds } from './geometry';
import { nearCampaignRoad } from './roads';
import { drawTacticalForest } from './tactical-forest';
import { decorWindow, forestAreas, forestAt, intersects } from './terrain-spatial';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';
import { atlas, cityCourtyard, landCost, landscape, waterCost } from '@crownmere/simulation';
import type { Point } from '@crownmere/simulation';

type Crag = (typeof landscape.crags)[number];

export type Elevation = readonly [number, number, number];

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

export function drawTacticalCrag(surface: Surface, crag: Crag) {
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

export function bankDetails(surface: Surface, bounds: BoardBounds, line: readonly Point[], halfWater: number, shoreSide?: number) {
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

export function foliageMeshes(scene: Scene, material: Material, bounds: BoardBounds, campaign: boolean,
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
