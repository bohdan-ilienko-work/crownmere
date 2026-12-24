import { expect, it } from 'vitest'
import { battleUnitCanUseWedge, battleUnitFootCohort, battleUnitFormation, configureBattleDeployment, createBattle, issueBattleOrder,
  stepBattle, withdrawBattleSide } from './battle'
import type { BattleFormation, BattleSide, BattleState, BattleTerrain, BattleUnitSpec, LandUnitKind } from './battle'
import { createBattleReplay, stepBattleReplay } from './battle-replay'

const plain: BattleTerrain = { costAt: () => 1 }

function field(...units: BattleUnitSpec[]) {
  return createBattle({ id: 'mounted-wedge', kind: 'field', size: [220, 150], approach: [1, 0], tacticalRules: 'paced', units })
}

function advance(battle: BattleState, tick: number, terrain = plain, ai: BattleSide[] = []) {
  while (!battle.result && battle.tick < tick) stepBattle(battle, terrain, ai)
}

function charge(formation: BattleFormation, kind: LandUnitKind = 'M', terrain = plain, stakes = false, running = true) {
  const battle = field(
    { id: 'riders', kind: 'R', side: 'attacker', position: [42, 70], strength: 100, shield: 100 },
    { id: 'target', kind, side: 'defender', position: [80, 70], strength: 100 },
  )
  if (stakes) battle.structures = [{ id: 'stakes', kind: 'stakes', side: 'defender',
    position: [75, 70], facing: [-1, 0], radius: 6, builderId: 'target' }]
  expect(configureBattleDeployment(battle, 'riders', { type: 'formation', formation })).toBe(true)
  if (running) expect(configureBattleDeployment(battle, 'riders', { type: 'pace', pace: 'run' })).toBe(true)
  const opening = structuredClone(battle)
  expect(issueBattleOrder(battle, 'riders', { type: 'attack', targetId: 'target' }, terrain)).toBe(true)
  while (battle.units[1].strength === 100 && battle.tick < 160) advance(battle, battle.tick + 1, terrain)
  const first = 100 - battle.units[1].strength
  expect(first).toBeGreaterThan(0)
  advance(battle, battle.tick + 40, terrain)
  return { battle, opening, first, second: 100 - first - battle.units[1].strength }
}

it('gives a committed straight run-up one charge bonus and replays the exchange', () => {
  const line = charge('line')
  const wedge = charge('wedge')
  expect(wedge.first).toBe(Math.round(line.first * 1.2))
  expect(wedge.second).toBe(line.second)
  expect(wedge.battle.units[0].wedgeCharge).toBeUndefined()
  withdrawBattleSide(wedge.battle, 'defender')
  const replay = createBattleReplay({ kind: 'land', state: wedge.opening }, { kind: 'land', state: wedge.battle }, plain)!
  while (replay.status === 'running') stepBattleReplay(replay)
  expect(replay.status).toBe('complete')
  expect(replay.state).toEqual(wedge.battle)
})

it('withholds the bonus at a walk, into prepared spears and stakes, or on rough ground', () => {
  expect(charge('wedge', 'M', plain, false, false).first).toBe(charge('line', 'M', plain, false, false).first)
  expect(charge('wedge', 'P').first).toBe(charge('line', 'P').first)
  expect(charge('wedge', 'M', plain, true).first).toBe(charge('line', 'M', plain, true).first)
  const mud = { costAt: () => 1.4 }
  expect(charge('wedge', 'M', mud).first).toBe(charge('line', 'M', mud).first)
})

it('slows a sharp turn and exposes the packed mounted front to extra arrow damage', () => {
  function moving(formation: BattleFormation) {
    const battle = field(
      { id: 'riders', kind: 'R', side: 'attacker', position: [51, 60], strength: 100 },
      { id: 'enemy', kind: 'P', side: 'defender', position: [165, 70], strength: 100 },
    )
    expect(configureBattleDeployment(battle, 'riders', { type: 'formation', formation })).toBe(true)
    expect(issueBattleOrder(battle, 'riders', { type: 'move', to: [51, 115] }, plain)).toBe(true)
    advance(battle, 12)
    return battle.units[0].position[1]
  }
  expect(moving('wedge')).toBeLessThan(moving('line'))

  function shot(formation: BattleFormation) {
    const battle = field(
      { id: 'riders', kind: 'R', side: 'attacker', position: [51, 60], strength: 100 },
      { id: 'archers', kind: 'B', side: 'defender', position: [91, 60], strength: 100 },
    )
    expect(configureBattleDeployment(battle, 'riders', { type: 'formation', formation })).toBe(true)
    advance(battle, 40)
    return 100 - battle.units[0].strength
  }
  expect(shot('wedge')).toBe(Math.round(shot('line') * 1.15))
})

it('limits the wedge to riders and falls back to line when all riders dismount', () => {
  const battle = field(
    { id: 'riders', kind: 'RS', side: 'attacker', position: [51, 60], strength: 100 },
    { id: 'guard', kind: 'P', side: 'defender', position: [165, 70], strength: 100 },
  )
  const [riders, guard] = battle.units
  expect(battleUnitCanUseWedge(guard)).toBe(false)
  expect(configureBattleDeployment(battle, 'guard', { type: 'formation', formation: 'wedge' })).toBe(false)
  expect(configureBattleDeployment(battle, 'riders', { type: 'formation', formation: 'wedge' })).toBe(true)
  riders.mountedFigures = 25
  riders.footPosition = [46, 60]
  expect(battleUnitFormation(riders)).toBe('wedge')
  expect(battleUnitFormation(battleUnitFootCohort(riders)!)).toBe('line')
  expect(configureBattleDeployment(battle, 'riders', { type: 'dismount' })).toBe(true)
  expect(riders.formation).toBe('line')
  expect(issueBattleOrder(battle, 'riders', { type: 'formation', formation: 'wedge' }, plain)).toBe(false)
})

it('lets the AI use a safe running flank and keeps the line into the face of the enemy', () => {
  function stance(facing: readonly [number, number], screen = false) {
    const battle = field(
      { id: 'riders', kind: 'RW', side: 'attacker', position: [41, 70], strength: 100 },
      { id: 'target', kind: 'M', side: 'defender', position: [87, 70], strength: 100, facing },
      ...(screen ? [{ id: 'pikes', kind: 'P', side: 'defender', position: [87, 81], strength: 100 } as const] : []),
    )
    expect(configureBattleDeployment(battle, 'riders', { type: 'pace', pace: 'run' })).toBe(true)
    expect(issueBattleOrder(battle, 'riders', { type: 'attack', targetId: 'target' }, plain)).toBe(true)
    advance(battle, 6, plain, ['attacker'])
    return battleUnitFormation(battle.units[0])
  }
  expect(stance([1, 0])).toBe('wedge')
  expect(stance([-1, 0])).toBe('line')
  expect(stance([1, 0], true)).toBe('line')
})
