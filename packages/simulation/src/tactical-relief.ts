import { atlas, crossings, landscape, landCost, tributaryWidth, worldCoastlines, worldContinentAt } from './atlas';
import type { Point } from './atlas';

type Bank = { from: Point; to: Point; flat: number; span: number };
export interface TacticalReliefBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
export interface TacticalRelief {
  height: (point: Point) => number;
  bounds: TacticalReliefBounds;
}

const shorelines = [
  ...worldCoastlines.map((ring) => ({ points: [...ring, ring[0]], flat: 2.8, span: 11 })),
  ...atlas.water.tributaries.map(({ centerline }) => ({ points: centerline, flat: tributaryWidth / 2 + 2.5, span: 8.5 })),
  ...landscape.streams.map(({ centerline, width }) => ({ points: centerline, flat: width / 2 + 1.4, span: 7 })),
  ...crossings.map(({ centerline, width }) => ({ points: centerline, flat: width / 2 + 2.5, span: 6 })),
];
const banks = shorelines.flatMap(({ points, flat, span }) =>
  points.slice(1).map((to, i): Bank => ({ from: points[i], to, flat, span })));
const bridgeApproaches = crossings.filter(({ kind }) => kind === 'bridge').map(({ center, centerline: [a, b], width }): Bank => {
  const scale = 23 / Math.hypot(a[0] - center[0], a[1] - center[1]);
  // Keep the staging and dispersal area on both banks level as well as the deck.
  return {
    from: [center[0] + (a[0] - center[0]) * scale, center[1] + (a[1] - center[1]) * scale],
    to: [center[0] + (b[0] - center[0]) * scale, center[1] + (b[1] - center[1]) * scale],
    flat: width / 2 + 5.5, span: 12,
  };
});

const unit = (value: number) => Math.max(0, Math.min(1, value));
const ease = (value: number) => {
  const t = unit(value);
  return t * t * (3 - 2 * t);
};
const limit = (point: Point, bounds: TacticalReliefBounds) => Math.max(0,
  bounds.minX - point[0], point[0] - bounds.maxX, bounds.minY - point[1], point[1] - bounds.maxY);

function hash(x: number, y: number, salt: number) {
  let value = Math.imul(x + salt, 374761393) + Math.imul(y - salt, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function noise(x: number, y: number, span: number, salt: number) {
  const cellX = Math.floor(x / span);
  const cellY = Math.floor(y / span);
  const east = ease(x / span - cellX);
  const south = ease(y / span - cellY);
  const northEdge = hash(cellX, cellY, salt) * (1 - east) + hash(cellX + 1, cellY, salt) * east;
  const southEdge = hash(cellX, cellY + 1, salt) * (1 - east) + hash(cellX + 1, cellY + 1, salt) * east;
  return northEdge * (1 - south) + southEdge * south;
}

function bankDistance([x, y]: Point, { from, to }: Bank) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const denominator = dx * dx + dy * dy;
  const t = denominator ? unit(((x - from[0]) * dx + (y - from[1]) * dy) / denominator) : 0;
  return Math.hypot(x - (from[0] + t * dx), y - (from[1] + t * dy));
}

function nearBounds({ from, to, flat, span }: Bank, bounds: TacticalReliefBounds) {
  const margin = flat + span;
  return Math.max(from[0], to[0]) + margin >= bounds.minX && Math.min(from[0], to[0]) - margin <= bounds.maxX
    && Math.max(from[1], to[1]) + margin >= bounds.minY && Math.min(from[1], to[1]) - margin <= bounds.maxY;
}

type Knoll = {
  center: Point;
  rise: number;
  long: number;
  short: number;
  east: number;
  north: number;
};

function battlefieldLandform(arena: TacticalReliefBounds, clearance: (point: Point) => number) {
  const width = arena.maxX - arena.minX;
  const length = arena.maxY - arena.minY;
  const seedX = Math.round(arena.minX + width / 2);
  const seedY = Math.round(arena.minY + length / 2);
  const seed = (salt: number) => hash(seedX, seedY, salt);
  const ridge = seed(253) > .52;
  const primaryAngle = seed(17) * Math.PI;
  const candidates: { point: Point; score: number }[] = [];
  for (let column = 0; column < 5; column++) {
    for (let row = 0; row < 4; row++) {
      const salt = 70 + row * 17 + column * 23;
      const point: Point = [arena.minX + width * (.14 + column * .18) + (seed(salt) - .5) * 11,
        arena.minY + length * (.17 + row * .22) + (seed(salt + 1) - .5) * 11];
      // Check the whole crest, leaving room for a formation and an artillery crew.
      const crest: Point[] = [point, [point[0] + 4, point[1]], [point[0] - 4, point[1]],
        [point[0], point[1] + 4], [point[0], point[1] - 4]];
      if (crest.every((sample) => clearance(sample) > .88 && Number.isFinite(landCost(sample)))) {
        candidates.push({ point, score: seed(salt + 2) + (landCost(point) === 1 ? .40 : 0) });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const knolls: Knoll[] = [];
  for (const { point } of candidates) {
    const index = knolls.length;
    if (knolls.some(({ center }) => Math.hypot(center[0] - point[0], center[1] - point[1]) < 32)) continue;
    const angle = primaryAngle + (seed(290 + index) - .5) * (ridge ? 0.68 : 2);
    knolls.push({ center: point, rise: (index === 0 ? 5.9 : 4.25) + seed(420 + index) * 1.65,
      long: (ridge ? 30 : 22) + seed(350 + index) * 8, short: 15 + seed(380 + index) * 6,
      east: Math.cos(angle), north: Math.sin(angle) });
    if (knolls.length === (ridge ? 3 : 4)) break;
  }
  return ([x, y]: Point) => {
    const rolling = noise(x + y * .34, y - x * .26, 34, 33);
    const hollow = noise(x, y, 22, 85);
    let crest = 0;
    for (const { center, rise, long, short, east, north } of knolls) {
      const dx = x - center[0], dy = y - center[1];
      if (Math.abs(dx) > long || Math.abs(dy) > long) continue;
      const a = (dx * east + dy * north) / long;
      const b = (dy * east - dx * north) / short;
      const contour = Math.hypot(a, b + (a * a) * .27);
      crest = Math.max(crest, rise * (1 - ease((contour - .16) / .86)));
    }
    // Broad folds leave low ground between the hills without filling it with pointed bumps.
    return .18 + 1.9 * rolling * rolling + .55 * hollow + crest;
  };
}

const reliefCache = new Map<string, TacticalRelief>();

export function createTacticalRelief(arena: TacticalReliefBounds, reserved?: TacticalReliefBounds, varied = false): TacticalRelief {
  const coordinates = ({ minX, minY, maxX, maxY }: TacticalReliefBounds) => [minX, minY, maxX, maxY];
  const key = [varied, ...coordinates(arena), ...(reserved ? coordinates(reserved) : [])].join('/');
  const cached = reliefCache.get(key);
  if (cached) return cached;
  const relief = buildRelief(arena, reserved, varied);
  if (reliefCache.size >= 24) reliefCache.delete(reliefCache.keys().next().value!);
  reliefCache.set(key, relief);
  return relief;
}

function buildRelief(arena: TacticalReliefBounds, hill: TacticalReliefBounds | undefined, varied: boolean): TacticalRelief {
  const margin = 24;
  const bounds = {
    minX: arena.minX - margin, minY: arena.minY - margin,
    maxX: arena.maxX + margin, maxY: arena.maxY + margin,
  };
  const villages = atlas.provinces.filter(({ gate }) => limit(gate, bounds) < 14).map(({ gate }) => gate);
  const nearbyBanks = (varied ? [...banks, ...bridgeApproaches] : banks).filter((bank) => nearBounds(bank, bounds));
  const tileSize = 12;
  const riverTiles = new Map<number, Bank[]>();
  const tileId = (x: number, y: number) => x + 2048 * y;
  for (const bank of nearbyBanks) {
    const pad = bank.flat + bank.span;
    for (let x = Math.floor((Math.min(bank.from[0], bank.to[0]) - pad) / tileSize);
      x <= Math.floor((Math.max(bank.from[0], bank.to[0]) + pad) / tileSize); x++) {
      for (let y = Math.floor((Math.min(bank.from[1], bank.to[1]) - pad) / tileSize);
        y <= Math.floor((Math.max(bank.from[1], bank.to[1]) + pad) / tileSize); y++) {
        const key = tileId(x, y);
        const tile = riverTiles.get(key);
        if (tile) tile.push(bank);
        else riverTiles.set(key, [bank]);
      }
    }
  }
  function clearance(point: Point) {
    const [x, y] = point;
    const fortress = hill ? ease(limit(point, hill) / 12) : 1;
    if (!fortress) return 0;
    let open = 1;
    for (const gate of villages) {
      const offset = Math.hypot(gate[0] - x, gate[1] - y);
      open = Math.min(open, ease((offset - 5.5) / 7.5));
    }
    for (const bank of riverTiles.get(tileId(Math.floor(x / tileSize), Math.floor(y / tileSize))) ?? []) {
      open = Math.min(open, ease((bankDistance(point, bank) - bank.flat) / bank.span));
      if (!open) return 0;
    }
    return fortress * open;
  }
  const landform = varied ? battlefieldLandform(arena, clearance) : undefined;
  function height(point: Point) {
    const [x, y] = point;
    const edge = 1 - ease(limit(point, arena) / margin);
    if (!edge || !worldContinentAt(point)) return 0;
    const open = clearance(point);
    if (!open) return 0;
    if (landform) return edge * open * landform(point);
    const broad = noise(x + y * .34, y - x * .26, 34, 33);
    const shape = noise(x, y, 16, 85);
    const fold = noise(x - y * .21, y + x * .14, 8, 151);
    const rise = broad * broad * 4.2 + shape * 1.35 + fold * .48;
    return rise * edge * open;
  }
  return { height, bounds };
}
