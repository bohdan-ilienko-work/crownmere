import { assaultLadder, structureAim, wallHeight, wallPosition, wallSegment } from './battle-fortifications'
import type { GateTarget } from './battle-fortifications'
import type {
  BattleMountGroup, BattlePoint, BattleSide, BattleState, BattleTerrain, BattleUnit, LandUnitKind,
} from './battle-model'
import {
  add, battlePathCost, battleWallProjection, compareBattleIds, crossesWall, direction, distance, dot, scale,
  subtract, tangent,
} from './battle-navigation'
import { EPSILON, MELEE_RANGE, WALL_ASSAULT_TICKS } from './battle-rules'
import {
  landUnitIsHeavyEngine, landUnitIsLobArtillery, landUnitIsRangedSiege, siegeWeaponProfile,
} from './battle-siege-weapons'
import {
  battleUnitCombatKind, battleUnitFootCohort, battleUnitIsMounted, HOLD, isCombatant, isPresent, opposite,
} from './battle-units'
import { landWeatherModifiers } from './battle-weather'
import type { BattleWeather } from './battle-weather'

const WOODLAND_SPOT_RANGE = 24

export function battleWeaponStructureRange(state: Pick<BattleState, 'spec' | 'ballistaRangeRules'>, kind: LandUnitKind): number | undefined {
  const weapon = siegeWeaponProfile(kind)
  if (!weapon) return undefined
  const range = kind === 'BAL' && !state.ballistaRangeRules ? 72 : weapon.structureRange
  return range * landWeatherModifiers(state.spec.weather, kind).range
}

export function gateRange(state: BattleState, unit: BattleUnit): number {
  const weapon = battleWeaponStructureRange(state, unit.kind)
  if (weapon !== undefined) return weapon
  if (unit.kind === 'S') return 14
  return unit.kind === 'RAM' ? 7 : 8
}

export function canHitGate(state: BattleState, unit: BattleUnit, point: BattlePoint, gate: GateTarget, terrain?: BattleTerrain): boolean {
  const centerDistance = distance(point, gate.position)
  if (gate.towerRadius !== undefined && centerDistance <= gate.towerRadius + 0.2) return false
  const aim = structureAim(point, gate)
  const gap = distance(point, aim)
  const range = gateRange(state, unit)
  const weapon = siegeWeaponProfile(unit.kind)
  const lob = landUnitIsLobArtillery(unit.kind)
  const effectiveRange = weapon && (lob || state.spec.naturalRelief)
    ? battleRangeAtHeight(range, heightDifference(point, aim, terrain), Boolean(state.spec.siege?.walls?.length),
      state.ballistaRangeRules ? unit.kind : undefined)
    : range
  if (gap > effectiveRange + EPSILON || (gate.towerRadius === undefined && dot(subtract(point, gate.position), gate.inward) >= 0)) return false
  if (!weapon) return !(gate.section || gate.towerRadius !== undefined) || !crossesWall(state, point, aim)
  if (gap < weapon.minimumRange) return false
  return lob ? lobTrajectoryClear(state, point, aim, groundElevation(point, terrain) + weapon.launchHeight,
    groundElevation(aim, terrain) + (gate.strikeHeight ?? 1.3), weapon.arcHeight, terrain) : hasLineOfSight(state, point, aim, terrain)
}

function terrainBlocksBattleSight(state: BattleState, a: BattlePoint, b: BattlePoint, terrain?: BattleTerrain): boolean {
  if (!terrain?.blocksSight) return false
  let destroyed: Set<string> | undefined
  for (const { id, strength } of state.spec.siege?.towers ?? []) {
    if ((state.towerStrengths?.[id] ?? strength) <= 0) (destroyed ??= new Set()).add(id)
  }
  return terrain.blocksSight(a, b, destroyed)
}

export function hasLineOfSight(state: BattleState, a: BattlePoint, b: BattlePoint, terrain?: BattleTerrain): boolean {
  return !crossesWall(state, a, b) && !terrainBlocksBattleSight(state, a, b, terrain)
}

export function groundElevation(point: BattlePoint, terrain?: BattleTerrain): number {
  const elevation = terrain?.elevationAt?.(point) ?? 0
  return Number.isFinite(elevation) ? elevation : 0
}

function lobTrajectoryClear(state: BattleState, from: BattlePoint, to: BattlePoint, fromElevation: number,
  toElevation: number, arcHeight: number, terrain?: BattleTerrain): boolean {
  const flightHeight = (t: number) => fromElevation + (toElevation - fromElevation) * t + 4 * arcHeight * t * (1 - t)
  if (crossesWall(state, from, to, undefined, (point, wall, t) => flightHeight(t) >= groundElevation(point, terrain) + wall.height)
    || terrainBlocksBattleSight(state, from, to, terrain)) return false
  if (!terrain?.elevationAt) return true
  const ray = subtract(to, from)
  const samples = Math.ceil(distance(from, to) / 3)
  for (let i = 1; i < samples; i++) {
    const t = i / samples
    if (flightHeight(t) < groundElevation(add(from, scale(ray, t)), terrain)) return false
  }
  return true
}

export function heightDifference(from: BattlePoint, to: BattlePoint, terrain?: BattleTerrain): number {
  if (!terrain?.elevationAt) return 0
  const difference = terrain.elevationAt(from) - terrain.elevationAt(to)
  return Number.isFinite(difference) ? difference : 0
}

export function battleRangeAtHeight(range: number, elevation: number, layered: boolean, kind?: LandUnitKind): number {
  // The flatter bolt trajectory responds less to slopes than arrows and lobbed shots.
  if (kind === 'BAL') return range + Math.max(-3, Math.min(6, elevation * 2))
  const bonus = Math.max(layered ? -12 : -8, Math.min(layered ? 22 : 12, elevation * (layered ? 5 : 4)))
  return range + bonus
}

export function battleUnitElevation(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): number {
  return groundElevation(unit.position, terrain) + wallHeight(state, unit)
}

export function unitSightPoint(state: BattleState, unit: BattleUnit): BattlePoint {
  if (unit.wallWalk) {
    const wall = wallSegment(state, unit.wallWalk.wallId)
    return wall ? battleWallProjection(wall, unit.position).position : unit.position
  }
  const transit = unit.wallTraversal
  if (transit?.direction === 'assault' && transit.ticks >= WALL_ASSAULT_TICKS * 0.3 && transit.ticks <= WALL_ASSAULT_TICKS * 0.7) {
    return assaultLadder(state, transit.id)?.position ?? unit.position
  }
  const post = wallPosition(state, transit ? (wallHeight(state, unit) >= 2 ? transit.id : undefined) : unit.wallStationId)
  const wall = wallSegment(state, post?.wallId)
  if (post && wall) return battleWallProjection(wall, post.position).position
  const gate = state.spec.gate
  if (post && gate) {
    const inward = direction(gate.position, gate.courtyard)
    const isAcross = post.wall === 'left' || post.wall === 'right'
    const axis = isAcross ? tangent(inward) : inward
    const near = dot(subtract(post.position, gate.position), axis)
    const halfWidth = (gate.wallWidth ?? 64) / 2
    const edge = isAcross ? (post.wall === 'left' ? -halfWidth : halfWidth) : post.wall === 'front' ? 0 : gate.depth ?? 0
    return add(post.position, scale(axis, edge - near))
  }
  return unit.position
}

export function battleBaseAttackRange(kind: LandUnitKind, weather?: BattleWeather): number {
  const base = siegeWeaponProfile(kind)?.range ?? (kind === 'RB' ? 44 : kind === 'B' ? 56 : MELEE_RANGE)
  return base * landWeatherModifiers(weather, kind).range
}

export function attackRange(unit: BattleUnit): number {
  return battleBaseAttackRange(battleUnitCombatKind(unit))
}

export function battleUnitAttackRange(state: Pick<BattleState, 'spec' | 'ballistaRangeRules'>, unit: BattleUnit): number {
  if (unit.kind === 'BAL' && !state.ballistaRangeRules) return 84 * landWeatherModifiers(state.spec.weather, unit.kind).range
  return battleBaseAttackRange(battleUnitCombatKind(unit), state.spec.weather)
}

export function inWoodlandCover(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  return unit.order.type === 'hold' && !unit.wallStationId && !unit.wallTraversal && !unit.wallWalk && !battleUnitIsMounted(unit) && !landUnitIsHeavyEngine(unit.kind)
    && (unit.revealedUntil ?? 0) <= state.tick && !!terrain?.forestAt?.(unit.position)
}

export function battleUnitVisibleTo(state: BattleState, unit: BattleUnit, viewer: BattleSide, terrain?: BattleTerrain): boolean {
  if (unit.side === viewer) return true
  const hidden = inWoodlandCover(state, unit, terrain)
  const mist = state.spec.weather === 'mist'
  if (!mist && !hidden) return true
  // Scouts can reveal a target to the whole line. A shot still needs a clear line of fire.
  const sight = hidden ? (mist ? 16 : WOODLAND_SPOT_RANGE) : 90
  return state.units.some((observer) => observer.side === viewer && isCombatant(observer)
    && distance(observer.position, unit.position) <= sight
    && (!hidden || hasLineOfSight(state, observer.position, unit.position, terrain)))
}

export function battleMountGroupVisibleTo(state: BattleState, group: BattleMountGroup, viewer: BattleSide, terrain?: BattleTerrain): boolean {
  if (!group.count && !group.fallen) return false
  if (group.side === viewer || state.spec.weather !== 'mist') return true
  return state.units.some(observer => observer.side === viewer && isCombatant(observer)
    && (distance(observer.position, group.position) <= 90 && hasLineOfSight(state, observer.position, group.position, terrain)
      || observer.footPosition && distance(observer.footPosition, group.position) <= 90
        && hasLineOfSight(state, observer.footPosition, group.position, terrain)))
}

export function prepareWoodlandAmbushes(state: BattleState, terrain?: BattleTerrain): void {
  if (!terrain?.forestAt) return
  for (const unit of state.units) {
    if (!isCombatant(unit) || !inWoodlandCover(state, unit, terrain)) delete unit.ambushReady
    else if (!unit.ambushReady && !battleUnitVisibleTo(state, unit, opposite(unit.side), terrain)) unit.ambushReady = true
  }
}

export function inRange(state: BattleState, unit: BattleUnit, enemy: BattleUnit, terrain?: BattleTerrain, range?: number): boolean {
  if (inRangeFromPosition(state, unit, enemy, terrain, range)) return true
  const foot = battleUnitFootCohort(unit)
  const enemyFoot = battleUnitFootCohort(enemy)
  return Boolean(foot && inRangeFromPosition(state, foot, enemy, terrain, range)
    || enemyFoot && (inRangeFromPosition(state, unit, enemyFoot, terrain, range)
      || foot && inRangeFromPosition(state, foot, enemyFoot, terrain, range)))
}

export function inRangeFromPosition(state: BattleState, unit: BattleUnit, enemy: BattleUnit, terrain?: BattleTerrain,
  range = battleUnitAttackRange(state, unit)): boolean {
  const gap = distance(unit.position, enemy.position)
  const elevation = battleUnitElevation(state, unit, terrain) - battleUnitElevation(state, enemy, terrain)
  const layered = Boolean(state.spec.siege?.walls?.length)
  const effectiveRange = range > MELEE_RANGE
    ? battleRangeAtHeight(range, elevation, layered, state.ballistaRangeRules ? unit.kind : undefined) : range
  const meleeReach = range > MELEE_RANGE || (!unit.wallStationId && !enemy.wallStationId
    && Math.abs(wallHeight(state, unit) - wallHeight(state, enemy)) < 1.65)
  const from = unitSightPoint(state, unit)
  const to = unitSightPoint(state, enemy)
  const weapon = range > MELEE_RANGE ? siegeWeaponProfile(unit.kind) : undefined
  if (!isPresent(enemy) || gap > effectiveRange + EPSILON || !meleeReach || gap < (weapon?.minimumRange ?? 0)
    || (gap > MELEE_RANGE && !battleUnitVisibleTo(state, enemy, unit.side, terrain))) return false
  if (weapon?.arcHeight) return lobTrajectoryClear(state, from, to, battleUnitElevation(state, unit, terrain) + weapon.launchHeight,
    battleUnitElevation(state, enemy, terrain) + 1, weapon.arcHeight, terrain)
  const raisedShot = layered && range > MELEE_RANGE && (wallHeight(state, unit) > 0 || wallHeight(state, enemy) > 0)
  const start = raisedShot ? battleUnitElevation(state, unit, terrain) : 0
  return !crossesWall(state, from, to, undefined, raisedShot
      ? (point, wall, fraction) => start - elevation * fraction + 0.6 >= (terrain?.elevationAt?.(point) ?? 0) + wall.height
      : undefined)
    && !terrainBlocksBattleSight(state, from, to, terrain)
    && (range > MELEE_RANGE || !terrain || Number.isFinite(battlePathCost(state, unit.position, [enemy.position], terrain)))
}

export function looseMountGroup(state: BattleState, id: string): BattleMountGroup | undefined {
  return state.looseMounts?.find(group => group.id === id && group.count > 0)
}

function mountTarget(group: BattleMountGroup): BattleUnit {
  return { id: group.id, kind: 'R', side: group.side, faction: group.faction, position: group.position, facing: group.facing,
    strength: 100, morale: 100, shield: 0, rallied: false, order: HOLD, path: [], destination: null }
}

export function attackTarget(state: BattleState, id: string): BattleUnit | undefined {
  const unit = state.units.find(unit => unit.id === id)
  if (unit) return unit
  const group = looseMountGroup(state, id)
  return group && mountTarget(group)
}

export function attackTargetVisible(state: BattleState, target: BattleUnit, viewer: BattleSide, terrain?: BattleTerrain): boolean {
  const group = looseMountGroup(state, target.id)
  return group ? battleMountGroupVisibleTo(state, group, viewer, terrain) : battleUnitVisibleTo(state, target, viewer, terrain)
}

export function nearbyMeleeOpponent(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain, restrictToOrder = false): BattleUnit | undefined {
  if (!isPresent(unit)) return
  const preferred = unit.order.type === 'attack' ? unit.order.targetId : undefined
  let nearest: BattleUnit | undefined
  let best = Infinity
  for (const enemy of state.units) {
    if (enemy.side === unit.side || !isPresent(enemy)) continue
    // A formation on a parapet can fight only its own contested landing.
    if (unit.wallStationId || unit.wallTraversal?.direction === 'assault') {
      if ((!unit.wallTraversal && enemy.wallTraversal?.contestedBy === unit.id)
        || (unit.wallTraversal?.contestedBy === enemy.id && !enemy.wallTraversal)) return enemy
      continue
    }
    if (restrictToOrder && preferred && enemy.id !== preferred) continue
    const gap = Math.min(distance(unit.position, enemy.position), enemy.footPosition ? distance(unit.position, enemy.footPosition) : Infinity)
    if (gap > MELEE_RANGE + EPSILON || !inRange(state, unit, enemy, terrain, MELEE_RANGE)) continue
    if (enemy.id === preferred) return enemy
    if (!nearest || gap < best || gap === best && compareBattleIds(enemy, nearest) < 0) {
      nearest = enemy
      best = gap
    }
  }
  return nearest
}

// Use the very same contact for the damage roll, weapon in hand and replay.
export function daggerTarget(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  return unit.kind === 'B' || unit.kind === 'RB' ? nearbyMeleeOpponent(state, unit, terrain) : undefined
}

export function battleArcherInMelee(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): boolean {
  return Boolean(daggerTarget(state, unit, terrain))
}

export function battleUnitMeleeOpponent(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): string | undefined {
  if (!isCombatant(unit) || landUnitIsRangedSiege(unit.kind)) return
  if (unit.wallStationId || unit.wallTraversal?.direction === 'assault') {
    return nearbyMeleeOpponent(state, unit, terrain)?.id
  }
  const { order } = unit
  if (unit.wallTraversal || order.type === 'back' || order.type === 'build' || order.type === 'deploy-ladder'
    || order.type === 'climb' || order.type === 'wall' || order.type === 'wall-section' || order.type === 'siege-tower') return
  const dagger = daggerTarget(state, unit, terrain)
  if (order.type === 'gate' || order.type === 'move') {
    if (order.type === 'move' && !unit.groupMove) return
    if (dagger) return dagger.id
    if (!state.spec.siege?.walls?.length) return
  }
  return (dagger ?? (attackRange(unit) === MELEE_RANGE ? nearbyMeleeOpponent(state, unit, terrain, true) : undefined))?.id
}

export function closestTarget(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  return daggerTarget(state, unit, terrain) ?? targetInRange(state, unit, terrain)
}

export function targetInRange(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  const targetId = unit.order.type === 'attack' ? unit.order.targetId : undefined
  if (targetId) {
    const enemy = attackTarget(state, targetId)
    return enemy && enemy.side !== unit.side && attackTargetVisible(state, enemy, unit.side, terrain)
      && inRange(state, unit, enemy, terrain) ? enemy : undefined
  }
  const candidates = state.units.filter((enemy) => enemy.side !== unit.side && inRange(state, unit, enemy, terrain))
  return candidates.sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))[0]
}

export function breachContact(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): BattleUnit | undefined {
  if (!state.spec.siege?.walls?.length || !isCombatant(unit) || landUnitIsRangedSiege(unit.kind)) return undefined
  const enemy = closestTarget(state, unit, terrain)
  return enemy && (unit.kind === 'B' || unit.kind === 'RB' || distance(unit.position, enemy.position) <= MELEE_RANGE) ? enemy : undefined
}
