import type { Point } from '@crownmere/simulation';
import { distance, offset, tint, type Surface } from './geometry';

export type WallWalk = { inside: number; depth: number };

export const palisadeFinish = {
  wall: '#96673E', course: '#624129', crown: '#D5A36B', post: '#805634', finial: '#AC774B',
  gate: '#81562F', strap: '#493E37', stile: '#AB7949',
};

export const timberFinish = {
  wall: '#7D4A31', course: '#55362A', crown: '#B67C51', post: '#5D3829', finial: '#5F4650',
  gate: '#73503C', strap: '#4C4239', stile: '#A47756',
};

export type WallFinish = typeof palisadeFinish;

const logs = ['#9E7046', '#825636', '#AE8051', '#90603C', '#B18457'];
const planks = ['#A66E46', '#8F5938', '#BB8153', '#98623E'];

export function pointedPalisade(surface: Surface, start: Point, end: Point, height: number, walk?: WallWalk, miniature = false) {
  const length = distance(start, end);
  if (length <= 0.02) return;
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const inside = walk?.inside ?? 1;
  const at = (along: number, lateral = 0) => offset(start, along, lateral, angle);
  const middle = at(length / 2);
  const logsPerSpan = Math.max(1, Math.ceil(length / (miniature ? 0.66 : 0.40)));
  const spacing = length / logsPerSpan;
  for (let index = 0; index < logsPerSpan; index++) {
    const seed = Math.floor(start[0] * 11 + start[1] * 19) + index * 7;
    const stagger = ((seed % 5 + 5) % 5 - 2) * 0.017;
    const pin = at((index + 0.5) * spacing, stagger);
    const radius = Math.max(0.13, Math.min(0.33, spacing * 0.62));
    const shoulder = height * (0.79 + (((seed % 7) + 7) % 7) * 0.012);
    const grain = logs[(seed % logs.length + logs.length) % logs.length];
    if (miniature) surface.box(pin, spacing * 0.96, radius * 1.77, 0.035, shoulder, grain, angle);
    else surface.tower(pin, 0.055, shoulder, radius * 1.08, radius * 0.83, grain, 6);
    surface.tower(pin, shoulder, height + stagger * 2.4, radius * 0.84, 0, tint(grain, 1.21), miniature ? 4 : 5);
  }
  surface.box(middle, length, 0.29, 0.055, height * 0.51, palisadeFinish.course, angle);
  const rail = at(length / 2, inside * 0.23);
  surface.box(rail, length, 0.15, height * 0.43, height * 0.50, '#62422C', angle);
  surface.box(rail, length, 0.13, height * 0.64, height * 0.71, '#62422C', angle);
  if (walk) woodenWallWalk(surface, start, end, height, walk, palisadeFinish, false);
}

export function timberCurtain(surface: Surface, start: Point, end: Point, height: number, walk?: WallWalk, miniature = false) {
  const length = distance(start, end);
  if (length <= 0.02) return;
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const at = (along: number, lateral = 0) => offset(start, along, lateral, angle);
  const center = at(length / 2);
  const bottom = height * 0.12;
  const parapet = height * 0.78;
  surface.box(center, length, 0.69, 0.052, bottom, '#817662', angle);
  surface.box(center, length, 0.51, bottom, parapet, timberFinish.course, angle);
  const courses = miniature ? 4 : Math.max(6, Math.floor(height / 0.25));
  const courseHeight = (parapet - bottom) / courses;
  for (let index = 0; index < courses; index++) {
    const base = bottom + index * courseHeight;
    surface.box(center, length, index % 2 ? 0.57 : 0.61, base + 0.021, base + courseHeight, planks[index % planks.length], angle);
  }
  const inside = walk?.inside ?? 1;
  const midpoints = Math.max(1, Math.floor(length / (miniature ? 1.60 : 1.34)));
  for (let index = 0; index < midpoints; index++) {
    const along = (index + 0.5) * length / midpoints;
    surface.box(at(along), 0.22, 0.76, bottom, height, timberFinish.post, angle);
    surface.box(at(along, inside * -0.22), length / midpoints * 0.8, 0.17, parapet, height - 0.07,
      index % 2 ? '#9D6943' : '#895536', angle);
  }
  surface.box(at(length / 2, -inside * 0.25), length, 0.33, height - 0.12, height + 0.10, '#BC8352', angle);
  if (walk) woodenWallWalk(surface, start, end, height, walk, timberFinish, true);
}

function woodenWallWalk(surface: Surface, start: Point, end: Point, height: number, { inside, depth }: WallWalk,
  finish: WallFinish, gallery: boolean) {
  const length = distance(start, end);
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const at = (x: number, y: number) => offset(start, x, y * inside, angle);
  const span = Math.max(1, Math.ceil(length / 1.08));
  const brim = depth - 0.10;
  const plankWidth = length / span;
  surface.box(at(length / 2, depth / 2 - 0.06), length, depth, height - 0.22, height - 0.045, finish.course, angle);
  for (let index = 0; index < span; index++) {
    const x = (index + 0.5) * plankWidth;
    surface.box(at(x, depth / 2 - 0.06), plankWidth * 0.97, depth, height - 0.045, height, planks[index % planks.length], angle);
    if (index % 2) continue;
    const post = at(x, brim);
    surface.box(post, 0.125, 0.15, height - 0.34, height + 0.52, finish.post, angle);
    const v = (along: number, lateral: number, y: number) => [...at(along, lateral), y] as const;
    const base = Math.max(0.12, height - (gallery ? 0.92 : 0.63));
    surface.quad(v(x - 0.07, 0.13, base), v(x + 0.07, 0.13, base), v(x + 0.07, brim, height - 0.2),
      v(x - 0.07, brim, height - 0.2), tint(finish.post, 1.08));
  }
  surface.box(at(length / 2, brim), length, 0.11, height + 0.42, height + 0.53, finish.crown, angle);
}

export function timberRoof(surface: Surface, center: Point, width: number, depth: number, eaves: number, ridge: number,
  shade: string, angle: number) {
  const v = (x: number, y: number, z: number) => [...offset(center, x, y, angle), z] as const;
  for (const direction of [-1, 1]) {
    const flare = depth / 2 * direction;
    for (let strip = 0; strip < 4; strip++) {
      const a = width * (strip / 4 - 0.5);
      const b = a + width / 4;
      surface.quad(v(a, flare, eaves), v(b, flare, eaves), v(b, 0, ridge), v(a, 0, ridge),
        tint(shade, (direction === 1 ? 1.11 : 0.88) * (strip % 2 ? 0.92 : 1.04)));
    }
    const edge = width / 2 * direction;
    surface.triangle(v(edge, -depth / 2, eaves), v(edge, depth / 2, eaves), v(edge, 0, ridge), '#55382C');
  }
  surface.box(center, width, 0.11, ridge - 0.04, ridge + 0.09, '#6F4A38', angle);
}

export function woodenWatchtower(surface: Surface, center: Point, radius: number, height: number, timber: boolean, angle = 0) {
  const finish = timber ? timberFinish : palisadeFinish;
  const base = radius * 1.05;
  const deck = radius * 1.51;
  const lookout = height * 0.46;
  const at = (x: number, y: number) => offset(center, x, y, angle);
  surface.box(center, base, base, 0.05, height * 0.115, timber ? '#827763' : '#76593D', angle);
  surface.box(center, base, base, height * 0.115, lookout, finish.wall, angle);
  for (let level = 1; level < 4; level++) {
    const y = height * (0.125 + level * 0.077);
    surface.box(center, base * 1.10, base * 1.10, y, y + 0.09, finish.course, angle);
  }
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    const pin = at(x * deck * 0.42, y * deck * 0.42);
    surface.box(pin, radius * 0.19, radius * 0.19, lookout - 0.34, height * 0.83, finish.post, angle);
  }
  surface.box(center, deck, deck, lookout - 0.19, lookout, finish.crown, angle);
  for (const side of [-1, 1]) {
    surface.box(at(0, deck * 0.459 * side), deck, 0.092, lookout, height * 0.62, finish.wall, angle);
    surface.box(at(deck * 0.459 * side, 0), 0.092, deck, lookout, height * 0.62, finish.wall, angle);
  }
  if (timber) surface.box(center, base * 0.82, base * 0.82, lookout, height * 0.79, '#895738', angle);
  timberRoof(surface, center, deck * 1.08, deck * 1.08, height * 0.80, height, timber ? '#63504C' : '#946445', angle);
}
