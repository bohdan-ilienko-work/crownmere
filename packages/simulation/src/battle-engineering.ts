import { formationFits, formationsOverlap } from './battle-formation-placement'
import { attackLayer, existingLadderAt, ladderEngineer, wallSegment, wallSegmentClear } from './battle-fortifications'
import type {
  BattleConstruction, BattleLadderQuote, BattleOrder, BattlePoint, BattleSide, BattleSiegeEntry, BattleState,
  BattleStructureKind, BattleTerrain, BattleUnit,
} from './battle-model'
import {
  add, battlePathCost, battleTravelCost, battleWallProjection, battleWallSectionOpenAt, compareBattleIds,
  crossesWall, direction, distance, dot, findBattleRoute, insideBattleCourt, MIN_BATTLE_TRAVEL_COST, scale,
  tangent,
} from './battle-navigation'
import { footprintFits, footprintLineFits } from './battle-placement'
import { BATTLE_CONSTRUCTIONS, BATTLE_ENGINEER_SUPPLIES, EPSILON, MELEE_RANGE } from './battle-rules'
import { hasLineOfSight } from './battle-targeting'
import { battleUnitCombatKind, hold, isCombatant, isPresent, landUnitCanClimb } from './battle-units'

export const LADDER_WORK = 90

export function ladderSite(state: BattleState, unit: BattleUnit, click: BattlePoint, terrain?: BattleTerrain): (BattleLadderQuote & { path?: BattlePoint[] }) {
  const walls = state.spec.siege?.walls
  if (!walls?.length) return { ticks: 0, error: 'This wall has no ladder positions.' }
  if (unit.side !== 'attacker' || !isPresent(unit) || unit.commander || !landUnitCanClimb(battleUnitCombatKind(unit)) || unit.wallTraversal)
    return { ticks: 0, error: 'A foot unit is required to deploy a ladder.' }
  if (!Array.isArray(click) || click.length !== 2 || !click.every(Number.isFinite)) return { ticks: 0, error: 'Select a wall section.' }
  const ring = attackLayer(state, unit.position)
  if (state.spec.siege?.entries.some((entry) => entry.kind === 'gate' && wallSegment(state, entry.wallId)?.layer === ring
    && distance(entry.position, click) < entry.openingWidth / 2 - EPSILON)) return { ticks: 0, error: 'Place the ladder against the wall near the gate.' }
  const existing = existingLadderAt(state, unit.side, click)
  if (existing && wallSegment(state, existing.entry.wallId)?.layer === ring) {
    const accelerated = ladderEngineer(state, unit, existing.entry.outside)
    const path = findBattleRoute(state, unit.position, existing.entry.outside, terrain)
    if (path) return { entry: existing.entry, ticks: Math.ceil((existing.required - existing.progress) / (accelerated ? 2 : 1)), accelerated, path }
  }
  const nearby = walls.filter(({ layer }) => layer === ring).map((wall) => ({ wall, ...battleWallProjection(wall, click) }))
    .filter(({ position }) => distance(position, click) <= 14)
    .sort((a, b) => distance(a.position, click) - distance(b.position, click) || compareBattleIds(a.wall, b.wall))
  if (!nearby.length) return { ticks: 0, error: 'Select an accessible wall in front of the unit.' }
  for (const { wall, along, length } of nearby) {
    if (battleWallSectionOpenAt(state, wall.id, add(wall.from, scale(direction(wall.from, wall.to), along)))) continue
    const axis = direction(wall.from, wall.to)
    const cornerGap = Math.min(6, Math.max(2.5, length * 0.095))
    const gateGap = length < 46 ? 2 : 4
    const nearbyGates = state.spec.siege?.entries.filter(({ kind, wallId }) => kind === 'gate' && wallId === wall.id) ?? []
    if (nearbyGates.some(({ position, openingWidth }) => Math.abs(along - battleWallProjection(wall, position).along) < openingWidth / 2 - EPSILON)) continue
    const at = (offset: number) => Math.max(cornerGap, Math.min(length - cornerGap, offset))
    const offsets = [...new Set([along, along - 2, along + 2, along - 4, along + 4, along - 6, along + 6, along - 8, along + 8].map(at))]
    const inward = direction([0, 0], wall.inward)
    for (const offset of offsets) {
      const position = add(wall.from, scale(axis, offset))
      if (battleWallSectionOpenAt(state, wall.id, position)
        || nearbyGates.some((entry) => distance(entry.position, position) < entry.openingWidth / 2 + gateGap)
        || state.ladders?.some(({ entry }) => distance(entry.position, position) < 8)) continue
      for (const depth of length < 46 ? [8, 6, 5] : [8, 6]) {
        const outside = add(position, scale(inward, -depth))
        const inside = add(position, scale(inward, depth))
        if (insideBattleCourt(state, outside, wall.layer) || !insideBattleCourt(state, inside, wall.layer)
          || crossesWall(state, outside, inside, wall.id) || !crossesWall(state, outside, inside)
          || !formationFits(state, outside, terrain) || !formationFits(state, inside, terrain)
          || !wallSegmentClear(outside, inside, terrain)) continue
        const path = findBattleRoute(state, unit.position, outside, terrain)
        if (!path) continue
        const alignment = dot(state.spec.approach, inward)
        const side = alignment >= 0.65 ? 'front' : alignment <= -0.65 ? 'back' : dot(tangent(state.spec.approach), inward) > 0 ? 'left' : 'right'
        const accelerated = ladderEngineer(state, unit, outside)
        const entry: BattleSiegeEntry = { id: '', kind: 'ladder', wall: side, wallId: wall.id, position, outside, inside,
          openingWidth: 0, approach: [outside], elevation: wall.height }
        return { ticks: accelerated ? LADDER_WORK / 2 : LADDER_WORK, accelerated, entry, path }
      }
    }
  }
  return { ticks: 0, error: 'There is no clear approach or landing here.' }
}

export function ladderStaging(state: BattleState, unit: BattleUnit, entry: BattleSiegeEntry, terrain?: BattleTerrain): { point: BattlePoint; path: BattlePoint[] } | null {
  const sameSite = (order: BattleOrder) => order.type === 'deploy-ladder' && distance(order.to, entry.position) <= 6
  const active = state.units.filter((other) => other !== unit && other.side === unit.side && isPresent(other) && sameSite(other.order))
  const pending = state.pending.filter(({ unitId, order }) => unitId !== unit.id && sameSite(order))
  if (!entry.id && !active.length && !pending.length) return null
  const reserved = [...active.map(({ destination }) => destination), ...pending.map(({ destination }) => destination)]
    .filter((point): point is BattlePoint => !!point)
  const outward = direction(entry.inside, entry.outside)
  const across = tangent(outward)
  for (const [depth, offset] of [[5, -9], [5, 9], [12, 0], [12, -9], [12, 9], [8, -17], [8, 17]]) {
    const point = add(entry.outside, add(scale(outward, depth), scale(across, offset)))
    if (reserved.some((other) => distance(other, point) < 7) || !formationFits(state, point, terrain)
      || formationsOverlap(state, unit, point, terrain)) continue
    const path = findBattleRoute(state, unit.position, point, terrain)
    if (path) return { point, path }
  }
  return null
}

export function battleLadderQuote(state: BattleState, unitId: string, click: BattlePoint, terrain?: BattleTerrain): BattleLadderQuote {
  const unit = state.units.find(({ id }) => id === unitId)
  if (!unit || state.result) return { ticks: 0, error: 'Select a capable foot unit.' }
  if (unit.allied) return { ticks: 0, error: 'The allied unit acts independently.' }
  const { entry, ticks, error, accelerated } = ladderSite(state, unit, click, terrain)
  return { entry, ticks, error, accelerated }
}

export function threatenedWorkSite(state: BattleState, unit: BattleUnit, point: BattlePoint, terrain?: BattleTerrain): boolean {
  return state.units.some((enemy) => enemy.side !== unit.side && isCombatant(enemy)
    && ((distance(unit.position, enemy.position) <= MELEE_RANGE && hasLineOfSight(state, unit.position, enemy.position, terrain))
      || (distance(point, enemy.position) <= MELEE_RANGE && hasLineOfSight(state, point, enemy.position, terrain))))
}

function constructionSiteError(state: BattleState, unit: BattleUnit, point: BattlePoint, radius: number, terrain?: BattleTerrain): string | null {
  const passable = (sample: BattlePoint) => Number.isFinite(battleTravelCost(state, sample, terrain))
  if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)
    || !footprintFits(point, radius, passable)) return 'Cannot build here.'
  const gate = state.spec.gate
  if (gate && distance(point, gate.position) <= radius + 10) return 'Leave a passage at the gate.'
  const structures = state.structures ?? []
  if (structures.some((built) => distance(point, built.position) < radius + built.radius + 1)
    || state.units.some((other) => other.id !== unit.id && isPresent(other)
      && (distance(point, other.position) < radius + 3 || (other.order.type === 'build'
        && distance(point, other.order.to) < radius + BATTLE_CONSTRUCTIONS[other.order.structure].radius + 1)))
    || state.pending.some(({ unitId, order }) => unitId !== unit.id && order.type === 'build'
      && distance(point, order.to) < radius + BATTLE_CONSTRUCTIONS[order.structure].radius + 1)) return 'Site occupied.'
  return threatenedWorkSite(state, unit, point, terrain) ? 'Enemy nearby.' : null
}

const CONSTRUCTION_REACH = 14

function canReachWork(state: BattleState, from: BattlePoint, site: BattlePoint, terrain?: BattleTerrain): boolean {
  return distance(from, site) <= CONSTRUCTION_REACH + EPSILON && hasLineOfSight(state, from, site, terrain)
    && footprintLineFits(from, site, sample => Number.isFinite(battleTravelCost(state, sample, terrain)))
}

function constructionApproach(state: BattleState, unit: BattleUnit, site: BattlePoint, radius: number, terrain?: BattleTerrain) {
  const toward = direction(site, unit.position)
  const across = tangent(toward)
  // Prefer a work position on the near side of the footprint. A wall,
  // stream or another formation may put the usable approach on a different side.
  const candidates = [site]
  for (const distanceFromSite of [radius + 1, CONSTRUCTION_REACH]) {
    for (const degrees of [0, -45, 45, -90, 90, -135, 135, 180]) {
      const radians = degrees * Math.PI / 180
      candidates.push(add(site, scale(add(scale(toward, Math.cos(radians)), scale(across, Math.sin(radians))), distanceFromSite)))
    }
  }
  candidates.sort((a, b) => distance(unit.position, a) - distance(unit.position, b))
  let best: { destination: BattlePoint; path: BattlePoint[] } | undefined
  let cost = Infinity
  for (const destination of candidates) {
    if (distance(unit.position, destination) * MIN_BATTLE_TRAVEL_COST >= cost) break
    if (!formationFits(state, destination, terrain) || formationsOverlap(state, unit, destination, terrain, unit.side)
      || !canReachWork(state, destination, site, terrain) || threatenedWorkSite(state, { ...unit, position: destination }, site, terrain)) continue
    const clearance = unit.formation === 'column' ? 1.5 : 2
    // The usual coarse samples can miss a tight bend at the edge of water.
    const path = findBattleRoute(state, unit.position, destination, terrain, clearance, { maxSampleDistance: 0.4 })
    if (!path) continue
    const routeCost = battlePathCost(state, unit.position, path, terrain)
    if (routeCost >= cost) continue
    best = { destination, path }
    cost = routeCost
  }
  return best
}

type ConstructionQuote = { supplies: number; cost: number; ticks: number; radius: number; error: string | null } &
  ({ destination: BattlePoint; path: BattlePoint[] } | { destination?: undefined; path?: undefined });

export function constructionQuote(state: BattleState, unit: BattleUnit | undefined, kind: BattleStructureKind, point: BattlePoint,
  terrain?: BattleTerrain, approach: 'plan' | 'work' | 'site' = 'plan'): ConstructionQuote {
  const rule = Object.hasOwn(BATTLE_CONSTRUCTIONS, kind) ? BATTLE_CONSTRUCTIONS[kind] : undefined
  const supplies = unit?.kind === 'ENG' ? unit.supplies ?? BATTLE_ENGINEER_SUPPLIES : 0
  const estimate = { supplies, cost: rule?.cost ?? 0, ticks: rule?.ticks ?? 0, radius: rule?.radius ?? 0 }
  if (!unit || state.result || unit.kind !== 'ENG' || !isPresent(unit) || !rule) return { ...estimate, error: 'A capable engineer unit is required.' }
  if (unit.construction) return { ...estimate, error: 'Engineers are already building.' }
  if (supplies < rule.cost) return { ...estimate, error: 'Insufficient materials.' }
  const error = constructionSiteError(state, unit, point, rule.radius, terrain)
  if (error || approach === 'site' || canReachWork(state, unit.position, point, terrain)) return { ...estimate, error }
  if (approach === 'work') return { ...estimate, error: 'Cannot build here.' }
  const route = constructionApproach(state, unit, point, rule.radius, terrain)
  return route ? { ...estimate, ...route, error: null } : { ...estimate, error: 'There is no clear route to the work site.' }
}

export function battleConstructionQuote(state: BattleState, unitId: string, kind: BattleStructureKind, point: BattlePoint, terrain?: BattleTerrain): ConstructionQuote {
  const unit = state.units.find(({ id }) => id === unitId)
  if (unit?.allied) return { ...constructionQuote(state, undefined, kind, point, terrain), error: 'The allied unit acts independently.' }
  return constructionQuote(state, unit, kind, point, terrain)
}

export function beginConstruction(state: BattleState, unit: BattleUnit, order: Extract<BattleOrder, { type: 'build' }>, terrain?: BattleTerrain): boolean {
  const quote = constructionQuote(state, unit, order.structure, order.to, terrain, 'work')
  if (quote.error) return false
  unit.supplies = quote.supplies - quote.cost
  unit.construction = { kind: order.structure, position: order.to, startedTick: state.tick, completeTick: state.tick + quote.ticks }
  return true
}

export function progressConstruction(state: BattleState, unit: BattleUnit, construction: BattleConstruction, terrain?: BattleTerrain): void {
  const { kind, position, completeTick, startedTick } = construction
  if (threatenedWorkSite(state, unit, position, terrain)) return hold(unit)
  if (state.tick < completeTick) return
  const { radius } = BATTLE_CONSTRUCTIONS[kind]
  if (!constructionSiteError(state, unit, position, radius, terrain) && canReachWork(state, unit.position, position, terrain)) {
    const structure = { id: `${unit.id}:construction:${startedTick}`, kind, side: unit.side, position, facing: unit.facing, radius, builderId: unit.id }
    const built = (state.structures ??= [])
    built.push(structure)
    state.logs.push({ type: 'construction', tick: state.tick, unitId: unit.id, structure })
  }
  hold(unit)
}

export function nearStructure(state: BattleState, point: BattlePoint, kind: BattleStructureKind, side: BattleSide): boolean {
  return state.structures?.some((structure) => structure.kind === kind && structure.side === side
    && distance(point, structure.position) <= structure.radius + EPSILON) ?? false
}
