import { formationFits, formationsOverlap } from './battle-formation-placement'
import { attackLayer, wallPosition } from './battle-fortifications'
import type { GateTarget } from './battle-fortifications'
import type { BattlePoint, BattleState, BattleTerrain, BattleUnit, QueuedOrder } from './battle-model'
import {
  add, BATTLE_FRONT_GATE, direction, distance, findBattleRoute, insideBattleCourt, scale, tangent,
} from './battle-navigation'
import { landUnitIsLobArtillery, siegeWeaponProfile } from './battle-siege-weapons'
import {
  battleRangeAtHeight, battleUnitAttackRange, battleUnitElevation, battleUnitVisibleTo, canHitGate, gateRange,
  groundElevation, inRange,
} from './battle-targeting'
import { isCombatant, isPresent } from './battle-units'

export function gateSlot(state: BattleState, unit: BattleUnit, gate: GateTarget, terrain?: BattleTerrain): { point: BattlePoint; path: BattlePoint[] } | null {
  const axis = gate.inward
  const across = tangent(axis)
  if (landUnitIsLobArtillery(unit.kind)) {
    const weapon = siegeWeaponProfile(unit.kind)
    const range = gateRange(state, unit)
    const spots: BattlePoint[] = []
    const depths = [0.87 * range, 0.72 * range, 0.54 * range, weapon.minimumRange + 3]
    if (unit.kind === 'TREB') depths.unshift(0.96 * range)
    for (const depth of depths) {
      for (const offset of [0, -13, 13, -26, 26]) {
        spots.push(add(gate.position, add(scale(axis, -depth - (gate.towerRadius ?? 0)), scale(across, offset))))
      }
    }
    return artilleryFiringSlot(state, unit, spots, (point) => canHitGate(state, unit, point, gate, terrain), terrain)
  }
  if (unit.kind === 'BAL') {
    const depths = gate.section || gate.towerRadius !== undefined ? [58, 42, 26, 17] : [58, 42, 26]
    if (state.ballistaRangeRules) {
      const range = gateRange(state, unit)
      depths.unshift(range - 3.5, range - 7)
    }
    for (const distanceFromGate of depths) {
      for (const offset of [0, -12, 12]) {
        const point = add(gate.position, add(scale(axis, -distanceFromGate - (gate.towerRadius ?? 0)), scale(across, offset)))
        if (!canHitGate(state, unit, point, gate, terrain)) continue
        const path = findBattleRoute(state, unit.position, point, terrain)
        if (path) return { point, path }
      }
    }
    return null
  }
  const index = state.units.filter((other) => other.side === unit.side && isPresent(other)).indexOf(unit)
  const slots = [0, -0.78, 0.78, -1.32, 1.32, -0.4, 0.4, 0]
  const radius = gateRange(state, unit) + (gate.towerRadius ?? 0) - 0.25
  const angle = slots[Math.max(0, index) % slots.length]
  for (const bearing of gate.id === BATTLE_FRONT_GATE ? [angle] : [angle, 0, -angle, -0.5, 0.5]) {
    const point = add(gate.position, add(scale(axis, -radius * Math.cos(bearing)), scale(across, radius * Math.sin(bearing))))
    const path = findBattleRoute(state, unit.position, point, terrain)
    if (path) return { point, path }
  }
  return null
}

export function attackDestination(state: BattleState, unit: BattleUnit, enemy: BattleUnit): BattlePoint {
  const post = wallPosition(state, enemy.wallStationId)
  if (!post) return enemy.position
  if (insideBattleCourt(state, unit.position)) return post.access
  return add(post.position, scale(direction(post.access, post.position), 8))
}

function artilleryFiringSlot(state: BattleState, unit: BattleUnit, spots: BattlePoint[], canFire: (p: BattlePoint) => boolean,
  terrain?: BattleTerrain): { point: BattlePoint; path: BattlePoint[] } | null {
  const layer = attackLayer(state, unit.position)
  const archers = unit.kind === 'TREB' ? state.units.filter(enemy => enemy.side !== unit.side && isCombatant(enemy)
    && (enemy.kind === 'B' || enemy.kind === 'RB') && battleUnitVisibleTo(state, enemy, unit.side, terrain))
    .map(enemy => ({ point: enemy.position, elevation: battleUnitElevation(state, enemy, terrain), range: battleUnitAttackRange(state, enemy) })) : []
  const layered = Boolean(state.spec.siege?.walls?.length)
  const candidates = spots.map(point => {
    const height = archers.length ? groundElevation(point, terrain) : 0
    // Keep a margin beyond the defenders' reach, including fire from walls.
    const exposure = Math.max(0, ...archers.map(enemy =>
      battleRangeAtHeight(enemy.range, enemy.elevation - height, layered) + 10 - distance(enemy.point, point)))
    return { point, exposure, distance: distance(unit.position, point) }
  }).sort((a, b) => a.exposure - b.exposure || a.distance - b.distance)
  for (const { point } of candidates) {
    if (attackLayer(state, point) !== layer || !freeSiegeSlot(state, unit, point, terrain, []) || !canFire(point)) continue
    const path = findBattleRoute(state, unit.position, point, terrain)
    if (path) return { point, path }
  }
  return null
}

export function artilleryAttackSlot(state: BattleState, unit: BattleUnit, enemy: BattleUnit, terrain?: BattleTerrain) {
  const weapon = siegeWeaponProfile(unit.kind)!
  const range = battleUnitAttackRange(state, unit)
  const outward = direction(enemy.position, unit.position)
  const across = tangent(outward)
  const spots: BattlePoint[] = []
  for (const radius of [range * 0.9, range * 0.7, range * 0.5, weapon.minimumRange + 6]) {
    for (const angle of [0, -0.3, 0.3, -0.65, 0.65, -1.15, 1.15]) {
      spots.push(add(enemy.position, add(scale(outward, radius * Math.cos(angle)), scale(across, radius * Math.sin(angle)))))
    }
  }
  return artilleryFiringSlot(state, unit, spots, (position) => inRange(state, { ...unit, position }, enemy, terrain), terrain)
}

export function freeSiegeSlot(state: BattleState, unit: BattleUnit, point: BattlePoint, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[], separation = 8): boolean {
  if (!formationFits(state, point, terrain) || formationsOverlap(state, unit, point, terrain, unit.side)) return false
  return !state.units.some((ally) => ally.side === unit.side && ally !== unit && isPresent(ally)
    && ally.destination && distance(ally.destination, point) < separation)
    && !planned.some(({ unitId, destination }) => destination && distance(destination, point) < separation
      && state.units.some((ally) => ally.id === unitId && ally.side === unit.side))
}
