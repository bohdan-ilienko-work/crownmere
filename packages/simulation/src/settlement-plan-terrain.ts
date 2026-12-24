import { landCost, tacticalToWorld, terrainBlocksSight, worldForestAt } from './atlas';
import type { BattleWindow, Point } from './atlas';
import type { BattleSpec, BattleTerrain } from './battle';
import { ringContains } from './settlement-fortifications';
import { add, bastionOutline, boxOf, boxesOverlap, clamp, distance, inFootprint, lineDistance, segmentHits } from './settlement-plan-geometry';
import type { Box } from './settlement-plan-geometry';
import type { SettlementPlan } from './settlement-plan-model';
import { planTacticalCamp, tacticalCampBlocksSight, tacticalCampObstructs, whiteBraidCampCity } from './tactical-camp';
import { createTacticalRelief } from './tactical-relief';

const hitShapes = new WeakMap<SettlementPlan, { footprint: readonly Point[]; bounds: Box; towerId?: string }[]>();

export function invalidateSettlementObstacles(plan: SettlementPlan): void {
  hitShapes.delete(plan);
}

function settlementShapes(plan: SettlementPlan) {
  let shapes = hitShapes.get(plan);
  if (!shapes) {
    const towers = plan.fortifications?.bastions.map(({ id: towerId, position, radius }) => ({
      towerId, footprint: bastionOutline(position, radius),
    })) ?? [];
    const lots = plan.buildings.map(({ footprint }) => ({ footprint }));
    shapes = [...lots, ...towers, ...(plan.port?.obstacles ?? []).map((footprint) => ({ footprint }))]
      .map((shape) => ({ ...shape, bounds: boxOf(shape.footprint) }));
    hitShapes.set(plan, shapes);
  }
  return shapes;
}

export function settlementObstructs(plan: SettlementPlan, [x, y]: Point): boolean {
  return settlementShapes(plan).some(({ footprint, bounds }) => x >= bounds.minX && x <= bounds.maxX
    && y >= bounds.minY && y <= bounds.maxY && ringContains([x, y], footprint));
}

export function settlementBlocksSight(plan: SettlementPlan, from: Point, to: Point, destroyedTowers?: ReadonlySet<string>): boolean {
  const bounds = boxOf([from, to]);
  return settlementShapes(plan).some((shape) => (!shape.towerId || !destroyedTowers?.has(shape.towerId))
    && boxesOverlap(bounds, shape.bounds) && segmentHits(from, to, shape.footprint));
}

export function settlementLaneAt(plan: SettlementPlan, point: Point): boolean {
  if (distance(plan.gate, point) > Math.max(66, distance(plan.gate, plan.court[2]) + 1)) return false;
  return ringContains(point, plan.fortifications?.layers?.[0]?.perimeter ?? plan.court)
    || plan.lanes.some(({ centerline, width }) => lineDistance(point, centerline) <= width / 2)
    || plan.districts.some(({ yard, paddocks }) => (yard && inFootprint(point, yard))
      || paddocks?.some((paddock) => inFootprint(point, paddock)))
    || Boolean(plan.neighborhoods?.some(({ yard }) => inFootprint(point, yard)))
    || Boolean(plan.markets?.some(({ yard }) => inFootprint(point, yard)));
}

export function settlementElevation(plan: SettlementPlan, point: Point): number {
  const slope = plan.profile === 'ridge' ? 1.8 : plan.profile === 'river' ? 0.76 : plan.profile === 'coast' ? 0.63 : 1.1;
  const hill = clamp(1 - distance(plan.objective, point) / (20 + plan.citadel.tier * 2), 0, 1);
  const keep = clamp(1 - distance(plan.citadel.origin, point) / 16, 0, 1);
  const standard = hill * hill * slope + keep * keep * plan.citadel.tier * 0.36;
  if (!plan.fortifications?.layers?.length) return standard;
  const { radius, breadth, rise } = fortressHill(plan);
  const offset = add(point, plan.citadel.origin, -1);
  const depth = offset[0] * plan.facing[0] + offset[1] * plan.facing[1];
  const across = offset[1] * plan.facing[0] - offset[0] * plan.facing[1];
  const footing = clamp(1 - Math.hypot(depth / radius, across / breadth), 0, 1);
  return standard + rise * footing * footing * (3 - 2 * footing);
}

function fortressHill(plan: SettlementPlan) {
  const double = (plan.fortifications?.layers?.length ?? 0) > 1;
  const ridge = plan.profile === 'ridge';
  return {
    radius: (double ? 24 : 15) + (ridge ? 6 : 0),
    breadth: (double ? 18 : 12) + (ridge ? 1.5 : 0),
    rise: (double ? 3.8 : 0.45) + (ridge ? 0.95 : 0) + (plan.citadel.tier - 1) * 0.48,
  };
}

export function settlementElevationBounds(plan: SettlementPlan): Box {
  const [x, y] = plan.objective;
  const [keepX, keepY] = plan.citadel.origin;
  const radius = 20 + plan.citadel.tier * 2;
  const hill = plan.fortifications?.layers?.length ? fortressHill(plan) : undefined;
  const keepRadius = Math.max(16, hill?.radius ?? 0, hill?.breadth ?? 0);
  return {
    minX: Math.min(x - radius, keepX - keepRadius), minY: Math.min(y - radius, keepY - keepRadius),
    maxX: Math.max(x + radius, keepX + keepRadius), maxY: Math.max(y + radius, keepY + keepRadius),
  };
}

export function tacticalSettlementTerrain(field: BattleWindow,
  { cityId, gateOpen, settlement, naturalRelief, fieldCamp }: {
    cityId?: string; gateOpen?: boolean; settlement?: SettlementPlan; naturalRelief?: boolean; fieldCamp?: BattleSpec['fieldCamp'];
  } = {}): BattleTerrain {
  const world = (point: Point) => tacticalToWorld(point, field);
  const [minX, minY] = field.origin;
  const relief = naturalRelief ? createTacticalRelief({
    minX, minY, maxX: minX + field.size[0], maxY: minY + field.size[1],
  }, settlement && settlementElevationBounds(settlement), true) : undefined;
  const camp = fieldCamp ? planTacticalCamp(field, whiteBraidCampCity, fieldCamp === true ? 'original' : 'populated') : undefined;
  const landOptions = { window: field, cityId, gateOpen, bypassCourtyard: camp?.cityId };
  const elevationAt = (point: Point) => {
    const place = world(point);
    return (relief?.height(place) ?? 0) + (settlement ? settlementElevation(settlement, place) : 0);
  };
  return {
    costAt: (point) => {
      const place = world(point);
      if (settlement && settlementObstructs(settlement, place)) return Infinity;
      if (camp && tacticalCampObstructs(camp, place)) return Infinity;
      const cost = landCost(place, landOptions);
      return cost === 1.5 && settlement && settlementLaneAt(settlement, place) ? 1 : cost;
    },
    blocksSight: (from, to, destroyedTowers) => {
      const a = world(from);
      const b = world(to);
      return Boolean(settlement && settlementBlocksSight(settlement, a, b, destroyedTowers)) ||
        Boolean(camp && tacticalCampBlocksSight(camp, a, b)) || terrainBlocksSight(a, b);
    },
    forestAt: (point) => {
      const place = world(point);
      return worldForestAt(place) && !(settlement && settlementLaneAt(settlement, place));
    },
    ...(settlement || relief ? { elevationAt } : {}),
  };
}
