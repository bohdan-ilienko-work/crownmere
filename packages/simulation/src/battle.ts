import { add, BATTLE_FRONT_GATE, battleGateStrength, battlePathCost, battleTravelCost, battleWallProjection, battleWallSectionOpenAt,
  battleWallSectionStrength, battleWidthClear, compareBattleIds, crossesWall, direction, distance, dot, findBattlePassageRoute, findBattleRoute, insideBattleCourt,
  scale, subtract, tangent } from './battle-navigation'
import { footprintFits, footprintLineFits, nearbyBattlePoints } from './battle-placement'
import { battleDeploymentZone, deploymentZoneFits } from './battle-deployment'
import type { SettlementPlan } from './settlement-plan'
import type { RealmCityDamage } from './realm-tax'
import { unitExperience } from './unit-experience'
import { recordBattleLoss } from './battle-fallen'
import type { BattleFallenBatch } from './battle-fallen'

export const BATTLE_TICK_MS = 50
const TICKS_PER_SECOND = 1000 / BATTLE_TICK_MS
export const PACED_BATTLE_TICKS = 600 * TICKS_PER_SECOND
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
const WALL_CREST = WALL_ASSAULT_TICKS / 2
const WALL_GUARD_REACH = 14
const WALL_EXCHANGES = 3
const LADDER_WORK = 90
const LADDER_ENGINEER_RANGE = 22
const REINFORCEMENT_RETRY_TICKS = 3 * TICKS_PER_SECOND
const REINFORCEMENT_RALLY_TICKS = 6 * TICKS_PER_SECOND

export const LAND_UNITS = {
  M: { name: 'Ополчение', figures: 50, speed: 11, attack: 7, defense: 1, morale: 54 },
  L: { name: 'Лёгкие мечники', figures: 50, speed: 12, attack: 11, defense: 2, morale: 70 },
  P: { name: 'Копейщики', figures: 50, speed: 10, attack: 10, defense: 3, morale: 75 },
  H: { name: 'Тяжёлые мечники', figures: 44, speed: 8, attack: 13, defense: 5, morale: 85 },
  B: { name: 'Лучники', figures: 46, speed: 11, attack: 8, dagger: 3, defense: 1, morale: 60 },
  R: { name: 'Всадники', figures: 40, speed: 18, attack: 12, defense: 2, morale: 70 },
  S: { name: 'Осадная повозка', figures: 1, speed: 7, attack: 0, defense: 2, morale: 60 },
  RS: { name: 'Конные копейщики', figures: 40, speed: 17, attack: 13, defense: 3, morale: 75 },
  RB: { name: 'Конные лучники', figures: 40, speed: 20, attack: 8, dagger: 4, defense: 1, morale: 68 },
  RW: { name: 'Конные мечники', figures: 40, speed: 18, attack: 12, defense: 3, morale: 78 },
  RAM: { name: 'Таран', figures: 1, speed: 6, attack: 0, defense: 4, morale: 68 },
  BAL: { name: 'Баллиста', figures: 1, speed: 7, attack: 16, defense: 1, morale: 62 },
  ENG: { name: 'Инженеры', figures: 40, speed: 10, attack: 6, defense: 2, morale: 68 },
} as const

export const BATTLE_COMMANDER_GUARD = { figures: 5, attack: 10, defense: 4, morale: 88 } as const

export type BattlePoint = readonly [number, number]
export type BattleSide = 'attacker' | 'defender'
export type BattleAITemperament = 'aggressive' | 'balanced' | 'cautious'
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

export function landUnitCanDismount(kind: LandUnitKind): boolean {
  return landUnitIsCavalry(kind)
}

export function battleUnitCombatKind(unit: Pick<BattleUnit, 'kind' | 'dismounted'>): LandUnitKind {
  if (!unit.dismounted) return unit.kind
  if (unit.kind === 'RS') return 'P'
  if (unit.kind === 'RB') return 'B'
  return landUnitIsCavalry(unit.kind) ? 'L' : unit.kind
}

export function battleUnitIsMounted(unit: Pick<BattleUnit, 'kind' | 'dismounted'>): boolean {
  return !unit.dismounted && landUnitIsCavalry(unit.kind)
}

export function battleUnitFormation(unit: Pick<BattleUnit, 'formation'>): BattleFormation {
  return unit.formation ?? 'line'
}

export function battleUnitPace(unit: Pick<BattleUnit, 'pace'>): BattlePace {
  return unit.pace ?? 'walk'
}

export function battleUnitCanChangeSpacing(unit: Pick<BattleUnit, 'kind' | 'dismounted' | 'wallStationId' | 'wallTraversal'>): boolean {
  const kind = battleUnitCombatKind(unit)
  return !unit.wallStationId && !unit.wallTraversal && (landUnitCanUseWall(kind) || kind === 'ENG')
}

export function battleUnitSpacing(unit: Pick<BattleUnit, 'kind' | 'spacing' | 'dismounted' | 'wallStationId' | 'wallTraversal'>): BattleSpacing {
  return unit.spacing === 'loose' && battleUnitCanChangeSpacing(unit) ? 'loose' : 'close'
}

export function landUnitCanFight(kind: LandUnitKind): boolean {
  return kind !== 'S' && kind !== 'RAM'
}

export function landUnitCanAttackGate(kind: LandUnitKind): boolean {
  return kind !== 'RB'
}

export function landUnitCanAttackWallSection(kind: LandUnitKind): boolean {
  return kind === 'BAL' || kind === 'RAM' || kind === 'S'
}

export { battleWallSectionOpenAt, battleWallSectionStrength } from './battle-navigation'

export function landUnitCanClimb(kind: LandUnitKind): boolean {
  return landUnitCanUseWall(kind) || kind === 'ENG'
}

export function landUnitCanUseWall(kind: LandUnitKind): boolean {
  return kind === 'M' || kind === 'B' || kind === 'L' || kind === 'H' || kind === 'P'
}

export type BattleFormation = 'line' | 'column'
export type BattlePace = 'walk' | 'run'
export type BattleSpacing = 'close' | 'loose'
type BattleMountOrder = { type: 'dismount' } | { type: 'remount' }
export type BattleConfigurationOrder =
  | { type: 'formation'; formation: BattleFormation }
  | { type: 'pace'; pace: BattlePace }
  | { type: 'spacing'; spacing: BattleSpacing }
  | BattleMountOrder

function isMountOrder(order: BattleOrder): order is BattleMountOrder {
  return order.type === 'dismount' || order.type === 'remount'
}

export function isBattleConfigurationOrder(order: BattleOrder): order is BattleConfigurationOrder {
  return order.type === 'formation' || order.type === 'pace' || order.type === 'spacing' || isMountOrder(order)
}

export type BattleOrder =
  | { type: 'hold' }
  | { type: 'back' }
  | { type: 'gate'; gateId?: string }
  | { type: 'wall-section'; sectionId: string }
  | { type: 'siege-tower'; towerId: string }
  | { type: 'deploy-ladder'; to: BattlePoint }
  | { type: 'climb'; entryId: string }
  | { type: 'wall'; stationId: string }
  | { type: 'move'; to: BattlePoint; viaBreach?: string }
  | { type: 'attack'; targetId: string }
  | { type: 'build'; structure: BattleStructureKind; to: BattlePoint }
  | BattleConfigurationOrder

export interface BattleUnitSpec {
  id: string
  side: BattleSide
  faction?: number
  allied?: boolean
  kind: LandUnitKind
  strength: number
  battles?: number
  position: BattlePoint
  facing?: BattlePoint
  morale?: number
  shield?: number
  rally?: boolean
  commander?: { id: string; name: string }
}

export interface BattleReinforcement {
  armyId: string
  name: string
  side: BattleSide
  faction?: number
  allied?: boolean
  arrivalTick: number
  units: readonly BattleUnitSpec[]
}

export type BattleWall = 'front' | 'right' | 'back' | 'left'
export type BattleWallLayer = 'outer' | 'inner'

export interface BattleWallSegment {
  id: string
  from: BattlePoint
  to: BattlePoint
  layer: BattleWallLayer
  height: number
  inward: BattlePoint
}

export interface BattleWallSection {
  id: string
  wallId: string
  from: BattlePoint
  to: BattlePoint
  strength: number
  capacity?: number
  damageResistance?: number
}

export interface BattleSiegeTower {
  id: string
  position: BattlePoint
  radius: number
  layer: BattleWallLayer
  strength: number
  capacity?: number
  damageResistance?: number
}

export interface BattleSiegeEntry {
  id: string
  kind: 'gate' | 'ladder'
  wall: BattleWall
  wallId?: string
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
  wallId?: string
  position: BattlePoint
  access: BattlePoint
  elevation: number
}

export interface BattleSiegeSpec {
  entries: readonly BattleSiegeEntry[]
  wallPositions: readonly BattleWallPosition[]
  walls?: readonly BattleWallSegment[]
  sections?: readonly BattleWallSection[]
  towers?: readonly BattleSiegeTower[]
}

export interface BattleSpec {
  id: string
  kind: 'field' | 'assault'
  size: BattlePoint
  units: BattleUnitSpec[]
  reinforcements?: readonly BattleReinforcement[]
  approach: BattlePoint
  meeting?: BattlePoint
  aiTemperaments?: Partial<Record<BattleSide, BattleAITemperament>>
  moraleRules?: 'witness'
  /** Older replay openings omit this to retain their original timing. */
  tacticalRules?: 'paced'
  /** Opts the battle into the atlas's natural elevation profile. */
  naturalRelief?: boolean
  fieldCamp?: true | 'populated'
  settlement?: SettlementPlan
  settlementDamage?: RealmCityDamage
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
  blocksSight?(from: BattlePoint, to: BattlePoint, destroyedTowerIds?: ReadonlySet<string>): boolean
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
  start?: BattlePoint
  contestedBy?: string
  exchanges?: number
  repelled?: true
}

export interface BattleLadder {
  id: string
  side: BattleSide
  entry: BattleSiegeEntry
  builderId: string
  progress: number
  required: number
}

export interface BattleLadderQuote {
  entry?: BattleSiegeEntry
  ticks: number
  accelerated?: boolean
  error?: string
}

export interface BattleUnit extends BattleUnitSpec {
  facing: BattlePoint
  morale: number
  shield: number
  rallied: boolean
  order: BattleOrder
  path: BattlePoint[]
  destination: BattlePoint | null
  formation?: BattleFormation
  pace?: BattlePace
  spacing?: BattleSpacing
  fatigue?: number
  dismounted?: true
  blockedTicks?: number
  groupMove?: true
  routed?: true
  supplies?: number
  construction?: BattleConstruction
  ambushReady?: true
  revealedUntil?: number
  wallStationId?: string
  wallTraversal?: BattleWallTraversal
  ladderDeployment?: { ladderId: string }
  reinforcementArmyId?: string
}

export type BattleEndReason = 'attacker-routed' | 'defender-routed' | 'courtyard' | 'timeout' | 'withdrawal'

export function battleDurationTicks(spec: BattleSpec): number {
  return spec.tacticalRules === 'paced' ? PACED_BATTLE_TICKS : TICKS_PER_SECOND * (spec.kind === 'assault' ? 240 : 180)
}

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
  ai?: true
}

export type BattleEvent =
  | { type: 'order'; tick: number; unitId: string; order: BattleOrder; destination?: BattlePoint | null; path?: BattlePoint[]; internal?: boolean; groupMove?: true; ai?: true }
  | { type: 'clash'; tick: number; unitId: string; strength: number; morale: number; pressure?: number }
  | { type: 'rout'; tick: number; unitId: string }
  | { type: 'morale-shock'; tick: number; unitId: string; sources: string[]; loss: number; morale: number }
  | { type: 'gate-open'; tick: number; gateId?: string }
  | { type: 'wall-breach'; tick: number; sectionId: string }
  | { type: 'tower-destroyed'; tick: number; towerId: string }
  | { type: 'construction'; tick: number; unitId: string; structure: BattleStructure }
  | { type: 'ladder-repelled'; tick: number; unitId: string; defenderId: string }
  | { type: 'ladder-ready'; tick: number; unitId: string; entryId: string }
  | { type: 'reinforcement-arrived'; tick: number; armyId: string; side: BattleSide; unitIds: string[] }
  | { type: 'result'; tick: number; winner: BattleSide; reason: BattleEndReason }

export interface BattleState {
  id: string
  spec: BattleSpec
  tick: number
  units: BattleUnit[]
  pending: QueuedOrder[]
  gateStrength: number
  gateStrengths?: Record<string, number>
  wallSectionStrengths?: Record<string, number>
  towerStrengths?: Record<string, number>
  courtyardTicks: number
  result: BattleResult | null
  logs: BattleEvent[]
  fallen?: BattleFallenBatch[]
  structures?: BattleStructure[]
  ladders?: BattleLadder[]
  arrivedReinforcements?: string[]
  unavailableReinforcements?: string[]
  reinforcementGraceSince?: Partial<Record<BattleSide, number>>
}

const HOLD: BattleOrder = { type: 'hold' }

function opposite(side: BattleSide): BattleSide {
  return side === 'attacker' ? 'defender' : 'attacker'
}

export function battleUnitCanAct(unit: Pick<BattleUnit, 'strength' | 'morale' | 'routed'>): boolean {
  return unit.strength > 0 && unit.morale > 0 && !unit.routed
}

export function battleUnitCanReceiveOrders(unit: Pick<BattleUnit, 'strength' | 'morale' | 'routed' | 'allied'>): boolean {
  return !unit.allied && battleUnitCanAct(unit)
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
  const bonus = unit.commander ? 0 : unitExperience(unit.battles).rank.morale
  return {
    ...unit,
    facing: face,
    strength: Math.min(100, Math.max(0, Math.round(unit.strength))),
    morale: Math.min(100, (unit.morale ?? LAND_UNITS[unit.kind].morale) + bonus),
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
  const sections = spec.siege?.sections
  const towers = spec.siege?.towers
  return {
    id: spec.id,
    spec,
    tick: 0,
    units: spec.units.map((unit) => setupUnit(spec, unit)),
    pending: [],
    gateStrength: Math.min(100, Math.max(0, spec.gate?.strength ?? 0)),
    ...(gates.length ? { gateStrengths: Object.fromEntries(gates.map(({ id, strength }) => [id, Math.min(100, Math.max(0, strength ?? spec.gate?.strength ?? 0))])) } : {}),
    ...(sections?.length ? { wallSectionStrengths: Object.fromEntries(sections.map(({ id, strength }) => [id, Math.max(0, strength)])) } : {}),
    ...(towers?.length ? { towerStrengths: Object.fromEntries(towers.map(({ id, strength }) => [id, Math.max(0, strength)])) } : {}),
    courtyardTicks: 0,
    result: null,
    logs: [],
  }
}

export function deployBattleUnit(state: BattleState, unitId: string, point: BattlePoint, terrain?: BattleTerrain): boolean {
  const post = state.spec.siege?.wallPositions.find(({ position }) => distance(position, point) <= EPSILON)
  if (post) return deployBattleWallUnit(state, unitId, post.id, terrain)
  const unit = state.units.find(({ id }) => id === unitId)
  if (!unit || !battleUnitCanReceiveOrders(unit) || state.tick || state.result || !formationFits(state, point, terrain)) return false
  const zone = battleDeploymentZone(state.spec, unit.side)
  if (!deploymentZoneFits(zone, point, formationRadius(state, point, terrain))) return false
  if (formationsOverlap(state, unit, point, terrain)) return false
  const original = state.spec.units.find(({ id }) => id === unitId)
  if (!original) return false
  const routeState = unit.side === 'defender' ? friendlyDeploymentGates(state, original.position, point) : state
  const staysInZone = deploymentZoneFits(zone, original.position)
  const fits = (position: BattlePoint) => distance(position, original.position) <= EPSILON
    || ((!staysInZone || deploymentZoneFits(zone, position)) && formationFits(routeState, position, terrain))
  if (crossesWall(routeState, original.position, point) || !footprintLineFits(original.position, point, fits)) {
    const footprintTerrain = { costAt: (position: BattlePoint) => fits(position) ? battleTravelCost(routeState, position, terrain) : Infinity }
    if (!findBattleRoute(routeState, original.position, point, footprintTerrain, 0)) return false
  }
  unit.position = point
  delete unit.wallStationId
  state.pending = state.pending.filter((queued) => queued.unitId !== unitId)
  return true
}

// The garrison can pass through its own inner gates while setting up. Keep the
// outer perimeter sealed, and never change gate strength in the live battle.
function friendlyDeploymentGates(state: BattleState, from: BattlePoint, to: BattlePoint): BattleState {
  const siege = state.spec.siege
  if (siege?.walls?.length && insideBattleCourt(state, from)
    && insideBattleCourt(state, from, 'inner') !== insideBattleCourt(state, to, 'inner')) {
    const gateStrengths = { ...state.gateStrengths }
    for (const entry of siege.entries) {
      if (entry.kind === 'gate' && wallSegment(state, entry.wallId)?.layer === 'inner') gateStrengths[entry.id] = 0
    }
    return { ...state, gateStrengths }
  }
  return state
}

export function deployBattleWallUnit(state: BattleState, unitId: string, stationId: string, terrain?: BattleTerrain): boolean {
  const unit = state.units.find(({ id }) => id === unitId)
  const post = wallPosition(state, stationId)
  const original = state.spec.units.find(({ id }) => id === unitId)
  if (state.tick || state.result || !unit || !battleUnitCanReceiveOrders(unit) || unit.side !== 'defender' || unit.commander
    || !landUnitCanUseWall(battleUnitCombatKind(unit)) || !post || !original || !insideBattleCourt(state, post.access) || !wallSegmentClear(post.access, post.position, terrain)
    || state.units.some((other) => other !== unit && isPresent(other) && other.wallStationId === post.id)
    || !findBattleRoute(friendlyDeploymentGates(state, original.position, post.access), original.position, post.access, terrain)) return false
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
  section?: true
  towerRadius?: number
}

function gateTarget(state: BattleState, gateId = BATTLE_FRONT_GATE): GateTarget | undefined {
  const gate = state.spec.gate
  if (!gate) return undefined
  const entry = state.spec.siege?.entries.find(({ id, kind }) => id === gateId && kind === 'gate')
  if (gateId === BATTLE_FRONT_GATE && (!entry || !state.spec.siege?.walls?.length)) {
    return { id: gateId, position: gate.position, inward: direction(gate.position, gate.courtyard), resistance: gate.damageResistance ?? 0 }
  }
  return entry && { id: gateId, position: entry.position, inward: direction(entry.outside, entry.inside),
    resistance: (gateId === BATTLE_FRONT_GATE ? gate.damageResistance : entry.damageResistance ?? gate.damageResistance) ?? 0 }
}

function wallSectionTarget(state: BattleState, sectionId: string): GateTarget | undefined {
  const section = state.spec.siege?.sections?.find(({ id }) => id === sectionId)
  const wall = wallSegment(state, section?.wallId)
  if (!section || !wall) return undefined
  return { id: section.id, position: wallSectionMidpoint(section), inward: wall.inward,
    resistance: section.damageResistance ?? 0, section: true }
}

export function battleSiegeTowerStrength(state: BattleState, towerId: string): number {
  return state.towerStrengths?.[towerId] ?? Math.max(0, state.spec.siege?.towers?.find(({ id }) => id === towerId)?.strength ?? 0)
}

function siegeTowerTarget(state: BattleState, towerId: string): GateTarget | undefined {
  const tower = state.spec.siege?.towers?.find(({ id }) => id === towerId)
  if (!tower) return undefined
  const adjoiningWalls = state.spec.siege?.walls?.filter((wall) => wall.layer === tower.layer
    && distance(battleWallProjection(wall, tower.position).position, tower.position) <= tower.radius) ?? []
  const inward = adjoiningWalls.length ? direction([0, 0], adjoiningWalls.reduce((total, wall) => add(total, wall.inward), [0, 0] as BattlePoint))
    : direction(tower.position, state.spec.gate?.courtyard ?? add(tower.position, state.spec.approach))
  return { id: tower.id, position: tower.position, inward, resistance: tower.damageResistance ?? 0, towerRadius: tower.radius }
}

type SiegeAttackOrder = Extract<BattleOrder, { type: 'wall-section' | 'siege-tower' }>

function siegeAttackTarget(state: BattleState, order: SiegeAttackOrder): GateTarget | undefined {
  return order.type === 'wall-section' ? wallSectionTarget(state, order.sectionId) : siegeTowerTarget(state, order.towerId)
}

function siegeAttackStrength(state: BattleState, order: SiegeAttackOrder): number {
  return order.type === 'wall-section' ? battleWallSectionStrength(state, order.sectionId) : battleSiegeTowerStrength(state, order.towerId)
}

function canHitGate(state: BattleState, unit: BattleUnit, point: BattlePoint, gate: GateTarget, terrain?: BattleTerrain): boolean {
  const towardUnit = subtract(point, gate.position)
  const centerDistance = distance(point, gate.position)
  if (gate.towerRadius !== undefined && centerDistance <= gate.towerRadius + 0.2) return false
  const aim = gate.towerRadius === undefined ? gate.position
    : add(gate.position, scale(direction(gate.position, point), gate.towerRadius + 0.1))
  const gap = distance(point, aim)
  const range = gateRange(unit)
  const effectiveRange = unit.kind === 'BAL' && state.spec.naturalRelief
    ? rangeAtHeight(range, heightDifference(point, aim, terrain), Boolean(state.spec.siege?.walls?.length))
    : range
  return gap <= effectiveRange + EPSILON
    && (gate.towerRadius !== undefined || dot(towardUnit, gate.inward) < 0)
    && (!(gate.section || gate.towerRadius !== undefined) || unit.kind === 'BAL' || !crossesWall(state, point, aim))
    && (unit.kind !== 'BAL' || (gap >= BALLISTA_MIN_RANGE && hasLineOfSight(state, point, aim, terrain)))
}

function gateSlot(state: BattleState, unit: BattleUnit, gate: GateTarget, terrain?: BattleTerrain): { point: BattlePoint; path: BattlePoint[] } | null {
  const axis = gate.inward
  const across = tangent(axis)
  if (unit.kind === 'BAL') {
    for (const distanceFromGate of gate.section || gate.towerRadius !== undefined ? [58, 42, 26, 17] : [58, 42, 26]) {
      for (const offset of [0, -12, 12]) {
        const point = add(gate.position, add(scale(axis, -distanceFromGate - (gate.towerRadius ?? 0)), scale(across, offset)))
        if (!canHitGate(state, unit, point, gate, terrain)) continue
        const path = findBattleRoute(state, unit.position, point, terrain)
        if (path) return { point, path }
      }
    }
    return null
  }
  const index = state.units.filter((other) => other.side === unit.side && isPresent(other)).indexOf(unit)
  const slots = [0, -0.78, 0.78, -1.32, 1.32, -0.4, 0.4, 0]
  const radius = gateRange(unit) + (gate.towerRadius ?? 0) - 0.25
  const angle = slots[Math.max(0, index) % slots.length]
  for (const bearing of gate.id === BATTLE_FRONT_GATE ? [angle] : [angle, 0, -angle, -0.5, 0.5]) {
    const point = add(gate.position, add(scale(axis, -radius * Math.cos(bearing)), scale(across, radius * Math.sin(bearing))))
    const path = findBattleRoute(state, unit.position, point, terrain)
    if (path) return { point, path }
  }
  return null
}

function terrainBlocksBattleSight(state: BattleState, a: BattlePoint, b: BattlePoint, terrain?: BattleTerrain): boolean {
  if (!terrain?.blocksSight) return false
  let destroyed: Set<string> | undefined
  for (const { id, strength } of state.spec.siege?.towers ?? []) {
    if ((state.towerStrengths?.[id] ?? strength) <= 0) (destroyed ??= new Set()).add(id)
  }
  return terrain.blocksSight(a, b, destroyed)
}

function hasLineOfSight(state: BattleState, a: BattlePoint, b: BattlePoint, terrain?: BattleTerrain): boolean {
  return !crossesWall(state, a, b) && !terrainBlocksBattleSight(state, a, b, terrain)
}

function heightDifference(from: BattlePoint, to: BattlePoint, terrain?: BattleTerrain): number {
  if (!terrain?.elevationAt) return 0
  const difference = terrain.elevationAt(from) - terrain.elevationAt(to)
  return Number.isFinite(difference) ? difference : 0
}

function rangeAtHeight(range: number, elevation: number, layered: boolean): number {
  const bonus = Math.max(layered ? -12 : -8, Math.min(layered ? 22 : 12, elevation * (layered ? 5 : 4)))
  return range + bonus
}

function wallPosition(state: BattleState, id?: string): BattleWallPosition | undefined {
  const post = id ? state.spec.siege?.wallPositions.find((candidate) => candidate.id === id) : undefined
  return post && !battleWallSectionOpenAt(state, post.wallId, post.position) ? post : undefined
}

export function battleSiegeEntries(state: BattleState): readonly BattleSiegeEntry[] {
  const entries = state.spec.siege?.entries ?? []
  if (!state.spec.siege?.walls?.length) return entries
  return [...entries.filter(({ kind }) => kind === 'gate'), ...(state.ladders ?? [])
    .filter(({ progress, required }) => progress >= required).map(({ entry }) => entry)]
}

function wallSegment(state: BattleState, wallId?: string): BattleWallSegment | undefined {
  return wallId ? state.spec.siege?.walls?.find(({ id }) => id === wallId) : undefined
}

function wallSegmentClear(from: BattlePoint, to: BattlePoint, terrain?: BattleTerrain): boolean {
  return !terrain || footprintLineFits(from, to, (point) => Number.isFinite(terrain.costAt(point)))
}

function assaultLadder(state: BattleState, id: string): BattleSiegeEntry | undefined {
  if (!state.spec.siege?.walls?.length) return state.spec.siege?.entries.find((entry) => entry.id === id && entry.kind === 'ladder')
  const entry = state.ladders?.find((ladder) => ladder.id === id && ladder.progress >= ladder.required)?.entry
  return entry && !battleWallSectionOpenAt(state, entry.wallId, entry.position) ? entry : undefined
}

function attackLayer(state: BattleState, position: BattlePoint): BattleWallLayer | undefined {
  if (!insideBattleCourt(state, position)) return 'outer'
  if (state.spec.siege?.walls?.some(({ layer }) => layer === 'inner') && !insideBattleCourt(state, position, 'inner')) return 'inner'
  return undefined
}

function ladderEngineer(state: BattleState, builder: BattleUnit, foot: BattlePoint): boolean {
  return builder.kind === 'ENG' || state.units.some((unit) => unit.side === builder.side && unit.kind === 'ENG' && isPresent(unit)
    && distance(unit.position, foot) <= LADDER_ENGINEER_RANGE && !crossesWall(state, unit.position, foot))
}

function existingLadderAt(state: BattleState, side: BattleSide, point: BattlePoint): BattleLadder | undefined {
  return state.ladders?.find((ladder) => ladder.side === side && distance(ladder.entry.position, point) <= 6)
}

function ladderSite(state: BattleState, unit: BattleUnit, click: BattlePoint, terrain?: BattleTerrain): (BattleLadderQuote & { path?: BattlePoint[] }) {
  const walls = state.spec.siege?.walls
  if (!walls?.length) return { ticks: 0, error: 'У этой стены нет участков для установки лестницы.' }
  if (unit.side !== 'attacker' || !isPresent(unit) || unit.commander || !landUnitCanClimb(battleUnitCombatKind(unit)) || unit.wallTraversal)
    return { ticks: 0, error: 'Для установки лестницы нужен пеший отряд.' }
  if (!Array.isArray(click) || click.length !== 2 || !click.every(Number.isFinite)) return { ticks: 0, error: 'Укажите участок стены.' }
  const ring = attackLayer(state, unit.position)
  if (state.spec.siege?.entries.some((entry) => entry.kind === 'gate' && wallSegment(state, entry.wallId)?.layer === ring
    && distance(entry.position, click) < entry.openingWidth / 2 - EPSILON)) return { ticks: 0, error: 'Лестница крепится к стене рядом с воротами.' }
  const existing = existingLadderAt(state, unit.side, click)
  if (existing && wallSegment(state, existing.entry.wallId)?.layer === ring) {
    const accelerated = ladderEngineer(state, unit, existing.entry.outside)
    const path = findBattleRoute(state, unit.position, existing.entry.outside, terrain)
    if (path) return { entry: existing.entry, ticks: Math.ceil((existing.required - existing.progress) / (accelerated ? 2 : 1)), accelerated, path }
  }
  const nearby = walls.filter(({ layer }) => layer === ring).map((wall) => ({ wall, ...battleWallProjection(wall, click) }))
    .filter(({ position }) => distance(position, click) <= 14)
    .sort((a, b) => distance(a.position, click) - distance(b.position, click) || compareBattleIds(a.wall, b.wall))
  if (!nearby.length) return { ticks: 0, error: 'Укажите доступную стену перед отрядом.' }
  for (const { wall, along, length } of nearby) {
    if (battleWallSectionOpenAt(state, wall.id, add(wall.from, scale(direction(wall.from, wall.to), along)))) continue
    const axis = direction(wall.from, wall.to)
    const cornerGap = Math.min(6, Math.max(2.5, length * 0.095))
    const gateGap = length < 46 ? 2 : 4
    const nearbyGates = state.spec.siege?.entries.filter(({ kind, wallId }) => kind === 'gate' && wallId === wall.id) ?? []
    if (nearbyGates.some(({ position, openingWidth }) => Math.abs(along - battleWallProjection(wall, position).along) < openingWidth / 2 - EPSILON)) continue
    const at = (offset: number) => Math.max(cornerGap, Math.min(length - cornerGap, offset))
    const offsets = [...new Set([along, along - 2, along + 2, along - 4, along + 4, along - 6, along + 6, along - 8, along + 8].map(at))]
    const inward = direction([0, 0], wall.inward)
    for (const offset of offsets) {
      const position = add(wall.from, scale(axis, offset))
      if (battleWallSectionOpenAt(state, wall.id, position)
        || nearbyGates.some((entry) => distance(entry.position, position) < entry.openingWidth / 2 + gateGap)
        || state.ladders?.some(({ entry }) => distance(entry.position, position) < 8)) continue
      for (const depth of length < 46 ? [8, 6, 5] : [8, 6]) {
        const outside = add(position, scale(inward, -depth))
        const inside = add(position, scale(inward, depth))
        if (insideBattleCourt(state, outside, wall.layer) || !insideBattleCourt(state, inside, wall.layer)
          || crossesWall(state, outside, inside, wall.id) || !crossesWall(state, outside, inside)
          || !formationFits(state, outside, terrain) || !formationFits(state, inside, terrain)
          || !wallSegmentClear(outside, inside, terrain)) continue
        const path = findBattleRoute(state, unit.position, outside, terrain)
        if (!path) continue
        const alignment = dot(state.spec.approach, inward)
        const side = alignment >= 0.65 ? 'front' : alignment <= -0.65 ? 'back' : dot(tangent(state.spec.approach), inward) > 0 ? 'left' : 'right'
        const accelerated = ladderEngineer(state, unit, outside)
        const entry: BattleSiegeEntry = { id: '', kind: 'ladder', wall: side, wallId: wall.id, position, outside, inside,
          openingWidth: 0, approach: [outside], elevation: wall.height }
        return { ticks: accelerated ? LADDER_WORK / 2 : LADDER_WORK, accelerated, entry, path }
      }
    }
  }
  return { ticks: 0, error: 'Здесь нет свободного подхода и места для спуска.' }
}

function ladderStaging(state: BattleState, unit: BattleUnit, entry: BattleSiegeEntry, terrain?: BattleTerrain): { point: BattlePoint; path: BattlePoint[] } | null {
  const sameSite = (order: BattleOrder) => order.type === 'deploy-ladder' && distance(order.to, entry.position) <= 6
  const active = state.units.filter((other) => other !== unit && other.side === unit.side && isPresent(other) && sameSite(other.order))
  const pending = state.pending.filter(({ unitId, order }) => unitId !== unit.id && sameSite(order))
  if (!entry.id && !active.length && !pending.length) return null
  const reserved = [...active.map(({ destination }) => destination), ...pending.map(({ destination }) => destination)]
    .filter((point): point is BattlePoint => !!point)
  const outward = direction(entry.inside, entry.outside)
  const across = tangent(outward)
  for (const [depth, offset] of [[5, -9], [5, 9], [12, 0], [12, -9], [12, 9], [8, -17], [8, 17]]) {
    const point = add(entry.outside, add(scale(outward, depth), scale(across, offset)))
    if (reserved.some((other) => distance(other, point) < 7) || !formationFits(state, point, terrain)
      || formationsOverlap(state, unit, point, terrain)) continue
    const path = findBattleRoute(state, unit.position, point, terrain)
    if (path) return { point, path }
  }
  return null
}

export function battleLadderQuote(state: BattleState, unitId: string, click: BattlePoint, terrain?: BattleTerrain): BattleLadderQuote {
  const unit = state.units.find(({ id }) => id === unitId)
  if (!unit || state.result) return { ticks: 0, error: 'Выберите боеспособный пеший отряд.' }
  if (unit.allied) return { ticks: 0, error: 'Союзный отряд действует самостоятельно.' }
  const { entry, ticks, error, accelerated } = ladderSite(state, unit, click, terrain)
  return { entry, ticks, error, accelerated }
}

// Ladders, including free placements, need to meet the same stretch of
// parapet. A post across the gate, around a corner or on a second ring
// cannot defend this landing.
export function battleWallPostCovers(state: BattleState, post: BattleWallPosition, entry: BattleSiegeEntry): boolean {
  if (entry.kind !== 'ladder' || distance(post.position, entry.position) > WALL_GUARD_REACH) return false
  if (post.wallId || entry.wallId) {
    if (post.wallId !== entry.wallId) return false
  } else if (post.wall !== entry.wall) return false
  const line = wallSegment(state, post.wallId)
  const origin = line ? battleWallProjection(line, post.position).position : post.position
  return !state.spec.siege?.entries.some((gate) => gate.kind === 'gate'
    && (line ? gate.wallId === line.id : gate.wall === post.wall)
    && dot(subtract(origin, gate.position), subtract(entry.position, gate.position)) < 0)
}

export function battleWallGuardAt(state: BattleState, entry: BattleSiegeEntry): BattleUnit | undefined {
  let nearest: BattleUnit | undefined
  let gap = Infinity
  for (const unit of state.units) {
    if (unit.side !== 'defender' || !unit.wallStationId || unit.wallTraversal || !isPresent(unit)
      || !landUnitCanUseWall(battleUnitCombatKind(unit))) continue
    const post = wallPosition(state, unit.wallStationId)
    if (!post || !battleWallPostCovers(state, post, entry)) continue
    // A second ladder nearby can outflank the same formation.
    if (state.units.some((other) => other.wallTraversal?.contestedBy === unit.id
      && other.wallTraversal.id !== entry.id && isPresent(other))) continue
    const d = distance(unit.position, entry.position)
    if (!nearest || d < gap || d === gap && compareBattleIds(unit, nearest) < 0) {
      nearest = unit
      gap = d
    }
  }
  return nearest
}

export function battleWallClimbProgress(unit: BattleUnit): number | undefined {
  const transit = unit.wallTraversal
  if (!transit) return undefined
  if (transit.direction === 'assault') return 1 - Math.abs(1 - transit.ticks / WALL_CREST)
  const fraction = transit.ticks / WALL_STAIRS_TICKS
  return transit.direction === 'up' ? fraction : 1 - fraction
}

function wallHeight(state: BattleState, unit: BattleUnit): number {
  const transit = unit.wallTraversal
  if (!transit) return wallPosition(state, unit.wallStationId)?.elevation ?? 0
  const height = transit.direction === 'assault' ? assaultLadder(state, transit.id)?.elevation ?? 3
    : wallPosition(state, transit.id)?.elevation ?? 0
  return height * battleWallClimbProgress(unit)!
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
  const wall = wallSegment(state, post?.wallId)
  if (post && wall) return battleWallProjection(wall, post.position).position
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
  const kind = battleUnitCombatKind(unit)
  if (kind === 'BAL') return 84
  if (kind === 'RB') return 44
  return kind === 'B' ? 56 : MELEE_RANGE
}

function inWoodlandCover(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  return unit.order.type === 'hold' && !unit.wallStationId && !unit.wallTraversal && !battleUnitIsMounted(unit) && landUnitCanFight(unit.kind) && unit.kind !== 'BAL'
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
  const layered = Boolean(state.spec.siege?.walls?.length)
  const effectiveRange = range > MELEE_RANGE ? rangeAtHeight(range, elevation, layered) : range
  const meleeReach = range > MELEE_RANGE || (!unit.wallStationId && !enemy.wallStationId
    && Math.abs(wallHeight(state, unit) - wallHeight(state, enemy)) < 1.65)
  const from = unitSightPoint(state, unit)
  const to = unitSightPoint(state, enemy)
  const raisedShot = layered && range > MELEE_RANGE && (wallHeight(state, unit) > 0 || wallHeight(state, enemy) > 0)
  const start = raisedShot ? battleUnitElevation(state, unit, terrain) : 0
  return isPresent(enemy) && gap <= effectiveRange + EPSILON
    && meleeReach
    && (unit.kind !== 'BAL' || range === MELEE_RANGE || gap >= BALLISTA_MIN_RANGE)
    && (gap <= MELEE_RANGE || battleUnitVisibleTo(state, enemy, unit.side, terrain))
    && !crossesWall(state, from, to, undefined, raisedShot
      ? (point, wall, fraction) => start - elevation * fraction + 0.6 >= (terrain?.elevationAt?.(point) ?? 0) + wall.height
      : undefined)
    && !terrainBlocksBattleSight(state, from, to, terrain)
    && (range > MELEE_RANGE || !terrain || Number.isFinite(battlePathCost(state, unit.position, [enemy.position], terrain)))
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

function constructionQuote(state: BattleState, unit: BattleUnit | undefined, kind: BattleStructureKind, point: BattlePoint, terrain?: BattleTerrain) {
  const rule = Object.hasOwn(BATTLE_CONSTRUCTIONS, kind) ? BATTLE_CONSTRUCTIONS[kind] : undefined
  const supplies = unit?.kind === 'ENG' ? unit.supplies ?? BATTLE_ENGINEER_SUPPLIES : 0
  const estimate = { supplies, cost: rule?.cost ?? 0, ticks: rule?.ticks ?? 0, radius: rule?.radius ?? 0 }
  if (!unit || state.result || unit.kind !== 'ENG' || !isPresent(unit) || !rule) return { ...estimate, error: 'Нужен боеспособный отряд инженеров.' }
  if (unit.construction) return { ...estimate, error: 'Инженеры уже строят.' }
  if (supplies < rule.cost) return { ...estimate, error: 'Не хватает материалов.' }
  if (Array.isArray(point) && distance(unit.position, point) > 14) return { ...estimate, error: 'Подведите инженеров к площадке.' }
  return { ...estimate, error: constructionSiteError(state, unit, point, rule.radius, terrain) }
}

export function battleConstructionQuote(state: BattleState, unitId: string, kind: BattleStructureKind, point: BattlePoint, terrain?: BattleTerrain) {
  const unit = state.units.find(({ id }) => id === unitId)
  if (unit?.allied) return { ...constructionQuote(state, undefined, kind, point, terrain), error: 'Союзный отряд действует самостоятельно.' }
  return constructionQuote(state, unit, kind, point, terrain)
}

function beginConstruction(state: BattleState, unit: BattleUnit, order: Extract<BattleOrder, { type: 'build' }>, terrain?: BattleTerrain): boolean {
  const quote = constructionQuote(state, unit, order.structure, order.to, terrain)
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

function canFollowOrderMounted(kind: LandUnitKind, order: BattleOrder): boolean {
  return order.type !== 'wall' && order.type !== 'climb' && order.type !== 'deploy-ladder'
    && (order.type !== 'gate' || landUnitCanAttackGate(kind))
}

export function battleUnitCanRemount(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  if (!unit.dismounted || !landUnitCanDismount(unit.kind) || unit.wallStationId || unit.wallTraversal
    || unit.ladderDeployment || !battleUnitCanReceiveOrders(unit)) return false
  const action = state.pending.find(({ unitId, order }) => unitId === unit.id && !isBattleConfigurationOrder(order))?.order ?? unit.order
  return canFollowOrderMounted(unit.kind, action) && !nearbyMeleeOpponent(state, unit, terrain)
}

function canConfigureUnit(state: BattleState, unit: BattleUnit, order: BattleConfigurationOrder, terrain?: BattleTerrain): boolean {
  switch (order.type) {
    case 'formation': return order.formation === 'line' || order.formation === 'column'
    case 'pace': return order.pace === 'walk' || order.pace === 'run'
    case 'spacing': return (order.spacing === 'close' || order.spacing === 'loose') && battleUnitCanChangeSpacing(unit)
    case 'dismount': return battleUnitIsMounted(unit) && !unit.wallStationId && !unit.wallTraversal
    case 'remount': return battleUnitCanRemount(state, unit, terrain)
  }
}

function configureUnit(state: BattleState, unit: BattleUnit, order: BattleConfigurationOrder, terrain?: BattleTerrain): boolean {
  if (!canConfigureUnit(state, unit, order, terrain)) return false
  switch (order.type) {
    case 'formation':
      unit.formation = order.formation
      break
    case 'pace':
      unit.pace = order.pace
      break
    case 'spacing':
      unit.spacing = order.spacing
      break
    case 'dismount':
      unit.dismounted = true
      break
    case 'remount':
      delete unit.dismounted
      delete unit.spacing
      break
  }
  return true
}

export function configureBattleDeployment(state: BattleState, unitId: string, order: BattleConfigurationOrder, terrain?: BattleTerrain): boolean {
  if (state.tick || state.result) return false
  const unit = state.units.find(({ id }) => id === unitId)
  return Boolean(unit && battleUnitCanReceiveOrders(unit) && configureUnit(state, unit, order, terrain))
}

function pendingMountOrder(state: BattleState, id: string): BattleMountOrder | undefined {
  const order = state.pending.find(({ unitId, order }) => unitId === id && isMountOrder(order))?.order
  return order && isMountOrder(order) ? order : undefined
}

function prepareOrder(state: BattleState, original: BattleUnit, order: BattleOrder, terrain?: BattleTerrain): QueuedOrder | null {
  const mount = pendingMountOrder(state, original.id)
  const unit: BattleUnit = mount ? { ...original, dismounted: mount.type === 'dismount' ? true : undefined } : original
  if (isBattleConfigurationOrder(order)) {
    const allowed = mount && isMountOrder(order) ? mount.type !== order.type : canConfigureUnit(state, unit, order, terrain)
    return allowed ? { unitId: unit.id, order, destination: null, path: [] } : null
  }
  if (unit.wallTraversal) return null
  const post = wallPosition(state, unit.wallStationId)
  const start = post?.access ?? unit.position
  let destination: BattlePoint | null = null
  let path: BattlePoint[] | null = []
  let groupMove: true | undefined
  switch (order.type) {
    case 'move': {
      const { viaBreach } = order
      destination = order.to
      if (!viaBreach) path = findBattleRoute(state, start, destination, terrain)
      else {
        const section = state.spec.siege?.sections?.find(({ id }) => id === viaBreach)
        const wall = section && wallSegment(state, section.wallId)
        if (!section || !wall || battleWallSectionStrength(state, section.id) > 0) return null
        const alreadyInside = insideBattleCourt(state, start, wall.layer) && insideBattleCourt(state, destination, wall.layer)
        path = alreadyInside ? findBattleRoute(state, start, destination, terrain)
          : findBattlePassageRoute(state, start, { ...sectionPassage(state, section), layer: wall.layer }, destination, terrain)
        if (path && !alreadyInside) groupMove = true
      }
      break
    }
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
      const { targetId } = order
      const enemy = state.units.find(({ id }) => id === targetId)
      if (!enemy || enemy.side === unit.side || !isPresent(enemy) || !battleUnitVisibleTo(state, enemy, unit.side, terrain)) return null
      if (unit.kind === 'BAL' && distance(unit.position, enemy.position) < BALLISTA_MIN_RANGE) return null
      destination = attackDestination(state, unit, enemy)
      if (!inRange(state, unit, enemy, terrain)) path = findBattleRoute(state, start, destination, terrain)
      break
    }
    case 'gate':
    case 'wall-section':
    case 'siege-tower': {
      if (unit.side !== 'attacker' || unit.commander) return null
      const gate = order.type === 'gate' ? gateTarget(state, order.gateId) : siegeAttackTarget(state, order)
      const eligible = order.type === 'gate'
        ? landUnitCanAttackGate(battleUnitCombatKind(unit)) && battleGateStrength(state, order.gateId) > 0
        : landUnitCanAttackWallSection(unit.kind) && siegeAttackStrength(state, order) > 0
      if (!gate || !eligible) return null
      if (canHitGate(state, unit, unit.position, gate, terrain)) break
      const slot = gateSlot(state, unit, gate, terrain)
      if (!slot) return null
      destination = slot.point
      path = slot.path
      break
    }
    case 'climb': {
      const entry = assaultLadder(state, order.entryId)
      const layer = wallSegment(state, entry?.wallId)?.layer ?? 'outer'
      if (!entry || unit.side !== 'attacker' || unit.commander || !landUnitCanClimb(battleUnitCombatKind(unit)) || attackLayer(state, start) !== layer
        || insideBattleCourt(state, entry.outside, layer) || !insideBattleCourt(state, entry.inside, layer)
        || !crossesWall(state, entry.outside, entry.inside) || !wallSegmentClear(entry.outside, entry.position, terrain)
        || !wallSegmentClear(entry.position, entry.inside, terrain)) return null
      destination = entry.outside
      path = findBattleRoute(state, start, destination, terrain)
      if (entry.wallId) groupMove = true
      break
    }
    case 'deploy-ladder': {
      const site = ladderSite(state, unit, order.to, terrain)
      if (!site.entry || !site.path || unit.ladderDeployment?.ladderId === site.entry.id) return null
      if (site.entry.id && !site.ticks) return prepareOrder(state, unit, { type: 'climb', entryId: site.entry.id }, terrain)
      const staging = ladderStaging(state, unit, site.entry, terrain)
      order = { type: 'deploy-ladder', to: site.entry.position }
      destination = staging?.point ?? site.entry.outside
      path = staging?.path ?? site.path
      break
    }
    case 'wall': {
      const target = wallPosition(state, order.stationId)
      if (!target || target === post || unit.side !== 'defender' || unit.commander || !landUnitCanUseWall(battleUnitCombatKind(unit))
        || !insideBattleCourt(state, start) || !insideBattleCourt(state, target.access)
        || !wallSegmentClear(target.access, target.position, terrain)
        || state.units.some((other) => other !== unit && isPresent(other) && (other.wallStationId === target.id
          || other.order.type === 'wall' && other.order.stationId === target.id))
        || state.pending.some((next) => next.unitId !== unit.id && next.order.type === 'wall' && next.order.stationId === target.id)) return null
      destination = target.access
      path = findBattleRoute(state, start, destination, terrain)
      break
    }
    case 'build':
      if (constructionQuote(state, unit, order.structure, order.to, terrain).error) return null
      break
  }
  return path ? { unitId: unit.id, order, destination, path, ...(groupMove ? { groupMove } : {}) } : null
}

export function canIssueBattleOrder(state: BattleState, unitId: string, order: BattleOrder, terrain?: BattleTerrain): boolean {
  const unit = state.units.find(({ id }) => id === unitId)
  return Boolean(!state.result && unit && battleUnitCanReceiveOrders(unit) && prepareOrder(state, unit, order, terrain))
}

export function issueBattleOrder(state: BattleState, unitId: string, order: BattleOrder, terrain?: BattleTerrain): boolean {
  if (state.result) return false
  const unit = state.units.find(({ id }) => id === unitId)
  if (!unit || !battleUnitCanReceiveOrders(unit)) return false
  const queued = prepareOrder(state, unit, order, terrain)
  if (!queued) return false
  queueBattleOrder(state, queued)
  return true
}

function queueBattleOrder(state: BattleState, queued: QueuedOrder) {
  const mount = isMountOrder(queued.order) ? pendingMountOrder(state, queued.unitId) : undefined
  if (mount) {
    const unit = state.units.find(({ id }) => id === queued.unitId)
    state.pending = state.pending.filter(({ unitId, order }) => {
      if (unitId !== queued.unitId) return true
      if (isMountOrder(order)) return false
      if (mount.type === 'remount') return true
      // The canceled dismount was required for these pending foot orders.
      return order.type !== 'spacing' && (!unit || canFollowOrderMounted(unit.kind, order))
    })
    return
  }
  const configuration = isBattleConfigurationOrder(queued.order)
  state.pending = state.pending.filter((previous) => previous.unitId !== queued.unitId
    || (configuration ? previous.order.type !== queued.order.type : isBattleConfigurationOrder(previous.order)))
  state.pending.push(queued)
}

export function issueGroupBattleMove(state: BattleState, unitIds: readonly string[], target: BattlePoint,
  terrain?: BattleTerrain, viaBreach?: string): number {
  if (state.result) return 0
  const selectedIds = new Set(unitIds)
  const units = state.units.filter((unit) => selectedIds.has(unit.id) && battleUnitCanReceiveOrders(unit))
  if (!units.length) return 0
  const moveTo = (to: BattlePoint): BattleOrder => ({ type: 'move', to, ...(viaBreach ? { viaBreach } : {}) })
  if (units.length === 1) return Number(issueBattleOrder(state, units[0].id, moveTo(target), terrain))
  if (!Number.isFinite(battleTravelCost(state, target, terrain))) return 0
  const positions = [...nearbyBattlePoints(target, units.length >= 4 ? 12 : 8)]
  const ranked = units.map((unit) => {
    const path = viaBreach ? prepareOrder(state, unit, moveTo(target), terrain)?.path
      : findBattleRoute(state, unit.position, target, terrain)
    return { unit, cost: path ? battlePathCost(state, unit.position, path, terrain) : Infinity }
  }).sort((a, b) => (a.cost === b.cost ? compareBattleIds(a.unit, b.unit) : a.cost - b.cost))
  let accepted = 0
  for (const { unit } of ranked) {
    for (const point of positions) {
      if (!formationFits(state, point, terrain) || formationsOverlap(state, unit, point, terrain)) continue
      const radius = formationRadius(state, point, terrain)
      const reserved = state.units.some((other) => {
        if (other.id === unit.id || !isPresent(other)) return false
        const next = state.pending.find(({ unitId, order }) => unitId === other.id && !isBattleConfigurationOrder(order))
        const destination = next ? next.destination : other.destination
        return destination && distance(destination, point) < radius + formationRadius(state, destination, terrain) - EPSILON
      })
      if (reserved) continue
      const queued = prepareOrder(state, unit, moveTo(point), terrain)
      if (!queued) continue
      queueBattleOrder(state, { ...queued, groupMove: true })
      accepted++
      break
    }
  }
  return accepted
}

function setOrder(state: BattleState, unit: BattleUnit, queued: QueuedOrder, internal = false, terrain?: BattleTerrain): void {
  if (isBattleConfigurationOrder(queued.order)) {
    if (configureUnit(state, unit, queued.order, terrain)) {
      state.logs.push({ type: 'order', tick: state.tick, unitId: unit.id, order: queued.order, destination: null, path: [] })
    }
    return
  }
  cancelLadderWork(state, unit)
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
    ...(queued.groupMove ? { groupMove: true } : {}), ...(queued.ai ? { ai: true } : {}),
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

function cancelLadderWork(state: BattleState, unit: BattleUnit): void {
  const building = unit.ladderDeployment
  if (!building) return
  state.ladders = state.ladders?.filter(({ id, progress, required }) => id !== building.ladderId || progress >= required)
  delete unit.ladderDeployment
}

function progressLadderOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  if (unit.order.type !== 'deploy-ladder') return
  if (unit.path.length) travel(state, unit, terrain)
  if (unit.path.length) return
  let ladder = state.ladders?.find(({ id }) => id === unit.ladderDeployment?.ladderId)
  if (!ladder) {
    const existing = existingLadderAt(state, unit.side, unit.order.to)
    if (existing) {
      if (existing.progress < existing.required) return
      const climb = prepareOrder(state, unit, { type: 'climb', entryId: existing.id }, terrain)
      if (climb) setOrder(state, unit, climb, true)
      else hold(unit)
      return
    }
    const site = ladderSite(state, unit, unit.order.to, terrain)
    if (!site.entry) { hold(unit); return }
    if (distance(unit.position, site.entry.outside) > EPSILON) {
      const waitingForBuilder = state.units.some((other) => other !== unit && other.side === unit.side && isPresent(other)
        && other.order.type === 'deploy-ladder' && distance(other.order.to, site.entry!.position) <= 6
        && other.destination && distance(other.destination, site.entry!.outside) <= EPSILON)
      if (!waitingForBuilder) {
        unit.destination = site.entry.outside
        unit.path = site.path ?? []
      }
      return
    }
    const id = `ladder-${state.tick}-${unit.id}`
    ladder = { id, side: unit.side, entry: { ...site.entry, id }, builderId: unit.id, progress: 0, required: LADDER_WORK }
    unit.ladderDeployment = { ladderId: id }
    const ladders = state.ladders ??= []
    ladders.push(ladder)
  }
  ladder.progress = Math.min(ladder.required, ladder.progress + (ladderEngineer(state, unit, ladder.entry.outside) ? 2 : 1))
  if (ladder.progress < ladder.required) return
  delete unit.ladderDeployment
  state.logs.push({ type: 'ladder-ready', tick: state.tick, unitId: unit.id, entryId: ladder.id })
  const climb = prepareOrder(state, unit, { type: 'climb', entryId: ladder.id }, terrain)
  if (climb) setOrder(state, unit, climb, true)
  else hold(unit)
}

function courtyardReserve(state: BattleState, defenders: number): number {
  const temperament = state.spec.aiTemperaments?.defender
  const parts = temperament === 'cautious' ? 2 : temperament === 'aggressive' ? 4 : 3
  return Math.ceil(defenders / parts)
}

function guardCourtyard(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  const gate = state.spec.gate
  if (!gate || !hasBreach(state)) {
    return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  }
  if (state.spec.tacticalRules === 'paced' && state.spec.siege?.walls?.length
    && isCombatant(unit) && attackRange(unit) === MELEE_RANGE) {
    const assigned = unit.order.type === 'attack' ? unit.order.targetId : undefined
    if (assigned && state.units.some((enemy) => enemy.id === assigned && isPresent(enemy)
      && distance(enemy.position, gate.courtyard) <= 68 && battleUnitVisibleTo(state, enemy, unit.side, terrain))) return null
    if (state.tick % TICKS_PER_SECOND === 1 && (unit.order.type === 'hold' || assigned)) {
      const garrison = state.units.filter((other) => other.side === 'defender' && !other.commander && !other.wallStationId
        && other.order.type !== 'attack' && isCombatant(other))
        .sort((a, b) => distance(a.position, gate.courtyard) - distance(b.position, gate.courtyard) || compareBattleIds(a, b))
      if (garrison.length > 1 && !garrison.slice(0, courtyardReserve(state, garrison.length)).includes(unit)) {
        const nearby = state.units.filter((enemy) => enemy.side === 'attacker' && isCombatant(enemy)
          && distance(enemy.position, gate.courtyard) <= 64 && distance(unit.position, enemy.position) <= 54
          && battleUnitVisibleTo(state, enemy, unit.side, terrain))
          .sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))
        for (const enemy of nearby.slice(0, 3)) {
          const attack = prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
          if (attack && battlePathCost(state, unit.position, attack.path, terrain) <= 64) return attack
        }
      }
    }
  }
  if (distance(unit.position, gate.courtyard) <= COURTYARD_RADIUS + EPSILON) {
    return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  }
  if (!landUnitCanFight(unit.kind) || unit.order.type === 'move' || state.tick % TICKS_PER_SECOND !== 1) return null
  if (expandedFortress(state)) {
    const defenders = state.units.filter((other) => other.side === 'defender' && !other.commander && isCombatant(other))
      .sort((a, b) => distance(a.position, gate.courtyard) - distance(b.position, gate.courtyard) || compareBattleIds(a, b))
    if (!defenders.slice(0, courtyardReserve(state, defenders.length)).includes(unit)) return null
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
    || (state.spec.siege?.sections?.some(({ id }) => battleWallSectionStrength(state, id) === 0) ?? false)
    || Boolean(state.spec.siege && state.units.some((unit) => unit.side === 'attacker' && isCombatant(unit) && insideBattleCourt(state, unit.position)))
}

function reservedWallPost(unit: BattleUnit, planned: readonly QueuedOrder[]): string | undefined {
  if (unit.wallStationId) return unit.wallStationId
  if (unit.wallTraversal?.direction === 'up') return unit.wallTraversal.id
  const order = planned.find(({ unitId, order }) => unitId === unit.id && !isBattleConfigurationOrder(order))?.order ?? unit.order
  return order.type === 'wall' ? order.stationId : undefined
}

function penetratedWall(state: BattleState, post: BattleWallPosition, threats: readonly BattleUnit[]): boolean {
  const layer = wallSegment(state, post.wallId)?.layer
  if (!layer) return hasBreach(state)
  return Boolean(state.spec.siege?.entries.some((entry) => entry.kind === 'gate'
    && wallSegment(state, entry.wallId)?.layer === layer && !battleGateStrength(state, entry.id))
    || state.spec.siege?.sections?.some((section) => wallSegment(state, section.wallId)?.layer === layer
      && !battleWallSectionStrength(state, section.id))
    || threats.some((enemy) => !enemy.wallTraversal && insideBattleCourt(state, enemy.position, layer)))
}

function threatenedWallLadders(state: BattleState, threats: readonly BattleUnit[]): BattleSiegeEntry[] {
  const ladders = state.spec.siege?.walls?.length ? (state.ladders ?? []).map(({ entry }) => entry)
    : state.spec.siege?.entries.filter(({ kind }) => kind === 'ladder') ?? []
  return ladders.filter((entry) => threats.some((enemy) => {
    if (!landUnitCanClimb(battleUnitCombatKind(enemy)) || enemy.commander) return false
    if (enemy.ladderDeployment?.ladderId === entry.id || enemy.wallTraversal?.id === entry.id
      || enemy.order.type === 'climb' && enemy.order.entryId === entry.id) return true
    return distance(enemy.position, entry.outside) <= 22 && !crossesWall(state, enemy.position, entry.outside)
  }))
}

function leaveDefensiveWall(state: BattleState, unit: BattleUnit, post: BattleWallPosition, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  const center = state.spec.gate!.courtyard
  const layer = insideBattleCourt(state, center, 'inner') ? 'inner' : 'outer'
  const fallback = add(post.access, scale(direction(post.position, post.access), 9))
  const sites = [...nearbyBattlePoints(center, 8)].filter((point) => distance(point, center) <= COURTYARD_RADIUS
    && insideBattleCourt(state, point, layer))
  sites.push(fallback, ...[...nearbyBattlePoints(post.access, 8)].slice(1, 7))
  for (const to of sites) {
    if (distance(to, post.access) <= EPSILON || !insideBattleCourt(state, to) || !formationFits(state, to, terrain)
      || formationsOverlap(state, unit, to, terrain) || planned.some(({ destination }) => destination && distance(destination, to) < 8)
      || state.units.some((other) => other !== unit && isPresent(other) && other.destination && distance(other.destination, to) < 8)) continue
    const command = prepareOrder(state, unit, { type: 'move', to }, terrain)
    if (command?.path.length) return { ...command, groupMove: true }
  }
  return null
}

function defensiveWallOrder(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  const siege = state.spec.siege
  const gate = state.spec.gate
  if (!siege?.wallPositions.length || !gate || !landUnitCanUseWall(battleUnitCombatKind(unit)) || state.tick % TICKS_PER_SECOND !== 1
    || unit.order.type !== 'hold') return null
  const threats = state.units.filter((enemy) => enemy.side === 'attacker' && isPresent(enemy)
    && battleUnitVisibleTo(state, enemy, unit.side, terrain))
  const ladders = threatenedWallLadders(state, threats)
  const current = wallPosition(state, unit.wallStationId)
  if (current) {
    if (threats.some(({ wallTraversal }) => wallTraversal?.contestedBy === unit.id)) return null
    if (!state.courtyardTicks && (!penetratedWall(state, current, threats) || closestTarget(state, unit, terrain)
      || ladders.some((entry) => battleWallPostCovers(state, current, entry)))) return null
    return leaveDefensiveWall(state, unit, current, terrain, planned)
  }

  if (!insideBattleCourt(state, unit.position) || state.courtyardTicks) return null
  const defenders = state.units.filter((other) => other.side === 'defender' && !other.commander && isCombatant(other)
    && (other.wallStationId || insideBattleCourt(state, other.position)))
  const postsInUse = new Map<string, BattleUnit>()
  for (const other of defenders) {
    const post = reservedWallPost(other, planned)
    if (post) postsInUse.set(post, other)
  }
  const reserve = courtyardReserve(state, defenders.length)
  if (postsInUse.size >= defenders.length - reserve) return null
  if (insideBattleCourt(state, unit.position, 'inner') && !defenders.some((other) => other !== unit
    && !reservedWallPost(other, planned) && insideBattleCourt(state, other.position, 'inner'))) return null

  const ladderThreats = unit.kind === 'B' ? [] : ladders.filter((entry) => !battleWallGuardAt(state, entry)
    && !siege.wallPositions.some((post) => {
      const assigned = postsInUse.get(post.id)
      return assigned && !assigned.wallStationId && battleWallPostCovers(state, post, entry)
    }))
  const candidates = siege.wallPositions.filter((post) => !postsInUse.has(post.id) && !battleWallSectionOpenAt(state, post.wallId, post.position) && (unit.kind === 'B'
    ? !penetratedWall(state, post, threats) : ladderThreats.some((entry) => battleWallPostCovers(state, post, entry))))
  const targets = unit.kind === 'B' ? threats : ladderThreats
  const ranked = candidates.map((post) => {
    const targetDistance = targets.length ? Math.min(...targets.map(({ position }) => distance(position, post.position)))
      : distance(gate.position, post.position)
    const observer = { ...unit, position: post.position, wallStationId: post.id }
    const shots = unit.kind === 'B' ? threats.filter((enemy) => inRange(state, observer, enemy, terrain)).length : 0
    const cost = targetDistance + distance(post.access, unit.position) * 0.6 - post.elevation * 1.5
    return { post, shots, cost }
  }).sort((a, b) => b.shots - a.shots || a.cost - b.cost || compareBattleIds(a.post, b.post))
  for (const { post } of ranked) {
    const command = prepareOrder(state, unit, { type: 'wall', stationId: post.id }, terrain)
    if (command) return command
  }
  return null
}

function assaultFlankOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (state.tick !== 1 || !state.spec.siege || !landUnitCanClimb(battleUnitCombatKind(unit))) return null
  const force = state.units.filter((ally) => ally.side === 'attacker' && !ally.commander && isPresent(ally))
  if (force.length < 6 || !force.some(({ kind }) => kind === 'RAM' || kind === 'BAL')) return null
  const flank = force.filter(({ kind }) => kind === 'M' || kind === 'L' || kind === 'P' || kind === 'H').sort(compareBattleIds)[0]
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

function layerGates(state: BattleState, layer: BattleWallLayer): BattleSiegeEntry[] {
  return state.spec.siege?.entries.filter(({ kind, wallId }) => kind === 'gate' && wallSegment(state, wallId)?.layer === layer) ?? []
}

function layerSections(state: BattleState, layer: BattleWallLayer): readonly BattleWallSection[] {
  return state.spec.siege?.sections?.filter(({ wallId }) => wallSegment(state, wallId)?.layer === layer) ?? []
}

function wallSectionMidpoint({ from, to }: BattleWallSection): BattlePoint {
  return scale(add(from, to), 0.5)
}

function sectionPassage(state: BattleState, section: BattleWallSection): BattleSiegeEntry {
  const wall = wallSegment(state, section.wallId)!
  const position = wallSectionMidpoint(section)
  const inset = scale(wall.inward, 6)
  const outside = subtract(position, inset)
  return { id: section.id, kind: 'gate', wall: 'front', wallId: wall.id, position, outside,
    inside: add(position, inset), approach: [outside], openingWidth: distance(section.from, section.to) }
}

function bombardWall(state: BattleState, unit: BattleUnit, sections: readonly BattleWallSection[], terrain?: BattleTerrain): QueuedOrder | null {
  const candidates = sections.filter(({ id }) => battleWallSectionStrength(state, id) > 0).sort((a, b) =>
    distance(unit.position, wallSectionMidpoint(a)) - distance(unit.position, wallSectionMidpoint(b)) || compareBattleIds(a, b))
  for (const section of candidates.slice(0, 4)) {
    const command = prepareOrder(state, unit, { type: 'wall-section', sectionId: section.id }, terrain)
    if (command) return command
  }
  return null
}

function climbFlank(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, forced: boolean, terrain?: BattleTerrain): QueuedOrder | null {
  if (!landUnitCanClimb(battleUnitCombatKind(unit))) return null
  const ladders = (state.ladders ?? []).filter(({ entry }) => wallSegment(state, entry.wallId)?.layer === layer)
  for (const ladder of ladders) {
    if (ladder.progress >= ladder.required) {
      const order = prepareOrder(state, unit, { type: 'climb', entryId: ladder.id }, terrain)
      if (order) return order
    }
  }
  if (Math.floor((state.tick - 1) / TICKS_PER_SECOND) % 5 !== 0 || ladders.some(({ progress, required }) => progress < required)) return null
  const formation = state.units.filter((ally) => ally.side === 'attacker' && !ally.commander && isPresent(ally) && attackLayer(state, ally.position) === layer)
  const volunteersNeeded = state.spec.aiTemperaments?.attacker === 'aggressive' ? 4 : 6
  if (!forced && formation.length < volunteersNeeded) return null
  const lead = formation.filter(({ kind }) => kind === 'ENG' || kind === 'L' || kind === 'P' || kind === 'H')
    .sort((a, b) => Number(b.kind === 'ENG') - Number(a.kind === 'ENG') || compareBattleIds(a, b))[0]
  if (lead !== unit) return null
  const nearby = state.spec.siege!.walls!.filter((wall) => wall.layer === layer)
    .map((wall) => ({ wall, ...battleWallProjection(wall, unit.position) }))
    .sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position) || compareBattleIds(a.wall, b.wall))
  for (const { wall, along, length } of nearby.slice(0, 3)) {
    if (length < 16) continue
    const axis = direction(wall.from, wall.to)
    for (const offset of [Math.max(8, Math.min(length - 8, along)), length * 0.40, length * 0.65]) {
      const order = prepareOrder(state, unit, { type: 'deploy-ladder', to: add(wall.from, scale(axis, offset)) }, terrain)
      if (order && (forced || battlePathCost(state, unit.position, order.path, terrain) < 70)) return order
    }
  }
  return null
}

function advanceBeyondPassage(state: BattleState, unit: BattleUnit, entry: BattleSiegeEntry, layer: BattleWallLayer): BattlePoint {
  const inward = direction(entry.outside, entry.inside)
  const inner = state.spec.siege?.walls?.some((wall) => wall.layer === 'inner')
  const center = state.spec.gate?.courtyard
  const objective = center && (layer === 'inner' || !inner) && landUnitCanFight(unit.kind) && unit.kind !== 'BAL'
  return objective ? center : add(entry.inside, scale(inward, 10))
}

function openApproachPosition(state: BattleState, unit: BattleUnit, entry: BattleSiegeEntry, layer: BattleWallLayer,
  to: BattlePoint, planned: readonly QueuedOrder[], terrain?: BattleTerrain): boolean {
  return insideBattleCourt(state, to, layer) && distance(to, entry.position) >= 7 && formationFits(state, to, terrain)
    && !formationsOverlap(state, unit, to, terrain)
    && !planned.some(({ destination }) => destination && distance(destination, to) < 8)
    && !state.units.some((other) => other !== unit && isPresent(other) && other.destination && distance(other.destination, to) < 8)
}

function passLayerGate(state: BattleState, unit: BattleUnit, entry: BattleSiegeEntry, terrain?: BattleTerrain,
  planned: readonly QueuedOrder[] = []): QueuedOrder | null {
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
    const reach = ranged ? Math.min(42, attackRange(enemy)) : 25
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

function bestAssaultPassage(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, gates: readonly BattleSiegeEntry[],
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
      return { entry, rubble, advance, penalty, optimistic, estimate }
    }).sort((a, b) => a.estimate - b.estimate || compareBattleIds(a.entry, b.entry))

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

function layeredAssaultOrder(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  if (unit.order.type === 'wall-section' || unit.order.type === 'siege-tower'
    || unit.order.type === 'move' && unit.path.length) return null
  const gateOrder = unit.order.type === 'gate' ? unit.order : undefined
  const attackingGate = gateOrder && gateTarget(state, gateOrder.gateId)
  const anyBreachedSection = state.spec.siege?.sections?.some(({ id }) => !battleWallSectionStrength(state, id))
  if (gateOrder && (!anyBreachedSection || !landUnitCanClimb(battleUnitCombatKind(unit)) || !unit.path.length || !attackingGate
    || distance(unit.position, attackingGate.position) <= 11 || battleGateStrength(state, attackingGate.id) <= 24)) return null
  const broadAssault = anyBreachedSection && state.spec.units.filter(({ side }) => side === 'attacker').length >= 12
  const rank = broadAssault ? state.units.indexOf(unit) % 4 : 0
  const interval = (gateOrder ? 2 : 1) * TICKS_PER_SECOND
  if (state.tick % interval !== 1 + rank * 5) return null
  const enemy = isCombatant(unit) ? closestTarget(state, unit, terrain) : undefined
  if (gateOrder && enemy && distance(enemy.position, unit.position) <= MELEE_RANGE) return null
  if (enemy && (unit.kind === 'B' || unit.kind === 'RB' || distance(enemy.position, unit.position) <= MELEE_RANGE))
    return prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
  const gates = layerGates(state, layer).sort((a, b) => distance(unit.position, a.outside) - distance(unit.position, b.outside) || compareBattleIds(a, b))
  const sections = layerSections(state, layer)
  const opened = sections.filter(({ id }) => !battleWallSectionStrength(state, id))
    .map((section) => sectionPassage(state, section))
  const openGates = gates.filter(({ id }) => !battleGateStrength(state, id))
  if (gateOrder) {
    if (!opened.length) return null
    const alternate = bestAssaultPassage(state, unit, layer, openGates, opened, terrain, planned, 56)
    if (!alternate) return null
    const crossing = alternate.path.findIndex((point) => insideBattleCourt(state, point, layer))
    const toOpening = battlePathCost(state, unit.position, alternate.path.slice(0, crossing + 1), terrain)
    const toGate = battlePathCost(state, unit.position, unit.path, terrain)
    return crossing >= 0 && toOpening <= toGate + 20 ? alternate : null
  }
  if (opened.length) {
    const pass = bestAssaultPassage(state, unit, layer, openGates, opened, terrain, planned)
    if (pass) return pass
  } else for (const entry of openGates) {
    const pass = passLayerGate(state, unit, entry, terrain, planned)
    if (pass) return pass
  }
  if (state.spec.aiTemperaments?.attacker !== 'cautious') {
    const flank = climbFlank(state, unit, layer, false, terrain)
    if (flank) return flank
  }
  if (unit.kind === 'BAL' && sections.length) {
    const order = bombardWall(state, unit, sections, terrain)
    if (order) return order
  }
  if (landUnitCanAttackGate(battleUnitCombatKind(unit))) for (const gate of gates) {
    const order = prepareOrder(state, unit, { type: 'gate', gateId: gate.id }, terrain)
    if (order) return order
  }
  if (unit.kind !== 'BAL' && landUnitCanAttackWallSection(unit.kind) && sections.length) {
    const order = bombardWall(state, unit, sections, terrain)
    if (order) return order
  }
  return climbFlank(state, unit, layer, true, terrain)
}

function secureLayerCourt(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null {
  if (!landUnitCanFight(unit.kind) || unit.order.type === 'gate' || state.tick % TICKS_PER_SECOND !== 1) return null
  const center = state.spec.gate!.courtyard
  const layer = insideBattleCourt(state, center, 'inner') ? 'inner' : 'outer'
  const onObjective = (point: BattlePoint) => distance(point, center) <= COURTYARD_RADIUS && insideBattleCourt(state, point, layer)
  if (unit.order.type === 'move' && unit.path.length && unit.destination && onObjective(unit.destination)) return null
  if (onObjective(unit.position)) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  const enemy = closestTarget(state, unit, terrain)
  if (enemy && distance(enemy.position, unit.position) <= MELEE_RANGE) return prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
  for (const to of nearbyBattlePoints(center, 8)) {
    if (distance(to, center) > COURTYARD_RADIUS) break
    if (!onObjective(to) || !formationFits(state, to, terrain) || formationsOverlap(state, unit, to, terrain)
      || planned.some(({ destination }) => destination && distance(destination, to) < 8)
      || state.units.some((other) => other !== unit && isPresent(other) && other.destination && distance(other.destination, to) < 8)) continue
    const command = prepareOrder(state, unit, { type: 'move', to }, terrain)
    if (command) return { ...command, groupMove: true }
  }
  return null
}

function reliefOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (!landUnitCanFight(unit.kind)) return null
  const opponents = state.units.filter((enemy) => enemy.side === 'attacker' && isCombatant(enemy)
    && battleUnitVisibleTo(state, enemy, unit.side, terrain))
  if (unit.order.type === 'attack') {
    const { targetId } = unit.order
    if (opponents.some(({ id }) => id === targetId)) return null
  } else if (state.tick % TICKS_PER_SECOND !== 1) return null
  const nearby = opponents.sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position) || compareBattleIds(a, b))
  for (const enemy of nearby.slice(0, 3)) {
    const attack = prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
    if (attack) return attack
  }
  if (unit.order.type === 'move' && unit.path.length) return null
  const front = state.spec.gate ? state.spec.units.find(({ side }) => side === 'attacker')?.position : state.spec.meeting
  if (!front || distance(unit.position, front) < 14) return null
  return prepareOrder(state, unit, { type: 'move', to: front }, terrain)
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
  const cavalry = nearest(battleUnitIsMounted)
  const ranged = nearest((enemy) => attackRange(enemy) > MELEE_RANGE)
  const threat = cavalry ?? ranged
  if (!threat) return null
  const structure = cavalry ? 'stakes' : 'earthwork'
  const duration = BATTLE_CONSTRUCTIONS[structure].ticks / TICKS_PER_SECOND
  if (threats.some((enemy) => hasLineOfSight(state, unit.position, enemy.position, terrain)
    && distance(unit.position, enemy.position) <= attackRange(enemy) + movementSpeed(state, enemy) * duration)) return null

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

function fieldCountercharge(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (state.tick % TICKS_PER_SECOND !== 1 || !isCombatant(unit) || attackRange(unit) > MELEE_RANGE || unit.kind === 'ENG') return null
  const supported = state.units.some((ally) => ally !== unit && ally.side === unit.side && !ally.commander
    && isCombatant(ally) && attackRange(ally) === MELEE_RANGE && distance(unit.position, ally.position) <= 23)
  const pursuit = battleUnitIsMounted(unit) ? 92 : supported ? 76 : 52
  const targets = state.units.filter((enemy) => enemy.side !== unit.side && !enemy.commander && isCombatant(enemy)
    && distance(unit.position, enemy.position) <= pursuit && battleUnitVisibleTo(state, enemy, unit.side, terrain))
    .sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))
  for (const { id } of targets.slice(0, 3)) {
    const command = prepareOrder(state, unit, { type: 'attack', targetId: id }, terrain)
    if (command) return command
  }
  return null
}

function regroupBeforeAdvance(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  if (state.tick > 5 * TICKS_PER_SECOND || unit.order.type !== 'hold' || attackRange(unit) > MELEE_RANGE || unit.kind === 'ENG') return false
  const peers = state.units.filter((ally) => ally !== unit && ally.side === unit.side && !ally.commander
    && isCombatant(ally) && attackRange(ally) === MELEE_RANGE)
  const supported = peers.some((ally) => distance(unit.position, ally.position) <= 19)
  const following = peers.some((ally) => distance(unit.position, ally.position) <= 48
    && dot(subtract(ally.position, unit.position), state.spec.approach) < -13)
  return !supported && following && !state.units.some((enemy) => enemy.side !== unit.side && isCombatant(enemy)
    && distance(unit.position, enemy.position) <= Math.max(26, attackRange(enemy) + 10)
    && battleUnitVisibleTo(state, enemy, unit.side, terrain))
}

function draftAIOrder(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null {
  if (unit.construction || unit.wallTraversal || unit.order.type === 'wall' || unit.order.type === 'climb' || unit.order.type === 'deploy-ladder') return null
  if (unit.commander) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  const temperament = state.spec.aiTemperaments?.[unit.side]
  if (unit.side === 'defender') {
    if (unit.reinforcementArmyId && (!state.spec.gate || !insideBattleCourt(state, unit.position))) return reliefOrder(state, unit, terrain)
    if (state.spec.kind === 'field' && temperament === 'aggressive') {
      const target = unit.order.type === 'attack' ? unit.order.targetId : undefined
      if (target && state.units.some((enemy) => enemy.id === target && isPresent(enemy)
        && distance(unit.position, enemy.position) <= 120 && battleUnitVisibleTo(state, enemy, unit.side, terrain))) return null
      const charge = fieldCountercharge(state, unit, terrain)
      if (charge) return charge
    }
    const wall = defensiveWallOrder(state, unit, terrain, planned)
    if (wall || unit.wallStationId) return wall
    return prepareDefensiveWork(state, unit, terrain) ?? guardCourtyard(state, unit, terrain)
  }
  if (state.spec.kind === 'field' && temperament === 'cautious' && regroupBeforeAdvance(state, unit, terrain)) return null
  const layered = Boolean(state.spec.siege?.walls?.length)
  const layer = layered ? attackLayer(state, unit.position) : undefined
  if (layer) return layeredAssaultOrder(state, unit, layer, terrain, planned)
  if (layered && state.spec.gate) return secureLayerCourt(state, unit, terrain, planned)
  const flank = assaultFlankOrder(state, unit, terrain)
  if (flank) return flank
  const inside = state.spec.siege && insideBattleCourt(state, unit.position)
  if (!inside && !hasBreach(state) && landUnitCanAttackGate(battleUnitCombatKind(unit))) {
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
  return state.units.some((other) => other.id !== unit.id && !other.wallStationId && isPresent(other)
    && distance(other.position, point) < radius + formationRadius(state, other.position, terrain) - EPSILON)
}

function reinforcementPosition(state: BattleState, unit: BattleUnit, placed: readonly BattleUnit[], terrain?: BattleTerrain): BattlePoint | undefined {
  const entry = unit.position
  if (!entry.every(Number.isFinite)) return undefined
  const surrounded = Boolean(state.spec.gate?.depth || state.spec.siege?.walls?.length)
  const compartment = surrounded ? [insideBattleCourt(state, entry), insideBattleCourt(state, entry, 'inner')] : undefined
  for (const point of nearbyBattlePoints(entry, 7)) {
    if (compartment && (insideBattleCourt(state, point) !== compartment[0] || insideBattleCourt(state, point, 'inner') !== compartment[1])) continue
    if (!formationFits(state, point, terrain) || formationsOverlap(state, unit, point, terrain)) continue
    const radius = formationRadius(state, point, terrain)
    if (placed.some((other) => distance(other.position, point) < radius + formationRadius(state, other.position, terrain) - EPSILON)) continue
    if (distance(entry, point) > EPSILON && (crossesWall(state, entry, point) || !footprintLineFits(entry, point, (sample) =>
      distance(entry, sample) <= 1.5 || Number.isFinite(battleTravelCost(state, sample, terrain))))) continue
    return point
  }
  return undefined
}

function reinforcementResolved(state: BattleState, reinforcement: BattleReinforcement): boolean {
  return Boolean(state.arrivedReinforcements?.includes(reinforcement.armyId) || state.unavailableReinforcements?.includes(reinforcement.armyId))
}

function arriveReinforcements(state: BattleState, terrain?: BattleTerrain): void {
  if (!state.spec.reinforcements?.length) return
  const arrivals = state.spec.reinforcements.filter((wave) => wave.arrivalTick <= state.tick && !reinforcementResolved(state, wave))
    .sort((a, b) => a.arrivalTick - b.arrivalTick || compareBattleIds({ id: a.armyId }, { id: b.armyId }))
  for (const wave of arrivals) {
    if (reinforcementResolved(state, wave)) continue
    const elapsed = state.tick - wave.arrivalTick
    const lastAttempt = elapsed >= REINFORCEMENT_RETRY_TICKS
    if (!lastAttempt && elapsed > 1 && elapsed % 5 !== 0) continue
    const waiting = wave.units.filter((unit) => unit.strength > 0 && !state.units.some(({ id }) => id === unit.id))
    const added: BattleUnit[] = []
    for (const candidate of waiting) {
      if (added.some(({ id }) => id === candidate.id)) continue
      const { faction, allied } = wave
      const unit = setupUnit(state.spec, { ...candidate, side: wave.side,
        ...(faction === undefined ? {} : { faction }), ...(allied === undefined ? {} : { allied }) })
      const point = reinforcementPosition(state, unit, added, terrain)
      if (point) added.push({ ...unit, position: point, reinforcementArmyId: wave.armyId })
    }
    if (added.length < waiting.length && !lastAttempt) continue
    if (added.length) {
      state.units.push(...added)
      const arrived = state.arrivedReinforcements ??= []
      arrived.push(wave.armyId)
      state.logs.push({ type: 'reinforcement-arrived', tick: state.tick, armyId: wave.armyId, side: wave.side,
        unitIds: added.map(({ id }) => id) })
    } else {
      const unavailable = state.unavailableReinforcements ??= []
      unavailable.push(wave.armyId)
    }
  }
}

function canAdvance(state: BattleState, unit: BattleUnit, next: BattlePoint, terrain?: BattleTerrain): boolean {
  const column = unit.formation === 'column'
  if (!Number.isFinite(battleTravelCost(state, next, terrain)) || crossesWall(state, unit.position, next)
    || !battleWidthClear(state, next, direction(unit.position, next), terrain, column ? 1.5 : 2)) return false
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

function movementSpeed(state: BattleState, unit: BattleUnit): number {
  const baseSpeed = LAND_UNITS[battleUnitCombatKind(unit)].speed
  if (state.spec.tacticalRules !== 'paced' && unit.pace === undefined && unit.formation === undefined) return baseSpeed
  const pace = unit.routed ? 0.94 : battleUnitPace(unit) === 'run' ? 0.98 : 0.68
  const formation = unit.formation === 'column' ? 1.06 : 1
  return baseSpeed * pace * formation * (1 - 0.0018 * (unit.fatigue ?? 0))
}

function updateFatigue(unit: BattleUnit, moved: boolean): void {
  const fatigue = unit.fatigue ?? 0
  const running = moved && battleUnitPace(unit) === 'run' && !unit.wallTraversal
  const change = running ? 1.65 : moved ? -0.3 : unit.order.type === 'hold' ? -1.7 : -0.6
  const next = Math.max(0, Math.min(100, Math.round((fatigue + change / TICKS_PER_SECOND) * 1000) / 1000))
  if (next) unit.fatigue = next
  else delete unit.fatigue
}

function travel(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  let budget = movementSpeed(state, unit) / TICKS_PER_SECOND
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

function parkSiegeVehicle(state: BattleState, unit: BattleUnit, entrance: GateTarget, terrain?: BattleTerrain): QueuedOrder | null {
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

function breachOrder(state: BattleState, unit: BattleUnit, gateId: string | undefined, terrain?: BattleTerrain): QueuedOrder | null {
  const gate = state.spec.gate!
  const entrance = gateTarget(state, gateId)
  if (!entrance) return null
  if (state.spec.siege?.walls?.length) {
    const entry = state.spec.siege.entries.find(({ id }) => id === entrance.id)
    const layer = wallSegment(state, entry?.wallId)?.layer
    const furtherWall = layer === 'outer' && state.spec.siege.walls.some((wall) => wall.layer === 'inner')
    if (entry && (furtherWall || landUnitCanFight(unit.kind) && unit.kind !== 'BAL')) return passLayerGate(state, unit, entry, terrain)
  }
  const normal = entrance.inward
  const across = tangent(normal)
  if (unit.kind === 'RAM' && state.spec.settlement?.fortifications) return parkSiegeVehicle(state, unit, entrance, terrain)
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
    const fallingBack = !isPresent(unit) || traversal.repelled
    if (traversal.ticks === WALL_CREST && !fallingBack) {
      const guard = battleWallGuardAt(state, entry)
      if (guard) {
        traversal.contestedBy = guard.id
        return
      }
    }
    delete traversal.contestedBy
    const next = Math.max(0, Math.min(WALL_ASSAULT_TICKS, traversal.ticks + (fallingBack ? -1 : 1)))
    if (!fallingBack && next === WALL_ASSAULT_TICKS && state.units.some((other) => other !== unit && isPresent(other)
      && !other.wallStationId && distance(other.position, entry.inside) < 5)) return
    traversal.ticks = next
    const up = next <= WALL_ASSAULT_TICKS / 2
    const from = up ? traversal.start ?? entry.outside : entry.position
    const to = up ? entry.position : entry.inside
    const progress = 2 * next / WALL_ASSAULT_TICKS - (up ? 0 : 1)
    unit.position = add(from, scale(subtract(to, from), progress))
    if (next === WALL_CREST && !fallingBack) {
      const guard = battleWallGuardAt(state, entry)
      if (guard) traversal.contestedBy = guard.id
    }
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
  const id = order.type === 'climb' ? order.entryId : order.stationId
  const entry = order.type === 'climb' ? assaultLadder(state, id) : undefined
  if (order.type === 'climb' ? !entry : !wallPosition(state, id)) {
    hold(unit)
    return
  }
  if (unit.path.length) travel(state, unit, terrain)
  const start = entry?.wallId && distance(unit.position, entry.outside) <= 2.4 && !crossesWall(state, unit.position, entry.outside)
    && wallSegmentClear(unit.position, entry.position, terrain) ? unit.position : undefined
  if (unit.path.length && !start) return
  if (state.units.some((other) => other !== unit && isPresent(other) && (other.wallTraversal?.id === id || other.wallStationId === id))) return
  unit.path = []
  unit.wallTraversal = { id, ticks: 0, direction: order.type === 'climb' ? 'assault' : 'up', ...(start ? { start } : {}) }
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
  if (order.type === 'deploy-ladder') { progressLadderOrder(state, unit, terrain); return }
  if (order.type === 'wall' || order.type === 'climb') { progressWallOrder(state, unit, terrain); return }
  if (order.type === 'wall-section' || order.type === 'siege-tower') {
    const target = siegeAttackTarget(state, order)
    if (!target || !siegeAttackStrength(state, order)) {
      const needsParking = target && (unit.kind === 'RAM' || unit.kind === 'S') && distance(unit.position, target.position) < 17
      const command = needsParking ? parkSiegeVehicle(state, unit, target, terrain) : null
      if (command) setOrder(state, unit, command, true)
      else hold(unit)
    } else if (canHitGate(state, unit, unit.position, target, terrain)) {
      unit.facing = direction(unit.position, target.position)
      return
    }
  }
  if (order.type === 'gate' && !battleGateStrength(state, order.gateId)) {
    const command = breachOrder(state, unit, order.gateId, terrain)
    if (command) setOrder(state, unit, command, true)
    else hold(unit)
  }
  if (unit.order.type === 'gate' || unit.order.type === 'move' && unit.groupMove) {
    const contact = breachContact(state, unit, terrain)
    if (contact) {
      unit.blockedTicks = 0
      unit.facing = direction(unit.position, contact.position)
      return
    }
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

function nearbyMeleeOpponent(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain, restrictToOrder = false): BattleUnit | undefined {
  if (!isPresent(unit)) return
  const preferred = unit.order.type === 'attack' ? unit.order.targetId : undefined
  let nearest: BattleUnit | undefined
  let best = Infinity
  for (const enemy of state.units) {
    if (enemy.side === unit.side || !isPresent(enemy)) continue
    // A formation on a parapet can fight only its own contested landing.
    if (unit.wallStationId || unit.wallTraversal?.direction === 'assault') {
      if ((!unit.wallTraversal && enemy.wallTraversal?.contestedBy === unit.id)
        || (unit.wallTraversal?.contestedBy === enemy.id && !enemy.wallTraversal)) return enemy
      continue
    }
    if (restrictToOrder && preferred && enemy.id !== preferred) continue
    const gap = distance(unit.position, enemy.position)
    if (gap > MELEE_RANGE + EPSILON || !inRange(state, unit, enemy, terrain, MELEE_RANGE)) continue
    if (enemy.id === preferred) return enemy
    if (!nearest || gap < best || gap === best && compareBattleIds(enemy, nearest) < 0) {
      nearest = enemy
      best = gap
    }
  }
  return nearest
}

// Use the very same contact for the damage roll, weapon in hand and replay.
function daggerTarget(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  return unit.kind === 'B' || unit.kind === 'RB' ? nearbyMeleeOpponent(state, unit, terrain) : undefined
}

export function battleArcherInMelee(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  return Boolean(daggerTarget(state, unit, terrain))
}

export function battleUnitMeleeOpponent(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): string | undefined {
  if (!isCombatant(unit) || unit.kind === 'BAL') return
  if (unit.wallStationId || unit.wallTraversal?.direction === 'assault') {
    return nearbyMeleeOpponent(state, unit, terrain)?.id
  }
  const { order } = unit
  if (unit.wallTraversal || order.type === 'back' || order.type === 'build' || order.type === 'deploy-ladder'
    || order.type === 'climb' || order.type === 'wall' || order.type === 'wall-section' || order.type === 'siege-tower') return
  const dagger = daggerTarget(state, unit, terrain)
  if (order.type === 'gate' || order.type === 'move') {
    if (order.type === 'move' && !unit.groupMove) return
    if (dagger) return dagger.id
    if (!state.spec.siege?.walls?.length) return
  }
  return (dagger ?? (attackRange(unit) === MELEE_RANGE ? nearbyMeleeOpponent(state, unit, terrain, true) : undefined))?.id
}

function closestTarget(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  return daggerTarget(state, unit, terrain) ?? targetInRange(state, unit, terrain)
}

function targetInRange(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  const candidates = state.units.filter((enemy) => enemy.side !== unit.side && inRange(state, unit, enemy, terrain))
  const targetId = unit.order.type === 'attack' ? unit.order.targetId : undefined
  if (targetId) return candidates.find(({ id }) => id === targetId)
  return candidates.sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))[0]
}

function breachContact(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  if (!state.spec.siege?.walls?.length || !isCombatant(unit) || unit.kind === 'BAL') return undefined
  const enemy = closestTarget(state, unit, terrain)
  return enemy && (unit.kind === 'B' || unit.kind === 'RB' || distance(unit.position, enemy.position) <= MELEE_RANGE) ? enemy : undefined
}

function classBonus(kind: LandUnitKind, enemy: LandUnitKind, loose = false): number {
  if (kind === 'L' && enemy === 'P') return 2
  if (kind === 'P' && landUnitIsCavalry(enemy)) return loose ? 2 : 5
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
  cancelLadderWork(state, unit)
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

// At the lip of a ladder only the leading files can fight. Use the same
// simultaneous damage, shield, morale and rout pass as the ground battle.
function meleeAttack(unit: BattleUnit): number {
  const kind = battleUnitCombatKind(unit)
  if (kind === 'B' || kind === 'RB') return LAND_UNITS[kind].dagger
  return unit.commander ? BATTLE_COMMANDER_GUARD.attack : LAND_UNITS[kind].attack
}

function combatReadiness(unit: BattleUnit): number {
  const formation = unit.formation === 'column' && !unit.wallStationId && !unit.wallTraversal ? 0.85 : 1
  return formation * (1 - 0.002 * (unit.fatigue ?? 0))
}

function parapetDamage(unit: BattleUnit, target: BattleUnit): number {
  const defending = unit.side === 'defender'
  const leverage = defending ? 1 : 0.65
  const kind = battleUnitCombatKind(unit)
  const targetKind = battleUnitCombatKind(target)
  const thrust = defending && kind === 'P' ? 3 : 0
  const power = (meleeAttack(unit) + thrust + classBonus(kind, targetKind)) * leverage * combatReadiness(unit)
  const armor = LAND_UNITS[targetKind].defense * 0.7
  return Math.max(1, Math.round(power * (100 + unit.strength) / 200 - armor))
}

function parapetResolve(unit: BattleUnit): number {
  const power = (meleeAttack(unit) + LAND_UNITS[battleUnitCombatKind(unit)].defense) * combatReadiness(unit)
  return power * unit.strength * (50 + unit.morale) * (unit.side === 'defender' ? 1.35 : 1)
}

function resolveLanding(state: BattleState, climber: BattleUnit, guard: BattleUnit, terrain?: BattleTerrain): void {
  const transit = climber.wallTraversal!
  transit.exchanges = (transit.exchanges ?? 0) + 1
  if (!isPresent(guard)) { delete transit.contestedBy; return }
  if (isPresent(climber) && transit.exchanges < WALL_EXCHANGES) return
  delete transit.contestedBy
  if (!isPresent(climber) || parapetResolve(guard) >= parapetResolve(climber)) {
    if (climber.strength) {
      transit.repelled = true
      state.logs.push({ type: 'ladder-repelled', tick: state.tick, unitId: climber.id, defenderId: guard.id })
    }
    return
  }
  // The attackers have a foothold. Displace a beaten guard via the real
  // stairs rather than letting both formations occupy the same wall.
  const post = wallPosition(state, guard.wallStationId)!
  hold(guard)
  const back = add(post.access, scale(direction(post.position, post.access), 9))
  for (const point of nearbyBattlePoints(back, 6)) {
    if (distance(post.access, point) < 7 || crossesWall(state, post.access, point)
      || !formationFits(state, point, terrain) || formationsOverlap(state, guard, point, terrain)) continue
    const retreat = prepareOrder(state, guard, { type: 'move', to: point }, terrain)
    if (retreat) { setOrder(state, guard, retreat, true); break }
  }
  guard.wallTraversal = { id: post.id, ticks: 0, direction: 'down' }
}

function clearCollapsedWall(state: BattleState): void {
  const siege = state.spec.siege
  if (!siege) return
  const collapsedPosts = new Map(siege.wallPositions.filter(({ wallId, position }) =>
    battleWallSectionOpenAt(state, wallId, position)).map((post) => [post.id, post]))
  const collapsedLadders = new Map((state.ladders ?? []).filter(({ entry: { wallId, position } }) =>
    battleWallSectionOpenAt(state, wallId, position)).map((ladder) => [ladder.id, ladder]))
  if (collapsedLadders.size) state.ladders = state.ladders?.filter(({ id }) => !collapsedLadders.has(id))
  for (const unit of state.units) {
    const post = collapsedPosts.get(unit.wallStationId ?? unit.wallTraversal?.id ?? '')
    const ladder = collapsedLadders.get(unit.wallTraversal?.id ?? '')
    if (post) unit.position = post.access
    if (ladder) unit.position = (unit.wallTraversal?.ticks ?? 0) <= WALL_CREST ? ladder.entry.outside : ladder.entry.inside
    const lostWork = collapsedLadders.has(unit.ladderDeployment?.ladderId ?? '')
    if (lostWork) delete unit.ladderDeployment
    if (!post && !ladder && !lostWork) continue
    delete unit.wallStationId
    delete unit.wallTraversal
    hold(unit)
  }
}

function clash(state: BattleState, terrain?: BattleTerrain): void {
  const impacts = new Map<BattleUnit, { damage: number; rear: boolean; sources: number; ambush: boolean; interruptsLadder: boolean }>()
  const firedFromCover = new Set<BattleUnit>()
  const gateDamage = new Map<string, number>()
  const siegeDamage = new Map<string, { order: SiegeAttackOrder; target: GateTarget; damage: number }>()
  const landings = new Map<BattleUnit, BattleUnit>()
  for (const climber of state.units) {
    const guardId = climber.wallTraversal?.contestedBy
    if (!guardId || !isPresent(climber)) continue
    const guard = state.units.find((unit) => unit.id === guardId && isPresent(unit) && unit.wallStationId && !unit.wallTraversal)
    if (guard) {
      landings.set(climber, guard)
      landings.set(guard, climber)
    }
  }
  for (const unit of state.units) {
    if (!isPresent(unit)) continue
    const opponent = landings.get(unit)
    if (opponent) {
      const total = impacts.get(opponent) ?? { damage: 0, rear: false, sources: 0, ambush: false, interruptsLadder: true }
      total.damage += parapetDamage(unit, opponent)
      total.sources++
      impacts.set(opponent, total)
      continue
    }
    if (unit.wallTraversal && (unit.kind === 'B' || unit.kind === 'RB'
      || unit.wallTraversal.direction === 'assault' && unit.wallTraversal.ticks <= WALL_CREST)) continue
    const dagger = daggerTarget(state, unit, terrain)
    const breach = unit.order.type === 'gate' || unit.order.type === 'move' && unit.groupMove ? dagger ?? breachContact(state, unit, terrain) : undefined
    if (unit.order.type === 'gate' && !breach) {
      const gate = gateTarget(state, unit.order.gateId)
      if (gate && battleGateStrength(state, gate.id) > 0 && canHitGate(state, unit, unit.position, gate, terrain)) {
        const damage = unit.kind === 'RAM' ? 18 : unit.kind === 'BAL' ? 12 : unit.kind === 'S' ? 10 : 2
        gateDamage.set(gate.id, (gateDamage.get(gate.id) ?? 0) + damage)
      }
      continue
    }
    if (unit.order.type === 'wall-section' || unit.order.type === 'siege-tower') {
      const { order } = unit
      const target = siegeAttackTarget(state, order)
      if (target && siegeAttackStrength(state, order) > 0 && canHitGate(state, unit, unit.position, target, terrain)) {
        const damage = unit.kind === 'BAL' ? 16 : unit.kind === 'RAM' ? 11 : 9
        const key = `${order.type}:${target.id}`
        const impact = siegeDamage.get(key)
        if (impact) impact.damage += damage
        else siegeDamage.set(key, { order, target, damage })
      }
      continue
    }
    if (!isCombatant(unit) || unit.order.type === 'move' && !breach || unit.order.type === 'back' || unit.order.type === 'build' || unit.order.type === 'deploy-ladder'
      || (unit.order.type === 'climb' || unit.order.type === 'wall') && !unit.wallTraversal) continue
    const target = dagger ?? breach ?? targetInRange(state, unit, terrain)
    if (!target) continue
    const rear = dot(target.facing, subtract(unit.position, target.position)) < -EPSILON
    const ranged = !dagger && attackRange(unit) > MELEE_RANGE
    const kind = battleUnitCombatKind(unit)
    const targetKind = battleUnitCombatKind(target)
    const base = ranged ? LAND_UNITS[kind].attack : meleeAttack(unit)
    const wooded = !!terrain?.forestAt?.(unit.position)
    const cavalry = battleUnitIsMounted(unit)
    const woodedCavalry = cavalry && (wooded || terrain?.forestAt?.(target.position))
    const stakes = cavalry && !ranged && (nearStructure(state, unit.position, 'stakes', target.side)
      || nearStructure(state, target.position, 'stakes', target.side))
    const ambush = unit.ambushReady === true && wooded
    const elevation = battleUnitElevation(state, unit, terrain) - battleUnitElevation(state, target, terrain)
    const highGround = ranged ? Math.max(0.7, Math.min(1.3, 1 + elevation * 0.1)) : 1
    const looseMelee = !ranged && battleUnitSpacing(unit) === 'loose'
    const power = (base + classBonus(kind, targetKind, looseMelee) + (rear ? 2 : 0) + (ambush ? 4 : 0))
      * (woodedCavalry ? 0.68 : 1) * (stakes ? 0.65 : 1) * highGround * combatReadiness(unit) * (looseMelee ? 0.82 : 1)
    const defense = target.commander ? BATTLE_COMMANDER_GUARD.defense : LAND_UNITS[targetKind].defense
    const earthworkCover = ranged && nearStructure(state, target.position, 'earthwork', target.side) ? 0.65 : 1
    const wallCover = ranged && state.spec.siege?.walls?.length && target.wallStationId && elevation <= -1.5 ? 0.76 : 1
    const dispersedCover = ranged && battleUnitSpacing(target) === 'loose' ? 0.7 : 1
    const cover = earthworkCover * wallCover * dispersedCover
    const damage = Math.max(1, Math.floor((Math.floor(power * (100 + unit.strength) / 200) - defense) * cover))
    const total = impacts.get(target) ?? { damage: 0, rear: false, sources: 0, ambush: false, interruptsLadder: false }
    total.interruptsLadder ||= !ranged || unit.kind === 'BAL'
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
    recordBattleLoss(state, unit, damage, battleUnitFigureLimit(unit), wallHeight(state, unit), battleUnitIsMounted(unit))
    const outnumbered = pressure.get(unit) ?? 0
    const positional = (impact.rear ? 4 : 0) + (impact.sources > 1 ? 2 : 0)
    const cohesion = unit.commander ? 0 : unitExperience(unit.battles).rank.cohesion
    const loss = Math.ceil(0.75 * damage) + Math.max(0, positional - cohesion) + (impact.ambush ? 4 : 0) + outnumbered
    loseMorale(unit, loss)
    // Volley cadence is faster than even an assisted ladder deployment.
    // Arrows wear the builders down, but only contact, artillery or a lost
    // formation stops the work. A morale rout also cancels it below.
    if (unit.ladderDeployment && (impact.interruptsLadder || !isPresent(unit))) {
      cancelLadderWork(state, unit)
      hold(unit)
    }
    state.logs.push({ type: 'clash', tick: state.tick, unitId: unit.id, strength: unit.strength, morale: unit.morale,
      ...(outnumbered ? { pressure: outnumbered } : {}) })
    const routed = routIfShaken(state, unit, terrain)
    if (!routed && !isPresent(unit)) hold(unit)
    if (state.spec.moraleRules && landUnitCanFight(unit.kind) && (routed || unit.strength === 0)) defeated.push(unit)
  }
  witnessDefeat(state, defeated.sort(compareBattleIds), terrain)
  for (const [climber, guard] of landings) {
    if (climber.side === 'attacker') resolveLanding(state, climber, guard, terrain)
  }
  for (const [gateId, impact] of gateDamage) {
    const resistance = Math.max(0, Math.min(0.75, gateTarget(state, gateId)?.resistance ?? 0))
    const damage = Math.max(1, Math.round(impact * (1 - resistance)))
    const strength = Math.max(0, battleGateStrength(state, gateId) - damage)
    if (gateId === BATTLE_FRONT_GATE) state.gateStrength = strength
    else (state.gateStrengths ??= {})[gateId] = strength
    if (!strength) state.logs.push({ type: 'gate-open', tick: state.tick, ...(state.spec.siege ? { gateId } : {}) })
  }
  let wallCollapsed = false
  for (const { order, target, damage } of siegeDamage.values()) {
    const impact = Math.max(1, Math.round(damage * (1 - Math.max(0, Math.min(0.75, target.resistance)))))
    const strength = Math.max(0, siegeAttackStrength(state, order) - impact)
    if (order.type === 'wall-section') {
      const strengths = state.wallSectionStrengths ??= {}
      strengths[order.sectionId] = strength
      if (!strength) {
        wallCollapsed = true
        state.logs.push({ type: 'wall-breach', tick: state.tick, sectionId: order.sectionId })
      }
    } else {
      const strengths = state.towerStrengths ??= {}
      strengths[order.towerId] = strength
      if (!strength) state.logs.push({ type: 'tower-destroyed', tick: state.tick, towerId: order.towerId })
    }
  }
  if (wallCollapsed) clearCollapsedWall(state)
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

function awaitingReinforcement(state: BattleState, side: BattleSide, hasForce: boolean, tickLimit: number): boolean {
  if (hasForce) {
    if (state.reinforcementGraceSince) delete state.reinforcementGraceSince[side]
    return false
  }
  if (!state.spec.reinforcements?.length) return false
  const since = state.reinforcementGraceSince?.[side] ?? state.tick
  const deadline = Math.min(tickLimit, since + REINFORCEMENT_RALLY_TICKS)
  if (state.tick >= deadline) return false
  const expected = state.spec.reinforcements.some((wave) => wave.side === side && wave.arrivalTick <= deadline
    && !reinforcementResolved(state, wave) && wave.units.some((unit) => !unit.commander && unit.strength > 0 && landUnitCanFight(unit.kind)))
  if (expected) (state.reinforcementGraceSince ??= {})[side] = since
  return expected
}

function checkOutcome(state: BattleState): void {
  const attackers = state.units.filter((unit) => unit.side === 'attacker' && !unit.commander && isCombatant(unit))
  const defenders = state.units.filter((unit) => unit.side === 'defender' && !unit.commander && isCombatant(unit))
  const tickLimit = battleDurationTicks(state.spec)
  const waitingAttacker = awaitingReinforcement(state, 'attacker', attackers.length > 0, tickLimit)
  const waitingDefender = awaitingReinforcement(state, 'defender', defenders.length > 0, tickLimit)
  if (!attackers.length && !defenders.length && (waitingAttacker || waitingDefender)) return
  if (!attackers.length && !waitingAttacker) return finish(state, 'defender', 'attacker-routed')
  if (!defenders.length && !waitingDefender) return finish(state, 'attacker', 'defender-routed')
  if (state.spec.gate && (!state.gateStrength || state.spec.siege)) {
    const center = state.spec.gate.courtyard
    const protectedCourt = insideBattleCourt(state, center, 'inner')
    const inCourtyard = (unit: BattleUnit) => distance(unit.position, center) <= COURTYARD_RADIUS + EPSILON
      && (!state.spec.siege || !unit.wallStationId && !unit.wallTraversal && insideBattleCourt(state, unit.position, protectedCourt ? 'inner' : 'outer'))
    state.courtyardTicks = !waitingDefender && attackers.some(inCourtyard) && !defenders.some(inCourtyard) ? state.courtyardTicks + 1 : 0
    if (state.courtyardTicks >= COURTYARD_TICKS) return finish(state, 'attacker', 'courtyard')
  }
  if (state.tick >= tickLimit) finish(state, 'defender', 'timeout')
}

export function withdrawBattleSide(state: BattleState, side: BattleSide): void {
  if (!state.result) finish(state, opposite(side), 'withdrawal')
}

export function stepBattle(state: BattleState, terrain?: BattleTerrain, aiSides: readonly BattleSide[] = ['defender'],
  { replay = false }: { replay?: boolean } = {}): BattleState {
  if (state.result) return state
  state.tick++
  arriveReinforcements(state, terrain)
  const queued = state.pending.filter((order) => {
    const unit = state.units.find(({ id }) => id === order.unitId)
    if (!unit) return false
    // Live AI commands are drafted below. A recorded AI command is accepted only during replay.
    return replay ? Boolean(unit.allied) === Boolean(order.ai) : !unit.allied && !order.ai
  })
  state.pending = []
  const botOrders: QueuedOrder[] = []
  if (!replay && state.tick % 5 === 1) for (const unit of state.units) {
    if (!isPresent(unit) || (!unit.allied && !aiSides.includes(unit.side))
      || queued.some(({ unitId, order }) => unitId === unit.id && !isBattleConfigurationOrder(order))) continue
    const order = draftAIOrder(state, unit, terrain, unit.side === 'defender' && queued.length ? [...queued, ...botOrders] : botOrders)
    if (order) botOrders.push(unit.allied ? { ...order, ai: true } : order)
  }
  for (const order of [...queued, ...botOrders]) {
    const unit = state.units.find(({ id }) => id === order.unitId)
    if (!unit || !isPresent(unit)) continue
    if (order.order.type === 'build' && !beginConstruction(state, unit, order.order, terrain)) continue
    setOrder(state, unit, order, false, terrain)
  }
  for (const unit of [...state.units].sort(compareBattleIds)) {
    const start = unit.position
    progressUnit(state, unit, terrain)
    if (isPresent(unit) && (unit.pace === 'run' || unit.fatigue)) updateFatigue(unit, distance(start, unit.position) > EPSILON)
  }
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
