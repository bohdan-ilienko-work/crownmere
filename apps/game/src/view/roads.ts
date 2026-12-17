import { atlas, type Point } from '@crownmere/simulation';
import { distance, offset, rng, tint, type Surface } from './geometry';

type Road = (typeof atlas.roads)[number];
type Station = { point: Point; travelled: number; angle: number; left: number; right: number };
const soilHeight = 0.051;
const bridges = new Map(atlas.water.tributaries.map(({ bridge }) => [bridge.onRoad, bridge]));

function roadStations(road: Road, phase: number): Station[] {
  const [origin, ...waypoints] = road.centerline;
  const samples = [{ point: origin, travelled: 0 }];
  for (const to of waypoints) {
    const { point: from, travelled } = samples.at(-1)!;
    const length = distance(from, to);
    if (!length) continue;
    const intervals = Math.ceil(length / 3.2);
    for (let step = 1; step <= intervals; step++) {
      const progress = step / intervals;
      const point: Point = [from[0] + (to[0] - from[0]) * progress, from[1] + (to[1] - from[1]) * progress];
      samples.push({ point, travelled: travelled + length * progress });
    }
  }
  const cartRoad = road.width >= 4;
  const bridge = bridges.get(road.id);
  return samples.map(({ point, travelled }, index) => {
    const previous = samples[Math.max(0, index - 1)].point;
    const next = samples[Math.min(samples.length - 1, index + 1)].point;
    const angle = Math.atan2(next[1] - previous[1], next[0] - previous[0]);
    const approach = bridge ? Math.max(0, 1 - distance(point, bridge.center) / 9) : 0;
    const halfWidth = (cartRoad ? 0.82 : 0.45) + approach * 0.55;
    return {
      point, travelled, angle,
      left: halfWidth * (1 + 0.18 * Math.sin(travelled * 0.31 + phase) + 0.10 * Math.cos(travelled * 0.74)),
      right: halfWidth * (1 + 0.17 * Math.cos(travelled * 0.25 + phase) + 0.11 * Math.sin(travelled * 0.59)),
    };
  });
}

function section(station: Station, position: number, height: number) {
  const width = position < 0 ? station.left : station.right;
  const [x, y] = offset(station.point, 0, width * position, station.angle);
  return [x, y, height] as const;
}

export function drawDirtRoad(surface: Surface, road: Road, forestAt: (point: Point) => boolean) {
  const origin = road.centerline[0];
  if (!origin || road.centerline.length < 2) return;
  const random = rng(Math.round(origin[0] * 2609 + origin[1] * 1789) + Number(road.id.slice(1)) * 769);
  const phase = random() * Math.PI * 2;
  const stations = roadStations(road, phase);
  const cartRoad = road.width >= 4;
  for (let index = 1; index < stations.length; index++) {
    const from = stations[index - 1];
    const to = stations[index];
    const midpoint: Point = [(from.point[0] + to.point[0]) / 2, (from.point[1] + to.point[1]) / 2];
    const wooded = forestAt(midpoint);
    const variation = 1 + 0.07 * Math.sin(from.travelled * 0.15 + phase) + 0.035 * Math.cos(from.travelled * 0.54);
    const soil = tint(wooded ? '#8D7955' : '#A18960', variation);
    surface.quad(section(from, -1, soilHeight), section(to, -1, soilHeight),
      section(to, 1, soilHeight), section(from, 1, soilHeight), soil);

    if (!cartRoad || random() < 0.16) continue;
    const rut = tint(soil, 0.83 + random() * 0.08);
    for (const side of [-1, 1]) {
      const drift = 0.07 * Math.sin(from.travelled * 0.23 + side * phase);
      const inner = side * (0.33 + drift);
      const outer = side * (0.56 + drift);
      surface.quad(section(from, inner, 0.054), section(to, inner, 0.054),
        section(to, outer, 0.054), section(from, outer, 0.054), rut);
    }
    if (random() < 0.35) {
      const side = random() < 0.5 ? -1 : 1;
      surface.triangle(section(from, side, 0.056), section(to, side, 0.056),
        section(from, side * (0.62 + random() * 0.2), 0.056), wooded ? '#64744F' : '#8A8C60');
    }
  }
}
