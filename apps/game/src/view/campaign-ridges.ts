import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { landscape, Point } from '@crownmere/simulation';
import { color, distance, rng, type Surface } from './geometry';

type Crag = (typeof landscape.crags)[number];
type Vertex = readonly [number, number, number];

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// Use the same light for the strata and fallen rocks. Shade the sheltered
// faces blue-grey, leaving warmer broken edges along the lit shoulders.
function facet(surface: Surface, a: Vertex, b: Vertex, c: Vertex, tone: number, grass: number, grain: number) {
  const x = b[0] - a[0], y = b[1] - a[1], h = b[2] - a[2];
  const u = c[0] - a[0], v = c[1] - a[1], z = c[2] - a[2];
  const nx = y * z - h * v, ny = h * u - x * z, nh = x * v - y * u;
  const length = Math.hypot(nx, ny, nh);
  if (length < 0.0001) return;
  const sun = (-nx * 0.64 - ny * 0.35 + nh * 0.68) * Math.sign(nh || 1) / length;
  const warmth = clamp(0.35 + sun * 0.72);
  const stone = Color3.Lerp(color('#677582'), color('#B7AC91'), warmth);
  if (tone > 0) Color3.LerpToRef(stone, color('#F6F1DF'), tone, stone);
  if (grass > 0) Color3.LerpToRef(stone, Color3.Lerp(color('#7C855F'), color('#ADA872'), warmth), grass, stone);
  surface.triangle(a, b, c, stone.scaleInPlace(0.87 + sun * 0.25 + tone * 0.085 + grain));
}

// Scatter a few angular fragments along the grass-to-rock transition.
// Their bases sit below the slope and their tops follow the same sunlight.
function scree(surface: Surface, a: Vertex, b: Vertex, c: Vertex, random: () => number) {
  const count = 2 + Math.floor(random() * 3);
  const start = 0.15 + random() * 0.4;
  for (let i = 0; i < count; i++) {
    const t = start + i * 0.085;
    const s = Math.min(1 - t, 0.20 + random() * 0.38);
    const at = (axis: number) => a[axis] + (b[axis] - a[axis]) * t + (c[axis] - a[axis]) * s;
    const radius = (i === 0 ? 0.47 : 0.14) + random() * 0.35;
    const top: Vertex = [at(0), at(1), at(2) + radius * 0.86];
    const base = Array.from({ length: 5 }, (_, j): Vertex => {
      const angle = j * Math.PI * 0.4 + t;
      return [top[0] + Math.cos(angle) * radius * 1.4, top[1] + Math.sin(angle) * radius, at(2) - radius * 0.45];
    });
    for (let j = 0; j < base.length; j++) facet(surface, base[j], base[(j + 1) % base.length], top, 0.10, 0, random() * 0.05);
  }
}

/** The atlas stores both banks of the same swath in opposite order. Pair
 * them with their original spine samples so both slopes share every crest
 * vertex, even at bends and at narrow saddles above a road. */
export function drawCampaignRidge(surface: Surface, crag: Crag) {
  const { ring, ridgeline, height } = crag;
  const random = rng(Math.floor(crag.center[0] * 1723 + crag.center[1] * 379));
  const phase = random() * Math.PI * 2;
  const crest = ridgeline.map(({ point, height: h }, i): Vertex => {
    const left = ring[i], right = ring[ring.length - 1 - i];
    const width = distance(left, right);
    const shift = distance(left, point) / width + 0.11 * Math.sin(i * 0.63 + phase) + (random() - 0.5) * 0.08;
    const [x, y] = mix(left, right, Math.max(0.29, Math.min(0.71, shift)));
    const taper = clamp(Math.min(i, ridgeline.length - 1 - i) / 3);
    const prominence = h / height;
    return [x, y, 0.035 + h * taper * (0.29 + prominence * prominence * 0.54)];
  });

  for (const side of [1, -1]) {
    const edge = (i: number) => ring[side > 0 ? i : ring.length - 1 - i];
    // On the inside of a tight bend the raw cross sections can intersect.
    // End each spur just before the neighbouring section instead of folding
    // triangles over one another on its way down to the plain.
    const feet = crest.map(([x, y], i) => {
      const edgePoint = edge(i);
      let reach = 1;
      for (const j of [i - 2, i - 1, i + 1, i + 2]) {
        if (!crest[j]) continue;
        const [u, v] = crest[j];
        const [a, b] = edge(j);
        const across = (px: number, py: number) => (px - u) * (b - v) - (py - v) * (a - u);
        const span = across(x, y);
        if (Math.abs(span) < 1e-6) continue;
        const remaining = across(...edgePoint) / span;
        if (remaining < 0.18) reach = Math.min(reach, 0.82 / (1 - remaining));
      }
      return mix([x, y], edgePoint, reach);
    });
    const slope = crest.map(([x, y, top], i): Vertex[] => {
      // Smooth the toes of the spurs, leaving both end sections at ground level.
      const foot = i && i < crest.length - 1
        ? mix(feet[i], mix(feet[i - 1], feet[i + 1], 0.5), 0.5) : feet[i];
      const rib = Math.sin(i * 1.35 + phase * side) * 0.08 + (random() - 0.5) * 0.09;
      const stone = (along: number, rise: number): Vertex => {
        const [px, py] = mix(foot, [x, y], along);
        return [px, py, 0.035 + (top - 0.035) * rise];
      };
      return [[...foot, 0.035], stone(0.13 + random() * 0.13, 0.05 + random() * 0.07),
        stone(0.39 - rib, 0.25 + rib), stone(0.59 + random() * 0.11, 0.45 + rib + random() * 0.1),
        stone(0.83 - rib * 0.65, 0.74 + rib), crest[i]];
    });
    for (let i = 1; i < slope.length; i++) {
      const left = slope[i - 1], right = slope[i];
      const face = (a: Vertex, b: Vertex, c: Vertex, level: number) => {
        const altitude = (a[2] + b[2] + c[2]) / 3;
        const tone = clamp((altitude / height - 0.27) / 0.48) * 0.46 + clamp((altitude - 19) / 9) * 0.48;
        const grass = level === 0 ? 0.78 : level === 1 ? 0.24 + random() * 0.26 : 0;
        facet(surface, a, b, c, tone, grass, (random() - 0.5) * 0.09);
        if (level < 2 && altitude > 0.5 && random() < 0.18) scree(surface, a, b, c, random);
      };
      for (let j = 0; j < left.length - 1; j++) {
        const a = left[j], b = right[j], c = right[j + 1], d = left[j + 1];
        if (Math.abs(a[2] - c[2]) < Math.abs(b[2] - d[2])) {
          face(a, b, c, j);
          face(a, c, d, j);
        } else {
          face(a, b, d, j);
          face(d, b, c, j);
        }
      }
    }
  }
}
