import type { BattlePoint, BattleUnit } from './battle'
import { add, direction, distance, dot, scale, subtract, tangent } from './battle-navigation'

export interface FieldPlanThreat {
  unitId?: string
  position: BattlePoint
  /** Space the planned route needs to keep clear of this formation. */
  exclusion?: number
  /** Reach used when comparing otherwise usable routes. */
  reach?: number
  weight?: number
}

export interface FieldPlanPath {
  destination: BattlePoint
  path: BattlePoint[]
  cost: number
  score: number
}

export interface FieldPlanFlank extends FieldPlanPath {
  wing: -1 | 1
}

interface FieldPlanGround {
  segmentCost(from: BattlePoint, to: BattlePoint, clearance: number): number
  findRoute?(from: BattlePoint, to: BattlePoint, clearance: number): BattlePoint[] | null
  forestAt?(point: BattlePoint): boolean
  elevationAt?(point: BattlePoint): number
}

interface FieldPlanRequest {
  origin: BattlePoint
  forward: BattlePoint
  threats: readonly FieldPlanThreat[]
  occupied?: readonly BattlePoint[]
  clearance?: number
  mounted?: boolean
}

type Mark = Pick<BattleUnit, 'id' | 'position'>

interface FlankRequest extends FieldPlanRequest {
  target: Mark
  melee: number
  wing?: -1 | 1
  /** Offsets multiple formations along the same wing. */
  laneOffset?: number
  safeToWait?(point: BattlePoint): boolean
}

interface RetreatRequest extends FieldPlanRequest {
  screen?: readonly BattlePoint[]
  /** Prefer this side of the rear lane when several exits are safe. */
  bias?: -1 | 1
}

const EPSILON = 1e-6
const ORIGIN: BattlePoint = [0, 0]
const POINT_CLEARANCE = 9
export const MAX_FLANK_APPROACH = 82

const pointKey = ([x, z]: BattlePoint) => `${x},${z}`
const legKey = (from: BattlePoint, to: BattlePoint, clearance: number) => `${clearance}/${pointKey(from)}/${pointKey(to)}`

function gapToLeg(point: BattlePoint, from: BattlePoint, to: BattlePoint): number {
  const leg = subtract(to, from)
  const fraction = Math.max(0, Math.min(1, dot(subtract(point, from), leg) / (dot(leg, leg) || 1)))
  return distance(point, add(from, scale(leg, fraction)))
}

function closestThreat(point: BattlePoint, threats: readonly FieldPlanThreat[]): number {
  return threats.reduce((gap, threat) => Math.min(gap, distance(point, threat.position)), Infinity)
}

function nearestPoint(point: BattlePoint, points: readonly BattlePoint[]): number {
  return points.reduce((gap, candidate) => Math.min(gap, distance(point, candidate)), Infinity)
}

function riskOf(origin: BattlePoint, path: readonly BattlePoint[], threats: readonly FieldPlanThreat[], startingUnderThreat: boolean, ignoreId?: string): number {
  let risk = 0
  for (const { unitId, position, exclusion = 12, reach = 20, weight = 1 } of threats) {
    if (ignoreId !== undefined && unitId === ignoreId) continue
    let gap = Infinity
    let from = origin
    for (const point of path) {
      gap = Math.min(gap, gapToLeg(position, from, point))
      from = point
    }
    const minimum = startingUnderThreat ? Math.min(exclusion, distance(origin, position)) - 0.75 : exclusion
    if (gap < minimum) return Infinity
    risk += Math.max(0, reach - gap) * weight
  }
  return risk
}

// Riders make contact on the near edge of a formation. A guard behind it
// cannot intercept the charge merely by standing close to its centre.
export function chargeRisk(origin: BattlePoint, target: Mark, melee: number, threats: readonly FieldPlanThreat[]) {
  const approach = Math.max(0, distance(origin, target.position) - melee * 0.9)
  const contact = add(origin, scale(direction(origin, target.position), approach))
  return riskOf(origin, [contact], threats, false, target.id)
}

/** Use one planner per side's decision pass so shared lanes reuse terrain and route checks. */
export function createFieldPlanGeometry(ground: FieldPlanGround) {
  const costs = new Map<string, number>()
  const routes = new Map<string, readonly BattlePoint[] | null>()
  const woods = new Map<string, boolean>()
  const heights = new Map<string, number>()

  function costOf(from: BattlePoint, to: BattlePoint, clearance: number): number {
    const key = legKey(from, to, clearance)
    const existing = costs.get(key)
    if (existing !== undefined) return existing
    const cost = ground.segmentCost(from, to, clearance)
    costs.set(key, cost)
    return cost
  }

  function route(from: BattlePoint, to: BattlePoint, clearance: number, allowDetour: boolean): readonly BattlePoint[] | null {
    if (Number.isFinite(costOf(from, to, clearance))) return [to]
    if (!allowDetour || !ground.findRoute) return null
    const key = legKey(from, to, clearance)
    if (routes.has(key)) return routes.get(key) ?? null
    const found = ground.findRoute(from, to, clearance)
    const result = found?.length && distance(found[found.length - 1], to) <= EPSILON ? found : null
    routes.set(key, result)
    return result
  }

  function wooded(point: BattlePoint): boolean {
    const key = pointKey(point)
    const existing = woods.get(key)
    if (existing !== undefined) return existing
    const found = ground.forestAt?.(point) ?? false
    woods.set(key, found)
    return found
  }

  function height(point: BattlePoint): number {
    const key = pointKey(point)
    const existing = heights.get(key)
    if (existing !== undefined) return existing
    const found = ground.elevationAt?.(point) ?? 0
    const result = Number.isFinite(found) ? found : 0
    heights.set(key, result)
    return result
  }

  function measures(origin: BattlePoint, path: readonly BattlePoint[], clearance: number) {
    let from = origin
    let cost = 0, length = 0, forest = 0, ascent = 0
    for (const point of path) {
      const step = distance(from, point)
      if (step <= EPSILON) continue
      cost += costOf(from, point, clearance)
      length += step
      if (ground.elevationAt) ascent += Math.max(0, height(point) - height(from))
      if (ground.forestAt) {
        const samples = Math.ceil(step / 6)
        for (let i = 0; i < samples; i++) {
          if (wooded(add(from, scale(subtract(point, from), (i + 0.5) / samples)))) forest += step / samples
        }
      }
      from = point
    }
    return { cost, length, forest, ascent }
  }

  function flank({ origin, target: mark, melee, forward, threats, occupied = [], wing, clearance = 2, mounted = false, laneOffset = 0,
    safeToWait }: FlankRequest): FieldPlanFlank | null {
    const target = mark.position
    const axis = direction(ORIGIN, forward)
    const across = tangent(axis)
    const depth = dot(subtract(target, origin), axis)
    if (depth < 14 || distance(origin, target) < 22) return null

    const candidates: { wing: -1 | 1; elbow: BattlePoint; destination: BattlePoint; nominal: number; approach: number; estimate: number }[] = []
    for (const side of wing === undefined ? [-1, 1] as const : [wing]) {
      for (const width of safeToWait ? [25, 38, 52, 70, 87, 100] : [25, 38, 52]) {
        const lateral = scale(across, side * width + laneOffset)
        const elbow = add(add(target, scale(axis, -Math.min(49, depth * 0.6))), lateral)
        if (dot(lateral, across) * side < 12) continue
        let destination = add(add(target, scale(axis, mounted ? 16 : 12)), scale(lateral, 0.72))
        // If a rear approach is exposed, stage abreast of the enemy on the
        // near end of the same lane. Keep the final dash short and oblique.
        if (safeToWait && !safeToWait(destination)) {
          destination = add(add(target, scale(axis, -Math.min(16, width * 0.25))), scale(lateral, 0.9))
          if (!safeToWait(destination)) continue
        }
        const approach = distance(destination, target)
        if (approach < 18 || approach > MAX_FLANK_APPROACH || nearestPoint(destination, occupied) < POINT_CLEARANCE) continue
        const nominal = distance(origin, elbow) + distance(elbow, destination)
        candidates.push({ wing: side, elbow, destination, nominal, approach,
          estimate: nominal + approach + Math.min(85, riskOf(origin, [elbow, destination], threats, false)) })
      }
    }
    candidates.sort((a, b) => a.estimate - b.estimate)

    let best: FieldPlanFlank | null = null
    const evaluate = (candidate: typeof candidates[number], allowDetour: boolean) => {
      const { elbow, destination, nominal, approach } = candidate
      // The flank still needs a clear final approach. A shoreline or wall is not an attack lane.
      const closingCost = costOf(destination, target, clearance)
      const closingRisk = chargeRisk(destination, mark, melee, threats)
      if (!Number.isFinite(closingCost + closingRisk)) return
      const first = route(origin, elbow, clearance, allowDetour)
      const second = first && route(elbow, destination, clearance, allowDetour)
      if (!first || !second) return
      const path = [...first, ...second]
      const risk = riskOf(origin, path, threats, false)
      if (!Number.isFinite(risk)) return
      const { cost, length, forest, ascent } = measures(origin, path, clearance)
      if (!Number.isFinite(cost) || length > nominal * 1.28 + 9 || mounted && forest > length * 0.48) return
      const rear = dot(subtract(destination, target), axis)
      const score = -(cost + Math.max(0, -rear) * 3 + approach * 0.45 + risk + closingRisk * 0.7 + forest * (mounted ? 0.85 : 0.25)
        + ascent * 2 + Math.max(0, closingCost - approach) * 0.5)
      if (!best || score > best.score) best = { destination, path, cost, score, wing: candidate.wing }
    }
    for (const candidate of candidates) evaluate(candidate, false)
    // At most two candidate lanes need a full path search in difficult ground.
    if (!best) for (const candidate of candidates.slice(0, 2)) evaluate(candidate, true)
    return best
  }

  function retreat({ origin, forward, threats, occupied = [], screen = [], bias, clearance = 2, mounted = false }: RetreatRequest): FieldPlanPath | null {
    const axis = direction(ORIGIN, forward)
    const rear = scale(axis, -1)
    const across = tangent(axis)
    const startingGap = closestThreat(origin, threats)
    const destinations = [22, 34, 47].flatMap(depth => [0, -0.48, 0.48, -0.94, 0.94].map(offset =>
      add(add(origin, scale(rear, depth)), scale(across, depth * offset))))
    const nearbyScreen = [...screen].filter(guard => distance(origin, guard) <= 58)
      .sort((a, b) => distance(origin, a) - distance(origin, b)).slice(0, 5)
    for (const guard of nearbyScreen) {
      for (const offset of [0, -10, 10]) destinations.push(add(add(guard, scale(rear, 12)), scale(across, offset)))
    }
    const candidates = destinations.flatMap(destination => {
      const rearProgress = dot(subtract(destination, origin), rear)
      if (rearProgress < 8 || nearestPoint(destination, occupied) < POINT_CLEARANCE) return []
      const gap = closestThreat(destination, threats)
      if (gap < Math.max(15, startingGap + 5)) return []
      const safety = Number.isFinite(gap) ? Math.min(60, gap - startingGap) : 0
      const backing = Math.max(0, 22 - nearestPoint(destination, screen)) * 0.6
      const cover = !mounted && ground.forestAt && wooded(destination) ? 5 : 0
      const lateral = bias ? Math.max(-8, Math.min(8, dot(subtract(destination, origin), across) * bias * 0.28)) : 0
      const estimate = safety * 1.2 + rearProgress * 0.3 + backing + cover + lateral - distance(origin, destination) * 0.55
      return [{ destination, estimate }]
    }).sort((a, b) => b.estimate - a.estimate)

    let best: FieldPlanPath | null = null
    const evaluate = ({ destination, estimate }: typeof candidates[number], allowDetour: boolean) => {
      const path = route(origin, destination, clearance, allowDetour)
      if (!path) return
      const straight = distance(origin, destination)
      const { cost, length, forest, ascent } = measures(origin, path, clearance)
      const risk = riskOf(origin, path, threats, true)
      // A retreat can begin inside enemy reach, but must never double back towards it.
      if (!Number.isFinite(cost + risk) || length > straight * 1.55 + 9
        || path.some(point => dot(subtract(point, origin), rear) < -4)) return
      const score = estimate - risk * 0.55 - Math.max(0, cost - straight) * 0.7 - forest * (mounted ? 0.55 : 0) - ascent
      if (!best || score > best.score) best = { destination, path: [...path], cost, score }
    }
    for (const candidate of candidates) evaluate(candidate, false)
    if (!best) for (const candidate of candidates.slice(0, 3)) evaluate(candidate, true)
    return best
  }

  return { flank, retreat }
}
