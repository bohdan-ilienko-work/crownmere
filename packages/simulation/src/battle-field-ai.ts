import { planArtilleryFire } from './battle-artillery-orders'
import { gapToLeg, nearest } from './battle-field-context'
import type { Command, FieldRules, Front } from './battle-field-context'
import { chooseBattleFieldPlan, pinnedByInfantry, recordBattleFieldPlan } from './battle-field-coordination'
import { bankPosition, coverApproach, fieldCrossing } from './battle-field-crossing'
import { fieldManeuvers } from './battle-field-maneuvers'
import type { BattleOrder, BattlePoint, BattleSide, BattleState, BattleTerrain, BattleUnit } from './battle-model'
import { add, compareBattleIds, direction, distance, dot, scale, subtract } from './battle-navigation'
import { landUnitIsHeavyEngine, landUnitIsLobArtillery, landUnitIsRangedSiege } from './battle-siege-weapons'
import { landWeatherModifiers } from './battle-weather'

export { planArtilleryFire } from './battle-artillery-orders'

function reserve(front: Front, unit: BattleUnit, order: BattleOrder, amount: number): void {
  if (order.type === 'attack') {
    front.assigned.set(order.targetId, (front.assigned.get(order.targetId) ?? 0) + amount)
    if (landUnitIsLobArtillery(unit.kind)) front.artilleryAssigned.set(order.targetId, (front.artilleryAssigned.get(order.targetId) ?? 0) + amount)
  }
  if (order.type === 'move') {
    if (amount > 0) front.destinations.push(order.to)
    else front.destinations = front.destinations.filter(p => p !== order.to)
  }
}

// Reuse a side's shared picture and orders while drafting this decision pass.
export function fieldCommand(state: BattleState, terrain: BattleTerrain | undefined, rules: FieldRules) {
  const fronts = new Map<BattleSide, Front>()
  const phase = (state.tick - 1) % rules.ticks
  const ranged = (unit: BattleUnit) => rules.range(unit) > rules.melee
  const screen = (unit: BattleUnit) => !unit.commander && !ranged(unit) && !rules.mounted(unit)
  const order = (unit: BattleUnit, instruction: BattleOrder) => rules.prepare(state, unit, instruction, terrain, true)
  const stop = (unit: BattleUnit) => unit.order.type === 'hold' ? null : order(unit, { type: 'hold' })
  const { marks, wheel, withdraw, firingPosition, scout, unstick, coordinatedOrder } =
    fieldManeuvers(state, terrain, rules, { ranged, screen, order, stop })

  function observe(side: BattleSide): Front {
    const cached = fronts.get(side)
    if (cached) return cached
    const friends = state.units.filter(u => u.side === side && rules.active(u))
    const enemies = state.units.filter(u => u.side !== side && rules.active(u) && rules.visible(state, u, side, terrain))
    const front: Front = {
      style: state.spec.aiTemperaments?.[side] ?? 'balanced',
      forward: scale(direction([0, 0], state.spec.approach), side === 'attacker' ? 1 : -1),
      friends, enemies, support: friends.filter(u => u.commander || ranged(u) && !rules.mounted(u)),
      pressure: new Map(), assigned: new Map(), artilleryAssigned: new Map(), destinations: [],
    }
    // Estimate local odds once for each visible enemy, not once per prospective attacker.
    const influence = (units: BattleUnit[], at: BattlePoint) => units.reduce((sum, u) => {
      const proximity = Math.max(0, 1 - distance(at, u.position) / (ranged(u) ? rules.range(u) : 34))
      return sum + proximity * (u.strength + u.morale) / 170 * (u.commander ? 0.5 : 1)
    }, 0)
    for (const enemy of enemies) front.pressure.set(enemy, influence(enemies, enemy.position) - influence(friends, enemy.position))
    for (const ally of friends) reserve(front, ally, ally.order, 1)
    if (state.spec.kind === 'field' && phase === 0) {
      if (side === 'attacker') {
        front.crossing = fieldCrossing(state, terrain, front.forward)
        if (front.crossing) {
          const infantry = friends.filter(u => screen(u) && u.kind !== 'ENG' && !landUnitIsHeavyEngine(u.kind))
          if (infantry.length) front.vanguard = Math.max(...infantry.map(front.crossing.depth))
        }
        // A visible commander does not tell us where the remaining troops
        // are. Send one mobile unit to search, leaving any others on target.
        if (state.tick >= rules.ticks * 90 && enemies.length && enemies.every(enemy => enemy.commander)) {
          front.scout = friends.filter(u => rules.controlled(u) && !u.commander && !landUnitIsHeavyEngine(u.kind))
            .sort((a, b) => Number(rules.mounted(b)) - Number(rules.mounted(a)) || compareBattleIds(a, b))[0]
        }
      }
      const previous = state.fieldPlans?.[side]
      const plan = chooseBattleFieldPlan({ state, side, ticks: rules.ticks, melee: rules.melee, friends, enemies,
        controlled: friends.filter(rules.controlled), forward: front.forward, style: front.style, terrain,
        mounted: rules.mounted, ranged, kind: rules.kind, speed: rules.speed, covered: unit => rules.covered(state, unit, terrain),
        canShoot: (unit, target, point) => distance(unit.position, point) <= rules.range(unit) + 22
          && rules.inRange(state, unit, { ...target, position: point, footPosition: undefined }, terrain) }, previous)
      if (plan !== previous) recordBattleFieldPlan(state, { type: 'field-plan', side, tick: state.tick, plan: plan ?? null })
      if (previous?.kind === 'pincer' && previous !== plan) {
        front.released = previous.wings.filter(wing => plan?.kind !== 'pincer'
          || !plan.wings.some(w => w.unitId === wing.unitId)).map(wing => wing.unitId)
      }
      front.plan = plan
    }
    fronts.set(side, front)
    return front
  }

  function configuration(unit: BattleUnit, front: Front): Command | null {
    if (unit.commander || landUnitIsRangedSiege(unit.kind)) return null
    const near = nearest(front.enemies, unit.position)
    const jam = (unit.blockedTicks ?? 0) > rules.ticks * 0.6
    if (jam && near > 19 && unit.formation !== 'column') return order(unit, { type: 'formation', formation: 'column' })
    if (unit.formation === 'column' && (near < 17 || !unit.path.length)) return order(unit, { type: 'formation', formation: 'line' })
    if (rules.mounted(unit) && !ranged(unit)) {
      const targetId = unit.order.type === 'attack' ? unit.order.targetId : undefined
      const target = front.enemies.find(enemy => enemy.id === targetId)
      const gap = target ? distance(unit.position, target.position) : Infinity
      const exposed = front.enemies.some(enemy => ranged(enemy) && rules.inRange(state, enemy, unit, terrain))
      if (unit.formation === 'wedge') {
        if (!target || gap > 65 || exposed && !unit.wedgeCharge) return order(unit, { type: 'formation', formation: 'line' })
      } else if (target && front.style !== 'cautious' && gap >= 24 && gap <= 55 && !exposed
        && rules.wedgeFlankApproach(state, unit, target, terrain)
        && !front.enemies.some(enemy => (rules.kind(enemy) === 'P' || rules.kind(enemy) === 'RS')
          && enemy.spacing !== 'loose' && distance(enemy.position, target.position) < 14)) {
        return order(unit, { type: 'formation', formation: 'wedge' })
      }
    }
    const close = unit.spacing !== 'loose'
    if (rules.canSpace(unit)) {
      const missiles = front.enemies.some(e => ranged(e) && distance(e.position, unit.position) <= rules.range(e) + (close ? 9 : 18))
      const spread = near > (close ? 37 : 27) && missiles
      if (spread === close) return order(unit, { type: 'spacing', spacing: spread ? 'loose' : 'close' })
    }
    const relieving = state.spec.kind === 'assault' && Boolean(unit.reinforcementArmyId)
    const sprinting = unit.pace === 'run'
    // Keep enough stamina for the clash. Poor footing and heat shorten a safe sprint.
    const weather = landWeatherModifiers(state.spec.weather, rules.kind(unit))
    const charge = (rules.mounted(unit) ? 58 : 35) * weather.speed / weather.fatigue
    const sprint = (unit.fatigue ?? 0) < (sprinting ? 60 : 28) && unit.path.length > 0 && near > rules.melee
      && (unit.order.type === 'move' && (rules.mounted(unit) || ranged(unit)) || unit.order.type === 'attack'
        && (relieving || !ranged(unit) && near < charge))
    return sprint !== sprinting ? order(unit, { type: 'pace', pace: sprint ? 'run' : 'walk' }) : null
  }

  function decide(unit: BattleUnit, front: Front): Command | null {
    // A formation may fit next to its last marker but not precisely on
    // it at this angle. Do not spend the battle sidestepping around it.
    if (state.spec.kind === 'field' && unit.order.type === 'move' && unit.path.length === 1
      && distance(unit.position, unit.path[0]) < 0.6) return stop(unit)
    if (unit === front.scout && nearest(front.enemies, unit.position) > rules.melee + 4) return scout(unit, front)
    const crossing = front.crossing
    if (crossing && !unit.commander && (!front.plan || front.plan.kind === 'regroup')) {
      const near = nearest(front.enemies, unit.position)
      const along = crossing.depth(unit)
      // Let the foot screen lead the approach. Never delay a response to
      // contact, or wait indefinitely for a distant or obstructed formation.
      const lead = front.vanguard
      if (lead !== undefined && lead < -10 && lead < along + 5 && along < 0 && along > -90) {
        if (rules.mounted(unit) && state.tick < rules.ticks * 7 && near > 56) return stop(unit)
        if (!front.enemies.length && ranged(unit) && !landUnitIsHeavyEngine(unit.kind)
          && state.tick < rules.ticks * 12 && Math.abs(crossing.lateral(unit)) < 31) {
          const point = coverApproach(state, terrain, crossing, unit, front.friends, front.destinations)
          if (!point || point === unit.position) return stop(unit)
          if (unit.order.type === 'move' && distance(unit.order.to, point) < 2 && unit.path.length) return null
          return order(unit, { type: 'move', to: point })
        }
      }
      if (ranged(unit) && !landUnitIsHeavyEngine(unit.kind) && near > 18 && front.enemies.length
        && unit.order.type !== 'move' && (state.tick - 1) % (2 * rules.ticks) === 0) {
        const point = bankPosition(state, terrain, crossing, unit, front.friends, front.enemies, front.destinations,
          at => front.enemies.some(enemy => distance(enemy.position, at) < rules.range(unit) + 22
            && rules.inRange(state, { ...unit, position: at }, enemy, terrain)), ally => !ranged(ally))
        if (point) return order(unit, { type: 'move', to: point })
      }
    }
    if (!front.enemies.length) {
      if (landUnitIsLobArtillery(unit.kind) && front.friends.some(screen)) return stop(unit)
      if (unit.commander || !crossing && rules.covered(state, unit, terrain) && state.tick < rules.ticks * 8) return stop(unit)
      return scout(unit, front)
    }
    const at = unit.position
    const closest = front.enemies.reduce((a, b) => distance(a.position, at) <= distance(b.position, at) ? a : b)
    const near = distance(closest.position, at)
    // A cancelled rally point may now be inside an enemy firing arc.
    const moving = unit.order.type === 'move' && unit.path.length && (unit.blockedTicks ?? 0) < rules.ticks
      && !front.released?.includes(unit.id)
    if (unit.commander) {
      if (moving) return null
      if (near < 32 && front.friends.some(screen) && nearest(front.friends.filter(screen), at) > 14) {
        return withdraw(unit, front, closest)
      }
      return stop(unit)
    }
    const coordinated = coordinatedOrder(unit, front)
    if (coordinated !== undefined) return coordinated
    const defending = unit.side === 'defender' && !unit.reinforcementArmyId
    if (landUnitIsLobArtillery(unit.kind)) return planArtilleryFire(state, unit, terrain, {
      friends: front.friends, enemies: front.enemies, melee: rules.melee, reach: rules.range(unit),
      ready: (at, enemy) => rules.inRange(state, { ...unit, position: at }, enemy, terrain),
      prepare: instruction => order(unit, instruction), assigned: front.artilleryAssigned, destinations: front.destinations,
      allowAdvance: !defending || near < rules.range(unit) + 35,
    })
    const mounted = rules.mounted(unit)
    const firing = ranged(unit)
    const risk = front.style === 'aggressive' ? 1 : front.style === 'cautious' ? -1 : 0
    const underFire = front.enemies.some(e => ranged(e) && rules.inRange(state, e, unit, terrain))
    const concealed = rules.covered(state, unit, terrain)
    // Holding preserves the ambush bonus on the first hit. A hidden archer fires from cover automatically.
    if (!crossing && concealed && state.tick < rules.ticks * (defending ? 25 : 8) && !underFire
      && (near > 18 || front.enemies.some(e => rules.inRange(state, unit, e, terrain)))) return null
    if (defending && unit.kind === 'ENG') {
      const work = rules.build(state, unit, terrain)
      if (work) return work
    }
    if (moving && near > rules.melee) {
      const next = unit.path[0]
      const threatened = front.enemies.some(e => !ranged(e) && gapToLeg(e.position, at, next) < (rules.kind(e) === 'P' ? 15 : 10))
      if (!threatened && (firing || unit.destination && nearest(front.enemies, unit.destination) < 57)) return null
    }

    if (near > 18 || !firing && near > rules.melee + 1) {
      const detour = unstick(unit, front)
      if (detour) return detour
    }
    const targets = marks(unit, front)
    const first = targets[0]
    const shooter = firing && unit.kind !== 'BAL'
    if (unit.kind === 'BAL' && near < 12 && !first.ready) return withdraw(unit, front, closest) ?? stop(unit)
    if (shooter && near > rules.melee && near < (mounted ? 24 : 18) && !ranged(closest)
      && (mounted || front.friends.some(ally => screen(ally) && distance(ally.position, at) < 40))) {
      const retreat = withdraw(unit, front, closest)
      if (retreat) return retreat
    }
    if (near > rules.melee && !first.ready && !first.intercept) {
      if (defending) {
        const radius = (mounted ? 115 : firing ? rules.range(unit) + 25 : 45) + risk * 23
        const pressured = front.friends.some(ally => ally !== unit && distance(ally.position, at) < 65
          && distance(ally.position, closest.position) < 22)
        const exposed = underFire && !firing || ranged(closest) && near <= rules.range(closest) + 5
        if (!pressured && !exposed && (near > radius || concealed && near > 23)) return stop(unit)
      } else if (risk < 0 && !underFire && rules.regroup(state, unit, terrain)) return null

      if (firing && !mounted && !moving) {
        const perch = firingPosition(unit, front, first)
        if (perch) return perch
      }
      if (mounted && !moving && first.gap > 28 && (unit.fatigue ?? 0) < 68) {
        const maneuver = wheel(unit, front, targets)
        if (maneuver) return maneuver
      }
    }

    const flanking = state.spec.kind === 'field' && mounted && !firing && near > rules.melee
      && (front.released?.includes(unit.id) || front.plan?.kind === 'regroup'
        || dot(direction(first.enemy.position, at), first.enemy.facing) < 0.4)
    let screenInWay: BattleUnit | undefined
    for (const mark of targets.slice(0, 3)) {
      const { enemy, gap, intercept } = mark
      // Local orders must not immediately restart a cancelled charge
      // through the spear screen that stopped the coordinated manoeuvre.
      if (flanking && gap > rules.melee + 2 && !intercept) {
        const blocker = spearIntercept(unit, enemy.position, enemy.id)
        if (blocker) {
          if (!screenInWay && (unit.fatigue ?? 0) < 68) {
            const detour = wheel(unit, front, [mark], true)
            if (detour) return detour
          }
          screenInWay ??= blocker
          continue
        }
        if (enemy === screenInWay) continue
      }
      if (unit.order.type === 'attack' && unit.order.targetId === enemy.id) return null
      const attack = order(unit, { type: 'attack', targetId: enemy.id })
      if (attack) return attack
    }
    if (screenInWay) return withdraw(unit, front, screenInWay) ?? stop(unit)
    return stop(unit)
  }

  function spearIntercept(unit: BattleUnit, ahead: BattlePoint, targetId?: string) {
    const from = unit.position
    const heading = direction(from, ahead)
    const remaining = distance(from, ahead) - (targetId ? rules.melee * 0.9 : 0)
    if (remaining <= 0) return
    const lookAhead = Math.min(targetId ? 35 : 17, remaining)
    const step = add(from, scale(heading, lookAhead))
    return state.units.find(enemy => {
      if (enemy.side === unit.side || enemy.id === targetId || !rules.active(enemy)
        || (rules.kind(enemy) !== 'P' && rules.kind(enemy) !== 'RS') || enemy.spacing === 'loose'
        || distance(from, enemy.position) > lookAhead + 13 || dot(subtract(enemy.position, from), heading) <= 0) return false
      const gap = gapToLeg(enemy.position, from, step)
      if (gap >= 13 || !rules.visible(state, enemy, unit.side, terrain)) return false
      return gap < rules.melee || !pinnedByInfantry(enemy, observe(unit.side).friends, rules.melee,
        ally => screen(ally) && ally.kind !== 'ENG' && !landUnitIsHeavyEngine(ally.kind))
    })
  }

  function checkFlankLane(unit: BattleUnit): Command | null {
    const plan = state.fieldPlans?.[unit.side]
    if (plan?.kind !== 'pincer' || !unit.path.length || !plan.wings.some(wing => wing.unitId === unit.id)) return null
    const charging = plan.committed && unit.order.type === 'attack' && unit.order.targetId === plan.target
    if (!charging && unit.order.type !== 'move') return null
    const picket = spearIntercept(unit, unit.path[0], charging ? plan.target : undefined)
    if (!picket) return null
    const front = observe(unit.side)
    return withdraw(unit, front, picket) ?? stop(unit)
  }

  return (unit: BattleUnit): Command | null => {
    if (unit.order.type === 'build' || unit.construction || !rules.active(unit)) return null
    if (phase !== 0) {
      const reaction = checkFlankLane(unit)
      if (reaction) return reaction
    }
    if (phase === 5 && state.spec.tacticalRules === 'paced') return configuration(unit, observe(unit.side))
    if (phase !== 0) return null
    const front = observe(unit.side)
    const next = decide(unit, front)
    if (next) {
      reserve(front, unit, unit.order, -1)
      reserve(front, unit, next.order, 1)
    }
    return next
  }
}
