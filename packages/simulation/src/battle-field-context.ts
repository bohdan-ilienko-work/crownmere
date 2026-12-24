import type { BattleAITemperament, BattleOrder, BattlePoint, BattleSide, BattleState, BattleTerrain, BattleUnit,
  LandUnitKind } from './battle-model'
import type { BattleFieldPlan } from './battle-field-coordination'
import type { Crossing } from './battle-field-crossing'
import { add, distance, dot, scale, subtract } from './battle-navigation'

export type Command = BattleState['pending'][number]
type UnitRule<Result> = (unit: BattleUnit) => Result
type SituationRule<Result> = (state: BattleState, unit: BattleUnit, terrain?: BattleTerrain) => Result

// The simulator supplies the actual combat and visibility rules, including dismounted profiles.
export interface FieldRules {
  ticks: number
  melee: number
  active: UnitRule<boolean>
  controlled: UnitRule<boolean>
  mounted: UnitRule<boolean>
  speed(unit: BattleUnit, pace: 'walk' | 'run'): number
  canSpace: UnitRule<boolean>
  range: UnitRule<number>
  kind: UnitRule<LandUnitKind>
  visible(state: BattleState, unit: BattleUnit, side: BattleSide, terrain?: BattleTerrain): boolean
  inRange(state: BattleState, unit: BattleUnit, enemy: BattleUnit, terrain?: BattleTerrain, range?: number): boolean
  classBonus(kind: LandUnitKind, enemy: LandUnitKind, loose?: boolean): number
  prepare(state: BattleState, unit: BattleUnit, order: BattleOrder, terrain?: BattleTerrain, direct?: boolean): Command | null
  build: SituationRule<Command | null>
  regroup: SituationRule<boolean>
  covered: SituationRule<boolean>
  wedgeFlankApproach(state: BattleState, unit: BattleUnit, target: BattleUnit, terrain?: BattleTerrain): boolean
}

export interface Front {
  style: BattleAITemperament
  forward: BattlePoint
  friends: BattleUnit[]
  enemies: BattleUnit[]
  support: BattleUnit[]
  pressure: Map<BattleUnit, number>
  assigned: Map<string, number>
  artilleryAssigned: Map<string, number>
  destinations: BattlePoint[]
  plan?: BattleFieldPlan
  crossing?: Crossing
  vanguard?: number
  scout?: BattleUnit
  released?: string[]
}

export interface Mark {
  enemy: BattleUnit
  gap: number
  score: number
  ready: boolean
  intercept: boolean
}

export function gapToLeg(point: BattlePoint, a: BattlePoint, b: BattlePoint): number {
  const d = subtract(b, a)
  const t = Math.max(0, Math.min(1, dot(subtract(point, a), d) / (dot(d, d) || 1)))
  return distance(point, add(a, scale(d, t)))
}

export function nearest(units: readonly BattleUnit[], at: BattlePoint): number {
  let gap = Infinity
  for (const other of units) gap = Math.min(gap, distance(other.position, at))
  return gap
}
