import { findTerrainRoute, landCost } from './atlas';
import type { BattleWindow, Point } from './atlas';
import { ringContains, ringEdges, wallSectionSpans } from './settlement-fortifications';
import type { SettlementWall, SettlementWallLayer, SettlementWallSection } from './settlement-fortifications';
import { add, boxOf, distance } from './settlement-plan-geometry';
import type { Frame } from './settlement-plan-geometry';
import type { SettlementPlan, SettlementSiege, SettlementSiegeEntry, SettlementWallPosition } from './settlement-plan-model';
import { settlementObstructs } from './settlement-plan-terrain';
import { settlementGateStrengthFactor, settlementWallHeight, settlementWallMaterial,
  settlementWallSectionResistance, settlementWallSectionStrength } from './settlement-plan-walls';

const walls: readonly SettlementWall[] = ['front', 'right', 'back', 'left'];

export function planWallSections(plan: SettlementPlan, siege: SettlementSiege, dry: (point: Point) => boolean): SettlementWallSection[] {
  const fort = plan.fortifications;
  if (!fort || !siege.walls) return [];
  return siege.walls.flatMap(({ id: wallId, from, to, layer, inward }) => {
    const length = distance(from, to);
    const along: Point = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
    const at = (offset: number) => add(from, along, offset);
    const material = fort.layers?.find(({ id }) => id === layer)?.material
      ?? settlementWallMaterial(plan.cityId, plan.level, fort.rank, layer);
    const strength = settlementWallSectionStrength(material, plan.level, fort.rank);
    const damageResistance = settlementWallSectionResistance(material, fort.rank, layer);
    const setback = (point: Point) => {
      const tower = fort.bastions.find((item) => item.layerId === layer && distance(item.position, point) < 0.01);
      return tower ? tower.radius + 0.2 : 0.3;
    };
    const reserved: Point[] = [[0, setback(from)], [length - setback(to), length]];
    for (const gate of siege.entries) {
      if (gate.kind !== 'gate' || gate.wallId !== wallId) continue;
      const offset = (gate.position[0] - from[0]) * along[0] + (gate.position[1] - from[1]) * along[1];
      const radius = gate.openingWidth / 2 + 0.32;
      reserved.push([offset - radius, offset + radius]);
    }
    return wallSectionSpans(length, reserved).flatMap(([start, end], index) => {
      const midpoint = at((start + end) / 2);
      // Keep gaps in front of actual ground, rather than a riverbank or a blocked yard.
      for (const lateral of [-0.62, 0, 0.62]) for (const depth of [-1.6, -0.8, 0, 0.8, 1.6]) {
        const point = add(add(midpoint, along, lateral), inward, depth);
        if (!dry(point) || settlementObstructs(plan, point)) return [];
      }
      return [{ id: `section-${wallId}-${index + 1}`, wallId, from: at(start), to: at(end), strength, damageResistance }];
    });
  });
}

export function settlementSiege(plan: SettlementPlan, frame: BattleWindow): SettlementSiege {
  const rank = plan.fortifications?.rank ?? 0;
  const height = settlementWallHeight(plan.level, rank, settlementWallMaterial(plan.cityId, plan.level, rank, 'outer'));
  const layers = plan.fortifications?.layers ?? [{ id: 'outer', perimeter: plan.court, height }];
  const [outer, inner] = layers;
  const edges = layers.flatMap((layer) => ringEdges(layer, plan.facing));
  const solid = (point: Point) => !Number.isFinite(landCost(point, { window: frame, cityId: plan.cityId, gateOpen: true }))
    || settlementObstructs(plan, point);
  const across: Point = [-plan.facing[1], plan.facing[0]];
  const at: Frame = (side, inward) => add(add(plan.gate, across, side), plan.facing, inward);
  const [frontLeft, frontRight, backRight] = plan.court;
  const halfWidth = distance(frontLeft, frontRight) / 2;
  const courtDepth = distance(frontRight, backRight);
  type Zone = 'outside' | 'ward' | 'keep';
  const zoneAt = (point: Point): Zone => !ringContains(point, outer.perimeter) ? 'outside'
    : inner && ringContains(point, inner.perimeter) ? 'keep' : 'ward';
  const clearance: readonly Point[] = [[0, 0], [0.55, 0], [-0.55, 0], [0, 0.55], [0, -0.55]];
  const legalLine = (a: Point, b: Point, width: number, zone?: Zone) => {
    const length = distance(a, b);
    const steps = Math.max(1, Math.ceil(length * 3));
    const normal: Point = length > 0 ? [-(b[1] - a[1]) / length, (b[0] - a[0]) / length] : [1, 0];
    for (let step = 0; step <= steps; step++) {
      const progress = step / steps;
      const center: Point = [a[0] + (b[0] - a[0]) * progress, a[1] + (b[1] - a[1]) * progress];
      for (const offset of [-width, 0, width]) {
        const point = add(center, normal, offset);
        if (solid(point) || (zone && zoneAt(point) !== zone)) return false;
      }
    }
    return true;
  };
  const paths = (zone: Zone) => {
    const memo = new Map<string, number>();
    const costAt = (point: Point) => {
      const key = `${point[0]},${point[1]}`;
      const found = memo.get(key);
      if (found !== undefined) return found;
      const cost = clearance.every((offset) => {
        const probe = add(point, offset, 1);
        return !solid(probe) && zoneAt(probe) === zone;
      }) ? 1 : Infinity;
      memo.set(key, cost);
      return cost;
    };
    return (start: Point, end: Point) => {
      if (legalLine(start, end, 0.56, zone)) return [start, end];
      if (zone === 'outside') {
        const relative = add(end, plan.gate, -1);
        const side = relative[0] * across[0] + relative[1] * across[1] < 0 ? -1 : 1;
        const inward = relative[0] * plan.facing[0] + relative[1] * plan.facing[1];
        for (const verge of [2.4, 4.7, 7.3]) {
          const x = side * (halfWidth + verge);
          const via = inward > courtDepth + 0.8 ? [start, at(x, -verge), at(x, courtDepth + verge), end]
            : [start, at(x, -verge), end];
          if (via.slice(1).every((point, index) => legalLine(via[index], point, 0.56, zone))) return via;
        }
      }
      const bounds = boxOf([start, end, ...outer.perimeter]);
      const pad = zone === 'outside' ? 12 : 1;
      const origin: Point = [Math.max(frame.origin[0], bounds.minX - pad), Math.max(frame.origin[1], bounds.minY - pad)];
      const edgeX = Math.min(frame.origin[0] + frame.size[0], bounds.maxX + pad);
      const edgeY = Math.min(frame.origin[1] + frame.size[1], bounds.maxY + pad);
      const window = { origin, size: [edgeX - origin[0], edgeY - origin[1]] as Point };
      const route = findTerrainRoute(start, end, { window, costAt, minCost: 1, gridStep: zone === 'outside' ? 1.9 : 1.15, sampleSize: 0.42 });
      return route && route.cost <= distance(start, end) + (zone === 'outside' ? 35 : 21)
        && route.points.slice(1).every((point, index) => legalLine(route.points[index], point, 0.49, zone)) ? route.points : null;
    };
  };
  const routeIn = { outside: paths('outside'), ward: paths('ward'), keep: paths('keep') };
  const frontOutside = [-2.7, -2.05, -1.45].map((step) => add(plan.gate, plan.facing, step))
    .find((point) => !solid(point)) ?? add(plan.gate, plan.facing, -1.45);
  const frontStage = [-7.8, -6.2, -4.7, -3.4].map((step) => add(plan.gate, plan.facing, step))
    .find((point) => legalLine(point, frontOutside, 0.55, 'outside')) ?? frontOutside;
  const primary: SettlementSiegeEntry = { id: 'gate-front', kind: 'gate', wall: 'front', position: plan.gate,
    outside: frontOutside, inside: add(plan.gate, plan.facing, 1.7), openingWidth: plan.openingWidth,
    approach: distance(frontStage, frontOutside) > 0.01 ? [frontStage, frontOutside] : [frontOutside], strengthFactor: 1,
    ...(plan.fortifications?.layers ? { wallId: edges[0].id } : {}) };
  const entries = [primary];
  const wallPositions: SettlementWallPosition[] = [];
  const high = plan.level >= 4 && rank >= 2;
  const innerFront = inner && edges.find(({ layer, side }) => layer === 'inner' && side === 'front');
  let wardSquare = plan.objective;
  if (innerFront) {
    const offset = add(innerFront.from, plan.gate, -1);
    const start = at(0, offset[0] * plan.facing[0] + offset[1] * plan.facing[1]);
    wardSquare = add(start, plan.facing, -2.25);
    const inside = add(start, plan.facing, 1.25);
    const approach = routeIn.ward(primary.inside, wardSquare) ?? [wardSquare];
    entries.push({ id: 'gate-inner-front', kind: 'gate', wall: 'front', wallId: innerFront.id,
      position: start, outside: wardSquare, inside, openingWidth: 2.45, approach, strengthFactor: settlementGateStrengthFactor('gate-inner-front') });
    plan.lanes.push({ centerline: [wardSquare, start, plan.objective], width: 2.1 });
  }
  const layerZones = (layer: SettlementWallLayer): [Zone, Zone] => layer === 'outer' ? ['outside', 'ward'] : ['ward', 'keep'];
  const markStation = (edge: typeof edges[number], position: Point, id: string, linked?: SettlementSiegeEntry) => {
    const { inward, height: elevation, side: wall, layer } = edge;
    const [, zone] = layerZones(layer);
    const projected = add(position, inward, 0.88);
    for (const depth of [2.35, 1.85, 2.85]) {
      const access = add(position, inward, depth);
      if (!legalLine(projected, access, 0.43, zone)) continue;
      const street = routeIn[zone](access, layer === 'outer' ? wardSquare : plan.objective);
      if (!street) continue;
      wallPositions.push({ id, wall, position: projected, access, elevation,
        ...(plan.fortifications?.layers ? { wallId: edge.id } : {}) });
      plan.lanes.push({ centerline: street, width: 0.95 });
      if (linked) {
        linked.elevation = elevation;
        linked.stationId = id;
      }
      return true;
    }
    return false;
  };
  function positions(layer: SettlementWallLayer, wall: SettlementWall, fractions: readonly number[], compact = false) {
    return edges.filter((edge) => edge.layer === layer && edge.side === wall).sort((a, b) => b.length - a.length)
      .flatMap((edge) => {
        // Short spans may only have room between the gate and a corner.
        const margin = 1.56 / edge.length;
        const sites = compact && margin <= 0.5 ? [...fractions, margin, 0.5, 1 - margin] : fractions;
        return sites.map((fraction) => ({ edge, fraction,
          position: [edge.from[0] + (edge.to[0] - edge.from[0]) * fraction,
            edge.from[1] + (edge.to[1] - edge.from[1]) * fraction] as Point }));
      });
  }
  function addEntry(wall: SettlementWall, kind: SettlementSiegeEntry['kind'], layer: SettlementWallLayer, postern = false): boolean {
    const fractions = wall === 'left' ? [0.74, 0.63, 0.32, 0.21, 0.45, 0.55]
      : wall === 'right' ? [0.26, 0.37, 0.68, 0.79, 0.55, 0.45] : [0.25, 0.76, 0.37, 0.65, 0.13, 0.87];
    const [externalZone, internalZone] = layerZones(layer);
    const target = layer === 'outer' ? wardSquare : plan.objective;
    const stage = layer === 'outer' ? frontStage : wardSquare;
    for (const { edge, fraction, position } of positions(layer, wall, fractions, kind === 'ladder')) {
      if (edge.length * Math.min(fraction, 1 - fraction) < (kind === 'gate' ? 2.3 : 1.55)
        || entries.some((entry) => distance(position, entry.position) < (kind === 'gate' ? 4.1 : 3.15))) continue;
      const outside = add(position, edge.inward, -1.95);
      const inside = add(position, edge.inward, 1.7);
      if (zoneAt(outside) !== externalZone || zoneAt(inside) !== internalZone) continue;
      const standard = Math.min(plan.openingWidth, layer === 'inner' ? 3.2 : 2.8 + plan.level * 0.19);
      const width = kind === 'gate' ? [standard, 2.65, 2.25, 1.95] : [0];
      const openingWidth = width.find((width) => width <= edge.length * Math.min(fraction, 1 - fraction) * 2 - 0.55
        && legalLine(outside, inside, width ? width / 2 + 0.13 : 0.62));
      if (openingWidth === undefined) continue;
      const entryStreet = routeIn[internalZone](inside, target);
      if (!entryStreet) continue;
      const approach = routeIn[externalZone](stage, outside);
      if (!approach) continue;
      const prefix = layer === 'inner' ? 'inner-' : '';
      const id = `${kind}-${prefix}${wall}${postern ? '-postern' : ''}`;
      const entry: SettlementSiegeEntry = { id, kind, wall, position, outside, inside, openingWidth, approach,
        ...(plan.fortifications?.layers ? { wallId: edge.id } : {}) };
      if (kind === 'gate') entry.strengthFactor = settlementGateStrengthFactor(id);
      else if (!markStation(edge, position, `wall-${prefix}${wall}-ladder`, entry)) continue;
      entries.push(entry);
      plan.lanes.push({ centerline: entryStreet, width: 1.1 });
      return true;
    }
    return false;
  }
  if (high) {
    addEntry('left', 'gate', 'outer');
    addEntry('right', 'gate', 'outer');
    const mainGates = () => entries.filter(({ kind, id }) => kind === 'gate' && !id.includes('inner')).length;
    if (mainGates() < 3) addEntry('back', 'gate', 'outer');
    if (mainGates() < 2) addEntry('front', 'gate', 'outer', true);
  }
  if (plan.level >= 3 && rank > 0) {
    for (const side of ['left', 'right'] as const) addEntry(side, 'ladder', 'outer');
    if (!entries.some(({ kind }) => kind === 'ladder')) addEntry('back', 'ladder', 'outer') || addEntry('front', 'ladder', 'outer');
  } else addEntry('left', 'ladder', 'outer') || addEntry('right', 'ladder', 'outer') || addEntry('front', 'ladder', 'outer')
    || addEntry('back', 'ladder', 'outer');
  if (inner) {
    addEntry('left', 'gate', 'inner') || addEntry('right', 'gate', 'inner') || addEntry('back', 'gate', 'inner')
      || addEntry('front', 'gate', 'inner', true);
    addEntry('right', 'ladder', 'inner') || addEntry('left', 'ladder', 'inner') || addEntry('front', 'ladder', 'inner');
  }
  // Even a palisade needs accessible fighting platforms. Spread additional
  // posts along long curtains without putting a stair across a gateway.
  for (const { id: layer } of layers) for (const wall of walls) {
    const span = edges.filter((edge) => edge.layer === layer && edge.side === wall).reduce((sum, edge) => sum + edge.length, 0);
    const maximum = Math.min(layer === 'outer' ? 4 : 3, Math.max(layer === 'outer' && rank > 0 ? 2 : 1, Math.floor(span / 9)));
    const prefix = `wall-${layer === 'inner' ? 'inner-' : ''}${wall}`;
    let count = wallPositions.filter(({ id }) => id.startsWith(prefix)).length;
    // On a narrow curtain a single guard can fit between a gate and a corner.
    const compact = count === 0;
    for (const { edge, fraction, position } of positions(layer, wall, [0.32, 0.68, 0.44, 0.55, 0.22, 0.78], compact)) {
      if (count >= maximum) break;
      if (edge.length * Math.min(fraction, 1 - fraction) < (compact ? 1.55 : 1.7)
        || entries.some((entry) => distance(position, entry.position) < entry.openingWidth / 2 + (compact ? 1.25 : 1.55))
        || wallPositions.some((post) => distance(position, post.position) < 5)) continue;
      if (markStation(edge, position, count ? `${prefix}-${count + 1}` : prefix)) count++;
    }
  }
  return { entries, wallPositions,
    ...(plan.fortifications?.layers ? { walls: edges.map(({ id, from, to, layer, height, inward }) => ({ id, from, to, layer, height, inward })) } : {}) };
}
