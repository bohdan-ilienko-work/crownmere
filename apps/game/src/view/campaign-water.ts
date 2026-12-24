import { atlas, crossings, lakeShoalWidth, landCost, landscape, riverMouths, tributaryWidth, waterCost, worldLandmasses, type Point } from '@crownmere/simulation';
import { distance, isWithin, offset, rng, tint, type BoardBounds, type Surface } from './geometry';

type Vertex = readonly [number, number, number];

const blend = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const vertex = (p: Point, h: number): Vertex => [p[0], p[1], h];
const blueWater = '#427D8B';
const wetSand = '#CAAF81';
const foam = '#C6E3CD';

// All details are opaque. Keep the surf above the original 0.009 shoreline
// and 0.015 ripples, and below the 0.113 river mouths and 0.21 piers.
const shelf = 0.034;
const wash = 0.054;

function crest(surface: Surface, start: Point, end: Point, width: number, height: number, shade: string) {
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const middle = blend(start, end, 0.42);
  const a = vertex(middle, height);
  const b = vertex(offset(middle, 0, width, angle), height);
  surface.triangle(vertex(start, height), a, b, shade);
  surface.triangle(b, a, vertex(end, height), shade);
}

export function drawCampaignWater(surface: Surface, bounds: BoardBounds) {
  for (const land of worldLandmasses) coast(surface, bounds, land);
  for (const { centerline, width } of landscape.streams) current(surface, bounds, centerline, width, 0.116);
  for (const { centerline } of atlas.water.tributaries) current(surface, bounds, centerline.slice(0, -1), tributaryWidth);
  for (const { coast, channels } of riverMouths) {
    if (!isWithin(coast, bounds, 56)) continue;
    for (const [index, channel] of channels.entries()) {
      estuary(surface, channel, index === 0 ? 0.079 : 0.062);
      current(surface, bounds, channel.centerline, channel.widths[1]);
    }
  }
  openSea(surface, bounds);
}

// The tidal banks and beach must disappear under the translucent outlets,
// including both branches of a delta. Taper the silt plume out to sea.
function estuary(surface: Surface, channel: (typeof riverMouths)[number]['channels'][number], height: number) {
  const { centerline, ring } = channel;
  const last = centerline.length - 1;
  for (let i = 1; i <= last; i++) {
    const start = centerline[i - 1], end = centerline[i];
    const fade = i === last ? 0.42 : 1;
    const plume = blend(start, end, fade);
    for (const left of [true, false]) {
      const bank = (n: number) => left ? ring[n] : ring[ring.length - 1 - n];
      const a = bank(i - 1), b = i === last ? plume : bank(i);
      surface.triangle(vertex(start, height), vertex(a, height), vertex(plume, height), '#518D8B');
      if (i !== last) {
        surface.triangle(vertex(a, height), vertex(b, height), vertex(plume, height), '#729E91');
        const random = rng(Math.round(a[0] * 1721 + b[1] * 3197));
        const count = Math.ceil(distance(a, b) / 4);
        for (let k = 0; k < count; k++) {
          const t = (k + random()) / count;
          const root = blend(blend(start, end, t), blend(a, b, t), 1.32);
          if (landCost(root) === 1) sedge(surface, root, random);
        }
      }
    }
  }
}

function sedge(surface: Surface, point: Point, random: () => number) {
  const tones = ['#668255', '#94A860', '#B4B76A', '#80954D'];
  for (let i = 0; i < 7; i++) {
    const leaf = offset(point, random() * 1.4 - 0.7, random() - 0.5);
    surface.triangle(vertex(offset(leaf, -0.15, 0), 0.104), vertex(offset(leaf, 0.15, 0), 0.104),
      vertex(offset(leaf, random() - 0.5, -0.47), 0.74 + random() * 1.29), tones[i % tones.length]);
  }
}

// Match the atlas's clockwise winding (Y grows southward). A shared
// outward bisector keeps the tide line joined around every headland.
function seaward(ring: readonly Point[], i: number): Point {
  const p = ring[i];
  const a = ring[(i + ring.length - 1) % ring.length];
  const b = ring[(i + 1) % ring.length];
  const u = Math.atan2(p[1] - a[1], p[0] - a[0]);
  const v = Math.atan2(b[1] - p[1], b[0] - p[0]);
  const scale = 1 / Math.max(0.55, 1 + Math.cos(v - u));
  // The two shores of a narrow bay share the available water. Stop
  // where the opposing bank would become closer than this one.
  const dx = (Math.sin(u) + Math.sin(v)) * scale, dy = -(Math.cos(u) + Math.cos(v)) * scale;
  let reach = 14;
  for (let j = 0; j < ring.length; j++) {
    const k = (j + 1) % ring.length;
    if (i === j || i === k) continue;
    const x = p[0] - ring[j][0], y = p[1] - ring[j][1];
    const length = distance(ring[j], ring[k]);
    const tx = (ring[k][0] - ring[j][0]) / length, ty = (ring[k][1] - ring[j][1]) / length;
    const limit = (x * ty - y * tx) / (1 - dx * ty + dy * tx);
    if (!(limit > 0 && limit < reach) || x * ty < y * tx) continue;
    const projection = (x + dx * limit) * tx + (y + dy * limit) * ty;
    if (projection >= 0 && projection <= length) reach = limit;
  }
  return [dx * reach / 14, dy * reach / 14];
}

function tidalShelf(point: Point, normal: Point, rock: boolean) {
  const [x, y] = point;
  const random = rng(Math.round(x * 4183 + y * 5077));
  const sand = (rock ? 0.68 : 1.12) + 0.22 * Math.sin(x * 0.14 - y * 0.12) + random() * 0.45;
  const depth = 0.68 * Math.sin(x * 0.18 + y * 0.13) + (random() - 0.5) * 1.17;
  const widths = [0.08, sand, sand + 0.5 + random() * 0.58, lakeShoalWidth + depth, 7.6 + depth * 1.32, 11.8 + depth * 1.26];
  return widths.map((width): Point => offset(point, normal[0] * width, normal[1] * width));
}

function coast(surface: Surface, bounds: BoardBounds, { id, ring }: (typeof worldLandmasses)[number]) {
  const rocky = id === 'crags' || id === 'cedar';
  const warm = id === 'east' || id === 'amber';
  const shades = [rocky ? '#9E9C84' : wetSand, warm ? '#91B6A1' : '#81B4A9',
    warm ? '#5D9D96' : '#509891', '#387988', '#295E73'];
  const normals = ring.map((_, i) => seaward(ring, i));
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const steps = Math.ceil(distance(ring[i], ring[j]) / 6);
    let from = tidalShelf(ring[i], normals[i], rocky);
    for (let n = 1; n <= steps; n++) {
      const point = blend(ring[i], ring[j], n / steps);
      const to = tidalShelf(point, blend(normals[i], normals[j], n / steps), rocky);
      if (isWithin(point, bounds, 28)) {
        const random = rng(Math.round(point[0] * 9761 + point[1] * 2063));
        for (let k = 0; k < shades.length; k++) {
          const a = vertex(from[k], shelf), b = vertex(to[k], shelf);
          const c = vertex(to[k + 1], shelf), d = vertex(from[k + 1], shelf);
          const brightness = 0.95 + random() * 0.09;
          surface.triangle(a, b, d, tint(shades[k], brightness));
          surface.triangle(b, c, d, tint(shades[k], brightness + random() * 0.055));
        }
        const mid = blend(from[2], to[2], 0.5);
        if (!riverMouths.some(({ coast }) => distance(coast, mid) < 9)) {
          if (random() < 0.67) {
            crest(surface, blend(from[1], to[1], random() * 0.3), blend(from[1], to[1], 0.71 + random() * 0.28),
              -0.31 - random() * 0.37, wash, foam);
          }
          if (random() < 0.31) {
            crest(surface, blend(from[3], to[3], 0.14), blend(from[3], to[3], 0.8), 0.19 + random() * 0.29, wash, '#87BEB4');
          }
          if (random() < (rocky ? 0.38 : 0.16) && waterCost(mid) === 2
            && !atlas.provinces.some(({ dock }) => dock && distance(dock, mid) < 11)) {
            const size = 0.54 + random() * (rocky ? 1.15 : 0.72);
            const angle = Math.atan2(to[2][1] - from[2][1], to[2][0] - from[2][0]);
            shoreRock(surface, mid, size, angle);
            shoreRock(surface, blend(from[2], mid, 0.25), size * 0.5, angle + 0.28);
          }
        }
      }
      from = to;
    }
  }
}

function shoreRock(surface: Surface, point: Point, size: number, angle: number) {
  const at = (x: number, y: number, z = 0) => vertex(offset(point, x * size, y * size, angle), wash + z * size);
  const a = at(-0.88, 0.16), b = at(-0.4, -0.53), c = at(0.76, -0.44), d = at(0.91, 0.3), e = at(0.07, 0.58);
  const tip = at(-0.2, -0.12, 0.83), shoulder = at(0.53, -0.08, 0.52);
  surface.triangle(a, b, tip, '#9C9C82');
  surface.quad(b, c, shoulder, tip, '#B1AA8C');
  surface.triangle(c, d, shoulder, '#6A756B');
  surface.quad(d, e, tip, shoulder, '#747D70');
  surface.triangle(e, a, tip, '#8B8E78');
  crest(surface, offset(point, -1.26 * size, -0.5 * size, angle), offset(point, 1.22 * size, -0.51 * size, angle),
    -0.24 * size, 0.073, foam);
}

function current(surface: Surface, bounds: BoardBounds, points: readonly Point[], width: number, height = 0.137) {
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1], to = points[i];
    const length = distance(from, to);
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const random = rng(Math.round(from[0] * 3337 + from[1] * 4069));
    for (let step = 1; step < length - 1; step += 2.5 + random() * 2.5) {
      const p = offset(from, step, (random() - 0.5) * width * 0.68, angle);
      if (!isWithin(p, bounds, 4) || crossings.some(({ center }) => distance(p, center) < 5)) continue;
      const span = Math.min(0.61 + random() * 1.5, (length - step) * 0.88);
      crest(surface, p, offset(p, span, 0.12, angle), 0.26, height, '#93BAA8');
      if (random() < 0.5) crest(surface, offset(p, -0.49, 0.36, angle), offset(p, 0.4, 0.4, angle), 0.18, height, '#A6BEAC');
    }
  }
}

function openSea(surface: Surface, bounds: BoardBounds) {
  const step = 23;
  for (let x = Math.floor(bounds.minX / step) * step; x < bounds.maxX; x += step) {
    for (let y = Math.floor(bounds.minY / step) * step; y < bounds.maxY; y += step) {
      const random = rng(x * 7277 + y * 1913 + 539);
      if (random() > 0.44) continue;
      const p = offset([x, y], step * (0.25 + 0.5 * random()), step * (0.25 + 0.5 * random()));
      if (waterCost(p) !== 1) continue;
      const angle = 0.06 + 0.13 * Math.sin(x * 0.05 + y * 0.03);
      const at = (u: number, v: number) => offset(p, u, v, angle);
      const span = 1.32 + random() * 2.28;
      crest(surface, at(-span, 0), at(span, 0), 0.31 + random() * 0.44, 0.022, blueWater);
      crest(surface, at(-span * 0.47, 0), at(span * 0.54, 0), 0.31, 0.043, '#609BA5');
      if (random() < 0.73) crest(surface, at(0.42, 1), at(span + 1.7, 1), 0.26, 0.022, '#316B7F');
    }
  }
}
