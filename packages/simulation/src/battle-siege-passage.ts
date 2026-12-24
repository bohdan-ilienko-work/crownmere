import { formationFits, formationRadius, formationsOverlap } from './battle-formation-placement'
import {
  assaultLadder, gateTarget, sectionPassage, siegeAttackTarget, wallSectionMidpoint, wallSegment,
} from './battle-fortifications'
import type { GateTarget } from './battle-fortifications'
import type {
  BattlePoint, BattleSiegeEntry, BattleState, BattleTerrain, BattleUnit, BattleWallLayer, QueuedOrder,
} from './battle-model'
import {
  add, battleGateStrength, battlePathCost, battleTravelCost, battleWallSectionStrength, battleWidthClear,
  compareBattleIds, crossesWall, direction, distance, dot, findBattlePassageRoute, findBattleRoute,
  insideBattleCourt, scale, subtract, tangent,
} from './battle-navigation'
import { prepareOrder } from './battle-orders'
import { footprintLineFits, nearbyBattlePoints } from './battle-placement'
import { COURTYARD_RADIUS, EPSILON, MELEE_RANGE, TICKS_PER_SECOND } from './battle-rules'
import { freeSiegeSlot } from './battle-siege-position'
import { landUnitIsLobArtillery, landUnitIsRangedSiege } from './battle-siege-weapons'
import {
  attackRange, battleUnitAttackRange, battleUnitVisibleTo, canHitGate, closestTarget, gateRange,
  hasLineOfSight, unitSightPoint,
} from './battle-targeting'
import { HOLD, isCombatant, isPresent, landUnitCanFight } from './battle-units'

export function hasBreach(state: BattleState, attackers: readonly BattleUnit[] = state.units): boolean {
  return state.gateStrength === 0 || (state.spec.siege?.entries.some(({ id, kind }) => kind === 'gate' && battleGateStrength(state, id) === 0) ?? false)
    || (state.spec.siege?.sections?.some(({ id }) => battleWallSectionStrength(state, id) === 0) ?? false)
    || Boolean(state.spec.siege && attackers.some((unit) => unit.side === 'attacker' && isCombatant(unit) && insideBattleCourt(state, unit.position)))
}

function advanceBeyondPassage(state: BattleState, unit: BattleUnit, entry: BattleSiegeEntry, layer: BattleWallLayer): BattlePoint {
  const inward = direction(entry.outside, entry.inside)
  const inner = state.spec.siege?.walls?.some((wall) => wall.layer === 'inner')
  const center = state.spec.gate?.courtyard
  const objective = center && (layer === 'inner' || !inner) && landUnitCanFight(unit.kind) && unit.kind !== 'BAL'
  return objective ? center : add(entry.inside, scale(inward, 10))
}

function openApproachPosition(state: BattleState, unit: BattleUnit, entry: BattleSiegeEntry, layer: BattleWallLayer,
  to: BattlePoint, planned: readonly QueuedOrder[] | undefined, terrain?: BattleTerrain): boolean {
  if (!insideBattleCourt(state, to, layer) || distance(to, entry.position) < 7) return false
  if (planned) return freeSiegeSlot(state, unit, to, terrain, planned)
  // Automatic gate transitions are physical movement, including in old recordings.
  return formationFits(state, to, terrain) && !formationsOverlap(state, unit, to, terrain)
    && !state.units.some((other) => other !== unit && isPresent(other) && other.destination && distance(other.destination, to) < 8)
}

export function passLayerGate(state: BattleState, unit: BattleUnit, entry: BattleSiegeEntry, terrain?: BattleTerrain,
  planned?: readonly QueuedOrder[]): QueuedOrder | null {
  const layer = wallSegment(state, entry.wallId)?.layer ?? 'outer'
  const advance = advanceBeyondPassage(state, unit, entry, layer)
  for (const to of nearbyBattlePoints(advance, 9)) {
    if (distance(to, advance) > 18) break
    if (!openApproachPosition(state, unit, entry, layer, to, planned, terrain)) continue
    const path = prepareOrder(state, unit, { type: 'move', to }, terrain)
    if (path) return { ...path, groupMove: true }
  }
  return null
}

function assaultPassagePressure(state: BattleState, entry: BattleSiegeEntry, threats: readonly BattleUnit[], terrain?: BattleTerrain): number {
  const approach = [entry.outside, entry.position, entry.inside]
  let pressure = 0
  for (const enemy of threats) {
    const ranged = attackRange(enemy) > MELEE_RANGE
    const reach = ranged ? Math.min(42, battleUnitAttackRange(state, enemy)) : 25
    const sight = unitSightPoint(state, enemy)
    let danger = 0
    for (const point of approach) {
      const proximity = 1 - distance(enemy.position, point) / reach
      if (proximity > danger && hasLineOfSight(state, sight, point, terrain)) danger = proximity
    }
    pressure += danger * (ranged ? 28 : 38) * enemy.strength / 100
  }
  const temperament = state.spec.aiTemperaments?.attacker
  const caution = temperament === 'cautious' ? 1.45 : temperament === 'aggressive' ? 0.65 : 1
  return Math.min(95, pressure * caution)
}

interface AssaultEntrance {
  entry: BattleSiegeEntry
  rubble: boolean
  pressure: number
  crossing: number
}

const assaultEntrances = new WeakMap<BattleState, { tick: number; terrain?: BattleTerrain; layers: Map<BattleWallLayer, AssaultEntrance[]> }>()

function approachesForLayer(state: BattleState, layer: BattleWallLayer, gates: readonly BattleSiegeEntry[],
  breaches: readonly BattleSiegeEntry[], terrain?: BattleTerrain): readonly AssaultEntrance[] {
  let cached = assaultEntrances.get(state)
  if (cached?.tick !== state.tick || cached.terrain !== terrain) {
    cached = { tick: state.tick, terrain, layers: new Map() }
    assaultEntrances.set(state, cached)
  }
  const found = cached.layers.get(layer)
  if (found) return found
  const threats = state.units.filter((enemy) => enemy.side === 'defender' && isCombatant(enemy)
    && battleUnitVisibleTo(state, enemy, 'attacker', terrain))
  const approaches = [...gates.map((entry) => ({ entry, rubble: false })), ...breaches.map((entry) => ({ entry, rubble: true }))]
    .map(({ entry, rubble }) => ({
      entry, rubble, crossing: battlePathCost(state, entry.outside, [entry.position, entry.inside], terrain),
      pressure: assaultPassagePressure(state, entry, threats, terrain),
    })).filter(({ crossing }) => Number.isFinite(crossing))
  cached.layers.set(layer, approaches)
  return approaches
}

export function bestAssaultPassage(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, gates: readonly BattleSiegeEntry[],
  breaches: readonly BattleSiegeEntry[], terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[],
  maxApproach = Infinity): QueuedOrder | null {
  const allies = state.units.filter((other) => other !== unit && other.side === unit.side && isPresent(other))
  const newOrders = new Map(planned.map((command) => [command.unitId, command]))
  const rubbleTraffic = new Map<string, number>()
  const otherPaths: BattlePoint[][] = []
  for (const ally of allies) {
    const { order, path } = newOrders.get(ally.id) ?? ally
    if (order.type === 'move' && order.viaBreach) rubbleTraffic.set(order.viaBreach, (rubbleTraffic.get(order.viaBreach) ?? 0) + 1)
    else if (path.length) otherPaths.push(path)
  }
  const ordered = approachesForLayer(state, layer, gates, breaches, terrain)
    .filter(({ entry }) => distance(unit.position, entry.outside) <= maxApproach)
    .map(({ entry, rubble, pressure, crossing }) => {
      const advance = advanceBeyondPassage(state, unit, entry, layer)
      const traffic = rubble ? rubbleTraffic.get(entry.id) ?? 0
        : otherPaths.filter((path) => path.some((point) => distance(point, entry.position) <= 3)).length
      const penalty = pressure + Math.min(24, traffic * 6) + (rubble ? 4 : 0)
      const leadingDistance = distance(unit.position, entry.outside)
      const trailingDistance = distance(entry.inside, advance)
      const optimistic = 0.7 * (leadingDistance + Math.max(0, trailingDistance - 18)) + crossing + penalty
      const estimate = leadingDistance + trailingDistance + crossing + penalty
      return { entry, rubble, advance, penalty, optimistic, estimate, traffic }
    }).filter(({ entry, traffic }) => traffic < Math.max(3, Math.ceil(entry.openingWidth / 4))).sort((a, b) => a.estimate - b.estimate || compareBattleIds(a.entry, b.entry))

  let best: QueuedOrder | null = null
  let bestCost = Infinity
  let alternatives = 0
  for (const { entry, rubble, advance, penalty, optimistic } of ordered) {
    if (optimistic >= bestCost) continue
    if (best && alternatives++ >= 2) break
    let testedDestinations = 0
    for (const to of nearbyBattlePoints(advance, 9)) {
      if (distance(to, advance) > 18) break
      if (!openApproachPosition(state, unit, entry, layer, to, planned, terrain)) continue
      if (testedDestinations++ >= 3) break
      const path = findBattlePassageRoute(state, unit.position, { ...entry, layer }, to, terrain)
      if (!path) continue
      const cost = battlePathCost(state, unit.position, path, terrain) + penalty
      if (cost < bestCost) {
        bestCost = cost
        best = { unitId: unit.id, order: { type: 'move', to, ...(rubble ? { viaBreach: entry.id } : {}) },
          destination: to, path, groupMove: true }
      }
      break
    }
  }
  return best
}

export function expandedFortress(state: BattleState): boolean {
  return Boolean(state.spec.settlement?.fortifications && (state.spec.gate?.depth ?? 0) > 40)
}

/** Sidestep a jam without sending the whole assault back through the map-wide path search.
 * The detour is an ordinary recorded AI order. It never advances the formation through a
 * wall, changes the selected breach, or overrides a human player's queued movement. */
export function stalledSiegeApproach(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  const { position: origin, destination, path, order, blockedTicks = 0 } = unit
  if (!destination || !path.length || unit.commander || unit.wallStationId || unit.ladderDeployment
    || state.tick % TICKS_PER_SECOND !== 1 + (state.units.indexOf(unit) % 4) * 5) return null
  // Give defenders heading to different posts time to pass each other on a stair.
  if (order.type === 'wall' && blockedTicks < 2 * TICKS_PER_SECOND) return null

  const heading = direction(origin, path[0])
  const neighbors = state.units.filter((other) => other !== unit && isPresent(other) && !other.wallStationId
    && !other.wallTraversal && distance(other.position, origin) < 40 && battleUnitVisibleTo(state, other, unit.side, terrain))
  // Shuffling or replanning to the same occupied approach can reset the
  // movement block counter. Also detect columns meeting on that waypoint.
  const converging = (order.type === 'climb' || order.type === 'move' && order.viaBreach)
    && distance(origin, path[0]) < 10
  if (blockedTicks < TICKS_PER_SECOND / 2 && !neighbors.some((other) => distance(other.position, origin) < 8.5
    && dot(subtract(other.position, origin), heading) > 0
    && (!other.path.length || converging && distance(path[0], other.path[0]) < EPSILON))) return null
  const target = order.type === 'gate' ? gateTarget(state, order.gateId)
    : order.type === 'wall-section' || order.type === 'siege-tower' ? siegeAttackTarget(state, order) : undefined
  if (target && canHitGate(state, unit, origin, target, terrain)) return null
  if (isCombatant(unit)) {
    const enemy = closestTarget(state, unit, terrain)
    if (enemy) return order.type === 'attack' && enemy.id === order.targetId ? null
      : prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
  }

  // Rejoin a little farther down the *same* path. A blocked node in the movement
  // grid is often only 4 units away, too close to route around the blocking squad.
  const lateralClearance = unit.formation === 'column' ? 1.5 : 2
  const obstacles = neighbors.map((other) => ({ center: other.position, radius: formationRadius(state, other.position, terrain) }))
  const clear = (from: BattlePoint, to: BattlePoint) => {
    const axis = direction(from, to)
    if (crossesWall(state, from, to)) return false
    return footprintLineFits(from, to, (p) => Number.isFinite(battleTravelCost(state, p, terrain))
      && battleWidthClear(state, p, axis, terrain, lateralClearance)
      && obstacles.every(({ center, radius }) => distance(center, p) >= 8
        || distance(center, p) + EPSILON >= Math.min(radius + formationRadius(state, p, terrain), distance(origin, center))))
  }
  const redirected = (to: BattlePoint, route: BattlePoint[]): QueuedOrder => ({
    unitId: unit.id, order, destination: to, path: route, ...(unit.groupMove ? { groupMove: true } : {}),
  })
  if (target && unit.kind !== 'BAL' && distance(origin, target.position) < 20) {
    // Two rams may have picked the same point on the gate. Try its other shoulder.
    for (const angle of [0, -0.95, 0.95]) {
      const axis = add(scale(target.inward, -Math.cos(angle)), scale(tangent(target.inward), Math.sin(angle)))
      const point = add(target.position, scale(axis, gateRange(state, unit) + (target.towerRadius ?? 0) - 0.25))
      if (canHitGate(state, unit, point, target, terrain) && clear(origin, point)) return redirected(point, [point])
    }
  }
  const breach = order.type === 'move' && order.viaBreach
    ? state.spec.siege?.sections?.find(({ id }) => id === order.viaBreach) : undefined
  // Columns converging from opposite flanks can pin one another around the
  // approach waypoint. Keep the actual crossing, but skip a congested apron
  // when the formation already has a clear line to the opening.
  const entrance = breach ? sectionPassage(state, breach) : order.type === 'climb' ? assaultLadder(state, order.entryId) : undefined
  if (entrance && distance(origin, entrance.outside) < 10) {
    const crossing = breach ? entrance.position : entrance.outside
    const index = path.findIndex((point) => distance(point, crossing) < EPSILON)
    if (index > 0 && clear(origin, crossing)) return redirected(destination, path.slice(index))
    // Let the closest column pass first. A short physical sidestep and
    // return keeps the assigned route and records the manoeuvre for replays.
    const ahead = index >= 0 && neighbors.find((other) => {
      if (other.side !== unit.side || distance(other.position, origin) >= 9) return false
      const same = other.order.type === 'move' ? other.order.viaBreach === entrance.id
        : other.order.type === 'climb' && other.order.entryId === entrance.id
      return same && (distance(other.position, crossing) - distance(origin, crossing) || compareBattleIds(other, unit)) < 0
    })
    if (ahead) {
      const outward = direction(entrance.inside, entrance.outside)
      const away = direction(ahead.position, origin)
      for (const axis of [away, direction([0, 0], add(away, outward)), outward]) {
        const to = add(origin, scale(axis, 9))
        if (clear(origin, to)) return redirected(destination, [to, origin, ...path])
      }
    }
  }
  let next = 0
  while (next < path.length - 1 && distance(origin, path[next]) < 17
    && !(breach && distance(path[next], wallSectionMidpoint(breach)) < EPSILON)) next++
  const across = tangent(direction(origin, path[next]))
  const clipped = distance(origin, path[next]) > 28
  const rejoin = clipped ? add(origin, scale(direction(origin, path[next]), 24)) : path[next]
  const tail = path.slice(next + (clipped ? 0 : 1))
  for (const offset of [-10, 10, -18, 18]) {
    const shift = scale(across, offset)
    const side = add(origin, shift)
    if (!clear(origin, side)) continue
    const corner = add(rejoin, shift)
    if (clear(side, corner) && clear(corner, rejoin)) return redirected(destination, [side, corner, rejoin, ...tail])
  }
  // Release a sealed stair, ladder or gate slot so the next planning cycle can
  // allocate a different approach. Brief queues still wait their turn.
  const patience = (breach ? 1 : 3) * TICKS_PER_SECOND
  return blockedTicks >= patience ? prepareOrder(state, unit, HOLD, terrain) : null
}

export function parkSiegeVehicle(state: BattleState, unit: BattleUnit, entrance: GateTarget, terrain?: BattleTerrain): QueuedOrder | null {
  const apron = add(entrance.position, scale(entrance.inward, -18))
  const across = tangent(entrance.inward)
  const parking = [-12, 12, -20, 20].map((offset) => add(apron, scale(across, offset)))
    .sort((a, b) => distance(a, unit.position) - distance(b, unit.position))
  for (const to of parking) {
    if (!formationFits(state, to, terrain) || formationsOverlap(state, unit, to, terrain)) continue
    const command = prepareOrder(state, unit, { type: 'move', to }, terrain)
    if (command) return { ...command, groupMove: true }
  }
  return prepareOrder(state, unit, { type: 'back' }, terrain) ?? prepareOrder(state, unit, HOLD, terrain)
}

export function breachOrder(state: BattleState, unit: BattleUnit, gateId: string | undefined, terrain?: BattleTerrain): QueuedOrder | null {
  const gate = state.spec.gate!
  const entrance = gateTarget(state, gateId)
  if (!entrance) return null
  if (state.spec.siege?.walls?.length) {
    const entry = state.spec.siege.entries.find(({ id }) => id === entrance.id)
    const layer = wallSegment(state, entry?.wallId)?.layer
    const furtherWall = layer === 'outer' && state.spec.siege.walls.some((wall) => wall.layer === 'inner')
    if (entry && !landUnitIsLobArtillery(unit.kind) && (furtherWall || landUnitCanFight(unit.kind) && unit.kind !== 'BAL')) return passLayerGate(state, unit, entry, terrain)
  }
  const normal = entrance.inward
  const across = tangent(normal)
  if (unit.kind === 'RAM' && state.spec.settlement?.fortifications) return parkSiegeVehicle(state, unit, entrance, terrain)
  if (!landUnitCanFight(unit.kind) || landUnitIsRangedSiege(unit.kind)) return prepareOrder(state, unit, HOLD, terrain)
  if (expandedFortress(state)) {
    // Let each formation clear the opening before settling on its own place at the citadel.
    for (const to of nearbyBattlePoints(gate.courtyard, 12)) {
      if (distance(to, gate.courtyard) > COURTYARD_RADIUS) break
      const reserved = state.units.some((other) => other.id !== unit.id && isPresent(other) && other.destination
        && distance(other.destination, to) < 9)
      if (reserved || !formationFits(state, to, terrain) || formationsOverlap(state, unit, to, terrain)) continue
      const command = prepareOrder(state, unit, { type: 'move', to }, terrain)
      if (command) return { ...command, groupMove: true }
    }
  }
  const order = { type: 'move', to: gate.courtyard } as const
  const relative = subtract(unit.position, entrance.position)
  const offset = dot(relative, across)
  if (dot(relative, normal) < 0 && Math.abs(offset) > 2) {
    // Approach the aperture from its centre instead of converging across its mouth.
    const staging = add(add(entrance.position, scale(normal, -12)), scale(across, offset))
    const entryCenter = add(entrance.position, scale(normal, -8))
    const approach = findBattleRoute(state, unit.position, staging, terrain)
    const alignment = approach && findBattleRoute(state, staging, entryCenter, terrain)
    const entry = alignment && findBattleRoute(state, entryCenter, gate.courtyard, terrain)
    if (approach && alignment && entry) return { unitId: unit.id, order, destination: gate.courtyard, path: [...approach, ...alignment, ...entry] }
  }
  return prepareOrder(state, unit, order, terrain)
}
