import type { Point, SettlementPort } from '@crownmere/simulation';
import { Surface, distance, offset, tint } from './geometry';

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
  deck(length / 2, 0, length + 0.45, 1.64 + level * 0.22);
  deck(length - 0.5, 0, 2.4, 4.3 + level * 1.1, false);
  if (level > 1) deck(length * 0.56, -2.35, 2.8, 4.8, false);
  if (level > 2) {
    deck(length * 0.40, 2.55, 3.8, 5.3, false);
    deck(length * 0.74, 6.35, length * 0.76, 1.9);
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
    for (const sign of [-1, 1]) {
      ground.quad(vertex(sign * 0.55, -0.55, h), vertex(sign * 0.55, 0.55, h),
        vertex(0, 0.55, h + 0.92), vertex(0, -0.55, h + 0.92), sign > 0 ? '#3A6466' : '#577E7A');
      ground.triangle(vertex(-0.5, sign * 0.5, h), vertex(0.5, sign * 0.5, h),
        vertex(0, sign * 0.5, h + 0.91), '#AE8E63');
      for (const y of [-0.36, 0.36]) ground.box(plot(sign * 0.49, y), 0.17, 0.15, 0.35, h, beam, angle);
      ground.box(plot(sign * 0.5, 0), 0.09, d * 0.42, 0.45, h - 0.2, '#684332', angle);
    }
  }
  const pier = at(length - 0.78, level >= 2 ? -2.55 : -1.84);
  const flagHeight = 2.4 + level * 0.47;
  ground.tower(pier, 0.4, flagHeight + 0.2, 0.10, 0.06, '#583D2B', 5);
  ground.triangle([...pier, flagHeight], [...offset(pier, 1.55, 0.25), flagHeight - 0.39], [...pier, flagHeight - 0.91], accent);
  if (level >= 2) {
    const crane = at(length * 0.56, -3.64);
    ground.tower(crane, 0.40, 3.8, 0.29, 0.20, beam, 6);
    ground.box(at(length * 0.56, -4.46), 0.3, 3.8, 3.19, 3.52, wood, angle);
    const hook = at(length * 0.56, -6.03);
    ground.tower(hook, 1.16, 3.22, 0.037, 0.039, '#3F3528', 4);
    ground.box(hook, 0.8, 0.68, 0.8, 1.4, '#AE8351', angle);
    for (const k of [-0.21, 0.21]) ground.box(offset(hook, k, 0, angle), 0.07, 0.72, 0.81, 1.42, '#5F4631', angle);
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
    water.prism(hull, 0, 0.56, '#6F3925');
    water.polygon(hull.map(([x, y]) => [center[0] + (x - center[0]) * 0.82, center[1] + (y - center[1]) * 0.82]), 0.58, '#C1905C');
    for (const x of [-1, 0, 0.95]) water.box(point(x, 0), 0.22, 1.32 * scale, 0.57, 0.64, beam, angleOfBoat);
    const height = 4.15 * scale;
    water.tower(center, 0.58, height + 0.28, 0.105, 0.06, beam, 5);
    if (!closed && (level === 3 || !i)) {
      for (let j = 0; j < 5; j++) {
        const canvasEdge = (k: number, z: number) => [...point((k / 5 - 0.5) * 2.55, Math.sin(k / 5 * Math.PI) * 0.56), z] as const;
        water.quad(canvasEdge(j, 1.39), canvasEdge(j + 1, 1.39), canvasEdge(j + 1, height), canvasEdge(j, height), j % 2 ? accent : canvas);
      }
    }
    water.triangle([...center, height + 0.26], [...point(1.05, 0), height + 0.04], [...center, height - 0.19], '#AD5135');
  }
}
