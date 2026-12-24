import type { BattlePoint, BattleState, BattleTerrain, BattleUnit } from './battle'
import { add, distance, dot, scale, segmentCost, subtract, tangent } from './battle-navigation'

/** Recognise a narrow, traversable corridor with space to deploy on both banks.
 * Probe only near the meeting point, not at every narrow turn in a route. */
export function fieldCrossing(state: BattleState, terrain: BattleTerrain | undefined, forward: BattlePoint) {
  const center = state.spec.meeting
  if (!center || !terrain || state.spec.kind !== 'field') return
  const across = tangent(forward)
  const at = (depth: number, offset: number) => add(add(center, scale(forward, depth)), scale(across, offset))
  for (const sign of [-1, 1]) {
    if (Number.isFinite(terrain.costAt(at(0, sign * 13))) || Number.isFinite(terrain.costAt(at(0, sign * 23)))
      || !Number.isFinite(terrain.costAt(at(-16, sign * 13))) || !Number.isFinite(terrain.costAt(at(16, sign * 13)))) return
  }
  if (!Number.isFinite(segmentCost(state, at(-16, 0), at(16, 0), terrain))) return
  const progress = (point: BattlePoint) => dot(subtract(point, center), forward)
  const depth = (u: BattleUnit) => progress(u.position)
  const lateral = (u: BattleUnit) => dot(subtract(u.position, center), across)
  return { at, depth, lateral, progress }
}

export type Crossing = NonNullable<ReturnType<typeof fieldCrossing>>

// Before contact, keep the approach clear for the vanguard. A shooter that
// has already reached its firing bank need not keep picking a new position.
export function coverApproach(state: BattleState, terrain: BattleTerrain | undefined, crossing: Crossing,
  unit: BattleUnit, friends: readonly BattleUnit[], reserved: readonly BattlePoint[]) {
  const sign = crossing.lateral(unit) < 0 ? -1 : 1
  const current = unit.order.type === 'move' ? unit.order.to : undefined
  for (const width of [16, 25, -16, -25]) {
    for (const depth of [-25, -34, -43]) {
      const point = crossing.at(depth, width * sign)
      const travel = distance(point, unit.position)
      if (travel < 5) return unit.position
      if (travel > 54 || reserved.some(p => p !== current && distance(p, point) < 8)
        || friends.some(ally => ally !== unit && distance(ally.position, point) < 8)
        || !Number.isFinite(segmentCost(state, unit.position, point, terrain, 2))) continue
      return point
    }
  }
}

// Do not vacate a good firing position for a hypothetical one. Only move a
// blocking shooter if a nearby bank is clear and a visible target stays in reach.
export function bankPosition(state: BattleState, terrain: BattleTerrain | undefined, crossing: Crossing, unit: BattleUnit,
  friends: readonly BattleUnit[], enemies: readonly BattleUnit[], reserved: readonly BattlePoint[],
  canFire: (point: BattlePoint) => boolean, melee: (ally: BattleUnit) => boolean) {
  const { at, depth, lateral } = crossing
  const along = depth(unit), offset = lateral(unit)
  if (along < -32 || along > 22 || Math.abs(offset) > 11 || !friends.some(ally => ally !== unit
    && !ally.commander && melee(ally) && ally.path.length && depth(ally) < along + 4
    && distance(unit.position, ally.position) < 17 && depth(ally) < crossing.progress(ally.path[0]))) return
  let best: BattlePoint | undefined
  let bestScore = 0
  for (const width of [12, 16, 22, -12, -16, -22]) {
    for (const step of [0, 6, 12, -6, -12, -18, -24]) {
      const point = at(along + step, offset < 0 ? -width : width)
      const travel = distance(point, unit.position)
      const score = Math.abs(width) + 35 - travel * 1.7
      if (travel < 3 || travel > 27 || score <= bestScore
        || reserved.some(p => distance(p, point) < 8)
        || friends.some(ally => ally !== unit && distance(ally.position, point) < 8)
        || enemies.some(enemy => distance(enemy.position, point) < 19)
        || !Number.isFinite(segmentCost(state, unit.position, point, terrain)) || !canFire(point)) continue
      best = point
      bestScore = score
    }
  }
  return best
}
