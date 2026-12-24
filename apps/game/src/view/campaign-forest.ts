import type { Point } from '@crownmere/simulation';
import { offset, tint, type Surface } from './geometry';

type Biome = 'pine' | 'mixed' | 'wetland';
type Vertex = readonly [number, number, number];
type Random = () => number;
const tau = Math.PI * 2;
const leaves = ['#518453', '#699949', '#82A751', '#A2B953'];
const needles = ['#306857', '#387760', '#47865E', '#618E53'];
const willow = ['#588A5F', '#6EA558', '#8DAF5A', '#ACBD61'];

// Warm light on the upper facets, blue-green reflected light in the understory.
function facet(base: string, light: number) {
  return light > 0
    ? tint(base, 1 + light * 0.15).add(tint('#FFE992', light * 0.13))
    : tint(base, 1 + light * 0.55).add(tint('#144B52', -light * 0.24));
}

function crown(surface: Surface, at: Point, r: number, bottom: number, top: number, base: string,
  random: Random, lobes: number, droop = false) {
  const phase = random() * tau;
  const span = top - bottom;
  const apex: Vertex = [at[0] - 0.17 * r, at[1] - 0.13 * r, top];
  const low: Vertex = [at[0], at[1], bottom];
  const ring: Vertex[] = [];
  const cap: Vertex[] = [];
  for (let i = 0; i < lobes; i++) {
    const angle = phase + i * tau / lobes;
    const rim = offset(at, r * (0.87 + random() * 0.24), 0, angle);
    ring.push([...rim, bottom + span * ((droop ? 0.06 : 0.25) + random() * 0.28)]);
    cap.push([...offset(at, r * (0.41 + random() * 0.27), 0, angle + 0.36), top - span * (0.09 + random() * 0.21)]);
  }
  for (let i = 0; i < lobes; i++) {
    const j = (i + 1) % lobes;
    const sun = Math.cos(phase + (i + 0.55) * tau / lobes + 2.45);
    surface.triangle(low, ring[i], ring[j], facet(base, -0.94 + sun * 0.15));
    surface.triangle(ring[i], cap[i], ring[j], facet(base, -0.42 + sun * 0.52));
    surface.triangle(ring[j], cap[i], cap[j], facet(base, -0.13 + sun * 0.59));
    surface.triangle(apex, cap[i], cap[j], facet(base, 0.54 + sun * 0.43));
  }
}

function fir(surface: Surface, at: Point, r: number, h: number, base: string, random: Random) {
  const phase = random() * tau;
  for (let tier = 0; tier < 3; tier++) {
    const top: Vertex = [at[0] - tier * 0.05 * r, at[1], h * (0.56 + 0.22 * tier)];
    const rim: Vertex[] = [];
    for (let i = 0; i < 7; i++) {
      const angle = phase + tier * 0.5 + i * tau / 7;
      rim.push([...offset(at, r * (1 - 0.185 * tier) * (0.85 + random() * 0.26), 0, angle),
        h * (0.17 + tier * 0.213 + random() * 0.09)]);
    }
    for (let i = 0; i < 7; i++) {
      const sun = Math.cos(phase + tier * 0.5 + (i + 0.5) * tau / 7 + 2.45);
      surface.triangle(top, rim[i], rim[(i + 1) % 7], facet(base, -0.53 + tier * 0.36 + sun * 0.55));
    }
  }
}

function undergrowth(surface: Surface, point: Point, radius: number, random: Random) {
  const angle = random() * tau;
  const center = offset(point, 0.76 * radius, 0, angle);
  const blade = 0.28 + random() * 0.31;
  for (let i = 0; i < 5; i++) {
    const root = offset(center, (random() - 0.5) * 0.8, (random() - 0.5) * 0.75);
    surface.triangle([root[0] - 0.12, root[1], 0.05], [root[0] + 0.13, root[1], 0.05],
      [...offset(root, 0.21 + random() * 0.22, 0, i * 2.4), blade * (0.7 + random())],
      i % 2 ? '#749742' : '#BCC96A');
  }
  if (random() < 0.19) {
    const shade = random() < 0.5 ? '#FFE18B' : '#FFEAC3';
    for (let i = 0; i < 3; i++) surface.disc(offset(center, 0.29, 0, angle + i * 2.1), 0.125, blade, shade, 4);
  }
}

export function drawCampaignShrub(surface: Surface, at: Point, random: Random) {
  const size = 0.39 + 0.57 * random();
  const base = random() < 0.52 ? '#809F45' : '#4C7841';
  const phase = random() * tau;
  for (let i = 0; i < 3; i++) {
    const center = offset(at, size * 0.67, 0, phase + i * tau / 3);
    const radius = size * (0.95 - i * 0.19);
    const apex: Vertex = [...center, radius * (0.75 + random() * 0.67)];
    for (let j = 0; j < 5; j++) surface.triangle(apex,
      [...offset(center, radius, 0, j * tau / 5), 0.05],
      [...offset(center, radius, 0, (j + 1) * tau / 5), 0.05],
      facet(base, 0.55 * Math.cos(j * tau / 5 + 2.9)));
  }
  if (random() < 0.65) undergrowth(surface, at, size * 1.77, random);
}

export function drawCampaignTree(surface: Surface, shade: Surface, point: Point, biome: Biome, radius: number,
  grove: number, random: Random) {
  const [x, y] = point;
  const patch = Math.sin(0.16 * x + 0.07 * y) * Math.cos(0.14 * y - 0.04 * x);
  const conifer = random() < (biome === 'pine' ? 0.8 : biome === 'wetland' ? 0.025 : 0.19) + patch * 0.18;
  const slender = !conifer && biome !== 'wetland' && random() < 0.15;
  const droop = !conifer && biome === 'wetland';
  const palette = conifer ? needles : droop ? willow : leaves;
  const tone = 1.36 + patch * 1.17 + (random() - 0.5) * 2.35 + (0.6 - grove) * 0.86;
  const base = !conifer && random() < 0.024 ? '#C7A247' : palette[Math.max(0, Math.min(3, Math.round(tone)))];
  const r = radius * (slender ? 0.68 : 1);
  const h = radius * (conifer ? 3.2 + random() : slender ? 3.45 : 1.75 + random() * 0.76);
  shade.softSpot(offset(point, 0.23 * r, 0.21 * r), r * 1.65, 0.047, '#173729', 0.58);
  surface.tower(point, 0.025, h * 0.51, 0.112 * r, 0.073 * r, slender ? '#D8CDA1' : '#835C3B', 4);
  if (conifer) fir(surface, point, r, h, base, random);
  else {
    crown(surface, point, r, h * (droop ? 0.14 : 0.28), h, base, random, 7, droop);
    if (!slender && radius > 1.55 && random() < 0.78) {
      const branch = offset(point, r * 0.63, 0, random() * tau);
      crown(surface, branch, r * 0.58, h * (droop ? 0.12 : 0.29), h * 0.8, base, random, 5, droop);
    }
  }
  if (random() < 0.45) undergrowth(surface, point, r, random);
}
