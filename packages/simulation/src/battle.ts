import { add, battlePathCost, battleTravelCost, battleWidthClear, compareBattleIds, crossesWall, direction, distance, dot, findBattleRoute, scale, subtract, tangent } from './battle-navigation'
import { footprintFits, footprintLineFits, nearbyBattlePoints } from './battle-placement'

export const BATTLE_TICK_MS = 50
const TICKS_PER_SECOND = 1000 / BATTLE_TICK_MS
const CLASH_TICKS = 2 * TICKS_PER_SECOND
const COURTYARD_TICKS = 10 * TICKS_PER_SECOND
const COURTYARD_RADIUS = 16
const MELEE_RANGE = 10
const WOODLAND_SPOT_RANGE = 24
const WOODLAND_REVEAL_TICKS = 5 * TICKS_PER_SECOND
const FRONT_LOSS_SIGHT = 32
const COMMANDER_LOSS_SIGHT = 48
const LOCAL_FORCE_RANGE = 24
const ROUT_MORALE = 18
const EPSILON = 1e-8

export const LAND_UNITS = {
  L: { name: 'Лёгкие мечники', figures: 30, speed: 12, attack: 11, defense: 2, morale: 70 },
  P: { name: 'Копейщики', figures: 24, speed: 10, attack: 10, defense: 3, morale: 75 },
  H: { name: 'Тяжёлые мечники', figures: 20, speed: 8, attack: 13, defense: 5, morale: 85 },
  B: { name: 'Лучники', figures: 20, speed: 11, attack: 8, defense: 1, morale: 60 },
  R: { name: 'Всадники', figures: 12, speed: 18, attack: 12, defense: 2, morale: 70 },
  S: { name: 'Осадная повозка', figures: 1, speed: 7, attack: 0, defense: 2, morale: 60 },
} as const

export const BATTLE_COMMANDER_GUARD = { figures: 5, attack: 10, defense: 4, morale: 88 } as const

export type BattlePoint = readonly [number, number]
export type BattleSide = 'attacker' | 'defender'
export type LandUnitKind = keyof typeof LAND_UNITS
export type BattleOrder =
  | { type: 'hold' }
  | { type: 'back' }
  | { type: 'gate' }
  | { type: 'move'; to: BattlePoint }
  | { type: 'attack'; targetId: string }

export interface BattleUnitSpec {
  id: string
  side: BattleSide
  kind: LandUnitKind
  strength: number
  position: BattlePoint
  facing?: BattlePoint
  morale?: number
  shield?: number
  rally?: boolean
  commander?: { id: string; name: string }
}

export interface BattleSpec {
  id: string
  kind: 'field' | 'assault'
  size: BattlePoint
  units: BattleUnitSpec[]
  approach: BattlePoint
  meeting?: BattlePoint
  moraleRules?: 'witness'
  gate?: {
    position: BattlePoint
    courtyard: BattlePoint
    strength: number
    openingWidth?: number
    wallWidth?: number
    depth?: number
    damageResistance?: number
  }
}

export interface BattleTerrain {
  costAt(point: BattlePoint): number
  blocksSight?(from: BattlePoint, to: BattlePoint): boolean
  forestAt?(point: BattlePoint): boolean
}

export interface BattleUnit extends BattleUnitSpec {
  facing: BattlePoint
  morale: number
  shield: number
  rallied: boolean
  order: BattleOrder
  path: BattlePoint[]
  destination: BattlePoint | null
  blockedTicks?: number
  groupMove?: true
  routed?: true
  ambushReady?: true
  revealedUntil?: number
}

export type BattleEndReason = 'attacker-routed' | 'defender-routed' | 'courtyard' | 'timeout' | 'withdrawal'

export interface BattleResult {
  id: string
  winner: BattleSide
  reason: BattleEndReason
  tick: number
  units: Record<string, number>
}

interface QueuedOrder {
  unitId: string
  order: BattleOrder
  destination: BattlePoint | null
  path: BattlePoint[]
  groupMove?: true
}

export type BattleEvent =
  | { type: 'order'; tick: number; unitId: string; order: BattleOrder; destination?: BattlePoint | null; path?: BattlePoint[]; internal?: boolean; groupMove?: true }
  | { type: 'clash'; tick: number; unitId: string; strength: number; morale: number; pressure?: number }
  | { type: 'rout'; tick: number; unitId: string }
  | { type: 'morale-shock'; tick: number; unitId: string; sources: string[]; loss: number; morale: number }
  | { type: 'gate-open'; tick: number }
  | { type: 'result'; tick: number; winner: BattleSide; reason: BattleEndReason }

export interface BattleState {
  id: string
  spec: BattleSpec
  tick: number
  units: BattleUnit[]
  pending: QueuedOrder[]
  gateStrength: number
  courtyardTicks: number
  result: BattleResult | null
  logs: BattleEvent[]
}

const HOLD: BattleOrder = { type: 'hold' }

function opposite(side: BattleSide): BattleSide {
  return side === 'attacker' ? 'defender' : 'attacker'
}

export function battleUnitCanAct(unit: Pick<BattleUnit, 'strength' | 'morale' | 'routed'>): boolean {
  return unit.strength > 0 && unit.morale > 0 && !unit.routed
}

export function battleUnitFigureLimit(unit: Pick<BattleUnitSpec, 'kind' | 'commander'>): number {
  return unit.commander ? BATTLE_COMMANDER_GUARD.figures : LAND_UNITS[unit.kind].figures
}

const isPresent = battleUnitCanAct

function isCombatant(unit: BattleUnit): boolean {
  return unit.kind !== 'S' && isPresent(unit)
}

function setupUnit(spec: BattleSpec, unit: BattleUnitSpec): BattleUnit {
  const face = direction([0, 0], unit.facing ?? scale(spec.approach, unit.side === 'attacker' ? 1 : -1))
  return {
    ...unit,
    facing: face,
    strength: Math.min(100, Math.max(0, Math.round(unit.strength))),
    morale: unit.morale ?? LAND_UNITS[unit.kind].morale,
    shield: unit.shield ?? 0,
    rallied: false,
    order: HOLD,
    path: [],
    destination: null,
    blockedTicks: 0,
  }
}

export function createBattle(spec: BattleSpec): BattleState {
  return {
    id: spec.id,
    spec,
    tick: 0,
    units: spec.units.map((unit) => setupUnit(spec, unit)),
    pending: [],
    gateStrength: Math.min(100, Math.max(0, spec.gate?.strength ?? 0)),
    courtyardTicks: 0,
    result: null,
    logs: [],
  }
}

export function deployBattleUnit(state: BattleState, unitId: string, point: BattlePoint, terrain?: BattleTerrain): boolean {
  const unit = state.units.find(({ id }) => id === unitId)
  if (!unit || !isPresent(unit) || state.tick || state.result || !formationFits(state, point, terrain)) return false
  if (formationsOverlap(state, unit, point, terrain)) return false
  const original = state.spec.units.find(({ id }) => id === unitId)
  if (!original) return false
  const gate = state.spec.gate
  if (gate?.depth && state.gateStrength > 0) {
    const axis = direction(gate.position, gate.courtyard)
    const insideCourt = (position: BattlePoint) => {
      const local = subtract(position, gate.position)
      const depth = dot(local, axis)
      return depth > 0 && depth < gate.depth! && Math.abs(dot(local, tangent(axis))) < (gate.wallWidth ?? 64) / 2
    }
    if (insideCourt(original.position) !== insideCourt(point)) return false
  }
  const fits = (position: BattlePoint) => distance(position, original.position) <= EPSILON || formationFits(state, position, terrain)
  if (!footprintLineFits(original.position, point, fits)) {
    const footprintTerrain = { costAt: (position: BattlePoint) => fits(position) ? battleTravelCost(state, position, terrain) : Infinity }
    if (!findBattleRoute(state, original.position, point, footprintTerrain, 0)) return false
  }
  unit.position = point
  state.pending = state.pending.filter((queued) => queued.unitId !== unitId)
  return true
}

export function resetBattleDeployment(state: BattleState): void {
  if (state.tick || state.result) return
  state.units = state.spec.units.map((unit) => setupUnit(state.spec, unit))
  state.pending = []
}

function gateRange(unit: BattleUnit): number {
  return unit.kind === 'S' ? 14 : 8
}

function gateSlot(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): { point: BattlePoint; path: BattlePoint[] } | null {
  const gate = state.spec.gate!
  const axis = direction(gate.position, gate.courtyard)
  const across = tangent(axis)
  const index = state.units.filter((other) => other.side === unit.side && isPresent(other)).indexOf(unit)
  const slots = [0, -0.78, 0.78, -1.32, 1.32, -0.4, 0.4, 0]
  const radius = gateRange(unit) - 0.25
  const angle = slots[Math.max(0, index) % slots.length]
  const point = add(gate.position, add(scale(axis, -radius * Math.cos(angle)), scale(across, radius * Math.sin(angle))))
  const path = findBattleRoute(state, unit.position, point, terrain)
  return path ? { point, path } : null
}

function hasLineOfSight(state: BattleState, a: BattlePoint, b: BattlePoint, terrain?: BattleTerrain): boolean {
  return !crossesWall(state, a, b) && !terrain?.blocksSight?.(a, b)
}

function attackRange(unit: BattleUnit): number {
  return unit.kind === 'B' ? 56 : MELEE_RANGE
}

function inWoodlandCover(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  return unit.order.type === 'hold' && unit.kind !== 'R' && unit.kind !== 'S'
    && (unit.revealedUntil ?? 0) <= state.tick && !!terrain?.forestAt?.(unit.position)
}

export function battleUnitVisibleTo(state: BattleState, unit: BattleUnit, viewer: BattleSide, terrain?: BattleTerrain): boolean {
  return unit.side === viewer || !inWoodlandCover(state, unit, terrain)
    || state.units.some((observer) => observer.side === viewer && isCombatant(observer)
      && distance(observer.position, unit.position) <= WOODLAND_SPOT_RANGE
      && hasLineOfSight(state, observer.position, unit.position, terrain))
}

function prepareWoodlandAmbushes(state: BattleState, terrain?: BattleTerrain): void {
  if (!terrain?.forestAt) return
  for (const unit of state.units) {
    if (!isCombatant(unit) || !inWoodlandCover(state, unit, terrain)) delete unit.ambushReady
    else if (!unit.ambushReady && !battleUnitVisibleTo(state, unit, opposite(unit.side), terrain)) unit.ambushReady = true
  }
}

function inRange(state: BattleState, unit: BattleUnit, enemy: BattleUnit, terrain?: BattleTerrain, range = attackRange(unit)): boolean {
  const gap = distance(unit.position, enemy.position)
  return isPresent(enemy) && gap <= range + EPSILON
    && (gap <= MELEE_RANGE || battleUnitVisibleTo(state, enemy, unit.side, terrain))
    && hasLineOfSight(state, unit.position, enemy.position, terrain)
}

function prepareOrder(state: BattleState, unit: BattleUnit, order: BattleOrder, terrain?: BattleTerrain): QueuedOrder | null {
  let destination: BattlePoint | null = null
  let path: BattlePoint[] | null = []
  switch (order.type) {
    case 'move':
      destination = order.to
      path = findBattleRoute(state, unit.position, destination, terrain)
      break
    case 'back': {
      const retreat = scale(direction([0, 0], state.spec.approach), unit.side === 'attacker' ? -1 : 1)
      for (let length = 20; length >= 4; length -= 4) {
        const candidate = add(unit.position, scale(retreat, length))
        const route = findBattleRoute(state, unit.position, candidate, terrain)
        if (route) {
          destination = candidate
          path = route
          break
        }
      }
      if (!destination) return null
      break
    }
    case 'attack': {
      if (unit.kind === 'S') return null
      const enemy = state.units.find(({ id }) => id === order.targetId)
      if (!enemy || enemy.side === unit.side || !isPresent(enemy) || !battleUnitVisibleTo(state, enemy, unit.side, terrain)) return null
      destination = enemy.position
      if (!inRange(state, unit, enemy, terrain)) path = findBattleRoute(state, unit.position, destination, terrain)
      break
    }
    case 'gate': {
      if (!state.spec.gate || !state.gateStrength || unit.side !== 'attacker' || unit.commander) return null
      if (distance(unit.position, state.spec.gate.position) <= gateRange(unit) + EPSILON
        && dot(subtract(unit.position, state.spec.gate.position), direction(state.spec.gate.position, state.spec.gate.courtyard)) < 0) break
      const slot = gateSlot(state, unit, terrain)
      if (!slot) return null
      destination = slot.point
      path = slot.path
      break
    }
  }
  return path ? { unitId: unit.id, order, destination, path } : null
}

export function issueBattleOrder(state: BattleState, unitId: string, order: BattleOrder, terrain?: BattleTerrain): boolean {
  if (state.result) return false
  const unit = state.units.find(({ id }) => id === unitId)
  if (!unit || !isPresent(unit)) return false
  const queued = prepareOrder(state, unit, order, terrain)
  if (!queued) return false
  queueBattleOrder(state, queued)
  return true
}

function queueBattleOrder(state: BattleState, queued: QueuedOrder) {
  state.pending = state.pending.filter((previous) => previous.unitId !== queued.unitId)
  state.pending.push(queued)
}

export function issueGroupBattleMove(state: BattleState, unitIds: readonly string[], target: BattlePoint, terrain?: BattleTerrain): number {
  if (state.result) return 0
  const selectedIds = new Set(unitIds)
  const units = state.units.filter((unit) => selectedIds.has(unit.id) && isPresent(unit))
  if (!units.length) return 0
  if (units.length === 1) return Number(issueBattleOrder(state, units[0].id, { type: 'move', to: target }, terrain))
  if (!Number.isFinite(battleTravelCost(state, target, terrain))) return 0
  const positions = [...nearbyBattlePoints(target, units.length >= 4 ? 12 : 8)]
  const ranked = units.map((unit) => {
    const path = findBattleRoute(state, unit.position, target, terrain)
    return { unit, cost: path ? battlePathCost(state, unit.position, path, terrain) : Infinity }
  }).sort((a, b) => (a.cost === b.cost ? compareBattleIds(a.unit, b.unit) : a.cost - b.cost))
  let accepted = 0
  for (const { unit } of ranked) {
    for (const point of positions) {
      if (!formationFits(state, point, terrain) || formationsOverlap(state, unit, point, terrain)) continue
      const radius = formationRadius(state, point, terrain)
      const reserved = state.units.some((other) => {
        if (other.id === unit.id || !isPresent(other)) return false
        const next = state.pending.find(({ unitId }) => unitId === other.id)
        const destination = next ? next.destination : other.destination
        return destination && distance(destination, point) < radius + formationRadius(state, destination, terrain) - EPSILON
      })
      if (reserved) continue
      const queued = prepareOrder(state, unit, { type: 'move', to: point }, terrain)
      if (!queued) continue
      queueBattleOrder(state, { ...queued, groupMove: true })
      accepted++
      break
    }
  }
  return accepted
}

function setOrder(state: BattleState, unit: BattleUnit, queued: QueuedOrder, internal = false): void {
  unit.order = queued.order
  unit.destination = queued.destination
  unit.path = queued.path
  unit.blockedTicks = 0
  if (queued.groupMove) unit.groupMove = true
  else delete unit.groupMove
  state.logs.push({
    type: 'order', tick: state.tick, unitId: unit.id, order: unit.order,
    destination: queued.destination, path: [...queued.path], ...(internal ? { internal } : {}),
    ...(queued.groupMove ? { groupMove: true } : {}),
  })
}

function hold(unit: BattleUnit): void {
  unit.order = HOLD
  unit.destination = null
  unit.path = []
  unit.blockedTicks = 0
  delete unit.groupMove
}

function guardCourtyard(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  const gate = state.spec.gate
  if (!gate || state.gateStrength > 0 || distance(unit.position, gate.courtyard) <= COURTYARD_RADIUS + EPSILON) {
    return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  }
  if (unit.kind === 'S' || unit.order.type === 'move' || state.tick % TICKS_PER_SECOND !== 1) return null
  const spots = [...nearbyBattlePoints(gate.courtyard, 8)]
    .filter((point) => distance(point, gate.courtyard) <= COURTYARD_RADIUS + EPSILON)
    .sort((a, b) => distance(unit.position, a) - distance(unit.position, b))
  for (const point of spots) {
    if (!formationFits(state, point, terrain) || formationsOverlap(state, unit, point, terrain)) continue
    if (state.units.some((other) => other !== unit && other.destination && distance(other.destination, point) < 8)) continue
    const order = prepareOrder(state, unit, { type: 'move', to: point }, terrain)
    if (order) return order
  }
  return null
}

function draftAIOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (unit.commander) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  if (unit.side === 'defender') return guardCourtyard(state, unit, terrain)
  if (state.gateStrength > 0) {
    return unit.order.type === 'gate' || state.tick % TICKS_PER_SECOND !== 1 ? null : prepareOrder(state, unit, { type: 'gate' }, terrain)
  }
  if (unit.kind === 'S' || unit.order.type === 'gate') return null
  if (unit.order.type === 'move' && state.spec.gate && unit.destination
    && distance(unit.destination, state.spec.gate.courtyard) <= EPSILON) return null
  if (unit.order.type === 'attack') {
    const { targetId } = unit.order
    if (state.units.some((enemy) => enemy.id === targetId && isPresent(enemy) && battleUnitVisibleTo(state, enemy, unit.side, terrain))) return null
  } else if (state.tick % TICKS_PER_SECOND !== 1) return null
  const opponents = state.units.filter((enemy) => enemy.side !== unit.side && isPresent(enemy)
    && battleUnitVisibleTo(state, enemy, unit.side, terrain))
  if (!opponents.length && terrain?.forestAt && state.spec.meeting) {
    if (unit.order.type === 'move' && unit.path.length) return null
    const axis = state.spec.approach
    const across = tangent(axis)
    const slot = state.units.filter(({ side }) => side === unit.side).indexOf(unit)
    const point = add(state.spec.meeting, add(scale(axis, distance(unit.position, state.spec.meeting) < 32 ? 43 : 0), scale(across, (slot % 5 - 2) * 9)))
    return prepareOrder(state, unit, { type: 'move', to: point }, terrain)
  }
  const near = opponents.sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))
  let best: QueuedOrder | null = null
  let cost = Infinity
  for (const enemy of near) {
    if (inRange(state, unit, enemy, terrain)) return prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
    if (distance(unit.position, enemy.position) * 0.7 > cost) break
    const command = prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
    if (!command) continue
    const nextCost = battlePathCost(state, unit.position, command.path, terrain)
    if (nextCost < cost) {
      best = command
      cost = nextCost
    }
  }
  return best
}

function formationRadius(state: BattleState, point: BattlePoint, terrain?: BattleTerrain): number {
  const gate = state.spec.gate
  if (gate && distance(point, gate.position) <= 12) return 2.5
  return [[-4, 0], [4, 0], [0, -4], [0, 4]].some(([x, z]) => !Number.isFinite(battleTravelCost(state, add(point, [x, z]), terrain))) ? 2 : 4
}

function formationFits(state: BattleState, point: BattlePoint, terrain?: BattleTerrain): boolean {
  return footprintFits(point, formationRadius(state, point, terrain), (sample) => (
    Number.isFinite(battleTravelCost(state, sample, terrain)) && !crossesWall(state, point, sample)
  ))
}

function formationsOverlap(state: BattleState, unit: BattleUnit, point: BattlePoint, terrain?: BattleTerrain): boolean {
  const radius = formationRadius(state, point, terrain)
  return state.units.some((other) => other.id !== unit.id && isPresent(other)
    && distance(other.position, point) < radius + formationRadius(state, other.position, terrain) - EPSILON)
}

function canAdvance(state: BattleState, unit: BattleUnit, next: BattlePoint, terrain?: BattleTerrain): boolean {
  if (!Number.isFinite(battleTravelCost(state, next, terrain)) || crossesWall(state, unit.position, next)
    || !battleWidthClear(state, next, direction(unit.position, next), terrain)) return false
  const radius = formationRadius(state, next, terrain)
  return state.units.every((other) => {
    if (other === unit || !isPresent(other)) return true
    const separation = distance(other.position, next)
    if (separation >= radius + 4 - EPSILON || separation >= distance(other.position, unit.position)) return true
    return separation >= radius + formationRadius(state, other.position, terrain) - EPSILON
  })
}

function waitForPassage(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  unit.blockedTicks = (unit.blockedTicks ?? 0) + 1
  const origin = unit.position
  const waypoint = unit.path[0]
  if (unit.blockedTicks % TICKS_PER_SECOND !== 0) return
  const gate = state.spec.gate
  if (gate && state.gateStrength === 0 && distance(origin, gate.position) <= 24) {
    const axis = direction(gate.position, gate.courtyard)
    const depth = (point: BattlePoint) => dot(subtract(point, gate.position), axis)
    if (unit.destination && depth(origin) > EPSILON && depth(waypoint) < depth(origin) && depth(unit.destination) > depth(origin)) {
      const forward = findBattleRoute(state, origin, unit.destination, terrain)
      if (forward) unit.path = forward
    }
    return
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
  const origin = unit.position
  const persistent = (unit.blockedTicks ?? 0) >= 4 * TICKS_PER_SECOND
  const reach = persistent ? 40 : 35
  const neighbors = state.units.filter((other) => other !== unit && isPresent(other) && distance(other.position, origin) < reach)
    .map((other) => ({ center: other.position, radius: formationRadius(state, other.position, terrain) + 4 }))
  if (!neighbors.length) return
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
  }
}

function travel(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  let budget = LAND_UNITS[unit.kind].speed / TICKS_PER_SECOND
  while (unit.path.length && budget > EPSILON) {
    const waypoint = unit.path[0]
    const remaining = distance(unit.position, waypoint)
    if (remaining <= EPSILON) {
      unit.path.shift()
      continue
    }
    const heading = direction(unit.position, waypoint)
    const nextGround = add(unit.position, scale(heading, Math.min(remaining / 2, 0.3)))
    const surface = battleTravelCost(state, nextGround, terrain)
      * (unit.kind === 'R' && terrain?.forestAt?.(nextGround) ? 1.65 : 1)
    const stride = Math.min(remaining, budget / surface)
    if (stride <= EPSILON) {
      waitForPassage(state, unit, terrain)
      return
    }
    const next = add(unit.position, scale(heading, stride))
    if (canAdvance(state, unit, next, terrain)) {
      unit.position = remaining - stride <= EPSILON ? waypoint : next
      unit.blockedTicks = 0
      if (remaining - stride <= EPSILON) unit.path.shift()
      if (unit.order.type !== 'back') unit.facing = heading
      budget -= stride * surface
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

function breachOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  const gate = state.spec.gate!
  if (unit.kind === 'S') return prepareOrder(state, unit, HOLD, terrain)
  const order = { type: 'move', to: gate.courtyard } as const
  const normal = direction(gate.position, gate.courtyard)
  const across = tangent(normal)
  const relative = subtract(unit.position, gate.position)
  const offset = dot(relative, across)
  if (dot(relative, normal) < 0 && Math.abs(offset) > 2) {
    // Approach the aperture from its centre instead of converging across its mouth.
    const staging = add(add(gate.position, scale(normal, -12)), scale(across, offset))
    const entrance = add(gate.position, scale(normal, -8))
    const approach = findBattleRoute(state, unit.position, staging, terrain)
    const alignment = approach && findBattleRoute(state, staging, entrance, terrain)
    const entry = alignment && findBattleRoute(state, entrance, gate.courtyard, terrain)
    if (approach && alignment && entry) return { unitId: unit.id, order, destination: gate.courtyard, path: [...approach, ...alignment, ...entry] }
  }
  return prepareOrder(state, unit, order, terrain)
}

function progressUnit(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  if (unit.routed && unit.strength > 0) {
    if (unit.path.length) travel(state, unit, terrain)
    return
  }
  if (!isPresent(unit)) return
  const order = unit.order
  if (order.type === 'hold') return
  if (order.type === 'gate' && !state.gateStrength) {
    const command = breachOrder(state, unit, terrain)
    if (command) setOrder(state, unit, command, true)
    else hold(unit)
  }
  if (order.type === 'attack') {
    const enemy = state.units.find(({ id }) => id === order.targetId)
    if (!enemy || !isPresent(enemy)) {
      hold(unit)
      return
    }
    if (!battleUnitVisibleTo(state, enemy, unit.side, terrain)) {
      if (unit.path.length) travel(state, unit, terrain)
      else hold(unit)
      return
    }
    const contact = closestTarget(state, unit, terrain)
    if (contact) {
      unit.blockedTicks = 0
      unit.facing = direction(unit.position, contact.position)
      return
    }
    const shifted = unit.destination && distance(unit.destination, enemy.position) > 4
    if (!unit.path.length || (shifted && state.tick % TICKS_PER_SECOND === 0)) {
      const path = findBattleRoute(state, unit.position, enemy.position, terrain)
      if (!path) {
        hold(unit)
        return
      }
      unit.path = path
      unit.destination = enemy.position
    }
  }
  travel(state, unit, terrain)
}

function stopAtContact(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  if ((unit.order.type !== 'move' && unit.order.type !== 'back') || !unit.path.length) return
  const heading = direction(unit.position, unit.path[0])
  const enemyAhead = state.units.some((enemy) => enemy.side !== unit.side && inRange(state, unit, enemy, terrain, MELEE_RANGE)
    && dot(subtract(enemy.position, unit.position), heading) > 0)
  if (enemyAhead) hold(unit)
}

function closestTarget(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  const candidates = state.units.filter((enemy) => enemy.side !== unit.side && inRange(state, unit, enemy, terrain))
  const targetId = unit.order.type === 'attack' ? unit.order.targetId : undefined
  const melee = unit.kind === 'B' ? candidates.filter((enemy) => distance(unit.position, enemy.position) <= MELEE_RANGE) : []
  if (targetId) {
    const preferred = (melee.length ? melee : candidates).find(({ id }) => id === targetId)
    if (preferred || melee.length === 0) return preferred
  }
  return (melee.length ? melee : candidates).sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))[0]
}

function classBonus(kind: LandUnitKind, enemy: LandUnitKind): number {
  if (kind === 'L' && enemy === 'P') return 2
  if (kind === 'P' && enemy === 'R') return 5
  if (kind === 'R' && enemy === 'B') return 3
  return 0
}

function loseMorale(unit: BattleUnit, loss: number): void {
  const previous = unit.morale
  unit.morale -= loss
  if (unit.strength > 0 && unit.rally && !unit.rallied && (unit.kind === 'L' || unit.kind === 'P') && previous > 50 && unit.morale <= 50) {
    unit.morale += 4
    unit.rallied = true
  }
  unit.morale = Math.max(0, Math.min(100, unit.morale))
}

function routIfShaken(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  if (!state.spec.moraleRules || !unit.strength || unit.routed || unit.morale > (unit.commander ? 12 : ROUT_MORALE)) return false
  hold(unit)
  unit.routed = true
  const away = scale(direction([0, 0], state.spec.approach), unit.side === 'attacker' ? -1 : 1)
  for (const length of [48, 32, 20, 10]) {
    const destination = add(unit.position, scale(away, length))
    const path = findBattleRoute(state, unit.position, destination, terrain)
    if (!path) continue
    unit.order = { type: 'back' }
    unit.destination = destination
    unit.path = path
    break
  }
  state.logs.push({ type: 'rout', tick: state.tick, unitId: unit.id })
  return true
}

function witnessDefeat(state: BattleState, defeated: readonly BattleUnit[], terrain?: BattleTerrain): void {
  if (!defeated.length) return
  const axis = direction([0, 0], state.spec.approach)
  for (const witness of [...state.units].sort(compareBattleIds)) {
    if (!isCombatant(witness)) continue
    const forward = witness.side === 'attacker' ? axis : scale(axis, -1)
    const sources = defeated.filter((unit) => {
      if (unit.side !== witness.side) return false
      const gap = distance(witness.position, unit.position)
      return gap <= (unit.commander ? COMMANDER_LOSS_SIGHT : FRONT_LOSS_SIGHT)
        && (unit.commander || dot(subtract(unit.position, witness.position), forward) >= 2)
        && hasLineOfSight(state, witness.position, unit.position, terrain)
    })
    if (!sources.length) continue
    const loss = Math.min(20, sources.reduce((sum, unit) => sum + (unit.commander ? 15 : 6), 0))
    loseMorale(witness, loss)
    state.logs.push({ type: 'morale-shock', tick: state.tick, unitId: witness.id, sources: sources.map(({ id }) => id), loss, morale: witness.morale })
    // A witness who breaks here does not produce a second shock from the same clash.
    routIfShaken(state, witness, terrain)
  }
}

function localMoralePressure(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): number {
  let allies = 0
  let opponents = 0
  let enemyCount = 0
  for (const neighbor of state.units) {
    if (!isCombatant(neighbor) || distance(unit.position, neighbor.position) > LOCAL_FORCE_RANGE
      || (unit !== neighbor && !hasLineOfSight(state, unit.position, neighbor.position, terrain))) continue
    const strength = neighbor.strength * (neighbor.commander ? 0.5 : 1)
    if (neighbor.side === unit.side) allies += strength
    else {
      opponents += strength
      enemyCount++
    }
  }
  return enemyCount >= 2 && opponents > allies * 1.35 ? Math.min(5, 2 + Math.floor((opponents - allies) / 50)) : 0
}

function clash(state: BattleState, terrain?: BattleTerrain): void {
  const impacts = new Map<BattleUnit, { damage: number; rear: boolean; sources: number; ambush: boolean }>()
  const firedFromCover = new Set<BattleUnit>()
  let gateDamage = 0
  for (const unit of state.units) {
    if (!isPresent(unit)) continue
    if (unit.order.type === 'gate') {
      const gate = state.spec.gate!
      if (distance(unit.position, gate.position) <= gateRange(unit) + EPSILON
        && dot(subtract(unit.position, gate.position), direction(gate.position, gate.courtyard)) < 0) gateDamage += unit.kind === 'S' ? 10 : 2
      continue
    }
    if (!isCombatant(unit) || unit.order.type === 'move' || unit.order.type === 'back') continue
    const target = closestTarget(state, unit, terrain)
    if (!target) continue
    const rear = dot(target.facing, subtract(unit.position, target.position)) < -EPSILON
    const meleeArcher = unit.kind === 'B' && distance(unit.position, target.position) <= MELEE_RANGE
    const base = meleeArcher ? 3 : unit.commander ? BATTLE_COMMANDER_GUARD.attack : LAND_UNITS[unit.kind].attack
    const wooded = !!terrain?.forestAt?.(unit.position)
    const cavalry = unit.kind === 'R' && (wooded || terrain?.forestAt?.(target.position))
    const ambush = unit.ambushReady === true && wooded
    const power = (base + classBonus(unit.kind, target.kind) + (rear ? 2 : 0) + (ambush ? 4 : 0)) * (cavalry ? 0.68 : 1)
    const defense = target.commander ? BATTLE_COMMANDER_GUARD.defense : LAND_UNITS[target.kind].defense
    const damage = Math.max(1, Math.floor(power * (100 + unit.strength) / 200) - defense)
    const total = impacts.get(target) ?? { damage: 0, rear: false, sources: 0, ambush: false }
    total.damage += damage
    total.rear ||= rear
    total.ambush ||= ambush
    total.sources++
    impacts.set(target, total)
    if (wooded) firedFromCover.add(unit)
  }
  for (const unit of firedFromCover) {
    delete unit.ambushReady
    unit.revealedUntil = state.tick + WOODLAND_REVEAL_TICKS
  }
  const pressure = new Map<BattleUnit, number>()
  if (state.spec.moraleRules) {
    for (const [unit, impact] of impacts) {
      if (impact.damage > unit.shield && isCombatant(unit)) pressure.set(unit, localMoralePressure(state, unit, terrain))
    }
  }
  const defeated: BattleUnit[] = []
  for (const [unit, impact] of impacts) {
    const damage = Math.min(unit.strength, Math.max(0, impact.damage - unit.shield))
    unit.shield = Math.max(0, unit.shield - impact.damage)
    if (!damage) continue
    unit.strength -= damage
    const outnumbered = pressure.get(unit) ?? 0
    const loss = Math.ceil(0.75 * damage) + (impact.rear ? 4 : 0) + (impact.sources > 1 ? 2 : 0) + (impact.ambush ? 4 : 0) + outnumbered
    loseMorale(unit, loss)
    state.logs.push({ type: 'clash', tick: state.tick, unitId: unit.id, strength: unit.strength, morale: unit.morale,
      ...(outnumbered ? { pressure: outnumbered } : {}) })
    const routed = routIfShaken(state, unit, terrain)
    if (!routed && !isPresent(unit)) hold(unit)
    if (state.spec.moraleRules && unit.kind !== 'S' && (routed || unit.strength === 0)) defeated.push(unit)
  }
  witnessDefeat(state, defeated.sort(compareBattleIds), terrain)
  if (state.gateStrength > 0 && gateDamage > 0) {
    const resistance = Math.max(0, Math.min(0.75, state.spec.gate?.damageResistance ?? 0))
    const damage = Math.max(1, Math.round(gateDamage * (1 - resistance)))
    state.gateStrength = Math.max(0, state.gateStrength - damage)
    if (!state.gateStrength) state.logs.push({ type: 'gate-open', tick: state.tick })
  }
}

function finish(state: BattleState, winner: BattleSide, reason: BattleEndReason): void {
  state.result = {
    id: state.spec.id,
    winner,
    reason,
    tick: state.tick,
    units: Object.fromEntries(state.units.map(({ id, strength }) => [id, strength])),
  }
  state.logs.push({ type: 'result', tick: state.tick, winner, reason })
  state.pending = []
}

function checkOutcome(state: BattleState): void {
  const attackers = state.units.filter((unit) => unit.side === 'attacker' && !unit.commander && isCombatant(unit))
  const defenders = state.units.filter((unit) => unit.side === 'defender' && !unit.commander && isCombatant(unit))
  if (!attackers.length) return finish(state, 'defender', 'attacker-routed')
  if (!defenders.length) return finish(state, 'attacker', 'defender-routed')
  if (state.spec.gate && !state.gateStrength) {
    const center = state.spec.gate.courtyard
    const inCourtyard = (unit: BattleUnit) => distance(unit.position, center) <= COURTYARD_RADIUS + EPSILON
    state.courtyardTicks = attackers.some(inCourtyard) && !defenders.some(inCourtyard) ? state.courtyardTicks + 1 : 0
    if (state.courtyardTicks >= COURTYARD_TICKS) return finish(state, 'attacker', 'courtyard')
  }
  const tickLimit = TICKS_PER_SECOND * (state.spec.kind === 'assault' ? 240 : 180)
  if (state.tick >= tickLimit) finish(state, 'defender', 'timeout')
}

export function withdrawBattleSide(state: BattleState, side: BattleSide): void {
  if (!state.result) finish(state, opposite(side), 'withdrawal')
}

export function stepBattle(state: BattleState, terrain?: BattleTerrain, aiSides: readonly BattleSide[] = ['defender']): BattleState {
  if (state.result) return state
  state.tick++
  const queued = state.pending
  state.pending = []
  const botOrders = state.tick % 5 === 1 ? state.units.flatMap((unit) => {
    if (!isPresent(unit) || !aiSides.includes(unit.side) || queued.some(({ unitId }) => unitId === unit.id)) return []
    const order = draftAIOrder(state, unit, terrain)
    return order ? [order] : []
  }) : []
  for (const order of [...queued, ...botOrders]) {
    const unit = state.units.find(({ id }) => id === order.unitId)
    if (unit && isPresent(unit)) setOrder(state, unit, order)
  }
  for (const unit of [...state.units].sort(compareBattleIds)) progressUnit(state, unit, terrain)
  for (const unit of state.units) if (isPresent(unit)) stopAtContact(state, unit, terrain)
  prepareWoodlandAmbushes(state, terrain)
  if (state.tick % CLASH_TICKS === 0) clash(state, terrain)
  checkOutcome(state)
  return state
}

export function autoResolveBattle(spec: BattleSpec, terrain?: BattleTerrain): BattleState {
  const state = createBattle(spec)
  while (!state.result) stepBattle(state, terrain, ['attacker', 'defender'])
  return state
}
