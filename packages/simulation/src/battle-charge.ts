import { nearStructure } from './battle-engineering'
import type { BattlePoint, BattleState, BattleTerrain, BattleUnit } from './battle-model'
import { add, battleTravelCost, battleWidthClear, direction, distance, dot, scale } from './battle-navigation'
import { CLASH_TICKS } from './battle-rules'
import { battleUnitCanUseWedge, battleUnitCombatKind, battleUnitPace, battleUnitSpacing } from './battle-units'

const WEDGE_RUN_UP = 12

export const WEDGE_OPEN_COST = 1.12

function openWedgeGround(state: BattleState, point: BattlePoint, heading: BattlePoint, terrain?: BattleTerrain): boolean {
  return battleTravelCost(state, point, terrain) <= WEDGE_OPEN_COST && !terrain?.forestAt?.(point)
    && battleWidthClear(state, point, heading, terrain, 4)
}

export function buildWedgeCharge(state: BattleState, unit: BattleUnit, heading: BattlePoint, stride: number,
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

export function spendWedgeCharge(state: BattleState, unit: BattleUnit, target: BattleUnit, terrain?: BattleTerrain): boolean {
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

export function wedgeFlankApproach(state: BattleState, unit: BattleUnit, target: BattleUnit, terrain?: BattleTerrain): boolean {
  const heading = direction(unit.position, target.position)
  return battleUnitCanUseWedge(unit) && battleUnitPace(unit) === 'run' && !unit.footPosition && !!unit.path.length
    && dot(target.facing, scale(heading, -1)) < 0.15 && !bracedSpears(target, unit.position)
    && dot(direction(unit.position, unit.path[0]), heading) >= 0.9
    && [unit.position, add(unit.position, scale(heading, distance(unit.position, target.position) * 0.5)), target.position]
      .every(point => openWedgeGround(state, point, heading, terrain) && !nearStructure(state, point, 'stakes', target.side))
}
