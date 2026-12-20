import { describe, expect, it } from 'vitest'
import { autoResolveBattle, createBattle, deployBattleUnit, issueBattleOrder, stepBattle, withdrawBattleSide } from './battle'
import type { BattlePoint, BattleReinforcement, BattleSide, BattleSpec, BattleState, BattleTerrain, BattleUnitSpec } from './battle'
import { distance } from './battle-navigation'
import { createBattleReplay, stepBattleReplay } from './battle-replay'

const plain = { costAt: () => 1 }
const infantry = (id: string, side: BattleSide, position: BattlePoint, strength = 100): BattleUnitSpec => ({ id, side, kind: 'P', strength, position })
const attacker = infantry('front-attack', 'attacker', [20, 70])
const defender = infantry('front-defense', 'defender', [180, 70])

function wing(id: string, side: BattleSide, delay: number, entry: BattlePoint, count = 1): BattleReinforcement {
  return { armyId: id, name: id, side, arrivalTick: delay, units: Array.from({ length: count }, (_, n) => infantry(`${id}-${n}`, side, entry)) }
}

function field(reinforcements: BattleReinforcement[], units = [attacker, defender]): BattleSpec {
  return { id: 'flank-reserves', kind: 'field', size: [220, 160], approach: [1, 0], units, reinforcements }
}

function advance(state: BattleState, ticks: number, terrain: BattleTerrain = plain) {
  for (let n = 0; n < ticks; n++) stepBattle(state, terrain, [])
}

describe('battle reinforcement waves', () => {
  it('deploys all simultaneous attacking and defending armies at the scheduled tick, without overlaps', () => {
    const spec = field([wing('left-attack', 'attacker', 20, [20, 70], 2), wing('right-attack', 'attacker', 20, [20, 70]),
      wing('local-defense', 'defender', 20, [180, 70], 2), wing('distant-defense', 'defender', 100, [205, 50])])
    const state = createBattle(spec)
    advance(state, 19)
    expect(state.units.map(({ id }) => id)).toEqual([attacker.id, defender.id])
    expect(issueBattleOrder(state, 'left-attack-0', { type: 'move', to: [80, 90] }, plain)).toBe(false)
    expect(deployBattleUnit(createBattle(spec), 'left-attack-0', [30, 30], plain)).toBe(false)
    const saved = JSON.parse(JSON.stringify(state)) as BattleState
    advance(state, 1)
    advance(saved, 1)
    expect(saved).toEqual(state)
    expect(state.arrivedReinforcements).toEqual(['left-attack', 'local-defense', 'right-attack'])
    expect(state.units).toHaveLength(7)
    for (const [i, unit] of state.units.entries()) for (const other of state.units.slice(i + 1)) {
      expect(distance(unit.position, other.position)).toBeGreaterThanOrEqual(8 - 1e-8)
    }
    expect(state.units.find(({ id }) => id === 'left-attack-0')?.reinforcementArmyId).toBe('left-attack')
    expect(issueBattleOrder(state, 'left-attack-0', { type: 'move', to: [80, 90] }, plain)).toBe(true)
    advance(state, 180)
    expect(state.units.find(({ id }) => id === 'left-attack-0')?.position).toEqual([80, 90])
    expect(state.units.some(({ id }) => id === 'distant-defense-0')).toBe(true)
    expect(state.logs.filter(({ type }) => type === 'reinforcement-arrived').map(({ tick }) => tick)).toEqual([20, 20, 20, 100])
    withdrawBattleSide(state, 'defender')
    const replay = createBattleReplay({ kind: 'land', state: createBattle(spec) }, { kind: 'land', state }, plain)!
    while (replay.status === 'running') stepBattleReplay(replay)
    expect(replay.status).toBe('complete')
    expect(replay.state).toEqual(state)
  })

  it('waits briefly for a nearby relief army after a rout and excludes a force arriving too late', () => {
    const units = [{ ...attacker, strength: 0 }, defender]
    const nearby = createBattle(field([wing('rescue', 'attacker', 100, [20, 70])], units))
    advance(nearby, 99)
    expect(nearby.result).toBeNull()
    expect(nearby.reinforcementGraceSince).toEqual({ attacker: 1 })
    advance(nearby, 1)
    expect(nearby.result).toBeNull()
    expect(nearby.units.find(({ id }) => id === 'rescue-0')?.strength).toBe(100)
    const distant = createBattle(field([wing('late', 'attacker', 160, [20, 70])], units))
    advance(distant, 1)
    expect(distant.result).toMatchObject({ winner: 'defender', tick: 1, reason: 'attacker-routed' })
    expect(distant.result?.units).not.toHaveProperty('late-0')
  })

  it('preserves a defended courtyard while nearby reserves can still contest it', () => {
    const spec = { ...field([wing('relief', 'defender', 85, [135, 80])], [infantry('captor', 'attacker', [100, 80]), { ...defender, strength: 0 }]),
      kind: 'assault' as const, gate: { position: [60, 80] as BattlePoint, courtyard: [100, 80] as BattlePoint, strength: 0, depth: 100 } }
    const state = createBattle(spec)
    advance(state, 84)
    expect(state.result).toBeNull()
    expect(state.courtyardTicks).toBe(0)
    advance(state, 1)
    expect(state.arrivedReinforcements).toEqual(['relief'])
    expect(state.courtyardTicks).toBe(1)
  })

  it('never materializes reserves across blocked terrain or waits forever for a blocked army', () => {
    const terrain = { costAt: ([x]: BattlePoint) => x < 42 ? Infinity : 1 }
    const units = [infantry('survivor', 'attacker', [60, 70]), defender]
    const guarded = createBattle(field([wing('trapped', 'attacker', 5, [3, 70])], units))
    advance(guarded, 70, terrain)
    expect(guarded.arrivedReinforcements).toBeUndefined()
    expect(guarded.unavailableReinforcements).toEqual(['trapped'])
    expect(guarded.units.map(({ id }) => id)).toEqual(['survivor', defender.id])
    const routed = createBattle(field([wing('trapped', 'attacker', 90, [3, 70])], [{ ...units[0], strength: 0 }, defender]))
    advance(routed, 130, terrain)
    expect(routed.result).toMatchObject({ winner: 'defender', tick: 121 })
  })

  it('runs the same arrivals and losses on repeated automatic battles', () => {
    const spec = field([wing('reinforced-attack', 'attacker', 12, [22, 72], 2), wing('reinforced-defense', 'defender', 22, [175, 70])])
    const result = autoResolveBattle(spec, plain)
    expect(result.result).not.toBeNull()
    expect(result.logs.filter(({ type }) => type === 'reinforcement-arrived').map(({ tick }) => tick)).toEqual([12, 22])
    expect(autoResolveBattle(JSON.parse(JSON.stringify(spec)) as BattleSpec, plain)).toEqual(result)
  })

  it('lets a defending relief force advance toward the battlefield before an assault breach', () => {
    const spec = { ...field([wing('relief', 'defender', 21, [15, 123])], [infantry('captor', 'attacker', [32, 80]),
      infantry('garrison', 'defender', [100, 80])]), kind: 'assault' as const,
      gate: { position: [60, 80] as BattlePoint, courtyard: [100, 80] as BattlePoint, strength: 100, depth: 100 } }
    const state = createBattle(spec)
    for (let tick = 0; tick < 140; tick++) stepBattle(state, plain, ['defender'])
    const relief = state.units.find(({ id }) => id === 'relief-0')!
    expect(relief.order).toMatchObject({ type: 'attack', targetId: 'captor' })
    expect(distance(relief.position, [32, 80])).toBeLessThan(12)
    expect(state.gateStrength).toBe(100)
  })
})
