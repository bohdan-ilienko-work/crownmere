import { describe, expect, it } from 'vitest'
import { autoResolveBattle, battleUnitVisibleTo, createBattle, deployBattleUnit, issueBattleOrder, issueGroupBattleMove, resetBattleDeployment, stepBattle } from './battle'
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

  it('allows a four-unit crossing but rejects a narrower cut through rock', () => {
    const state = createBattle(field([]))
    function pass(width: number): BattleTerrain {
      return { costAt: ([x, z]) => x >= 60 && x <= 80 && Math.abs(z - 70) > width / 2 ? Infinity : 1 }
    }
    expect(findBattleRoute(state, [49, 70], [91, 70], pass(4))?.at(-1)).toEqual([91, 70])
    expect(findBattleRoute(state, [49, 70], [91, 70], pass(3))).toBeNull()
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

  it('deploys on its own side but rejects the neutral ground, enemy rear and disconnected land', () => {
    const state = createBattle(field([
      { id: 'frogs', side: 'attacker', kind: 'L', strength: 100, position: [28, 70] },
      { id: 'spears', side: 'attacker', kind: 'P', strength: 100, position: [70, 70] },
      { id: 'carps', side: 'defender', kind: 'P', strength: 100, position: [190, 70] },
    ]))
    expect(deployBattleUnit(state, 'frogs', [70, 30])).toBe(true)
    expect(deployBattleUnit(state, 'frogs', [190, 30])).toBe(false)
    expect(deployBattleUnit(state, 'frogs', [110, 30])).toBe(false)
    expect(deployBattleUnit(state, 'carps', [110, 110])).toBe(false)
    expect(deployBattleUnit(state, 'carps', [180, 110])).toBe(true)
    expect(deployBattleUnit(state, 'frogs', [80, 30])).toBe(false)
    expect(deployBattleUnit(state, 'frogs', [70, 66])).toBe(false)
    expect(deployBattleUnit(state, 'frogs', [0.5, 33])).toBe(false)
    const river: BattleTerrain = { costAt: ([x]) => x >= 50 && x <= 61 ? Infinity : 1 }
    expect(deployBattleUnit(state, 'frogs', [70, 90], river)).toBe(false)
    expect(state.units[0].position).toEqual([70, 30])
    resetBattleDeployment(state)
    expect(state.units[0].position).toEqual([28, 70])
    stepBattle(state)
    expect(deployBattleUnit(state, 'frogs', [25, 30])).toBe(false)
    expect(issueBattleOrder(state, 'frogs', { type: 'move', to: [110, 30] })).toBe(true)
  })

  it('keeps the defending garrison inside and the attacker on its approach even with open gates', () => {
    const state = createBattle(gateBattle([
      { id: 'frogs', side: 'attacker', kind: 'L', strength: 100, position: [45, 70] },
      { id: 'guard', side: 'defender', kind: 'P', strength: 100, position: [132, 70] },
    ], 0))
    expect(deployBattleUnit(state, 'frogs', [95, 100])).toBe(true)
    expect(deployBattleUnit(state, 'frogs', [152, 100])).toBe(false)
    expect(deployBattleUnit(state, 'frogs', [130, 58])).toBe(false)
    expect(deployBattleUnit(state, 'guard', [103, 70])).toBe(false)
    expect(deployBattleUnit(state, 'guard', [136, 58])).toBe(true)
  })

  it('passes a friendly formation at a crowded crossing without replacing either order', () => {
    const state = createBattle(field([
      { id: 'mover', side: 'attacker', kind: 'L', strength: 100, position: [30, 70] },
      { id: 'front', side: 'attacker', kind: 'L', strength: 100, position: [50, 70] },
      { id: 'opponent', side: 'defender', kind: 'P', strength: 100, position: [190, 70] },
    ]))
    const corridor = { costAt: ([, z]: readonly [number, number]) => z >= 66 && z <= 74 ? 1 : Infinity }
    expect(issueBattleOrder(state, 'mover', { type: 'move', to: [100, 70] }, corridor)).toBe(true)
    advance(state, 75, corridor)
    expect(state.units[0].position[0]).toBeGreaterThan(50)
    expect(state.units[0].order).toEqual({ type: 'move', to: [100, 70] })
    expect(state.units[1].position[1]).not.toBe(70)
    expect(state.units[1].order).toEqual({ type: 'hold' })
    advance(state, 200, corridor)
    expect(state.units[0]).toMatchObject({ position: [100, 70], blockedTicks: 0, order: { type: 'hold' } })
    expect(state.logs.filter(({ type }) => type === 'order')).toHaveLength(1)
  })

  it('pauses an archer pursuit for compulsory melee, then resumes the original mark', () => {
    const state = createBattle(field([
      { id: 'bow', side: 'attacker', kind: 'B', strength: 100, position: [48, 70] },
      { id: 'screen', side: 'defender', kind: 'L', strength: 100, position: [48, 78] },
      { id: 'marked', side: 'defender', kind: 'P', strength: 100, position: [140, 70] },
    ]))
    expect(issueBattleOrder(state, 'bow', { type: 'attack', targetId: 'marked' })).toBe(true)
    advance(state, 40)
    expect(state.units[0]).toMatchObject({ position: [48, 70], facing: [0, 1], order: { type: 'attack', targetId: 'marked' } })
    expect(state.units[1].strength).toBe(99)
    expect(state.units[2].strength).toBe(100)
    state.units[1].position = [100, 90]
    advance(state, 5)
    expect(state.units[0].position[0]).toBeGreaterThan(48)
  })

  it('holds a field defense and brings an exposed assault defender into its courtyard', () => {
    const troops: BattleUnitSpec[] = [
      { id: 'attacker', side: 'attacker', kind: 'L', strength: 100, position: [32, 70] },
      { id: 'defender', side: 'defender', kind: 'P', strength: 100, position: [116, 70] },
    ]
    const open = createBattle(field(troops))
    for (let tick = 0; tick < 40; tick++) stepBattle(open, undefined, ['defender'])
    expect(open.units[1]).toMatchObject({ position: [116, 70], order: { type: 'hold' } })
    const assault = createBattle(gateBattle(troops, 0))
    for (let tick = 0; tick < 40; tick++) stepBattle(assault, undefined, ['defender'])
    expect(assault.units[1].position[0]).toBeGreaterThanOrEqual(126)
    expect(assault.units[1].order).toEqual({ type: 'hold' })
  })

  it('reserves group destinations by path cost, breaks ties by ID, and preserves single moves', () => {
    const spec = field([
      { id: 'b', side: 'attacker', kind: 'L', strength: 100, position: [30, 60] },
      { id: 'a', side: 'attacker', kind: 'P', strength: 100, position: [30, 80] },
      { id: 'enemy', side: 'defender', kind: 'P', strength: 100, position: [210, 80] },
    ])
    const group = createBattle(spec)
    expect(issueGroupBattleMove(group, ['b', 'a', 'b'], [120, 65])).toBe(2)
    expect(group.pending.map(({ unitId, destination }) => [unitId, destination])).toEqual([
      ['b', [120, 65]], ['a', [128, 65]],
    ])
    const tied = createBattle(spec)
    expect(issueGroupBattleMove(tied, ['a', 'b'], [120, 70])).toBe(2)
    expect(tied.pending[0]).toMatchObject({ unitId: 'a', destination: [120, 70] })
    const direct = createBattle(spec)
    const single = createBattle(spec)
    expect(issueBattleOrder(direct, 'a', { type: 'move', to: [120, 65] })).toBe(true)
    expect(issueGroupBattleMove(single, ['a'], [120, 65])).toBe(1)
    expect(single).toEqual(direct)
  })
})

describe('woodland tactics', () => {
  it('conceals holding infantry from distant enemies until spotted or ordered to move', () => {
    const terrain: BattleTerrain = { costAt: () => 1, forestAt: ([x]) => x < 95 }
    const state = createBattle(field([
      { id: 'hidden', side: 'attacker', kind: 'L', strength: 100, position: [75, 52] },
      { id: 'horse', side: 'attacker', kind: 'R', strength: 100, position: [83, 72] },
      { id: 'bow', side: 'defender', kind: 'B', strength: 100, position: [105, 52] },
    ]))
    const [hidden, horse, bow] = state.units
    expect(battleUnitVisibleTo(state, hidden, 'attacker', terrain)).toBe(true)
    expect(battleUnitVisibleTo(state, horse, 'defender', terrain)).toBe(true)
    expect(battleUnitVisibleTo(state, hidden, 'defender', terrain)).toBe(false)
    expect(issueBattleOrder(state, 'bow', { type: 'attack', targetId: 'hidden' }, terrain)).toBe(false)

    bow.position = [95, 52]
    expect(battleUnitVisibleTo(state, hidden, 'defender', terrain)).toBe(true)
    expect(battleUnitVisibleTo(state, hidden, 'defender', { ...terrain, blocksSight: () => true })).toBe(false)
    bow.position = [105, 52]

    expect(issueBattleOrder(state, 'hidden', { type: 'move', to: [85, 52] }, terrain)).toBe(true)
    advance(state, 1, terrain)
    expect(terrain.forestAt!(hidden.position)).toBe(true)
    expect(battleUnitVisibleTo(state, hidden, 'defender', terrain)).toBe(true)
  })

  it('spends a hidden archer’s surprise on the opening clash and exposes its position', () => {
    const terrain: BattleTerrain = { costAt: () => 1, forestAt: ([x]) => x < 85 }
    const state = createBattle(field([
      { id: 'ambusher', side: 'attacker', kind: 'B', strength: 100, position: [70, 70] },
      { id: 'column', side: 'defender', kind: 'L', strength: 100, position: [118, 70] },
    ]))
    const [ambusher, column] = state.units
    advance(state, 39, terrain)
    expect(ambusher.ambushReady).toBe(true)
    expect(battleUnitVisibleTo(state, ambusher, 'defender', terrain)).toBe(false)
    expect(column).toMatchObject({ strength: 100, morale: 70 })

    advance(state, 1, terrain)
    expect(column).toMatchObject({ strength: 90, morale: 58 })
    expect(ambusher.ambushReady).toBeUndefined()
    expect(battleUnitVisibleTo(state, ambusher, 'defender', terrain)).toBe(true)

    advance(state, 40, terrain)
    expect(column).toMatchObject({ strength: 84, morale: 53 })
    expect(ambusher.ambushReady).toBeUndefined()
  })

  it('slows cavalry on a forest floor with the same base travel cost', () => {
    const spec = field([
      { id: 'horse', side: 'attacker', kind: 'R', strength: 100, position: [35, 45] },
      { id: 'foot', side: 'attacker', kind: 'L', strength: 100, position: [35, 75] },
      { id: 'opponent', side: 'defender', kind: 'P', strength: 100, position: [180, 90] },
    ])
    function march(terrain: BattleTerrain) {
      const state = createBattle(spec)
      expect(issueBattleOrder(state, 'horse', { type: 'move', to: [120, 45] }, terrain)).toBe(true)
      expect(issueBattleOrder(state, 'foot', { type: 'move', to: [120, 75] }, terrain)).toBe(true)
      advance(state, 20, terrain)
      return state.units.map(({ position: [x] }) => x)
    }
    const open = march({ costAt: () => 1 })
    const wooded = march({ costAt: () => 1, forestAt: () => true })
    expect(open[0]).toBeCloseTo(53)
    expect(wooded[0]).toBeCloseTo(35 + 18 / 1.65)
    expect(wooded[1]).toBeCloseTo(open[1])
  })

  it('reduces cavalry damage when either formation is in woodland', () => {
    const spec = field([
      { id: 'horse', side: 'attacker', kind: 'R', strength: 100, position: [88, 70] },
      { id: 'bow', side: 'defender', kind: 'B', strength: 100, position: [96, 70] },
    ])
    const open = createBattle(spec)
    advance(open, 40, { costAt: () => 1 })
    expect(open.units[1].strength).toBe(86)
    for (const woodedPosition of [88, 96]) {
      const wooded = createBattle(spec)
      advance(wooded, 40, { costAt: () => 1, forestAt: ([x]) => x === woodedPosition })
      expect(wooded.units[1].strength).toBe(91)
    }
  })
})
