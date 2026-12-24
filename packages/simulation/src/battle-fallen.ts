import type { BattlePoint, BattleSide, BattleState, BattleUnit } from './battle'

export interface BattleFallenBatch {
  tick: number
  unitId: string
  side: BattleSide
  faction?: number
  position: BattlePoint
  facing: BattlePoint
  wallHeight: number
  first: number
  count: number
  capacity: number
  mounted: boolean
}

const MAX_FALLEN = 320

/** Record where a visible figure was lost, independently of camera, frame rate or routing. */
export function recordBattleLoss(state: BattleState, unit: BattleUnit, damage: number, capacity: number, wallHeight: number,
  mounted: boolean): number {
  const first = Math.ceil(capacity * unit.strength / 100)
  const count = Math.ceil(capacity * (unit.strength + damage) / 100) - first
  if (!count || state.spec.tacticalRules !== 'paced') return count

  const fallen = [...(state.fallen ?? []), {
    tick: state.tick, unitId: unit.id, side: unit.side, faction: unit.faction,
    position: unit.position, facing: unit.facing, wallHeight, first, count, capacity, mounted,
  }]
  let retained = count
  let start = fallen.length - 1
  while (start > 0 && retained + fallen[start - 1].count <= MAX_FALLEN) retained += fallen[--start].count
  state.fallen = start ? fallen.slice(start) : fallen
  return count
}
