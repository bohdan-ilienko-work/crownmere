import type { BattlePoint, BattleSide, BattleSpec } from './battle';
import { add, direction, dot, scale, subtract, tangent } from './battle-navigation';
import { ringContains, ringDistance } from './settlement-fortifications';

type DeploymentLine = Pick<BattleSpec, 'size' | 'meeting' | 'approach'>;
type Formation = { position: BattlePoint; side: BattleSide };

function halfField(size: BattlePoint, normal: BattlePoint, limit: number): BattlePoint[] {
  const [width, height] = size;
  const corners: BattlePoint[] = [[0, 0], [width, 0], [width, height], [0, height]];
  const zone: BattlePoint[] = [];
  let previous = corners[3];
  let prior = dot(previous, normal) - limit;
  for (const point of corners) {
    const depth = dot(point, normal) - limit;
    if ((prior < 0 && depth > 0) || (prior > 0 && depth < 0)) {
      zone.push(add(previous, scale(subtract(point, previous), prior / (prior - depth))));
    }
    if (depth <= 0) zone.push(point);
    previous = point;
    prior = depth;
  }
  return zone;
}

export function battleLineDeploymentZone(spec: DeploymentLine, formations: readonly Formation[], side: BattleSide,
  desiredBuffer: number): readonly BattlePoint[] {
  const axis = direction([0, 0], spec.approach);
  const meeting = dot(spec.meeting ?? scale(spec.size, 0.5), axis);
  let attackerFront = -Infinity;
  let defenderFront = Infinity;
  for (const formation of formations) {
    const depth = dot(formation.position, axis);
    if (formation.side === 'attacker') attackerFront = Math.max(attackerFront, depth);
    else defenderFront = Math.min(defenderFront, depth);
  }
  // The armies can start offset from the encounter marker, e.g. ahead of a
  // camp. Keep the neutral ground between their original fronts.
  const gap = defenderFront - attackerFront;
  const buffer = Math.min(desiredBuffer, Math.max(16, gap / 2 - 4));
  const low = attackerFront + buffer + 4;
  const high = defenderFront - buffer - 4;
  const center = low <= high ? Math.min(high, Math.max(low, meeting))
    : gap > 0 ? (attackerFront + defenderFront) / 2 : meeting;
  return side === 'attacker' ? halfField(spec.size, axis, center - buffer)
    : halfField(spec.size, scale(axis, -1), -center - buffer);
}

export function battleDeploymentZone(spec: BattleSpec, side: BattleSide): readonly BattlePoint[] {
  const { gate } = spec;
  if (!gate) return battleLineDeploymentZone(spec, spec.units, side, 28);
  const wallAxis = direction(gate.position, gate.courtyard);
  if (side === 'attacker') return halfField(spec.size, wallAxis, dot(gate.position, wallAxis) - 2);
  const walls = spec.siege?.walls?.filter(({ layer }) => layer === 'outer');
  if (walls?.length) return walls.map(({ from }) => from);
  if (!gate.depth) return battleLineDeploymentZone(spec, spec.units, side, 28);
  const front = gate.position;
  const back = add(front, scale(wallAxis, gate.depth));
  const verge = scale(tangent(wallAxis), (gate.wallWidth ?? 64) / 2);
  return [subtract(front, verge), add(front, verge), add(back, verge), subtract(back, verge)];
}

export function deploymentZoneFits(zone: readonly BattlePoint[], point: BattlePoint, clearance = 0): boolean {
  return ringContains(point, zone) && (clearance <= 0 || ringDistance(point, zone) + 1e-8 >= clearance);
}
