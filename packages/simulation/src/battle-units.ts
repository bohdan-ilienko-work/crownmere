import type {
  BattleConfigurationOrder, BattleFormation, BattleMountOrder, BattleOrder, BattlePace, BattleSide,
  BattleSpacing, BattleSpec, BattleUnit, BattleUnitSpec, LandUnitKind,
} from './battle-model'
import { direction, scale } from './battle-navigation'
import { BATTLE_ENGINEER_SUPPLIES } from './battle-rules'
import { landUnitIsHeavyEngine } from './battle-siege-weapons'
import { unitExperience } from './unit-experience'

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

export function landUnitCanClimb(kind: LandUnitKind): boolean {
  return landUnitCanUseWall(kind) || kind === 'ENG'
}

export function landUnitCanUseWall(kind: LandUnitKind): boolean {
  return kind === 'M' || kind === 'B' || kind === 'L' || kind === 'H' || kind === 'P'
}

export function isMountOrder(order: BattleOrder): order is BattleMountOrder {
  return order.type === 'dismount' || order.type === 'remount'
}

export function isBattleConfigurationOrder(order: BattleOrder): order is BattleConfigurationOrder {
  return order.type === 'formation' || order.type === 'pace' || order.type === 'spacing' || isMountOrder(order)
}

export const HOLD: BattleOrder = { type: 'hold' }

export function opposite(side: BattleSide): BattleSide {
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

export const isPresent = battleUnitCanAct

export function isCombatant(unit: BattleUnit): boolean {
  return landUnitCanFight(unit.kind) && isPresent(unit)
}

export function setupUnit(spec: BattleSpec, unit: BattleUnitSpec): BattleUnit {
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

export function battleUnitFootCohort(unit: BattleUnit): BattleUnit | undefined {
  return unit.footPosition && { ...unit, mountedFigures: 0, dismounted: true, position: unit.footPosition, facing: unit.footFacing ?? unit.facing,
    formation: unit.formation === 'wedge' ? 'line' : unit.formation, footPosition: undefined, footFacing: undefined, footTrail: undefined,
    wedgeCharge: undefined, wedgeTurningUntil: undefined }
}

export function dropWedge(unit: BattleUnit): void {
  if (unit.formation === 'wedge') unit.formation = 'line'
  delete unit.wedgeCharge
  delete unit.wedgeTurningUntil
}

export function hold(unit: BattleUnit): void {
  unit.order = HOLD
  unit.destination = null
  unit.path = []
  unit.blockedTicks = 0
  delete unit.groupMove
  delete unit.construction
  delete unit.wedgeCharge
}
