import type { Point, SettlementPort } from '@crownmere/simulation';
import { Surface, distance, offset, tint } from './geometry';
import { tileRoof } from './settlement-architecture';
import { crate } from './settlement-courtyards';

function cable(surface: Surface, start: Point, from: number, end: Point, to: number, width = 0.033, color = '#694930') {
  const normal = Math.atan2(end[1] - start[1], end[0] - start[0]) + Math.PI / 2;
  surface.quad([...start, from], [...end, to], [...offset(end, width, 0, normal), to],
    [...offset(start, width, 0, normal), from], color);
}

// The strategic fleet occupies the centre of the anchorage. The two sides of
// the landing are for raised warehouses, cargo craft and the shipwrights.
export function drawHarbor(ground: Surface, water: Surface, port: SettlementPort) {
  const { angle, shore, dock, level, condition } = port;
  const length = distance(shore, dock);
  const closed = condition < 45;
  const at = (out: number, along = 0) => offset(shore, out, along, angle);
  const damaged = condition < 80;
  const wood = damaged ? '#806855' : '#B88150';
  const beam = '#75482F';
  const canvas = '#F0D396';
  const accent = closed ? '#8E3B2A' : '#25716B';
  const deck = (x: number, y: number, w: number, d: number, outwards = true) => {
    const span = outwards ? w : d;
    const count = Math.ceil(span / 0.44);
    const loc = (k: number) => outwards ? at(x + k, y) : at(x, y + k);
    // Short supports follow the quay slope without cutting through its boards.
    for (let i = 0; i < count; i++) {
      if (closed && i > 0 && i % 7 === 0) continue;
      const board = span / count - 0.027;
      const point = loc(span * ((i + 0.5) / count - 0.5));
      ground.box(point, outwards ? board : w, outwards ? d : board,
        0.12, 0.42 + (outwards ? 0 : 0.02), tint(wood, 1 + ((i * 3) % 5) * 0.044), angle);
    }
    const posts = Math.ceil(span / 2.45);
    for (let i = 0; i <= posts; i++) for (const sign of [-1, 1]) {
      const pin = offset(loc((span - 0.23) * (i / posts - 0.5)), outwards ? 0 : sign * (w / 2 - 0.06),
        outwards ? sign * (d / 2 - 0.06) : 0, angle);
      ground.tower(pin, -0.5, 0.70, 0.145, 0.12, beam, 5);
      ground.disc(pin, 0.12, 0.71, '#D2A778', 5);
    }
  };
  // Butt the pontoons up to the walkway. Overlapping boards flickered as the
  // camera moved, especially on the steep landings at the mouth of a river.
  const half = 0.82 + level * 0.11;
  const walk = length - 1.7;
  const craneX = Math.min(length * 0.56, walk - 1.4);
  deck((walk - 0.22) / 2, 0, walk + 0.22, half * 2);
  deck(length - 0.5, 0, 2.4, 4.3 + level * 1.1, false);
  if (level > 1) deck(craneX, -(half + 4.75) / 2, 2.8, 4.75 - half, false);
  if (level > 2) {
    const side = Math.min(walk, 3.8);
    const center = Math.min(length * 0.40, walk - side / 2);
    deck(center, (half + 5.4) / 2, side, 5.4 - half, false);
    deck(length * 0.74, 6.35, length * 0.76, 1.9);
    // Canvas shade over the fishmonger's counter on the outer jetty.
    for (const sign of [-1, 1]) for (const y of [2.28, 4.33]) {
      ground.tower(at(center + sign * 0.9, y), 0.43, 2.02 - sign * 0.24, 0.069, 0.065, beam, 4);
    }
    if (!closed) for (let n = 0; n < 7; n++) {
      const end = (x: number, stripe: number) => [...at(center + x, 2.17 + 0.33 * stripe), 2.02 - 0.26 * x] as const;
      ground.quad(end(-1, n), end(1, n), end(1, n + 1), end(-1, n + 1), n % 2 ? canvas : accent);
    }
    ground.box(at(center, 3.33), 0.92, 1.89, 0.44, 1.0, wood, angle);
    for (const y of [2.68, 3.08, 3.48, 3.88]) {
      ground.tower(at(center, y), 1, 1.15, 0.20, 0.18, '#BAC4B8', 6);
      ground.triangle([...at(center + 0.08, y), 1.16], [...at(center + 0.39, y - 0.08), 1.12],
        [...at(center + 0.39, y + 0.08), 1.12], '#799DA0');
    }
  }
  for (const [index, ring] of port.obstacles.entries()) {
    const [a, b, c] = ring;
    const w = distance(a, b), d = distance(b, c);
    const center: Point = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
    const plot = (x: number, y: number) => offset(center, x * w, y * d, angle);
    const vertex = (x: number, y: number, z: number) => [...plot(x, y), z] as const;
    const h = 1.65 + ((index + 1) % 3) * 0.45;
    ground.prism(ring, 0.04, 0.48, '#827364');
    ground.prism(ring, 0.48, h, index % 2 ? '#CBB58F' : '#D4B385');
    tileRoof(ground, { width: d, depth: w, center, angle: angle + Math.PI / 2,
      at: (u, v) => plot(-v, u), vertex: (u, v, h) => vertex(-v, u, h) }, h, h + 0.92, damaged ? '#696962' : '#3D787B');
    for (const sign of [-1, 1]) {
      for (const y of [-0.36, 0.36]) ground.box(plot(sign * 0.49, y), 0.17, 0.15, 0.35, h, beam, angle);
      ground.box(plot(sign * 0.5, 0), 0.09, d * 0.42, 0.45, h - 0.2, '#684332', angle);
      for (const x of [-0.22, 0.22]) {
        ground.box(plot(x, sign * 0.5), w * 0.21, 0.067, h - 0.79, h - 0.34, '#503C32', angle);
        ground.box(plot(x, sign * 0.51), w * 0.26, 0.12, h - 0.86, h - 0.78, '#D89E5F', angle);
      }
      const corner = (v: number, z: number) => vertex(sign * 0.528, v, z);
      ground.quad(corner(-0.2, 0.52), corner(-0.2, 0.66), corner(0.2, h - 0.24), corner(0.2, h - 0.38), wood);
    }
    for (let i = 0; i < 5; i++) {
      const v = (s: number, n: number) => vertex(0.5 + s * 0.16, -0.31 + n * 0.124, h - 0.13 - s * 0.28);
      ground.quad(v(0, i), v(1, i), v(1, i + 1), v(0, i + 1), i % 2 ? canvas : accent);
    }
  }
  const pier = at(length - 0.78, level >= 2 ? -2.55 : -1.84);
  const flagHeight = 2.4 + level * 0.47;
  ground.tower(pier, 0.4, flagHeight + 0.2, 0.10, 0.06, '#583D2B', 5);
  ground.triangle([...pier, flagHeight], [...offset(pier, 1.55, 0.25), flagHeight - 0.39], [...pier, flagHeight - 0.91], accent);
  ground.tower(pier, flagHeight + 0.17, flagHeight + 0.51, 0.15, 0.15, closed ? beam : '#FFCF62', 5);
  ground.tower(pier, flagHeight + 0.5, flagHeight + 0.74, 0.26, 0, beam, 5);
  crate(ground, at(length - 0.19, -1.53), angle + 0.09, 0.44, 0.68);
  crate(ground, at(length - 0.22, -1.53), angle - 0.14, 1.005, 0.55);
  crate(ground, at(length - 1.08, -1.46), angle, 0.44, 0.51);
  // Net rack, with a loose lower edge and cork floats along the top.
  const rack = at(length - 0.54, 2.29);
  const rake = angle + 0.27;
  for (const x of [-0.8, 0.8]) ground.tower(offset(rack, x, 0, rake), 0.44, 1.92, 0.072, 0.062, beam, 5);
  ground.box(rack, 1.84, 0.10, 1.75, 1.85, wood, rake);
  if (!closed) for (let n = 0; n <= 6; n++) {
    const point = (index: number, shift = 0) => offset(rack, -0.69 + index * 0.23, shift, rake);
    const low = 0.89 - 0.23 * Math.sin(n * Math.PI / 6);
    cable(ground, point(n, -0.08), low, point(Math.min(6, n + 1)), 1.77, 0.041, '#A78F61');
    cable(ground, point(n, -0.08), low, point(Math.max(0, n - 1)), 1.77, 0.041, '#A78F61');
    if (n % 2 === 0) ground.tower(point(n), 1.66, 1.88, 0.10, 0.074, '#D79743', 5);
  }
  if (level >= 2) {
    const crane = at(craneX, -3.64);
    ground.tower(crane, 0.40, 3.8, 0.29, 0.20, beam, 6);
    ground.box(at(craneX, -4.46), 0.3, 3.8, 3.19, 3.52, wood, angle);
    cable(ground, crane, 1.85, at(craneX, -5.06), 3.24, 0.19, beam);
    const hook = at(craneX, -6.03);
    ground.tower(hook, 1.16, 3.22, 0.037, 0.039, '#3F3528', 4);
    crate(ground, hook, angle, 0.8, 0.8);
    crate(ground, at(craneX - 0.72, -3.28), angle - 0.07, 0.44, 0.79);
    crate(ground, at(craneX - 0.71, -2.42), angle + 0.20, 0.44, 0.63);
  }
  for (let i = 0; i < level + 1; i++) {
    const base = at(length - 1.15 + (i % 2) * 0.64, 1.25 + 0.62 * Math.floor(i / 2));
    ground.tower(base, 0.42, 1.06, 0.28, 0.29, wood, 7);
    ground.tower(base, 0.85, 0.94, 0.30, 0.30, '#594E42', 7);
  }
  for (const [i, center] of port.boats.entries()) {
    const angleOfBoat = angle + (i % 2 ? 0.12 : -0.06);
    const scale = i === 0 ? 1.13 : 0.87;
    const point = (x: number, y: number) => offset(center, x * scale, y * scale, angleOfBoat);
    const hull = [point(-2, 0), point(-1.3, -0.66), point(1.09, -0.69), point(2.26, 0), point(1.09, 0.69), point(-1.3, 0.66)];
    water.prism(hull, 0, 0.45, '#6F3925');
    water.prism(hull, 0.45, 0.56, accent);
    water.polygon(hull.map(([x, y]) => [center[0] + (x - center[0]) * 0.82, center[1] + (y - center[1]) * 0.82]), 0.58, '#C1905C');
    for (const x of [-1, 0, 0.95]) water.box(point(x, 0), 0.22, 1.32 * scale, 0.57, 0.64, beam, angleOfBoat);
    const height = 4.15 * scale;
    water.tower(center, 0.58, height + 0.28, 0.105, 0.06, beam, 5);
    for (const x of [-1.91, 2.18]) cable(water, point(x, 0), 0.53, center, height - 0.30);
    crate(water, point(-0.52, -0.09), angleOfBoat, 0.58, 0.56 * scale);
    if (!closed && (level === 3 || !i)) {
      // The wind over the bay is shared by the docked boats even where the
      // shore curves. Keep the lower corners fastened and bow the canvas.
      const spar = -0.32 + Math.sin(angleOfBoat) * 0.19;
      water.box(center, 3.03 * scale, 0.086, height - 0.036, height + 0.055, beam, spar);
      const canvasEdge = (k: number, tier: number) => {
        const belly = Math.sin(k / 5 * Math.PI) + (tier === 1 ? 0.35 : 0);
        const position = offset(center, (k / 5 - 0.5) * (2.79 - 0.12 * tier) * scale, -belly * (tier === 1 ? 0.52 : tier ? 0 : 0.18), spar);
        return [...position, 1.39 + (height - 1.39) * tier / 2 - (tier === 0 ? belly * 0.14 : 0)] as const;
      };
      for (let j = 0; j < 5; j++) {
        const cloth = j % 2 ? (i % 2 ? accent : '#B04D32') : canvas;
        water.quad(canvasEdge(j, 0), canvasEdge(j + 1, 0), canvasEdge(j + 1, 1), canvasEdge(j, 1), tint(cloth, 0.88));
        water.quad(canvasEdge(j, 1), canvasEdge(j + 1, 1), canvasEdge(j + 1, 2), canvasEdge(j, 2), cloth);
      }
      for (const side of [-1, 1]) cable(water, point(0, side * 0.62), 0.57, offset(center, side * 1.395 * scale, 0, spar), 1.39);
    }
    water.triangle([...center, height + 0.26], [...offset(center, 1.05, -0.32), height + 0.07], [...center, height - 0.06], '#AD5135');
  }
}
