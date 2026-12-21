import { atlas, crossings, landCost, type Point } from '@crownmere/simulation';
import { distance, isWithin, offset, rng, tint, type BoardBounds, type Surface } from './geometry';

type Vertex = readonly [x: number, y: number, height: number];
type FieldSlice = { along: number; middle: number; halfWidth: number };
type GroundPatch = { center: Point; reach: number };
type Cultivation = GroundPatch & { angle: number; rows: number; slices: FieldSlice[] };

const fieldPalettes = [
  { soil: '#9E8967', furrow: '#807254', crop: '#AAA169', edge: '#8B8D62' },
  { soil: '#9FA16D', furrow: '#818257', crop: '#B1AB70', edge: '#87915F' },
  { soil: '#A4956B', furrow: '#897D5A', crop: '#B8A673', edge: '#909269' },
] as const;

const meadowPalettes = [
  ['#8D965F', '#8A925E', '#818C5B'],
  ['#9DA271', '#969B6E', '#92996E'],
  ['#A2A074', '#9B996F', '#999668'],
] as const;

const groundClearance = 0.095;
const worldWindow = { origin: [0, 0] as const, size: atlas.coordinates.dimensions };

function vertex(point: Point, height: number): Vertex {
  return [point[0], point[1], height];
}

function fieldPoint(field: Cultivation, slice: FieldSlice, across: number): Point {
  return offset(field.center, slice.along, slice.middle + slice.halfWidth * across, field.angle);
}

function middleSlice(a: FieldSlice, b: FieldSlice): FieldSlice {
  return {
    along: (a.along + b.along) / 2,
    middle: (a.middle + b.middle) / 2,
    halfWidth: (a.halfWidth + b.halfWidth) / 2,
  };
}

function cultivatedPlot(center: Point, angle: number, noise: () => number): Cultivation {
  const length = 9 + noise() * 8;
  const width = 4.7 + noise() * 4.8;
  const rows = Math.round(width / 1.08);
  const count = Math.ceil(length / 1.9);
  const slices = Array.from({ length: count + 1 }, (_, step) => {
    const position = step / count;
    const shoulders = 0.62 + 0.37 * Math.sin(position * Math.PI);
    return {
      along: length * (position - 0.5),
      middle: Math.sin(position * 5 + angle) * 0.75 + (noise() - 0.5) * 0.25,
      halfWidth: width * (0.32 + noise() * 0.1) * shoulders,
    };
  });
  return { center, angle, rows, slices, reach: Math.hypot(length, width) * 0.5 };
}

function canCultivate(field: Cultivation, clear: (point: Point) => boolean, elevation?: (point: Point) => number) {
  let low = Infinity;
  let high = -Infinity;
  for (let index = 0; index < field.slices.length; index += 1) {
    const edge = field.slices[index];
    const slices = index ? [middleSlice(field.slices[index - 1], edge), edge] : [edge];
    for (const slice of slices) {
      for (const across of [-1, -0.5, 0, 0.5, 1]) {
        const point = fieldPoint(field, slice, across);
        if (!clear(point)) return false;
        if (elevation) {
          const height = elevation(point);
          low = Math.min(low, height);
          high = Math.max(high, height);
          if (high - low > 1.05) return false;
        }
      }
    }
  }
  return true;
}

function plantedAt(field: Cultivation, point: Point) {
  if (distance(field.center, point) > field.reach + 1.2) return false;
  const [along, across] = offset([0, 0], point[0] - field.center[0], point[1] - field.center[1], -field.angle);
  const index = field.slices.findIndex((slice) => slice.along >= along);
  if (index < 1) return false;
  const a = field.slices[index - 1];
  const b = field.slices[index];
  const blend = (along - a.along) / (b.along - a.along);
  const center = a.middle + (b.middle - a.middle) * blend;
  const width = a.halfWidth + (b.halfWidth - a.halfWidth) * blend;
  return Math.abs(across - center) <= width + 0.2;
}

function drawCultivation(surface: Surface, field: Cultivation, noise: () => number) {
  const palette = fieldPalettes[Math.floor(noise() * fieldPalettes.length)];
  const cropRows = noise() > 0.25;
  for (let index = 1; index < field.slices.length; index += 1) {
    const from = field.slices[index - 1];
    const to = field.slices[index];
    const exposure = 0.96 + noise() * 0.08;
    function band(left: number, right: number, height: number, shade: string, light: number) {
      surface.quad(vertex(fieldPoint(field, from, left), height), vertex(fieldPoint(field, to, left), height),
        vertex(fieldPoint(field, to, right), height), vertex(fieldPoint(field, from, right), height), tint(shade, light));
    }
    band(-1, -0.88, groundClearance, palette.edge, exposure);
    band(0.88, 1, groundClearance, palette.edge, exposure);
    for (let row = 0; row < field.rows; row++) {
      const start = -0.88 + 1.76 * row / field.rows;
      const width = 1.76 / field.rows;
      const furrow = start + width * (0.26 + noise() * 0.11);
      band(start, furrow, groundClearance, palette.furrow, exposure + noise() * 0.03);
      band(furrow, start + width, groundClearance, cropRows ? palette.crop : palette.soil, exposure + noise() * 0.07);
    }
  }
}

function drawMeadow(surface: Surface, center: Point, clear: (point: Point) => boolean, noise: () => number,
  meadows: GroundPatch[]) {
  const size = 1.5 + noise() * 3.8;
  const angle = noise() * Math.PI;
  const ring = Array.from({ length: 7 }, (_, index) => {
    const bearing = 2 * Math.PI * index / 7 + noise() * 0.21;
    const reach = 0.69 + noise() * 0.38;
    return offset(center, size * reach * Math.cos(bearing), size * reach * Math.sin(bearing) * 0.64, angle);
  });
  const reach = Math.max(...ring.map((point) => distance(center, point)));
  if (!ring.every(clear) || meadows.some((patch) => distance(center, patch.center) < reach + patch.reach)) return;
  const tones = meadowPalettes[Math.floor(noise() * meadowPalettes.length)];
  for (let index = 0; index < ring.length; index++) {
    const shade = tint(tones[index % tones.length], 0.97 + noise() * 0.035);
    surface.triangle(vertex(center, groundClearance - 0.007), vertex(ring[index], groundClearance - 0.007),
      vertex(ring[(index + 1) % ring.length], groundClearance - 0.007), shade);
  }
  meadows.push({ center, reach });
}

function crossingsNear(bounds: BoardBounds) {
  return crossings.filter(({ center }) => isWithin(center, bounds, 20)).map(({ center, centerline }) => ({
    center, radius: distance(...centerline) * 0.5 + 2.8,
  }));
}

export function drawTacticalGroundDetails(surface: Surface, bounds: BoardBounds, excluded?: (point: Point) => boolean,
  elevation?: (point: Point) => number) {
  const cities = atlas.provinces.filter(({ gate }) => isWithin(gate, bounds, 34));
  const approaches = crossingsNear(bounds);
  const plots: Cultivation[] = [];
  const clear = (point: Point) => isWithin(point, bounds, 4)
    && landCost(point, { window: worldWindow }) === 1
    && !cities.some(({ gate }) => distance(gate, point) < 9)
    && !approaches.some(({ center, radius }) => distance(center, point) < radius)
    && !excluded?.(point);

  for (const { id, gate } of cities) {
    if (plots.length >= 13) break;
    const noise = rng(Number(id.slice(1)) * 9757 + Math.round(gate[0] * 571 + gate[1] * 497));
    const start = noise() * Math.PI * 2;
    let placed = 0;
    for (let attempt = 0; attempt < 20 && placed < 3 && plots.length < 13; attempt++) {
      const bearing = start + attempt * 2.39996;
      const radius = 13 + noise() * 18;
      const center = offset(gate, radius, 0, bearing);
      if (!clear(center)) continue;
      const field = cultivatedPlot(center, bearing + Math.PI * 0.5 + (noise() - 0.5) * 0.6, noise);
      if (plots.some((other) => distance(other.center, center) < field.reach + other.reach + 1.2)
        || !canCultivate(field, clear, elevation)) continue;
      drawCultivation(surface, field, noise);
      plots.push(field);
      placed++;
    }
  }

  const meadows: GroundPatch[] = [];
  const spacing = 8.5;
  const open = (point: Point) => clear(point) && !plots.some(({ center, reach }) => distance(center, point) < reach + 0.6);
  for (let x = Math.floor(bounds.minX / spacing) * spacing; x < bounds.maxX && meadows.length < 96; x += spacing) {
    for (let y = Math.floor(bounds.minY / spacing) * spacing; y < bounds.maxY && meadows.length < 96; y += spacing) {
      const noise = rng(Math.round(x * 38171 + y * 5381 + 29));
      const center: Point = [x + noise() * spacing, y + noise() * spacing];
      const bands = (Math.sin(x * 0.037 + y * 0.052) + 1) * 0.21;
      if (noise() < 0.14 + bands && open(center)) drawMeadow(surface, center, open, noise, meadows);
    }
  }
  return (point: Point) => plots.some((field) => plantedAt(field, point));
}

export function drawTacticalStreamDetails(surface: Surface, bounds: BoardBounds, line: readonly Point[], width: number, elevation = 0) {
  const approaches = crossingsNear(bounds);
  for (let index = 1; index < line.length; index += 1) {
    const from = line[index - 1];
    const to = line[index];
    const length = distance(from, to);
    if (length < 0.5) continue;
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const noise = rng(Math.round(from[0] * 8791 + from[1] * 4003));
    for (let along = 0.6; along < length - 0.5; along += 1.4 + noise() * 1.95) {
      const center = offset(from, along, 0, angle);
      if (!isWithin(center, bounds, 3) || approaches.some(({ center: approach, radius }) => distance(center, approach) < radius)) continue;
      const side = noise() < 0.5 ? -1 : 1;
      const end = Math.min(1.9 + noise() * 0.8, length - along);
      const inset = width * (0.32 + noise() * 0.11);
      const at = (forward: number, lateral: number, height: number) =>
        vertex(offset(center, forward, lateral * side, angle), height + elevation);
      const silt = noise() < 0.63 ? '#8C9B7A' : '#9FA283';
      surface.triangle(at(0, width * 0.49, 0.099), at(end, width * 0.47, 0.099), at(end * 0.44, inset, 0.099), silt);
      if (noise() < 0.48) {
        const stream = (noise() - 0.37) * width * 0.49;
        surface.triangle(at(-0.49, stream, 0.101), at(end * 0.33, stream + 0.085, 0.101),
          at(end * 0.65, stream - 0.03, 0.101), width >= 3 ? '#83AAA1' : '#8DB0A3');
      }
    }
  }
}
