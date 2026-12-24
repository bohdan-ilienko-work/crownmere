import type {
  BattleMountGroup, BattleOrder, BattlePoint, BattleState, BattleTerrain, BattleUnit, LandUnitKind,
} from './battle-model'
import {
  add, compareBattleIds, crossesWall, distance, findBattleRoute, scale, segmentCost, tangent,
} from './battle-navigation'
import { nearbyMeleeOpponent } from './battle-targeting'
import {
  battleUnitCanReceiveOrders, battleUnitFigureCount, battleUnitFootCohort, battleUnitMountedFigures,
  dropWedge, hold, isBattleConfigurationOrder, landUnitCanAttackGate, landUnitCanDismount,
} from './battle-units'

export function canFollowOrderMounted(kind: LandUnitKind, order: BattleOrder): boolean {
  return order.type !== 'wall' && order.type !== 'climb' && order.type !== 'deploy-ladder'
    && (order.type !== 'gate' || landUnitCanAttackGate(kind))
}

export function setMountedFigures(state: BattleState, unit: BattleUnit, count: number, terrain?: BattleTerrain): void {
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

export function addMountGroup(state: BattleState, unit: BattleUnit, position: BattlePoint, count: number, fallen = 0): void {
  if (!count && !fallen) return
  const groups = state.looseMounts ??= []
  const baseId = `${unit.id}:mounts:${state.tick}`
  let suffix = 0
  let id = baseId
  while (groups.some(group => group.id === id) || state.units.some(unit => unit.id === id)) id = `${baseId}:${++suffix}`
  groups.push({ id, unitId: unit.id, side: unit.side, faction: unit.faction, position, facing: unit.facing,
    count, initialCount: count + fallen, ...(fallen ? { fallen } : {}) })
}

export function leaveMounts(state: BattleState, unit: BattleUnit, count: number, terrain?: BattleTerrain): void {
  const candidates = [scale(unit.facing, -4.5), scale(tangent(unit.facing), -4.5), scale(tangent(unit.facing), 4.5)]
  const position = candidates.map(offset => add(unit.position, offset)).find(point =>
    Number.isFinite(segmentCost(state, unit.position, point, terrain, 1.1))) ?? unit.position
  addMountGroup(state, unit, position, count)
}

const REMOUNT_REACH = 7

export function nearbyLooseMounts(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleMountGroup[] {
  const position = unit.footPosition ?? unit.position
  return (state.looseMounts ?? []).filter(group => group.count > 0 && group.unitId === unit.id && group.side === unit.side
    && distance(position, group.position) <= REMOUNT_REACH
    && (!unit.footPosition || distance(unit.position, group.position) <= REMOUNT_REACH
      && !crossesWall(state, unit.position, group.position))
    && Number.isFinite(segmentCost(state, position, group.position, terrain, 0)))
    .sort((a, b) => distance(position, a.position) - distance(position, b.position) || compareBattleIds(a, b))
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
