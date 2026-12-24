import type { BattleAITemperament, BattlePoint, BattleSide, BattleState, BattleTerrain, BattleUnit, LandUnitKind } from './battle'
import { add, compareBattleIds, direction, distance, dot, findBattleRoute, scale, segmentCost, subtract, tangent } from './battle-navigation'
import { chargeRisk, createFieldPlanGeometry, MAX_FLANK_APPROACH } from './battle-field-plan'
import type { FieldPlanPath, FieldPlanThreat } from './battle-field-plan'
import { landUnitIsHeavyEngine } from './battle-siege-weapons'

type Wing = { unitId: string; origin: BattlePoint; path: BattlePoint[]; destination: BattlePoint; redirected?: true }
type OrderRoute = Pick<FieldPlanPath, 'path' | 'destination'>

interface Pincer {
  kind: 'pincer'
  until: number
  anchor: string
  center: string
  target: string
  targetStart: BattlePoint
  wings: Wing[]
  reserve?: string
  committed?: true
}

interface Fallback {
  kind: 'fallback'
  until: number
  threat: string
  guard: string
  guardPoint: BattlePoint
  withdrawing: Record<string, OrderRoute>
}

interface RearScreen {
  kind: 'rear-screen'
  until: number
  threat: string
  guard: string
  center: string
  line: string[]
}

export type BattleFieldPlan = Pincer | Fallback | RearScreen | { kind: 'regroup'; until: number }
export interface BattleFieldPlanEvent {
  type: 'field-plan'
  tick: number
  side: BattleSide
  plan: BattleFieldPlan | null
}

export function recordBattleFieldPlan(state: BattleState, event: BattleFieldPlanEvent) {
  if (event.plan) (state.fieldPlans ??= {})[event.side] = event.plan
  else if (state.fieldPlans) {
    delete state.fieldPlans[event.side]
    if (!Object.keys(state.fieldPlans).length) delete state.fieldPlans
  }
  state.logs.push(event)
}

export interface FieldPlanContext {
  state: BattleState
  side: BattleSide
  ticks: number
  melee: number
  friends: readonly BattleUnit[]
  enemies: readonly BattleUnit[]
  controlled: readonly BattleUnit[]
  forward: BattlePoint
  style: BattleAITemperament
  terrain?: BattleTerrain
  mounted(unit: BattleUnit): boolean
  speed(unit: BattleUnit, pace: 'walk' | 'run'): number
  ranged(unit: BattleUnit): boolean
  canShoot(unit: BattleUnit, target: BattleUnit, point: BattlePoint): boolean
  kind(unit: BattleUnit): LandUnitKind
  covered(unit: BattleUnit): boolean
}

const sound = (unit: BattleUnit) => unit.strength >= 55 && unit.morale >= 50
const weak = (unit: BattleUnit) => unit.strength < 45 || unit.morale < 36
const formation = (unit: BattleUnit) => !unit.commander && !landUnitIsHeavyEngine(unit.kind) && !unit.construction && unit.order.type !== 'build'
const clearance = (unit: BattleUnit) => unit.formation === 'column' ? 1.5 : 2
const toRoute = ({ path, destination }: FieldPlanPath): OrderRoute => ({ path, destination })
const byGap = (point: BattlePoint) => (a: BattleUnit, b: BattleUnit) =>
  distance(point, a.position) - distance(point, b.position) || compareBattleIds(a, b)
const frontOf = (unit: BattleUnit, anchor: BattlePoint, axis: BattlePoint) => dot(subtract(unit.position, anchor), axis)

function geometry({ state, terrain }: FieldPlanContext) {
  return createFieldPlanGeometry({
    segmentCost: (from, to, clearance) => segmentCost(state, from, to, terrain, clearance),
    findRoute: (from, to, clearance) => findBattleRoute(state, from, to, terrain, clearance),
    forestAt: terrain?.forestAt, elevationAt: terrain?.elevationAt,
  })
}

export function pinnedByInfantry(guard: BattleUnit, friends: readonly BattleUnit[], melee: number,
  isInfantry: (unit: BattleUnit) => boolean) {
  return friends.some(ally => ally.order.type === 'attack' && ally.order.targetId === guard.id
    && isInfantry(ally) && distance(ally.position, guard.position) <= melee)
}

function threats(ctx: FieldPlanContext, retreatFrom?: BattleUnit): FieldPlanThreat[] {
  return [
    ...ctx.enemies.map(enemy => {
      const spear = ctx.kind(enemy) === 'P' || ctx.kind(enemy) === 'RS'
      const ranged = ctx.ranged(enemy)
      // A guard already fighting our line can hold ground, but cannot
      // simultaneously screen the full intercept radius around a neighbour.
      const engaged = !retreatFrom && !ranged && pinnedByInfantry(enemy, ctx.friends, ctx.melee, u => infantry(ctx, u))
      return { unitId: enemy.id, position: enemy.position, exclusion: engaged ? ctx.melee : spear ? 16 : ranged ? 10 : 13,
        reach: spear ? 26 : ranged ? 32 : 21, weight: spear ? 2.2 : ranged ? 0.6 : 1 }
    }).filter(threat => !retreatFrom || distance(retreatFrom.position, threat.position) <= 72),
    ...(ctx.state.structures ?? []).filter(work => work.kind === 'stakes' && work.side !== ctx.side
      && ctx.enemies.some(enemy => distance(enemy.position, work.position) <= 38))
      .map(work => ({ position: work.position, exclusion: work.radius + 3, reach: work.radius + 7, weight: 2 })),
  ]
}

function reserveValue(ctx: FieldPlanContext, unit: BattleUnit, point: BattlePoint) {
  return distance(unit.position, point) - (ctx.kind(unit) === 'P' ? 8 : 0)
}

function chooseFallback(ctx: FieldPlanContext, troops: BattleUnit[], foot: BattleUnit[]): Fallback | undefined {
  const { state, enemies, terrain, ticks } = ctx
  const anxious = troops.filter(weak).sort((a, b) => a.morale - b.morale || a.strength - b.strength || compareBattleIds(a, b))
  const nearest = (point: BattlePoint) => [...enemies].sort(byGap(point))[0]
  for (const exposed of anxious.slice(0, 3)) {
    const threat = nearest(exposed.position)
    if (!threat || distance(threat.position, exposed.position) > 34) continue
    const axis = direction(exposed.position, threat.position)
    const guard = foot.filter(unit => unit !== exposed && sound(unit) && distance(unit.position, exposed.position) <= 47
      && frontOf(unit, exposed.position, axis) < 12)
      .sort((a, b) => reserveValue(ctx, a, exposed.position) - reserveValue(ctx, b, exposed.position) || compareBattleIds(a, b))[0]
    if (!guard) continue
    const nearPower = (units: readonly BattleUnit[]) => units.reduce((total, unit) => total + (distance(unit.position, exposed.position) <= 29
      ? unit.strength * (unit.morale + 45) / 145 : 0), 0)
    if (nearPower(enemies) < nearPower(ctx.friends.filter(unit => unit !== guard)) * 0.82) continue
    const guardPoint = add(exposed.position, scale(axis, -9))
    const pathfinder = geometry(ctx)
    const hostile = threats(ctx, threat)
    const withdrawing: Record<string, OrderRoute> = {}
    const occupied = ctx.friends.filter(unit => unit !== exposed).map(unit => unit.position)
    for (const unit of [exposed, ...anxious.filter(unit => unit !== exposed && distance(unit.position, exposed.position) <= 23
      && distance(unit.position, threat.position) < 41)].slice(0, 2)) {
      const across = tangent(axis)
      const route = pathfinder.retreat({ origin: unit.position, forward: axis, threats: hostile,
        occupied, screen: [guard.position, guardPoint], mounted: ctx.mounted(unit), clearance: clearance(unit),
        bias: dot(subtract(unit.position, guard.position), across) < 0 ? -1 : 1 })
      if (route) {
        withdrawing[unit.id] = toRoute(route)
        occupied.push(route.destination)
      }
    }
    if (!withdrawing[exposed.id]) continue
    return { kind: 'fallback', until: state.tick + ticks * 13, threat: threat.id, guard: guard.id, withdrawing,
      guardPoint: Number.isFinite(segmentCost(state, guard.position, guardPoint, terrain, clearance(guard))) ? guardPoint : guard.position }
  }
}

function chooseRearScreen(ctx: FieldPlanContext, troops: BattleUnit[], foot: BattleUnit[]): RearScreen | undefined {
  const leaders = foot.filter(sound).sort((a, b) => dot(b.position, ctx.forward) - dot(a.position, ctx.forward) || compareBattleIds(a, b)).slice(0, 2)
  if (leaders.length < 2) return
  const anchor = scale(add(leaders[0].position, leaders[1].position), 0.5)
  const center = ctx.enemies.filter(enemy => frontOf(enemy, anchor, ctx.forward) > 15)
    .sort(byGap(anchor))[0]
  if (!center) return
  const rear = troops.filter(unit => !leaders.includes(unit) && frontOf(unit, anchor, ctx.forward) < -12)
  const threat = ctx.enemies.filter(enemy => ctx.mounted(enemy) && frontOf(enemy, anchor, ctx.forward) < -18
    && rear.some(unit => distance(unit.position, enemy.position) <= 29)).sort(byGap(anchor))[0]
  const guard = threat && rear.filter(unit => foot.includes(unit) && sound(unit) && distance(unit.position, threat.position) <= 42)
    .sort((a, b) => reserveValue(ctx, a, threat.position) - reserveValue(ctx, b, threat.position) || compareBattleIds(a, b))[0]
  if (!guard || !threat) return
  return { kind: 'rear-screen', until: ctx.state.tick + ctx.ticks * 9, threat: threat.id, guard: guard.id,
    center: center.id, line: foot.filter(unit => unit !== guard && frontOf(unit, anchor, ctx.forward) >= -10).map(({ id }) => id) }
}

function infantry(ctx: FieldPlanContext, unit: BattleUnit) {
  return formation(unit) && ctx.kind(unit) !== 'ENG' && !ctx.mounted(unit) && !ctx.ranged(unit)
}

function safeStation(ctx: FieldPlanContext, horse: BattleUnit, point: BattlePoint) {
  return !ctx.enemies.some(enemy => ctx.ranged(enemy) && ctx.canShoot(enemy, horse, point))
}

function choosePincer(ctx: FieldPlanContext, foot: BattleUnit[], cavalry: BattleUnit[]): Pincer | undefined {
  const { state, enemies, terrain, side, ticks } = ctx
  if (!foot.length || !cavalry.length) return
  const lines = enemies.filter(enemy => infantry(ctx, enemy))
  if (!lines.length) return
  const pairs = foot.filter(unit => sound(unit) && !ctx.covered(unit)).flatMap(anchor => {
    const center = lines.filter(enemy => frontOf(enemy, anchor.position, ctx.forward) > 6)
      .sort(byGap(anchor.position))[0]
    if (!center) return []
    const gap = distance(anchor.position, center.position)
    return gap <= (side === 'defender' ? 61 : 150) ? [{ anchor, center, gap }] : []
  }).sort((a, b) => a.gap - b.gap || compareBattleIds(a.anchor, b.anchor))
  const pathfinder = geometry(ctx)
  const hostile = threats(ctx)
  for (const { anchor, center, gap } of pairs.slice(0, 2)) {
    const forward = direction(anchor.position, center.position)
    const targets = enemies.filter(enemy => !enemy.commander && !ctx.mounted(enemy)
      && !(ctx.kind(enemy) === 'P' && enemy.spacing !== 'loose' && sound(enemy) && enemy !== center)
      && distance(center.position, enemy.position) <= 48 && frontOf(enemy, center.position, forward) >= -11)
      .sort((a, b) => Number(ctx.ranged(b)) - Number(ctx.ranged(a)) || a.strength - b.strength
        || distance(center.position, a.position) - distance(center.position, b.position) || compareBattleIds(a, b))
    const eligible = cavalry.filter(unit => !ctx.covered(unit))
      .sort((a, b) => b.strength + b.morale - (a.strength + a.morale) || byGap(center.position)(a, b)).slice(0, 3)
    const reserve = foot.filter(unit => unit !== anchor && sound(unit) && !ctx.covered(unit) && distance(unit.position, anchor.position) <= 46
      && frontOf(unit, anchor.position, forward) < -5).sort(byGap(anchor.position))[0]
    if (!eligible.length || !Number.isFinite(segmentCost(state, anchor.position, center.position, terrain, clearance(anchor)))) continue
    const contact = Math.max(0, gap - ctx.melee) / ctx.speed(anchor, 'walk')
    for (const target of targets.slice(0, 2)) {
      // Include the charge after staging. A diversion arriving long after
      // contact strands the infantry, especially against a fresh spear line.
      const window = ctx.ranged(target) ? 9 : ctx.kind(target) === 'P' && sound(target) && target.spacing !== 'loose' ? 3 : 6
      const wings: Wing[] = []
      const occupied = ctx.friends.map(unit => unit.position)
      let chosenWing: -1 | 1 | undefined
      let longest = 0
      for (const horse of eligible) {
        const input = { origin: horse.position, target, forward, threats: hostile, occupied,
          mounted: true, melee: ctx.melee, clearance: clearance(horse), safeToWait: enemies.some(ctx.ranged)
            ? (point: BattlePoint) => safeStation(ctx, horse, point) : undefined }
        const path = chosenWing === undefined ? pathfinder.flank(input)
          : pathfinder.flank({ ...input, wing: chosenWing === 1 ? -1 : 1 })
            ?? pathfinder.flank({ ...input, wing: chosenWing, laneOffset: chosenWing * 17 })
        if (!path || path.cost > 265) continue
        const charge = Math.max(0, distance(path.destination, target.position) - ctx.melee)
        if ((path.cost + charge) / ctx.speed(horse, 'run') > contact + window) continue
        wings.push({ unitId: horse.id, origin: horse.position, ...toRoute(path) })
        occupied.push(path.destination)
        chosenWing ??= path.wing
        longest = Math.max(longest, path.cost)
        if (wings.length >= 2) break
      }
      if (!wings.length) continue
      return { kind: 'pincer', until: state.tick + ticks * Math.max(12, Math.ceil(longest / 11) + 10),
        anchor: anchor.id, center: center.id, target: target.id, targetStart: target.position, wings, reserve: reserve?.id }
    }
  }
}

// Use the fighting line as the reference for a flank. The target may turn
// towards the cavalry, but it must still be engaged from a different side.
function strikeOpening(ctx: FieldPlanContext, foot: BattleUnit[], cavalry: BattleUnit[], prior?: Pincer): Pincer | undefined {
  if (!cavalry.length) return
  const { enemies, state, melee } = ctx
  const pins = foot.flatMap(anchor => {
    const order = anchor.order
    if (order.type !== 'attack' || weak(anchor)) return []
    const center = enemies.find(enemy => enemy.id === order.targetId)
    if (!center || !infantry(ctx, center) || distance(anchor.position, center.position) > melee + 5) return []
    const targets = [center, ...enemies.filter(enemy => !enemy.commander && !ctx.mounted(enemy) && ctx.ranged(enemy)
      && distance(enemy.position, center.position) <= 48)]
    return [{ anchor, center, targets }]
  })
  if (!pins.length) return
  const hostile = threats(ctx)
  const openings: { score: number; anchor: BattleUnit; center: BattleUnit; target: BattleUnit; wing: Wing; side: BattlePoint }[] = []
  for (const horse of cavalry) {
    const wing = prior?.wings.find(candidate => candidate.unitId === horse.id)
    if (prior && !wing) continue
    if (enemies.some(enemy => distance(enemy.position, horse.position) <= melee + 2)) continue
    for (const { anchor, center, targets } of pins) {
      if (prior && center.id !== prior.center && distance(center.position, prior.targetStart) > 36) continue
      for (const target of targets) {
        if (horse.order.type === 'attack' && horse.order.targetId === target.id) continue
        const preferred = target.id === prior?.target
        const gap = distance(horse.position, target.position)
        // The movement order stops within four units of a staging point.
        const tolerance = wing && distance(horse.position, wing.destination) <= 4 ? 4 : 0
        if (gap > (!sound(anchor) ? 30 : preferred ? MAX_FLANK_APPROACH + tolerance : 48)) continue
        const side = direction(target.position, horse.position)
        const flank = dot(side, direction(center.position, anchor.position))
        if (flank > 0.4 || dot(side, target.facing) > 0.4) continue
        const risk = chargeRisk(horse.position, target, melee, hostile)
        if (!Number.isFinite(risk)) continue
        const cost = segmentCost(state, horse.position, target.position, ctx.terrain, clearance(horse))
        if (cost > gap * 1.25) continue
        const score = (preferred ? 22 : 0) + (ctx.ranged(target) ? 14 : 0) - cost - risk * 0.4 - flank * 10
        const rider = wing ?? { unitId: horse.id, origin: horse.position, destination: horse.position, path: [] }
        openings.push({ score, anchor, center, target, wing: rider, side })
      }
    }
  }
  openings.sort((a, b) => b.score - a.score)
  const best = openings[0]
  if (!best) return
  const { anchor, center, target, wing } = best
  const opposite = openings.find(o => o.anchor === anchor && o.target === target && dot(o.side, best.side) < 0)
  return { kind: 'pincer', anchor: anchor.id, center: center.id, target: target.id,
    targetStart: target.position, wings: opposite ? [wing, opposite.wing] : [wing], committed: true,
    until: state.tick + ctx.ticks * 10, reserve: prior?.reserve === anchor.id ? undefined : prior?.reserve }
}

export function chooseBattleFieldPlan(ctx: FieldPlanContext, prior?: BattleFieldPlan): BattleFieldPlan | undefined {
  const { state, ticks, controlled, enemies } = ctx
  const own = (id: string) => controlled.find(unit => unit.id === id)
  const observed = (id: string) => enemies.find(unit => unit.id === id)
  const troops = controlled.filter(formation)
  if (troops.length < 3 || !enemies.length) return undefined
  const foot = troops.filter(unit => infantry(ctx, unit))
  const cavalry = troops.filter(unit => ctx.mounted(unit) && !ctx.ranged(unit) && sound(unit)
    && !unit.footPosition && (unit.fatigue ?? 0) < 57)
  // Regroup delays a fresh detour, not a short strike already available
  // to a free wing. Opening checks still require an engaged infantry line.
  if (prior?.kind === 'regroup') {
    return strikeOpening(ctx, foot, cavalry) ?? (state.tick < prior.until ? prior : undefined)
  }
  if (prior?.kind === 'fallback' && state.tick < prior.until && own(prior.guard)
    && observed(prior.threat) && Object.keys(prior.withdrawing).some(id => own(id))) return prior
  const fallback = chooseFallback(ctx, troops, foot)
  if (fallback && (prior?.kind !== 'pincer' || prior.anchor in fallback.withdrawing
    || prior.wings.some(({ unitId }) => unitId in fallback.withdrawing) || fallback.guard === prior.anchor)) return fallback
  if (prior?.kind === 'rear-screen' && state.tick < prior.until && own(prior.guard) && observed(prior.threat) && observed(prior.center)) return prior
  const screen = chooseRearScreen(ctx, troops, foot)
  if (screen && (prior?.kind !== 'pincer' || screen.guard === prior.anchor || !prior.reserve)) return screen
  if (prior?.kind === 'pincer' && state.tick < prior.until) {
    const anchor = own(prior.anchor), center = observed(prior.center), target = observed(prior.target)
    if (!prior.committed) {
      const strike = strikeOpening(ctx, foot, cavalry, prior)
      if (strike) return strike
    }
    if (anchor && center && target && (prior.committed ? !weak(anchor) : sound(anchor))
      && distance(prior.targetStart, target.position) <= 38) {
      const hostile = threats(ctx)
      const wings: Wing[] = []
      for (const wing of prior.wings) {
        const horse = own(wing.unitId)
        if (!horse || !ctx.mounted(horse) || !sound(horse) || (horse.blockedTicks ?? 0) >= ticks * 3) continue
        if (prior.committed) {
          if (distance(horse.position, target.position) <= ctx.melee + 2
            || Number.isFinite(chargeRisk(horse.position, target, ctx.melee, hostile))) wings.push(wing)
          continue
        }
        if (safeStation(ctx, horse, wing.destination)
          && Number.isFinite(chargeRisk(wing.destination, target, ctx.melee, hostile))) {
          wings.push(wing)
          continue
        }
        // One course correction on this flank, within the original time
        // budget. Never keep circling to catch a moving firing line.
        if (wing.redirected) continue
        const forward = direction(anchor.position, center.position)
        const path = geometry(ctx).flank({ origin: horse.position, forward, target, threats: hostile,
          wing: dot(subtract(wing.destination, target.position), tangent(forward)) < 0 ? -1 : 1,
          occupied: [...ctx.friends.filter(u => u !== horse).map(u => u.position), ...wings.map(w => w.destination)],
          mounted: true, melee: ctx.melee, clearance: clearance(horse), safeToWait: point => safeStation(ctx, horse, point) })
        if (path && path.cost < (prior.until - state.tick) / ticks * 11) {
          wings.push({ unitId: horse.id, origin: horse.position, ...toRoute(path), redirected: true })
        }
      }
      if (wings.length) return wings.length === prior.wings.length && wings.every((w, i) => w === prior.wings[i])
        ? prior : { ...prior, wings }
    }
  }
  if (fallback || screen) return fallback ?? screen
  if (prior) return { kind: 'regroup', until: state.tick + ticks * 6 }
  return strikeOpening(ctx, foot, cavalry) ?? choosePincer(ctx, foot, cavalry)
}
