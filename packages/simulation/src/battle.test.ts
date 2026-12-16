import { describe, expect, it } from 'vitest'
import { autoResolveBattle, createBattle, deployBattleUnit, issueBattleOrder, issueGroupBattleMove, resetBattleDeployment, stepBattle } from './battle'
import type { BattleSpec, BattleState, BattleTerrain, BattleUnitSpec } from './battle'
import { findBattleRoute } from './battle-navigation'

function field(units: BattleUnitSpec[]): BattleSpec {
  return { id: 'test-field', kind: 'field', size: [220, 140], approach: [1, 0], units }
}

function advance(state: BattleState, ticks: number, terrain?: BattleTerrain): void {
  for (let i = 0; i < ticks; i++) stepBattle(state, terrain, [])
}

function gateBattle(units: BattleUnitSpec[], strength = 100): BattleSpec {
  return {
    ...field(units),
    id: 'test-gate',
    kind: 'assault',
    gate: { position: [110, 70], courtyard: [142, 70], strength, wallWidth: 44, openingWidth: 8, depth: 36 },
  }
}

describe('land combat', () => {
  it('reproduces the four simultaneous contacts in GDD §38', () => {
    const state = createBattle(field([
      { id: 'otter-L', side: 'attacker', kind: 'L', strength: 80, position: [101, 70], facing: [1, 0] },
      { id: 'otter-R', side: 'attacker', kind: 'R', strength: 100, position: [119, 70], facing: [-1, 0] },
      { id: 'carp-P', side: 'defender', kind: 'P', strength: 100, position: [109, 70], facing: [-1, 0] },
    ]))
    const expected = [[81, 54, 72, 64], [62, 33, 65, 58], [44, 13, 59, 53], [26, 0, 54, 49]]
    for (const [pStrength, pMorale, lStrength, lMorale] of expected) {
      advance(state, 40)
      expect(state.units[2]).toMatchObject({ strength: pStrength, morale: pMorale })
      expect(state.units[0]).toMatchObject({ strength: lStrength, morale: lMorale })
    }
    expect(state.result).toMatchObject({ winner: 'attacker', tick: 160, units: { 'carp-P': 26, 'otter-L': 54, 'otter-R': 100 } })
  })

  it('applies orders at the next tick and preserves the previous valid order on rejection', () => {
    const state = createBattle(field([
      { id: 'frog', side: 'attacker', kind: 'L', strength: 80, position: [30, 70] },
      { id: 'carp', side: 'defender', kind: 'P', strength: 100, position: [190, 70] },
    ]))
    const terrain = { costAt: ([x]: readonly [number, number]) => x >= 20 && x <= 200 ? 1 : Infinity }
    expect(issueBattleOrder(state, 'frog', { type: 'move', to: [42, 70] }, terrain)).toBe(true)
    expect(issueBattleOrder(state, 'frog', { type: 'move', to: [0, 70] }, terrain)).toBe(false)
    expect(state.units[0].order).toEqual({ type: 'hold' })
    expect(state.units[0].position).toEqual([30, 70])
    advance(state, 20, terrain)
    expect(state.units[0].position[0]).toBeCloseTo(42)
    expect(state.units[0].order).toEqual({ type: 'hold' })
  })

  it('finds the cheaper road around brush and cannot cross an impassable bank', () => {
    const state = createBattle(field([]))
    const terrain: BattleTerrain = { costAt: ([x, z]) => x >= 100 ? Infinity : z <= 16 ? 0.7 : 1.5 }
    const path = findBattleRoute(state, [20, 24], [80, 24], terrain)
    expect(path?.some(([, z]) => z <= 16)).toBe(true)
    expect(path?.at(-1)).toEqual([80, 24])
    expect(findBattleRoute(state, [20, 24], [120, 24], terrain)).toBeNull()
  })

  it('opens the gate after 26 seconds on four regular attacks and transfers the orders to the courtyard', () => {
    const attackerPositions = [[102, 70], [104, 65], [104, 75], [109, 77]] as const
    const attackers: BattleUnitSpec[] = attackerPositions.map((position, index) => ({
      id: `frog-${index}`, side: 'attacker', kind: 'L', strength: 100, position,
    }))
    const state = createBattle(gateBattle([
      ...attackers,
      { id: 'guard', side: 'defender', kind: 'P', strength: 100, position: [141, 70] },
    ]))
    expect(issueBattleOrder(state, 'frog-0', { type: 'move', to: [130, 70] })).toBe(false)
    for (const unit of attackers) expect(issueBattleOrder(state, unit.id, { type: 'gate' })).toBe(true)
    advance(state, 519)
    expect(state.gateStrength).toBe(4)
    advance(state, 1)
    expect(state.gateStrength).toBe(0)
    expect(state.logs.find((entry) => entry.type === 'gate-open')).toEqual({ type: 'gate-open', tick: 520 })
    advance(state, 1)
    expect(state.units[0].order.type).toBe('move')
  })

  it('requires 200 uninterrupted ticks in the courtyard', () => {
    const state = createBattle(gateBattle([
      { id: 'frogs', side: 'attacker', kind: 'L', strength: 100, position: [142, 70] },
      { id: 'guard', side: 'defender', kind: 'P', strength: 100, position: [142, 90] },
    ], 0))
    advance(state, 199)
    expect(state.courtyardTicks).toBe(199)
    state.units[1].position = [142, 86]
    advance(state, 1)
    expect(state.courtyardTicks).toBe(0)
    state.units[1].position = [142, 90]
    advance(state, 200)
    expect(state.result).toMatchObject({ winner: 'attacker', reason: 'courtyard', tick: 400 })
  })

  it('replays the recorded auto orders in the same fixed-step engine without AI', () => {
    const spec = field([
      { id: 'frog-L', side: 'attacker', kind: 'L', strength: 100, position: [32, 70] },
      { id: 'frog-P', side: 'attacker', kind: 'P', strength: 100, position: [34, 86] },
      { id: 'carp-P', side: 'defender', kind: 'P', strength: 100, position: [168, 70] },
    ])
    const auto = autoResolveBattle(spec)
    expect(auto.result).toMatchObject({ winner: 'attacker', reason: 'defender-routed' })
    const replay = createBattle(spec)
    const orders = auto.logs.filter((event) => event.type === 'order')
    while (!replay.result) {
      for (const entry of orders.filter(({ tick }) => tick === replay.tick + 1)) {
        expect(issueBattleOrder(replay, entry.unitId, entry.order)).toBe(true)
      }
      stepBattle(replay, undefined, [])
    }
    expect(replay).toEqual(auto)
  })

  it('grants the defender the result if both sides lose their last combatants together', () => {
    const state = createBattle(field([
      { id: 'frogs', side: 'attacker', kind: 'L', strength: 100, morale: 4, position: [100, 70] },
      { id: 'carps', side: 'defender', kind: 'L', strength: 100, morale: 4, position: [110, 70] },
    ]))
    state.tick = 3560
    advance(state, 40)
    expect(state.result).toMatchObject({ winner: 'defender', reason: 'attacker-routed', tick: 3600, units: { frogs: 91, carps: 91 } })
  })

  it('deploys across the field while rejecting overlap, an invalid footprint and a disconnected bank', () => {
    const state = createBattle(field([
      { id: 'frogs', side: 'attacker', kind: 'L', strength: 100, position: [28, 70] },
      { id: 'carps', side: 'defender', kind: 'P', strength: 100, position: [190, 70] },
    ]))
    expect(deployBattleUnit(state, 'frogs', [190, 30])).toBe(true)
    expect(deployBattleUnit(state, 'frogs', [190, 66])).toBe(false)
    expect(deployBattleUnit(state, 'frogs', [0.5, 33])).toBe(false)
    const river: BattleTerrain = { costAt: ([x]) => x >= 102 && x <= 116 ? Infinity : 1 }
    expect(deployBattleUnit(state, 'frogs', [180, 90], river)).toBe(false)
    expect(state.units[0].position).toEqual([190, 30])
    resetBattleDeployment(state)
    expect(state.units[0].position).toEqual([28, 70])
    stepBattle(state)
    expect(deployBattleUnit(state, 'frogs', [25, 30])).toBe(false)
  })

  it('permits placements anywhere reachable outside an intact wall but rejects its courtyard', () => {
    const state = createBattle(gateBattle([
      { id: 'frogs', side: 'attacker', kind: 'L', strength: 100, position: [45, 70] },
      { id: 'guard', side: 'defender', kind: 'P', strength: 100, position: [132, 70] },
    ]))
    expect(deployBattleUnit(state, 'frogs', [152, 100])).toBe(true)
    expect(deployBattleUnit(state, 'frogs', [130, 58])).toBe(false)
  })

  it('reserves separate group destinations in stable ID order and preserves single moves', () => {
    const spec = field([
      { id: 'b', side: 'attacker', kind: 'L', strength: 100, position: [30, 60] },
      { id: 'a', side: 'attacker', kind: 'P', strength: 100, position: [30, 80] },
      { id: 'enemy', side: 'defender', kind: 'P', strength: 100, position: [210, 80] },
    ])
    const group = createBattle(spec)
    expect(issueGroupBattleMove(group, ['b', 'a', 'b'], [120, 65])).toBe(2)
    expect(group.pending.map(({ unitId, destination }) => [unitId, destination])).toEqual([
      ['a', [120, 65]], ['b', [128, 65]],
    ])
    const direct = createBattle(spec)
    const single = createBattle(spec)
    expect(issueBattleOrder(direct, 'a', { type: 'move', to: [120, 65] })).toBe(true)
    expect(issueGroupBattleMove(single, ['a'], [120, 65])).toBe(1)
    expect(single).toEqual(direct)
  })
})
