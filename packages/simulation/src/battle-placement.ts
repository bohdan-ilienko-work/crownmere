import type { Point } from './atlas';

const DIAGONAL = Math.SQRT1_2;
const DISK_EDGES: readonly Point[] = [
  [1, 0], [DIAGONAL, DIAGONAL], [0, 1], [-DIAGONAL, DIAGONAL],
  [-1, 0], [-DIAGONAL, -DIAGONAL], [0, -1], [DIAGONAL, -DIAGONAL],
];

export function footprintFits(center: Point, radius: number, passable: (point: Point) => boolean): boolean {
  return passable(center) && DISK_EDGES.every(([x, z]) => passable([center[0] + x * radius, center[1] + z * radius]));
}

export function footprintLineFits(from: Point, to: Point, fits: (point: Point) => boolean): boolean {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const samples = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 1.5));
  for (let index = 0; index <= samples; index++) {
    if (!fits([from[0] + dx * index / samples, from[1] + dz * index / samples])) return false;
  }
  return true;
}

export function* nearbyBattlePoints(center: Point, spacing: number): Generator<Point> {
  yield center;
  for (let ring = 1; ring <= 4; ring++) {
    const radius = ring * spacing;
    const points = ring * 6;
    for (let index = 0; index < points; index++) {
      const angle = index * 2 * Math.PI / points;
      yield [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
    }
  }
}
