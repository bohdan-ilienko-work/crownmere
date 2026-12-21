import { atlas, crossings, landscape, settlementElevationBounds, tributaryWidth, worldCoastlines, worldContinentAt } from '@crownmere/simulation';
import type { Point, SettlementPlan } from '@crownmere/simulation';
import { Surface, color, tint, type BoardBounds } from './geometry';

type Height = (point: Point) => number;
type Bank = { from: Point; to: Point; flat: number; span: number };
type HeightSampler = { height: Height; bounds: BoardBounds };

const coast = { base: '#7E8C63', light: '#A8AE79', low: '#667756', stone: '#8E8973' };
const upland = { base: '#9B9266', light: '#C4B482', low: '#827A53', stone: '#999383' };
const shorelines = [
  ...worldCoastlines.map((ring) => ({ points: [...ring, ring[0]], flat: 2.8, span: 11 })),
  ...atlas.water.tributaries.map(({ centerline }) => ({ points: centerline, flat: tributaryWidth / 2 + 2.5, span: 8.5 })),
  ...landscape.streams.map(({ centerline, width }) => ({ points: centerline, flat: width / 2 + 1.4, span: 7 })),
  ...crossings.map(({ centerline, width }) => ({ points: centerline, flat: width / 2 + 2.5, span: 6 })),
];
const banks = shorelines.flatMap(({ points, flat, span }) =>
  points.slice(1).map((to, i): Bank => ({ from: points[i], to, flat, span })));

const unit = (value: number) => Math.max(0, Math.min(1, value));
const ease = (value: number) => {
  const t = unit(value);
  return t * t * (3 - 2 * t);
};
const limit = (point: Point, bounds: BoardBounds) => Math.max(0,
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

function nearBounds({ from, to, flat, span }: Bank, bounds: BoardBounds) {
  const margin = flat + span;
  return Math.max(from[0], to[0]) + margin >= bounds.minX && Math.min(from[0], to[0]) - margin <= bounds.maxX
    && Math.max(from[1], to[1]) + margin >= bounds.minY && Math.min(from[1], to[1]) - margin <= bounds.maxY;
}

export function tacticalRelief(arena: BoardBounds, settlement?: SettlementPlan): HeightSampler {
  const margin = 24;
  const bounds = {
    minX: arena.minX - margin, minY: arena.minY - margin,
    maxX: arena.maxX + margin, maxY: arena.maxY + margin,
  };
  const hill = settlement && settlementElevationBounds(settlement);
  const villages = atlas.provinces.filter(({ gate }) => limit(gate, bounds) < 14).map(({ gate }) => gate);
  const nearbyBanks = banks.filter((bank) => nearBounds(bank, bounds));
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
  function height(point: Point) {
    const [x, y] = point;
    const edge = 1 - ease(limit(point, arena) / margin);
    if (!edge || !worldContinentAt(point)) return 0;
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
    const broad = noise(x + y * .34, y - x * .26, 34, 33);
    const shape = noise(x, y, 16, 85);
    const fold = noise(x - y * .21, y + x * .14, 8, 151);
    const rise = broad * broad * 4.2 + shape * 1.35 + fold * .48;
    return rise * edge * fortress * open;
  }
  return { height, bounds };
}

export function drawTacticalLand(surface: Surface, relief: HeightSampler) {
  const { bounds, height } = relief;
  const step = Math.max(2.6, Math.sqrt((bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY) / 4900));
  const samples = new Map<number, { point: Point; land: ReturnType<typeof worldContinentAt>; height: number }>();
  function sample(x: number, y: number) {
    const key = x + 4096 * y;
    const found = samples.get(key);
    if (found) return found;
    const point: Point = [x * step + (hash(x, y, 23) - .5) * step * .50,
      y * step + (hash(x, y, 47) - .5) * step * .50];
    const value = { point, land: worldContinentAt(point), height: height(point) };
    samples.set(key, value);
    return value;
  }
  for (let x = Math.floor(bounds.minX / step); x * step < bounds.maxX; x++) {
    for (let y = Math.floor(bounds.minY / step); y * step < bounds.maxY; y++) {
      const points = [sample(x, y), sample(x + 1, y), sample(x + 1, y + 1), sample(x, y + 1)];
      const patches = hash(x, y, 78) > .5 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 3], [1, 2, 3]];
      for (const [ia, ib, ic] of patches) {
        const a = points[ia];
        const b = points[ib];
        const c = points[ic];
        if (!a.land || a.land !== b.land || a.land !== c.land) continue;
        const px = (a.point[0] + b.point[0] + c.point[0]) / 3;
        const py = (a.point[1] + b.point[1] + c.point[1]) / 3;
        const themes = a.land.id === 'east' || a.land.id === 'amber' ? upland : coast;
        const average = (a.height + b.height + c.height) / 3;
        const dx = b.point[0] - a.point[0];
        const dy = b.point[1] - a.point[1];
        const ex = c.point[0] - a.point[0];
        const ey = c.point[1] - a.point[1];
        const determinant = dx * ey - dy * ex;
        const slopeX = ((b.height - a.height) * ey - (c.height - a.height) * dy) / determinant;
        const slopeY = ((c.height - a.height) * dx - (b.height - a.height) * ex) / determinant;
        const grade = Math.hypot(slopeX, slopeY);
        // Broad changes in soil colour read at camera fit. Closely related facet shades read on zoom.
        const meadow = ease(noise(px, py, 19, 201));
        const light = (.13 + meadow * .49) * (.66 + unit(average / 4) * .34);
        const cool = .33 * (1 - ease(average / 2.8)) * (1 - meadow);
        const stone = Math.min(.38, Math.max(0, (grade - .16) * 1.4));
        const shaded = color(themes.base).scale(1 - light - cool)
          .add(color(themes.light).scale(light)).add(color(themes.low).scale(cool));
        const pigment = shaded.scale(1 - stone).add(color(themes.stone).scale(stone));
        const sun = Math.max(-.17, Math.min(.16, slopeX * .36 + slopeY * .48));
        const variation = (hash(x, y, 12 + ia + ib) - .5) * .034;
        const vertex = ({ point }: typeof a) => [point[0], point[1], .026] as const;
        surface.triangle(vertex(a), vertex(b), vertex(c), tint(pigment, 1 + sun + variation));
      }
    }
  }
}
