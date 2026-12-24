import { expect, it } from 'vitest'
import { createBattle, issueBattleOrder, stepBattle, withdrawBattleSide,
  type BattleSpec, type BattleTerrain } from './battle'
import { distance } from './battle-navigation'
import { createBattleReplay, stepBattleReplay } from './battle-replay'

const narrowStreet: BattleTerrain = { costAt: ([x, z]) => x >= 50 && x <= 100 && Math.abs(z - 80) > 3.8 ? Infinity : 1 }

function siege(blockerSide: 'attacker' | 'defender' = 'attacker') {
  const spec: BattleSpec = {
    id: 'narrow-street', kind: 'assault', size: [180, 160], approach: [1, 0],
    gate: { position: [100, 80], courtyard: [125, 80], openingWidth: 8, wallWidth: 60, depth: 44, strength: 100 },
    units: [
      { id: 'ram', kind: 'RAM', side: 'attacker', position: [68, 80], strength: 100 },
      { id: 'shield', kind: 'H', side: blockerSide, position: [86, 80], strength: 100 },
      { id: 'infantry', kind: 'H', side: 'attacker', position: [45, 59], strength: 100 },
      { id: 'guard', kind: 'P', side: 'defender', position: [123, 80], strength: 100 },
    ],
  }
  return createBattle(spec)
}

it('parts a holding formation for a player-controlled ram and never pushes the enemy in the same lane', () => {
  const friendly = siege()
  const hostile = siege('defender')
  const opening = structuredClone(friendly)
  expect(issueBattleOrder(friendly, 'ram', { type: 'gate' }, narrowStreet)).toBe(true)
  expect(issueBattleOrder(hostile, 'ram', { type: 'gate' }, narrowStreet)).toBe(true)
  let yielded = false
  for (let tick = 0; tick < 240; tick++) {
    for (const battle of [friendly, hostile]) {
      const before = battle.units[1].position
      stepBattle(battle, narrowStreet, [])
      const [mover, blocker] = battle.units
      yielded ||= blocker.trafficYield?.forUnitId === mover.id
      expect(distance(before, blocker.position)).toBeLessThan(0.36)
      expect(narrowStreet.costAt(mover.position)).toBe(1)
      expect(narrowStreet.costAt(blocker.position)).toBe(1)
    }
  }
  expect(yielded).toBe(true)
  expect(friendly.gateStrength).toBeLessThan(100)
  expect(friendly.units[1].order.type).toBe('hold')
  expect(hostile.gateStrength).toBe(100)
  expect(hostile.units[1].position).toEqual([86, 80])
  expect(hostile.units[1].trafficYield).toBeUndefined()

  withdrawBattleSide(friendly, 'defender')
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: friendly }, narrowStreet)!
  while (replay.status === 'running') stepBattleReplay(replay)
  expect(replay.status).toBe('complete')
  expect(replay.state).toEqual(friendly)
})

it('lets opposing friendly movements share a narrow dry corridor without crossing the riverbanks', () => {
  const water: BattleTerrain = { costAt: ([x, z]) => x >= 52 && x <= 103 && Math.abs(z - 80) > 2.8 ? Infinity : 1 }
  const state = createBattle({ id: 'opposing-columns', kind: 'field', size: [170, 160], approach: [1, 0], units: [
    { id: 'eastbound', kind: 'L', side: 'attacker', position: [57, 80], strength: 100 },
    { id: 'westbound', kind: 'L', side: 'attacker', position: [98, 80], strength: 100 },
    { id: 'enemy', kind: 'H', side: 'defender', position: [132, 124], strength: 100 },
  ] })
  expect(issueBattleOrder(state, 'eastbound', { type: 'move', to: [115, 80] }, water)).toBe(true)
  expect(issueBattleOrder(state, 'westbound', { type: 'move', to: [41, 80] }, water)).toBe(true)
  const [eastbound, westbound] = state.units
  for (let tick = 0; tick < 470; tick++) {
    stepBattle(state, water, [])
    expect(water.costAt(eastbound.position)).toBe(1)
    expect(water.costAt(westbound.position)).toBe(1)
    expect(distance(eastbound.position, westbound.position)).toBeGreaterThanOrEqual(2)
  }
  expect(eastbound.position).toEqual([115, 80])
  expect(westbound.position).toEqual([41, 80])
})

it('preserves a ram’s working angle when allies move past its occupied gate approach', () => {
  const terrain = { costAt: () => 1 }
  const state = siege()
  state.units[0].position = [93, 80]
  state.units[1].position = [82, 80]
  expect(issueBattleOrder(state, 'ram', { type: 'gate' }, terrain)).toBe(true)
  expect(issueBattleOrder(state, 'shield', { type: 'move', to: [96, 80] }, terrain)).toBe(true)
  for (let tick = 0; tick < 140; tick++) stepBattle(state, terrain, [])
  expect(state.gateStrength).toBe(46)
  expect(distance(state.units[0].position, state.spec.gate!.position)).toBeLessThanOrEqual(7)
})

it('preserves movement from a recorded battle saved before yielding was enabled', () => {
  const state = siege()
  const opening = structuredClone(state)
  expect(issueBattleOrder(state, 'ram', { type: 'gate' }, narrowStreet)).toBe(true)
  for (let tick = 0; tick < 100; tick++) stepBattle(state, narrowStreet, [], { replay: true })
  expect(state.trafficRulesFrom).toBeUndefined()
  expect(state.gateStrength).toBe(100)
  const resumed = structuredClone(state)
  withdrawBattleSide(state, 'defender')
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state }, narrowStreet)!
  while (replay.status === 'running') stepBattleReplay(replay)
  expect(replay.status).toBe('complete')
  expect(replay.state).toEqual(state)

  for (let tick = 0; tick < 160; tick++) stepBattle(resumed, narrowStreet, [])
  expect(resumed.trafficRulesFrom).toBe(101)
  expect(resumed.gateStrength).toBeLessThan(100)
  withdrawBattleSide(resumed, 'defender')
  const resumedReplay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: resumed }, narrowStreet)!
  while (resumedReplay.status === 'running') stepBattleReplay(resumedReplay)
  expect(resumedReplay.status).toBe('complete')
  expect(resumedReplay.state).toEqual(resumed)
})
