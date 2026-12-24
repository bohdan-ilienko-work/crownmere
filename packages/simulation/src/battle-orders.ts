import { constructionQuote, ladderSite, ladderStaging } from './battle-engineering'
import { formationFits, formationRadius, formationsOverlap } from './battle-formation-placement'
import {
  assaultLadder, attackLayer, cancelLadderWork, gateTarget, sectionPassage, siegeAttackStrength,
  siegeAttackTarget, wallPosition, wallSegment, wallSegmentClear,
} from './battle-fortifications'
import type {
  BattleConfigurationOrder, BattleMountOrder, BattleOrder, BattlePoint, BattleState, BattleTerrain,
  BattleUnit, QueuedOrder,
} from './battle-model'
import {
  battleUnitCanRemount, canFollowOrderMounted, leaveMounts, nearbyLooseMounts, setMountedFigures,
} from './battle-mounts'
import {
  add, battleGateStrength, battlePathCost, battleTravelCost, battleWallSectionStrength, compareBattleIds,
  crossesWall, direction, distance, findBattlePassageRoute, findBattleRoute, insideBattleCourt, scale,
  segmentCost,
} from './battle-navigation'
import { nearbyBattlePoints } from './battle-placement'
import { EPSILON } from './battle-rules'
import { artilleryAttackSlot, attackDestination, gateSlot } from './battle-siege-position'
import { landUnitIsLobArtillery, siegeWeaponProfile } from './battle-siege-weapons'
import { attackTarget, attackTargetVisible, canHitGate, inRange } from './battle-targeting'
import {
  battleUnitCanChangeSpacing, battleUnitCanReceiveOrders, battleUnitCanUseWedge, battleUnitCombatKind,
  battleUnitFigureCount, battleUnitIsMounted, battleUnitMountedFigures, dropWedge, isBattleConfigurationOrder,
  isMountOrder, isPresent, landUnitCanAttackGate, landUnitCanAttackWallSection, landUnitCanClimb,
  landUnitCanFight, landUnitCanUseWall,
} from './battle-units'
import { findBattleWallWalk } from './battle-wall-walk'

function canConfigureUnit(state: BattleState, unit: BattleUnit, order: BattleConfigurationOrder, terrain?: BattleTerrain): boolean {
  switch (order.type) {
    case 'formation': return order.formation === 'line' || order.formation === 'column' || order.formation === 'wedge' && battleUnitCanUseWedge(unit)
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

export function prepareOrder(state: BattleState, original: BattleUnit, order: BattleOrder, terrain?: BattleTerrain, direct = false): QueuedOrder | null {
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

export function setOrder(state: BattleState, unit: BattleUnit, queued: QueuedOrder, internal = false, terrain?: BattleTerrain): void {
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
