import { attackLayer } from './battle-fortifications'
import type { BattleState, BattleTerrain, BattleUnit, QueuedOrder } from './battle-model'
import {
  add, BATTLE_FRONT_GATE, battlePathCost, compareBattleIds, distance, insideBattleCourt, scale, tangent,
} from './battle-navigation'
import { prepareOrder } from './battle-orders'
import { COURTYARD_RADIUS, EPSILON, TICKS_PER_SECOND } from './battle-rules'
import { defensiveWallOrder, guardCourtyard, prepareDefensiveWork, reliefOrder } from './battle-siege-defence'
import {
  artillerySiegeOrder, assaultFlankOrder, layeredAssaultOrder, secureLayerCourt, siegeSupportOrder,
} from './battle-siege-offence'
import { breachOrder, expandedFortress, hasBreach, stalledSiegeApproach } from './battle-siege-passage'
import { landUnitIsLobArtillery } from './battle-siege-weapons'
import { battleUnitVisibleTo, inRange } from './battle-targeting'
import { battleUnitCombatKind, HOLD, isPresent, landUnitCanAttackGate, landUnitCanFight } from './battle-units'

export function draftSiegeOrder(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null {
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
