import type { Point } from './atlas';
import { ringContains, ringDistance } from './settlement-fortifications';
import { bastionOutline, boxOf, boxesOverlap, inFootprint, outlinesCross, rectangle, sampleFootprint } from './settlement-plan-geometry';
import type { Box } from './settlement-plan-geometry';
import type { SettlementBastion, SettlementBuilding } from './settlement-plan-model';
import type { fortifiedSite } from './settlement-plan-site';

interface MusterGroundInput {
  site: ReturnType<typeof fortifiedSite>;
  buildings: readonly SettlementBuilding[];
  bastions: readonly SettlementBastion[];
  buildable(point: Point): boolean;
  musterGrounds: Point[][];
  musterReservations: Box[];
}

export function reserveMusterGrounds({ site, buildings, bastions, buildable, musterGrounds, musterReservations }: MusterGroundInput) {
  const { at, court, courtDepth, courtWidth, enclosure, expanded, imperial, level, outer } = site;
  const footprint = 5.2;
  const half = footprint / 2;
  const curtain = outer ?? court;
  const goal = expanded ? 10 + Math.floor(courtWidth * courtDepth / 460)
    : Math.min(10, 4 + Math.floor(level * 0.65) + Number(imperial));
  const physicalObstacles = [...buildings.map(({ footprint: outline }) => outline),
    ...bastions.map(({ position, radius }) => bastionOutline(position, radius + 0.26))]
    .map((outline) => ({ outline, bounds: boxOf(outline) }));
  const candidate = (across: number, inward: number) => {
    const bounds = { minX: across - half, maxX: across + half, minY: inward - half, maxY: inward + half };
    const ring = rectangle(at, across, inward, footprint, footprint);
    const verge = rectangle(at, across, inward, footprint + 0.27, footprint + 0.27);
    if (!ring.every((point) => ringContains(point, curtain) && ringDistance(point, curtain) >= 0.65)
      || outlinesCross(ring, curtain)) return undefined;
    if (enclosure && (outlinesCross(verge, enclosure)
      || ringContains(verge[0], enclosure) !== ringContains(at(across, inward), enclosure))) return undefined;
    const vergeBounds = boxOf(verge);
    if (physicalObstacles.some(({ outline, bounds: other }) => boxesOverlap(vergeBounds, other)
      && (outlinesCross(verge, outline) || outline.some((point) => inFootprint(point, verge))
        || verge.some((point) => inFootprint(point, outline))))) return undefined;
    if (!sampleFootprint(at, across, inward, footprint, footprint, buildable)) return undefined;
    return { bounds, ring };
  };
  const spacing = 5.62;
  let best: NonNullable<ReturnType<typeof candidate>>[] = [];
  const layouts: Point[] = [0, spacing / 2, spacing * 0.24, -spacing * 0.24]
    .flatMap((lateral) => [0, 1.15, 2.6].map((depth): Point => [lateral, depth]));
  for (const [lateral, depth] of layouts) {
    const grid: Point[] = [];
    const columns = Math.ceil(courtWidth / spacing / 2);
    for (let column = -columns; column <= columns; column += 1) {
      for (let inward = 3.42 + depth; inward + half < courtDepth - 0.68; inward += spacing) {
        grid.push([lateral + column * spacing, inward]);
      }
    }
    grid.sort((a, b) => Math.abs(a[0]) - Math.abs(b[0]) || a[1] - b[1]);
    const subset = grid.flatMap(([across, inward]) => {
      const found = candidate(across, inward);
      return found ? [found] : [];
    });
    if (subset.length > best.length) best = subset;
    if (best.length >= goal) break;
  }
  for (const { bounds, ring } of best.slice(0, goal)) {
    musterReservations.push(bounds);
    musterGrounds.push(ring);
  }
}
