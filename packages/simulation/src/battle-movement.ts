import { buildWedgeCharge, WEDGE_OPEN_COST } from './battle-charge'
import { nearStructure } from './battle-engineering'
import { formationRadius } from './battle-formation-placement'
import {
  gateTarget, sectionPassage, siegeAttackStrength, siegeAttackTarget, wallHeight, wallSegment,
} from './battle-fortifications'
import type { BattlePoint, BattleState, BattleTerrain, BattleUnit } from './battle-model'
import {
  add, battleFlanksCrossWall, battleGateStrength, battleTravelCost, battleWidthClear, compareBattleIds,
  crossesWall, direction, distance, dot, findBattlePassageRoute, findBattleRoute, insideBattleCourt,
  MIN_BATTLE_TRAVEL_COST, scale, segmentCost, subtract, tangent,
} from './battle-navigation'
import { footprintFits, footprintLineFits } from './battle-placement'
import { EPSILON, MELEE_RANGE, TICKS_PER_SECOND } from './battle-rules'
import { expandedFortress } from './battle-siege-passage'
import { landUnitIsHeavyEngine, landUnitIsRangedSiege } from './battle-siege-weapons'
import { canHitGate, heightDifference, inRange } from './battle-targeting'
import {
  battleUnitCanUseWedge, battleUnitCombatKind, battleUnitFootCohort, battleUnitIsMounted, battleUnitPace,
  hold, isCombatant, isPresent, LAND_UNITS, opposite,
} from './battle-units'
import { landWeatherModifiers } from './battle-weather'

export const BATTLE_TRAFFIC_YIELD_TICKS = TICKS_PER_SECOND

export const BATTLE_TRAFFIC_PASS_DISTANCE = 9

const TRAFFIC_COLUMN_CLEARANCE = 1.2

function activeTrafficYield(state: BattleState, unit: BattleUnit, forUnitId?: string): boolean {
  const yieldOrder = unit.trafficYield
  return Boolean(yieldOrder && state.tick - yieldOrder.tick < BATTLE_TRAFFIC_YIELD_TICKS
    && (forUnitId === undefined || yieldOrder.forUnitId === forUnitId))
}

function threatenedByMelee(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  return state.units.some((enemy) => enemy.side !== unit.side && isCombatant(enemy) && !landUnitIsRangedSiege(enemy.kind)
    && distance(enemy.position, unit.position) <= MELEE_RANGE && inRange(state, unit, enemy, terrain, MELEE_RANGE))
}

function canAdvance(state: BattleState, unit: BattleUnit, next: BattlePoint, terrain?: BattleTerrain, yieldingAlong?: BattlePoint): boolean {
  const heading = yieldingAlong ?? direction(unit.position, next)
  if (!Number.isFinite(battleTravelCost(state, next, terrain)) || crossesWall(state, unit.position, next)) return false
  const width = yieldingAlong ? TRAFFIC_COLUMN_CLEARANCE : unit.formation === 'column' ? 1.5 : 2
  const clear = (clearance: number) => battleWidthClear(state, next, heading, terrain, clearance)
    && !battleFlanksCrossWall(state, unit.position, next, heading, clearance)
  if (!clear(width)) {
    const parting = !yieldingAlong && state.trafficRulesFrom !== undefined && state.units.some((other) => other.side === unit.side
      && activeTrafficYield(state, other, unit.id) && distance(other.position, unit.position) < BATTLE_TRAFFIC_PASS_DISTANCE)
    if (!parting || !clear(TRAFFIC_COLUMN_CLEARANCE)) return false
  }
  const radius = formationRadius(state, next, terrain)
  return state.units.every((other) => {
    if (other.id === unit.id || !isPresent(other) || other.wallStationId || wallHeight(state, other) > 1.65) return true
    const separation = distance(other.position, next)
    if (separation >= radius + 4 - EPSILON || separation >= distance(other.position, unit.position)) return true
    const combined = radius + formationRadius(state, other.position, terrain)
    if (other.side !== unit.side || !(yieldingAlong || activeTrafficYield(state, other, unit.id))) return separation >= combined - EPSILON
    // The parting ranks can fit more tightly, but their centers still cannot cross.
    return separation >= Math.max(2, combined * 0.53) - EPSILON
  })
}

function clearFriendlyPassage(state: BattleState, unit: BattleUnit, heading: BattlePoint, next: BattlePoint, terrain?: BattleTerrain): boolean {
  if (state.trafficRulesFrom === undefined || unit.routed || unit.wallTraversal || !Number.isFinite(battleTravelCost(state, next, terrain))
    || crossesWall(state, unit.position, next) || !battleWidthClear(state, next, heading, terrain, TRAFFIC_COLUMN_CLEARANCE)
    || battleFlanksCrossWall(state, unit.position, next, heading, TRAFFIC_COLUMN_CLEARANCE)) return false
  const radius = formationRadius(state, next, terrain)
  const across = tangent(heading)
  const neighbors = state.units.filter((other) => other !== unit && isPresent(other)
    && !other.wallStationId && !other.wallTraversal && distance(other.position, unit.position) < BATTLE_TRAFFIC_PASS_DISTANCE
    && distance(other.position, next) < Math.min(distance(other.position, unit.position), radius + formationRadius(state, other.position, terrain) - EPSILON)
    && dot(subtract(other.position, unit.position), heading) > 0)
  if (neighbors.some(({ side }) => side !== unit.side)) return false
  const canYield = (ally: BattleUnit) => {
    if (ally.construction || ally.ladderDeployment || ally.trafficYield?.tick === state.tick
      || (activeTrafficYield(state, ally) && !activeTrafficYield(state, ally, unit.id))) return false
    if (ally.order.type === 'climb' || ally.order.type === 'deploy-ladder' || ally.order.type === 'wall') return false
    if (ally.path[0]) {
      const onward = dot(direction(ally.position, ally.path[0]), heading)
      if (onward > 0.45 && (ally.blockedTicks ?? 0) < TICKS_PER_SECOND / 2) return false
      const engine = landUnitIsHeavyEngine(unit.kind)
      const allyEngine = landUnitIsHeavyEngine(ally.kind)
      if (onward <= 0.45 && (allyEngine && !engine || allyEngine === engine && compareBattleIds(unit, ally) > 0)) return false
    }
    return !threatenedByMelee(state, ally, terrain)
  }
  for (const ally of neighbors.sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position) || compareBattleIds(a, b))) {
    if (!canYield(ally)) continue
    const order = ally.order
    const structure = order.type === 'gate' && battleGateStrength(state, order.gateId) > 0 ? gateTarget(state, order.gateId)
      : (order.type === 'wall-section' || order.type === 'siege-tower') && siegeAttackStrength(state, order) > 0
        ? siegeAttackTarget(state, order) : undefined
    const working = structure && canHitGate(state, ally, ally.position, structure, terrain)
    const offset = dot(subtract(ally.position, unit.position), across)
    const side = offset < -EPSILON ? -1 : 1
    const stride = Math.min(0.35, movementSpeed(state, ally) / TICKS_PER_SECOND)
    for (const sign of [side, -side]) {
      if (offset * sign < -0.5) continue
      const to = add(ally.position, scale(across, sign * stride))
      if (!canAdvance(state, ally, to, terrain, heading) || working && !canHitGate(state, ally, to, structure, terrain)) continue
      ally.position = to
      ally.trafficYield = { forUnitId: unit.id, tick: state.tick }
      return true
    }
  }
  return false
}

export function waitingForTraffic(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  if (!unit.trafficYield) return false
  const passer = state.units.find(({ id }) => id === unit.trafficYield?.forUnitId)
  if (passer && isPresent(passer) && passer.path[0] && activeTrafficYield(state, unit)
    && distance(passer.position, unit.position) < BATTLE_TRAFFIC_PASS_DISTANCE
    && dot(subtract(unit.position, passer.position), direction(passer.position, passer.path[0])) > -3
    && !threatenedByMelee(state, unit, terrain)) return true
  delete unit.trafficYield
  return false
}

function waitForPassage(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  unit.blockedTicks = (unit.blockedTicks ?? 0) + 1
  const origin = unit.position
  const waypoint = unit.path[0]
  if (unit.blockedTicks % TICKS_PER_SECOND !== 0) return
  const gate = state.spec.gate
  const fixedBreach = unit.order.type === 'move' && unit.order.viaBreach
  if (!fixedBreach && gate && state.gateStrength === 0 && distance(origin, gate.position) <= 24) {
    const axis = direction(gate.position, gate.courtyard)
    const depth = (point: BattlePoint) => dot(subtract(point, gate.position), axis)
    if (unit.destination && depth(origin) > EPSILON && depth(waypoint) < depth(origin) && depth(unit.destination) > depth(origin)) {
      const forward = findBattleRoute(state, origin, unit.destination, terrain)
      if (forward) unit.path = forward
    }
    if (!unit.groupMove || (!expandedFortress(state) && !(unit.kind === 'RAM' && state.spec.settlement?.fortifications))) return
  }
  if (unit.groupMove) {
    rerouteGroupMove(state, unit, terrain)
    return
  }
  const remaining = distance(origin, waypoint)
  if (remaining < 10) return
  const rejoin = remaining <= 20 ? waypoint : add(origin, scale(direction(origin, waypoint), 20))
  const obstacles = state.units.filter((other) => other !== unit && isPresent(other)
    && distance(other.position, origin) < 30 && distance(other.position, rejoin) >= 8)
    .map((other) => ({ center: other.position, radius: formationRadius(state, other.position, terrain) + 4 }))
  if (!obstacles.length) return
  const withinCorridor = (point: BattlePoint) => point.every((coordinate, axis) =>
    coordinate >= Math.min(origin[axis], rejoin[axis]) - 12 && coordinate <= Math.max(origin[axis], rejoin[axis]) + 12)
  const detourTerrain: BattleTerrain = {
    costAt: (point) => withinCorridor(point) && !obstacles.some(({ center, radius }) => distance(point, center) < radius - EPSILON)
      ? terrain?.costAt(point) ?? 1 : Infinity,
  }
  const detour = findBattleRoute(state, origin, rejoin, detourTerrain)
  if (detour) {
    unit.path = [...detour, ...unit.path.slice(remaining <= 20 ? 1 : 0)]
    unit.blockedTicks = 0
  }
}

function rerouteGroupMove(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  const { position: origin, destination } = unit
  const persistent = (unit.blockedTicks ?? 0) >= 4 * TICKS_PER_SECOND
  const reach = persistent ? 40 : 35
  const neighbors = state.units.filter((other) => other !== unit && isPresent(other) && distance(other.position, origin) < reach)
    .map((other) => ({ center: other.position, radius: formationRadius(state, other.position, terrain) + 4 }))
  if (!neighbors.length) return
  const breachId = unit.order.type === 'move' ? unit.order.viaBreach : undefined
  const section = breachId && state.spec.siege?.sections?.find(({ id }) => id === breachId)
  const wall = section && wallSegment(state, section.wallId)
  if (section && wall && unit.destination
    && insideBattleCourt(state, origin, wall.layer) !== insideBattleCourt(state, unit.destination, wall.layer)) {
    const passage = sectionPassage(state, section)
    if (distance(origin, passage.position) < 3 || (unit.blockedTicks ?? 0) % (2 * TICKS_PER_SECOND)) return
    const obstacles = neighbors.map(({ center, radius }) => ({
      center, radius: Math.min(radius, Math.max(0, distance(center, origin) - 0.1)),
    }))
    const detourTerrain: BattleTerrain = { costAt: (point) => obstacles.some(({ center, radius }) => distance(center, point) < radius)
      ? Infinity : terrain?.costAt(point) ?? 1 }
    const route = findBattlePassageRoute(state, origin, { ...passage, layer: wall.layer }, unit.destination, detourTerrain)
    if (route) unit.path = route
    return
  }
  // Skip nearby or occupied waypoints so the unit can route around the entire front line.
  const ahead = unit.path.findIndex((point) => distance(origin, point) >= 16
    && (!persistent || neighbors.every(({ center, radius }) => distance(center, point) >= radius - EPSILON)))
  const rejoinIndex = ahead >= 0 ? ahead : unit.path.length - 1
  const rejoin = unit.path[rejoinIndex]
  const heading = direction(origin, rejoin)
  const span = persistent ? 36 : 24
  const clipped = (!persistent || rejoinIndex === 0) && distance(origin, rejoin) > span
  const routeEnd = clipped ? add(origin, scale(heading, span)) : rejoin
  const obstacles = neighbors.map(({ center, radius }) => ({ center, radius: Math.min(distance(center, origin), distance(center, routeEnd), radius) }))
  const detourMargin = Math.min(36, 12 + obstacles.length * 4)
  const withinCorridor = (point: BattlePoint) => point.every((coordinate, axis) =>
    coordinate >= Math.min(origin[axis], routeEnd[axis]) - detourMargin
    && coordinate <= Math.max(origin[axis], routeEnd[axis]) + detourMargin)
  const detourTerrain: BattleTerrain = {
    costAt: (point) => withinCorridor(point) && battleWidthClear(state, point, heading, terrain)
      && !obstacles.some(({ center, radius }) => distance(point, center) < radius - EPSILON) ? terrain?.costAt(point) ?? 1 : Infinity,
  }
  const detour = findBattleRoute(state, origin, routeEnd, detourTerrain, 0)
  if (detour) {
    const tail = clipped ? rejoinIndex : rejoinIndex + 1
    unit.path = [...detour, ...unit.path.slice(tail)]
    unit.blockedTicks = 0
  } else if (persistent && !breachId && state.spec.tacticalRules === 'paced'
    && destination && distance(origin, destination) <= 18
    && state.units.some((other) => other !== unit && other.side === unit.side && isPresent(other)
      && other.order.type === 'hold' && distance(other.position, destination) <= 12)
    && !crossesWall(state, origin, destination)
    && footprintLineFits(origin, destination, (point) => footprintFits(point, 5, (sample) =>
      Number.isFinite(battleTravelCost(state, sample, terrain))))) {
    // A formation already on the destination ground can take the nearest
    // open space when allies seal off its reserved slot.
    hold(unit)
  }
}

export function movementSpeed(state: BattleState, unit: BattleUnit): number {
  const kind = battleUnitCombatKind(unit)
  const baseSpeed = LAND_UNITS[kind].speed * landWeatherModifiers(state.spec.weather, kind).speed
  if (state.spec.tacticalRules !== 'paced' && unit.pace === undefined && unit.formation === undefined) return baseSpeed
  const pace = unit.routed ? 0.94 : battleUnitPace(unit) === 'run' ? 0.98 : 0.68
  const formation = unit.formation === 'column' ? 1.06 : 1
  return baseSpeed * pace * formation * (1 - 0.0018 * (unit.fatigue ?? 0))
}

export function updateFatigue(state: BattleState, unit: BattleUnit, moved: boolean): void {
  const fatigue = unit.fatigue ?? 0
  const running = moved && battleUnitPace(unit) === 'run' && !unit.wallTraversal
  const change = running ? 1.65 * landWeatherModifiers(state.spec.weather, battleUnitCombatKind(unit)).fatigue
    : moved ? -0.3 : unit.order.type === 'hold' ? -1.7 : -0.6
  const next = Math.max(0, Math.min(100, Math.round((fatigue + change / TICKS_PER_SECOND) * 1000) / 1000))
  if (next) unit.fatigue = next
  else delete unit.fatigue
}

export function travel(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  if (unit.footPosition && distance(unit.footPosition, unit.position) >= 18) return
  let budget = movementSpeed(state, unit) / TICKS_PER_SECOND
  const wedge = unit.formation === 'wedge' && battleUnitCanUseWedge(unit)
  while (unit.path.length && budget > EPSILON) {
    const waypoint = unit.path[0]
    const remaining = distance(unit.position, waypoint)
    if (remaining <= EPSILON) {
      unit.path.shift()
      continue
    }
    const heading = direction(unit.position, waypoint)
    const nextGround = add(unit.position, scale(heading, Math.min(remaining / 2, 0.3)))
    const enemy = opposite(unit.side)
    const cavalry = battleUnitIsMounted(unit)
    const difference = heightDifference(nextGround, unit.position, terrain)
    const rise = Math.max(0, difference)
    const climbing = rise ? 1 + Math.min(0.55, rise * 2 / distance(unit.position, nextGround)) : 1
    const cost = battleTravelCost(state, nextGround, terrain)
      * climbing
      * (cavalry && terrain?.forestAt?.(nextGround) ? 1.65 : 1)
      * (cavalry && nearStructure(state, nextGround, 'stakes', enemy) ? 2.8 : 1)
      * (nearStructure(state, nextGround, 'earthwork', enemy) ? 1.35 : 1)
    if (wedge && dot(unit.facing, heading) < 0.8) unit.wedgeTurningUntil = state.tick + 12
    const rough = wedge && (cost > WEDGE_OPEN_COST || Math.abs(difference) > 0.11)
    const turning = wedge && (unit.wedgeTurningUntil ?? 0) > state.tick
    if (unit.wedgeTurningUntil && !turning) delete unit.wedgeTurningUntil
    const surface = cost * (rough ? 1.24 : 1) * (turning ? 1.32 : 1)
    const stride = Math.min(remaining, budget / surface)
    if (stride <= EPSILON) {
      waitForPassage(state, unit, terrain)
      return
    }
    const next = add(unit.position, scale(heading, stride))
    const unblocked = canAdvance(state, unit, next, terrain)
    const yielding = !unblocked && clearFriendlyPassage(state, unit, heading, next, terrain)
    if (unblocked || yielding && canAdvance(state, unit, next, terrain)) {
      unit.position = remaining - stride <= EPSILON ? waypoint : next
      unit.blockedTicks = 0
      if (remaining - stride <= EPSILON) unit.path.shift()
      if (unit.order.type !== 'back') unit.facing = heading
      if (wedge) buildWedgeCharge(state, unit, heading, stride, !rough && !turning && !yielding, terrain)
      budget -= stride * surface
      continue
    }
    if (wedge) delete unit.wedgeCharge
    if (yielding) return
    // Sidestepping into the same sub-step at a sharp bend can loop forever.
    // Aim at the next waypoint only when the swept formation fits. Preserve
    // forced passage markers and let canAdvance check traffic on every stride.
    if (state.spec.siege?.walls?.length && remaining < 0.6 && unit.path.length > 1
      && !(unit.order.type === 'move' && unit.order.viaBreach)
      && Number.isFinite(segmentCost(state, unit.position, unit.path[1], terrain, unit.formation === 'column' ? 1.5 : 2))) {
      unit.path.shift()
      continue
    }
    const flank = tangent(heading)
    for (const side of [-1, 1]) {
      const angled = direction([0, 0], add(heading, scale(flank, side * 2)))
      const detour = add(unit.position, scale(angled, stride))
      if (!canAdvance(state, unit, detour, terrain)) continue
      unit.position = detour
      if (unit.order.type !== 'back') unit.facing = angled
      if (unit.groupMove) waitForPassage(state, unit, terrain)
      else unit.blockedTicks = 0
      return
    }
    waitForPassage(state, unit, terrain)
    return
  }
  if (!unit.path.length && (unit.order.type === 'move' || unit.order.type === 'back')) hold(unit)
}

export function progressMountedFoot(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  const foot = battleUnitFootCohort(unit)
  if (!foot || unit.strength <= 0) return
  const trail = unit.footTrail ??= []
  if (distance(trail.at(-1) ?? foot.position, unit.position) >= 3) trail.push(unit.position)
  const separation = distance(foot.position, unit.position)
  if (separation <= 7 && !crossesWall(state, foot.position, unit.position)) return
  while (trail.length > 1 && distance(foot.position, trail[0]) <= 0.1) trail.shift()
  const target = trail[0] ?? unit.position
  const remaining = distance(foot.position, target)
  if (remaining <= EPSILON) return
  const heading = direction(foot.position, target)
  const cost = Math.max(MIN_BATTLE_TRAVEL_COST, battleTravelCost(state, add(foot.position, scale(heading, Math.min(remaining, 0.25))), terrain))
  const stride = Math.min(remaining, movementSpeed(state, foot) / TICKS_PER_SECOND / cost)
  const next = stride === remaining ? target : add(foot.position, scale(heading, stride))
  if (stride > EPSILON && canAdvance(state, foot, next, terrain)) {
    unit.footPosition = next
    unit.footFacing = heading
    if (stride === remaining) trail.shift()
  } else if (state.tick % 10 === 0) {
    const detour = findBattleRoute(state, foot.position, target, terrain, foot.formation === 'column' ? 1.5 : 2, { maxSampleDistance: 0.4 })
    if (detour) unit.footTrail = [...detour, ...trail.slice(1)]
  }
}
