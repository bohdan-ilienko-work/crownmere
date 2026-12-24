import { atlas, type Point } from '@crownmere/simulation';
import { distance, isWithin, offset, rng, tint, type BoardBounds, type Surface } from './geometry';
import { settlementRoadHeight, type PavementCut } from './settlement-paving';

type Road = (typeof atlas.roads)[number];
type Station = { point: Point; travelled: number; angle: number; left: number; right: number };
const soilHeight = 0.074;
const bridges = new Map(atlas.water.tributaries.map(({ bridge }) => [bridge.onRoad, bridge]));
const junctionDistance = 3.6;
const junctionCell = 20;
type RoadEdge = { roadId: string; from: Point; to: Point };
let junctionIndex: Map<string, RoadEdge[]> | undefined;

function roadBorder(point: Point, from: Point, to: Point) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const [x, y] = [point[0] - from[0], point[1] - from[1]];
  const length = dx * dx + dy * dy;
  const along = length ? Math.max(0, Math.min(1, (x * dx + y * dy) / length)) : 0;
  return (x - dx * along) ** 2 + (y - dy * along) ** 2;
}

export function nearCampaignRoad(at: Point, radius: number, roadId?: string) {
  if (!junctionIndex) {
    junctionIndex = new Map();
    const portPaths = atlas.provinces.flatMap(({ id, gate, dock }) =>
      dock ? [{ id: `dock-${id}`, centerline: [gate, dock] }] : []);
    for (const { id, centerline } of [...atlas.roads, ...portPaths]) {
      for (let index = 1; index < centerline.length; index++) {
        const from = centerline[index - 1], to = centerline[index];
        const edge = { roadId: id, from, to };
        for (let x = Math.floor((Math.min(from[0], to[0]) - junctionDistance) / junctionCell);
          x <= Math.floor((Math.max(from[0], to[0]) + junctionDistance) / junctionCell); x++) {
          for (let y = Math.floor((Math.min(from[1], to[1]) - junctionDistance) / junctionCell);
            y <= Math.floor((Math.max(from[1], to[1]) + junctionDistance) / junctionCell); y++) {
            const key = `${x}:${y}`;
            const cell = junctionIndex.get(key);
            if (cell) cell.push(edge);
            else junctionIndex.set(key, [edge]);
          }
        }
      }
    }
  }
  return junctionIndex.get(`${Math.floor(at[0] / junctionCell)}:${Math.floor(at[1] / junctionCell)}`)
    ?.some(({ roadId: id, from, to }) => id !== roadId && roadBorder(at, from, to) <= radius ** 2) ?? false;
}

function roadStations(road: Road, phase: number, tactical: boolean): Station[] {
  const [origin, ...waypoints] = road.centerline;
  const samples = [{ point: origin, travelled: 0 }];
  for (const to of waypoints) {
    const { point: from, travelled } = samples.at(-1)!;
    const length = distance(from, to);
    if (!length) continue;
    const intervals = Math.ceil(length / (tactical ? 0.92 : 3.2));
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
    const halfWidth = (tactical ? (cartRoad ? 1.12 : 0.64) : (cartRoad ? 0.82 : 0.45)) + approach * 0.55;
    return {
      point, travelled, angle,
      left: halfWidth * (1 + 0.18 * Math.sin(travelled * 0.31 + phase) + 0.10 * Math.cos(travelled * 0.74)),
      right: halfWidth * (1 + 0.17 * Math.cos(travelled * 0.25 + phase) + 0.11 * Math.sin(travelled * 0.59)),
    };
  });
}

function roadPin(station: Station, position: number) {
  const width = position < 0 ? station.left : station.right;
  return offset(station.point, 0, width * position, station.angle);
}

function section(station: Station, position: number, height: number) {
  return [...roadPin(station, position), height] as const;
}

function roadBands(station: Station, phase: number, cartRoad: boolean) {
  const leftEdge = -1.12 + Math.sin(station.travelled * 0.427 + phase) * 0.12;
  const rightEdge = 1.12 + Math.cos(station.travelled * 0.382 - phase) * 0.12;
  if (!cartRoad) return [leftEdge, -0.88, -0.32, 0.23, 0.88, rightEdge];
  const leftRut = -(0.50 + Math.sin(station.travelled * 0.23 - phase) * 0.06);
  const rightRut = 0.50 + Math.sin(station.travelled * 0.23 + phase) * 0.06;
  return [leftEdge, -0.88, leftRut - 0.15, leftRut + 0.09, leftRut + 0.17, -0.13,
    0.16, rightRut - 0.15, rightRut + 0.09, rightRut + 0.17, 0.88, rightEdge];
}

function drawTacticalTrack(surface: Surface, from: Station, to: Station, forest: boolean, cartRoad: boolean, phase: number,
  cut?: PavementCut) {
  const noise = rng(Math.round(from.point[0] * 4129 + from.point[1] * 7919));
  const light = 1 + Math.sin(from.travelled * 0.19 + phase) * 0.075 + (noise() - 0.5) * 0.11;
  const soil = forest ? '#8E7657' : '#A1885D';
  const shoulder = forest ? '#73805B' : '#989468';
  const center = noise() < 0.58 ? tint(shoulder, light * 1.02) : tint(soil, light);
  const bed = tint(soil, light);
  const edge = tint(shoulder, light);
  const rut = tint(soil, light * 0.84);
  const lip = tint(soil, light * 1.08);
  const shades = cartRoad ? [edge, bed, rut, lip, bed, center, bed, rut, lip, bed, edge]
    : [edge, bed, tint(soil, light * 0.89), bed, edge];
  const start = roadBands(from, phase, cartRoad);
  const end = roadBands(to, phase, cartRoad);
  const height = cut ? settlementRoadHeight : 0.225;
  const drawBand = (vertices: readonly Point[], offsetHeight: number, shade: Parameters<Surface['polygon']>[2]) => {
    for (const piece of cut?.(vertices) ?? [vertices]) surface.polygon(piece, height + offsetHeight, shade);
  };
  // Adjacent bands share vertices so an uphill road bed cannot hide the wheel tracks.
  for (let index = 0; index < shades.length; index += 1) {
    drawBand([roadPin(from, start[index]), roadPin(to, end[index]),
      roadPin(to, end[index + 1]), roadPin(from, start[index + 1])], 0, shades[index]);
  }

  if (noise() < 0.43) {
    const side = noise() < 0.5 ? -1 : 1;
    const outside = side < 0 ? 0 : start.length - 1;
    drawBand([roadPin(from, start[outside]), roadPin(to, end[outside]), roadPin(from, side * (0.81 + noise() * 0.13))],
      0.007, tint(shoulder, light * 0.90));
  }
}

export function drawDirtRoad(surface: Surface, road: Road, forestAt: (point: Point) => boolean,
  tacticalBounds?: BoardBounds, exclude?: (point: Point) => boolean, cut?: PavementCut) {
  const origin = road.centerline[0];
  if (!origin || road.centerline.length < 2) return;
  const random = rng(Math.round(origin[0] * 2609 + origin[1] * 1789) + Number(road.id.slice(1)) * 769);
  const phase = random() * Math.PI * 2;
  const stations = roadStations(road, phase, Boolean(tacticalBounds));
  const cartRoad = road.width >= 4;
  for (let index = 1; index < stations.length; index++) {
    const from = stations[index - 1];
    const to = stations[index];
    const midpoint: Point = [(from.point[0] + to.point[0]) / 2, (from.point[1] + to.point[1]) / 2];
    if (tacticalBounds && (!isWithin(midpoint, tacticalBounds, 5) || exclude?.(midpoint))) continue;
    const wooded = forestAt(midpoint);
    if (tacticalBounds) {
      drawTacticalTrack(surface, from, to, wooded, cartRoad, phase, cut);
      continue;
    }
    const junction = nearCampaignRoad(from.point, junctionDistance, road.id) || nearCampaignRoad(to.point, junctionDistance, road.id);
    const variation = 1 + 0.07 * Math.sin(from.travelled * 0.15 + phase) + 0.035 * Math.cos(from.travelled * 0.54);
    const soil = tint(junction ? '#AA8760' : wooded ? '#A7875F' : '#B69669', junction ? 1 : variation);
    const rutBands = (station: Station) => {
      const left = 0.07 * Math.sin(station.travelled * 0.23 - phase);
      const right = 0.07 * Math.sin(station.travelled * 0.23 + phase);
      return [-1, -0.56 - left, -0.33 - left, 0.33 + right, 0.56 + right, 1];
    };
    const tracks = cartRoad && !junction && random() > 0.16;
    const start = tracks ? rutBands(from) : [-1, 1];
    const end = tracks ? rutBands(to) : [-1, 1];
    const rut = tint(soil, 0.87);
    const shades = tracks ? [soil, rut, tint(soil, 1.04), rut, soil] : [soil];
    if (!junction) {
      // Ragged, darker shoulders sit edge to edge with the wheel tracks.
      const shoulder = tint(soil, 0.84);
      for (const side of [-1, 1]) {
        const edge = (station: Station) => side * (1.16 + 0.1 * Math.sin(station.travelled * 0.72 + side * phase));
        surface.quad(section(from, side, soilHeight), section(to, side, soilHeight),
          section(to, edge(to), soilHeight), section(from, edge(from), soilHeight), shoulder);
      }
    }
    for (let band = 0; band < shades.length; band++) {
      surface.quad(section(from, start[band], soilHeight), section(to, end[band], soilHeight),
        section(to, end[band + 1], soilHeight), section(from, start[band + 1], soilHeight), shades[band]);
    }
  }
}
