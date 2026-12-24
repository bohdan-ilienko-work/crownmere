import { parapetResolve } from './battle-damage'
import { LADDER_WORK, ladderSite } from './battle-engineering'
import { formationFits, formationRadius, formationsOverlap } from './battle-formation-placement'
import {
  assaultLadder, battleWallGuardAt, existingLadderAt, ladderEngineer, wallHeight, wallPosition, wallSegment,
  wallSegmentClear,
} from './battle-fortifications'
import type {
  BattlePoint, BattleSiegeEntry, BattleState, BattleTerrain, BattleUnit, BattleWallPosition,
} from './battle-model'
import { movementSpeed, travel } from './battle-movement'
import {
  add, battlePathCost, battleWallSectionOpenAt, compareBattleIds, crossesWall, direction, distance,
  findBattleRoute, insideBattleCourt, scale, subtract,
} from './battle-navigation'
import { prepareOrder, setOrder } from './battle-orders'
import { footprintLineFits, nearbyBattlePoints } from './battle-placement'
import { EPSILON, TICKS_PER_SECOND, WALL_ASSAULT_TICKS, WALL_CREST, WALL_STAIRS_TICKS } from './battle-rules'
import { battleUnitFigureLimit, hold, isPresent } from './battle-units'
import { battleWallWalkClear, findBattleWallWalk } from './battle-wall-walk'
import type { BattleWallWalkLeg } from './battle-wall-walk'

const LADDER_FOLLOWER_TICKS = 3

const WALL_EXCHANGES = 3

export function progressLadderOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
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

export function advanceWallTraversal(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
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

export function advanceWallWalk(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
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

export function progressWallOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): void {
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

export function resolveLanding(state: BattleState, climber: BattleUnit, guard: BattleUnit, terrain?: BattleTerrain): void {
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

export function clearCollapsedWall(state: BattleState, terrain?: BattleTerrain): void {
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
