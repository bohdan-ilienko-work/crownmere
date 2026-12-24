import { beginConstruction, constructionQuote, progressConstruction, threatenedWorkSite } from './battle-engineering'
import { gateTarget, siegeAttackStrength, siegeAttackTarget } from './battle-fortifications'
import type { BattleOrder, BattleState, BattleTerrain, BattleUnit } from './battle-model'
import { travel, waitingForTraffic } from './battle-movement'
import { battleGateStrength, direction, distance, dot, findBattleRoute, subtract } from './battle-navigation'
import { setOrder } from './battle-orders'
import { EPSILON, MELEE_RANGE, TICKS_PER_SECOND } from './battle-rules'
import { breachOrder, parkSiegeVehicle } from './battle-siege-passage'
import { artilleryAttackSlot, attackDestination } from './battle-siege-position'
import { landUnitIsLobArtillery, siegeWeaponProfile } from './battle-siege-weapons'
import {
  attackTarget, attackTargetVisible, breachContact, canHitGate, closestTarget, inRange,
} from './battle-targeting'
import { battleUnitCanUseWedge, dropWedge, hold, isPresent } from './battle-units'
import { advanceWallTraversal, advanceWallWalk, progressLadderOrder, progressWallOrder } from './battle-wall-traversal'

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

export function progressUnit(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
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

export function stopAtContact(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
  if (unit.wallTraversal || unit.wallStationId || (unit.order.type !== 'move' && unit.order.type !== 'back') || !unit.path.length) return
  const heading = direction(unit.position, unit.path[0])
  const enemyAhead = state.units.some((enemy) => enemy.side !== unit.side && inRange(state, unit, enemy, terrain, MELEE_RANGE)
    && dot(subtract(enemy.position, unit.position), heading) > 0)
  if (enemyAhead) hold(unit)
}
