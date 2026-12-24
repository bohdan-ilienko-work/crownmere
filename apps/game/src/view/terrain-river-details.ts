import { drawCampaignWater } from './campaign-water';
import { color, distance, isWithin, Surface } from './geometry';
import type { BoardBounds } from './geometry';
import { drawDirtRoad } from './roads';
import type { PavementCut } from './settlement-paving';
import { drawTacticalStreamDetails } from './tactical-ground-detail';
import { drawGroundBands, palette } from './terrain-ground';
import { provinceBorders } from './terrain-ownership';
import { contains, extents, forestAreas, forestAt, intersects } from './terrain-spatial';
import { atlas, landscape, riverMouths, tributaryWidth, worldContinentAt } from '@crownmere/simulation';
import type { Point } from '@crownmere/simulation';

export function waterAndRoads(surface: Surface, bounds: BoardBounds, campaign: boolean, roads = surface,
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

export function drawRiverMouth(surface: Surface, { centerline, ring }: (typeof riverMouths)[number]['channels'][number]) {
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
