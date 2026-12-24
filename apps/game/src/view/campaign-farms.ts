import { atlas, landCost, type Point } from '@crownmere/simulation';
import { distance, isWithin, offset, rng, tint, type BoardBounds, type Surface } from './geometry';

type Farm = { center: Point; angle: number; width: number; depth: number; seed: number };
type Random = () => number;
type Parcel = (across: number, along: number) => Point;

// Between the ground facets and the province borders. Adjacent furrows share
// vertices instead of superimposing nearly coplanar ribbons on the field.
const ground = 0.024;
const crops = ['#C8AF66', '#ADAF64', '#93A651', '#AD895C', '#C7A05D', '#B4B76C'];
const interpolate = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function roadside(points: readonly Point[], length: number) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const span = distance(a, b);
    if (span >= length) return interpolate(a, b, length / span);
    length -= span;
  }
}

function openGround(farm: Farm, farms: Farm[]) {
  const { center, angle, width, depth } = farm;
  const radius = Math.hypot(width, depth) / 2;
  if (landCost(center) !== 1 || farms.some(other => distance(other.center, center) < radius + Math.hypot(other.width, other.depth) / 2 + 1)) return false;
  const cities = atlas.provinces.filter(city => distance(city.gate, center) < radius + 40);
  const xSteps = Math.ceil(width / 1.65), ySteps = Math.ceil(depth / 1.65);
  // Sample an apron around the entire lot, including the space between crops.
  // landCost excludes the shore, streams, roads, forests and ridge footprints.
  for (let x = 0; x <= xSteps; x++) {
    for (let y = 0; y <= ySteps; y++) {
      const point = offset(center, (x / xSteps - 0.5) * (width + 2), (y / ySteps - 0.5) * (depth + 2), angle);
      if (landCost(point) !== 1) return false;
      for (const { gate, dock } of cities) {
        if (distance(gate, point) < 17) return false;
        if (dock && distance(gate, point) + distance(dock, point) < distance(gate, dock) + 1.7) return false;
      }
    }
  }
  return true;
}

function survey() {
  const farms: Farm[] = [];
  for (const city of atlas.provinces) {
    const random = rng(Math.round(city.gate[0] * 389 + city.gate[1] * 2687));
    const roads = atlas.roads.flatMap(road => road.from === city.id ? [road.centerline]
      : road.to === city.id ? [[...road.centerline].reverse()] : []);
    let remaining = 1 + Math.floor(random() * 2.45);
    for (let i = 0; i < 32 && remaining > 0; i++) {
      const road = i < 12 && roads.length ? roads[i % roads.length] : undefined;
      const at = 23 + random() * 13;
      const start = road && roadside(road, at - 5);
      const end = road && roadside(road, at + 5);
      const width = i < 12 ? 12 + random() * 9 : 9.5 + random() * 5;
      const depth = i < 12 ? 7 + random() * 6 : 6 + random() * 3;
      const angle = start && end ? Math.atan2(end[1] - start[1], end[0] - start[0]) : random() * Math.PI * 2;
      const origin = start && end ? interpolate(start, end, 0.5) : offset(city.gate, at, 0, angle);
      const center = offset(origin, 0, (random() < 0.5 ? -1 : 1) * (depth / 2 + 3.8 + random() * 2.1), angle);
      const farm = { center, angle: angle + random() * 0.17 - 0.085, width, depth, seed: Math.round(random() * 1e7) };
      if (!openGround(farm, farms)) continue;
      farms.push(farm);
      remaining--;
    }
  }
  return farms;
}

function stack(surface: Surface, at: Point, r: number) {
  surface.disc(offset(at, 0.21, 0.22), r * 1.12, 0.042, '#8B7947', 6, 0.84);
  surface.tower(at, 0.037, 0.90 * r, r * 0.77, r, '#C08838', 6);
  surface.tower(at, 0.90 * r, 2.08 * r, r * 1.05, r * 0.17, '#F5C45A', 6);
  surface.tower(at, 2.08 * r, 2.44 * r, 0.06, 0.04, '#775331', 4);
}

function orchard(surface: Surface, parcel: Parcel, random: Random) {
  const leaf = random() < 0.65 ? '#88A844' : '#669144';
  for (const u of [0.26, 0.74]) {
    for (const v of [0.18, 0.5, 0.82]) {
      const at = parcel(u + random() * 0.08 - 0.04, v + random() * 0.06 - 0.03);
      const r = 0.65 + random() * 0.28;
      surface.disc(offset(at, 0.25, 0.25), r * 1.13, 0.043, '#667B3B', 6, 0.81);
      surface.tower(at, 0.035, 0.76, 0.095, 0.075, '#704631', 3);
      const top = [...offset(at, -0.07, -0.07), 1.54 + r * 0.61] as const;
      const rim = (i: number, inner: boolean) => [...offset(at, 0, r * (inner ? 0.62 : 1), -i * Math.PI / 3), inner ? 1.25 + r * 0.47 : 1.18] as const;
      for (let i = 0; i < 6; i++) {
        const light = 1 - 0.19 * Math.cos(i * 1.04);
        const left = rim(i, false), right = rim(i + 1, false);
        const highLeft = rim(i, true), highRight = rim(i + 1, true);
        surface.triangle(left, right, [...at, 0.58], '#4D733E');
        surface.quad(left, right, highRight, highLeft, tint(leaf, light * 0.85));
        surface.triangle(highLeft, highRight, top, tint(leaf, light * 1.14));
      }
    }
  }
}

function cart(surface: Surface, at: Point, angle: number) {
  surface.disc(offset(at, 0.13, 0.12), 1.03, 0.042, '#91763D', 6, 0.88);
  surface.box(at, 1.28, 1.65, 0.33, 0.64, '#A96932', angle);
  for (const sign of [-1, 1]) {
    const wheel = offset(at, sign * 0.7, 0, angle);
    surface.box(wheel, 0.16, 0.62, 0.03, 0.72, '#553D27', angle);
    surface.box(offset(at, sign * 0.44, 1.24, angle), 0.1, 1.15, 0.39, 0.5, '#855831', angle);
  }
  surface.box(offset(at, 0, 0.26, angle), 1.18, 0.79, 0.64, 1.06, '#E0AF55', angle);
  surface.box(offset(at, 0, -0.46, angle), 1.07, 0.61, 0.64, 1.14, '#F1BF65', angle);
}

function cultivate(surface: Surface, farm: Farm) {
  const { center, angle, width, depth } = farm;
  const random = rng(farm.seed);
  const corner = (x: number, y: number) => offset(center, x * width * (0.36 + random() * 0.14), y * depth * (0.35 + random() * 0.15), angle);
  const a = corner(-1, -1), b = corner(1, -1), c = corner(1, 1), d = corner(-1, 1);
  const lot = (u: number, v: number) => interpolate(interpolate(a, b, u), interpolate(d, c, u), v);
  const count = width > 17 ? 3 : 2;
  const pasture = Math.floor(random() * count);
  const fruit = depth >= 9.4 && random() < 0.34;
  const crop = Math.floor(random() * crops.length);
  let edge = 0;
  let skew = 0;
  for (let i = 0; i < count; i++) {
    const end = i === count - 1 ? 1 : (i + 0.84 + random() * 0.27) / count;
    const lean = end === 1 ? 0 : (random() - 0.5) * 0.12;
    const meadow = i === pasture;
    const inset = meadow ? 0 : random() * 0.26;
    const length = 1 - inset - (meadow ? 0 : random() * 0.14);
    const at: Parcel = (u, v) => {
      const t = inset + length * v;
      return lot(edge + skew * t + 0.013 + u * (end - edge - 0.026 + (lean - skew) * t), t);
    };
    const shade = meadow ? (fruit ? '#8F9D53' : '#B4AD65') : crops[(crop + i * 2) % crops.length];
    const rows = meadow ? 1 : 5 + Math.floor(random() * 4);
    const bend = random() * 0.18 - 0.09;
    const slice = (u: number) => [
      at(u, random() * 0.04), at(u + bend * u * (1 - u), 0.36 + random() * 0.26), at(u, 1 - random() * 0.04),
    ];
    let left = slice(0);
    for (let row = 0; row < rows; row++) {
      const right = slice((row + 1) / rows);
      const tone = 0.96 + (row % 2) * 0.07 + random() * 0.04;
      for (let j = 0; j < 2; j++) {
        surface.triangle([...left[j], ground], [...right[j], ground], [...right[j + 1], ground], tint(shade, tone + 0.05 * j));
        surface.triangle([...right[j + 1], ground], [...left[j + 1], ground], [...left[j], ground], tint(shade, tone + 0.05 * j - 0.037));
      }
      left = right;
    }
    if (meadow && fruit) orchard(surface, at, random);
    else if (meadow) {
      stack(surface, at(0.35, 0.3), 0.78);
      if (random() < 0.42) cart(surface, at(0.63, 0.64), angle + random() * 0.38 - 0.19);
      else stack(surface, at(0.63, 0.59), 0.58);
    }
    edge = end;
    skew = lean;
  }
  const verge = random() < 0.5 ? 0 : 1;
  const start = 0.04 + random() * 0.39;
  for (let i = 0; i < 7; i++) {
    if (random() < 0.17) continue;
    const at = lot(start + i * 0.084, verge + random() * 0.08 - 0.04);
    const r = 0.39 + random() * 0.59;
    surface.tower(at, 0.02, r * 1.16, r, 0.17, random() < 0.5 ? '#668849' : '#7B9443', 4);
  }
}

// The atlas is static. A partial redraw must still produce exactly the same lots.
let surveyCache: Farm[] | undefined;
export function drawCampaignFarms(surface: Surface, bounds: BoardBounds): (point: Point) => boolean {
  const cells = new Map<number, Farm[]>();
  const key = (x: number, y: number) => Math.floor(x / 32) * 1000 + Math.floor(y / 32);
  for (const farm of surveyCache ??= survey()) {
    if (!isWithin(farm.center, bounds, 16)) continue;
    cultivate(surface, farm);
    const [x, y] = farm.center;
    for (const id of new Set([key(x - 16, y - 16), key(x - 16, y + 16), key(x + 16, y - 16), key(x + 16, y + 16)])) {
      const list = cells.get(id);
      if (list) list.push(farm);
      else cells.set(id, [farm]);
    }
  }
  return ([x, y]) => cells.get(key(x, y))?.some(({ center, width, depth, angle }) => {
    const dx = x - center[0], dy = y - center[1];
    const cos = Math.cos(angle), sin = Math.sin(angle);
    return Math.abs(dx * cos + dy * sin) < width / 2 + 1.1 && Math.abs(dy * cos - dx * sin) < depth / 2 + 1.1;
  }) ?? false;
}
