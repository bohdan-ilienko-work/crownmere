import type { Point } from './atlas';

export interface RiverMouthChannel {
  centerline: readonly Point[];
  widths: readonly number[];
  ring: readonly Point[];
}

export interface RiverMouth {
  riverId: string;
  kind: 'estuary' | 'delta';
  inlet: Point;
  coast: Point;
  channels: readonly RiverMouthChannel[];
}

const mouths: Record<string, { width: number; seaward: readonly Point[] }> = {
  S1: { width: 7.6, seaward: [[418, 167]] },
  S2: { width: 7.0, seaward: [[768.5, 374.5], [758, 370]] },
  S3: { width: 8.2, seaward: [[787, 489]] },
  S4: { width: 6.8, seaward: [[646, 505.5]] },
  S5: { width: 7.8, seaward: [[210, 284]] },
  S6: { width: 7.2, seaward: [[265, 186]] },
};

function along(a: Point, b: Point, fraction: number): Point {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

function mouthChannel(centerline: readonly Point[], widths: readonly number[]): RiverMouthChannel {
  const left: Point[] = [];
  const right: Point[] = [];
  for (const [index, [x, z]] of centerline.entries()) {
    const before = centerline[Math.max(0, index - 1)];
    const after = centerline[Math.min(index + 1, centerline.length - 1)];
    const [dx, dz] = [after[0] - before[0], after[1] - before[1]];
    const scale = widths[index] / (2 * Math.hypot(dx, dz));
    left.push([x - dz * scale, z + dx * scale]);
    right.push([x + dz * scale, z - dx * scale]);
  }
  return { centerline, widths, ring: [...left, ...right.reverse()] };
}

export function buildRiverMouths(rivers: readonly { id: string; centerline: readonly Point[] }[], width: number): RiverMouth[] {
  return rivers.map(({ id, centerline }) => {
    const inlet = centerline.at(-2)!;
    const coast = centerline.at(-1)!;
    const { width: widest, seaward } = mouths[id];
    const opening = along(inlet, coast, Math.max(0.35, 1 - 11 / Math.hypot(coast[0] - inlet[0], coast[1] - inlet[1])));
    const estuary = mouthChannel([inlet, opening, coast, ...seaward],
      [width, width * 1.08, widest, ...seaward.map((_, index) => widest * (1 - 0.15 * (index + 1) / seaward.length))]);
    if (id !== 'S4') return { riverId: id, kind: 'estuary', inlet, coast, channels: [estuary] };
    const distributary = mouthChannel([along(inlet, coast, 0.28), [674, 527], [671, 516.8], [672.6, 505]], [1.8, 2.4, 3.8, 3.35]);
    return { riverId: id, kind: 'delta', inlet, coast, channels: [estuary, distributary] };
  });
}
