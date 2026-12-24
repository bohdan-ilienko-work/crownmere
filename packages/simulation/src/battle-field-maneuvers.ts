import { gapToLeg, nearest } from './battle-field-context'
import type { Command, FieldRules, Front, Mark } from './battle-field-context'
import type { BattleOrder, BattlePoint, BattleState, BattleTerrain, BattleUnit } from './battle-model'
import { add, battleWidthClear, compareBattleIds, direction, distance, dot, scale, segmentCost, subtract, tangent } from './battle-navigation'
import { landUnitIsRangedSiege } from './battle-siege-weapons'

interface FieldManeuverRules {
  ranged(unit: BattleUnit): boolean
  screen(unit: BattleUnit): boolean
  order(unit: BattleUnit, instruction: BattleOrder): Command | null
  stop(unit: BattleUnit): Command | null
}

export function fieldManeuvers(state: BattleState, terrain: BattleTerrain | undefined, rules: FieldRules,
  { ranged, screen, order, stop }: FieldManeuverRules) {
  function marks(unit: BattleUnit, front: Front): Mark[] {
    const kind = rules.kind(unit)
    const mounted = rules.mounted(unit)
    const firing = ranged(unit)
    // A commander alone cannot hold the field. In the last exchange, do
    // not spend the remaining time shooting distant armoured bodyguards
    // while a visible fighting formation is still in play.
    const lastShooters = firing && unit.side === 'attacker' && state.spec.kind === 'field'
      && state.tick >= rules.ticks * 90 && front.friends.filter(ally => !ally.commander).length <= 2
      && front.enemies.some(enemy => !enemy.commander)
    return front.enemies.map(enemy => {
      const gap = distance(unit.position, enemy.position)
      const other = rules.kind(enemy)
      const ready = gap <= rules.range(unit) + 12 && rules.inRange(state, unit, enemy, terrain)
      const contact = gap <= rules.melee && ready
      const intercept = !firing && !enemy.commander && (rules.mounted(enemy) || !ranged(enemy))
        && gap < 56 && nearest(front.support, enemy.position) < (rules.mounted(enemy) ? 36 : 23)
      const assigned = (front.assigned.get(enemy.id) ?? 0) - Number(unit.order.type === 'attack' && unit.order.targetId === enemy.id)
      // Distances are in tactical units. A few allies focusing one enemy is useful, a whole wing is wasteful.
      let score = -gap - Math.max(0, assigned - (firing ? 2 : 1)) * (firing ? 9 : 19)
      if (ready) score += contact ? 160 : 62
      if (enemy.commander) score -= 15
      if (unit.order.type === 'attack' && unit.order.targetId === enemy.id && (unit.blockedTicks ?? 0) < rules.ticks) score += 12
      if (intercept) score += kind === 'P' || kind === 'RS' ? 48 : 25
      if (firing) {
        score += (enemy.spacing === 'loose' ? -9 : 0) + (landUnitIsRangedSiege(other) ? 24 : ranged(enemy) ? 12 : 0)
      } else {
        const risk = front.style === 'cautious' ? 8 : front.style === 'aggressive' ? 3 : 5
        score -= Math.min(3, front.pressure.get(enemy) ?? 0) * risk
        score += 5 * rules.classBonus(kind, other, unit.spacing === 'loose')
        if (mounted) {
          if (other === 'P') score -= enemy.spacing === 'loose' ? 10 : 33
          if (ranged(enemy) && !rules.mounted(enemy)) score += 32
          if (terrain?.forestAt?.(enemy.position)) score -= 21
          if (dot(enemy.facing, subtract(unit.position, enemy.position)) < 0) score += 18
        }
      }
      score += Math.max(0, 50 - enemy.morale) * 0.3 + Math.max(0, 50 - enemy.strength) * 0.15
      const secondary = lastShooters && Boolean(enemy.commander) && gap > 24
      return { enemy, gap, score, ready, intercept, secondary }
    }).sort((a, b) => Number(a.secondary) - Number(b.secondary) || b.score - a.score || compareBattleIds(a.enemy, b.enemy))
  }

  // Compare both wings and two widths. Keep the elbow in the recorded path: a shortest path to
  // the last point alone could cut straight back through the very spears we are trying to avoid.
  function wheel(unit: BattleUnit, front: Front, targets: Mark[], screened = false): Command | null {
    const start = unit.position
    // A wing already beside the enemy may be charging across the original
    // battle axis. Route around its interceptor relative to the actual charge.
    const axis = unit.reinforcementArmyId || screened ? direction(start, targets[0].enemy.position) : front.forward
    const across = tangent(axis)
    let best: Command | null = null
    let bestScore = targets[0].score
    for (const { enemy, gap, score } of targets.slice(0, 4)) {
      const target = enemy.position
      const depth = dot(subtract(target, start), axis)
      if (gap < 29 || depth < 17 || enemy.commander || rules.mounted(enemy)) continue
      const soft = ranged(enemy) || enemy.kind === 'ENG'
      const pinned = front.friends.some(ally => ally !== unit && screen(ally)
        && (distance(ally.position, target) < 30 || ally.order.type === 'attack' && ally.order.targetId === enemy.id))
      const rear = add(target, scale(axis, unit.kind === 'RB' ? 4 : 15))
      const blockers = front.enemies.filter(e => !ranged(e) && distance(e.position, target) < 68)
      for (const sign of [-1, 1]) for (const width of [24, 45]) {
        const elbow = add(add(target, scale(axis, -Math.min(48, depth * 0.56))), scale(across, sign * width))
        const end = add(rear, scale(across, sign * (unit.kind === 'RB' ? width : width * 0.68)))
        const travel = distance(start, elbow) + distance(elbow, end)
        let value = score + (soft ? 35 : 17) + (pinned ? 18 : 0) - (travel + distance(end, target) - gap) * 0.49
        if (front.destinations.some(p => distance(p, end) < 13)) value -= 32
        if (value <= bestScore) continue
        for (const blocker of blockers) {
          const pos = blocker.position
          const clearance = Math.min(gapToLeg(pos, start, elbow), gapToLeg(pos, elbow, end))
          const spear = rules.kind(blocker) === 'P' || screened && rules.kind(blocker) === 'RS'
          if (clearance < 12 || spear && gapToLeg(pos, end, target) < 11 && blocker !== enemy) { value = -Infinity; break }
          value -= Math.max(0, (spear ? 24 : 16) - clearance) * (spear ? 3 : 1)
        }
        if (value <= bestScore) continue
        for (const work of state.structures ?? []) {
          if (work.side === unit.side || work.kind !== 'stakes') continue
          if (Math.min(gapToLeg(work.position, start, elbow), gapToLeg(work.position, elbow, end),
            gapToLeg(work.position, end, target)) < work.radius + 3) value -= 65
        }
        // Reject shorelines and impassable ridges. A detour via a bridge is not a flanking lane.
        if (value <= bestScore || !Number.isFinite(segmentCost(state, end, target, terrain))) continue
        const cost = segmentCost(state, start, elbow, terrain) + segmentCost(state, elbow, end, terrain)
        if (!Number.isFinite(cost)) continue
        value -= Math.max(0, cost - travel) * 0.67
        for (const [a, b] of [[start, elbow], [elbow, end]]) {
          const slope = (terrain?.elevationAt?.(b) ?? 0) - (terrain?.elevationAt?.(a) ?? 0)
          value -= Math.max(0, slope) * 2
          if (!terrain?.forestAt) continue
          const steps = Math.ceil(distance(a, b) / 7)
          for (let n = 1; n <= steps; n++) if (terrain.forestAt(add(a, scale(subtract(b, a), n / steps)))) value -= 6
        }
        if (value > bestScore) {
          bestScore = value
          best = { unitId: unit.id, order: { type: 'move', to: end }, destination: end, path: [elbow, end] }
        }
      }
    }
    return best
  }

  // Skirmishers fall back towards a screen, never through an obstacle or into another enemy.
  function withdraw(unit: BattleUnit, front: Front, threat: BattleUnit): Command | null {
    const start = unit.position
    const away = direction(threat.position, start)
    const guard = front.friends.filter(screen)
    let best = nearest(front.enemies, start) + 6
    let choice: BattlePoint | undefined
    for (const turn of [0, -0.8, 0.8, -1.6, 1.6]) {
      const heading = direction([0, 0], add(away, scale(tangent(away), turn)))
      const point = add(start, scale(heading, unit.kind === 'RB' ? 23 : 16))
      const space = nearest(front.enemies, point)
      if (space < 15 || nearest(front.friends, point) < 8 || front.destinations.some(p => distance(p, point) < 9)) continue
      const value = space + (nearest(guard, point) < 20 ? 8 : 0) - (rules.mounted(unit) && terrain?.forestAt?.(point) ? 14 : 0)
      if (value > best && Number.isFinite(segmentCost(state, start, point, terrain))) {
        choice = point
        best = value
      }
    }
    return choice ? { unitId: unit.id, order: { type: 'move', to: choice }, destination: choice, path: [choice] } : null
  }

  // Check real line of fire from nearby high ground before committing a battery to a pursuit.
  function firingPosition(unit: BattleUnit, front: Front, mark: Mark): Command | null {
    if (!terrain?.elevationAt || mark.gap > rules.range(unit) + 32) return null
    const here = terrain.elevationAt(unit.position)
    const forward = direction(unit.position, mark.enemy.position)
    const across = tangent(forward)
    const advance = Math.max(6, mark.gap - rules.range(unit) + 4)
    const center = add(unit.position, scale(forward, advance))
    let best = 0.35
    let choice: BattlePoint | undefined
    for (const offset of [0, -12, 12, -22, 22]) {
      const point = add(center, scale(across, offset))
      const gain = terrain.elevationAt(point) - here - Math.abs(offset) * 0.022
      if (gain <= best || nearest(front.enemies, point) < 24 || nearest(front.friends, point) < 8
        || front.destinations.some(p => distance(p, point) < 9) || !Number.isFinite(segmentCost(state, unit.position, point, terrain))
        || !rules.inRange(state, { ...unit, position: point }, mark.enemy, terrain)) continue
      choice = point
      best = gain
    }
    return choice ? { unitId: unit.id, order: { type: 'move', to: choice }, destination: choice, path: [choice] } : null
  }

  function scout(unit: BattleUnit, front: Front): Command | null {
    // When only a few scouts remain, repeating the centre lane leaves
    // whole stretches of woodland unsearched. Defenders may still lie low.
    const sweep = state.tick >= rules.ticks * 90 && (state.spec.fieldSearch === 'flanks'
      || state.spec.kind === 'field' && unit.side === 'attacker')
    if (unit.order.type === 'move' && unit.path.length && (!sweep || (unit.blockedTicks ?? 0) < rules.ticks * 3)) return null
    if (!sweep && unit.side === 'defender' && !unit.reinforcementArmyId) return stop(unit)
    const center = state.spec.meeting ?? scale(state.spec.size, 0.5)
    const rank = front.friends.indexOf(unit)
    const across = tangent(front.forward)
    if (sweep) {
      // Use map dimensions and friendly ranks, never hidden enemy positions.
      const phase = Math.floor(state.tick / (rules.ticks * 20))
      const span = Math.min(...state.spec.size)
      const lane = ((rank + phase) % 5 - 2) * span * 0.12
      const depth = span * (0.25 + phase % 3 * 0.09)
      for (const fraction of [1, 0.7, 0.45]) {
        const to = add(add(center, scale(front.forward, depth * fraction)), scale(across, lane * fraction))
        if (distance(unit.position, to) < 6) continue
        const search = order(unit, { type: 'move', to })
        if (search?.path.length) return search
      }
    }
    const lateral = (rank % 5 - 2) * 11
    const step = Math.floor(state.tick / (rules.ticks * 7))
    const depth = step === 0 ? 0 : 25 + 27 * (step % 4)
    for (const point of [add(add(center, scale(front.forward, depth)), scale(across, lateral)), center]) {
      if (distance(unit.position, point) < 6) return stop(unit)
      const move = order(unit, { type: 'move', to: point })
      if (move) return move
    }
    return stop(unit)
  }

  // A grid corner that was free when the pursuit began may now be occupied.
  // Slip around it and rejoin the path further ahead without issuing a new attack every second.
  function unstick(unit: BattleUnit, front: Front): Command | null {
    if (unit.order.type !== 'attack' || !unit.destination || (unit.blockedTicks ?? 0) < rules.ticks * 3) return null
    const id = unit.order.targetId
    if (!front.enemies.some(e => e.id === id)) return null
    const start = unit.position
    const boxedIn = (unit.blockedTicks ?? 0) >= rules.ticks * 8
    const friends = front.friends.filter(a => a !== unit && distance(start, a.position) < (boxedIn ? 32 : 21))
    // On a queued route the next few waypoints can all lie under the
    // friendly line. Leave an extra half-width for the turn back onto it.
    let index = unit.path.findIndex(p => distance(start, p) >= rules.melee + 1
      && (!boxedIn || friends.every(ally => distance(ally.position, p) >= 12)))
    if (index < 0) return null
    while (index + 1 < unit.path.length && distance(unit.path[index], unit.path[index + 1]) < 0.1) index++
    const next = unit.path[index]
    const axis = direction(start, next)
    const across = tangent(axis)
    const clearance = unit.formation === 'column' ? 1.5 : 2
    // At a sloping shoreline the centre can be on land while one edge of
    // the formation cannot start in the requested direction. Check the
    // first stride as well as the coarser samples on the rest of the leg.
    const stride = rules.speed(unit, unit.pace ?? 'walk') / rules.ticks / (terrain?.costAt(start) ?? 1)
    const fits = (heading: BattlePoint) => battleWidthClear(state, add(start, scale(heading, stride)), heading, terrain, clearance)
    const bends = [[8, 0], [5, 9], [5, -9], [-3, 10], [-3, -10], [0, 15], [0, -15]]
    if (!fits(axis)) bends.push([8, 1.5], [8, -1.5], [8, 3], [8, -3])
    let best = Infinity
    let path: BattlePoint[] | undefined
    for (const [ahead, lateral] of bends) {
      const via = add(add(start, scale(axis, ahead)), scale(across, lateral))
      if (!fits(direction(start, via))) continue
      if (friends.some(a => gapToLeg(a.position, start, via) < Math.min(distance(a.position, start), 8) - 0.01
        || gapToLeg(a.position, via, next) < 7)) continue
      const cost = segmentCost(state, start, via, terrain, clearance) + segmentCost(state, via, next, terrain, clearance)
      if (cost < best) {
        best = cost
        path = [via, ...unit.path.slice(index)]
      }
    }
    // Two friendly ranks in front can rule out every immediate diagonal.
    // Back out first, then clear the end of the line before turning in.
    if (!path && friends.length && (unit.blockedTicks ?? 0) >= rules.ticks * 4) {
      const rear = add(start, scale(axis, -8))
      for (const offset of boxedIn ? [0, 5, -5, 10, -10] : [0]) {
        const back = add(rear, scale(across, offset))
        if (friends.some(a => gapToLeg(a.position, start, back) < Math.min(distance(a.position, start), 8) - 0.01)
          || !Number.isFinite(segmentCost(state, start, back, terrain, clearance))) continue
        for (const width of [15, -15, 23, -23]) {
          const out = add(rear, scale(across, width))
          const side = add(out, scale(axis, Math.min(20, distance(start, next) + 4)))
          if (friends.some(a => gapToLeg(a.position, back, out) < 8 || gapToLeg(a.position, out, side) < 8
            || gapToLeg(a.position, side, next) < 8) || front.enemies.some(e => gapToLeg(e.position, back, out) < rules.melee
            || gapToLeg(e.position, out, side) < rules.melee)) continue
          const cost = segmentCost(state, start, back, terrain, clearance) + segmentCost(state, back, out, terrain, clearance)
            + segmentCost(state, out, side, terrain, clearance) + segmentCost(state, side, next, terrain, clearance)
          if (cost < best) {
            best = cost
            path = [back, out, side, ...unit.path.slice(index)]
          }
        }
      }
    }
    return path ? { unitId: unit.id, order: unit.order, destination: unit.destination, path } : null
  }

  function coordinatedOrder(unit: BattleUnit, front: Front): Command | null | undefined {
    const plan = front.plan
    if (!plan || plan.kind === 'regroup') return
    const seen = (id: string) => front.enemies.find(enemy => enemy.id === id)
    const attack = (enemy: BattleUnit) => unit.order.type === 'attack' && unit.order.targetId === enemy.id
      ? unstick(unit, front) : order(unit, { type: 'attack', targetId: enemy.id })
    const movingTo = (point: BattlePoint) => unit.order.type === 'move' && unit.path.length > 0
      && distance(unit.order.to, point) < 0.1 && (unit.blockedTicks ?? 0) < rules.ticks * 2
    const move = (point: BattlePoint, path?: BattlePoint[]): Command | null | undefined => {
      if (distance(unit.position, point) <= 4) return stop(unit)
      if (movingTo(point)) return null
      if (!path) return order(unit, { type: 'move', to: point })
      const first = path.findIndex(leg => distance(unit.position, leg) > 4)
      if (first === -1) return stop(unit)
      const remaining = path.slice(first)
      const safe = remaining.every((leg, index) => Number.isFinite(segmentCost(state,
        remaining[index - 1] ?? unit.position, leg, terrain, unit.formation === 'column' ? 1.5 : 2)))
      return safe ? { unitId: unit.id, order: { type: 'move', to: point }, destination: point, path: remaining } : undefined
    }
    const localThreat = [...front.enemies].sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position)
      || compareBattleIds(a, b))[0]
    const closeThreat = localThreat && distance(unit.position, localThreat.position) <= rules.melee + 2
    if (plan.kind === 'fallback') {
      const path = plan.withdrawing[unit.id]
      if (path) return move(path.destination, path.path)
      if (unit.id === plan.guard) {
        const threat = seen(plan.threat)
        if (closeThreat) return attack(localThreat)
        if (threat && distance(unit.position, threat.position) <= rules.melee + 7) return attack(threat)
        const reposition = move(plan.guardPoint)
        return reposition === undefined ? stop(unit) : reposition
      }
      return
    }
    if (plan.kind === 'rear-screen') {
      const threat = seen(plan.threat)
      if (unit.id === plan.guard && threat) return attack(threat)
      if (plan.line.includes(unit.id)) {
        if (closeThreat && localThreat.id !== plan.threat) return attack(localThreat)
        const center = seen(plan.center)
        if (!center) return
        const target = front.enemies.filter(enemy => enemy.id !== plan.threat && distance(center.position, enemy.position) <= 27)
          .sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))[0]
        return attack(target ?? center)
      }
      return
    }
    const center = seen(plan.center), target = seen(plan.target)
    const wing = plan.wings.find(({ unitId }) => unitId === unit.id)
    if (unit.id === plan.anchor && center) return attack(closeThreat ? localThreat : center)
    if (unit.id === plan.reserve) {
      if (closeThreat) return attack(localThreat)
      const anchor = front.friends.find(ally => ally.id === plan.anchor)
      if (anchor && center && distance(unit.position, anchor.position) > 23) {
        const rear = direction(center.position, anchor.position)
        const point = add(add(anchor.position, scale(rear, 15)), scale(tangent(rear), 8))
        if (!front.destinations.some(other => distance(other, point) <= 6) && nearest(front.enemies, point) > rules.melee + 4) {
          const support = move(point)
          if (support !== undefined) return support
        }
        if (unit.order.type === 'move' && unit.path.length) return null
      }
      return stop(unit)
    }
    if (wing && target) {
      if (plan.committed && distance(unit.position, target.position) <= rules.melee
        && rules.inRange(state, unit, target, terrain)) return attack(target)
      if (closeThreat) return attack(localThreat)
      if (plan.committed) return attack(target)
      const ready = distance(unit.position, wing.destination) <= 4
      let suffix = wing.path
      if (movingTo(wing.destination)) suffix = unit.path
      else if (!ready) {
        let closestLeg = Infinity
        for (const [index, endpoint] of wing.path.entries()) {
          const gap = gapToLeg(unit.position, wing.path[index - 1] ?? wing.origin, endpoint)
          if (gap <= closestLeg) {
            suffix = wing.path.slice(index)
            closestLeg = gap
          }
        }
      }
      if (!ready) {
        const next = suffix.find(point => distance(unit.position, point) > 4)
        const blocker = next && front.enemies.find(enemy => !ranged(enemy)
          && gapToLeg(enemy.position, unit.position, next) < (rules.kind(enemy) === 'P' ? 14 : 9))
        if (blocker) return withdraw(unit, front, blocker) ?? stop(unit)
      }
      return move(wing.destination, suffix)
    }
  }

  return { marks, wheel, withdraw, firingPosition, scout, unstick, coordinatedOrder }
}
