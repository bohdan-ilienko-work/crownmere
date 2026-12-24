import { constructionQuote } from './battle-engineering'
import { battleWallGuardAt, battleWallPostCovers, wallPosition, wallSegment } from './battle-fortifications'
import type {
  BattleSiegeEntry, BattleState, BattleTerrain, BattleUnit, BattleWallPosition, QueuedOrder,
} from './battle-model'
import { movementSpeed } from './battle-movement'
import {
  add, battleGateStrength, battlePathCost, battleWallSectionOpenAt, battleWallSectionStrength,
  compareBattleIds, crossesWall, direction, distance, dot, insideBattleCourt, scale, subtract, tangent,
} from './battle-navigation'
import { prepareOrder } from './battle-orders'
import { nearbyBattlePoints } from './battle-placement'
import {
  BATTLE_CONSTRUCTIONS, BATTLE_ENGINEER_SUPPLIES, COURTYARD_RADIUS, EPSILON, MELEE_RANGE, TICKS_PER_SECOND,
} from './battle-rules'
import {
  assessSiege, courtyardReserve, sameRing, siegeVolley, sortieOpposition, sortieScore, sortieTactics,
} from './battle-siege-assessment'
import { expandedFortress, hasBreach } from './battle-siege-passage'
import { freeSiegeSlot } from './battle-siege-position'
import {
  attackRange, battleUnitAttackRange, battleUnitVisibleTo, closestTarget, hasLineOfSight, inRange,
  nearbyMeleeOpponent,
} from './battle-targeting'
import {
  battleUnitCombatKind, battleUnitIsMounted, HOLD, isBattleConfigurationOrder, isCombatant, isPresent,
  landUnitCanClimb, landUnitCanFight, landUnitCanUseWall,
} from './battle-units'

function guardApproach(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null | undefined {
  const { guards, seen } = assessSiege(state, unit.side, terrain)
  const entry = guards.get(unit.id)
  if (!entry || seen.some((enemy) => insideBattleCourt(state, enemy.position)
    && distance(enemy.position, state.spec.gate!.courtyard) < 28)) return
  const close = seen.filter((enemy) => inRange(state, unit, enemy, terrain, MELEE_RANGE))
    .sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position) || compareBattleIds(a, b))[0]
  if (close) return unit.order.type === 'attack' && unit.order.targetId === close.id
    ? null : prepareOrder(state, unit, { type: 'attack', targetId: close.id }, terrain)
  if (distance(unit.position, entry.inside) <= 8) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  if (unit.order.type === 'move' && distance(unit.order.to, entry.inside) <= 8) return null
  const across = tangent(direction(entry.outside, entry.inside))
  for (const offset of [0, -7, 7]) {
    const to = add(entry.inside, scale(across, offset))
    if (!insideBattleCourt(state, to) || !freeSiegeSlot(state, unit, to, terrain, [])) continue
    const move = prepareOrder(state, unit, { type: 'move', to }, terrain)
    if (move && battlePathCost(state, unit.position, move.path, terrain) < 108) return { ...move, groupMove: true }
  }
}

export function guardCourtyard(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  const gate = state.spec.gate
  if (gate && state.spec.siege) {
    if (state.tick % TICKS_PER_SECOND !== 1) return null
    const { patrols, seen, exits, sortie } = assessSiege(state, unit.side, terrain)
    if (sortie?.unitId === unit.id && sortie.order.type === 'attack') {
      return unit.order.type === 'attack' && unit.order.targetId === sortie.order.targetId ? null : sortie
    }
    if (state.spec.siege.walls?.length && !insideBattleCourt(state, unit.position) && !unit.reinforcementArmyId) {
      const current = unit.order.type === 'attack' ? unit.order.targetId : undefined
      const target = seen.find(enemy => enemy.id === current && !insideBattleCourt(state, enemy.position))
      if (nearbyMeleeOpponent(state, unit, terrain)) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
      const { reach, holdValue } = sortieTactics(state)
      if (target && !patrols.size && exits.some(exit => distance(unit.position, exit.position) <= reach
        && distance(target.position, exit.position) <= reach
        && sortieScore(unit, target, sortieOpposition(target, exit, seen), distance(unit.position, target.position)) > holdValue)) return null
      if (unit.order.type === 'move' && insideBattleCourt(state, unit.order.to)) return null
      const home = state.spec.units.find(u => u.id === unit.id)?.position
      if (home && insideBattleCourt(state, home)) return prepareOrder(state, unit, { type: 'move', to: home }, terrain)
    }
    const target = patrols.get(unit.id)
    if (target) {
      if (unit.order.type === 'attack' && unit.order.targetId === target.id) return null
      // Never abandon a current melee to chase a more valuable opponent.
      if (nearbyMeleeOpponent(state, unit, terrain)) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
      if (attackRange(unit) > MELEE_RANGE) {
        const shot = siegeVolley(state, unit, seen, terrain)
        if (shot !== undefined) return shot
      }
      const attack = prepareOrder(state, unit, { type: 'attack', targetId: target.id }, terrain, true)
      if (attack && attack.path.every(p => insideBattleCourt(state, p) && sameRing(state, unit.position, p))
        && battlePathCost(state, unit.position, attack.path, terrain) <= distance(unit.position, target.position) * 1.65 + 12) return attack
    }
    if (attackRange(unit) === MELEE_RANGE) {
      const guard = guardApproach(state, unit, terrain)
      if (guard !== undefined) return guard
    }
    if (unit.order.type === 'attack') return prepareOrder(state, unit, HOLD, terrain)
  }
  if (!gate || !hasBreach(state, state.spec.siege && assessSiege(state, unit.side, terrain).seen)) {
    return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  }
  if (distance(unit.position, gate.courtyard) <= COURTYARD_RADIUS + EPSILON) {
    return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  }
  if (!landUnitCanFight(unit.kind) || unit.order.type === 'move' || state.tick % TICKS_PER_SECOND !== 1) return null
  if (!sameRing(state, unit.position, gate.courtyard) && !state.courtyardTicks) {
    return unit.order.type === 'attack' ? prepareOrder(state, unit, HOLD, terrain) : null
  }
  if (!state.courtyardTicks && expandedFortress(state)) {
    const defenders = state.units.filter((other) => other.side === 'defender' && !other.commander && isCombatant(other))
      .sort((a, b) => distance(a.position, gate.courtyard) - distance(b.position, gate.courtyard) || compareBattleIds(a, b))
    if (!defenders.slice(0, courtyardReserve(state, defenders.length)).includes(unit)) return null
  }
  const spots = [...nearbyBattlePoints(gate.courtyard, 8)]
    .filter((point) => distance(point, gate.courtyard) <= COURTYARD_RADIUS + EPSILON && sameRing(state, point, gate.courtyard))
    .sort((a, b) => distance(unit.position, a) - distance(unit.position, b))
  for (const point of spots) {
    if (!freeSiegeSlot(state, unit, point, terrain, [])) continue
    const order = prepareOrder(state, unit, { type: 'move', to: point }, terrain)
    if (order) return order
  }
  return null
}

function reservedWallPost(unit: BattleUnit, planned: readonly QueuedOrder[]): string | undefined {
  if (unit.wallStationId) return unit.wallStationId
  if (unit.wallTraversal?.direction === 'up') return unit.wallTraversal.id
  const order = planned.find(({ unitId, order }) => unitId === unit.id && !isBattleConfigurationOrder(order))?.order ?? unit.order
  return order.type === 'wall' ? order.stationId : undefined
}

function penetratedWall(state: BattleState, post: BattleWallPosition, threats: readonly BattleUnit[]): boolean {
  const layer = wallSegment(state, post.wallId)?.layer
  if (!layer) return hasBreach(state, threats)
  // A quiet sector beside a breach has lost its value. Posts with a
  // clear shot or a contested ladder keep firing until the court is lost.
  return !!state.spec.siege?.entries.some(entry => entry.kind === 'gate' && !battleGateStrength(state, entry.id)
    && wallSegment(state, entry.wallId)?.layer === layer && distance(entry.position, post.position) < 40)
    || !!state.spec.siege?.sections?.some(s => !battleWallSectionStrength(state, s.id) && s.wallId === post.wallId)
    || threats.some(enemy => !enemy.wallTraversal && insideBattleCourt(state, enemy.position, layer)
    && (distance(enemy.position, post.access) < 26 || distance(enemy.position, state.spec.gate!.courtyard) < 32))
}

function threatenedWallLadders(state: BattleState, threats: readonly BattleUnit[]): BattleSiegeEntry[] {
  const ladders = state.spec.siege?.walls?.length ? (state.ladders ?? []).map(({ entry }) => entry)
    : state.spec.siege?.entries.filter(({ kind }) => kind === 'ladder') ?? []
  return ladders.filter((entry) => threats.some((enemy) => {
    if (!landUnitCanClimb(battleUnitCombatKind(enemy)) || enemy.commander) return false
    if (enemy.ladderDeployment?.ladderId === entry.id || enemy.wallTraversal?.id === entry.id
      || enemy.order.type === 'climb' && enemy.order.entryId === entry.id) return true
    return distance(enemy.position, entry.outside) <= 22 && !crossesWall(state, enemy.position, entry.outside)
  }))
}

function leaveDefensiveWall(state: BattleState, unit: BattleUnit, post: BattleWallPosition, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  const center = state.spec.gate!.courtyard
  const layer = insideBattleCourt(state, center, 'inner') ? 'inner' : 'outer'
  const fallback = add(post.access, scale(direction(post.position, post.access), 9))
  const sites = [...nearbyBattlePoints(center, 8)].filter((point) => distance(point, center) <= COURTYARD_RADIUS
    && insideBattleCourt(state, point, layer))
  sites.push(fallback, ...[...nearbyBattlePoints(post.access, 8)].slice(1, 7))
  for (const to of sites) {
    if (distance(to, post.access) <= EPSILON || !insideBattleCourt(state, to) || !sameRing(state, post.access, to)
      || !freeSiegeSlot(state, unit, to, terrain, planned)) continue
    const command = prepareOrder(state, unit, { type: 'move', to }, terrain)
    if (command?.path.length) return { ...command, groupMove: true }
  }
  return null
}

export function defensiveWallOrder(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  const siege = state.spec.siege
  const gate = state.spec.gate
  if (!siege?.wallPositions.length || !gate || !landUnitCanUseWall(battleUnitCombatKind(unit)) || state.tick % TICKS_PER_SECOND !== 1
    || unit.order.type !== 'hold') return null
  const threats = state.units.filter((enemy) => enemy.side === 'attacker' && isPresent(enemy)
    && battleUnitVisibleTo(state, enemy, unit.side, terrain))
  const ladders = threatenedWallLadders(state, threats)
  const current = wallPosition(state, unit.wallStationId)
  if (current) {
    if (threats.some(({ wallTraversal }) => wallTraversal?.contestedBy === unit.id)) return null
    if (!state.courtyardTicks && (!penetratedWall(state, current, threats) || closestTarget(state, unit, terrain)
      || ladders.some((entry) => battleWallPostCovers(state, current, entry)))) return null
    return leaveDefensiveWall(state, unit, current, terrain, planned)
  }

  if (!insideBattleCourt(state, unit.position) || state.courtyardTicks) return null
  const defenders = state.units.filter((other) => other.side === 'defender' && !other.commander && isCombatant(other)
    && (other.wallStationId || insideBattleCourt(state, other.position)))
  const postsInUse = new Map<string, BattleUnit>()
  for (const other of defenders) {
    const post = reservedWallPost(other, planned)
    if (post) postsInUse.set(post, other)
  }
  const reserve = courtyardReserve(state, defenders.length)
  if (postsInUse.size >= defenders.length - reserve) return null
  if (insideBattleCourt(state, unit.position, 'inner') && !defenders.some((other) => other !== unit
    && !reservedWallPost(other, planned) && insideBattleCourt(state, other.position, 'inner'))) return null

  const ladderThreats = unit.kind === 'B' ? [] : ladders.filter((entry) => !battleWallGuardAt(state, entry)
    && !siege.wallPositions.some((post) => {
      const assigned = postsInUse.get(post.id)
      return assigned && !assigned.wallStationId && battleWallPostCovers(state, post, entry)
    }))
  // When the gate was already down on arrival there is no protected
  // staging interval. Keep the outer watch in the streets behind it.
  if (!gate.strength && unit.kind === 'B' && !insideBattleCourt(state, unit.position, 'inner')) return null
  const candidates = siege.wallPositions.filter((post) => !postsInUse.has(post.id) && sameRing(state, unit.position, post.access)
    && !battleWallSectionOpenAt(state, post.wallId, post.position) && (unit.kind === 'B'
    ? !penetratedWall(state, post, threats) : ladderThreats.some((entry) => battleWallPostCovers(state, post, entry))))
  const targets = unit.kind === 'B' ? threats : ladderThreats
  const ranked = candidates.map((post) => {
    const targetDistance = targets.length ? Math.min(...targets.map(({ position }) => distance(position, post.position)))
      : distance(gate.position, post.position)
    const observer = { ...unit, position: post.position, wallStationId: post.id }
    const shots = unit.kind === 'B' ? threats.filter((enemy) => inRange(state, observer, enemy, terrain)).length : 0
    const cost = targetDistance + distance(post.access, unit.position) * 0.6 - post.elevation * 1.5
    return { post, shots, cost }
  }).sort((a, b) => b.shots - a.shots || a.cost - b.cost || compareBattleIds(a.post, b.post))
  for (const { post, shots } of ranked.slice(0, 3)) {
    if (unit.kind === 'B' && !shots && hasBreach(state, threats)) continue
    const command = prepareOrder(state, unit, { type: 'wall', stationId: post.id }, terrain)
    if (command) return command
  }
  return null
}

export function reliefOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (!landUnitCanFight(unit.kind)) return null
  const opponents = state.units.filter((enemy) => enemy.side === 'attacker' && isCombatant(enemy)
    && battleUnitVisibleTo(state, enemy, unit.side, terrain))
  if (unit.order.type === 'attack') {
    const { targetId } = unit.order
    if (opponents.some(({ id }) => id === targetId)) return null
  } else if (state.tick % TICKS_PER_SECOND !== 1) return null
  const nearby = opponents.sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position) || compareBattleIds(a, b))
  for (const enemy of nearby.slice(0, 3)) {
    const attack = prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
    if (attack) return attack
  }
  if (unit.order.type === 'move' && unit.path.length) return null
  const front = state.spec.gate ? state.spec.units.find(({ side }) => side === 'attacker')?.position : state.spec.meeting
  if (!front || distance(unit.position, front) < 14) return null
  return prepareOrder(state, unit, { type: 'move', to: front }, terrain)
}

export function prepareDefensiveWork(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (unit.kind !== 'ENG' || unit.order.type !== 'hold' || (unit.supplies ?? BATTLE_ENGINEER_SUPPLIES) < BATTLE_ENGINEER_SUPPLIES
    || state.tick > 10 * TICKS_PER_SECOND || state.tick % TICKS_PER_SECOND !== 1) return null
  const threats = state.units.filter((enemy) => enemy.side !== unit.side && isCombatant(enemy)
    && distance(unit.position, enemy.position) <= 165 && battleUnitVisibleTo(state, enemy, unit.side, terrain))
  const nearest = (predicate: (enemy: BattleUnit) => boolean) => threats.filter(predicate)
    .sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))[0]
  const cavalry = nearest(battleUnitIsMounted)
  const ranged = nearest((enemy) => attackRange(enemy) > MELEE_RANGE)
  const threat = cavalry ?? ranged
  if (!threat) return null
  const structure = cavalry ? 'stakes' : 'earthwork'
  const duration = BATTLE_CONSTRUCTIONS[structure].ticks / TICKS_PER_SECOND
  if (threats.some((enemy) => hasLineOfSight(state, unit.position, enemy.position, terrain)
    && distance(unit.position, enemy.position) <= battleUnitAttackRange(state, enemy) + movementSpeed(state, enemy) * duration)) return null

  const front = direction(unit.position, threat.position)
  const ahead = add(unit.position, scale(front, cavalry ? 11 : 6))
  const flank = scale(tangent(front), 6)
  const sites = cavalry ? [ahead, add(ahead, flank), subtract(ahead, flank)] : [unit.position, ahead, add(ahead, flank), subtract(ahead, flank)]
  for (const to of sites) {
    if (constructionQuote(state, unit, structure, to, terrain, 'work').error) continue
    const order = prepareOrder(state, unit, { type: 'build', structure, to }, terrain)
    if (order) return order
  }
  return null
}

export function regroupBeforeAdvance(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  if (state.tick > 5 * TICKS_PER_SECOND || unit.order.type !== 'hold' || attackRange(unit) > MELEE_RANGE || unit.kind === 'ENG') return false
  const peers = state.units.filter((ally) => ally !== unit && ally.side === unit.side && !ally.commander
    && isCombatant(ally) && attackRange(ally) === MELEE_RANGE)
  const supported = peers.some((ally) => distance(unit.position, ally.position) <= 19)
  const following = peers.some((ally) => distance(unit.position, ally.position) <= 48
    && dot(subtract(ally.position, unit.position), state.spec.approach) * (unit.side === 'attacker' ? 1 : -1) < -13)
  return !supported && following && !state.units.some((enemy) => enemy.side !== unit.side && isCombatant(enemy)
    && distance(unit.position, enemy.position) <= Math.max(26, battleUnitAttackRange(state, enemy) + 10)
    && battleUnitVisibleTo(state, enemy, unit.side, terrain))
}
