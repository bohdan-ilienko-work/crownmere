import type { Point } from "./atlas";

export interface Forest {
  ring: Point[];
  density: number;
  palette: "pine" | "mixed" | "wetland";
}

export interface Crag {
  ring: Point[];
  center: Point;
  height: number;
  ridgeline: { point: Point; height: number }[];
}

export interface Stream {
  centerline: Point[];
  width: number;
  drainsInto: string;
}

export interface Landscape {
  forests: Forest[];
  crags: Crag[];
  streams: Stream[];
}

interface TerrainBelt {
  spine: readonly Point[];
  halfWidth: number;
}

export interface LandscapeGuide {
  ranges: readonly (TerrainBelt & { height: number })[];
  woodlands: readonly (TerrainBelt & { palette: Forest['palette'] })[];
}

interface LandscapeInput {
  width: number;
  height: number;
  lake: readonly Point[];
  roads: readonly (readonly Point[])[];
  waterways: readonly { id: string; centerline: readonly Point[] }[];
  settlements: readonly Point[];
  shores: readonly Point[];
  land: (point: Point) => boolean;
  preserve?: readonly Point[];
  ridgeSeeds?: readonly Point[];
  guide?: LandscapeGuide;
}

export const TERRAIN_SEED = 0x7d4b52a7;

function makeRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function pointAlong(a: Point, b: Point, fraction: number): Point {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

function distance(a: Point, b: Point) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function edgeDistance(point: Point, a: Point, b: Point) {
  const x = b[0] - a[0];
  const z = b[1] - a[1];
  const length = x * x + z * z;
  return distance(point, pointAlong(a, b, length
    ? Math.max(0, Math.min(1, ((point[0] - a[0]) * x + (point[1] - a[1]) * z) / length)) : 0));
}

function nearLine(point: Point, lines: readonly (readonly Point[])[], margin: number) {
  for (const line of lines) {
    for (let index = 1; index < line.length; index += 1) {
      if (edgeDistance(point, line[index - 1], line[index]) < margin) return true;
    }
  }
  return false;
}

function rotate(center: Point, x: number, z: number, angle: number): Point {
  return [center[0] + x * Math.cos(angle) - z * Math.sin(angle), center[1] + x * Math.sin(angle) + z * Math.cos(angle)];
}

function outline(center: Point, radiusX: number, radiusZ: number, rotation: number, random: () => number) {
  return Array.from({ length: 10 }, (_, index) => {
    const angle = index * Math.PI / 5;
    const roughness = 0.81 + random() * 0.34;
    return rotate(center, radiusX * Math.cos(angle) * roughness, radiusZ * Math.sin(angle) * roughness, rotation);
  });
}

function everySegment(points: readonly Point[], test: (point: Point) => boolean, interval = 3) {
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const steps = Math.max(1, Math.ceil(distance(a, b) / interval));
    for (let step = 0; step <= steps; step += 1) {
      if (!test(pointAlong(a, b, step / steps))) return false;
    }
  }
  return true;
}

interface SwathSlice {
  center: Point;
  left: Point;
  right: Point;
}

function continuousSwath(belt: TerrainBelt, supported: (point: Point) => boolean, random: () => number) {
  const spine = belt.spine.slice(1).flatMap((point, index) => {
    const before = belt.spine[index];
    const steps = Math.max(1, Math.ceil(distance(before, point) / 5));
    return Array.from({ length: steps }, (_, step) => pointAlong(before, point, step / steps));
  });
  spine.push(belt.spine.at(-1)!);
  const sections: SwathSlice[][] = [];
  let section: SwathSlice[] = [];
  for (let index = 0; index < spine.length; index += 1) {
    const center = spine[index];
    const before = spine[Math.max(0, index - 1)];
    const after = spine[Math.min(spine.length - 1, index + 1)];
    const heading = Math.atan2(after[1] - before[1], after[0] - before[0]);
    const taper = Math.min(1, 0.30 + Math.min(index, spine.length - index - 1) * 0.18);
    const reach = (side: number) => {
      const max = belt.halfWidth * taper * (0.85 + random() * 0.26);
      let width = 0;
      for (let span = 1.5; span <= max; span += 1.5) {
        if (!supported(rotate(center, 0, span * side, heading))) break;
        width = span;
      }
      return rotate(center, 0, width * side, heading);
    };
    if (supported(center)) {
      const left = reach(1);
      const right = reach(-1);
      const last = section.at(-1);
      if (distance(left, right) >= 3 && (!last || everySegment([last.center, center], supported, 1.5))) {
        section.push({ center, left, right });
        continue;
      }
    }
    if (section.length >= 3) sections.push(section);
    section = [];
  }
  if (section.length >= 3) sections.push(section);
  return sections;
}

function swathRing(slices: SwathSlice[]) {
  return [...slices.map(({ left }) => left), ...slices.map(({ right }) => right).reverse()];
}

function guidedLandscape(world: Landscape, input: LandscapeInput, random: () => number) {
  const { guide } = input;
  if (!guide) return;
  const channels = [...input.waterways.map(({ centerline }) => centerline), ...world.streams.map(({ centerline }) => centerline)];
  const clearSummit = (point: Point) => input.land(point)
    && !input.settlements.some((gate) => distance(point, gate) < 14)
    && !input.shores.some((dock) => distance(point, dock) < 13)
    && !nearLine(point, input.roads, 5) && !nearLine(point, channels, 3.8);
  for (const range of guide.ranges) {
    for (const section of continuousSwath(range, clearSummit, random)) {
      const phase = random() * Math.PI;
      const ridgeline = section.map(({ center, left, right }, index) => ({
        point: center,
        height: range.height * (0.32 + 0.68 * Math.min(1, distance(left, right) / (range.halfWidth * 1.8)))
          * (0.80 + Math.sin(index * 0.48 + phase) * 0.17 + random() * 0.07),
      }));
      const center = section[Math.floor(section.length / 2)].center;
      world.crags.push({ ring: swathRing(section), center, height: Math.max(...ridgeline.map(({ height }) => height)), ridgeline });
    }
  }
  const forestFloor = (point: Point) => input.land(point) && !input.shores.some((dock) => distance(point, dock) < 9);
  for (const woodland of guide.woodlands) {
    for (const section of continuousSwath(woodland, forestFloor, random)) {
      world.forests.push({ ring: swathRing(section), palette: woodland.palette, density: 0.73 + random() * 0.18 });
    }
  }
}

export function generateLandscape(input: LandscapeInput, seed = TERRAIN_SEED): Landscape {
  const random = makeRandom(seed || TERRAIN_SEED);
  const world: Landscape = { forests: [], crags: [], streams: [] };
  const features = [...input.settlements, ...input.shores, ...(input.preserve ?? [])];
  const coast = [...input.lake, input.lake[0]];
  const inBounds = ([x, z]: Point) => x > 3 && z > 3 && x < input.width - 3 && z < input.height - 3;
  const clearLand = (point: Point, margin: number) => inBounds(point) && input.land(point)
    && !features.some((place) => distance(place, point) < margin + 6)
    && !nearLine(point, input.roads, margin + 2);

  const tributaries = input.waterways.map(({ centerline }) => centerline);
  for (const { id, centerline: river } of input.waterways) {
    const bases = [1, Math.max(2, river.length - 4), river.length - 2];
    let last: Point | undefined;
    for (const index of bases) {
      const joining = river[index];
      const tangent = river[index + 1] ?? river[index - 1];
      if (!joining || !tangent) continue;
      const riverAngle = Math.atan2(tangent[1] - joining[1], tangent[0] - joining[0]);
      const firstSide = random() < 0.5 ? -1 : 1;
      for (const side of [firstSide, -firstSide]) {
        const heading = riverAngle + side * (0.73 + random() * 0.55) - Math.PI;
        const length = 17 + random() * 24;
        const bend = (5 + random() * 6) * (random() < 0.5 ? -1 : 1);
        const centerline = [joining, ...Array.from({ length: 8 }, (_, step) => {
          const time = (step + 1) / 8;
          return rotate(joining, time * length, Math.sin(Math.PI * time) * bend + Math.sin(2 * Math.PI * time) * bend / 4, heading);
        })];
        if (last && distance(last, centerline[8]) < 22) continue;
        if (!everySegment(centerline, input.land, 1.8)) continue;
        if (!everySegment(centerline.slice(2), (point) => clearLand(point, 5)
          && !nearLine(point, world.streams.map(({ centerline: line }) => line), 6), 1.8)) continue;
        if (nearLine(centerline[1], input.roads, 5) || nearLine(joining, input.roads, 5)) continue;
        last = centerline[8];
        world.streams.push({ centerline: centerline.reverse(), width: 1.65 + random() * 1.15, drainsInto: id });
        break;
      }
    }
  }

  if (input.guide) {
    guidedLandscape(world, input, random);
    return world;
  }

  const ranges = new Array<number>(6).fill(0);
  const woods = new Array<number>(6).fill(0);
  for (let attempt = 0; attempt < 1100 && world.crags.length < 17; attempt += 1) {
    const central: Point = [input.width / 2, input.height / 2];
    const seedPoint = input.ridgeSeeds?.[attempt];
    const center: Point = seedPoint
      ? [seedPoint[0] + (random() - 0.5) * 4, seedPoint[1] + (random() - 0.5) * 4]
      : [15 + random() * (input.width - 30), 15 + random() * (input.height - 30)];
    const angle = Math.atan2(center[1] - central[1], center[0] - central[0]);
    const sector = Math.min(5, Math.floor((angle + Math.PI) / (Math.PI / 3)));
    if (ranges[sector] >= 3 || !clearLand(center, 20) || nearLine(center, [coast], 19)) continue;
    if (world.crags.some((other) => distance(center, other.center) < 52)) continue;
    const orientation = angle + Math.PI / 2 + (random() - 0.5) * 0.88;
    const radius = seedPoint ? 18 + random() * 7 : 15 + random() * 15;
    const breadth = 9 + random() * 8;
    const ring = outline(center, radius, breadth, orientation, random);
    if (!everySegment([...ring, ring[0]], (point) => clearLand(point, 8)
      && !nearLine(point, [...tributaries, ...world.streams.map(({ centerline }) => centerline)], 6))) continue;
    if (!ring.every((point) => everySegment([center, point], (sample) => clearLand(sample, 8)))) continue;
    const height = 13 + random() * 20;
    const ridgeline = [-0.48, -0.07, 0.37].map((fraction, index) => ({
      point: rotate(center, fraction * radius, (random() - 0.5) * breadth * 0.34, orientation),
      height: height * (index === 1 ? 1 : 0.55 + random() * 0.27),
    }));
    world.crags.push({ ring, center, height, ridgeline });
    ranges[sector] += 1;
  }

  for (let attempt = 0; attempt < 1700 && world.forests.length < 39; attempt += 1) {
    const center: Point = [10 + random() * (input.width - 20), 10 + random() * (input.height - 20)];
    const angle = Math.atan2(center[1] - input.height / 2, center[0] - input.width / 2);
    const sector = Math.min(5, Math.floor((angle + Math.PI) / (Math.PI / 3)));
    if (woods[sector] >= 7 || !clearLand(center, 7) || world.crags.some((other) => distance(center, other.center) < 15)) continue;
    const moist = nearLine(center, [coast, ...tributaries], 22);
    const ring = outline(center, 6 + random() * 13, 5 + random() * 10, angle + random(), random);
    if (!everySegment([...ring, ring[0]], (point) => clearLand(point, 3))) continue;
    const palette = moist ? "wetland" : sector === 0 || sector === 4 ? "pine" : "mixed";
    world.forests.push({ ring, density: 0.6 + random() * 0.39, palette });
    woods[sector] += 1;
  }

  return world;
}
