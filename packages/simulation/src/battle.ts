import { add, BATTLE_FRONT_GATE, battleGateStrength, battlePathCost, battleTravelCost, battleWidthClear, compareBattleIds, crossesWall, direction, distance, dot, findBattleRoute, insideBattleCourt, scale, subtract, tangent } from './battle-navigation'
import { footprintFits, footprintLineFits, nearbyBattlePoints } from './battle-placement'
import type { SettlementPlan } from './settlement-plan'

export const BATTLE_TICK_MS = 50
const TICKS_PER_SECOND = 1000 / BATTLE_TICK_MS
const CLASH_TICKS = 2 * TICKS_PER_SECOND
const COURTYARD_TICKS = 10 * TICKS_PER_SECOND
export const COURTYARD_RADIUS = 16
const MELEE_RANGE = 10
const BALLISTA_MIN_RANGE = 12
const WOODLAND_SPOT_RANGE = 24
const WOODLAND_REVEAL_TICKS = 5 * TICKS_PER_SECOND
const FRONT_LOSS_SIGHT = 32
const COMMANDER_LOSS_SIGHT = 48
const LOCAL_FORCE_RANGE = 24
const ROUT_MORALE = 18
const EPSILON = 1e-8
const WALL_STAIRS_TICKS = 30
const WALL_ASSAULT_TICKS = 90

export const LAND_UNITS = {
  L: { name: 'Лёгкие мечники', figures: 50, speed: 12, attack: 11, defense: 2, morale: 70 },
  P: { name: 'Копейщики', figures: 50, speed: 10, attack: 10, defense: 3, morale: 75 },
  H: { name: 'Тяжёлые мечники', figures: 44, speed: 8, attack: 13, defense: 5, morale: 85 },
  B: { name: 'Лучники', figures: 46, speed: 11, attack: 8, defense: 1, morale: 60 },
  R: { name: 'Всадники', figures: 40, speed: 18, attack: 12, defense: 2, morale: 70 },
  S: { name: 'Осадная повозка', figures: 1, speed: 7, attack: 0, defense: 2, morale: 60 },
  RS: { name: 'Конные копейщики', figures: 40, speed: 17, attack: 13, defense: 3, morale: 75 },
  RB: { name: 'Конные лучники', figures: 40, speed: 20, attack: 8, defense: 1, morale: 68 },
  RW: { name: 'Конные мечники', figures: 40, speed: 18, attack: 12, defense: 3, morale: 78 },
  RAM: { name: 'Таран', figures: 1, speed: 6, attack: 0, defense: 4, morale: 68 },
  BAL: { name: 'Баллиста', figures: 1, speed: 7, attack: 16, defense: 1, morale: 62 },
  ENG: { name: 'Инженеры', figures: 40, speed: 10, attack: 6, defense: 2, morale: 68 },
} as const

export const BATTLE_COMMANDER_GUARD = { figures: 5, attack: 10, defense: 4, morale: 88 } as const

export type BattlePoint = readonly [number, number]
export type BattleSide = 'attacker' | 'defender'
export type LandUnitKind = keyof typeof LAND_UNITS
export type BattleStructureKind = keyof typeof BATTLE_CONSTRUCTIONS
export { BATTLE_FRONT_GATE, battleGateStrength } from './battle-navigation'

export const BATTLE_ENGINEER_SUPPLIES = 3
export const BATTLE_CONSTRUCTIONS = {
  stakes: { name: 'Колья', cost: 1, ticks: 80, radius: 6 },
  earthwork: { name: 'Земляной вал', cost: 2, ticks: 120, radius: 7 },
} as const

export function landUnitIsCavalry(kind: LandUnitKind): boolean {
  return kind === 'R' || kind === 'RS' || kind === 'RB' || kind === 'RW'
}

export function landUnitCanFight(kind: LandUnitKind): boolean {
  return kind !== 'S' && kind !== 'RAM'
}

export function landUnitCanAttackGate(kind: LandUnitKind): boolean {
  return kind !== 'RB'
}

export function landUnitCanClimb(kind: LandUnitKind): boolean {
  return kind === 'L' || kind === 'P' || kind === 'H' || kind === 'B' || kind === 'ENG'
}

export function landUnitCanUseWall(kind: LandUnitKind): boolean {
  return kind === 'B'
}

export type BattleOrder =
  | { type: 'hold' }
  | { type: 'back' }
  | { type: 'gate'; gateId?: string }
  | { type: 'climb'; entryId: string }
  | { type: 'wall'; stationId: string }
  | { type: 'move'; to: BattlePoint }
  | { type: 'attack'; targetId: string }
  | { type: 'build'; structure: BattleStructureKind; to: BattlePoint }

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

export type BattleWall = 'front' | 'right' | 'back' | 'left'

export interface BattleSiegeEntry {
  id: string
  kind: 'gate' | 'ladder'
  wall: BattleWall
  position: BattlePoint
  outside: BattlePoint
  inside: BattlePoint
  approach: readonly BattlePoint[]
  openingWidth: number
  strength?: number
  capacity?: number
  damageResistance?: number
  elevation?: number
  stationId?: string
}

export interface BattleWallPosition {
  id: string
  wall: BattleWall
  position: BattlePoint
  access: BattlePoint
  elevation: number
}

export interface BattleSiegeSpec {
  entries: readonly BattleSiegeEntry[]
  wallPositions: readonly BattleWallPosition[]
}

export interface BattleSpec {
  id: string
  kind: 'field' | 'assault'
  size: BattlePoint
  units: BattleUnitSpec[]
  approach: BattlePoint
  meeting?: BattlePoint
  moraleRules?: 'witness'
  settlement?: SettlementPlan
  siege?: BattleSiegeSpec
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
  elevationAt?(point: BattlePoint): number
}

export interface BattleStructure {
  id: string
  kind: BattleStructureKind
  side: BattleSide
  position: BattlePoint
  facing: BattlePoint
  radius: number
  builderId: string
}

export interface BattleConstruction {
  kind: BattleStructureKind
  position: BattlePoint
  startedTick: number
  completeTick: number
}

export interface BattleWallTraversal {
  id: string
  direction: 'up' | 'down' | 'assault'
  ticks: number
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
  supplies?: number
  construction?: BattleConstruction
  ambushReady?: true
  revealedUntil?: number
  wallStationId?: string
  wallTraversal?: BattleWallTraversal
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
  | { type: 'gate-open'; tick: number; gateId?: string }
  | { type: 'construction'; tick: number; unitId: string; structure: BattleStructure }
  | { type: 'result'; tick: number; winner: BattleSide; reason: BattleEndReason }

export interface BattleState {
  id: string
  spec: BattleSpec
  tick: number
  units: BattleUnit[]
  pending: QueuedOrder[]
  gateStrength: number
  gateStrengths?: Record<string, number>
  courtyardTicks: number
  result: BattleResult | null
  logs: BattleEvent[]
  structures?: BattleStructure[]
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
  return landUnitCanFight(unit.kind) && isPresent(unit)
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
    ...(unit.kind === 'ENG' ? { supplies: BATTLE_ENGINEER_SUPPLIES } : {}),
  }
}

export function createBattle(spec: BattleSpec): BattleState {
  const gates = spec.siege?.entries.filter(({ id, kind }) => kind === 'gate' && id !== BATTLE_FRONT_GATE) ?? []
  return {
    id: spec.id,
    spec,
    tick: 0,
    units: spec.units.map((unit) => setupUnit(spec, unit)),
    pending: [],
    gateStrength: Math.min(100, Math.max(0, spec.gate?.strength ?? 0)),
    ...(gates.length ? { gateStrengths: Object.fromEntries(gates.map(({ id, strength }) => [id, Math.min(100, Math.max(0, strength ?? spec.gate?.strength ?? 0))])) } : {}),
    courtyardTicks: 0,
    result: null,
    logs: [],
  }
}

export function deployBattleUnit(state: BattleState, unitId: string, point: BattlePoint, terrain?: BattleTerrain): boolean {
  const post = state.spec.siege?.wallPositions.find(({ position }) => distance(position, point) <= EPSILON)
  if (post) return deployBattleWallUnit(state, unitId, post.id, terrain)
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
  delete unit.wallStationId
  state.pending = state.pending.filter((queued) => queued.unitId !== unitId)
  return true
}

export function deployBattleWallUnit(state: BattleState, unitId: string, stationId: string, terrain?: BattleTerrain): boolean {
  const unit = state.units.find(({ id }) => id === unitId)
  const post = state.spec.siege?.wallPositions.find(({ id }) => id === stationId)
  const original = state.spec.units.find(({ id }) => id === unitId)
  if (state.tick || state.result || !unit || !isPresent(unit) || unit.side !== 'defender' || unit.commander
    || !landUnitCanUseWall(unit.kind) || !post || !original || !insideBattleCourt(state, post.access) || !wallSegmentClear(post.access, post.position, terrain)
    || formationsOverlap(state, unit, post.position, terrain) || !findBattleRoute(state, original.position, post.access, terrain)) return false
  unit.position = post.position
  unit.wallStationId = post.id
  unit.facing = direction(post.access, post.position)
  state.pending = state.pending.filter((queued) => queued.unitId !== unitId)
  return true
}

export function resetBattleDeployment(state: BattleState): void {
  if (state.tick || state.result) return
  state.units = state.spec.units.map((unit) => setupUnit(state.spec, unit))
  state.pending = []
}

function gateRange(unit: BattleUnit): number {
  if (unit.kind === 'BAL') return 72
  if (unit.kind === 'S') return 14
  return unit.kind === 'RAM' ? 7 : 8
}

interface GateTarget {
  id: string
  position: BattlePoint
  inward: BattlePoint
  resistance: number
}

function gateTarget(state: BattleState, gateId = BATTLE_FRONT_GATE): GateTarget | undefined {
  const gate = state.spec.gate
  if (!gate) return undefined
  if (gateId === BATTLE_FRONT_GATE) return { id: gateId, position: gate.position, inward: direction(gate.position, gate.courtyard), resistance: gate.damageResistance ?? 0 }
  const entry = state.spec.siege?.entries.find(({ id, kind }) => id === gateId && kind === 'gate')
  return entry && { id: gateId, position: entry.position, inward: direction(entry.outside, entry.inside), resistance: entry.damageResistance ?? gate.damageResistance ?? 0 }
}

function canHitGate(state: BattleState, unit: BattleUnit, point: BattlePoint, gate: GateTarget, terrain?: BattleTerrain): boolean {
  const gap = distance(point, gate.position)
  return gap <= gateRange(unit) + EPSILON
    && dot(subtract(point, gate.position), gate.inward) < 0
    && (unit.kind !== 'BAL' || (gap >= BALLISTA_MIN_RANGE && hasLineOfSight(state, point, gate.position, terrain)))
}

function gateSlot(state: BattleState, unit: BattleUnit, gate: GateTarget, terrain?: BattleTerrain): { point: BattlePoint; path: BattlePoint[] } | null {
  const axis = gate.inward
  const across = tangent(axis)
  if (unit.kind === 'BAL') {
    for (const distanceFromGate of [58, 42, 26]) {
      for (const offset of [0, -12, 12]) {
        const point = add(gate.position, add(scale(axis, -distanceFromGate), scale(across, offset)))
        if (!canHitGate(state, unit, point, gate, terrain)) continue
        const path = findBattleRoute(state, unit.position, point, terrain)
        if (path) return { point, path }
      }
    }
    return null
  }
  const index = state.units.filter((other) => other.side === unit.side && isPresent(other)).indexOf(unit)
  const slots = [0, -0.78, 0.78, -1.32, 1.32, -0.4, 0.4, 0]
  const radius = gateRange(unit) - 0.25
  const angle = slots[Math.max(0, index) % slots.length]
  for (const bearing of gate.id === BATTLE_FRONT_GATE ? [angle] : [angle, 0, -angle, -0.5, 0.5]) {
    const point = add(gate.position, add(scale(axis, -radius * Math.cos(bearing)), scale(across, radius * Math.sin(bearing))))
    const path = findBattleRoute(state, unit.position, point, terrain)
    if (path) return { point, path }
  }
  return null
}

function hasLineOfSight(state: BattleState, a: BattlePoint, b: BattlePoint, terrain?: BattleTerrain): boolean {
  return !crossesWall(state, a, b) && !terrain?.blocksSight?.(a, b)
}

function heightDifference(from: BattlePoint, to: BattlePoint, terrain?: BattleTerrain): number {
  if (!terrain?.elevationAt) return 0
  const difference = terrain.elevationAt(from) - terrain.elevationAt(to)
  return Number.isFinite(difference) ? difference : 0
}

function wallPosition(state: BattleState, id?: string): BattleWallPosition | undefined {
  return id ? state.spec.siege?.wallPositions.find((post) => post.id === id) : undefined
}

function wallSegmentClear(from: BattlePoint, to: BattlePoint, terrain?: BattleTerrain): boolean {
  return !terrain || footprintLineFits(from, to, (point) => Number.isFinite(terrain.costAt(point)))
}

function assaultLadder(state: BattleState, id: string): BattleSiegeEntry | undefined {
  return state.spec.siege?.entries.find((entry) => entry.id === id && entry.kind === 'ladder')
}

function wallHeight(state: BattleState, unit: BattleUnit): number {
  const transit = unit.wallTraversal
  if (!transit) return wallPosition(state, unit.wallStationId)?.elevation ?? 0
  if (transit.direction === 'assault') {
    const height = assaultLadder(state, transit.id)?.elevation ?? 3
    return height * (1 - Math.abs(1 - 2 * transit.ticks / WALL_ASSAULT_TICKS))
  }
  const height = wallPosition(state, transit.id)?.elevation ?? 0
  const progress = transit.ticks / WALL_STAIRS_TICKS
  return height * (transit.direction === 'up' ? progress : 1 - progress)
}

export function battleUnitElevation(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): number {
  const ground = terrain?.elevationAt?.(unit.position) ?? 0
  return (Number.isFinite(ground) ? ground : 0) + wallHeight(state, unit)
}

function unitSightPoint(state: BattleState, unit: BattleUnit): BattlePoint {
  const transit = unit.wallTraversal
  if (transit?.direction === 'assault' && transit.ticks >= WALL_ASSAULT_TICKS * 0.3 && transit.ticks <= WALL_ASSAULT_TICKS * 0.7) {
    return assaultLadder(state, transit.id)?.position ?? unit.position
  }
  const post = wallPosition(state, transit ? (wallHeight(state, unit) >= 2 ? transit.id : undefined) : unit.wallStationId)
  const gate = state.spec.gate
  if (post && gate) {
    const inward = direction(gate.position, gate.courtyard)
    const isAcross = post.wall === 'left' || post.wall === 'right'
    const axis = isAcross ? tangent(inward) : inward
    const near = dot(subtract(post.position, gate.position), axis)
    const halfWidth = (gate.wallWidth ?? 64) / 2
    const edge = isAcross ? (post.wall === 'left' ? -halfWidth : halfWidth) : post.wall === 'front' ? 0 : gate.depth ?? 0
    return add(post.position, scale(axis, edge - near))
  }
  return unit.position
}

function attackRange(unit: BattleUnit): number {
  if (unit.kind === 'BAL') return 84
  if (unit.kind === 'RB') return 44
  return unit.kind === 'B' ? 56 : MELEE_RANGE
}

function inWoodlandCover(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  return unit.order.type === 'hold' && !unit.wallStationId && !unit.wallTraversal && !landUnitIsCavalry(unit.kind) && landUnitCanFight(unit.kind) && unit.kind !== 'BAL'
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
  const elevation = battleUnitElevation(state, unit, terrain) - battleUnitElevation(state, enemy, terrain)
  const highGroundRange = range > MELEE_RANGE ? Math.max(-8, Math.min(12, elevation * 4)) : 0
  const meleeReach = range > MELEE_RANGE || Math.abs(wallHeight(state, unit) - wallHeight(state, enemy)) < 1.65
  return isPresent(enemy) && gap <= range + highGroundRange + EPSILON
    && meleeReach
    && (unit.kind !== 'BAL' || range === MELEE_RANGE || gap >= BALLISTA_MIN_RANGE)
    && (gap <= MELEE_RANGE || battleUnitVisibleTo(state, enemy, unit.side, terrain))
    && hasLineOfSight(state, unitSightPoint(state, unit), unitSightPoint(state, enemy), terrain)
}

function threatenedWorkSite(state: BattleState, unit: BattleUnit, point: BattlePoint, terrain?: BattleTerrain): boolean {
  return state.units.some((enemy) => enemy.side !== unit.side && isCombatant(enemy)
    && ((distance(unit.position, enemy.position) <= MELEE_RANGE && hasLineOfSight(state, unit.position, enemy.position, terrain))
      || (distance(point, enemy.position) <= MELEE_RANGE && hasLineOfSight(state, point, enemy.position, terrain))))
}

function constructionSiteError(state: BattleState, unit: BattleUnit, point: BattlePoint, radius: number, terrain?: BattleTerrain): string | null {
  const passable = (sample: BattlePoint) => Number.isFinite(battleTravelCost(state, sample, terrain))
  if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)
    || !footprintFits(point, radius, passable) || !hasLineOfSight(state, unit.position, point, terrain)
    || !footprintLineFits(unit.position, point, passable)) return 'Здесь нельзя строить.'
  const gate = state.spec.gate
  if (gate && distance(point, gate.position) <= radius + 10) return 'Оставьте проход у ворот.'
  const structures = state.structures ?? []
  if (structures.some((built) => distance(point, built.position) < radius + built.radius + 1)
    || state.units.some((other) => other.id !== unit.id && isPresent(other)
      && (distance(point, other.position) < radius + 3 || (other.construction
        && distance(point, other.construction.position) < radius + BATTLE_CONSTRUCTIONS[other.construction.kind].radius + 1)))
    || state.pending.some(({ unitId, order }) => unitId !== unit.id && order.type === 'build'
      && distance(point, order.to) < radius + BATTLE_CONSTRUCTIONS[order.structure].radius + 1)) return 'Площадка занята.'
  return threatenedWorkSite(state, unit, point, terrain) ? 'Рядом противник.' : null
}

export function battleConstructionQuote(state: BattleState, unitId: string, kind: BattleStructureKind, point: BattlePoint, terrain?: BattleTerrain) {
  const unit = state.units.find(({ id }) => id === unitId)
  const rule = Object.hasOwn(BATTLE_CONSTRUCTIONS, kind) ? BATTLE_CONSTRUCTIONS[kind] : undefined
  const supplies = unit?.kind === 'ENG' ? unit.supplies ?? BATTLE_ENGINEER_SUPPLIES : 0
  const estimate = { supplies, cost: rule?.cost ?? 0, ticks: rule?.ticks ?? 0, radius: rule?.radius ?? 0 }
  if (!unit || state.result || unit.kind !== 'ENG' || !isPresent(unit) || !rule) return { ...estimate, error: 'Нужен боеспособный отряд инженеров.' }
  if (unit.construction) return { ...estimate, error: 'Инженеры уже строят.' }
  if (supplies < rule.cost) return { ...estimate, error: 'Не хватает материалов.' }
  if (Array.isArray(point) && distance(unit.position, point) > 14) return { ...estimate, error: 'Подведите инженеров к площадке.' }
  return { ...estimate, error: constructionSiteError(state, unit, point, rule.radius, terrain) }
}

function beginConstruction(state: BattleState, unit: BattleUnit, order: Extract<BattleOrder, { type: 'build' }>, terrain?: BattleTerrain): boolean {
  const quote = battleConstructionQuote(state, unit.id, order.structure, order.to, terrain)
  if (quote.error) return false
  unit.supplies = quote.supplies - quote.cost
  unit.construction = { kind: order.structure, position: order.to, startedTick: state.tick, completeTick: state.tick + quote.ticks }
  return true
}

function progressConstruction(state: BattleState, unit: BattleUnit, construction: BattleConstruction, terrain?: BattleTerrain): void {
  const { kind, position, completeTick, startedTick } = construction
  if (threatenedWorkSite(state, unit, position, terrain)) return hold(unit)
  if (state.tick < completeTick) return
  const { radius } = BATTLE_CONSTRUCTIONS[kind]
  if (!constructionSiteError(state, unit, position, radius, terrain)) {
    const structure = { id: `${unit.id}:construction:${startedTick}`, kind, side: unit.side, position, facing: unit.facing, radius, builderId: unit.id }
    const built = (state.structures ??= [])
    built.push(structure)
    state.logs.push({ type: 'construction', tick: state.tick, unitId: unit.id, structure })
  }
  hold(unit)
}

function nearStructure(state: BattleState, point: BattlePoint, kind: BattleStructureKind, side: BattleSide): boolean {
  return state.structures?.some((structure) => structure.kind === kind && structure.side === side
    && distance(point, structure.position) <= structure.radius + EPSILON) ?? false
}

function attackDestination(state: BattleState, unit: BattleUnit, enemy: BattleUnit): BattlePoint {
  const post = wallPosition(state, enemy.wallStationId)
  if (!post) return enemy.position
  if (insideBattleCourt(state, unit.position)) return post.access
  return add(post.position, scale(direction(post.access, post.position), 8))
}

function prepareOrder(state: BattleState, unit: BattleUnit, order: BattleOrder, terrain?: BattleTerrain): QueuedOrder | null {
  if (unit.wallTraversal) return null
  const post = wallPosition(state, unit.wallStationId)
  const start = post?.access ?? unit.position
  let destination: BattlePoint | null = null
  let path: BattlePoint[] | null = []
  switch (order.type) {
    case 'move':
      destination = order.to
      path = findBattleRoute(state, start, destination, terrain)
      break
    case 'back': {
      const retreat = scale(direction([0, 0], state.spec.approach), unit.side === 'attacker' ? -1 : 1)
      for (let length = 20; length >= 4; length -= 4) {
        const candidate = add(start, scale(retreat, length))
        const route = findBattleRoute(state, start, candidate, terrain)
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
      if (!landUnitCanFight(unit.kind)) return null
      const enemy = state.units.find(({ id }) => id === order.targetId)
      if (!enemy || enemy.side === unit.side || !isPresent(enemy) || !battleUnitVisibleTo(state, enemy, unit.side, terrain)) return null
      if (unit.kind === 'BAL' && distance(unit.position, enemy.position) < BALLISTA_MIN_RANGE) return null
      destination = attackDestination(state, unit, enemy)
      if (!inRange(state, unit, enemy, terrain)) path = findBattleRoute(state, start, destination, terrain)
      break
    }
    case 'gate': {
      const gate = gateTarget(state, order.gateId)
      if (!gate || !battleGateStrength(state, gate.id) || unit.side !== 'attacker' || unit.commander || !landUnitCanAttackGate(unit.kind)) return null
      if (canHitGate(state, unit, unit.position, gate, terrain)) break
      const slot = gateSlot(state, unit, gate, terrain)
      if (!slot) return null
      destination = slot.point
      path = slot.path
      break
    }
    case 'climb': {
      const entry = assaultLadder(state, order.entryId)
      if (!entry || unit.side !== 'attacker' || unit.commander || !landUnitCanClimb(unit.kind) || insideBattleCourt(state, start)
        || insideBattleCourt(state, entry.outside) || !insideBattleCourt(state, entry.inside)
        || !crossesWall(state, entry.outside, entry.inside) || !wallSegmentClear(entry.outside, entry.position, terrain)
        || !wallSegmentClear(entry.position, entry.inside, terrain)) return null
      destination = entry.outside
      path = findBattleRoute(state, start, destination, terrain)
      break
    }
    case 'wall': {
      const target = wallPosition(state, order.stationId)
      if (!target || target === post || unit.side !== 'defender' || unit.commander || !landUnitCanUseWall(unit.kind)
        || !insideBattleCourt(state, start) || !insideBattleCourt(state, target.access)
        || !wallSegmentClear(target.access, target.position, terrain)
        || state.units.some((other) => other !== unit && isPresent(other) && other.wallStationId === target.id)) return null
      destination = target.access
      path = findBattleRoute(state, start, destination, terrain)
      break
    }
    case 'build':
      if (battleConstructionQuote(state, unit.id, order.structure, order.to, terrain).error) return null
      break
  }
  return path ? { unitId: unit.id, order, destination, path } : null
}

export function canIssueBattleOrder(state: BattleState, unitId: string, order: BattleOrder, terrain?: BattleTerrain): boolean {
  const unit = state.units.find(({ id }) => id === unitId)
  return Boolean(!state.result && unit && isPresent(unit) && prepareOrder(state, unit, order, terrain))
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
  if (queued.order.type !== 'build') delete unit.construction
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
  delete unit.construction
}

function guardCourtyard(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  const gate = state.spec.gate
  if (!gate || !hasBreach(state) || distance(unit.position, gate.courtyard) <= COURTYARD_RADIUS + EPSILON) {
    return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  }
  if (!landUnitCanFight(unit.kind) || unit.order.type === 'move' || state.tick % TICKS_PER_SECOND !== 1) return null
  if (expandedFortress(state)) {
    const defenders = state.units.filter((other) => other.side === 'defender' && !other.commander && isCombatant(other))
      .sort((a, b) => distance(a.position, gate.courtyard) - distance(b.position, gate.courtyard) || compareBattleIds(a, b))
    if (!defenders.slice(0, Math.ceil(defenders.length / 3)).includes(unit)) return null
  }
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

function hasBreach(state: BattleState): boolean {
  return state.gateStrength === 0 || (state.spec.siege?.entries.some(({ id, kind }) => kind === 'gate' && battleGateStrength(state, id) === 0) ?? false)
    || Boolean(state.spec.siege && state.units.some((unit) => unit.side === 'attacker' && isCombatant(unit) && insideBattleCourt(state, unit.position)))
}

function defensiveWallOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (!landUnitCanUseWall(unit.kind) || unit.order.type !== 'hold' || hasBreach(state) || state.tick % TICKS_PER_SECOND !== 1) return null
  const posts = state.spec.siege?.wallPositions.filter((post) => !state.units.some((other) => other.id !== unit.id && isPresent(other)
    && (other.wallStationId === post.id || other.order.type === 'wall' && other.order.stationId === post.id)))
  if (!posts?.length) return null
  const nearestThreat = state.units.filter((enemy) => enemy.side === 'attacker' && isCombatant(enemy)
    && battleUnitVisibleTo(state, enemy, unit.side, terrain)).sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position) || compareBattleIds(a, b))[0]
  const threat = nearestThreat?.position ?? state.spec.gate!.position
  posts.sort((a, b) => (distance(threat, a.position) + distance(a.access, unit.position) * 0.6)
    - (distance(threat, b.position) + distance(b.access, unit.position) * 0.6) || compareBattleIds(a, b))
  for (const post of posts) {
    const command = prepareOrder(state, unit, { type: 'wall', stationId: post.id }, terrain)
    if (command) return command
  }
  return null
}

function assaultFlankOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (state.tick !== 1 || !state.spec.siege || !landUnitCanClimb(unit.kind)) return null
  const force = state.units.filter((ally) => ally.side === 'attacker' && !ally.commander && isPresent(ally))
  if (force.length < 6 || !force.some(({ kind }) => kind === 'RAM' || kind === 'BAL')) return null
  const flank = force.filter(({ kind }) => kind === 'L' || kind === 'P' || kind === 'H').sort(compareBattleIds)[0]
  if (unit !== flank) return null
  const gate = state.spec.gate!
  const entries = state.spec.siege.entries.filter((entry) => entry.kind === 'ladder' && entry.wall !== 'front')
    .sort((a, b) => distance(a.outside, unit.position) - distance(b.outside, unit.position) || compareBattleIds(a, b))
  for (const entry of entries.slice(0, 3)) {
    const command = prepareOrder(state, unit, { type: 'climb', entryId: entry.id }, terrain)
    if (command && battlePathCost(state, unit.position, command.path, terrain) <= distance(unit.position, gate.position) + 60) return command
  }
  return null
}

function expandedFortress(state: BattleState): boolean {
  return Boolean(state.spec.settlement?.fortifications && (state.spec.gate?.depth ?? 0) > 40)
}

function prepareDefensiveWork(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (unit.kind !== 'ENG' || unit.order.type !== 'hold' || (unit.supplies ?? BATTLE_ENGINEER_SUPPLIES) < BATTLE_ENGINEER_SUPPLIES
    || state.tick > 10 * TICKS_PER_SECOND || state.tick % TICKS_PER_SECOND !== 1) return null
  const threats = state.units.filter((enemy) => enemy.side !== unit.side && isCombatant(enemy)
    && distance(unit.position, enemy.position) <= 165 && battleUnitVisibleTo(state, enemy, unit.side, terrain))
  const nearest = (predicate: (enemy: BattleUnit) => boolean) => threats.filter(predicate)
    .sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))[0]
  const cavalry = nearest(({ kind }) => landUnitIsCavalry(kind))
  const ranged = nearest((enemy) => attackRange(enemy) > MELEE_RANGE)
  const threat = cavalry ?? ranged
  if (!threat) return null
  const structure = cavalry ? 'stakes' : 'earthwork'
  const duration = BATTLE_CONSTRUCTIONS[structure].ticks / TICKS_PER_SECOND
  if (threats.some((enemy) => hasLineOfSight(state, unit.position, enemy.position, terrain)
    && distance(unit.position, enemy.position) <= attackRange(enemy) + LAND_UNITS[enemy.kind].speed * duration)) return null

  const front = direction(unit.position, threat.position)
  const ahead = add(unit.position, scale(front, cavalry ? 11 : 6))
  const flank = scale(tangent(front), 6)
  const sites = cavalry ? [ahead, add(ahead, flank), subtract(ahead, flank)] : [unit.position, ahead, add(ahead, flank), subtract(ahead, flank)]
  for (const to of sites) {
    const order = prepareOrder(state, unit, { type: 'build', structure, to }, terrain)
    if (order) return order
  }
  return null
}

function draftAIOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (unit.construction || unit.wallTraversal || unit.order.type === 'wall' || unit.order.type === 'climb') return null
  if (unit.commander) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  if (unit.side === 'defender') {
    if (unit.wallStationId && (!hasBreach(state) || closestTarget(state, unit, terrain))) return null
    return defensiveWallOrder(state, unit, terrain) ?? prepareDefensiveWork(state, unit, terrain) ?? guardCourtyard(state, unit, terrain)
  }
  const flank = assaultFlankOrder(state, unit, terrain)
  if (flank) return flank
  const inside = state.spec.siege && insideBattleCourt(state, unit.position)
  if (!inside && !hasBreach(state) && landUnitCanAttackGate(unit.kind)) {
    if (unit.order.type === 'gate' || state.tick % TICKS_PER_SECOND !== 1) return null
    const front = prepareOrder(state, unit, { type: 'gate' }, terrain)
    if (front) return front
    const alternatives = state.spec.siege?.entries.filter(({ id, kind }) => kind === 'gate' && id !== BATTLE_FRONT_GATE)
      .sort((a, b) => distance(a.outside, unit.position) - distance(b.outside, unit.position) || compareBattleIds(a, b)) ?? []
    for (const { id } of alternatives) {
      const attack = prepareOrder(state, unit, { type: 'gate', gateId: id }, terrain)
      if (attack) return attack
    }
    return null
  }
  if (!landUnitCanFight(unit.kind) || unit.order.type === 'gate') return null
  if (unit.order.type === 'move' && state.spec.gate && unit.destination
    && distance(unit.destination, state.spec.gate.courtyard) <= (expandedFortress(state) ? COURTYARD_RADIUS : EPSILON)) return null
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
  if (!best && inside && state.spec.gate && distance(unit.position, state.spec.gate.courtyard) > COURTYARD_RADIUS) {
    return breachOrder(state, unit, undefined, terrain)
  }
  return best
}

function formationRadius(state: BattleState, point: BattlePoint, terrain?: BattleTerrain): number {
  const gate = state.spec.gate
  if ((gate && distance(point, gate.position) <= 12) || state.spec.siege?.entries.some((entry) => entry.kind === 'gate' && distance(point, entry.position) <= 12)) return 2.5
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
    if (other === unit || !isPresent(other) || other.wallStationId || wallHeight(state, other) > 1.65) return true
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
    const enemy = opposite(unit.side)
    const cavalry = landUnitIsCavalry(unit.kind)
    const rise = Math.max(0, heightDifference(nextGround, unit.position, terrain))
    const climbing = rise ? 1 + Math.min(0.55, rise * 2 / distance(unit.position, nextGround)) : 1
    const surface = battleTravelCost(state, nextGround, terrain)
      * climbing
      * (cavalry && terrain?.forestAt?.(nextGround) ? 1.65 : 1)
      * (cavalry && nearStructure(state, nextGround, 'stakes', enemy) ? 2.8 : 1)
      * (nearStructure(state, nextGround, 'earthwork', enemy) ? 1.35 : 1)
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

function breachOrder(state: BattleState, unit: BattleUnit, gateId: string | undefined, terrain?: BattleTerrain): QueuedOrder | null {
  const gate = state.spec.gate!
  const entrance = gateTarget(state, gateId)
  if (!entrance) return null
  const normal = entrance.inward
  const across = tangent(normal)
  if (unit.kind === 'RAM' && state.spec.settlement?.fortifications) {
    const apron = add(entrance.position, scale(normal, -18))
    const parking = [-12, 12, -20, 20].map((offset) => add(apron, scale(across, offset)))
      .sort((a, b) => distance(a, unit.position) - distance(b, unit.position))
    for (const to of parking) {
      if (!formationFits(state, to, terrain) || formationsOverlap(state, unit, to, terrain)) continue
      const command = prepareOrder(state, unit, { type: 'move', to }, terrain)
      if (command) return { ...command, groupMove: true }
    }
    return prepareOrder(state, unit, { type: 'back' }, terrain) ?? prepareOrder(state, unit, HOLD, terrain)
  }
  if (!landUnitCanFight(unit.kind) || unit.kind === 'BAL') return prepareOrder(state, unit, HOLD, terrain)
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

function advanceWallTraversal(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  const traversal = unit.wallTraversal!
  if (traversal.direction === 'assault') {
    const entry = assaultLadder(state, traversal.id)
    if (!entry) { delete unit.wallTraversal; hold(unit); return }
    const next = Math.max(0, Math.min(WALL_ASSAULT_TICKS, traversal.ticks + (unit.routed ? -1 : 1)))
    if (!unit.routed && next === WALL_ASSAULT_TICKS && state.units.some((other) => other !== unit && isPresent(other)
      && !other.wallStationId && distance(other.position, entry.inside) < 5)) return
    traversal.ticks = next
    const up = next <= WALL_ASSAULT_TICKS / 2
    const from = up ? entry.outside : entry.position
    const to = up ? entry.position : entry.inside
    const progress = 2 * next / WALL_ASSAULT_TICKS - (up ? 0 : 1)
    unit.position = add(from, scale(subtract(to, from), progress))
    if (next !== WALL_ASSAULT_TICKS && next !== 0) return
    delete unit.wallTraversal
    hold(unit)
    if (!unit.routed && next === WALL_ASSAULT_TICKS) {
      const ahead = add(entry.inside, scale(direction(entry.outside, entry.inside), 9))
      for (const point of nearbyBattlePoints(ahead, 7)) {
        if (distance(ahead, point) > 10) break
        if (distance(entry.inside, point) < 6 || !insideBattleCourt(state, point) || !formationFits(state, point, terrain)
          || formationsOverlap(state, unit, point, terrain)) continue
        const order = prepareOrder(state, unit, { type: 'move', to: point }, terrain)
        if (order) { setOrder(state, unit, order, true); break }
      }
    }
    return
  }
  const post = wallPosition(state, traversal.id)
  if (!post) { delete unit.wallTraversal; delete unit.wallStationId; hold(unit); return }
  const up = traversal.direction === 'up'
  const next = Math.max(0, Math.min(WALL_STAIRS_TICKS, traversal.ticks + (unit.routed && up ? -1 : 1)))
  if (!up && next === WALL_STAIRS_TICKS && state.units.some((other) => other !== unit && isPresent(other)
    && !other.wallStationId && distance(other.position, post.access) < 5)) return
  traversal.ticks = next
  const alpha = up ? next / WALL_STAIRS_TICKS : 1 - next / WALL_STAIRS_TICKS
  unit.position = add(post.access, scale(subtract(post.position, post.access), alpha))
  if (next !== WALL_STAIRS_TICKS && next !== 0) return
  delete unit.wallTraversal
  if (up && next === WALL_STAIRS_TICKS) {
    unit.wallStationId = post.id
    unit.facing = direction(post.access, post.position)
    hold(unit)
  } else delete unit.wallStationId
}

function progressWallOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  const order = unit.order
  if (order.type !== 'climb' && order.type !== 'wall') return
  if (unit.path.length) travel(state, unit, terrain)
  if (unit.path.length) return
  const id = order.type === 'climb' ? order.entryId : order.stationId
  if (state.units.some((other) => other !== unit && isPresent(other) && (other.wallTraversal?.id === id || other.wallStationId === id))) return
  unit.wallTraversal = { id, ticks: 0, direction: order.type === 'climb' ? 'assault' : 'up' }
}

function progressUnit(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  if (unit.wallTraversal && unit.strength > 0) { advanceWallTraversal(state, unit, terrain); return }
  if (unit.routed && unit.strength > 0) {
    if (unit.wallStationId) { unit.wallTraversal = { id: unit.wallStationId, ticks: 0, direction: 'down' }; return }
    if (unit.path.length) travel(state, unit, terrain)
    return
  }
  if (!isPresent(unit)) return
  if (unit.construction) return progressConstruction(state, unit, unit.construction, terrain)
  const order = unit.order
  if (order.type === 'hold') return
  if (unit.wallStationId && unit.path.length) {
    unit.wallTraversal = { id: unit.wallStationId, ticks: 0, direction: 'down' }
    return
  }
  if (order.type === 'wall' || order.type === 'climb') { progressWallOrder(state, unit, terrain); return }
  if (order.type === 'gate' && !battleGateStrength(state, order.gateId)) {
    const command = breachOrder(state, unit, order.gateId, terrain)
    if (command) setOrder(state, unit, command, true)
    else hold(unit)
  }
  if (order.type === 'attack') {
    const enemy = state.units.find(({ id }) => id === order.targetId)
    if (!enemy || !isPresent(enemy) || (unit.kind === 'BAL' && distance(unit.position, enemy.position) < BALLISTA_MIN_RANGE)) {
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
    const target = attackDestination(state, unit, enemy)
    const shifted = unit.destination && distance(unit.destination, target) > 4
    if (!unit.path.length || (shifted && state.tick % TICKS_PER_SECOND === 0)) {
      if (unit.wallStationId) { hold(unit); return }
      const path = findBattleRoute(state, unit.position, target, terrain)
      if (!path) {
        hold(unit)
        return
      }
      unit.path = path
      unit.destination = target
    }
  }
  travel(state, unit, terrain)
}

function stopAtContact(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  if (unit.wallTraversal || unit.wallStationId || (unit.order.type !== 'move' && unit.order.type !== 'back') || !unit.path.length) return
  const heading = direction(unit.position, unit.path[0])
  const enemyAhead = state.units.some((enemy) => enemy.side !== unit.side && inRange(state, unit, enemy, terrain, MELEE_RANGE)
    && dot(subtract(enemy.position, unit.position), heading) > 0)
  if (enemyAhead) hold(unit)
}

function closestTarget(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  const candidates = state.units.filter((enemy) => enemy.side !== unit.side && inRange(state, unit, enemy, terrain))
  const targetId = unit.order.type === 'attack' ? unit.order.targetId : undefined
  const melee = unit.kind === 'B' || unit.kind === 'RB' ? candidates.filter((enemy) => distance(unit.position, enemy.position) <= MELEE_RANGE) : []
  if (targetId) {
    const preferred = (melee.length ? melee : candidates).find(({ id }) => id === targetId)
    if (preferred || melee.length === 0) return preferred
  }
  return (melee.length ? melee : candidates).sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))[0]
}

function classBonus(kind: LandUnitKind, enemy: LandUnitKind): number {
  if (kind === 'L' && enemy === 'P') return 2
  if (kind === 'P' && landUnitIsCavalry(enemy)) return 5
  if (kind === 'RS' && landUnitIsCavalry(enemy)) return 4
  if (kind === 'RW' && (enemy === 'L' || enemy === 'ENG')) return 2
  if (kind === 'RW' && enemy === 'B') return 3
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
  if (unit.wallStationId || unit.wallTraversal) {
    state.logs.push({ type: 'rout', tick: state.tick, unitId: unit.id })
    return true
  }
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
  const gateDamage = new Map<string, number>()
  for (const unit of state.units) {
    if (!isPresent(unit)) continue
    if (unit.order.type === 'gate') {
      const gate = gateTarget(state, unit.order.gateId)
      if (gate && battleGateStrength(state, gate.id) > 0 && canHitGate(state, unit, unit.position, gate, terrain)) {
        const damage = unit.kind === 'RAM' ? 18 : unit.kind === 'BAL' ? 12 : unit.kind === 'S' ? 10 : 2
        gateDamage.set(gate.id, (gateDamage.get(gate.id) ?? 0) + damage)
      }
      continue
    }
    if (!isCombatant(unit) || unit.order.type === 'move' || unit.order.type === 'back' || unit.order.type === 'build'
      || (unit.order.type === 'climb' || unit.order.type === 'wall') && !unit.wallTraversal) continue
    const target = closestTarget(state, unit, terrain)
    if (!target) continue
    const rear = dot(target.facing, subtract(unit.position, target.position)) < -EPSILON
    const ranged = distance(unit.position, target.position) > MELEE_RANGE
      || attackRange(unit) > MELEE_RANGE && Math.abs(wallHeight(state, unit) - wallHeight(state, target)) >= 1.65
    const base = !ranged && unit.kind === 'B' ? 3 : !ranged && unit.kind === 'RB' ? 4
      : unit.commander ? BATTLE_COMMANDER_GUARD.attack : LAND_UNITS[unit.kind].attack
    const wooded = !!terrain?.forestAt?.(unit.position)
    const cavalry = landUnitIsCavalry(unit.kind)
    const woodedCavalry = cavalry && (wooded || terrain?.forestAt?.(target.position))
    const stakes = cavalry && !ranged && (nearStructure(state, unit.position, 'stakes', target.side)
      || nearStructure(state, target.position, 'stakes', target.side))
    const ambush = unit.ambushReady === true && wooded
    const elevation = battleUnitElevation(state, unit, terrain) - battleUnitElevation(state, target, terrain)
    const highGround = ranged ? Math.max(0.7, Math.min(1.3, 1 + elevation * 0.1)) : 1
    const power = (base + classBonus(unit.kind, target.kind) + (rear ? 2 : 0) + (ambush ? 4 : 0))
      * (woodedCavalry ? 0.68 : 1) * (stakes ? 0.65 : 1) * highGround
    const defense = target.commander ? BATTLE_COMMANDER_GUARD.defense : LAND_UNITS[target.kind].defense
    const cover = ranged && nearStructure(state, target.position, 'earthwork', target.side) ? 0.65 : 1
    const damage = Math.max(1, Math.floor((Math.floor(power * (100 + unit.strength) / 200) - defense) * cover))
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
    if (unit.construction) hold(unit)
    unit.strength -= damage
    const outnumbered = pressure.get(unit) ?? 0
    const loss = Math.ceil(0.75 * damage) + (impact.rear ? 4 : 0) + (impact.sources > 1 ? 2 : 0) + (impact.ambush ? 4 : 0) + outnumbered
    loseMorale(unit, loss)
    state.logs.push({ type: 'clash', tick: state.tick, unitId: unit.id, strength: unit.strength, morale: unit.morale,
      ...(outnumbered ? { pressure: outnumbered } : {}) })
    const routed = routIfShaken(state, unit, terrain)
    if (!routed && !isPresent(unit)) hold(unit)
    if (state.spec.moraleRules && landUnitCanFight(unit.kind) && (routed || unit.strength === 0)) defeated.push(unit)
  }
  witnessDefeat(state, defeated.sort(compareBattleIds), terrain)
  for (const [gateId, impact] of gateDamage) {
    const resistance = Math.max(0, Math.min(0.75, gateTarget(state, gateId)?.resistance ?? 0))
    const damage = Math.max(1, Math.round(impact * (1 - resistance)))
    const strength = Math.max(0, battleGateStrength(state, gateId) - damage)
    if (gateId === BATTLE_FRONT_GATE) state.gateStrength = strength
    else (state.gateStrengths ??= {})[gateId] = strength
    if (!strength) state.logs.push({ type: 'gate-open', tick: state.tick, ...(state.spec.siege ? { gateId } : {}) })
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
  if (state.spec.gate && (!state.gateStrength || state.spec.siege)) {
    const center = state.spec.gate.courtyard
    const inCourtyard = (unit: BattleUnit) => distance(unit.position, center) <= COURTYARD_RADIUS + EPSILON
      && (!state.spec.siege || !unit.wallStationId && !unit.wallTraversal && insideBattleCourt(state, unit.position))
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
    if (!unit || !isPresent(unit)) continue
    if (order.order.type === 'build' && !beginConstruction(state, unit, order.order, terrain)) continue
    setOrder(state, unit, order)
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
