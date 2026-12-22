import { expect, it } from 'vitest'
import { createBattle, stepBattle, withdrawBattleSide, type BattleSpec } from './battle'
import { recordBattleLoss } from './battle-fallen'
import { createBattleReplay, stepBattleReplay } from './battle-replay'

const spec: BattleSpec = {
  id: 'fallen', kind: 'field', tacticalRules: 'paced', size: [80, 60], approach: [1, 0],
  units: [
    { id: 'a', side: 'attacker', faction: 1, kind: 'L', strength: 100, position: [36, 30] },
    { id: 'd', side: 'defender', faction: 6, kind: 'P', strength: 100, position: [41, 30] },
  ],
}

it('records lost figures at the clash and recreates the same batches from the battle replay', () => {
  const start = createBattle(spec)
  const battle = structuredClone(start)
  const terrain = { costAt: () => 1 }
  for (let tick = 0; tick < 40; tick++) stepBattle(battle, terrain, [])
  expect(battle.fallen).toEqual(expect.arrayContaining([
    expect.objectContaining({ tick: 40, unitId: 'a', faction: 1, position: [36, 30] }),
    expect.objectContaining({ tick: 40, unitId: 'd', faction: 6, position: [41, 30] }),
  ]))
  for (const batch of battle.fallen!) {
    const troop = battle.units.find(({ id }) => id === batch.unitId)!
    expect(batch.first).toBe(Math.ceil(batch.capacity * troop.strength / 100))
    expect(batch.count).toBe(batch.capacity - batch.first)
  }
  withdrawBattleSide(battle, 'defender')
  const replay = createBattleReplay({ kind: 'land', state: start }, { kind: 'land', state: battle }, terrain)!
  while (replay.status === 'running') stepBattleReplay(replay)
  expect(replay.status).toBe('complete')
  expect(replay.state).toMatchObject({ fallen: battle.fallen })
})

it('bounds the number of bodies retained and leaves a unit with no lost figures unrecorded', () => {
  const battle = createBattle(spec)
  const soldier = battle.units[0]
  soldier.strength = 99
  recordBattleLoss(battle, soldier, 1, 50, 0, false)
  expect(battle.fallen).toBeUndefined()

  soldier.strength = 50
  for (let tick = 1; tick <= 20; tick++) {
    battle.tick = tick
    recordBattleLoss(battle, soldier, 50, 50, 0, false)
  }
  const fallen = battle.fallen!
  expect(fallen.at(-1)?.tick).toBe(20)
  expect(fallen[0].tick).toBeGreaterThan(1)
  expect(fallen.reduce((count, batch) => count + batch.count, 0)).toBeLessThanOrEqual(320)
})
