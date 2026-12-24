import type { BattleFallenBatch } from './battle-fallen'
import type { BattleFieldPlan, BattleFieldPlanEvent } from './battle-field-coordination'
import type { BATTLE_CONSTRUCTIONS } from './battle-rules'
import type { LobArtilleryKind } from './battle-siege-weapons'
import type { LAND_UNITS } from './battle-units'
import type { BattleWallWalkLeg } from './battle-wall-walk'
import type { BattleWeather } from './battle-weather'
import type { RealmCityDamage } from './realm-tax'
import type { SettlementPlan } from './settlement-plan'

export type BattlePoint = readonly [number, number]

export type BattleSide = 'attacker' | 'defender'

export type BattleAITemperament = 'aggressive' | 'balanced' | 'cautious'

export type LandUnitKind = keyof typeof LAND_UNITS

export type BattleStructureKind = keyof typeof BATTLE_CONSTRUCTIONS

export type BattleFormation = 'line' | 'column' | 'wedge'

export type BattlePace = 'walk' | 'run'

export type BattleSpacing = 'close' | 'loose'

export type BattleMountOrder = { type: 'dismount' } | { type: 'remount' }

export type BattleConfigurationOrder =
  | { type: 'formation'; formation: BattleFormation }
  | { type: 'pace'; pace: BattlePace }
  | { type: 'spacing'; spacing: BattleSpacing }
  | BattleMountOrder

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

export type SiegeAttackOrder = Extract<BattleOrder, { type: 'wall-section' | 'siege-tower' }>
export type StructureAttackOrder = SiegeAttackOrder | Extract<BattleOrder, { type: 'gate' }>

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

export interface QueuedOrder {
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

export type ArtilleryImpact = { tick: number; damage: number } & (
  { order: StructureAttackOrder }
  | { kind: LobArtilleryKind; side: BattleSide; targetId: string; position: BattlePoint; height: number; ambush: boolean; unitId?: string }
)
