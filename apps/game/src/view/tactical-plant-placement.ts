import { atlas, crossings, landCost, landscape, tributaryWidth, willowThickets, worldCoastlines, type Point } from '@crownmere/simulation';
import { distance, isWithin, joinRing, offset, rng, type BoardBounds } from './geometry';
import type { GroundPlant, PlantKind } from './tactical-plant-models';
import { planBanks } from './tactical-banks';

type EdgeKind = 'road' | 'crossing' | 'water' | 'forest';
type Distances = Record<EdgeKind, number>;
type Edge = { kind: EdgeKind; from: Point; to: Point; reach: BoardBounds; halfWidth: number };
type BloomKind = Extract<PlantKind, 'clover' | 'daisy' | 'poppy' | 'bluebell' | 'heather'>;
type Bloom = { center: Point; radius: number; kind: BloomKind };
type Candidate = { plant: GroundPlant; priority: number };
type PlantSite = { terrain: number; local: Distances };

const worldWindow = { origin: [0, 0] as const, size: atlas.coordinates.dimensions };
const stride = 2.05;
const edgeGrid = 10;
const edgePadding = 7;
const colonyGrid = 10.2;
const flowerKinds: readonly BloomKind[] = ['daisy', 'clover', 'poppy', 'daisy', 'bluebell', 'heather'];
const bloomKinds = new Set<GroundPlant['kind']>(flowerKinds);

function randomAt(x: number, y: number, salt: number) {
  return rng(Math.imul(x, 1750417) ^ Math.imul(y, 5260343) ^ salt);
}

function edgesOf(kind: EdgeKind, points: readonly Point[], halfWidth = 0): Edge[] {
  const padding = edgePadding + halfWidth;
  return points.slice(1).map((to, index) => {
    const from = points[index];
    return {
      kind, from, to, halfWidth, reach: {
        minX: Math.min(from[0], to[0]) - padding, minY: Math.min(from[1], to[1]) - padding,
        maxX: Math.max(from[0], to[0]) + padding, maxY: Math.max(from[1], to[1]) + padding,
      },
    };
  });
}

const edges: readonly Edge[] = [
  ...atlas.roads.flatMap(({ centerline, width }) => edgesOf('road', centerline, width / 2)),
  ...crossings.flatMap(({ centerline, width }) => edgesOf('crossing', centerline, width / 2)),
  ...atlas.water.tributaries.flatMap(({ centerline }) => edgesOf('water', centerline, tributaryWidth / 2)),
  ...landscape.streams.flatMap(({ centerline, width }) => edgesOf('water', centerline, width / 2)),
  ...worldCoastlines.flatMap((ring) => edgesOf('water', joinRing(ring))),
  ...landscape.forests.flatMap(({ ring }) => edgesOf('forest', joinRing(ring))),
  ...willowThickets.flatMap((ring) => edgesOf('forest', joinRing(ring))),
];

function distanceToEdge(point: Point, { from, to, halfWidth }: Edge) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = dx * dx + dy * dy;
  const along = length ? Math.max(0, Math.min(1, ((point[0] - from[0]) * dx + (point[1] - from[1]) * dy) / length)) : 0;
  return Math.hypot(point[0] - (from[0] + dx * along), point[1] - (from[1] + dy * along)) - halfWidth;
}

export function tacticalTerrainEdges(bounds: BoardBounds) {
  const index = new Map<number, Edge[]>();
  const tileId = (x: number, y: number) => x + y * 2048;
  for (const edge of edges) {
    const minX = Math.floor(Math.max(edge.reach.minX, bounds.minX) / edgeGrid);
    const minY = Math.floor(Math.max(edge.reach.minY, bounds.minY) / edgeGrid);
    const maxX = Math.floor(Math.min(edge.reach.maxX, bounds.maxX) / edgeGrid);
    const maxY = Math.floor(Math.min(edge.reach.maxY, bounds.maxY) / edgeGrid);
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        const key = tileId(x, y);
        const tile = index.get(key);
        if (tile) tile.push(edge);
        else index.set(key, [edge]);
      }
    }
  }
  return (point: Point): Distances => {
    const distances = { road: Infinity, crossing: Infinity, water: Infinity, forest: Infinity };
    const tile = index.get(tileId(Math.floor(point[0] / edgeGrid), Math.floor(point[1] / edgeGrid)));
    for (const edge of tile ?? []) {
      if (isWithin(point, edge.reach)) distances[edge.kind] = Math.min(distances[edge.kind], distanceToEdge(point, edge));
    }
    return distances;
  };
}

function flowerLookup() {
  const colonies = new Map<number, Bloom | null>();
  function colony(x: number, y: number) {
    const key = x + y * 2048;
    if (colonies.has(key)) return colonies.get(key);
    const random = randomAt(x, y, 38155);
    const bloom: Bloom | null = random() > 0.72 ? null : {
      center: [(x + 0.08 + random() * 0.84) * colonyGrid, (y + 0.08 + random() * 0.84) * colonyGrid],
      radius: 2.1 + random() * 2.5,
      kind: flowerKinds[Math.floor(random() * flowerKinds.length)],
    };
    colonies.set(key, bloom);
    return bloom;
  }
  return (point: Point): BloomKind | undefined => {
    const centerX = Math.floor(point[0] / colonyGrid);
    const centerY = Math.floor(point[1] / colonyGrid);
    let score = 1;
    let kind: BloomKind | undefined;
    for (let x = centerX - 1; x <= centerX + 1; x++) {
      for (let y = centerY - 1; y <= centerY + 1; y++) {
        const bloom = colony(x, y);
        if (!bloom) continue;
        const reach = distance(point, bloom.center) / bloom.radius;
        if (reach < score) { score = reach; kind = bloom.kind; }
      }
    }
    return kind;
  };
}

function plantKind(distances: Distances, soil: number, border: boolean, bloom: BloomKind | undefined, detailed: boolean,
  random: () => number): PlantKind {
  const pick = random();
  const damp = distances.water < 3.8;
  const woodland = distances.forest < 4.2;
  if (damp && pick < 0.7) {
    if (distances.water < 1.65 && pick < 0.27) return 'reed';
    return pick < 0.44 ? 'rush' : 'sedge';
  }
  if (!detailed && pick < (woodland || border ? 0.11 : 0.023)) return woodland || random() < 0.42 ? 'bramble' : 'shrub';
  if (bloom && random() < (detailed ? 0.71 : 0.40)) {
    if (woodland && bloom === 'poppy') return 'bluebell';
    return damp && bloom === 'heather' ? 'clover' : bloom;
  }
  if (woodland && pick < 0.33) return pick < 0.24 ? 'fern' : 'heather';
  if (soil < 0.4) return pick < 0.65 ? 'dry-grass' : 'fescue';
  if (soil > 0.61 && pick < 0.16) return 'clover';
  return pick < 0.26 ? 'fescue' : 'meadow-grass';
}

function choosePlants(candidates: Candidate[], budget: number): GroundPlant[] {
  if (candidates.length > budget) candidates.sort((a, b) => a.priority - b.priority);
  return candidates.slice(0, budget).map(({ plant }) => plant);
}

function pastureAt([x, y]: Point) {
  return 0.46 + 0.23 * Math.sin(x * 0.153 - y * 0.106) + 0.23 * Math.cos(y * 0.184 + x * 0.068);
}

function plantOccupancy() {
  const cells = new Map<number, Point[]>();
  const spacing = 0.51;
  const keyOf = (x: number, y: number) => x + y * 8192;
  return ({ point }: GroundPlant): boolean => {
    const x = Math.floor(point[0] / spacing);
    const y = Math.floor(point[1] / spacing);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (cells.get(keyOf(x + dx, y + dy))?.some((other) => distance(other, point) < 0.3)) return false;
      }
    }
    const key = keyOf(x, y);
    const cell = cells.get(key);
    if (cell) cell.push(point);
    else cells.set(key, [point]);
    return true;
  };
}

export function planTacticalPlants(bounds: BoardBounds, exclusions?: (point: Point) => boolean, elevation?: (point: Point) => number):
  { cover: GroundPlant[]; detail: GroundPlant[] } {
  const nearbyEdges = tacticalTerrainEdges(bounds);
  const flowerAt = flowerLookup();
  const cover: Candidate[] = [];
  const detail: Candidate[] = [];
  const scenery: Candidate[] = [];
  const within = (point: Point) => isWithin(point, bounds, -0.3);

  function siteAt(point: Point): PlantSite | undefined {
    if (!within(point) || exclusions?.(point)) return;
    const terrain = landCost(point, { window: worldWindow });
    if (terrain !== 1 && terrain !== 1.5) return;
    const local = nearbyEdges(point);
    if (local.road < 0.58 || local.crossing < 2.6 || (terrain === 1.5 && local.forest > 2.3)) return;
    return { terrain, local };
  }

  function sample(point: Point, random: () => number, detailed: boolean): Candidate | undefined {
    const site = siteAt(point);
    if (!site) return;
    const { terrain, local } = site;
    const [x, y] = point;
    const soil = 0.5 + 0.20 * Math.sin(x * 0.149 + y * 0.065) + 0.22 * Math.cos(y * 0.121 - x * 0.057);
    const border = Boolean(exclusions && random() < 0.26
      && exclusions(offset(point, 1.35, 0, random() * Math.PI * 2)));
    const blossom = flowerAt(point);
    const edgeGrowth = local.water < 3.8 || local.forest < 2.9 || border;
    const density = terrain === 1.5 ? (detailed ? 0.23 : 0.29)
      : (detailed ? 0.35 : 0.59) + pastureAt(point) * 0.35 + (edgeGrowth ? 0.07 : 0) + (blossom && detailed ? 0.15 : 0);
    if (random() > density) return;
    const kind = plantKind(local, soil, border, blossom, detailed, random);
    const angle = random() * Math.PI * 2;
    const bush = kind === 'bramble' || kind === 'shrub';
    let scale = (0.79 + random() * 0.77) * (detailed ? 0.94 : 1.19);
    if (terrain === 1.5) scale *= 0.91;
    if (bush) {
      if (local.road < 1.47 || local.crossing < 4 || local.water < 0.7) return;
      const clearance = 0.78 * scale;
      for (let axis = 0; axis < 4; axis++) {
        const edge = offset(point, clearance, 0, angle + axis * Math.PI / 2);
        if (exclusions?.(edge) || !Number.isFinite(landCost(edge, { window: worldWindow }))) return;
      }
    }
    if (elevation) {
      const variation = Math.max(Math.abs(elevation([x + 0.65, y]) - elevation([x - 0.65, y])),
        Math.abs(elevation([x, y + 0.65]) - elevation([x, y - 0.65])));
      if (bush && variation > 0.36) return;
      if (variation > 0.30) scale *= 0.81;
    }
    const base = local.water < 1.7 ? .111 : .056;
    return { plant: { kind, point, scale, angle, base, seed: Math.floor(random() * 0x7fffffff) }, priority: random() };
  }

  for (let x = Math.floor(bounds.minX / stride); x * stride < bounds.maxX; x++) {
    for (let y = Math.floor(bounds.minY / stride); y * stride < bounds.maxY; y++) {
      const random = randomAt(x, y, 83261);
      const point: Point = [(x + 0.06 + random() * 0.88) * stride, (y + 0.06 + random() * 0.88) * stride];
      const patch = sample(point, random, false);
      if (patch) (random() < .21 ? scenery : cover).push(patch);
      const buds = randomAt(x, y, 33097);
      const second: Point = [(x + 0.05 + buds() * 0.90) * stride, (y + 0.05 + buds() * 0.90) * stride];
      if (patch && distance(second, point) < 0.49) continue;
      const shoot = sample(second, buds, true);
      if (shoot) detail.push(shoot);
    }
  }
  const area = (bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY);
  const claim = plantOccupancy();
  const groundCover = choosePlants(cover, Math.min(935, Math.ceil(area * 0.12))).filter(claim);
  const fineDetail = choosePlants(detail, Math.min(1400, Math.ceil(area * 0.105))).filter(claim);
  const companions: Candidate[] = [];
  for (const { kind, point, seed, scale } of [...groundCover, ...fineDetail]) {
    if (kind === 'bramble' || kind === 'shrub' || kind === 'fern') continue;
    const random = rng(seed ^ 81207);
    const flower = bloomKinds.has(kind);
    const density = flower ? 0.49 : 0.13 + pastureAt(point) * 0.57;
    if (random() > density) continue;
    const sprouts = random() < (flower ? 0.29 : 0.19) ? 2 : 1;
    const direction = random() * Math.PI * 2;
    for (let index = 0; index < sprouts; index += 1) {
      const bearing = direction + index * 1.12;
      const center = offset(point, 0.38 + random() * 0.41, 0, bearing);
      const site = siteAt(center);
      if (!site || site.terrain !== 1 || ((kind === 'reed' || kind === 'rush') && site.local.water > 2.5)) continue;
      const shoot = {
        point: center,
        base: site.local.water < 1.7 ? .111 : .056,
        kind,
        scale: scale * ((flower ? 0.83 : 0.62) + random() * 0.22),
        angle: bearing + random(),
        seed: Math.floor(random() * 0x7fffffff),
      };
      companions.push({ plant: shoot, priority: random() });
    }
  }
  const detailBudget = Math.min(2050, Math.ceil(area * 0.18));
  // Give clumps across the arena the same chance to fill the detail budget.
  companions.sort((a, b) => a.priority - b.priority);
  for (const { plant } of companions) {
    if (fineDetail.length >= detailBudget) break;
    if (claim(plant)) fineDetail.push(plant);
  }
  // The reserved sites passed the same terrain checks as plants. Keep rare finds
  // small and close to old routes, where someone might have passed through.
  const outcrops: GroundPlant[] = [];
  const litter: GroundPlant[] = [];
  const stories: GroundPlant[] = [];
  for (const { plant } of scenery.sort((a, b) => a.priority - b.priority)) {
    const { point, seed, angle } = plant;
    const random = rng(seed ^ 39812);
    const local = nearbyEdges(point);
    if (local.water < 1.91 || local.road < 1.18) continue;
    const pick = random();
    const woodland = local.forest < 4.6;
    const high = elevation && elevation(point) > 2.4;
    const storiesNearRoad = local.road < 4.6;
    let kind: GroundPlant['kind'];
    let batch = litter;
    if (woodland && pick < .32) kind = 'fungi';
    else if (pick < (storiesNearRoad ? .068 : .018)) {
      kind = pick < .01 ? 'bones' : random() < .47 ? 'firepit' : 'shield';
      batch = stories;
    } else if (pick < (storiesNearRoad ? .21 : .072)) kind = 'tracks';
    else if (pick < (high ? .65 : .26)) { kind = 'rocks'; batch = outcrops; }
    else kind = 'gravel';
    if (batch.length >= (batch === outcrops ? 108 : batch === stories ? 9 : 295)) continue;
    const scale = kind === 'rocks' ? (high || woodland ? 1.04 : .69) + random() * .52 : .86 + random() * .34;
    const reach = 1.29 * scale;
    if (local.road < reach || local.water < reach + 1.3
      || exclusions?.(offset(point, reach, 0, angle)) || exclusions?.(offset(point, -reach, 0, angle))) continue;
    if (claim(plant)) batch.push({ ...plant, kind, scale, base: .099 + random() * .009 });
  }
  groundCover.push(...outcrops);
  fineDetail.push(...stories, ...litter);
  for (const bank of planBanks(bounds, nearbyEdges, exclusions)) {
    groundCover.push(...bank.main);
    fineDetail.push(...bank.fine);
  }
  return { cover: groundCover, detail: fineDetail };
}
