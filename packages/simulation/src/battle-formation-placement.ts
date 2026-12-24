import type { BattlePoint, BattleSide, BattleState, BattleTerrain, BattleUnit } from './battle-model'
import { add, battleTravelCost, crossesWall, distance } from './battle-navigation'
import { footprintFits } from './battle-placement'
import { EPSILON } from './battle-rules'
import { battleUnitVisibleTo } from './battle-targeting'
import { isPresent } from './battle-units'

export function formationRadius(state: BattleState, point: BattlePoint, terrain?: BattleTerrain): number {
  const gate = state.spec.gate
  if ((gate && distance(point, gate.position) <= 12) || state.spec.siege?.entries.some((entry) => entry.kind === 'gate' && distance(point, entry.position) <= 12)) return 2.5
  return [[-4, 0], [4, 0], [0, -4], [0, 4]].some(([x, z]) => !Number.isFinite(battleTravelCost(state, add(point, [x, z]), terrain))) ? 2 : 4
}

export function formationFits(state: BattleState, point: BattlePoint, terrain?: BattleTerrain): boolean {
  return footprintFits(point, formationRadius(state, point, terrain), (sample) => (
    Number.isFinite(battleTravelCost(state, sample, terrain)) && !crossesWall(state, point, sample)
  ))
}

export function formationsOverlap(state: BattleState, unit: BattleUnit, point: BattlePoint, terrain?: BattleTerrain, viewer?: BattleSide): boolean {
  const radius = formationRadius(state, point, terrain)
  return state.units.some((other) => other.id !== unit.id && !other.wallStationId && isPresent(other)
    && distance(other.position, point) < radius + formationRadius(state, other.position, terrain) - EPSILON
    && (!viewer || battleUnitVisibleTo(state, other, viewer, terrain)))
}
