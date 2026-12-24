import { gapToLeg, nearest } from './battle-field-context'
import type { Command } from './battle-field-context'
import type { BattleOrder, BattlePoint, BattleState, BattleTerrain, BattleUnit } from './battle-model'
import { add, compareBattleIds, direction, distance, dot, scale, segmentCost, subtract, tangent } from './battle-navigation'
import { landUnitIsHeavyEngine, landUnitIsRangedSiege, siegeWeaponProfile } from './battle-siege-weapons'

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
