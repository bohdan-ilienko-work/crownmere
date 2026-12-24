import { expect, it } from 'vitest'
import { autoResolveBattle, createBattle, stepBattle, withdrawBattleSide } from './battle'
import type { BattleSpec, BattleState } from './battle'
import { createBattleReplay, stepBattleReplay, type ReplayCombat } from './battle-replay'
import { autoResolveNavalBattle, createNavalBattle, stepNavalBattle } from './naval-battle'
import type { NavalBattleSpec, NavalBattleState } from './naval-battle'

const plain = { costAt: () => 1 }

function field(units: BattleSpec['units'], spec: Partial<BattleSpec> = {}): BattleSpec {
  return { id: 'casualties', kind: 'field', size: [220, 140], approach: [1, 0], units, ...spec }
}

function advance(battle: BattleState, tick: number) {
  while (!battle.result && battle.tick < tick) stepBattle(battle, plain, [])
}

function sail(battle: NavalBattleState, tick: number) {
  while (!battle.result && battle.tick < tick) stepNavalBattle(battle, plain, [])
}

function replay(opening: ReplayCombat, ending: ReplayCombat) {
  const battle = createBattleReplay(opening, ending, plain)!
  while (battle.status === 'running') stepBattleReplay(battle)
  expect(battle.status).toBe('complete')
  expect(battle.state).toEqual(ending.state)
}

it('splits actual land casualties between simultaneous attackers after shields and overkill', () => {
  const spec = field([
    { id: 'ballista-2', side: 'attacker', kind: 'BAL', strength: 100, position: [65, 75] },
    { id: 'ballista-1', side: 'attacker', kind: 'BAL', strength: 100, position: [65, 65] },
    { id: 'victim', side: 'defender', kind: 'M', strength: 9, position: [90, 70], shield: 22 },
  ])
  const opening = createBattle(spec)
  const played = createBattle(spec)
  advance(played, 40)
  expect(played.units.map(({ strength }) => strength)).toEqual([100, 100, 1])
  const saved = JSON.parse(JSON.stringify(played)) as BattleState
  advance(played, 80)
  advance(saved, 80)
  expect(saved).toEqual(played)
  expect(played.result?.unitStats).toEqual({
    'ballista-2': { kills: 2, losses: 0, routed: false },
    'ballista-1': { kills: 3, losses: 0, routed: false },
    victim: { kills: 0, losses: 5, routed: false },
  })
  replay({ kind: 'land', state: opening }, { kind: 'land', state: played })

  const older = createBattle(spec)
  delete older.trackCombatStats
  advance(older, 80)
  expect(older.result?.unitStats).toBeUndefined()
  expect(older.logs).toEqual(played.logs)
  expect(older.result).toEqual({ ...played.result, unitStats: undefined })
  replay({ kind: 'land', state: opening }, { kind: 'land', state: older })
})

it('credits delayed artillery splash and separates engine destruction from personnel losses', () => {
  const spec = field([
    { id: 'catapult', side: 'attacker', kind: 'CAT', strength: 100, position: [35, 70] },
    { id: 'guard', side: 'defender', kind: 'P', strength: 100, position: [90, 70], commander: { id: 'lord', name: 'Lord' } },
    { id: 'wagon', side: 'defender', kind: 'S', strength: 5, position: [90, 75] },
    { id: 'line', side: 'defender', kind: 'P', strength: 100, position: [190, 70] },
  ])
  const opening = createBattle(spec)
  const battle = createBattle(spec)
  advance(battle, 40)
  expect(battle.artilleryFlights).toHaveLength(1)
  expect(battle.units[0].kills).toBeUndefined()
  const saved = JSON.parse(JSON.stringify(battle)) as BattleState
  advance(saved, 70)
  withdrawBattleSide(saved, 'defender')
  expect(saved.result?.unitStats).toEqual({
    catapult: { kills: 1, losses: 0, routed: false, enginesDestroyed: 1 },
    guard: { kills: 0, losses: 1, routed: false },
    wagon: { kills: 0, losses: 1, routed: false },
    line: { kills: 0, losses: 0, routed: false },
  })
  replay({ kind: 'land', state: opening }, { kind: 'land', state: saved })
})

it('keeps routed survivors and records arrived troops in auto-resolved land battles', () => {
  const battle = autoResolveBattle(field([
    { id: 'shaken', side: 'attacker', kind: 'L', strength: 100, morale: 25, position: [92, 70] },
    { id: 'guard', side: 'defender', kind: 'H', strength: 100, position: [100, 70] },
  ], { moraleRules: 'witness', reinforcements: [{
    armyId: 'reserves', name: 'Reserves', side: 'defender', arrivalTick: 1,
    units: [{ id: 'reserve', side: 'defender', kind: 'P', strength: 60, position: [130, 100] }],
  }] }), plain)
  expect(battle.result?.unitStats?.shaken).toMatchObject({ routed: true, losses: 5 })
  expect(battle.result?.units.shaken).toBe(89)
  expect(battle.result?.unitStats?.reserve).toEqual({ routed: false, kills: 0, losses: 0 })
})

function harbour(ships: NavalBattleSpec['ships']): NavalBattleSpec {
  return { id: 'sinkings', field: { origin: [0, 0], size: [55, 35] }, size: [220, 140],
    meeting: [110, 70], approach: [1, 0], ships }
}

it('credits one ship sinking and measures only actual hull condition lost', () => {
  const spec = harbour([
    { id: 'boat', side: 'attacker', kind: 'boat', condition: 100, position: [98, 60], shield: 1 },
    { id: 'barge', side: 'attacker', kind: 'barge', condition: 100, position: [98, 70] },
    { id: 'target', side: 'defender', kind: 'boat', condition: 5, position: [109, 60], shield: 5 },
  ])
  const opening = createNavalBattle(spec)
  const played = createNavalBattle(spec)
  sail(played, 20)
  expect(played.ships.find(({ id }) => id === 'target')).toMatchObject({ condition: 1, conditionLost: 4 })
  const saved = JSON.parse(JSON.stringify(played)) as NavalBattleState
  sail(saved, 40)
  expect(saved.result?.shipStats).toEqual({
    barge: { shipsSunk: 0, conditionLost: 0, sunk: false },
    boat: { shipsSunk: 1, conditionLost: 9, sunk: false },
    target: { shipsSunk: 0, conditionLost: 5, sunk: true },
  })
  replay({ kind: 'naval', state: opening }, { kind: 'naval', state: saved })

  const older = createNavalBattle(spec)
  delete older.trackCombatStats
  sail(older, 40)
  expect(older.logs).toEqual(saved.logs)
  expect(older.result?.shipStats).toBeUndefined()
  replay({ kind: 'naval', state: opening }, { kind: 'naval', state: older })
})

it('credits both ships in an auto-resolved mutual sinking', () => {
  const battle = autoResolveNavalBattle(harbour([
    { id: 'a', side: 'attacker', kind: 'boat', condition: 5, position: [100, 70] },
    { id: 'b', side: 'defender', kind: 'boat', condition: 5, position: [116, 70] },
  ]), plain)
  expect(battle.result?.reason).toBe('mutual-destruction')
  expect(battle.result?.shipStats).toEqual({
    a: { shipsSunk: 1, conditionLost: 5, sunk: true },
    b: { shipsSunk: 1, conditionLost: 5, sunk: true },
  })
})
