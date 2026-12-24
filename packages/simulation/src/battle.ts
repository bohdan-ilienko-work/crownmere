import { wedgeFlankApproach } from './battle-charge'
import { artilleryReady, clash } from './battle-clash'
import { classBonus } from './battle-damage'
import { beginConstruction, constructionQuote } from './battle-engineering'
import { fieldCommand } from './battle-field-ai'
import { recordBattleFieldPlan } from './battle-field-coordination'
import type { BattleFieldPlanEvent } from './battle-field-coordination'
import type { BattleSide, BattleSpec, BattleState, BattleTerrain, BattleUnit, QueuedOrder } from './battle-model'
import { movementSpeed, progressMountedFoot, updateFatigue } from './battle-movement'
import { compareBattleIds, distance, insideBattleCourt } from './battle-navigation'
import { prepareOrder, setOrder } from './battle-orders'
import { checkOutcome } from './battle-outcome'
import { CLASH_TICKS, EPSILON, MELEE_RANGE, TICKS_PER_SECOND } from './battle-rules'
import { arriveReinforcements, createBattle } from './battle-setup'
import { prepareDefensiveWork, regroupBeforeAdvance } from './battle-siege-defence'
import { draftSiegeOrder } from './battle-siege-tactics'
import {
  battleUnitAttackRange, battleUnitVisibleTo, inRange, inWoodlandCover, prepareWoodlandAmbushes,
} from './battle-targeting'
import { progressUnit, stopAtContact } from './battle-unit-progress'
import {
  battleUnitCanChangeSpacing, battleUnitCombatKind, battleUnitIsMounted, isBattleConfigurationOrder,
  isCombatant, isPresent,
} from './battle-units'

export { BATTLE_FRONT_GATE, battleGateStrength } from './battle-navigation'
export { battleWallSectionOpenAt, battleWallSectionStrength } from './battle-navigation'
export type {
  BattleAITemperament, BattleConfigurationOrder, BattleConstruction, BattleEndReason, BattleEvent,
  BattleFormation, BattleLadder, BattleLadderQuote, BattleMountGroup, BattleOrder, BattlePace, BattlePoint,
  BattleReinforcement, BattleResult, BattleSide, BattleSiegeEntry, BattleSiegeSpec, BattleSiegeTower,
  BattleSpacing, BattleSpec, BattleState, BattleStructure, BattleStructureKind, BattleTerrain, BattleUnit,
  BattleUnitSpec, BattleUnitStatistics, BattleWall, BattleWallLayer, BattleWallPosition, BattleWallSection,
  BattleWallSegment, BattleWallTraversal, BattleWallWalk, LandUnitKind,
} from './battle-model'
export {
  BATTLE_CONSTRUCTIONS, BATTLE_ENGINEER_SUPPLIES, BATTLE_TICK_MS, COURTYARD_RADIUS, PACED_BATTLE_TICKS,
} from './battle-rules'
export {
  BATTLE_COMMANDER_GUARD, battleUnitCanAct, battleUnitCanChangeSpacing, battleUnitCanReceiveOrders,
  battleUnitCanUseWedge, battleUnitCombatKind, battleUnitFigureCount, battleUnitFigureLimit,
  battleUnitFootCohort, battleUnitFormation, battleUnitIsMounted, battleUnitMountedFigures, battleUnitPace,
  battleUnitSpacing, isBattleConfigurationOrder, LAND_UNITS, landUnitCanAttackGate,
  landUnitCanAttackWallSection, landUnitCanClimb, landUnitCanDismount, landUnitCanFight, landUnitCanUseWall,
  landUnitIsCavalry,
} from './battle-units'
export {
  battleSiegeEntries, battleSiegeTowerStrength, battleWallClimbProgress, battleWallGuardAt,
  battleWallPostCovers,
} from './battle-fortifications'
export {
  battleArcherInMelee, battleBaseAttackRange, battleMountGroupVisibleTo, battleRangeAtHeight,
  battleUnitAttackRange, battleUnitElevation, battleUnitMeleeOpponent, battleUnitVisibleTo,
  battleWeaponStructureRange,
} from './battle-targeting'
export { createBattle, deployBattleUnit, deployBattleWallUnit, resetBattleDeployment } from './battle-setup'
export { battleDurationTicks, withdrawBattleSide } from './battle-outcome'
export { battleConstructionQuote, battleLadderQuote } from './battle-engineering'
export { battleUnitCanRemount } from './battle-mounts'
export { canIssueBattleOrder, configureBattleDeployment, issueBattleOrder, issueGroupBattleMove } from './battle-orders'
export { BATTLE_TRAFFIC_PASS_DISTANCE, BATTLE_TRAFFIC_YIELD_TICKS } from './battle-movement'

const ARTILLERY_AIM_TICKS = 4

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
