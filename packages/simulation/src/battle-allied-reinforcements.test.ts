import { describe, expect, it } from 'vitest'
import {
  autoResolveBattle, battleConstructionQuote, battleLadderQuote, battleUnitCanAct, battleUnitCanReceiveOrders,
  canIssueBattleOrder, createBattle, deployBattleUnit, deployBattleWallUnit, issueBattleOrder, issueGroupBattleMove,
  stepBattle, withdrawBattleSide,
} from './battle'
import type { BattleEvent, BattlePoint, BattleReinforcement, BattleSide, BattleSpec, BattleState, BattleUnitSpec } from './battle'
import { createBattleReplay, stepBattleReplay } from './battle-replay'

const plain = { costAt: () => 1 }
const infantry = (id: string, side: BattleSide, position: BattlePoint): BattleUnitSpec => ({ id, side, kind: 'P', strength: 100, position })

function wing(id: string, side: BattleSide, position: BattlePoint, faction: number, allied = true): BattleReinforcement {
  return { armyId: id, name: id, side, arrivalTick: 21, faction, allied, units: [infantry(`${id}-1`, side, position)] }
}

function field(): BattleSpec {
  return { id: 'allied-field', kind: 'field', size: [220, 160], approach: [1, 0], units: [
    infantry('front-attack', 'attacker', [30, 65]), infantry('front-defense', 'defender', [180, 95]),
  ], reinforcements: [
    wing('allied-attack', 'attacker', [20, 32], 2), wing('allied-defense', 'defender', [194, 126], 3),
    wing('regular-attack', 'attacker', [25, 115], 1, false),
  ] }
}

function advanceManual(state: BattleState, ticks: number): void {
  for (let n = 0; n < ticks; n++) stepBattle(state, plain, [])
}

function alliedOrders(state: BattleState): Extract<BattleEvent, { type: 'order' }>[] {
  return state.logs.filter((event): event is Extract<BattleEvent, { type: 'order' }> => event.type === 'order' && event.ai === true)
}

function expectExactReplay(opening: BattleState, ending: BattleState): void {
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: ending }, plain)!
  while (replay.status === 'running') stepBattleReplay(replay)
  expect(replay.status).toBe('complete')
  expect(replay.state).toEqual(ending)
}

describe('autonomous allied reinforcement waves', () => {
  it('lets both sides’ allied armies act on arrival while ignoring manual orders and spoofed AI orders', () => {
    const state = createBattle(field())
    advanceManual(state, 20)
    expect(state.units.map(({ id }) => id)).toEqual(['front-attack', 'front-defense'])
    state.pending.push({ unitId: 'allied-attack-1', order: { type: 'hold' }, destination: null, path: [] },
      { unitId: 'allied-defense-1', order: { type: 'hold' }, destination: null, path: [], ai: true })
    advanceManual(state, 1)

    const attack = state.units.find(({ id }) => id === 'allied-attack-1')!
    const defense = state.units.find(({ id }) => id === 'allied-defense-1')!
    const regular = state.units.find(({ id }) => id === 'regular-attack-1')!
    expect(attack).toMatchObject({ allied: true, faction: 2, reinforcementArmyId: 'allied-attack' })
    expect(defense).toMatchObject({ allied: true, faction: 3, reinforcementArmyId: 'allied-defense' })
    expect(regular).toMatchObject({ allied: false, faction: 1, reinforcementArmyId: 'regular-attack' })
    expect(battleUnitCanAct(attack)).toBe(true)
    expect(battleUnitCanReceiveOrders(attack)).toBe(false)
    expect(battleUnitCanReceiveOrders(regular)).toBe(true)

    const order = { type: 'move', to: [80, 60] } as const
    expect(canIssueBattleOrder(state, attack.id, order, plain)).toBe(false)
    expect(issueBattleOrder(state, attack.id, order, plain)).toBe(false)
    expect(issueGroupBattleMove(state, [attack.id], order.to, plain)).toBe(0)
    expect(issueGroupBattleMove(state, [attack.id, regular.id], order.to, plain)).toBe(1)
    expect(state.pending.map(({ unitId }) => unitId)).toEqual([regular.id])
    expect(alliedOrders(state).map(({ unitId, order }) => [unitId, order.type])).toEqual([[attack.id, 'attack'], [defense.id, 'attack']])
    const attackX = attack.position[0]
    const defenseX = defense.position[0]
    advanceManual(state, 20)
    expect(attack.position[0]).toBeGreaterThan(attackX)
    expect(defense.position[0]).toBeLessThan(defenseX)
    expect(state.logs.filter((event) => event.type === 'order' && event.unitId.startsWith('front-'))).toHaveLength(0)
  })

  it('preserves actual allied orders and movement when resuming and replaying a manual battle', () => {
    const opening = createBattle(field())
    const state = createBattle(opening.spec)
    expect(issueBattleOrder(state, 'front-attack', { type: 'move', to: [36, 90] }, plain)).toBe(true)
    advanceManual(state, 45)
    const saved = JSON.parse(JSON.stringify(state)) as BattleState
    advanceManual(state, 95)
    advanceManual(saved, 95)
    expect(saved).toEqual(state)

    withdrawBattleSide(saved, 'defender')
    expectExactReplay(opening, saved)
  })

  it('issues one recorded allied AI order per unit and tick in automatic resolution and replays exactly', () => {
    const spec = field()
    const ending = autoResolveBattle(spec, plain)
    const orders = alliedOrders(ending)
    expect(new Set(orders.map(({ unitId }) => unitId))).toEqual(new Set(['allied-attack-1', 'allied-defense-1']))
    expect(new Set(orders.map(({ tick, unitId }) => `${tick}:${unitId}`)).size).toBe(orders.length)
    expect(autoResolveBattle(JSON.parse(JSON.stringify(spec)) as BattleSpec, plain)).toEqual(ending)
    expectExactReplay(createBattle(spec), ending)
  })

  it('keeps public deployment and construction controls locked while an allied engineer can build autonomously', () => {
    const engineer: BattleUnitSpec = { id: 'allied-engineer', side: 'defender', kind: 'ENG', strength: 100, position: [30, 100], allied: true, faction: 3 }
    const archer: BattleUnitSpec = { id: 'archer', side: 'attacker', kind: 'B', strength: 100, position: [190, 100] }
    const spec: BattleSpec = { ...field(), units: [engineer, archer], reinforcements: [],
      siege: { entries: [], wallPositions: [{ id: 'test-wall', wall: 'left', position: [35, 100], access: [40, 100], elevation: 3 }] } }
    const state = createBattle(spec)
    expect(deployBattleUnit(state, engineer.id, [40, 110], plain)).toBe(false)
    expect(deployBattleWallUnit(state, engineer.id, 'test-wall', plain)).toBe(false)
    expect(battleLadderQuote(state, engineer.id, [80, 60], plain).error).toBe('Союзный отряд действует самостоятельно.')
    expect(battleConstructionQuote(state, engineer.id, 'earthwork', engineer.position, plain).error).toBe('Союзный отряд действует самостоятельно.')
    advanceManual(state, 140)
    expect(alliedOrders(state)).toContainEqual(expect.objectContaining({ unitId: engineer.id, order: { type: 'build', structure: 'earthwork', to: engineer.position } }))
    expect(state.structures).toContainEqual(expect.objectContaining({ kind: 'earthwork', builderId: engineer.id }))
    withdrawBattleSide(state, 'attacker')
    expectExactReplay(createBattle(spec), state)
  })
})
