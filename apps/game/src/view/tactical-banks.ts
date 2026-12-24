import { atlas, landscape, tributaryWidth, worldCoastlines, type Point } from '@crownmere/simulation';
import { distance, isWithin, joinRing, offset, rng, type BoardBounds } from './geometry';
import type { GroundPlant } from './tactical-plant-models';

type Segment = { a: Point; b: Point; halfWidth: number; height: number; side: number };
type Site = { road: number; crossing: number; water: number };
type Patch = { priority: number; main: GroundPlant[]; fine: GroundPlant[] };

function coastSide(ring: readonly Point[]) {
  return Math.sign(ring.reduce((area, [x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    return area + x * v - y * u;
  }, 0));
}

function banks(line: readonly Point[], halfWidth: number, height: number, sides = [-1, 1]) {
  return sides.flatMap(side => line.slice(1).map((b, i): Segment => ({ a: line[i], b, side, halfWidth, height })));
}

// Match the visible mouth, where the inland ribbon meets the sea. Local +Y is the dry bank.
const segments = [
  ...atlas.water.tributaries.flatMap(({ centerline }) => banks(centerline.slice(0, -1), tributaryWidth / 2, .091)),
  ...landscape.streams.flatMap(({ centerline, width }) => banks(centerline, width / 2, .082)),
  ...worldCoastlines.flatMap(ring => banks(joinRing(ring), 0, .009, [coastSide(ring)])),
];

export function planBanks(bounds: BoardBounds, distances: (point: Point) => Site, excluded?: (point: Point) => boolean) {
  const patches: Patch[] = [];
  for (const { a, b, side, halfWidth, height } of segments) {
    const length = distance(a, b);
    if (length < 1.5 || !isWithin(a, bounds, length + halfWidth + 3)) continue;
    const sea = halfWidth === 0;
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const facing = angle + (side < 0 ? Math.PI : 0);
    const seed = Math.round(a[0] * 37091 + a[1] * 52489) ^ (side * 8387);
    const spacing = rng(seed);
    for (let d = .91 + spacing() * 1.47; d + .6 < length; d += 2.45 + spacing() * 2.98) {
      const root = offset(a, d, (sea ? -.99 : halfWidth) * side, angle);
      if (!isWithin(root, bounds, -1) || excluded?.(root)) continue;
      const random = rng(seed ^ Math.floor(d * 12749));
      const [x, y] = root;
      // Clusters of similar banks, with breaks where the current scours the edge.
      const lush = Math.sin(x * .15 + y * .21) * Math.cos(y * .14 - x * .06);
      const stone = random() < (sea ? .74 : .37) - lush * .32;
      const patch: Patch = { priority: random(), main: [], fine: [] };
      function add(kind: GroundPlant['kind'], u: number, v: number, scale: number, fine = false) {
        const point = offset(root, u, v, facing);
        if (!isWithin(point, bounds, -.45) || excluded?.(point)) return;
        const local = distances(point);
        const margin = (kind === 'shoal' || kind === 'driftwood' ? 1.35 : .64) * scale;
        if (local.crossing < margin + .65 || local.road < margin || (kind === 'lilies' && local.water > -.53)) return;
        if (kind === 'shoal' || kind === 'driftwood') {
          if (excluded?.(offset(point, margin, 0, facing)) || excluded?.(offset(point, -margin, 0, facing))) return;
        }
        const seed = Math.floor(random() * 0x7fffffff);
        const base = height + (kind === 'lilies' ? .036 : .023) + random() * .004;
        const angle = facing + (random() - .5) * (kind === 'shoal' ? .48 : kind === 'lilies' ? 1.67 : .96);
        (fine ? patch.fine : patch.main).push({ point, kind, scale, angle, seed, base });
      }
      if (stone) {
        add('shoal', 0, -.18 + random() * .54, (sea ? 1.1 : .80) + random() * .65);
        if (random() < .72) add('gravel', 1.27, .49, .85 + random() * .66, true);
        if (random() < .50) add('sedge', -.73, .58, 1.33);
      } else {
        const lushSize = 1.36 + random() * .64;
        add(sea ? 'fescue' : 'reed', 0, sea ? 1.41 : .11, lushSize);
        add(sea ? 'dry-grass' : 'sedge', .55, sea ? 1.51 : .32, lushSize * .85);
        add(sea ? 'gravel' : 'rush', -.61, sea ? .89 : .15, lushSize * .69, true);
        if (random() < .76) add(sea ? 'dry-grass' : 'sedge', 1.05, sea ? 1.45 : .11, lushSize * .69, true);
      }
      if (!sea && halfWidth >= 1.1 && random() < (stone ? .12 : .39)) {
        add('lilies', stone ? -1.32 : -.57, -.67 - random() * .3, .81 + random() * .49, true);
      } else if (random() < .11) add('driftwood', -1.11, sea ? .39 : .86, .96, true);
      if (patch.main.length) patches.push(patch);
    }
  }
  // Budget whole clumps, so distant rivers never lose just their stones or just their reeds.
  return patches.sort((a, b) => a.priority - b.priority).slice(0, 155);
}
