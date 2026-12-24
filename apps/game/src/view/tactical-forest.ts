import { atlas, landCost, landscape, willowThickets, worldContinentAt } from '@crownmere/simulation';
import type { Point } from '@crownmere/simulation';
import { color, isWithin, offset, rng, tint, type BoardBounds, type Surface } from './geometry';
import { drawGroundPlant } from './tactical-plant-models';

type Biome = (typeof landscape.forests)[number]['palette'];
type Timber = 'spruce' | 'pine' | 'oak' | 'birch' | 'willow';
type Forest = { ring: readonly Point[]; palette: Biome; density: number; bounds: BoardBounds };
type Grove = { forest: Forest; inside: boolean; edge: number };
type Vertex = readonly [number, number, number];

const soil = {
  west: '#819067', east: '#A09369', cedar: '#7C936B', amber: '#9A8B62', crags: '#8E856D',
};
const biomes = {
  pine: { floor: '#53664E', moss: '#788554', saplings: '#526D4A' },
  mixed: { floor: '#66764D', moss: '#879252', saplings: '#68804E' },
  wetland: { floor: '#647958', moss: '#8A9B58', saplings: '#688156' },
};
const leaves: Record<Timber, readonly string[]> = {
  spruce: ['#335744', '#375A48', '#466747', '#4E704B'],
  pine: ['#405946', '#516C4A', '#587452', '#6D8056'],
  oak: ['#4E653E', '#5D7742', '#6E8647', '#778948', '#92974A'],
  birch: ['#809653', '#939A50', '#9A9F5C', '#739051'],
  willow: ['#5C7849', '#688650', '#779155', '#7F9859'],
};
const forests: readonly Forest[] = [
  ...landscape.forests,
  ...willowThickets.map((ring) => ({ ring, palette: 'wetland' as const, density: .83 })),
].map((forest) => ({
  ...forest,
  bounds: {
    minX: Math.min(...forest.ring.map(([x]) => x)),
    minY: Math.min(...forest.ring.map(([, y]) => y)),
    maxX: Math.max(...forest.ring.map(([x]) => x)),
    maxY: Math.max(...forest.ring.map(([, y]) => y)),
  },
}));

const worldWindow = { origin: [0, 0] as const, size: atlas.coordinates.dimensions };
const fringe = 4.2;
const floorStep = 3.8;
const treeStep = 3.4;
const maxTrees = 344;

function randomAt(x: number, y: number, salt: number) {
  return rng(Math.imul(x, 786433) ^ Math.imul(y, 195097) ^ salt);
}

function groveAt(point: Point, nearby: readonly Forest[]): Grove | undefined {
  const [x, y] = point;
  let best: Grove | undefined;
  for (const forest of nearby) {
    if (!isWithin(point, forest.bounds, fringe)) continue;
    let inside = false;
    let edgeSquared = Infinity;
    const ring = forest.ring;
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
      const [x0, y0] = ring[previous];
      const [x1, y1] = ring[index];
      const dx = x1 - x0;
      const dy = y1 - y0;
      if ((y0 > y) !== (y1 > y) && x < x0 + (y - y0) * dx / dy) inside = !inside;
      const length = dx * dx + dy * dy;
      if (!length) continue;
      const along = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / length));
      const distanceX = x - x0 - dx * along;
      const distanceY = y - y0 - dy * along;
      edgeSquared = Math.min(edgeSquared, distanceX * distanceX + distanceY * distanceY);
    }
    const edge = Math.sqrt(edgeSquared);
    if ((inside || edge < fringe) && (!best || (inside ? edge : -edge) > (best.inside ? best.edge : -best.edge))) {
      best = { forest, inside, edge };
    }
  }
  return best;
}

const terrainCost = (point: Point) => landCost(point, { window: worldWindow });
const vertex = (point: Point, height: number): Vertex => [point[0], point[1], height];
const woodlandGround = (terrain: number) => terrain === 1 || terrain === 1.5;

function treeKind(biome: Biome, pick: number): Timber {
  if (biome === 'pine') return pick < .60 ? 'spruce' : pick < .88 ? 'pine' : 'birch';
  if (biome === 'wetland') return pick < .68 ? 'willow' : pick < .88 ? 'birch' : 'oak';
  return pick < .52 ? 'oak' : pick < .75 ? 'birch' : pick < .91 ? 'pine' : 'spruce';
}

function crown(surface: Surface, point: Point, bottom: number, height: number, radius: number, shade: string,
  angle: number, roughness: readonly number[], lean = .16) {
  const axis = roughness.length;
  const band = (ringRadius: number, altitude: number, slip = 0) => roughness.map((variation, index) => {
    const phi = angle + index * 2 * Math.PI / axis;
    return vertex(offset(point, Math.cos(phi) * ringRadius * variation + slip,
      Math.sin(phi) * ringRadius * variation), altitude + (variation - 1) * radius * .34);
  });
  const base = band(radius * .56, bottom);
  const shoulder = band(radius, bottom + height * .32, radius * lean * .3);
  const crest = band(radius * .58, bottom + height * .77, radius * lean);
  const peak = vertex(offset(point, radius * lean, -radius * .12), bottom + height);
  for (let side = 0; side < axis; side += 1) {
    const next = (side + 1) % axis;
    const light = Math.cos(angle + side * 2 * Math.PI / axis + 1.1) * .17;
    surface.quad(base[side], base[next], shoulder[next], shoulder[side], tint(shade, .78 + light));
    surface.quad(shoulder[side], shoulder[next], crest[next], crest[side], tint(shade, .96 + light));
    surface.triangle(crest[side], crest[next], peak, tint(shade, 1.14 + light * .56));
  }
}

function bough(surface: Surface, center: Point, bottom: number, top: number, radius: number, shade: string,
  angle: number, lean: number, random: () => number) {
  const sides = 8;
  const skirt = Array.from({ length: sides }, (_, index) => {
    const phi = angle + index * 2 * Math.PI / sides;
    const scale = (index % 2 ? .72 : .96) + random() * .20;
    return vertex(offset(center, radius * Math.cos(phi) * scale, radius * Math.sin(phi) * scale), bottom + radius * (random() - .5) * .22);
  });
  const middle = vertex(center, bottom - radius * .21);
  const tip = vertex(offset(center, radius * lean, -radius * .07), top);
  for (let index = 0; index < sides; index += 1) {
    const next = (index + 1) % sides;
    const light = Math.cos(angle + index * 2 * Math.PI / sides + 1.1) * .18;
    surface.triangle(skirt[index], skirt[next], tip, tint(shade, (index % 2 ? 1.05 : .92) + light));
    surface.triangle(skirt[next], skirt[index], middle, tint(shade, .67 + light * .55));
  }
}

function trunk(surface: Surface, point: Point, height: number, radius: number, pale: boolean, angle: number) {
  const sides = 5;
  const bark = pale ? '#C2B49A' : '#65513C';
  for (let index = 0; index < sides; index += 1) {
    const phi = angle + index * 2 * Math.PI / sides;
    const to = angle + (index + 1) * 2 * Math.PI / sides;
    const a = offset(point, Math.cos(phi) * radius * 1.2, Math.sin(phi) * radius * 1.2);
    const b = offset(point, Math.cos(to) * radius * 1.2, Math.sin(to) * radius * 1.2);
    const c = offset(point, Math.cos(to) * radius * .67, Math.sin(to) * radius * .67);
    const d = offset(point, Math.cos(phi) * radius * .67, Math.sin(phi) * radius * .67);
    const shade = tint(bark, .88 + Math.cos(phi + 1.1) * .16);
    surface.quad(vertex(a, .045), vertex(b, .045), vertex(c, height), vertex(d, height), shade);
    if (index % 2 === 0) {
      const tip = vertex(offset(point, radius * (index ? 2.55 : 3.14), 0, phi + .49), .071);
      const knot = vertex(offset(point, radius * 1.11, 0, phi + .49), height * .21);
      surface.triangle(vertex(a, .043), tip, knot, tint(bark, .81));
      surface.triangle(knot, tip, vertex(b, .043), shade);
    }
    if (pale && index % 2 === 0) {
      const stem = offset(point, Math.cos(phi) * radius * 1.13, Math.sin(phi) * radius * 1.13);
      surface.triangle(vertex(a, height * .22), vertex(b, height * .18), vertex(stem, height * .10), '#625849');
    }
  }
}

// Smaller, two-ring sprays give the sides of each tree an asymmetric silhouette.
function spray(surface: Surface, point: Point, radius: number, height: number, angle: number, shade: string,
  willow: boolean, random: () => number) {
  const center = offset(point, radius * .76, 0, angle);
  const peak = vertex(center, height + radius * .60);
  const bottom = vertex(offset(point, radius * .51, 0, angle), height - radius * .47);
  const branch = vertex(point, height - radius * .96);
  const ring = Array.from({ length: 5 }, (_, i) =>
    vertex(offset(center, radius * (.39 + random() * .24), 0, angle + i * Math.PI * .4),
      height + radius * (random() - .5) * .35));
  surface.triangle(branch, bottom, vertex(offset(point, 0, radius * .21, angle), height - radius * .69), '#665442');
  for (let i = 0; i < ring.length; i++) {
    const next = ring[(i + 1) % ring.length];
    const light = Math.cos(angle + i * Math.PI * .4 + 1.1) * .16;
    surface.triangle(ring[i], next, peak, tint(shade, 1.09 + light));
    surface.triangle(next, ring[i], bottom, tint(shade, .76 + light));
    if (willow) {
      const [x, y, z] = ring[i];
      const end = vertex(offset([x, y], radius * .07, 0, angle), Math.max(.39, z - radius * (.76 + random() * .69)));
      const bend = vertex(offset([x, y], radius * .17, radius * .14, angle), z - radius * .38);
      surface.triangle(ring[i], next, bend, tint(shade, .93 + light));
      surface.triangle(ring[i], bend, end, tint(shade, 1.08 + light));
    }
  }
}

function woodlandTree(surface: Surface, point: Point, grove: Grove, random: () => number) {
  const { palette } = grove.forest;
  const kind = treeKind(palette, random());
  const conifer = kind === 'spruce' || kind === 'pine';
  const mature = random() > .27;
  const age = mature ? .82 + random() * .42 : .52 + random() * .23;
  const edgeScale = .61 + Math.min(grove.edge / 9, 1) * .36;
  const radius = (kind === 'oak' || kind === 'willow' ? 2.45 : kind === 'birch' ? 1.65 : 1.8) * age * edgeScale;
  const height = radius * (conifer ? 4.1 + random() * 1.1 : kind === 'birch' ? 4.2 : 2.65 + random() * .48);
  const shades = leaves[kind];
  const shade = shades[Math.floor(random() * shades.length)];
  const angle = random() * 2 * Math.PI;
  trunk(surface, point, height * .63, radius * (kind === 'birch' ? .105 : .13), kind === 'birch', angle);
  if (kind === 'spruce') {
    bough(surface, point, height * .35, height * .73, radius, shade, angle, .09, random);
    bough(surface, offset(point, radius * .14, -radius * .04), height * .53, height * .88, radius * .78,
      shade, angle + .45, .16, random);
    bough(surface, offset(point, radius * .20, -radius * .14), height * .69, height, radius * .53,
      shade, angle + .87, .31, random);
    return;
  }
  const irregular = Array.from({ length: 5 }, () => .77 + random() * .42);
  const bottom = height * (kind === 'willow' ? .39 : kind === 'pine' ? .63 : .52);
  crown(surface, point, bottom, height - bottom, radius, shade, angle, irregular);
  if (mature) {
    const lobe = offset(point, radius * .65, radius * .10, angle);
    const hanging = kind === 'willow' ? .24 : kind === 'pine' ? .59 : .47;
    crown(surface, lobe, height * hanging, height * (kind === 'pine' ? .32 : .41), radius * .62, shade, angle + .5, irregular, .28);
    const count = kind === 'willow' ? 4 : kind === 'oak' ? 2 : 1;
    for (let j = 0; j < count; j++) {
      const bearing = angle + (j + 1) * Math.PI * 2 / (count + 1) + random() * .38;
      const up = height * (hanging + .14 + random() * .13);
      spray(surface, point, radius * (.79 + random() * .20), up, bearing,
        random() < .76 ? shade : shades[Math.floor(random() * shades.length)], kind === 'willow', random);
    }
  }
}

function fallenWood(surface: Surface, point: Point, length: number, angle: number) {
  const radius = length * .09;
  const vertexAt = (end: number, side: number) => {
    const phi = side * Math.PI * 2 / 5 + .31;
    return vertex(offset(point, end, Math.sin(phi) * radius, angle), .08 + radius * (1.05 + Math.cos(phi)));
  };
  for (let side = 0; side < 5; side++) {
    const near = vertexAt(-length / 2, side);
    const far = vertexAt(length / 2, side);
    const next = side + 1;
    surface.quad(near, far, vertexAt(length / 2, next), vertexAt(-length / 2, next),
      tint('#776344', .83 + Math.cos(side * Math.PI * 2 / 5) * .24));
    const end = vertex(offset(point, length / 2, 0, angle), .08 + radius * 1.05);
    surface.triangle(far, vertexAt(length / 2, next), end, side % 2 === 0 ? '#B19B69' : '#8C7854');
    surface.triangle(near, vertexAt(-length / 2, next), vertex(offset(point, -length / 2, 0, angle), .08 + radius), '#B5966B');
  }
  const stub = vertex(offset(point, length * .18, radius * 1.61, angle), radius * 3.28);
  surface.triangle(vertexAt(0, 0), vertexAt(length * .10, 0), stub, '#705037');
  surface.triangle(vertexAt(0, 1), vertexAt(0, 0), stub, '#644733');
}

function undergrowth(surface: Surface, point: Point, grove: Grove, random: () => number, clear: (point: Point) => boolean) {
  const { palette } = grove.forest;
  const rhythm = random();
  const radius = .28 + random() * .47;
  const angle = random() * 2 * Math.PI;
  const { moss, saplings } = biomes[palette];
  const length = 1.7 + random() * 1.85;
  const seed = Math.floor(random() * 0x7fffffff);
  if (grove.inside && rhythm < .085
    && clear(offset(point, -length / 2, 0, angle)) && clear(offset(point, length / 2, 0, angle))) {
    fallenWood(surface, point, length, angle);
    const fungi = offset(point, -.58, length * .16, angle);
    if (clear(fungi)) drawGroundPlant(surface, { kind: 'fungi', point: fungi, scale: 1.14, angle, seed });
  } else if (rhythm < .33) {
    const pale = palette === 'pine';
    const kind = palette === 'wetland' ? 'sedge' : pale ? 'fern' : 'bramble';
    drawGroundPlant(surface, { kind, point, scale: 1.16 + radius * .78, angle, seed });
  } else if (rhythm < .63) {
    const base = .058 + random() * .005;
    surface.disc(point, radius * 1.47, base, tint(moss, .78 + random() * .11), 6, .76);
    // Scattered leaf litter on the moss. Individual folded leaves, not a second flat disc.
    for (let leaf = 0; leaf < 5; leaf++) {
      const bearing = angle + leaf * 2.4;
      const root = offset(point, radius * (.26 + random() * .7), 0, bearing);
      const tip = vertex(offset(root, .17 + random() * .17, .03, bearing), base + .036);
      surface.triangle(vertex(root, base + .02), vertex(offset(root, .11, -.09, bearing), base + .088), tip, '#A49954');
      surface.triangle(vertex(root, base + .02), vertex(offset(root, .12, .09, bearing), base + .05), tip, '#93834B');
    }
  } else {
    for (let fan = 0; fan < 4; fan++) {
      const leaf = angle + fan * 1.57 + random() * .35;
      const bend = offset(point, radius * (1 + random() * .46), 0, leaf);
      const stem = offset(point, radius * .35, radius * .21, leaf);
      surface.triangle(vertex(point, .065), vertex(stem, .12 + radius * .68), vertex(bend, radius * .52),
        tint(saplings, .87 + random() * .34));
    }
  }
}

function floorPoint(x: number, y: number): Point {
  const random = randomAt(x, y, 23717);
  return [(x + (random() - .5) * .52) * floorStep, (y + (random() - .5) * .52) * floorStep];
}

function forestFloor(surface: Surface, bounds: BoardBounds, nearby: readonly Forest[], clear: (point: Point) => boolean) {
  for (let x = Math.floor(bounds.minX / floorStep) - 1; x <= Math.ceil(bounds.maxX / floorStep); x++) {
    for (let y = Math.floor(bounds.minY / floorStep) - 1; y <= Math.ceil(bounds.maxY / floorStep); y++) {
      const random = randomAt(x, y, 31529);
      const corners = [floorPoint(x, y), floorPoint(x + 1, y), floorPoint(x + 1, y + 1), floorPoint(x, y + 1)];
      const center: Point = [floorStep * (x + .42 + random() * .16), floorStep * (y + .42 + random() * .16)];
      const grove = groveAt(center, nearby);
      if (!grove || !clear(center)) continue;
      const dirt = soil[worldContinentAt(center)?.id ?? 'east'];
      const dust = biomes[grove.forest.palette];
      for (let index = 0; index < corners.length; index += 1) {
        const a = corners[index];
        const b = corners[(index + 1) % corners.length];
        if (!clear(a) || !clear(b)) continue;
        const middle: Point = [(a[0] + b[0] + center[0]) / 3, (a[1] + b[1] + center[1]) / 3];
        const zone = groveAt(middle, nearby);
        if (!zone) continue;
        const edgeWeight = zone.inside ? .59 + Math.min(zone.edge / 9, 1) * .38 : .51 * (1 - zone.edge / fringe);
        const shade = color(dirt).scale(1 - edgeWeight).add(color(dust.floor).scale(edgeWeight));
        surface.triangle(vertex(a, .041), vertex(b, .041), vertex(center, .041), tint(shade, .95 + random() * .10));
      }
    }
  }
}

export function drawTacticalForest(surface: Surface, bounds: BoardBounds, excluded?: (point: Point) => boolean) {
  const nearby = forests.filter(({ bounds: forest }) =>
    forest.minX - fringe <= bounds.maxX && forest.maxX + fringe >= bounds.minX
    && forest.minY - fringe <= bounds.maxY && forest.maxY + fringe >= bounds.minY);
  if (nearby.length === 0) return;
  const clear = (point: Point) => woodlandGround(terrainCost(point)) && !excluded?.(point);
  forestFloor(surface, bounds, nearby, clear);
  const trees: { point: Point; grove: Grove; priority: number; x: number; y: number }[] = [];
  for (let x = Math.floor(bounds.minX / treeStep); x <= Math.ceil(bounds.maxX / treeStep); x++) {
    for (let y = Math.floor(bounds.minY / treeStep); y <= Math.ceil(bounds.maxY / treeStep); y++) {
      const random = randomAt(x, y, 8273);
      const point: Point = [(x + .14 + random() * .72) * treeStep, (y + .14 + random() * .72) * treeStep];
      if (!isWithin(point, bounds, -0.5)) continue;
      const grove = groveAt(point, nearby);
      if (!grove || !clear(point)) continue;
      const [u, v] = point;
      const neighborhood = Math.sin(u * .13 + v * .075) * Math.cos(v * .11 - u * .055);
      const open = .15 + Math.min(grove.edge / 10, 1) * .85;
      const density = Math.max(.22, grove.forest.density * (.92 + neighborhood * .48));
      if (grove.inside && random() < density * open && terrainCost(point) === 1.5) {
        const footprint = [offset(point, 1, 0), offset(point, -1, 0), offset(point, 0, 1), offset(point, 0, -1)];
        if (footprint.every(clear)) trees.push({ point, grove, priority: random(), x, y });
      } else if (random() < (grove.inside ? .59 : .27)) {
        undergrowth(surface, point, grove, random, clear);
      }
    }
  }
  // A fixed budget keeps the trees in one static mesh even on wide battlefields.
  for (const { point, grove, x, y } of trees.sort((a, b) => a.priority - b.priority).slice(0, maxTrees)) {
    woodlandTree(surface, point, grove, randomAt(x, y, 51001));
  }
}
