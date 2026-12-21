import { crossingOutline, crossings, type Point, type SettlementPlan } from '@crownmere/simulation';
import { distance, offset, tint, type Surface } from './geometry';

export type PavementCut = (ring: readonly Point[]) => readonly (readonly Point[])[];
type Footprint = { ring: readonly Point[]; left: number; top: number; right: number; bottom: number };
type SettlementPaving = { cut: PavementCut; draw: (surface: Surface) => void };

const cellSize = 6;
export const settlementRoadHeight = 0.181;
const epsilon = 1e-7;
const pavingByPlan = new WeakMap<SettlementPlan, SettlementPaving>();

function shape(ring: readonly Point[]): Footprint {
  return { ring, left: Math.min(...ring.map(([x]) => x)), right: Math.max(...ring.map(([x]) => x)),
    top: Math.min(...ring.map(([, y]) => y)), bottom: Math.max(...ring.map(([, y]) => y)) };
}

function area(ring: readonly Point[]) {
  const [base] = ring;
  let total = 0;
  for (let index = 2; index < ring.length; index += 1) {
    const [x, y] = ring[index - 1];
    const [a, b] = ring[index];
    total += (x - base[0]) * (b - base[1]) - (y - base[1]) * (a - base[0]);
  }
  return total;
}

function subtract(ring: readonly Point[], clip: readonly Point[]): readonly (readonly Point[])[] {
  const pieces: Point[][] = [];
  let remainder = ring;
  for (let edge = 0; edge < clip.length && remainder.length >= 3; edge += 1) {
    const [a, b] = [clip[edge], clip[(edge + 1) % clip.length]];
    const side = ([x, y]: Point) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    const inner: Point[] = [];
    const outer: Point[] = [];
    let before = remainder[remainder.length - 1];
    let prior = side(before);
    for (const point of remainder) {
      const current = side(point);
      if ((prior >= 0) !== (current >= 0)) {
        const weight = prior / (prior - current);
        const crossing: Point = [before[0] + (point[0] - before[0]) * weight, before[1] + (point[1] - before[1]) * weight];
        inner.push(crossing);
        outer.push(crossing);
      }
      (current >= 0 ? inner : outer).push(point);
      before = point;
      prior = current;
    }
    if (outer.length >= 3 && Math.abs(area(outer)) > epsilon) pieces.push(outer);
    remainder = inner;
  }
  return pieces;
}

class PavementFootprints {
  private readonly cells = new Map<number, Footprint[]>();

  private *keys({ left, right, top, bottom }: Footprint) {
    for (let x = Math.floor(left / cellSize); x <= Math.floor(right / cellSize); x += 1) {
      for (let y = Math.floor(top / cellSize); y <= Math.floor(bottom / cellSize); y += 1) yield x + 4096 * y;
    }
  }

  add(ring: readonly Point[]) {
    const footprint = shape(ring);
    for (const key of this.keys(footprint)) {
      const stored = this.cells.get(key);
      if (stored) stored.push(footprint);
      else this.cells.set(key, [footprint]);
    }
  }

  cut: PavementCut = (ring) => {
    const footprint = shape(ring);
    const overlaps = new Set<Footprint>();
    for (const key of this.keys(footprint)) for (const candidate of this.cells.get(key) ?? []) {
      if (candidate.left < footprint.right - epsilon && candidate.right > footprint.left + epsilon
        && candidate.top < footprint.bottom - epsilon && candidate.bottom > footprint.top + epsilon) overlaps.add(candidate);
    }
    let pieces: readonly (readonly Point[])[] = [ring];
    for (const overlap of overlaps) {
      pieces = pieces.flatMap((piece) => subtract(piece, overlap.ring));
      if (!pieces.length) break;
    }
    return pieces;
  };
}

export function settlementPaving(plan: SettlementPlan): SettlementPaving {
  const cached = pavingByPlan.get(plan);
  if (cached) return cached;
  const gates = plan.siege?.entries.filter(({ kind }) => kind === 'gate') ?? [];
  const outerGate = gates.find(({ id }) => id === 'gate-front');
  const wardSquare = gates.find(({ id }) => id === 'gate-inner-front')?.outside;
  // The paths that flank the avenue reserve space in the ward layout. Leave this
  // space open and pave the avenue itself, including in stored settlement plans.
  const streets = outerGate && wardSquare ? plan.lanes.filter(({ centerline, width }) =>
    width !== 1.6 || centerline.length !== 4
    || distance(centerline[0], outerGate.inside) > 0.8
    || distance(centerline[3], wardSquare) > 0.05) : plan.lanes;
  const approaches = gates.flatMap(({ id, approach, outside, position, inside, openingWidth }) => {
    const threshold = { centerline: [outside, position, inside], width: openingWidth * 0.79 };
    if (id === 'gate-inner-front') return [threshold];
    if (id === 'gate-front') return [{ ...threshold, centerline: [...approach, position, inside] }];
    return [threshold, { centerline: approach, width: 1.15 }];
  });
  const lanes = [...streets, ...approaches].sort((a, b) => b.width - a.width);
  const covered = new PavementFootprints();
  for (const crossing of crossings) if (distance(plan.gate, crossing.center) < 120) {
    const outline = crossingOutline(crossing);
    covered.add(area(outline) > 0 ? outline : [...outline].reverse());
  }
  const pieces: { ring: readonly Point[]; shade: string; tone: number }[] = [];
  const fill = (ring: readonly Point[], shade: string, tone = 1) => {
    for (const piece of covered.cut(ring)) pieces.push({ ring: piece, shade, tone });
  };
  for (const { centerline, width } of lanes) {
    const stone = width > 1.28;
    const center = stone ? '#C7B38F' : '#B19A75';
    const ballast = stone ? '#B5A07D' : '#A08965';
    for (let index = 1; index < centerline.length; index += 1) {
      const [from, to] = [centerline[index - 1], centerline[index]];
      const length = distance(from, to);
      if (length <= 0.01) continue;
      const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
      const at = (x: number, y: number) => offset(from, x, y * width, angle);
      const band = (start: number, end: number, left: number, right: number) =>
        [at(start, left), at(end, left), at(end, right), at(start, right)];
      const courses = Math.max(1, Math.ceil(length / 0.77));
      for (let row = 0; row < courses; row += 1) {
        const start = row * length / courses;
        const end = (row + 1) * length / courses;
        const joint = row % 2 ? [-0.5, -0.47, -0.16, 0.14, 0.47, 0.5] : [-0.5, -0.47, -0.12, 0.20, 0.47, 0.5];
        for (let tile = 1; tile < joint.length; tile += 1) {
          const margin = tile === 1 || tile === joint.length - 1;
          const tone = margin ? 1 : 0.965 + ((row * 3 + tile * 5 + index * 2) % 7) * (stone ? 0.011 : 0.008);
          fill(band(start, end, joint[tile - 1], joint[tile]), margin ? ballast : center, tone);
        }
      }
      covered.add(band(0, length, -0.5, 0.5));
    }
    for (const point of centerline) {
      const turn = Array.from({ length: 8 }, (_, index) => offset(point, width * 0.47, 0, index * Math.PI / 4));
      fill(turn, center, 0.98);
      covered.add(turn);
    }
  }
  const paving: SettlementPaving = {
    cut: covered.cut,
    draw(surface: Surface) {
      for (const { ring, shade, tone } of pieces) surface.polygon(ring, settlementRoadHeight, tint(shade, tone));
    },
  };
  pavingByPlan.set(plan, paving);
  return paving;
}
