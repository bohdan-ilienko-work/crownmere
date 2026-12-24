import { createBattle, stepBattle } from './battle'
import type { BattleSide, BattleState, BattleTerrain, BattleUnitSpec, LandUnitKind } from './battle'

export const flat: BattleTerrain = { costAt: () => 1 }
export const squad = (id: string, side: BattleSide, kind: LandUnitKind, x: number, y = 100): BattleUnitSpec =>
  ({ id, side, kind, strength: 100, position: [x, y] })

export function field(...units: BattleUnitSpec[]) {
  return createBattle({ id: 'flank', kind: 'field', size: [250, 200], tacticalRules: 'paced', approach: [1, 0], units })
}

export function run(state: BattleState, ticks: number, terrain = flat, side: BattleSide = 'attacker') {
  for (let i = 0; i < ticks; i++) stepBattle(state, terrain, [side])
}
