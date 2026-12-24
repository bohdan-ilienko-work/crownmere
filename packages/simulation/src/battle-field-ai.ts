import { landWeatherModifiers } from './battle-weather'
import { landUnitIsHeavyEngine, landUnitIsLobArtillery, landUnitIsRangedSiege, siegeWeaponProfile } from './battle-siege-weapons'
import type { BattleAITemperament, BattleOrder, BattlePoint, BattleSide, BattleState, BattleTerrain, BattleUnit, LandUnitKind } from './battle'
import { add, battleWidthClear, compareBattleIds, direction, distance, dot, scale, segmentCost, subtract, tangent } from './battle-navigation'
import { chooseBattleFieldPlan, pinnedByInfantry, recordBattleFieldPlan } from './battle-field-coordination'
import type { BattleFieldPlan } from './battle-field-coordination'
import { bankPosition, coverApproach, fieldCrossing, type Crossing } from './battle-field-crossing'

type Command = BattleState['pending'][number]
type UnitRule<Result> = (unit: BattleUnit) => Result
type SituationRule<Result> = (state: BattleState, unit: BattleUnit, terrain?: BattleTerrain) => Result

// The simulator supplies the actual combat and visibility rules, including dismounted profiles.
interface FieldRules {
  ticks: number
  melee: number
  active: UnitRule<boolean>
  controlled: UnitRule<boolean>
  mounted: UnitRule<boolean>
  speed(unit: BattleUnit, pace: 'walk' | 'run'): number
  canSpace: UnitRule<boolean>
  range: UnitRule<number>
  kind: UnitRule<LandUnitKind>
  visible(state: BattleState, unit: BattleUnit, side: BattleSide, terrain?: BattleTerrain): boolean
  inRange(state: BattleState, unit: BattleUnit, enemy: BattleUnit, terrain?: BattleTerrain, range?: number): boolean
  classBonus(kind: LandUnitKind, enemy: LandUnitKind, loose?: boolean): number
  prepare(state: BattleState, unit: BattleUnit, order: BattleOrder, terrain?: BattleTerrain, direct?: boolean): Command | null
  build: SituationRule<Command | null>
  regroup: SituationRule<boolean>
  covered: SituationRule<boolean>
  wedgeFlankApproach(state: BattleState, unit: BattleUnit, target: BattleUnit, terrain?: BattleTerrain): boolean
}

interface Front {
  style: BattleAITemperament
  forward: BattlePoint
  friends: BattleUnit[]
  enemies: BattleUnit[]
  support: BattleUnit[]
  pressure: Map<BattleUnit, number>
  assigned: Map<string, number>
  artilleryAssigned: Map<string, number>
  destinations: BattlePoint[]
  plan?: BattleFieldPlan
  crossing?: Crossing
  vanguard?: number
  scout?: BattleUnit
  released?: string[]
}

interface Mark {
  enemy: BattleUnit
  gap: number
  score: number
  ready: boolean
  intercept: boolean
}

function gapToLeg(point: BattlePoint, a: BattlePoint, b: BattlePoint): number {
  const d = subtract(b, a)
  const t = Math.max(0, Math.min(1, dot(subtract(point, a), d) / (dot(d, d) || 1)))
  return distance(point, add(a, scale(d, t)))
}

function nearest(units: readonly BattleUnit[], at: BattlePoint): number {
  let gap = Infinity
  for (const other of units) gap = Math.min(gap, distance(other.position, at))
  return gap
}

interface ArtilleryRules {
  friends: readonly BattleUnit[]
  enemies: readonly BattleUnit[]
  melee: number
  reach: number
  ready(at: BattlePoint, enemy: BattleUnit): boolean
  prepare(order: BattleOrder): Command | null
  assigned?: ReadonlyMap<string, number>
  destinations?: readonly BattlePoint[]
  allowAdvance?: boolean
  retreatOnly?: boolean
}

export function planArtilleryFire(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined,
  { friends, enemies, melee, reach, ready, prepare, assigned, destinations, allowAdvance = true, retreatOnly = false }: ArtilleryRules): Command | null {
  const profile = siegeWeaponProfile(unit.kind)
  if (!profile || !enemies.length) return null
  const start = unit.position
  const ground = (point: BattlePoint) => terrain?.elevationAt?.(point) ?? 0
  const crew = friends.filter(ally => ally !== unit)
  const screens = crew.filter(ally => !ally.commander && !landUnitIsHeavyEngine(ally.kind) && ally.kind !== 'B' && ally.kind !== 'RB')
  const meleeThreats = enemies.filter(enemy => !landUnitIsHeavyEngine(enemy.kind) && enemy.kind !== 'B' && enemy.kind !== 'RB')
  const danger = Math.max(profile.minimumRange + 4, melee + 13)
  const exposed = meleeThreats.filter(enemy => distance(enemy.position, start) < danger
    && Number.isFinite(segmentCost(state, enemy.position, start, terrain, 0)))
  const underMinimum = !retreatOnly && nearest(enemies, start) < profile.minimumRange && !enemies.some(enemy => ready(start, enemy))
  const current = unit.order.type === 'attack' ? unit.order.targetId : undefined
  const moving = unit.order.type === 'move' && unit.path.length > 0 && (unit.blockedTicks ?? 0) < 20
  const hasScreen = (point: BattlePoint, enemy: BattlePoint) => {
    const axis = direction(point, enemy)
    return screens.some(ally => {
      const offset = subtract(ally.position, point)
      const depth = dot(offset, axis)
      return depth >= 5 && depth <= 32 && depth < distance(point, enemy) && Math.abs(dot(offset, tangent(axis))) < 14
    })
  }
  const free = (point: BattlePoint) => Number.isFinite(terrain?.costAt(point) ?? 1) && !terrain?.forestAt?.(point)
    && nearest(crew, point) >= 9 && !destinations?.some(p => distance(p, point) < 9)

  if (exposed.length || underMinimum) {
    const threats = exposed.length ? exposed : enemies
    const threat = threats.reduce((a, b) => distance(a.position, start) <= distance(b.position, start) ? a : b)
    const tacticalGap = nearest(threats, start)
    if (moving && unit.destination && nearest(threats, unit.destination) >= danger
      && nearest(threats, unit.path[0]) > tacticalGap) return null
    const away = direction(threat.position, start)
    const choices = [0, -0.75, 0.75, -1.5, 1.5].map(turn => {
      const axis = direction([0, 0], add(away, scale(tangent(away), turn)))
      const point = add(start, scale(axis, Math.max(19, danger - tacticalGap + 12)))
      const cost = segmentCost(state, start, point, terrain, 5)
      const space = nearest(threats, point)
      return { point, score: space + Number(hasScreen(point, threat.position)) * 12 + ground(point) - cost * 0.2 }
    }).filter(({ point, score }) => score > tacticalGap + 6 && free(point))
      .sort((a, b) => b.score - a.score)
    for (const { point } of choices.slice(0, 3)) {
      const retreat = prepare({ type: 'move', to: point })
      if (retreat) return retreat
    }
    if (!retreatOnly && unit.order.type !== 'hold') return prepare({ type: 'hold' })
    return null
  }
  // A firing position is a means to acquire a target. Stop on the way
  // if one comes into range, but never interrupt an emergency withdrawal.
  if (retreatOnly || (moving && state.spec.kind !== 'field')) return null

  const claimsOn = (enemy: BattleUnit) => Math.max(0, (assigned?.get(enemy.id) ?? 0) - Number(enemy.id === current))
  const marks = enemies.map(enemy => {
    const gap = distance(start, enemy.position)
    let concentration = 0
    let overlap = 0
    for (const other of enemies) {
      if (other === enemy || distance(other.position, enemy.position) > profile.splashRadius) continue
      concentration += other.strength / 100 * (other.spacing === 'loose' ? 0.35 : 1)
      overlap += claimsOn(other)
    }
    const importance = Number(landUnitIsRangedSiege(enemy.kind)) * 13 + Number(Boolean(enemy.wallStationId)) * 8
    const counter = enemy.kind !== 'B' && enemy.kind !== 'RB' && !landUnitIsHeavyEngine(enemy.kind) && gap < danger + 15 ? 12 : 0
    return { enemy, score: importance + counter + Math.min(concentration, 4) * (unit.kind === 'CAT' ? 24 : 9)
      + (enemy.spacing === 'loose' ? -12 : 0) + (enemy.id === current ? 9 : 0)
      - gap * 0.28 - claimsOn(enemy) * (enemy.strength < 35 ? 25 : 18) - Math.min(overlap, 3) * 15
      - Math.max(0, 32 - enemy.strength) * 0.35 }
  }).sort((a, b) => b.score - a.score || compareBattleIds(a.enemy, b.enemy))
  for (const { enemy } of marks) {
    if (!ready(start, enemy)) continue
    if (enemy.id === current) return null
    const fire = prepare({ type: 'attack', targetId: enemy.id })
    if (fire) return fire
  }
  if (!allowAdvance || moving) return null

  // Keep the gun behind the fighting line and evaluate the same range and arc
  // checks that will apply when it arrives. Route only the short list of sites.
  const positions = marks.slice(0, 3).flatMap(({ enemy, score }) => {
    const back = direction(enemy.position, start)
    const across = tangent(back)
    const station = add(enemy.position, scale(back, reach * 0.82))
    return [0, -13, 13, -25, 25].map(offset => ({ point: add(station, scale(across, offset)), enemy, score }))
  }).filter(({ point, enemy }) => free(point) && nearest(meleeThreats, point) >= danger && ready(point, enemy))
    .map(({ point, enemy, score }) => ({ point, score: score + 3 * ground(point)
      + Number(hasScreen(point, enemy.position)) * 18 - distance(start, point) * 0.42 }))
    .sort((a, b) => b.score - a.score)
  for (const { point } of positions.slice(0, 4)) {
    const move = prepare({ type: 'move', to: point })
    if (move && !meleeThreats.some(enemy => move.path.some((to, i) => gapToLeg(enemy.position, move.path[i - 1] ?? start, to) < danger))) return move
  }
  return unit.order.type === 'hold' ? null : prepare({ type: 'hold' })
}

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
