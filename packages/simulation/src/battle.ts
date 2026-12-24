import { landWeatherModifiers, type BattleWeather } from './battle-weather'
import { fieldCommand, planArtilleryFire } from './battle-field-ai'
import { recordBattleFieldPlan } from './battle-field-coordination'
import type { BattleFieldPlan, BattleFieldPlanEvent } from './battle-field-coordination'
import { add, BATTLE_FRONT_GATE, battleFlanksCrossWall, battleGateStrength, battlePassageRoutePlanner, battlePathCost, battleTravelCost, battleWallProjection, battleWallSectionOpenAt,
  battleWallSectionStrength, battleWidthClear, compareBattleIds, crossesWall, direction, distance, dot, findBattlePassageRoute, findBattleRoute, insideBattleCourt,
  MIN_BATTLE_TRAVEL_COST, scale, segmentCost, subtract, tangent } from './battle-navigation'
import { footprintFits, footprintLineFits, nearbyBattlePoints } from './battle-placement'
import { battleDeploymentZone, deploymentZoneFits } from './battle-deployment'
import type { SettlementPlan } from './settlement-plan'
import type { RealmCityDamage } from './realm-tax'
import { unitExperience } from './unit-experience'
import { recordBattleLoss } from './battle-fallen'
import type { BattleFallenBatch } from './battle-fallen'
import { assignBreachGuards, rankBombardment, siegeEngine, streetDefence } from './battle-siege-ai'
import { landUnitIsHeavyEngine, landUnitIsLobArtillery, landUnitIsRangedSiege, siegeStrike, siegeWeaponProfile, type LobArtilleryKind } from './battle-siege-weapons'
import { battleWallWalkClear, findBattleWallWalk, type BattleWallWalkLeg } from './battle-wall-walk'

export const BATTLE_TICK_MS = 50
const TICKS_PER_SECOND = 1000 / BATTLE_TICK_MS
export const PACED_BATTLE_TICKS = 600 * TICKS_PER_SECOND
const CLASH_TICKS = 2 * TICKS_PER_SECOND
const ARTILLERY_AIM_TICKS = 4
const COURTYARD_TICKS = 10 * TICKS_PER_SECOND
export const COURTYARD_RADIUS = 16
const MELEE_RANGE = 10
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
const LADDER_FOLLOWER_TICKS = 3
const WALL_GUARD_REACH = 14
const WALL_EXCHANGES = 3
const LADDER_WORK = 90
const LADDER_ENGINEER_RANGE = 22
const REINFORCEMENT_RETRY_TICKS = 3 * TICKS_PER_SECOND
const REINFORCEMENT_RALLY_TICKS = 6 * TICKS_PER_SECOND
export const BATTLE_TRAFFIC_YIELD_TICKS = TICKS_PER_SECOND
export const BATTLE_TRAFFIC_PASS_DISTANCE = 9
const TRAFFIC_COLUMN_CLEARANCE = 1.2

export const LAND_UNITS = {
  M: { name: 'Militia', figures: 50, speed: 11, attack: 7, defense: 1, morale: 54 },
  L: { name: 'Light swordsmen', figures: 50, speed: 12, attack: 11, defense: 2, morale: 70 },
  P: { name: 'Spearmen', figures: 50, speed: 10, attack: 10, defense: 3, morale: 75 },
  H: { name: 'Heavy swordsmen', figures: 44, speed: 8, attack: 13, defense: 5, morale: 85 },
  B: { name: 'Archers', figures: 46, speed: 11, attack: 8, dagger: 3, defense: 1, morale: 60 },
  R: { name: 'Riders', figures: 40, speed: 18, attack: 12, defense: 2, morale: 70 },
  S: { name: 'Siege wagon', figures: 1, speed: 7, attack: 0, defense: 2, morale: 60 },
  RS: { name: 'Spear cavalry', figures: 40, speed: 17, attack: 13, defense: 3, morale: 75 },
  RB: { name: 'Horse archers', figures: 40, speed: 20, attack: 8, dagger: 4, defense: 1, morale: 68 },
  RW: { name: 'Sword cavalry', figures: 40, speed: 18, attack: 12, defense: 3, morale: 78 },
  RAM: { name: 'Battering ram', figures: 1, speed: 6, attack: 0, defense: 4, morale: 68 },
  BAL: { name: 'Ballista', figures: 1, speed: 7, attack: 16, defense: 1, morale: 62 },
  CAT: { name: 'Catapult', figures: 1, speed: 5, attack: 32, defense: 2, morale: 64 },
  TREB: { name: 'Trebuchet', figures: 1, speed: 3, attack: 16, defense: 2, morale: 66 },
  ENG: { name: 'Engineers', figures: 40, speed: 10, attack: 6, defense: 2, morale: 68 },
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
  stakes: { name: 'Stakes', cost: 1, ticks: 80, radius: 6 },
  earthwork: { name: 'Earthwork', cost: 2, ticks: 120, radius: 7 },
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

type WedgeUnit = Pick<BattleUnit, 'kind' | 'dismounted' | 'mountedFigures' | 'strength' | 'morale' | 'routed' | 'wallStationId' | 'wallTraversal' | 'wallWalk'>

export function battleUnitCanUseWedge(unit: WedgeUnit): boolean {
  return battleUnitIsMounted(unit) && unit.mountedFigures !== 0 && battleUnitCanAct(unit) && !unit.wallStationId && !unit.wallTraversal && !unit.wallWalk
}

export function battleUnitFormation(unit: Pick<BattleUnit, 'formation'> & WedgeUnit): BattleFormation {
  return unit.formation === 'wedge' && !battleUnitCanUseWedge(unit) ? 'line' : unit.formation ?? 'line'
}

export function battleUnitPace(unit: Pick<BattleUnit, 'pace'>): BattlePace {
  return unit.pace ?? 'walk'
}

export function battleUnitCanChangeSpacing(unit: Pick<BattleUnit, 'kind' | 'dismounted' | 'wallStationId' | 'wallTraversal' | 'wallWalk'>): boolean {
  const kind = battleUnitCombatKind(unit)
  return !unit.wallStationId && !unit.wallTraversal && !unit.wallWalk && (landUnitCanUseWall(kind) || kind === 'ENG')
}

export function battleUnitSpacing(unit: Pick<BattleUnit, 'kind' | 'spacing' | 'dismounted' | 'wallStationId' | 'wallTraversal' | 'wallWalk'>): BattleSpacing {
  return unit.spacing === 'loose' && battleUnitCanChangeSpacing(unit) ? 'loose' : 'close'
}

export function landUnitCanFight(kind: LandUnitKind): boolean {
  return kind !== 'S' && kind !== 'RAM'
}

export function landUnitCanAttackGate(kind: LandUnitKind): boolean {
  return kind !== 'RB'
}

export function landUnitCanAttackWallSection(kind: LandUnitKind): boolean {
  return landUnitIsHeavyEngine(kind)
}

export { battleWallSectionOpenAt, battleWallSectionStrength } from './battle-navigation'

export function landUnitCanClimb(kind: LandUnitKind): boolean {
  return landUnitCanUseWall(kind) || kind === 'ENG'
}

export function landUnitCanUseWall(kind: LandUnitKind): boolean {
  return kind === 'M' || kind === 'B' || kind === 'L' || kind === 'H' || kind === 'P'
}

export type BattleFormation = 'line' | 'column' | 'wedge'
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
  initialWallStationId?: string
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
  weather?: BattleWeather
  id: string
  kind: 'field' | 'assault'
  size: BattlePoint
  units: BattleUnitSpec[]
  reinforcements?: readonly BattleReinforcement[]
  approach: BattlePoint
  meeting?: BattlePoint
  aiTemperaments?: Partial<Record<BattleSide, BattleAITemperament>>
  moraleRules?: 'witness'
  /** Existing battle openings omit this to keep their original volley outcomes. */
  rangedRules?: 'falloff'
  /** Older replay openings omit this to retain their original timing. */
  tacticalRules?: 'paced'
  /** Opts the battle into the atlas's natural elevation profile. */
  naturalRelief?: boolean
  fieldCamp?: true | 'populated'
  fieldSearch?: 'flanks'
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
  landingTicks?: number
}

export interface BattleWallWalk {
  stationId: string
  wallId: string
  legs: BattleWallWalkLeg[]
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

export interface BattleMountGroup {
  id: string
  unitId: string
  side: BattleSide
  faction?: number
  position: BattlePoint
  facing: BattlePoint
  count: number
  initialCount: number
  fallen?: number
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
  mountedFigures?: number
  footPosition?: BattlePoint
  footFacing?: BattlePoint
  footTrail?: BattlePoint[]
  wedgeCharge?: { distance: number; tick: number; heading: BattlePoint }
  wedgeTurningUntil?: number
  blockedTicks?: number
  groupMove?: true
  routed?: true
  supplies?: number
  construction?: BattleConstruction
  ambushReady?: true
  revealedUntil?: number
  wallStationId?: string
  wallTraversal?: BattleWallTraversal
  wallWalk?: BattleWallWalk
  ladderDeployment?: { ladderId: string }
  reinforcementArmyId?: string
  nextArtilleryShotTick?: number
  trafficYield?: { forUnitId: string; tick: number }
  kills?: number
  losses?: number
  enginesDestroyed?: number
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
  unitStats?: Record<string, BattleUnitStatistics>
}

export interface BattleUnitStatistics {
  /** Enemy personnel lost, in tactical figures. */
  kills: number
  /** Personnel lost, or one if this formation's siege engine was destroyed. */
  losses: number
  routed: boolean
  enginesDestroyed?: number
}

interface QueuedOrder {
  unitId: string
  order: BattleOrder
  destination: BattlePoint | null
  path: BattlePoint[]
  groupMove?: true
  ai?: true
  wallWalk?: BattleWallWalk
}

export type BattleEvent =
  | { type: 'order'; tick: number; unitId: string; order: BattleOrder; destination?: BattlePoint | null; path?: BattlePoint[]; internal?: boolean; groupMove?: true; ai?: true; wallWalk?: BattleWallWalk }
  | BattleFieldPlanEvent
  | { type: 'ranged-shot'; tick: number; unitId: string; targetId: string; projectile: 'arrow' | 'bolt'; from: BattlePoint; to: BattlePoint;
      fromElevation: number; toElevation: number }
  | { type: 'artillery-shot'; tick: number; unitId: string; kind: LobArtilleryKind; from: BattlePoint; to: BattlePoint;
      fromElevation: number; toElevation: number; arcHeight: number; targetId: string; targetType: 'unit' | StructureAttackOrder['type'];
      impactTick?: number }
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
  wallRoutingFrom?: number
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
  trafficRulesFrom?: number
  artilleryFlightFrom?: number
  artilleryFlights?: ArtilleryImpact[]
  /** Present when this battle has recorded attribution from its opening. */
  trackCombatStats?: true
  /** Older fights retain their recorded ballista reach when resumed or replayed. */
  ballistaRangeRules?: true
  mountRules?: true
  looseMounts?: BattleMountGroup[]
  fieldPlans?: Partial<Record<BattleSide, BattleFieldPlan>>
}

type ArtilleryImpact = { tick: number; damage: number } & (
  { order: StructureAttackOrder }
  | { kind: LobArtilleryKind; side: BattleSide; targetId: string; position: BattlePoint; height: number; ambush: boolean; unitId?: string }
)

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

export function battleUnitFigureCount(unit: Pick<BattleUnit, 'kind' | 'commander' | 'strength'>): number {
  return Math.ceil(battleUnitFigureLimit(unit) * unit.strength / 100)
}

export function battleUnitMountedFigures(unit: Pick<BattleUnit, 'kind' | 'dismounted' | 'mountedFigures' | 'strength' | 'commander'>): number {
  if (!landUnitIsCavalry(unit.kind) || unit.dismounted) return 0
  const figures = battleUnitFigureCount(unit)
  return Math.min(figures, unit.mountedFigures ?? figures)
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

// Ground slots stay in the spec so the player can redeploy from a post and
// replays can reconstruct the default watch before applying manual changes.
function musterWallWatch(state: BattleState): void {
  for (const unit of state.units) {
    if (!unit.initialWallStationId || unit.side !== 'defender' || unit.kind !== 'B' || unit.commander) continue
    const post = wallPosition(state, unit.initialWallStationId)
    if (!post || state.units.some(other => other.wallStationId === post.id)) continue
    unit.wallStationId = post.id
    unit.position = post.position
    unit.facing = direction(post.access, post.position)
  }
}

export function createBattle(spec: BattleSpec): BattleState {
  const gates = spec.siege?.entries.filter(({ id, kind }) => kind === 'gate' && id !== BATTLE_FRONT_GATE) ?? []
  const sections = spec.siege?.sections
  const towers = spec.siege?.towers
  const state: BattleState = {
    id: spec.id,
    spec,
    tick: 0,
    units: spec.units.map((unit) => setupUnit(spec, unit)),
    pending: [],
    gateStrength: Math.min(100, Math.max(0, spec.gate?.strength ?? 0)),
    ...(gates.length ? { gateStrengths: Object.fromEntries(gates.map(({ id, strength }) => [id, Math.min(100, Math.max(0, strength ?? spec.gate?.strength ?? 0))])) } : {}),
    ...(sections?.length ? { wallSectionStrengths: Object.fromEntries(sections.map(({ id, strength }) => [id, Math.max(0, strength)])) } : {}),
    ...(towers?.length ? { towerStrengths: Object.fromEntries(towers.map(({ id, strength }) => [id, Math.max(0, strength)])) } : {}),
    ...(spec.siege?.walls?.length ? { wallRoutingFrom: 0 } : {}),
    courtyardTicks: 0,
    result: null,
    logs: [],
    trackCombatStats: true,
    ballistaRangeRules: true,
    mountRules: true,
  }
  musterWallWatch(state)
  return state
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
  musterWallWatch(state)
  state.pending = []
  delete state.looseMounts
}

export function battleWeaponStructureRange(state: Pick<BattleState, 'spec' | 'ballistaRangeRules'>, kind: LandUnitKind): number | undefined {
  const weapon = siegeWeaponProfile(kind)
  if (!weapon) return undefined
  const range = kind === 'BAL' && !state.ballistaRangeRules ? 72 : weapon.structureRange
  return range * landWeatherModifiers(state.spec.weather, kind).range
}

function gateRange(state: BattleState, unit: BattleUnit): number {
  const weapon = battleWeaponStructureRange(state, unit.kind)
  if (weapon !== undefined) return weapon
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
  strikeHeight?: number
}

function gateTarget(state: BattleState, gateId = BATTLE_FRONT_GATE): GateTarget | undefined {
  const gate = state.spec.gate
  if (!gate) return undefined
  const entry = state.spec.siege?.entries.find(({ id, kind }) => id === gateId && kind === 'gate')
  if (gateId === BATTLE_FRONT_GATE && (!entry || !state.spec.siege?.walls?.length)) {
    return { id: gateId, position: gate.position, inward: direction(gate.position, gate.courtyard), resistance: gate.damageResistance ?? 0 }
  }
  return entry && { id: gateId, position: entry.position, inward: direction(entry.outside, entry.inside),
    resistance: (gateId === BATTLE_FRONT_GATE ? gate.damageResistance : entry.damageResistance ?? gate.damageResistance) ?? 0,
    strikeHeight: Math.max(1.3, (entry.elevation ?? 0) * 0.7) }
}

function wallSectionTarget(state: BattleState, sectionId: string): GateTarget | undefined {
  const section = state.spec.siege?.sections?.find(({ id }) => id === sectionId)
  const wall = wallSegment(state, section?.wallId)
  if (!section || !wall) return undefined
  return { id: section.id, position: wallSectionMidpoint(section), inward: wall.inward,
    resistance: section.damageResistance ?? 0, section: true, strikeHeight: wall.height * 0.75 }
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
  return { id: tower.id, position: tower.position, inward, resistance: tower.damageResistance ?? 0, towerRadius: tower.radius,
    strikeHeight: Math.max(2.5, ...adjoiningWalls.map(({ height }) => height)) }
}

type SiegeAttackOrder = Extract<BattleOrder, { type: 'wall-section' | 'siege-tower' }>
type StructureAttackOrder = SiegeAttackOrder | Extract<BattleOrder, { type: 'gate' }>

function siegeAttackTarget(state: BattleState, order: SiegeAttackOrder): GateTarget | undefined {
  return order.type === 'wall-section' ? wallSectionTarget(state, order.sectionId) : siegeTowerTarget(state, order.towerId)
}

function siegeAttackStrength(state: BattleState, order: SiegeAttackOrder): number {
  return order.type === 'wall-section' ? battleWallSectionStrength(state, order.sectionId) : battleSiegeTowerStrength(state, order.towerId)
}

function structureAim(point: BattlePoint, gate: GateTarget): BattlePoint {
  return gate.towerRadius === undefined ? gate.position
    : add(gate.position, scale(direction(gate.position, point), gate.towerRadius + 0.1))
}

function canHitGate(state: BattleState, unit: BattleUnit, point: BattlePoint, gate: GateTarget, terrain?: BattleTerrain): boolean {
  const centerDistance = distance(point, gate.position)
  if (gate.towerRadius !== undefined && centerDistance <= gate.towerRadius + 0.2) return false
  const aim = structureAim(point, gate)
  const gap = distance(point, aim)
  const range = gateRange(state, unit)
  const weapon = siegeWeaponProfile(unit.kind)
  const lob = landUnitIsLobArtillery(unit.kind)
  const effectiveRange = weapon && (lob || state.spec.naturalRelief)
    ? battleRangeAtHeight(range, heightDifference(point, aim, terrain), Boolean(state.spec.siege?.walls?.length),
      state.ballistaRangeRules ? unit.kind : undefined)
    : range
  if (gap > effectiveRange + EPSILON || (gate.towerRadius === undefined && dot(subtract(point, gate.position), gate.inward) >= 0)) return false
  if (!weapon) return !(gate.section || gate.towerRadius !== undefined) || !crossesWall(state, point, aim)
  if (gap < weapon.minimumRange) return false
  return lob ? lobTrajectoryClear(state, point, aim, groundElevation(point, terrain) + weapon.launchHeight,
    groundElevation(aim, terrain) + (gate.strikeHeight ?? 1.3), weapon.arcHeight, terrain) : hasLineOfSight(state, point, aim, terrain)
}

function gateSlot(state: BattleState, unit: BattleUnit, gate: GateTarget, terrain?: BattleTerrain): { point: BattlePoint; path: BattlePoint[] } | null {
  const axis = gate.inward
  const across = tangent(axis)
  if (landUnitIsLobArtillery(unit.kind)) {
    const weapon = siegeWeaponProfile(unit.kind)
    const range = gateRange(state, unit)
    const spots: BattlePoint[] = []
    const depths = [0.87 * range, 0.72 * range, 0.54 * range, weapon.minimumRange + 3]
    if (unit.kind === 'TREB') depths.unshift(0.96 * range)
    for (const depth of depths) {
      for (const offset of [0, -13, 13, -26, 26]) {
        spots.push(add(gate.position, add(scale(axis, -depth - (gate.towerRadius ?? 0)), scale(across, offset))))
      }
    }
    return artilleryFiringSlot(state, unit, spots, (point) => canHitGate(state, unit, point, gate, terrain), terrain)
  }
  if (unit.kind === 'BAL') {
    const depths = gate.section || gate.towerRadius !== undefined ? [58, 42, 26, 17] : [58, 42, 26]
    if (state.ballistaRangeRules) {
      const range = gateRange(state, unit)
      depths.unshift(range - 3.5, range - 7)
    }
    for (const distanceFromGate of depths) {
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
  const radius = gateRange(state, unit) + (gate.towerRadius ?? 0) - 0.25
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

function groundElevation(point: BattlePoint, terrain?: BattleTerrain): number {
  const elevation = terrain?.elevationAt?.(point) ?? 0
  return Number.isFinite(elevation) ? elevation : 0
}

function lobTrajectoryClear(state: BattleState, from: BattlePoint, to: BattlePoint, fromElevation: number,
  toElevation: number, arcHeight: number, terrain?: BattleTerrain): boolean {
  const flightHeight = (t: number) => fromElevation + (toElevation - fromElevation) * t + 4 * arcHeight * t * (1 - t)
  if (crossesWall(state, from, to, undefined, (point, wall, t) => flightHeight(t) >= groundElevation(point, terrain) + wall.height)
    || terrainBlocksBattleSight(state, from, to, terrain)) return false
  if (!terrain?.elevationAt) return true
  const ray = subtract(to, from)
  const samples = Math.ceil(distance(from, to) / 3)
  for (let i = 1; i < samples; i++) {
    const t = i / samples
    if (flightHeight(t) < groundElevation(add(from, scale(ray, t)), terrain)) return false
  }
  return true
}

function heightDifference(from: BattlePoint, to: BattlePoint, terrain?: BattleTerrain): number {
  if (!terrain?.elevationAt) return 0
  const difference = terrain.elevationAt(from) - terrain.elevationAt(to)
  return Number.isFinite(difference) ? difference : 0
}

export function battleRangeAtHeight(range: number, elevation: number, layered: boolean, kind?: LandUnitKind): number {
  // The flatter bolt trajectory responds less to slopes than arrows and lobbed shots.
  if (kind === 'BAL') return range + Math.max(-3, Math.min(6, elevation * 2))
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
  if (!walls?.length) return { ticks: 0, error: 'This wall has no ladder positions.' }
  if (unit.side !== 'attacker' || !isPresent(unit) || unit.commander || !landUnitCanClimb(battleUnitCombatKind(unit)) || unit.wallTraversal)
    return { ticks: 0, error: 'A foot unit is required to deploy a ladder.' }
  if (!Array.isArray(click) || click.length !== 2 || !click.every(Number.isFinite)) return { ticks: 0, error: 'Select a wall section.' }
  const ring = attackLayer(state, unit.position)
  if (state.spec.siege?.entries.some((entry) => entry.kind === 'gate' && wallSegment(state, entry.wallId)?.layer === ring
    && distance(entry.position, click) < entry.openingWidth / 2 - EPSILON)) return { ticks: 0, error: 'Place the ladder against the wall near the gate.' }
  const existing = existingLadderAt(state, unit.side, click)
  if (existing && wallSegment(state, existing.entry.wallId)?.layer === ring) {
    const accelerated = ladderEngineer(state, unit, existing.entry.outside)
    const path = findBattleRoute(state, unit.position, existing.entry.outside, terrain)
    if (path) return { entry: existing.entry, ticks: Math.ceil((existing.required - existing.progress) / (accelerated ? 2 : 1)), accelerated, path }
  }
  const nearby = walls.filter(({ layer }) => layer === ring).map((wall) => ({ wall, ...battleWallProjection(wall, click) }))
    .filter(({ position }) => distance(position, click) <= 14)
    .sort((a, b) => distance(a.position, click) - distance(b.position, click) || compareBattleIds(a.wall, b.wall))
  if (!nearby.length) return { ticks: 0, error: 'Select an accessible wall in front of the unit.' }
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
  return { ticks: 0, error: 'There is no clear approach or landing here.' }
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
  if (!unit || state.result) return { ticks: 0, error: 'Select a capable foot unit.' }
  if (unit.allied) return { ticks: 0, error: 'The allied unit acts independently.' }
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
  if (unit.wallWalk) return wallSegment(state, unit.wallWalk.wallId)?.height ?? 0
  const transit = unit.wallTraversal
  if (!transit) return wallPosition(state, unit.wallStationId)?.elevation ?? 0
  const height = transit.direction === 'assault' ? assaultLadder(state, transit.id)?.elevation ?? 3
    : wallPosition(state, transit.id)?.elevation ?? 0
  return height * battleWallClimbProgress(unit)!
}

export function battleUnitElevation(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): number {
  return groundElevation(unit.position, terrain) + wallHeight(state, unit)
}

function unitSightPoint(state: BattleState, unit: BattleUnit): BattlePoint {
  if (unit.wallWalk) {
    const wall = wallSegment(state, unit.wallWalk.wallId)
    return wall ? battleWallProjection(wall, unit.position).position : unit.position
  }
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

export function battleBaseAttackRange(kind: LandUnitKind, weather?: BattleWeather): number {
  const base = siegeWeaponProfile(kind)?.range ?? (kind === 'RB' ? 44 : kind === 'B' ? 56 : MELEE_RANGE)
  return base * landWeatherModifiers(weather, kind).range
}

function attackRange(unit: BattleUnit): number {
  return battleBaseAttackRange(battleUnitCombatKind(unit))
}

export function battleUnitAttackRange(state: Pick<BattleState, 'spec' | 'ballistaRangeRules'>, unit: BattleUnit): number {
  if (unit.kind === 'BAL' && !state.ballistaRangeRules) return 84 * landWeatherModifiers(state.spec.weather, unit.kind).range
  return battleBaseAttackRange(battleUnitCombatKind(unit), state.spec.weather)
}

function inWoodlandCover(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  return unit.order.type === 'hold' && !unit.wallStationId && !unit.wallTraversal && !unit.wallWalk && !battleUnitIsMounted(unit) && !landUnitIsHeavyEngine(unit.kind)
    && (unit.revealedUntil ?? 0) <= state.tick && !!terrain?.forestAt?.(unit.position)
}

export function battleUnitVisibleTo(state: BattleState, unit: BattleUnit, viewer: BattleSide, terrain?: BattleTerrain): boolean {
  if (unit.side === viewer) return true
  const hidden = inWoodlandCover(state, unit, terrain)
  const mist = state.spec.weather === 'mist'
  if (!mist && !hidden) return true
  // Scouts can reveal a target to the whole line. A shot still needs a clear line of fire.
  const sight = hidden ? (mist ? 16 : WOODLAND_SPOT_RANGE) : 90
  return state.units.some((observer) => observer.side === viewer && isCombatant(observer)
    && distance(observer.position, unit.position) <= sight
    && (!hidden || hasLineOfSight(state, observer.position, unit.position, terrain)))
}

export function battleMountGroupVisibleTo(state: BattleState, group: BattleMountGroup, viewer: BattleSide, terrain?: BattleTerrain): boolean {
  if (!group.count && !group.fallen) return false
  if (group.side === viewer || state.spec.weather !== 'mist') return true
  return state.units.some(observer => observer.side === viewer && isCombatant(observer)
    && (distance(observer.position, group.position) <= 90 && hasLineOfSight(state, observer.position, group.position, terrain)
      || observer.footPosition && distance(observer.footPosition, group.position) <= 90
        && hasLineOfSight(state, observer.footPosition, group.position, terrain)))
}

function prepareWoodlandAmbushes(state: BattleState, terrain?: BattleTerrain): void {
  if (!terrain?.forestAt) return
  for (const unit of state.units) {
    if (!isCombatant(unit) || !inWoodlandCover(state, unit, terrain)) delete unit.ambushReady
    else if (!unit.ambushReady && !battleUnitVisibleTo(state, unit, opposite(unit.side), terrain)) unit.ambushReady = true
  }
}

function inRange(state: BattleState, unit: BattleUnit, enemy: BattleUnit, terrain?: BattleTerrain, range?: number): boolean {
  if (inRangeFromPosition(state, unit, enemy, terrain, range)) return true
  const foot = battleUnitFootCohort(unit)
  const enemyFoot = battleUnitFootCohort(enemy)
  return Boolean(foot && inRangeFromPosition(state, foot, enemy, terrain, range)
    || enemyFoot && (inRangeFromPosition(state, unit, enemyFoot, terrain, range)
      || foot && inRangeFromPosition(state, foot, enemyFoot, terrain, range)))
}

function inRangeFromPosition(state: BattleState, unit: BattleUnit, enemy: BattleUnit, terrain?: BattleTerrain,
  range = battleUnitAttackRange(state, unit)): boolean {
  const gap = distance(unit.position, enemy.position)
  const elevation = battleUnitElevation(state, unit, terrain) - battleUnitElevation(state, enemy, terrain)
  const layered = Boolean(state.spec.siege?.walls?.length)
  const effectiveRange = range > MELEE_RANGE
    ? battleRangeAtHeight(range, elevation, layered, state.ballistaRangeRules ? unit.kind : undefined) : range
  const meleeReach = range > MELEE_RANGE || (!unit.wallStationId && !enemy.wallStationId
    && Math.abs(wallHeight(state, unit) - wallHeight(state, enemy)) < 1.65)
  const from = unitSightPoint(state, unit)
  const to = unitSightPoint(state, enemy)
  const weapon = range > MELEE_RANGE ? siegeWeaponProfile(unit.kind) : undefined
  if (!isPresent(enemy) || gap > effectiveRange + EPSILON || !meleeReach || gap < (weapon?.minimumRange ?? 0)
    || (gap > MELEE_RANGE && !battleUnitVisibleTo(state, enemy, unit.side, terrain))) return false
  if (weapon?.arcHeight) return lobTrajectoryClear(state, from, to, battleUnitElevation(state, unit, terrain) + weapon.launchHeight,
    battleUnitElevation(state, enemy, terrain) + 1, weapon.arcHeight, terrain)
  const raisedShot = layered && range > MELEE_RANGE && (wallHeight(state, unit) > 0 || wallHeight(state, enemy) > 0)
  const start = raisedShot ? battleUnitElevation(state, unit, terrain) : 0
  return !crossesWall(state, from, to, undefined, raisedShot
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
    || !footprintFits(point, radius, passable)) return 'Cannot build here.'
  const gate = state.spec.gate
  if (gate && distance(point, gate.position) <= radius + 10) return 'Leave a passage at the gate.'
  const structures = state.structures ?? []
  if (structures.some((built) => distance(point, built.position) < radius + built.radius + 1)
    || state.units.some((other) => other.id !== unit.id && isPresent(other)
      && (distance(point, other.position) < radius + 3 || (other.order.type === 'build'
        && distance(point, other.order.to) < radius + BATTLE_CONSTRUCTIONS[other.order.structure].radius + 1)))
    || state.pending.some(({ unitId, order }) => unitId !== unit.id && order.type === 'build'
      && distance(point, order.to) < radius + BATTLE_CONSTRUCTIONS[order.structure].radius + 1)) return 'Site occupied.'
  return threatenedWorkSite(state, unit, point, terrain) ? 'Enemy nearby.' : null
}

const CONSTRUCTION_REACH = 14

function canReachWork(state: BattleState, from: BattlePoint, site: BattlePoint, terrain?: BattleTerrain): boolean {
  return distance(from, site) <= CONSTRUCTION_REACH + EPSILON && hasLineOfSight(state, from, site, terrain)
    && footprintLineFits(from, site, sample => Number.isFinite(battleTravelCost(state, sample, terrain)))
}

function constructionApproach(state: BattleState, unit: BattleUnit, site: BattlePoint, radius: number, terrain?: BattleTerrain) {
  const toward = direction(site, unit.position)
  const across = tangent(toward)
  // Prefer a work position on the near side of the footprint. A wall,
  // stream or another formation may put the usable approach on a different side.
  const candidates = [site]
  for (const distanceFromSite of [radius + 1, CONSTRUCTION_REACH]) {
    for (const degrees of [0, -45, 45, -90, 90, -135, 135, 180]) {
      const radians = degrees * Math.PI / 180
      candidates.push(add(site, scale(add(scale(toward, Math.cos(radians)), scale(across, Math.sin(radians))), distanceFromSite)))
    }
  }
  candidates.sort((a, b) => distance(unit.position, a) - distance(unit.position, b))
  let best: { destination: BattlePoint; path: BattlePoint[] } | undefined
  let cost = Infinity
  for (const destination of candidates) {
    if (distance(unit.position, destination) * MIN_BATTLE_TRAVEL_COST >= cost) break
    if (!formationFits(state, destination, terrain) || formationsOverlap(state, unit, destination, terrain, unit.side)
      || !canReachWork(state, destination, site, terrain) || threatenedWorkSite(state, { ...unit, position: destination }, site, terrain)) continue
    const clearance = unit.formation === 'column' ? 1.5 : 2
    // The usual coarse samples can miss a tight bend at the edge of water.
    const path = findBattleRoute(state, unit.position, destination, terrain, clearance, { maxSampleDistance: 0.4 })
    if (!path) continue
    const routeCost = battlePathCost(state, unit.position, path, terrain)
    if (routeCost >= cost) continue
    best = { destination, path }
    cost = routeCost
  }
  return best
}

type ConstructionQuote = { supplies: number; cost: number; ticks: number; radius: number; error: string | null } &
  ({ destination: BattlePoint; path: BattlePoint[] } | { destination?: undefined; path?: undefined });

function constructionQuote(state: BattleState, unit: BattleUnit | undefined, kind: BattleStructureKind, point: BattlePoint,
  terrain?: BattleTerrain, approach: 'plan' | 'work' | 'site' = 'plan'): ConstructionQuote {
  const rule = Object.hasOwn(BATTLE_CONSTRUCTIONS, kind) ? BATTLE_CONSTRUCTIONS[kind] : undefined
  const supplies = unit?.kind === 'ENG' ? unit.supplies ?? BATTLE_ENGINEER_SUPPLIES : 0
  const estimate = { supplies, cost: rule?.cost ?? 0, ticks: rule?.ticks ?? 0, radius: rule?.radius ?? 0 }
  if (!unit || state.result || unit.kind !== 'ENG' || !isPresent(unit) || !rule) return { ...estimate, error: 'A capable engineer unit is required.' }
  if (unit.construction) return { ...estimate, error: 'Engineers are already building.' }
  if (supplies < rule.cost) return { ...estimate, error: 'Insufficient materials.' }
  const error = constructionSiteError(state, unit, point, rule.radius, terrain)
  if (error || approach === 'site' || canReachWork(state, unit.position, point, terrain)) return { ...estimate, error }
  if (approach === 'work') return { ...estimate, error: 'Cannot build here.' }
  const route = constructionApproach(state, unit, point, rule.radius, terrain)
  return route ? { ...estimate, ...route, error: null } : { ...estimate, error: 'There is no clear route to the work site.' }
}

export function battleConstructionQuote(state: BattleState, unitId: string, kind: BattleStructureKind, point: BattlePoint, terrain?: BattleTerrain): ConstructionQuote {
  const unit = state.units.find(({ id }) => id === unitId)
  if (unit?.allied) return { ...constructionQuote(state, undefined, kind, point, terrain), error: 'The allied unit acts independently.' }
  return constructionQuote(state, unit, kind, point, terrain)
}

function beginConstruction(state: BattleState, unit: BattleUnit, order: Extract<BattleOrder, { type: 'build' }>, terrain?: BattleTerrain): boolean {
  const quote = constructionQuote(state, unit, order.structure, order.to, terrain, 'work')
  if (quote.error) return false
  unit.supplies = quote.supplies - quote.cost
  unit.construction = { kind: order.structure, position: order.to, startedTick: state.tick, completeTick: state.tick + quote.ticks }
  return true
}

function progressConstructionOrder(state: BattleState, unit: BattleUnit, order: Extract<BattleOrder, { type: 'build' }>, terrain?: BattleTerrain): void {
  if (threatenedWorkSite(state, unit, order.to, terrain)) return hold(unit)
  if (unit.path.length) travel(state, unit, terrain)
  if (unit.path.length) {
    if ((unit.blockedTicks ?? 0) < 3 * TICKS_PER_SECOND) return
    const quote = constructionQuote(state, unit, order.structure, order.to, terrain)
    if (quote.error || quote.path && unit.destination && distance(quote.destination, unit.destination) <= EPSILON) return hold(unit)
    if (quote.path) {
      setOrder(state, unit, { unitId: unit.id, order, destination: quote.destination, path: quote.path }, true)
      return
    }
  }
  if (!beginConstruction(state, unit, order, terrain)) return hold(unit)
  unit.destination = null
  unit.path = []
}

function progressConstruction(state: BattleState, unit: BattleUnit, construction: BattleConstruction, terrain?: BattleTerrain): void {
  const { kind, position, completeTick, startedTick } = construction
  if (threatenedWorkSite(state, unit, position, terrain)) return hold(unit)
  if (state.tick < completeTick) return
  const { radius } = BATTLE_CONSTRUCTIONS[kind]
  if (!constructionSiteError(state, unit, position, radius, terrain) && canReachWork(state, unit.position, position, terrain)) {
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

function artilleryFiringSlot(state: BattleState, unit: BattleUnit, spots: BattlePoint[], canFire: (p: BattlePoint) => boolean,
  terrain?: BattleTerrain): { point: BattlePoint; path: BattlePoint[] } | null {
  const layer = attackLayer(state, unit.position)
  const archers = unit.kind === 'TREB' ? state.units.filter(enemy => enemy.side !== unit.side && isCombatant(enemy)
    && (enemy.kind === 'B' || enemy.kind === 'RB') && battleUnitVisibleTo(state, enemy, unit.side, terrain))
    .map(enemy => ({ point: enemy.position, elevation: battleUnitElevation(state, enemy, terrain), range: battleUnitAttackRange(state, enemy) })) : []
  const layered = Boolean(state.spec.siege?.walls?.length)
  const candidates = spots.map(point => {
    const height = archers.length ? groundElevation(point, terrain) : 0
    // Keep a margin beyond the defenders' reach, including fire from walls.
    const exposure = Math.max(0, ...archers.map(enemy =>
      battleRangeAtHeight(enemy.range, enemy.elevation - height, layered) + 10 - distance(enemy.point, point)))
    return { point, exposure, distance: distance(unit.position, point) }
  }).sort((a, b) => a.exposure - b.exposure || a.distance - b.distance)
  for (const { point } of candidates) {
    if (attackLayer(state, point) !== layer || !freeSiegeSlot(state, unit, point, terrain, []) || !canFire(point)) continue
    const path = findBattleRoute(state, unit.position, point, terrain)
    if (path) return { point, path }
  }
  return null
}

function artilleryAttackSlot(state: BattleState, unit: BattleUnit, enemy: BattleUnit, terrain?: BattleTerrain) {
  const weapon = siegeWeaponProfile(unit.kind)!
  const range = battleUnitAttackRange(state, unit)
  const outward = direction(enemy.position, unit.position)
  const across = tangent(outward)
  const spots: BattlePoint[] = []
  for (const radius of [range * 0.9, range * 0.7, range * 0.5, weapon.minimumRange + 6]) {
    for (const angle of [0, -0.3, 0.3, -0.65, 0.65, -1.15, 1.15]) {
      spots.push(add(enemy.position, add(scale(outward, radius * Math.cos(angle)), scale(across, radius * Math.sin(angle)))))
    }
  }
  return artilleryFiringSlot(state, unit, spots, (position) => inRange(state, { ...unit, position }, enemy, terrain), terrain)
}

function canFollowOrderMounted(kind: LandUnitKind, order: BattleOrder): boolean {
  return order.type !== 'wall' && order.type !== 'climb' && order.type !== 'deploy-ladder'
    && (order.type !== 'gate' || landUnitCanAttackGate(kind))
}

function setMountedFigures(state: BattleState, unit: BattleUnit, count: number, terrain?: BattleTerrain): void {
  const figures = battleUnitFigureCount(unit)
  const mounted = Math.min(figures, Math.max(0, count))
  if (!mounted && unit.footPosition && figures > battleUnitMountedFigures(unit) * 2) {
    unit.position = unit.footPosition
    unit.facing = unit.footFacing ?? unit.facing
    if (unit.path.length) {
      const reconnect = findBattleRoute(state, unit.position, unit.path[0], terrain, unit.formation === 'column' ? 1.5 : 2)
      if (reconnect) unit.path = [...reconnect, ...unit.path.slice(1)]
      else hold(unit)
    }
  }
  if (mounted === figures) delete unit.mountedFigures
  else unit.mountedFigures = mounted
  if (mounted > 0) delete unit.dismounted
  else {
    unit.dismounted = true
    dropWedge(unit)
  }
  if (mounted > 0 && mounted < figures) {
    unit.footPosition ??= unit.position
    unit.footFacing ??= unit.facing
  } else {
    delete unit.footPosition
    delete unit.footFacing
    delete unit.footTrail
  }
}

function addMountGroup(state: BattleState, unit: BattleUnit, position: BattlePoint, count: number, fallen = 0): void {
  if (!count && !fallen) return
  const groups = state.looseMounts ??= []
  const baseId = `${unit.id}:mounts:${state.tick}`
  let suffix = 0
  let id = baseId
  while (groups.some(group => group.id === id) || state.units.some(unit => unit.id === id)) id = `${baseId}:${++suffix}`
  groups.push({ id, unitId: unit.id, side: unit.side, faction: unit.faction, position, facing: unit.facing,
    count, initialCount: count + fallen, ...(fallen ? { fallen } : {}) })
}

function leaveMounts(state: BattleState, unit: BattleUnit, count: number, terrain?: BattleTerrain): void {
  const candidates = [scale(unit.facing, -4.5), scale(tangent(unit.facing), -4.5), scale(tangent(unit.facing), 4.5)]
  const position = candidates.map(offset => add(unit.position, offset)).find(point =>
    Number.isFinite(segmentCost(state, unit.position, point, terrain, 1.1))) ?? unit.position
  addMountGroup(state, unit, position, count)
}

const REMOUNT_REACH = 7

function nearbyLooseMounts(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleMountGroup[] {
  const position = unit.footPosition ?? unit.position
  return (state.looseMounts ?? []).filter(group => group.count > 0 && group.unitId === unit.id && group.side === unit.side
    && distance(position, group.position) <= REMOUNT_REACH
    && (!unit.footPosition || distance(unit.position, group.position) <= REMOUNT_REACH
      && !crossesWall(state, unit.position, group.position))
    && Number.isFinite(segmentCost(state, position, group.position, terrain, 0)))
    .sort((a, b) => distance(position, a.position) - distance(position, b.position) || compareBattleIds(a, b))
}

export function battleUnitFootCohort(unit: BattleUnit): BattleUnit | undefined {
  return unit.footPosition && { ...unit, mountedFigures: 0, dismounted: true, position: unit.footPosition, facing: unit.footFacing ?? unit.facing,
    formation: unit.formation === 'wedge' ? 'line' : unit.formation, footPosition: undefined, footFacing: undefined, footTrail: undefined,
    wedgeCharge: undefined, wedgeTurningUntil: undefined }
}

function looseMountGroup(state: BattleState, id: string): BattleMountGroup | undefined {
  return state.looseMounts?.find(group => group.id === id && group.count > 0)
}

function mountTarget(group: BattleMountGroup): BattleUnit {
  return { id: group.id, kind: 'R', side: group.side, faction: group.faction, position: group.position, facing: group.facing,
    strength: 100, morale: 100, shield: 0, rallied: false, order: HOLD, path: [], destination: null }
}

function attackTarget(state: BattleState, id: string): BattleUnit | undefined {
  const unit = state.units.find(unit => unit.id === id)
  if (unit) return unit
  const group = looseMountGroup(state, id)
  return group && mountTarget(group)
}

function attackTargetVisible(state: BattleState, target: BattleUnit, viewer: BattleSide, terrain?: BattleTerrain): boolean {
  const group = looseMountGroup(state, target.id)
  return group ? battleMountGroupVisibleTo(state, group, viewer, terrain) : battleUnitVisibleTo(state, target, viewer, terrain)
}

export function battleUnitCanRemount(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  const hasFoot = state.mountRules ? battleUnitMountedFigures(unit) < battleUnitFigureCount(unit) : unit.dismounted
  if (!hasFoot || !landUnitCanDismount(unit.kind) || unit.wallStationId || unit.wallTraversal || unit.wallWalk
    || unit.ladderDeployment || !battleUnitCanReceiveOrders(unit)) return false
  const action = state.pending.find(({ unitId, order }) => unitId === unit.id && !isBattleConfigurationOrder(order))?.order ?? unit.order
  return canFollowOrderMounted(unit.kind, action) && !nearbyMeleeOpponent(state, unit, terrain)
    && (!state.mountRules || (!unit.footPosition || !nearbyMeleeOpponent(state, battleUnitFootCohort(unit)!, terrain))
      && nearbyLooseMounts(state, unit, terrain).length > 0)
}

function canConfigureUnit(state: BattleState, unit: BattleUnit, order: BattleConfigurationOrder, terrain?: BattleTerrain): boolean {
  switch (order.type) {
    case 'formation': return order.formation === 'line' || order.formation === 'column' || order.formation === 'wedge' && battleUnitCanUseWedge(unit)
    case 'pace': return order.pace === 'walk' || order.pace === 'run'
    case 'spacing': return (order.spacing === 'close' || order.spacing === 'loose') && battleUnitCanChangeSpacing(unit)
    case 'dismount': return battleUnitIsMounted(unit) && !unit.wallStationId && !unit.wallTraversal
    case 'remount': return battleUnitCanRemount(state, unit, terrain)
  }
}

function dropWedge(unit: BattleUnit): void {
  if (unit.formation === 'wedge') unit.formation = 'line'
  delete unit.wedgeCharge
  delete unit.wedgeTurningUntil
}

function configureUnit(state: BattleState, unit: BattleUnit, order: BattleConfigurationOrder, terrain?: BattleTerrain): boolean {
  if (!canConfigureUnit(state, unit, order, terrain)) return false
  switch (order.type) {
    case 'formation':
      if (order.formation !== unit.formation) dropWedge(unit)
      unit.formation = order.formation
      break
    case 'pace':
      unit.pace = order.pace
      break
    case 'spacing':
      unit.spacing = order.spacing
      break
    case 'dismount':
      if (state.mountRules) {
        leaveMounts(state, unit, battleUnitMountedFigures(unit), terrain)
        setMountedFigures(state, unit, 0, terrain)
      } else {
        unit.dismounted = true
        dropWedge(unit)
      }
      break
    case 'remount':
      if (state.mountRules) {
        let mounted = battleUnitMountedFigures(unit)
        const total = battleUnitFigureCount(unit)
        for (const group of nearbyLooseMounts(state, unit, terrain)) {
          const boarded = Math.min(group.count, total - mounted)
          group.count -= boarded
          mounted += boarded
          if (mounted === total) break
        }
        setMountedFigures(state, unit, mounted, terrain)
      } else delete unit.dismounted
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

function prepareOrder(state: BattleState, original: BattleUnit, order: BattleOrder, terrain?: BattleTerrain, direct = false): QueuedOrder | null {
  const mount = pendingMountOrder(state, original.id)
  const unit: BattleUnit = mount ? { ...original, mountedFigures: undefined, dismounted: mount.type === 'dismount' ? true : undefined,
    footPosition: undefined } : original
  if (isBattleConfigurationOrder(order)) {
    const allowed = mount && isMountOrder(order) ? mount.type !== order.type : canConfigureUnit(state, unit, order, terrain)
    return allowed ? { unitId: unit.id, order, destination: null, path: [] } : null
  }
  if (unit.wallTraversal || unit.wallWalk) return null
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
      const enemy = attackTarget(state, targetId)
      if (!enemy || enemy.side === unit.side || !isPresent(enemy) || !attackTargetVisible(state, enemy, unit.side, terrain)) return null
      if (unit.kind === 'BAL' && distance(unit.position, enemy.position) < siegeWeaponProfile(unit.kind).minimumRange) return null
      destination = attackDestination(state, unit, enemy)
      if (!inRange(state, unit, enemy, terrain)) {
        if (landUnitIsLobArtillery(unit.kind)) {
          const slot = artilleryAttackSlot(state, unit, enemy, terrain)
          if (!slot) return null
          destination = slot.point
          path = slot.path
          break
        }
        // AI orders can take the direct approach when the entire formation fits on ordinary ground.
        path = direct && segmentCost(state, start, destination, terrain) <= distance(start, destination) * 1.12
          ? [destination] : findBattleRoute(state, start, destination, terrain)
      }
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
      if (post?.wallId && state.wallRoutingFrom !== undefined) {
        const legs = findBattleWallWalk(state, post, target, unit.id)
        if (legs) return { unitId: unit.id, order, destination: target.position, path: [],
          wallWalk: { stationId: target.id, wallId: post.wallId, legs } }
      }
      destination = target.access
      path = findBattleRoute(state, start, destination, terrain)
      break
    }
    case 'build': {
      const quote = constructionQuote(state, unit, order.structure, order.to, terrain)
      if (quote.error) return null
      if (quote.path) ({ destination, path } = quote)
      break
    }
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
      state.logs.push({ type: 'order', tick: state.tick, unitId: unit.id, order: queued.order, destination: null, path: [], ...(queued.ai ? { ai: true } : {}) })
    }
    return
  }
  cancelLadderWork(state, unit)
  if (queued.order.type !== 'attack' || unit.order.type !== 'attack' || queued.order.targetId !== unit.order.targetId) delete unit.wedgeCharge
  unit.order = queued.order
  unit.destination = queued.destination
  unit.path = queued.path
  if (queued.wallWalk) {
    unit.wallWalk = { ...queued.wallWalk, legs: [...queued.wallWalk.legs] }
    delete unit.wallStationId
  }
  unit.blockedTicks = 0
  if (queued.order.type !== 'build') delete unit.construction
  if (queued.groupMove) unit.groupMove = true
  else delete unit.groupMove
  state.logs.push({
    type: 'order', tick: state.tick, unitId: unit.id, order: unit.order,
    destination: queued.destination, path: [...queued.path], ...(internal ? { internal } : {}),
    ...(queued.groupMove ? { groupMove: true } : {}), ...(queued.ai ? { ai: true } : {}),
    ...(queued.wallWalk ? { wallWalk: queued.wallWalk } : {}),
  })
}

function hold(unit: BattleUnit): void {
  unit.order = HOLD
  unit.destination = null
  unit.path = []
  unit.blockedTicks = 0
  delete unit.groupMove
  delete unit.construction
  delete unit.wedgeCharge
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

interface SiegeAssessment {
  tick: number
  terrain?: BattleTerrain
  force: BattleUnit[]
  seen: BattleUnit[]
  guards: Map<string, BattleSiegeEntry>
  patrols: Map<string, BattleUnit>
  exits: BattleSiegeEntry[]
  sortie?: QueuedOrder
}

// A decision frame shares observations, never orders or state, between formations.
const siegeFrames = new WeakMap<BattleState, Partial<Record<BattleSide, SiegeAssessment>>>()

function sortieTactics(state: BattleState) {
  const style = state.spec.aiTemperaments?.defender
  return style === 'aggressive' ? { reach: 56, holdValue: 1 }
    : style === 'cautious' ? { reach: 30, holdValue: 12 } : { reach: 43, holdValue: 6 }
}

function sortieOpposition(target: BattleUnit, exit: BattleSiegeEntry, seen: BattleUnit[]): number {
  let opposition = 0
  for (const enemy of seen) {
    if (enemy.wallStationId || enemy.wallTraversal || !isCombatant(enemy) || siegeEngine(enemy)) continue
    const gap = Math.min(distance(enemy.position, target.position), distance(enemy.position, exit.outside))
    const melee = attackRange(enemy) === MELEE_RANGE
    const weight = enemy === target ? melee ? 0.42 : 0 : melee ? 1 : 0.3
    opposition += Math.max(0, 1 - gap / 27) * weight * enemy.strength * (0.5 + enemy.morale / 100)
  }
  return opposition
}

/** Value a local sortie against the visible defenders of the target and its exit. */
function sortieScore(unit: BattleUnit, target: BattleUnit, opposition: number, travel: number): number {
  const readiness = unit.strength * (0.5 + unit.morale / 100) * (1 - (unit.fatigue ?? 0) / 150)
  if (unit.morale < 32 || readiness < 35) return -Infinity
  const value = siegeEngine(target) ? 39 : attackRange(target) > MELEE_RANGE ? 25 : 4
  const weakness = (100 - target.strength) * 0.48 + Math.max(0, 55 - target.morale) * 0.4
  return value + weakness - travel * 0.4 - opposition * 65 / readiness
}

// Pick one local opportunity from the spare ground troops. Rank the cheap estimates
// first, then confirm the approach actually fits through the selected passage.
function siegeSortie(state: BattleState, pickets: BattleUnit[], seen: BattleUnit[], exits: BattleSiegeEntry[],
  terrain?: BattleTerrain): QueuedOrder | undefined {
  const { reach, holdValue } = sortieTactics(state)
  const available = pickets.filter(u => !nearbyMeleeOpponent(state, u, terrain))
  const targets = seen.filter(enemy => !enemy.commander && !enemy.wallStationId && !enemy.wallTraversal
    && !insideBattleCourt(state, enemy.position))
  const opportunities = []
  for (const exit of exits) {
    const approach = available.map(unit => ({ unit, inward: distance(unit.position, exit.inside) }))
      .filter(({ inward }) => inward <= reach)
    if (!approach.length) continue
    const recess = distance(exit.position, exit.inside)
    for (const target of targets) {
      const outward = distance(exit.position, target.position)
      if (outward > reach) continue
      const opposition = sortieOpposition(target, exit, seen)
      for (const { unit, inward } of approach) {
        const estimate = (inward + outward + recess) * MIN_BATTLE_TRAVEL_COST
        const committed = unit.order.type === 'attack' && unit.order.targetId === target.id ? 8 : 0
        const score = sortieScore(unit, target, opposition, estimate) + committed
        if (score > holdValue) opportunities.push({ unit, target, exit, opposition, score, committed })
      }
    }
  }
  opportunities.sort((a, b) => b.score - a.score || compareBattleIds(a.unit, b.unit)
    || compareBattleIds(a.target, b.target) || compareBattleIds(a.exit, b.exit))
  if (!opportunities.length) return
  const findPassage = battlePassageRoutePlanner(state, terrain)
  let best: QueuedOrder | undefined
  let threshold = holdValue
  for (const { unit, target, exit, opposition, score, committed } of opportunities) {
    // The optimistic path cost is a lower bound. Stop once none can beat the current route.
    if (score <= threshold) break
    const path = findPassage(unit.position, exit, target.position)
    if (!path) continue
    const actual = sortieScore(unit, target, opposition, battlePathCost(state, unit.position, path, terrain)) + committed
    if (actual <= threshold) continue
    threshold = actual
    best = { unitId: unit.id, order: { type: 'attack', targetId: target.id }, destination: target.position, path }
  }
  return best
}

function assessSiege(state: BattleState, side: BattleSide, terrain?: BattleTerrain): SiegeAssessment {
  const frames = siegeFrames.get(state) ?? {}
  const previous = frames[side]
  if (previous?.tick === state.tick && previous.terrain === terrain) return previous
  const force = state.units.filter((unit) => unit.side === side && !unit.commander && isPresent(unit))
  const seen = state.units.filter((unit) => unit.side !== side && isPresent(unit) && battleUnitVisibleTo(state, unit, side, terrain))
  let sortie: QueuedOrder | undefined
  let guards = new Map<string, BattleSiegeEntry>()
  let patrols = new Map<string, BattleUnit>()
  let exits: BattleSiegeEntry[] = []
  if (side === 'defender' && state.spec.siege && !state.courtyardTicks) {
    const center = state.spec.gate!.courtyard
    const troops = force.filter((ally) => !ally.wallStationId && !ally.wallTraversal && isCombatant(ally)
      && ally.order.type !== 'wall' && insideBattleCourt(state, ally.position))
      .sort((a, b) => distance(a.position, center) - distance(b.position, center) || compareBattleIds(a, b))
    const reserve = courtyardReserve(state, troops.length)
    if (state.spec.tacticalRules === 'paced' && state.spec.siege!.walls?.length) {
      const invaders = seen.filter(enemy => !enemy.wallTraversal && !enemy.wallStationId && isCombatant(enemy)
        && insideBattleCourt(state, enemy.position))
      if (invaders.length) patrols = streetDefence(state, troops, invaders, reserve, u => attackRange(u) > MELEE_RANGE,
        (u, enemy) => classBonus(battleUnitCombatKind(u), battleUnitCombatKind(enemy), u.spacing === 'loose'))
    }
    const pickets = troops.slice(reserve)
      .filter((ally) => !patrols.has(ally.id) && attackRange(ally) === MELEE_RANGE && ally.kind !== 'ENG')
    const alreadyOutside = force.some(u => !u.reinforcementArmyId && !u.wallStationId && !u.wallTraversal
      && !insideBattleCourt(state, u.position))
    if (pickets.length || alreadyOutside) {
      const entries = state.spec.siege!.entries.filter(({ kind }) => kind === 'gate')
      for (const section of state.spec.siege!.sections ?? []) {
        if (!battleWallSectionStrength(state, section.id)) entries.push(sectionPassage(state, section))
      }
      exits = entries.filter(entry => !battleGateStrength(state, entry.id) && !insideBattleCourt(state, entry.outside))
      if (pickets.length && !patrols.size && state.spec.siege!.walls?.length && !alreadyOutside) {
        sortie = siegeSortie(state, pickets, seen, exits, terrain)
      }
      guards = assignBreachGuards(state, pickets.filter(u => u.id !== sortie?.unitId), seen, entries)
    }
  }
  frames[side] = { tick: state.tick, terrain, force, seen, guards, patrols, exits, sortie }
  siegeFrames.set(state, frames)
  return frames[side]
}

function freeSiegeSlot(state: BattleState, unit: BattleUnit, point: BattlePoint, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[], separation = 8): boolean {
  if (!formationFits(state, point, terrain) || formationsOverlap(state, unit, point, terrain, unit.side)) return false
  return !state.units.some((ally) => ally.side === unit.side && ally !== unit && isPresent(ally)
    && ally.destination && distance(ally.destination, point) < separation)
    && !planned.some(({ unitId, destination }) => destination && distance(destination, point) < separation
      && state.units.some((ally) => ally.id === unitId && ally.side === unit.side))
}

function guardApproach(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null | undefined {
  const { guards, seen } = assessSiege(state, unit.side, terrain)
  const entry = guards.get(unit.id)
  if (!entry || seen.some((enemy) => insideBattleCourt(state, enemy.position)
    && distance(enemy.position, state.spec.gate!.courtyard) < 28)) return
  const close = seen.filter((enemy) => inRange(state, unit, enemy, terrain, MELEE_RANGE))
    .sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position) || compareBattleIds(a, b))[0]
  if (close) return unit.order.type === 'attack' && unit.order.targetId === close.id
    ? null : prepareOrder(state, unit, { type: 'attack', targetId: close.id }, terrain)
  if (distance(unit.position, entry.inside) <= 8) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  if (unit.order.type === 'move' && distance(unit.order.to, entry.inside) <= 8) return null
  const across = tangent(direction(entry.outside, entry.inside))
  for (const offset of [0, -7, 7]) {
    const to = add(entry.inside, scale(across, offset))
    if (!insideBattleCourt(state, to) || !freeSiegeSlot(state, unit, to, terrain, [])) continue
    const move = prepareOrder(state, unit, { type: 'move', to }, terrain)
    if (move && battlePathCost(state, unit.position, move.path, terrain) < 108) return { ...move, groupMove: true }
  }
}

// Never tell a posted archer to chase an enemy down the stairs. Reassign
// volleys only if the previous mark has gone or another target is more urgent.
function siegeVolley(state: BattleState, unit: BattleUnit, seen: BattleUnit[], terrain?: BattleTerrain): QueuedOrder | null | undefined {
  if (daggerTarget(state, unit, terrain)) return null
  const mark = unit.order.type === 'attack' ? unit.order.targetId : undefined
  let best: BattleUnit | undefined
  let highest = -Infinity
  for (const enemy of seen) {
    const gap = distance(unit.position, enemy.position)
    if (gap > battleUnitAttackRange(state, unit) + 22 || !inRange(state, unit, enemy, terrain)) continue
    const priority = unit.side === 'attacker'
      ? (enemy.wallStationId ? 48 : 0) + (attackRange(enemy) > MELEE_RANGE ? 25 : 0)
      : (enemy.ladderDeployment || enemy.wallTraversal ? 78 : landUnitIsRangedSiege(enemy.kind) ? 66 : siegeEngine(enemy) ? 52 : attackRange(enemy) > MELEE_RANGE ? 38 : 0)
    const score = priority - gap * 0.4 + (enemy.id === mark ? 12 : 0) + (100 - enemy.strength) * 0.1
    if (score > highest) { highest = score; best = enemy }
  }
  if (best) return mark === best.id ? null : prepareOrder(state, unit, { type: 'attack', targetId: best.id }, terrain)
}

function assaultTraffic(force: BattleUnit[], unit: BattleUnit, planned: readonly QueuedOrder[], enginesOnly = false) {
  const assigned = new Map<string, number>()
  for (const ally of force) {
    if (ally === unit || enginesOnly && !siegeEngine(ally)) continue
    const order = planned.find(({ unitId }) => unitId === ally.id)?.order ?? ally.order
    const id = order.type === 'gate' ? order.gateId ?? BATTLE_FRONT_GATE : order.type === 'wall-section' ? order.sectionId : undefined
    if (id) assigned.set(id, (assigned.get(id) ?? 0) + 1)
  }
  return assigned
}

function engineOrder(state: BattleState, unit: BattleUnit, gates: readonly BattleSiegeEntry[], sections: readonly BattleWallSection[],
  terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null {
  const { force, seen } = assessSiege(state, unit.side, terrain)
  const assigned = assaultTraffic(force, unit, planned, true)
  const reload = siegeWeaponProfile(unit.kind)?.reloadTicks ?? CLASH_TICKS
  const targets = rankBombardment(state, unit, gates, sections, seen, assigned, movementSpeed(state, unit),
    gateRange(state, unit), reload / TICKS_PER_SECOND, ({ order }) => {
      const target = order.type === 'gate' ? gateTarget(state, order.gateId) : siegeAttackTarget(state, order)
      return !!target && canHitGate(state, unit, unit.position, target, terrain)
    })
  for (const { order } of targets.slice(0, 5)) {
    const command = prepareOrder(state, unit, order, terrain)
    if (command) return command
  }
  return null
}

function artillerySiegeOrder(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  const gate = state.spec.gate
  if (!gate) return null
  const { force, seen } = assessSiege(state, unit.side, terrain)
  const layer = attackLayer(state, unit.position)
  const layered = Boolean(state.spec.siege?.walls?.length)
  const gates = !layer ? [] : layered ? layerGates(state, layer) : battleSiegeEntries(state).filter(({ kind }) => kind === 'gate')
  const sections = layer ? layerSections(state, layer) : []
  const open = !layer || (!layered && !state.gateStrength) || gates.some(({ id }) => !battleGateStrength(state, id))
    || sections.some(({ id }) => !battleWallSectionStrength(state, id))
  const defender = unit.side === 'defender'
  const volley = state.tick % TICKS_PER_SECOND === 1
  const assigned = new Map<string, number>()
  const destinations: BattlePoint[] = []
  for (const ally of force) {
    if (ally === unit) continue
    const { order, destination } = planned.find(({ unitId }) => unitId === ally.id) ?? ally
    if (destination) destinations.push(destination)
    if (landUnitIsLobArtillery(ally.kind) && order.type === 'attack') assigned.set(order.targetId, (assigned.get(order.targetId) ?? 0) + 1)
  }
  const tactical = planArtilleryFire(state, unit, terrain, {
    friends: force, enemies: seen, assigned, destinations,
    melee: MELEE_RANGE, reach: battleUnitAttackRange(state, unit),
    ready: (position, enemy) => inRange(state, { ...unit, position }, enemy, terrain),
    prepare: (order) => order.type === 'move' && attackLayer(state, order.to) !== layer ? null : prepareOrder(state, unit, order, terrain),
    allowAdvance: false,
    retreatOnly: !volley || !defender && !open,
  })
  if (tactical || defender || !volley) return tactical
  if (unit.order.type === 'move' && unit.path.length && (unit.blockedTicks ?? 0) < TICKS_PER_SECOND) return null
  if (unit.order.type === 'attack' && open && closestTarget(state, unit, terrain)) return null
  if (unit.order.type === 'gate' && battleGateStrength(state, unit.order.gateId) > 0
    || (unit.order.type === 'wall-section' || unit.order.type === 'siege-tower') && siegeAttackStrength(state, unit.order) > 0) return null
  if (!open) return engineOrder(state, unit, gates, sections, terrain, planned)
    ?? (!layered && state.gateStrength > 0 ? prepareOrder(state, unit, { type: 'gate' }, terrain) : null)
  if (layer === 'outer' && state.spec.siege?.walls?.some((wall) => wall.layer === 'inner')) {
    return engineOrder(state, unit, layerGates(state, 'inner'), layerSections(state, 'inner'), terrain, planned)
  }
  return null
}

function screenSiegeTrain(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null | undefined {
  if (siegeEngine(unit) || attackRange(unit) > MELEE_RANGE) return
  const { force, seen } = assessSiege(state, unit.side, terrain)
  const machines = force.filter((ally) => siegeEngine(ally) && attackLayer(state, ally.position) === layer)
  if (!machines.length) return
  const contacts = seen.filter((enemy) => !enemy.wallStationId && !enemy.wallTraversal
    && distance(unit.position, enemy.position) <= 56 && attackLayer(state, enemy.position) === layer
    && machines.some((engine) => distance(engine.position, enemy.position) < (battleUnitIsMounted(enemy) ? 42 : 30)))
    .sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))
  for (const enemy of contacts) {
    if (unit.order.type === 'attack' && unit.order.targetId === enemy.id) return null
    const supports = force.filter((ally) => {
      const order = planned.find(({ unitId }) => unitId === ally.id)?.order ?? ally.order
      return order.type === 'attack' && order.targetId === enemy.id && attackRange(ally) === MELEE_RANGE
    })
    if (supports.length >= 2 && !inRange(state, unit, enemy, terrain)) continue
    const command = prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
    if (command && battlePathCost(state, unit.position, command.path, terrain) < 70) return command
  }
}

// Wait to either side of the projected breach. Keep the centreline free
// for the ram and the first assault wave; later waves use deeper positions.
function stageAssault(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, entry: BattleSiegeEntry,
  terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null {
  const inward = direction(entry.outside, entry.inside)
  const across = tangent(inward)
  const relative = subtract(unit.position, entry.position)
  const lateral = dot(relative, across)
  const depth = -dot(relative, inward)
  const bow = attackRange(unit) > MELEE_RANGE
  const row = battleUnitIsMounted(unit) ? 53 : bow ? 35 : 21
  const clear = Math.abs(lateral) >= 10 && Math.abs(lateral) < 72 && depth >= row - 6 && depth < row + 24
  if (clear || unit.order.type === 'move' && unit.path.length) return null
  const flank = lateral < 0 ? -1 : 1
  const file = Math.min(5, Math.max(0, Math.round((Math.abs(lateral) - 13) / 11)))
  for (const rank of [0, 1, 2]) {
    const base = add(entry.position, scale(inward, -row - rank * 12))
    for (const shift of [0, 1, -1, 2, -2, 3]) {
      if (file + shift < 0) continue
      const to = add(base, scale(across, flank * (13 + (file + shift) * 11)))
      if (distance(unit.position, to) < 6 || insideBattleCourt(state, to, layer)
        || !freeSiegeSlot(state, unit, to, terrain, planned, 9)) continue
      const command = prepareOrder(state, unit, { type: 'move', to }, terrain)
      if (command && battlePathCost(state, unit.position, command.path, terrain) < distance(unit.position, to) * 1.65 + 14)
        return { ...command, groupMove: true }
      break
    }
  }
  return null
}

function assaultWaveOrder(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, gates: BattleSiegeEntry[],
  openings: BattleSiegeEntry[], terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null | undefined {
  const { force } = assessSiege(state, unit.side, terrain)
  const traffic = assaultTraffic(force, unit, planned)
  const nearest = gates[0]
  const lane = gates.find((gate) => battleGateStrength(state, gate.id) && (traffic.get(gate.id) ?? 0) < 2
    && distance(gate.outside, unit.position) <= distance(nearest.outside, unit.position) + 65)
  const machines = force.filter((ally) => siegeEngine(ally) && attackLayer(state, ally.position) === layer)
  const bow = attackRange(unit) > MELEE_RANGE
  const support = bow && force.some((ally) => isCombatant(ally) && attackRange(ally) === MELEE_RANGE
    && attackLayer(state, ally.position) === layer)
  // Prefer specialized equipment. Release the vanguard if the train falls
  // behind or stalls; a cautious commander gives his crews more time.
  const style = state.spec.aiTemperaments?.attacker
  const patience = style === 'aggressive' ? 32 : style === 'cautious' ? 58 : 45
  const wait = state.tick < patience * TICKS_PER_SECOND && machines.some((engine) =>
    distance(engine.position, nearest.position) <= 170 && (engine.blockedTicks ?? 0) < 2 * TICKS_PER_SECOND)
  if (lane && !wait && !support && !openings.length) {
    for (const gate of [lane, ...gates.filter((gate) => gate !== lane && (traffic.get(gate.id) ?? 0) < 2)]) {
      const command = prepareOrder(state, unit, { type: 'gate', gateId: gate.id }, terrain)
      if (command) return command
    }
    return // No gate can be reached. Try the remaining siege options, including ladders.
  }
  const aimed = machines.find((ally) => ally.order.type === 'wall-section' && distance(ally.position, unit.position) <= 68)
  const section = aimed && state.spec.siege?.sections?.find(({ id }) => aimed.order.type === 'wall-section' && id === aimed.order.sectionId)
  const rally = section ? sectionPassage(state, section) : [...openings, nearest]
    .sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position))[0]
  return stageAssault(state, unit, layer, rally, terrain, planned)
}

function siegeSupportOrder(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null | undefined {
  const siege = state.spec.siege
  if (!siege || unit.commander) return
  if (unit.side === 'defender') {
    if (state.courtyardTicks) return
    if (attackRange(unit) > MELEE_RANGE && state.tick % TICKS_PER_SECOND === 1)
      return siegeVolley(state, unit, assessSiege(state, unit.side, terrain).seen, terrain)
    return
  }
  if (state.tick % TICKS_PER_SECOND !== 1) return
  const layer = attackLayer(state, unit.position)
  const { seen } = assessSiege(state, unit.side, terrain)
  const bow = unit.kind === 'B' || unit.kind === 'RB'
  const gates = layer === 'outer' && !siege.walls?.length ? siege.entries.filter((entry) => entry.kind === 'gate')
    : layer ? layerGates(state, layer) : []
  const sections = layer ? layerSections(state, layer) : []
  const open = !layer || gates.some(({ id }) => !battleGateStrength(state, id))
    || sections.some(({ id }) => !battleWallSectionStrength(state, id))
  if (bow || unit.kind === 'BAL' && open) {
    const volley = siegeVolley(state, unit, seen, terrain)
    if (volley !== undefined) return volley
  }
  if (siegeEngine(unit) && !open && unit.order.type === 'hold') {
    const order = engineOrder(state, unit, gates, sections, terrain, planned)
    if (order) return order
  }
  if (!layer) return
  const screen = screenSiegeTrain(state, unit, layer, terrain, planned)
  if (screen !== undefined) return screen
  if (open) return
  const mark = unit.order.type === 'attack' ? unit.order.targetId : undefined
  if (bow && mark && unit.path.length && seen.some((enemy) => enemy.wallStationId && enemy.id === mark)) return null
  if (bow && !unit.path.length) {
    const exposed = seen.filter((other) => other.wallStationId
      && (wallSegment(state, wallPosition(state, other.wallStationId)?.wallId)?.layer ?? 'outer') === layer)
      .sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position) || compareBattleIds(a, b))
    for (const target of exposed.slice(0, 2)) {
      const suppress = prepareOrder(state, unit, { type: 'attack', targetId: target.id }, terrain)
      if (suppress && battlePathCost(state, unit.position, suppress.path, terrain) <= 145) return suppress
    }
  }
  if (!siege.walls?.length && gates.length && !siegeEngine(unit) && unit.order.type !== 'gate') {
    const flank = assaultFlankOrder(state, unit, terrain)
    if (flank) return flank
    gates.sort((a, b) => distance(a.outside, unit.position) - distance(b.outside, unit.position) || compareBattleIds(a, b))
    return assaultWaveOrder(state, unit, layer, gates, [], terrain, planned)
  }
}

// Defenders stay on their side of the rampart: even the closest destination
// in another ring can require a trip outside, or be completely unreachable.
function sameRing(state: BattleState, from: BattlePoint, to: BattlePoint): boolean {
  return insideBattleCourt(state, from, 'inner') === insideBattleCourt(state, to, 'inner')
}

function courtyardReserve(state: BattleState, defenders: number): number {
  const temperament = state.spec.aiTemperaments?.defender
  const parts = temperament === 'cautious' ? 2 : temperament === 'aggressive' ? 4 : 3
  return Math.ceil(defenders / parts)
}

function guardCourtyard(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  const gate = state.spec.gate
  if (gate && state.spec.siege) {
    if (state.tick % TICKS_PER_SECOND !== 1) return null
    const { patrols, seen, exits, sortie } = assessSiege(state, unit.side, terrain)
    if (sortie?.unitId === unit.id && sortie.order.type === 'attack') {
      return unit.order.type === 'attack' && unit.order.targetId === sortie.order.targetId ? null : sortie
    }
    if (state.spec.siege.walls?.length && !insideBattleCourt(state, unit.position) && !unit.reinforcementArmyId) {
      const current = unit.order.type === 'attack' ? unit.order.targetId : undefined
      const target = seen.find(enemy => enemy.id === current && !insideBattleCourt(state, enemy.position))
      if (nearbyMeleeOpponent(state, unit, terrain)) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
      const { reach, holdValue } = sortieTactics(state)
      if (target && !patrols.size && exits.some(exit => distance(unit.position, exit.position) <= reach
        && distance(target.position, exit.position) <= reach
        && sortieScore(unit, target, sortieOpposition(target, exit, seen), distance(unit.position, target.position)) > holdValue)) return null
      if (unit.order.type === 'move' && insideBattleCourt(state, unit.order.to)) return null
      const home = state.spec.units.find(u => u.id === unit.id)?.position
      if (home && insideBattleCourt(state, home)) return prepareOrder(state, unit, { type: 'move', to: home }, terrain)
    }
    const target = patrols.get(unit.id)
    if (target) {
      if (unit.order.type === 'attack' && unit.order.targetId === target.id) return null
      // Never abandon a current melee to chase a more valuable opponent.
      if (nearbyMeleeOpponent(state, unit, terrain)) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
      if (attackRange(unit) > MELEE_RANGE) {
        const shot = siegeVolley(state, unit, seen, terrain)
        if (shot !== undefined) return shot
      }
      const attack = prepareOrder(state, unit, { type: 'attack', targetId: target.id }, terrain, true)
      if (attack && attack.path.every(p => insideBattleCourt(state, p) && sameRing(state, unit.position, p))
        && battlePathCost(state, unit.position, attack.path, terrain) <= distance(unit.position, target.position) * 1.65 + 12) return attack
    }
    if (attackRange(unit) === MELEE_RANGE) {
      const guard = guardApproach(state, unit, terrain)
      if (guard !== undefined) return guard
    }
    if (unit.order.type === 'attack') return prepareOrder(state, unit, HOLD, terrain)
  }
  if (!gate || !hasBreach(state, state.spec.siege && assessSiege(state, unit.side, terrain).seen)) {
    return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  }
  if (distance(unit.position, gate.courtyard) <= COURTYARD_RADIUS + EPSILON) {
    return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  }
  if (!landUnitCanFight(unit.kind) || unit.order.type === 'move' || state.tick % TICKS_PER_SECOND !== 1) return null
  if (!sameRing(state, unit.position, gate.courtyard) && !state.courtyardTicks) {
    return unit.order.type === 'attack' ? prepareOrder(state, unit, HOLD, terrain) : null
  }
  if (!state.courtyardTicks && expandedFortress(state)) {
    const defenders = state.units.filter((other) => other.side === 'defender' && !other.commander && isCombatant(other))
      .sort((a, b) => distance(a.position, gate.courtyard) - distance(b.position, gate.courtyard) || compareBattleIds(a, b))
    if (!defenders.slice(0, courtyardReserve(state, defenders.length)).includes(unit)) return null
  }
  const spots = [...nearbyBattlePoints(gate.courtyard, 8)]
    .filter((point) => distance(point, gate.courtyard) <= COURTYARD_RADIUS + EPSILON && sameRing(state, point, gate.courtyard))
    .sort((a, b) => distance(unit.position, a) - distance(unit.position, b))
  for (const point of spots) {
    if (!freeSiegeSlot(state, unit, point, terrain, [])) continue
    const order = prepareOrder(state, unit, { type: 'move', to: point }, terrain)
    if (order) return order
  }
  return null
}

function hasBreach(state: BattleState, attackers: readonly BattleUnit[] = state.units): boolean {
  return state.gateStrength === 0 || (state.spec.siege?.entries.some(({ id, kind }) => kind === 'gate' && battleGateStrength(state, id) === 0) ?? false)
    || (state.spec.siege?.sections?.some(({ id }) => battleWallSectionStrength(state, id) === 0) ?? false)
    || Boolean(state.spec.siege && attackers.some((unit) => unit.side === 'attacker' && isCombatant(unit) && insideBattleCourt(state, unit.position)))
}

function reservedWallPost(unit: BattleUnit, planned: readonly QueuedOrder[]): string | undefined {
  if (unit.wallStationId) return unit.wallStationId
  if (unit.wallTraversal?.direction === 'up') return unit.wallTraversal.id
  const order = planned.find(({ unitId, order }) => unitId === unit.id && !isBattleConfigurationOrder(order))?.order ?? unit.order
  return order.type === 'wall' ? order.stationId : undefined
}

function penetratedWall(state: BattleState, post: BattleWallPosition, threats: readonly BattleUnit[]): boolean {
  const layer = wallSegment(state, post.wallId)?.layer
  if (!layer) return hasBreach(state, threats)
  // A quiet sector beside a breach has lost its value. Posts with a
  // clear shot or a contested ladder keep firing until the court is lost.
  return !!state.spec.siege?.entries.some(entry => entry.kind === 'gate' && !battleGateStrength(state, entry.id)
    && wallSegment(state, entry.wallId)?.layer === layer && distance(entry.position, post.position) < 40)
    || !!state.spec.siege?.sections?.some(s => !battleWallSectionStrength(state, s.id) && s.wallId === post.wallId)
    || threats.some(enemy => !enemy.wallTraversal && insideBattleCourt(state, enemy.position, layer)
    && (distance(enemy.position, post.access) < 26 || distance(enemy.position, state.spec.gate!.courtyard) < 32))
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
    if (distance(to, post.access) <= EPSILON || !insideBattleCourt(state, to) || !sameRing(state, post.access, to)
      || !freeSiegeSlot(state, unit, to, terrain, planned)) continue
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
  // When the gate was already down on arrival there is no protected
  // staging interval. Keep the outer watch in the streets behind it.
  if (!gate.strength && unit.kind === 'B' && !insideBattleCourt(state, unit.position, 'inner')) return null
  const candidates = siege.wallPositions.filter((post) => !postsInUse.has(post.id) && sameRing(state, unit.position, post.access)
    && !battleWallSectionOpenAt(state, post.wallId, post.position) && (unit.kind === 'B'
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
  for (const { post, shots } of ranked.slice(0, 3)) {
    if (unit.kind === 'B' && !shots && hasBreach(state, threats)) continue
    const command = prepareOrder(state, unit, { type: 'wall', stationId: post.id }, terrain)
    if (command) return command
  }
  return null
}

function assaultFlankOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (state.tick !== 1 || !state.spec.siege || !landUnitCanClimb(battleUnitCombatKind(unit))) return null
  const force = state.units.filter((ally) => ally.side === 'attacker' && !ally.commander && isPresent(ally))
  if (force.length < 6 || !force.some(({ kind }) => kind === 'RAM' || landUnitIsRangedSiege(kind))) return null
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

function climbFlank(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, forced: boolean, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  if (!landUnitCanClimb(battleUnitCombatKind(unit)) || attackRange(unit) > MELEE_RANGE) return null
  const ladders = (state.ladders ?? []).filter(({ entry }) => wallSegment(state, entry.wallId)?.layer === layer)
    .sort((a, b) => distance(a.entry.outside, unit.position) - distance(b.entry.outside, unit.position))
  for (const ladder of ladders) {
    if (ladder.progress < ladder.required || !forced && distance(ladder.entry.outside, unit.position) > 66) continue
    const waiting = state.units.filter((ally) => {
      if (ally.side !== unit.side || !isPresent(ally)) return false
      const order = planned.find(({ unitId }) => unitId === ally.id)?.order ?? ally.order
      return order.type === 'climb' && order.entryId === ladder.id
    })
    if (waiting.length >= 2) continue
    const order = prepareOrder(state, unit, { type: 'climb', entryId: ladder.id }, terrain)
    if (order) return order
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
  to: BattlePoint, planned: readonly QueuedOrder[] | undefined, terrain?: BattleTerrain): boolean {
  if (!insideBattleCourt(state, to, layer) || distance(to, entry.position) < 7) return false
  if (planned) return freeSiegeSlot(state, unit, to, terrain, planned)
  // Automatic gate transitions are physical movement, including in old recordings.
  return formationFits(state, to, terrain) && !formationsOverlap(state, unit, to, terrain)
    && !state.units.some((other) => other !== unit && isPresent(other) && other.destination && distance(other.destination, to) < 8)
}

function passLayerGate(state: BattleState, unit: BattleUnit, entry: BattleSiegeEntry, terrain?: BattleTerrain,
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

function layeredAssaultOrder(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  if (unit.order.type === 'wall-section' || unit.order.type === 'siege-tower'
    || unit.order.type === 'move' && unit.path.length && (siegeEngine(unit)
      || insideBattleCourt(state, unit.order.to, layer) || !hasBreach(state))) return null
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
  if (enemy && (attackRange(unit) > MELEE_RANGE && unit.kind !== 'BAL' || distance(enemy.position, unit.position) <= MELEE_RANGE
    || unit.order.type === 'attack')) return unit.order.type === 'attack' && unit.order.targetId === enemy.id
    ? null : prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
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
  if (opened.length || openGates.length > 1 || openGates.length && state.spec.units.length >= 16) {
    const pass = bestAssaultPassage(state, unit, layer, openGates, opened, terrain, planned)
    if (pass) return pass
  } else for (const entry of openGates) {
    const pass = passLayerGate(state, unit, entry, terrain, planned)
    if (pass) return pass
  }
  if (state.spec.aiTemperaments?.attacker !== 'cautious') {
    const flank = climbFlank(state, unit, layer, false, terrain, planned)
    if (flank) return flank
  }
  if (unit.kind === 'BAL' && sections.length) {
    const order = bombardWall(state, unit, sections, terrain)
    if (order) return order
  }
  if (!siegeEngine(unit) && gates.length) {
    const wave = assaultWaveOrder(state, unit, layer, gates, [...openGates, ...opened], terrain, planned)
    if (wave !== undefined) return wave
  }
  if (landUnitCanAttackGate(battleUnitCombatKind(unit))) for (const gate of gates) {
    const order = prepareOrder(state, unit, { type: 'gate', gateId: gate.id }, terrain)
    if (order) return order
  }
  if (unit.kind !== 'BAL' && landUnitCanAttackWallSection(unit.kind) && sections.length) {
    const order = bombardWall(state, unit, sections, terrain)
    if (order) return order
  }
  return climbFlank(state, unit, layer, true, terrain, planned)
}

function secureLayerCourt(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null {
  if (!landUnitCanFight(unit.kind) || unit.order.type === 'gate' || state.tick % TICKS_PER_SECOND !== 1) return null
  const center = state.spec.gate!.courtyard
  const layer = insideBattleCourt(state, center, 'inner') ? 'inner' : 'outer'
  const onObjective = (point: BattlePoint) => distance(point, center) <= COURTYARD_RADIUS && insideBattleCourt(state, point, layer)
  if (unit.order.type === 'move' && unit.path.length && unit.destination && onObjective(unit.destination)) return null
  if (onObjective(unit.position)) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  const enemy = closestTarget(state, unit, terrain)
  if (enemy && distance(enemy.position, unit.position) <= MELEE_RANGE) return unit.order.type === 'attack' && unit.order.targetId === enemy.id
    ? null : prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
  for (const to of nearbyBattlePoints(center, 8)) {
    if (distance(to, center) > COURTYARD_RADIUS) break
    if (!onObjective(to) || !freeSiegeSlot(state, unit, to, terrain, planned)) continue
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
    && distance(unit.position, enemy.position) <= battleUnitAttackRange(state, enemy) + movementSpeed(state, enemy) * duration)) return null

  const front = direction(unit.position, threat.position)
  const ahead = add(unit.position, scale(front, cavalry ? 11 : 6))
  const flank = scale(tangent(front), 6)
  const sites = cavalry ? [ahead, add(ahead, flank), subtract(ahead, flank)] : [unit.position, ahead, add(ahead, flank), subtract(ahead, flank)]
  for (const to of sites) {
    if (constructionQuote(state, unit, structure, to, terrain, 'work').error) continue
    const order = prepareOrder(state, unit, { type: 'build', structure, to }, terrain)
    if (order) return order
  }
  return null
}

function regroupBeforeAdvance(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  if (state.tick > 5 * TICKS_PER_SECOND || unit.order.type !== 'hold' || attackRange(unit) > MELEE_RANGE || unit.kind === 'ENG') return false
  const peers = state.units.filter((ally) => ally !== unit && ally.side === unit.side && !ally.commander
    && isCombatant(ally) && attackRange(ally) === MELEE_RANGE)
  const supported = peers.some((ally) => distance(unit.position, ally.position) <= 19)
  const following = peers.some((ally) => distance(unit.position, ally.position) <= 48
    && dot(subtract(ally.position, unit.position), state.spec.approach) * (unit.side === 'attacker' ? 1 : -1) < -13)
  return !supported && following && !state.units.some((enemy) => enemy.side !== unit.side && isCombatant(enemy)
    && distance(unit.position, enemy.position) <= Math.max(26, battleUnitAttackRange(state, enemy) + 10)
    && battleUnitVisibleTo(state, enemy, unit.side, terrain))
}

function draftSiegeOrder(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null {
  if (unit.order.type === 'build' || unit.construction || unit.wallTraversal || unit.wallWalk) return null
  if (landUnitIsLobArtillery(unit.kind)) return artillerySiegeOrder(state, unit, terrain, planned)
  if (state.spec.siege?.walls?.length) {
    const reroute = stalledSiegeApproach(state, unit, terrain)
    if (reroute) return reroute
  }
  if (unit.order.type === 'wall' || unit.order.type === 'climb' || unit.order.type === 'deploy-ladder') return null
  if (unit.commander) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  if (state.spec.gate) {
    const choice = siegeSupportOrder(state, unit, terrain, planned)
    if (choice !== undefined) return choice
  }
  if (unit.side === 'defender') {
    if (unit.reinforcementArmyId && (!state.spec.gate || !insideBattleCourt(state, unit.position))) return reliefOrder(state, unit, terrain)
    const wall = defensiveWallOrder(state, unit, terrain, planned)
    if (wall || unit.wallStationId) return wall
    return prepareDefensiveWork(state, unit, terrain) ?? guardCourtyard(state, unit, terrain)
  }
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

function formationsOverlap(state: BattleState, unit: BattleUnit, point: BattlePoint, terrain?: BattleTerrain, viewer?: BattleSide): boolean {
  const radius = formationRadius(state, point, terrain)
  return state.units.some((other) => other.id !== unit.id && !other.wallStationId && isPresent(other)
    && distance(other.position, point) < radius + formationRadius(state, other.position, terrain) - EPSILON
    && (!viewer || battleUnitVisibleTo(state, other, viewer, terrain)))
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

/** Sidestep a jam without sending the whole assault back through the map-wide path search.
 * The detour is an ordinary recorded AI order. It never advances the formation through a
 * wall, changes the selected breach, or overrides a human player's queued movement. */
function stalledSiegeApproach(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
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

function waitingForTraffic(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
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

function movementSpeed(state: BattleState, unit: BattleUnit): number {
  const kind = battleUnitCombatKind(unit)
  const baseSpeed = LAND_UNITS[kind].speed * landWeatherModifiers(state.spec.weather, kind).speed
  if (state.spec.tacticalRules !== 'paced' && unit.pace === undefined && unit.formation === undefined) return baseSpeed
  const pace = unit.routed ? 0.94 : battleUnitPace(unit) === 'run' ? 0.98 : 0.68
  const formation = unit.formation === 'column' ? 1.06 : 1
  return baseSpeed * pace * formation * (1 - 0.0018 * (unit.fatigue ?? 0))
}

function updateFatigue(state: BattleState, unit: BattleUnit, moved: boolean): void {
  const fatigue = unit.fatigue ?? 0
  const running = moved && battleUnitPace(unit) === 'run' && !unit.wallTraversal
  const change = running ? 1.65 * landWeatherModifiers(state.spec.weather, battleUnitCombatKind(unit)).fatigue
    : moved ? -0.3 : unit.order.type === 'hold' ? -1.7 : -0.6
  const next = Math.max(0, Math.min(100, Math.round((fatigue + change / TICKS_PER_SECOND) * 1000) / 1000))
  if (next) unit.fatigue = next
  else delete unit.fatigue
}

const WEDGE_RUN_UP = 12
const WEDGE_OPEN_COST = 1.12

function openWedgeGround(state: BattleState, point: BattlePoint, heading: BattlePoint, terrain?: BattleTerrain): boolean {
  return battleTravelCost(state, point, terrain) <= WEDGE_OPEN_COST && !terrain?.forestAt?.(point)
    && battleWidthClear(state, point, heading, terrain, 4)
}

function buildWedgeCharge(state: BattleState, unit: BattleUnit, heading: BattlePoint, stride: number,
  open: boolean, terrain?: BattleTerrain): void {
  if (!open || unit.order.type !== 'attack' || battleUnitPace(unit) !== 'run' || (unit.fatigue ?? 0) >= 65
    || !openWedgeGround(state, unit.position, heading, terrain)) {
    delete unit.wedgeCharge
    return
  }
  const prior = unit.wedgeCharge
  const connected = prior && state.tick <= prior.tick + 1 && dot(prior.heading, heading) >= 0.9
  unit.wedgeCharge = { distance: (connected ? prior.distance : 0) + stride, tick: state.tick, heading }
}

function bracedSpears(target: BattleUnit, origin: BattlePoint): boolean {
  const kind = battleUnitCombatKind(target)
  return (kind === 'P' || kind === 'RS') && battleUnitSpacing(target) === 'close' && battleUnitPace(target) !== 'run'
    && (target.order.type === 'hold' || target.order.type === 'attack' && !target.path.length)
    && dot(target.facing, direction(target.position, origin)) >= 0.35
}

function spendWedgeCharge(state: BattleState, unit: BattleUnit, target: BattleUnit, terrain?: BattleTerrain): boolean {
  const run = unit.wedgeCharge
  if (!run) return false
  delete unit.wedgeCharge
  const heading = direction(unit.position, target.position)
  return run.distance >= WEDGE_RUN_UP && state.tick - run.tick <= CLASH_TICKS + 1
    && unit.order.type === 'attack' && unit.order.targetId === target.id && dot(run.heading, heading) >= 0.9
    && !bracedSpears(target, unit.position) && !nearStructure(state, unit.position, 'stakes', target.side)
    && !nearStructure(state, target.position, 'stakes', target.side) && !nearStructure(state, target.position, 'earthwork', target.side)
    && openWedgeGround(state, unit.position, heading, terrain) && openWedgeGround(state, target.position, heading, terrain)
}

function wedgeFlankApproach(state: BattleState, unit: BattleUnit, target: BattleUnit, terrain?: BattleTerrain): boolean {
  const heading = direction(unit.position, target.position)
  return battleUnitCanUseWedge(unit) && battleUnitPace(unit) === 'run' && !unit.footPosition && !!unit.path.length
    && dot(target.facing, scale(heading, -1)) < 0.15 && !bracedSpears(target, unit.position)
    && dot(direction(unit.position, unit.path[0]), heading) >= 0.9
    && [unit.position, add(unit.position, scale(heading, distance(unit.position, target.position) * 0.5)), target.position]
      .every(point => openWedgeGround(state, point, heading, terrain) && !nearStructure(state, point, 'stakes', target.side))
}

function travel(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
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

function progressMountedFoot(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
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

function clearLadderLanding(state: BattleState, unit: BattleUnit, entry: BattleSiegeEntry, terrain?: BattleTerrain): void {
  const ahead = add(entry.inside, scale(direction(entry.outside, entry.inside), 9))
  const modern = state.wallRoutingFrom !== undefined
  const insideKeep = insideBattleCourt(state, entry.inside, 'inner')
  const radius = formationRadius(state, unit.position, terrain)
  const limits = modern ? state.units.flatMap(other => {
    if (other === unit || !isPresent(other) || other.wallStationId || wallHeight(state, other) > 1.65) return []
    return [{ position: other.position, clearance: Math.min(distance(unit.position, other.position), radius + formationRadius(state, other.position, terrain)) }]
  }) : []
  for (const point of nearbyBattlePoints(ahead, 7)) {
    if (distance(ahead, point) > (modern ? 16 : 10)) break
    if (distance(entry.inside, point) < 6 || !insideBattleCourt(state, point) || !formationFits(state, point, terrain)
      || formationsOverlap(state, unit, point, terrain) || modern && insideBattleCourt(state, point, 'inner') !== insideKeep) continue
    const order = prepareOrder(state, unit, { type: 'move', to: point }, terrain)
    if (!order || !order.path.every((end, index, path) => footprintLineFits(index ? path[index - 1] : unit.position, end,
      sample => limits.every(({ position, clearance }) => distance(sample, position) >= clearance - EPSILON)))) continue
    setOrder(state, unit, order, true)
    return
  }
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
    if (!fallingBack && traversal.ticks === WALL_CREST && entry.wallId && state.wallRoutingFrom !== undefined) {
      const survivors = Math.ceil(battleUnitFigureLimit(unit) * unit.strength / 100)
      traversal.landingTicks = WALL_CREST + Math.max(0, survivors - 1) * LADDER_FOLLOWER_TICKS
    }
    // The vanguard reaches the crest at the same time. More files take longer to clear the ladder.
    const stride = fallingBack ? -1 : traversal.landingTicks ? WALL_CREST / traversal.landingTicks : 1
    const advance = traversal.ticks + stride
    const next = advance >= WALL_ASSAULT_TICKS - EPSILON ? WALL_ASSAULT_TICKS : Math.max(0, advance)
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
    if (!unit.routed && next === WALL_ASSAULT_TICKS) clearLadderLanding(state, unit, entry, terrain)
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

function recoverWallWalk(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain, avoidWalkers = false): void {
  const walk = unit.wallWalk!
  const wall = wallSegment(state, walk.wallId)
  if (!wall || !battleWallWalkClear(state, unit.position, { point: unit.position, wallId: walk.wallId })) {
    if (wall) {
      const inward = add(unit.position, scale(wall.inward, 5))
      const inner = wall.layer === 'inner' || insideBattleCourt(state, inward, 'inner')
      for (const point of nearbyBattlePoints(inward, 3)) {
        if (!insideBattleCourt(state, point) || insideBattleCourt(state, point, 'inner') !== inner
          || crossesWall(state, unit.position, point) || !formationFits(state, point, terrain)
          || formationsOverlap(state, unit, point, terrain)) continue
        unit.position = point
        break
      }
    }
    delete unit.wallWalk
    hold(unit)
    return
  }
  const from = { position: unit.position, wallId: walk.wallId }
  const order = unit.order
  const target = order.type === 'wall' ? wallPosition(state, order.stationId) : undefined
  const direct = target && findBattleWallWalk(state, from, target, unit.id, avoidWalkers)
  if (target && direct) {
    unit.destination = target.position
    unit.path = []
    unit.wallWalk = { stationId: target.id, wallId: walk.wallId, legs: direct }
    return
  }
  const stairs = (state.spec.siege?.wallPositions ?? []).filter(post => wallPosition(state, post.id))
    .map(post => ({ post, legs: findBattleWallWalk(state, from, post, unit.id, avoidWalkers) }))
    .filter((entry): entry is { post: BattleWallPosition; legs: BattleWallWalkLeg[] } => entry.legs !== null)
    .sort((a, b) => battleWalkLength(unit.position, a.legs) - battleWalkLength(unit.position, b.legs) || compareBattleIds(a.post, b.post))
  const exit = target && stairs.map(entry => ({ ...entry, path: findBattleRoute(state, entry.post.access, target.access, terrain) }))
    .filter(entry => entry.path !== null)
    .sort((a, b) => (battleWalkLength(unit.position, a.legs) + battlePathCost(state, a.post.access, a.path!, terrain))
      - (battleWalkLength(unit.position, b.legs) + battlePathCost(state, b.post.access, b.path!, terrain)) || compareBattleIds(a.post, b.post))[0]
  const safe = exit || stairs[0]
  if (!exit) hold(unit)
  else { unit.path = exit.path!; unit.destination = target!.access }
  unit.wallWalk = { stationId: safe?.post.id ?? walk.stationId, wallId: walk.wallId, legs: safe?.legs ?? [] }
}

function battleWalkLength(start: BattlePoint, legs: BattleWallWalkLeg[]): number {
  return legs.reduce((length, leg, index) => length + distance(index ? legs[index - 1].point : start, leg.point), 0)
}

function advanceWallWalk(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  const walk = unit.wallWalk!
  let stride = movementSpeed(state, unit) * 0.62 / TICKS_PER_SECOND
  while (walk.legs.length && stride > EPSILON) {
    const leg = walk.legs[0]
    if (!battleWallWalkClear(state, unit.position, leg)) { recoverWallWalk(state, unit, terrain); return }
    const length = distance(unit.position, leg.point)
    if (length <= EPSILON) {
      walk.wallId = leg.joiningWallId ?? leg.wallId
      walk.legs.shift()
      continue
    }
    const facing = direction(unit.position, leg.point)
    const next = length <= stride ? leg.point : add(unit.position, scale(facing, stride))
    const obstructed = state.units.some(other => {
      if (other === unit || !isPresent(other) || distance(other.position, next) >= Math.min(3, distance(other.position, unit.position))) return false
      const otherWall = other.wallWalk?.wallId ?? wallPosition(state, other.wallStationId)?.wallId
      return otherWall === walk.wallId || leg.joiningWallId !== undefined && otherWall === leg.joiningWallId
    })
    if (obstructed) {
      unit.blockedTicks = (unit.blockedTicks ?? 0) + 1
      if (unit.blockedTicks >= 2 * TICKS_PER_SECOND) { unit.blockedTicks = 0; recoverWallWalk(state, unit, terrain, true) }
      return
    }
    unit.position = next
    unit.facing = facing
    unit.blockedTicks = 0
    stride -= length
    if (next === leg.point) {
      walk.wallId = leg.joiningWallId ?? leg.wallId
      walk.legs.shift()
    }
  }
  if (walk.legs.length) return
  const post = wallPosition(state, walk.stationId)
  if (!post || distance(unit.position, post.position) > EPSILON) return
  delete unit.wallWalk
  unit.wallStationId = post.id
  unit.facing = direction(post.access, post.position)
  if (!unit.path.length) hold(unit)
}

function progressWallOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  const order = unit.order
  if (order.type !== 'climb' && order.type !== 'wall') return
  const id = order.type === 'climb' ? order.entryId : order.stationId
  const entry = order.type === 'climb' ? assaultLadder(state, id) : undefined
  const post = order.type === 'wall' ? wallPosition(state, id) : undefined
  if (!entry && !post) {
    hold(unit)
    return
  }
  if (unit.path.length) travel(state, unit, terrain)
  const start = entry?.wallId && distance(unit.position, entry.outside) <= 2.4 && !crossesWall(state, unit.position, entry.outside)
    && wallSegmentClear(unit.position, entry.position, terrain) ? unit.position : undefined
  if (unit.path.length && !start) return
  if (post && state.wallRoutingFrom !== undefined && distance(unit.position, post.access) > EPSILON) { hold(unit); return }
  if (state.units.some((other) => other !== unit && isPresent(other) && (other.wallTraversal?.id === id || other.wallStationId === id))) return
  unit.path = []
  unit.wallTraversal = { id, ticks: 0, direction: order.type === 'climb' ? 'assault' : 'up', ...(start ? { start } : {}) }
}

function progressUnit(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  if (unit.formation === 'wedge' && !battleUnitCanUseWedge(unit)) dropWedge(unit)
  if (unit.wallWalk && unit.strength > 0) { advanceWallWalk(state, unit, terrain); return }
  if (unit.wallTraversal && unit.strength > 0) { advanceWallTraversal(state, unit, terrain); return }
  if (unit.routed && unit.strength > 0) {
    if (unit.wallStationId) { unit.wallTraversal = { id: unit.wallStationId, ticks: 0, direction: 'down' }; return }
    if (unit.path.length) travel(state, unit, terrain)
    return
  }
  if (!isPresent(unit)) return
  if (waitingForTraffic(state, unit, terrain)) return
  if (unit.construction) return progressConstruction(state, unit, unit.construction, terrain)
  const order = unit.order
  if (order.type === 'hold') return
  if (order.type === 'build') return progressConstructionOrder(state, unit, order, terrain)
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
  if (order.type === 'gate' && landUnitIsLobArtillery(unit.kind)) {
    const gate = gateTarget(state, order.gateId)
    if (gate && canHitGate(state, unit, unit.position, gate, terrain)) {
      unit.facing = direction(unit.position, gate.position)
      return
    }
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
    const enemy = attackTarget(state, order.targetId)
    if (!enemy || !isPresent(enemy) || (unit.kind === 'BAL' && distance(unit.position, enemy.position) < siegeWeaponProfile(unit.kind).minimumRange)) {
      hold(unit)
      return
    }
    if (!attackTargetVisible(state, enemy, unit.side, terrain)) {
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
    if (landUnitIsLobArtillery(unit.kind)) {
      if (!unit.path.length || (state.tick % TICKS_PER_SECOND === 0 && unit.destination
        && !inRange(state, { ...unit, position: unit.destination }, enemy, terrain))) {
        const slot = artilleryAttackSlot(state, unit, enemy, terrain)
        if (!slot) { hold(unit); return }
        unit.path = slot.path
        unit.destination = slot.point
      }
      travel(state, unit, terrain)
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
    const gap = Math.min(distance(unit.position, enemy.position), enemy.footPosition ? distance(unit.position, enemy.footPosition) : Infinity)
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
  if (!isCombatant(unit) || landUnitIsRangedSiege(unit.kind)) return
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
  const targetId = unit.order.type === 'attack' ? unit.order.targetId : undefined
  if (targetId) {
    const enemy = attackTarget(state, targetId)
    return enemy && enemy.side !== unit.side && attackTargetVisible(state, enemy, unit.side, terrain)
      && inRange(state, unit, enemy, terrain) ? enemy : undefined
  }
  const candidates = state.units.filter((enemy) => enemy.side !== unit.side && inRange(state, unit, enemy, terrain))
  return candidates.sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))[0]
}

function breachContact(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  if (!state.spec.siege?.walls?.length || !isCombatant(unit) || landUnitIsRangedSiege(unit.kind)) return undefined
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
  if (unit.wallStationId || unit.wallTraversal || unit.wallWalk) {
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

function witnessDefeat(state: BattleState, defeated: readonly BattleUnit[], arrowLosses: ReadonlySet<BattleUnit>, terrain?: BattleTerrain): void {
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
    const loss = Math.min(20, sources.reduce((sum, unit) => sum + (unit.commander ? 15 : arrowLosses.has(unit) ? 3 : 6), 0))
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
    if (neighbor.side !== unit.side && unit.wallStationId && attackRange(neighbor) === MELEE_RANGE
      && neighbor.wallTraversal?.contestedBy !== unit.id) continue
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

function clearCollapsedWall(state: BattleState, terrain?: BattleTerrain): void {
  const siege = state.spec.siege
  if (!siege) return
  const collapsedPosts = new Map(siege.wallPositions.filter(({ wallId, position }) =>
    battleWallSectionOpenAt(state, wallId, position)).map((post) => [post.id, post]))
  const collapsedLadders = new Map((state.ladders ?? []).filter(({ entry: { wallId, position } }) =>
    battleWallSectionOpenAt(state, wallId, position)).map((ladder) => [ladder.id, ladder]))
  if (collapsedLadders.size) state.ladders = state.ladders?.filter(({ id }) => !collapsedLadders.has(id))
  for (const unit of state.units) {
    if (unit.wallWalk && (!battleWallWalkClear(state, unit.position, { point: unit.position, wallId: unit.wallWalk.wallId })
      || unit.wallWalk.legs.some((leg, index, legs) => !battleWallWalkClear(state, index ? legs[index - 1].point : unit.position, leg)))) {
      recoverWallWalk(state, unit, terrain)
    }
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

// Only the outward face of an intact parapet shields its watch. A shot
// from the courtyard or an adjacent higher rampart bypasses the cover.
function parapetCover(state: BattleState, target: BattleUnit, source: BattleUnit): number {
  const post = wallPosition(state, target.wallStationId)
  const wall = wallSegment(state, post?.wallId)
  if (!wall || dot(subtract(source.position, wall.from), wall.inward) >= 0) return 1
  const material = state.spec.settlement?.fortifications?.layers?.find(r => r.id === wall.layer)?.material
  return material === 'stone' ? 0.53 : material === 'timber' ? 0.61 : 0.7
}

function holdsPassage(state: BattleState, target: BattleUnit, source: BattleUnit): boolean {
  const siege = state.spec.siege
  if (!siege?.walls?.length || target.side !== 'defender' || target.wallStationId || target.wallTraversal
    || battleUnitSpacing(target) === 'loose' || battleUnitIsMounted(target) || attackRange(target) > MELEE_RANGE) return false
  const atLip = (position: BattlePoint, wallId?: string) => {
    if (distance(position, target.position) > 13 || distance(position, source.position) > 10) return false
    const normal = wallSegment(state, wallId)?.inward
    return normal && dot(subtract(target.position, position), normal) > 0
      && dot(subtract(target.position, source.position), normal) > 1
  }
  return siege.entries.some(e => e.kind === 'gate' && !battleGateStrength(state, e.id) && atLip(e.position, e.wallId))
    || !!siege.sections?.some(s => !battleWallSectionStrength(state, s.id) && atLip(wallSectionMidpoint(s), s.wallId))
}

function recordArtilleryShot(state: BattleState, unit: BattleUnit, kind: LobArtilleryKind, targetId: string,
  targetType: Extract<BattleEvent, { type: 'artillery-shot' }>['targetType'], to: BattlePoint, toElevation: number,
  terrain?: BattleTerrain): number | undefined {
  const { arcHeight, launchHeight, reloadTicks } = siegeWeaponProfile(kind)
  const flightSeconds = Math.max(0.4, Math.min(1.45, distance(unit.position, to) * 0.0095))
  const impactTick = state.artilleryFlightFrom === undefined ? undefined : state.tick + Math.ceil(flightSeconds * TICKS_PER_SECOND)
  unit.nextArtilleryShotTick = state.tick + reloadTicks
  state.logs.push({ type: 'artillery-shot', tick: state.tick, unitId: unit.id, kind, from: unit.position, to,
    fromElevation: battleUnitElevation(state, unit, terrain) + launchHeight, toElevation, arcHeight, targetId, targetType,
    ...(impactTick === undefined ? {} : { impactTick }) })
  return impactTick
}

function recordRangedShot(state: BattleState, unit: BattleUnit, targetId: string, to: BattlePoint, toElevation: number,
  terrain?: BattleTerrain): void {
  const projectile = unit.kind === 'BAL' ? 'bolt' : unit.kind === 'B' || unit.kind === 'RB' ? 'arrow' : undefined
  if (!projectile) return
  state.logs.push({ type: 'ranged-shot', tick: state.tick, unitId: unit.id, targetId, projectile,
    from: unitSightPoint(state, unit), to, fromElevation: battleUnitElevation(state, unit, terrain) + 1.1, toElevation })
}

function artilleryReady(state: BattleState, unit: BattleUnit): boolean {
  return landUnitIsLobArtillery(unit.kind) && isPresent(unit) && (unit.nextArtilleryShotTick ?? CLASH_TICKS) <= state.tick
    && unit.order.type !== 'move' && unit.order.type !== 'back'
}

interface ClashImpact {
  damage: number
  arrowDamage: number
  strongestArrow: number
  contact: boolean
  rear: boolean
  sources: number
  ambush: boolean
  interruptsLadder: boolean
  footDamage?: number
  mountedHorseLosses?: number
  damageSources?: { unit: BattleUnit; damage: number; arrow: boolean }[]
}

function emptyImpact(): ClashImpact {
  return { damage: 0, arrowDamage: 0, strongestArrow: 0, contact: false,
    rear: false, sources: 0, ambush: false, interruptsLadder: false }
}

function arrowPowerAtRange(state: BattleState, unit: BattleUnit, target: BattleUnit, elevation: number): number {
  const maximum = battleRangeAtHeight(battleUnitAttackRange(state, unit), elevation, Boolean(state.spec.siege?.walls?.length))
  const distanceFraction = distance(unit.position, target.position) / maximum
  const falloff = Math.max(0, Math.min(1, (distanceFraction - 0.4) / 0.6))
  return 1 - falloff * 0.42
}

function volleyDamage(impact: ClashImpact): { damage: number; arrows: number } {
  const overlapping = impact.arrowDamage - impact.strongestArrow
  // The leading volley can cover the entire target. More flights overlap its footprint.
  const arrows = impact.strongestArrow + Math.round(24 * overlapping / (24 + overlapping))
  return { damage: impact.damage - impact.arrowDamage + arrows, arrows }
}

function addClashDamage(state: BattleState, impact: ClashImpact, damage: number, unit?: BattleUnit, arrow = false): void {
  impact.damage += damage
  impact.sources++
  if (arrow) {
    impact.arrowDamage += damage
    impact.strongestArrow = Math.max(impact.strongestArrow, damage)
  }
  if (state.trackCombatStats && unit) (impact.damageSources ??= []).push({ unit, damage, arrow })
}

function creditClashLosses(impact: ClashImpact, arrowDamage: number, losses: number, counter: 'kills' | 'enginesDestroyed'): void {
  const sources = impact.damageSources
  if (!sources?.length) return
  if (sources.length === 1) {
    const [{ unit }] = sources
    unit[counter] = (unit[counter] ?? 0) + losses
    return
  }
  const leadingArrow = sources.filter(({ arrow }) => arrow)
    .sort((a, b) => b.damage - a.damage || compareBattleIds(a.unit, b.unit))[0]
  const arrowOverlap = impact.arrowDamage - impact.strongestArrow
  const weightScale = Math.max(1, arrowOverlap)
  const weights = new Map<BattleUnit, number>()
  for (const source of sources) {
    // The leading volley applies in full. Supporting volleys share the
    // reduced contribution used by the damage calculation.
    const weight = source.damage * (source.arrow && source !== leadingArrow ? arrowDamage - impact.strongestArrow : weightScale)
    weights.set(source.unit, (weights.get(source.unit) ?? 0) + weight)
  }
  const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0)
  const shares = [...weights].map(([unit, weight]) => ({
    unit, whole: Math.floor(losses * weight / total), remainder: losses * weight % total,
  }))
  // Whole figures lost to a simultaneous strike go to the largest shares
  // first, with stable IDs breaking ties. Shielded damage and overkill add nothing.
  const remaining = losses - shares.reduce((sum, share) => sum + share.whole, 0)
  shares.sort((a, b) => b.remainder - a.remainder || compareBattleIds(a.unit, b.unit))
  for (const [index, { unit, whole }] of shares.entries()) {
    const credited = whole + Number(index < remaining)
    if (credited) unit[counter] = (unit[counter] ?? 0) + credited
  }
}

function addStoneDamage(state: BattleState, impacts: Map<BattleUnit, ClashImpact>, mountDamage: Map<BattleMountGroup, number>,
  flight: Exclude<ArtilleryImpact, { order: StructureAttackOrder }>, terrain?: BattleTerrain): void {
  const weapon = siegeWeaponProfile(flight.kind)
  const source = state.trackCombatStats && flight.unitId ? state.units.find(({ id }) => id === flight.unitId) : undefined
  for (const victim of state.units) {
    if (victim.side === flight.side || !isPresent(victim)) continue
    const foot = battleUnitFootCohort(victim)
    const exposed = foot && distance(foot.position, flight.position) < distance(unitSightPoint(state, victim), flight.position) ? foot : victim
    const gap = distance(unitSightPoint(state, exposed), flight.position)
    if (gap >= weapon.splashRadius || Math.abs(battleUnitElevation(state, exposed, terrain) - flight.height) > 3) continue
    const direct = victim.id === flight.targetId && gap <= 3
    if (!direct && !hasLineOfSight(state, flight.position, exposed.position, terrain)) continue
    const fraction = direct ? 1 : weapon.splashDamageMultiplier * (1 - 0.65 * gap / weapon.splashRadius)
    const defense = exposed.commander ? BATTLE_COMMANDER_GUARD.defense : LAND_UNITS[battleUnitCombatKind(exposed)].defense
    const earthwork = nearStructure(state, exposed.position, 'earthwork', exposed.side) ? 0.65 : 1
    const spacing = battleUnitSpacing(exposed) === 'loose' ? weapon.looseDamageMultiplier : 1
    const damage = Math.floor((flight.damage * fraction - defense) * earthwork * spacing)
    if (!direct && damage <= 0) continue
    const total = impacts.get(victim) ?? emptyImpact()
    const applied = Math.max(1, damage)
    addClashDamage(state, total, applied, source)
    if (exposed === foot) total.footDamage = (total.footDamage ?? 0) + applied
    total.ambush ||= flight.ambush
    total.interruptsLadder ||= direct
    impacts.set(victim, total)
  }
  for (const group of state.looseMounts ?? []) {
    if (!group.count || group.side === flight.side) continue
    const gap = distance(group.position, flight.position)
    const direct = group.id === flight.targetId && gap <= 3
    if (gap >= weapon.splashRadius || Math.abs(groundElevation(group.position, terrain) - flight.height) > 3
      || !direct && !hasLineOfSight(state, flight.position, group.position, terrain)) continue
    const scale = direct ? 1 : weapon.splashDamageMultiplier * (1 - 0.65 * gap / weapon.splashRadius)
    const damage = Math.floor(flight.damage * scale - LAND_UNITS.R.defense)
    if (damage > 0) mountDamage.set(group, (mountDamage.get(group) ?? 0) + damage)
  }
}

function clash(state: BattleState, terrain: BattleTerrain | undefined, artilleryOnly?: readonly BattleUnit[]): void {
  const impacts = new Map<BattleUnit, ClashImpact>()
  const mountDamage = new Map<BattleMountGroup, number>()
  const falloff = state.spec.rangedRules === 'falloff'
  const firedFromCover = new Set<BattleUnit>()
  const gateDamage = new Map<string, number>()
  const siegeDamage = new Map<string, { order: SiegeAttackOrder; target: GateTarget; damage: number }>()
  const landings = new Map<BattleUnit, BattleUnit>()
  const addStructureDamage = (order: StructureAttackOrder, target: GateTarget, damage: number) => {
    if (order.type === 'gate') {
      gateDamage.set(target.id, (gateDamage.get(target.id) ?? 0) + damage)
      return
    }
    const key = `${order.type}:${target.id}`
    const impact = siegeDamage.get(key)
    if (impact) impact.damage += damage
    else siegeDamage.set(key, { order, target, damage })
  }
  const strikeStructure = (unit: BattleUnit, artillery: LobArtilleryKind | undefined,
    order: StructureAttackOrder, target: GateTarget, damage: number) => {
    const aim = structureAim(unit.position, target)
    const elevation = groundElevation(aim, terrain) + (target.strikeHeight ?? 1.3)
    if (artillery) {
      const tick = recordArtilleryShot(state, unit, artillery, target.id, order.type, aim, elevation, terrain)
      if (tick !== undefined) {
        (state.artilleryFlights ??= []).push({ tick, order, damage })
        return
      }
    } else recordRangedShot(state, unit, target.id, aim, elevation, terrain)
    addStructureDamage(order, target, damage)
  }
  if (state.artilleryFlights?.some(({ tick }) => tick <= state.tick)) {
    state.artilleryFlights = state.artilleryFlights.filter((flight) => {
      if (flight.tick > state.tick) return true
      if ('order' in flight) {
        const { order } = flight
        const target = order.type === 'gate' ? gateTarget(state, order.gateId) : siegeAttackTarget(state, order)
        const strength = order.type === 'gate' ? battleGateStrength(state, order.gateId) : siegeAttackStrength(state, order)
        if (target && strength > 0) addStructureDamage(order, target, flight.damage)
      } else addStoneDamage(state, impacts, mountDamage, flight, terrain)
      return false
    })
    if (!state.artilleryFlights.length) delete state.artilleryFlights
  }
  for (const climber of artilleryOnly ? [] : state.units) {
    const guardId = climber.wallTraversal?.contestedBy
    if (!guardId || !isPresent(climber)) continue
    const guard = state.units.find((unit) => unit.id === guardId && isPresent(unit) && unit.wallStationId && !unit.wallTraversal)
    if (guard) {
      landings.set(climber, guard)
      landings.set(guard, climber)
    }
  }
  const fighters = (artilleryOnly ?? state.units).flatMap(parent => {
    const foot = battleUnitFootCohort(parent)
    if (!foot) return [{ unit: parent, parent, share: 1 }]
    const mountedShare = battleUnitMountedFigures(parent) / battleUnitFigureCount(parent)
    return [{ unit: { ...parent, footPosition: undefined }, parent, share: mountedShare }, { unit: foot, parent, share: 1 - mountedShare }]
  })
  for (const { unit, parent, share } of fighters) {
    if (!isPresent(unit)) continue
    const artillery = landUnitIsLobArtillery(unit.kind) ? unit.kind : undefined
    if (artillery && !artilleryReady(state, unit)) continue
    const opponent = landings.get(unit)
    if (opponent) {
      const total = impacts.get(opponent) ?? emptyImpact()
      addClashDamage(state, total, parapetDamage(unit, opponent), unit)
      total.contact = true
      total.interruptsLadder = true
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
        strikeStructure(unit, artillery, unit.order, gate, siegeStrike(unit.kind, true))
      }
      continue
    }
    if (unit.order.type === 'wall-section' || unit.order.type === 'siege-tower') {
      const { order } = unit
      const target = siegeAttackTarget(state, order)
      if (target && siegeAttackStrength(state, order) > 0 && canHitGate(state, unit, unit.position, target, terrain)) {
        const damage = order.type === 'siege-tower' ? siegeWeaponProfile(unit.kind)?.towerDamage ?? siegeStrike(unit.kind, false)
          : siegeStrike(unit.kind, false)
        strikeStructure(unit, artillery, order, target, damage)
      }
      continue
    }
    if (!isCombatant(unit) || unit.order.type === 'move' && !breach || unit.order.type === 'back' || unit.order.type === 'build' || unit.order.type === 'deploy-ladder'
      || (unit.order.type === 'climb' || unit.order.type === 'wall') && !unit.wallTraversal) continue
    const trackedTarget = dagger ?? breach ?? targetInRange(state, unit, terrain)
    if (!trackedTarget) continue
    const footTarget = battleUnitFootCohort(trackedTarget)
    const range = dagger ? MELEE_RANGE : undefined
    const target = footTarget && inRangeFromPosition(state, unit, footTarget, terrain, range)
      && (distance(unit.position, footTarget.position) < distance(unit.position, trackedTarget.position)
        || !inRangeFromPosition(state, unit, trackedTarget, terrain, range)) ? footTarget : trackedTarget
    const herd = looseMountGroup(state, target.id)
    const weapon = artillery ? siegeWeaponProfile(artillery) : undefined
    const rear = !weapon && dot(target.facing, subtract(unit.position, target.position)) < -EPSILON
    const ranged = !dagger && attackRange(unit) > MELEE_RANGE
    const kind = battleUnitCombatKind(unit)
    const arrow = falloff && ranged && (kind === 'B' || kind === 'RB')
    const targetKind = battleUnitCombatKind(target)
    const wedgeImpact = !ranged && unit.formation === 'wedge' && battleUnitCanUseWedge(unit) && !herd
      && spendWedgeCharge(state, parent, target, terrain)
    const base = ranged ? LAND_UNITS[kind].attack : meleeAttack(unit)
    const wooded = !!terrain?.forestAt?.(unit.position)
    const cavalry = battleUnitIsMounted(unit)
    const woodedCavalry = cavalry && (wooded || terrain?.forestAt?.(target.position))
    const stakes = cavalry && !ranged && (nearStructure(state, unit.position, 'stakes', target.side)
      || nearStructure(state, target.position, 'stakes', target.side))
    const ambush = unit.ambushReady === true && wooded
    const elevation = battleUnitElevation(state, unit, terrain) - battleUnitElevation(state, target, terrain)
    const highGround = ranged ? Math.max(0.7, Math.min(1.3, 1 + elevation * 0.1)) : 1
    const shotPower = arrow ? arrowPowerAtRange(state, unit, target, elevation) : 1
    const looseMelee = !ranged && battleUnitSpacing(unit) === 'loose'
    const conditions = landWeatherModifiers(state.spec.weather, kind)
    const power = (base + classBonus(kind, targetKind, looseMelee) + (rear ? 2 : 0) + (ambush ? 4 : 0))
      * (woodedCavalry ? 0.68 : 1) * (stakes ? 0.65 : 1) * highGround * combatReadiness(unit) * (looseMelee ? 0.82 : 1)
      * (ranged ? conditions.ranged * shotPower : conditions.melee)
    const strike = Math.floor(power * (100 + unit.strength) / 200)
    const addImpact = (victim: BattleUnit, fraction = 1, recipient = victim) => {
      const defense = victim.commander ? BATTLE_COMMANDER_GUARD.defense : LAND_UNITS[battleUnitCombatKind(victim)].defense
      const earthworkCover = ranged && nearStructure(state, victim.position, 'earthwork', victim.side) ? 0.65 : 1
      const wallCover = !weapon && ranged && victim.wallStationId && elevation <= -1.5 ? parapetCover(state, victim, unit)
        : !ranged && !rear && holdsPassage(state, victim, unit) ? 0.72 : 1
      const dispersedCover = ranged && battleUnitSpacing(victim) === 'loose' ? (weapon?.looseDamageMultiplier ?? 0.7) : 1
      const cover = earthworkCover * wallCover * dispersedCover
      const damage = Math.floor((strike * fraction - defense) * cover * share)
      if ((fraction < 1 || share < 1) && damage <= 0) return
      const total = impacts.get(recipient) ?? emptyImpact()
      const arrowExposure = ranged && (kind === 'B' || kind === 'RB') && victim.formation === 'wedge' && battleUnitCanUseWedge(victim)
      const applied = Math.max(1, Math.round(damage * (wedgeImpact ? 1.2 : arrowExposure ? 1.15 : 1)))
      total.interruptsLadder ||= !ranged || (fraction === 1 && landUnitIsRangedSiege(unit.kind))
      addClashDamage(state, total, applied, parent, arrow)
      if (victim !== recipient) total.footDamage = (total.footDamage ?? 0) + applied
      if (state.mountRules && !ranged && (kind === 'P' || kind === 'RS') && battleUnitMountedFigures(victim)) {
        total.mountedHorseLosses = (total.mountedHorseLosses ?? 0) + Math.max(1, Math.floor(applied / 6))
      }
      total.contact ||= !ranged
      total.rear ||= rear && !arrow
      total.ambush ||= ambush
      impacts.set(recipient, total)
    }
    if (!artillery || state.artilleryFlightFrom === undefined) {
      if (herd) mountDamage.set(herd, (mountDamage.get(herd) ?? 0) + Math.max(1, Math.floor((strike - LAND_UNITS.R.defense) * share)))
      else addImpact(target, 1, trackedTarget)
    }
    if (ranged && !artillery) recordRangedShot(state, unit, target.id, unitSightPoint(state, target), battleUnitElevation(state, target, terrain) + 1, terrain)
    if (artillery && weapon) {
      const impactHeight = battleUnitElevation(state, target, terrain)
      const position = unitSightPoint(state, target)
      const tick = recordArtilleryShot(state, unit, artillery, target.id, 'unit', position, impactHeight + 1, terrain)
      if (tick !== undefined) {
        (state.artilleryFlights ??= []).push({ tick, kind: artillery, side: unit.side, targetId: target.id,
          position, height: impactHeight, damage: strike, ambush, ...(state.trackCombatStats ? { unitId: unit.id } : {}) })
      } else {
        // Early recordings resolved hits immediately and retain their original casualties.
        for (const neighbor of state.units) {
          if (neighbor === trackedTarget || neighbor.side === unit.side || !isPresent(neighbor)) continue
          const gap = distance(neighbor.position, target.position)
          if (gap >= weapon.splashRadius || Math.abs(battleUnitElevation(state, neighbor, terrain) - impactHeight) > 3
            || !hasLineOfSight(state, target.position, neighbor.position, terrain)) continue
          addImpact(neighbor, weapon.splashDamageMultiplier * (1 - 0.65 * gap / weapon.splashRadius))
        }
      }
    }
    if (wooded) firedFromCover.add(parent)
  }
  for (const [group, damage] of mountDamage) {
    const lost = Math.min(group.count, Math.max(1, Math.floor(damage * 0.4)))
    group.count -= lost
    group.fallen = (group.fallen ?? 0) + lost
  }
  for (const unit of firedFromCover) {
    delete unit.ambushReady
    unit.revealedUntil = state.tick + WOODLAND_REVEAL_TICKS
  }
  const pressure = new Map<BattleUnit, number>()
  if (state.spec.moraleRules) {
    for (const [unit, impact] of impacts) {
      if ((!falloff || impact.contact) && impact.damage > unit.shield && isCombatant(unit)) pressure.set(unit, localMoralePressure(state, unit, terrain))
    }
  }
  const defeated: BattleUnit[] = []
  const arrowLosses = new Set<BattleUnit>()
  for (const [unit, impact] of impacts) {
    const volley = volleyDamage(impact)
    const damage = Math.min(unit.strength, Math.max(0, volley.damage - unit.shield))
    const riders = state.mountRules ? battleUnitMountedFigures(unit) : 0
    const horsesLost = impact.mountedHorseLosses ?? 0
    unit.shield = Math.max(0, unit.shield - volley.damage)
    if (!damage) {
      if (riders && horsesLost) {
        addMountGroup(state, unit, unit.position, 0, Math.min(riders, horsesLost))
        setMountedFigures(state, unit, riders - horsesLost, terrain)
      }
      continue
    }
    if (unit.construction) hold(unit)
    unit.strength -= damage
    const casualties = recordBattleLoss(state, unit, damage, battleUnitFigureLimit(unit), wallHeight(state, unit), battleUnitIsMounted(unit))
    if (riders && (unit.mountedFigures !== undefined || horsesLost)) {
      const total = battleUnitFigureCount(unit) + casualties
      const footShare = (impact.footDamage ?? 0) / impact.damage
      const proportionalLosses = Math.round(casualties * (1 - footShare))
      const riderLosses = Math.min(riders, Math.max(casualties - (total - riders), proportionalLosses))
      addMountGroup(state, unit, unit.position, 0, Math.min(riders - riderLosses, horsesLost))
      setMountedFigures(state, unit, riders - riderLosses - horsesLost, terrain)
    }
    if (state.trackCombatStats && casualties) {
      unit.losses = (unit.losses ?? 0) + casualties
      const equipment = !unit.commander && landUnitIsHeavyEngine(unit.kind)
      creditClashLosses(impact, volley.arrows, casualties, equipment ? 'enginesDestroyed' : 'kills')
    }
    const outnumbered = pressure.get(unit) ?? 0
    const arrowsOnly = volley.arrows === volley.damage
    const positional = (impact.rear ? 4 : 0) + (impact.sources > 1 && !arrowsOnly ? 2 : 0)
    const cohesion = unit.commander ? 0 : unitExperience(unit.battles).rank.cohesion
    const arrowCasualties = damage * volley.arrows / volley.damage
    const depleted = Math.min(arrowCasualties, Math.max(0, 35 - unit.strength))
    const casualtyShock = (damage - arrowCasualties) * 0.75 + arrowCasualties * 0.4 + depleted * 0.55
    const loss = Math.ceil(casualtyShock) + Math.max(0, positional - cohesion) + (impact.ambush ? 4 : 0) + outnumbered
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
    if (state.spec.moraleRules && landUnitCanFight(unit.kind) && (routed || unit.strength === 0)) {
      defeated.push(unit)
      if (arrowsOnly) arrowLosses.add(unit)
    }
  }
  witnessDefeat(state, defeated.sort(compareBattleIds), arrowLosses, terrain)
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
  if (wallCollapsed) clearCollapsedWall(state, terrain)
}

function finish(state: BattleState, winner: BattleSide, reason: BattleEndReason): void {
  state.result = {
    id: state.spec.id,
    winner,
    reason,
    tick: state.tick,
    units: Object.fromEntries(state.units.map(({ id, strength }) => [id, strength])),
    ...(state.trackCombatStats ? { unitStats: Object.fromEntries(state.units.map((unit) => [unit.id, {
      kills: unit.kills ?? 0, losses: unit.losses ?? 0, routed: Boolean(unit.routed || unit.strength > 0 && unit.morale <= 0),
      ...(unit.enginesDestroyed ? { enginesDestroyed: unit.enginesDestroyed } : {}),
    }])) } : {}),
  }
  state.logs.push({ type: 'result', tick: state.tick, winner, reason })
  state.pending = []
  delete state.artilleryFlights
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
      && (!state.spec.siege || !unit.wallStationId && !unit.wallTraversal && !unit.wallWalk && insideBattleCourt(state, unit.position, protectedCourt ? 'inner' : 'outer'))
    state.courtyardTicks = !waitingDefender && attackers.some(inCourtyard) && !defenders.some(inCourtyard) ? state.courtyardTicks + 1 : 0
    if (state.courtyardTicks >= COURTYARD_TICKS) return finish(state, 'attacker', 'courtyard')
  }
  if (state.tick >= tickLimit) finish(state, 'defender', 'timeout')
}

export function withdrawBattleSide(state: BattleState, side: BattleSide): void {
  if (!state.result) finish(state, opposite(side), 'withdrawal')
}

export function stepBattle(state: BattleState, terrain?: BattleTerrain, aiSides: readonly BattleSide[] = ['defender'],
  { replay = false, trafficRulesFrom, artilleryFlightFrom, wallRoutingFrom, fieldPlanEvents }: {
    replay?: boolean; trafficRulesFrom?: number; artilleryFlightFrom?: number; wallRoutingFrom?: number;
    fieldPlanEvents?: readonly BattleFieldPlanEvent[];
  } = {}): BattleState {
  if (state.result) return state
  state.tick++
  if (state.trafficRulesFrom === undefined && (!replay || trafficRulesFrom === state.tick)) state.trafficRulesFrom = state.tick
  if (state.artilleryFlightFrom === undefined && (!replay || artilleryFlightFrom === state.tick)) state.artilleryFlightFrom = state.tick
  if (state.wallRoutingFrom === undefined && state.spec.siege?.walls?.length && (!replay || wallRoutingFrom === state.tick)) state.wallRoutingFrom = state.tick
  arriveReinforcements(state, terrain)
  if (replay && fieldPlanEvents) for (const event of fieldPlanEvents) recordBattleFieldPlan(state, event)
  const queued = state.pending.filter((order) => {
    const unit = state.units.find(({ id }) => id === order.unitId)
    if (!unit) return false
    // Live AI commands are drafted below. A recorded AI command is accepted only during replay.
    return replay ? Boolean(unit.allied) === Boolean(order.ai) : !unit.allied && !order.ai
  })
  state.pending = []
  const botOrders: QueuedOrder[] = []
  const manual = new Set(queued.filter(({ order }) => !isBattleConfigurationOrder(order)).map(({ unitId }) => unitId))
  const controlled = (unit: BattleUnit) => isPresent(unit) && (unit.allied || aiSides.includes(unit.side)) && !manual.has(unit.id)
  // A relief army arriving outside a siege fights as a field force until the
  // besiegers are inside. Don't send an entire wing after the closest soldier.
  const siege = state.spec.kind === 'assault'
  const relief = !replay && siege && state.tick % 5 === 1 && !state.courtyardTicks
    && state.units.some(u => u.side === 'defender' && u.reinforcementArmyId && isCombatant(u) && !insideBattleCourt(state, u.position))
    && state.units.some(u => u.side === 'attacker' && !u.commander && isCombatant(u)
      && !insideBattleCourt(state, u.position) && battleUnitVisibleTo(state, u, 'defender', terrain))
  const field = !replay && (!siege || relief) && state.tick % 5 === 1
    ? fieldCommand(state, terrain, {
        ticks: TICKS_PER_SECOND, melee: MELEE_RANGE, mounted: battleUnitIsMounted,
        speed: (unit, pace) => movementSpeed(state, { ...unit, pace }),
        active: relief ? u => isCombatant(u) && !u.wallTraversal && !u.wallStationId && !insideBattleCourt(state, u.position) : isCombatant,
        kind: battleUnitCombatKind, range: u => battleUnitAttackRange(state, u), visible: battleUnitVisibleTo, inRange, controlled,
        canSpace: battleUnitCanChangeSpacing, classBonus, prepare: prepareOrder, build: prepareDefensiveWork, wedgeFlankApproach,
        regroup: regroupBeforeAdvance, covered: inWoodlandCover,
      }) : undefined
  if (!replay && state.tick % 5 === 1) for (const unit of state.units) {
    if (!controlled(unit)) continue
    const outside = relief && unit.reinforcementArmyId && unit.side === 'defender'
      && !unit.wallStationId && !unit.wallTraversal && !insideBattleCourt(state, unit.position)
    const order = field && (!siege || outside) ? field(unit)
      : draftSiegeOrder(state, unit, terrain, unit.side === 'defender' && queued.length ? [...queued, ...botOrders] : botOrders)
    if (order) botOrders.push(unit.allied ? { ...order, ai: true } : order)
  }
  for (const order of [...queued, ...botOrders]) {
    const unit = state.units.find(({ id }) => id === order.unitId)
    if (!unit || !isPresent(unit)) continue
    if (order.order.type === 'build') {
      if (order.path.length) {
        if (constructionQuote(state, unit, order.order.structure, order.order.to, terrain, 'site').error) continue
      } else if (!beginConstruction(state, unit, order.order, terrain)) continue
    }
    setOrder(state, unit, order, false, terrain)
  }
  for (const unit of [...state.units].sort(compareBattleIds)) {
    const start = unit.position
    progressUnit(state, unit, terrain)
    progressMountedFoot(state, unit, terrain)
    if (isPresent(unit) && (unit.pace === 'run' || unit.fatigue)) updateFatigue(state, unit, distance(start, unit.position) > EPSILON)
  }
  for (const unit of state.units) if (isPresent(unit)) stopAtContact(state, unit, terrain)
  prepareWoodlandAmbushes(state, terrain)
  if (state.tick % CLASH_TICKS === 0) clash(state, terrain)
  else {
    const aim = state.tick >= CLASH_TICKS && state.tick % ARTILLERY_AIM_TICKS === 0
    const ready = aim ? state.units.filter((unit) => artilleryReady(state, unit)) : []
    if (ready.length || state.artilleryFlights?.some(({ tick }) => tick <= state.tick)) clash(state, terrain, ready)
  }
  checkOutcome(state)
  return state
}

export function autoResolveBattle(spec: BattleSpec, terrain?: BattleTerrain): BattleState {
  const state = createBattle(spec)
  while (!state.result) stepBattle(state, terrain, ['attacker', 'defender'])
  return state
}
