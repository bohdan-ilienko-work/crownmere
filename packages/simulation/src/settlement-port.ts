import { atlas, battleWindow, findTerrainRoute, landCost, portLandingPoint, waterCost } from './atlas';
import type { Point, Province } from './atlas';
import { cityPortCondition, cityPortLevel } from './realm-development';
import type { RealmCity } from './realm-model';
import { ringContains, ringDistance, wallSegmentDistance } from './settlement-fortifications';
import type { SettlementLane } from './settlement-plan';

export interface SettlementPort {
  center: Point;
  dock: Point;
  shore: Point;
  angle: number;
  level: number;
  condition: number;
  obstacles: readonly (readonly Point[])[];
  boats: readonly Point[];
  lane?: SettlementLane;
}

export function planSettlementPort(place: Province, city: Pick<RealmCity, 'id' | 'development'>,
  court: readonly Point[], tacticalGate: Point): SettlementPort | undefined {
  const { dock } = place;
  if (!dock) return;
  const shore = portLandingPoint(place);
  if (!shore) return;
  const level = cityPortLevel(city);
  const angle = Math.atan2(dock[1] - shore[1], dock[0] - shore[0]);
  const c = Math.cos(angle), s = Math.sin(angle);
  const at = (out: number, along: number): Point =>
    [shore[0] + c * out - s * along, shore[1] + s * out + c * along];
  const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const length = distance(shore, dock);
  const window = battleWindow(place.gate);
  const roads = atlas.roads.filter(({ centerline }) => centerline.some((p) => distance(p, shore) < 40));
  const obstacles: Point[][] = [];
  const clear = (p: Point) => Number.isFinite(landCost(p, { window })) && !ringContains(p, court) && ringDistance(p, court) > 2.6
    && roads.every(({ width, centerline }) => centerline.every((b, i) => !i ||
      wallSegmentDistance(p, centerline[i - 1], b) > width / 2 + 0.6));
  // Leave the actual landing open. Fit sheds into the dry bank, never through
  // a curtain, a river or the approach used by disembarking armies.
  for (const [out, along, depth, width] of [[-1.6, 3.6, 2.6, 3.85], [-2.3, -4.1, 3.2, 4.3],
    [-2.65, 8.3, 3.7, 4.2], [-3.6, -9, 2.45, 3.4], [-4.7, 3.2, 2.4, 3.3]]) {
    if (obstacles.length >= level + Number(level === 3)) break;
    const ring = [at(out - depth / 2, along - width / 2), at(out + depth / 2, along - width / 2),
      at(out + depth / 2, along + width / 2), at(out - depth / 2, along + width / 2)];
    if (ring.every(clear) && clear(at(out, along))) obstacles.push(ring);
  }
  const route = findTerrainRoute(shore, tacticalGate, { window, gridStep: 1.5, minCost: 1, costAt(p) {
    const gateDistance = distance(p, tacticalGate);
    if ((ringContains(p, court) && gateDistance > 0.05) || (gateDistance > 1.6 && ringDistance(p, court) < 0.75)
      || obstacles.some((ring) => ringContains(p, ring) || ringDistance(p, ring) < 1)) return Infinity;
    return Number.isFinite(landCost(p, { window, cityId: city.id, gateOpen: true })) ? 1 : Infinity;
  } });
  // Moored craft are scenery, distinct from the movable navy at the dock.
  const boats: Point[] = [];
  for (const [out, along] of [[length + 0.5, -4.5], [length + 1.8, 4.9], [length - 4.6, -7.5],
    [length - 5.2, 7.6], [length + 1.8, -8.6]]) {
    if (boats.length >= level) break;
    if ([-2.2, 0, 2.2].every((x) => [-0.85, 0.85].every((y) => Number.isFinite(waterCost(at(out + x, along + y)))))) {
      boats.push(at(out, along));
    }
  }
  return { center: at(length * 0.51, 0), shore, dock, angle, level, condition: cityPortCondition(city), obstacles, boats,
    ...(route ? { lane: { centerline: route.points, width: 1.38 } } : {}) };
}
