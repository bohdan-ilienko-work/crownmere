import { expect, it } from 'vitest'
import { battleMountGroupVisibleTo, battleUnitCanRemount, battleUnitFigureCount, battleUnitMountedFigures,
  createBattle, issueBattleOrder, stepBattle, withdrawBattleSide } from './battle'
import type { BattleSpec, BattleState, BattleTerrain, BattleUnitSpec } from './battle'
import { createBattleReplay, stepBattleReplay } from './battle-replay'
import { crossesWall, distance } from './battle-navigation'

const plain: BattleTerrain = { costAt: () => 1 }

function field(units: BattleUnitSpec[], weather?: BattleSpec['weather']) {
  return createBattle({ id: 'mounted-figures', kind: 'field', size: [220, 150], approach: [1, 0], units, weather })
}

function advance(battle: BattleState, tick: number, terrain = plain) {
  while (!battle.result && battle.tick < tick) stepBattle(battle, terrain, [])
}

it('parks horses on legal ground, attributes attacks to the herd and remounts only surviving animals', () => {
  const opening = field([
    { id: 'riders', kind: 'RS', side: 'attacker', position: [78, 70], strength: 25 },
    { id: 'bow', kind: 'B', side: 'defender', position: [30, 70], strength: 100 },
  ])
  const battle = structuredClone(opening)
  const [riders, bow] = battle.units
  expect(issueBattleOrder(battle, riders.id, { type: 'dismount' }, plain)).toBe(true)
  advance(battle, 1)
  const horses = battle.looseMounts![0]
  expect(horses).toMatchObject({ unitId: 'riders', count: 10, initialCount: 10 })
  expect(distance(horses.position, riders.position)).toBeGreaterThan(0)
  expect(distance(horses.position, riders.position)).toBeLessThan(7)
  expect(issueBattleOrder(battle, riders.id, { type: 'attack', targetId: horses.id }, plain)).toBe(false)
  expect(issueBattleOrder(battle, bow.id, { type: 'attack', targetId: horses.id }, plain)).toBe(true)
  advance(battle, 40)
  expect(riders.strength).toBe(25)
  const fallen = horses.fallen!
  expect(fallen).toBeGreaterThan(0)
  expect(horses.count + fallen).toBe(10)
  expect(issueBattleOrder(battle, bow.id, { type: 'move', to: [14, 70] }, plain)).toBe(true)
  expect(issueBattleOrder(battle, riders.id, { type: 'remount' }, plain)).toBe(true)
  advance(battle, 41)
  expect(horses).toMatchObject({ count: 0, fallen })
  expect(battleUnitMountedFigures(riders)).toBe(10 - fallen)
  expect(battleUnitFigureCount(riders)).toBe(10)
  expect(riders.footPosition).toBeDefined()
  expect(battleUnitCanRemount(battle, riders, plain)).toBe(false)
  expect(issueBattleOrder(battle, riders.id, { type: 'move', to: [150, 100] }, plain)).toBe(true)
  advance(battle, 90)
  expect(distance(riders.position, riders.footPosition!)).toBeGreaterThan(5)
  expect(distance(riders.position, riders.footPosition!)).toBeLessThan(19)
  withdrawBattleSide(battle, 'defender')
  expect(battle.result?.unitStats?.bow.kills).toBe(0)

  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: battle }, plain)!
  while (replay.status === 'running') stepBattleReplay(replay)
  expect(replay.status).toBe('complete')
  expect(replay.state).toEqual(battle)
})

it('lets spears kill mounted horses independently of protected riders', () => {
  const battle = field([
    { id: 'riders', kind: 'RW', side: 'attacker', position: [62, 70], strength: 100, shield: 100 },
    { id: 'pikes', kind: 'P', side: 'defender', position: [69, 70], strength: 100 },
  ])
  advance(battle, 40)
  const [riders] = battle.units
  expect(riders.strength).toBe(100)
  expect(battleUnitMountedFigures(riders)).toBeLessThan(40)
  expect(riders.footPosition).toBeDefined()
  expect(battle.looseMounts).toMatchObject([{ unitId: 'riders', position: [62, 70], count: 0, fallen: 40 - battleUnitMountedFigures(riders) }])
})

it('keeps the mixed squad together while its foot element follows a legal approach around a wall', () => {
  const battle = createBattle({ ...field([]).spec, kind: 'assault', units: [
    { id: 'riders', kind: 'RS', side: 'attacker', position: [60, 74], strength: 100 },
    { id: 'guard', kind: 'P', side: 'defender', position: [194, 125], strength: 100 },
  ], siege: { entries: [], wallPositions: [], walls: [
    { id: 'curtain', from: [100, 0], to: [100, 103], inward: [1, 0], height: 7, layer: 'outer' },
  ] } })
  const [riders] = battle.units
  riders.mountedFigures = 18
  riders.footPosition = riders.position
  expect(issueBattleOrder(battle, riders.id, { type: 'move', to: [137, 77] }, plain)).toBe(true)
  for (let tick = 0; tick < 350; tick++) {
    const previousFoot = riders.footPosition!
    advance(battle, tick + 1)
    expect(crossesWall(battle, previousFoot, riders.footPosition!)).toBe(false)
  }
  expect(riders.position).toEqual([137, 77])
  expect(riders.footPosition![0]).toBeGreaterThan(100)
  expect(distance(riders.position, riders.footPosition!)).toBeLessThan(9)
})

it('uses herd location for mist visibility and requires nearby horses to remount', () => {
  const battle = field([
    { id: 'riders', kind: 'RS', side: 'attacker', position: [65, 70], strength: 100 },
    { id: 'scout', kind: 'L', side: 'defender', position: [150, 70], strength: 100 },
  ], 'mist')
  const [riders, scout] = battle.units
  expect(issueBattleOrder(battle, riders.id, { type: 'dismount' }, plain)).toBe(true)
  advance(battle, 1)
  const horses = battle.looseMounts![0]
  riders.position = [170, 100]
  scout.position = [160, 70]
  expect(battleMountGroupVisibleTo(battle, horses, 'defender', plain)).toBe(false)
  expect(issueBattleOrder(battle, scout.id, { type: 'attack', targetId: horses.id }, plain)).toBe(false)
  expect(battleUnitCanRemount(battle, riders, plain)).toBe(false)
  scout.position = [80, 70]
  expect(battleMountGroupVisibleTo(battle, horses, 'defender', plain)).toBe(true)
  expect(issueBattleOrder(battle, scout.id, { type: 'attack', targetId: horses.id }, plain)).toBe(true)
})
