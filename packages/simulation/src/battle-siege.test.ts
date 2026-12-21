import { describe, expect, it } from 'vitest'
import {
  battleGateStrength, battleUnitElevation, createBattle, deployBattleWallUnit, issueBattleOrder, stepBattle,
} from './battle'
import type { BattleSiegeSpec, BattleSpec, BattleState, BattleUnitSpec } from './battle'
import { crossesWall, findBattleRoute, insideBattleCourt } from './battle-navigation'
import { createBattleReplay, stepBattleReplay } from './battle-replay'

const plain = { costAt: () => 1 }
const siege = {
  entries: [
    { id: 'gate-front', kind: 'gate', wall: 'front', position: [60, 100], outside: [53, 100], inside: [68, 100],
      approach: [[45, 100], [53, 100]], openingWidth: 10, strength: 70 },
    { id: 'gate-left', kind: 'gate', wall: 'left', position: [103, 60], outside: [103, 53], inside: [103, 68],
      approach: [[103, 49], [103, 53]], openingWidth: 10, strength: 16 },
    { id: 'ladder-right', kind: 'ladder', wall: 'right', position: [105, 140], outside: [105, 147], inside: [105, 133],
      approach: [[105, 156], [105, 147]], openingWidth: 0, elevation: 3 },
  ],
  wallPositions: [{ id: 'post-front', wall: 'front', position: [64, 112], access: [72, 112], elevation: 3 }],
} as const satisfies BattleSiegeSpec

const distantDefender = { id: 'reserve', side: 'defender', kind: 'P', strength: 100, position: [180, 170] } as const

function prepare(units: BattleUnitSpec[]): BattleSpec {
  return {
    id: 'quartered-fortress', kind: 'assault', size: [220, 200], approach: [1, 0], siege,
    gate: { position: [60, 100], courtyard: [103, 100], strength: 70, openingWidth: 10, wallWidth: 80, depth: 80 },
    units: [...units, distantDefender],
  }
}

function advance(state: BattleState, ticks: number) {
  for (let tick = 0; tick < ticks; tick++) stepBattle(state, plain, [])
}

describe('citadel approaches', () => {
  it('breaks one targeted gate without opening the other apertures or their walls', () => {
    const state = createBattle(prepare([
      { id: 'ram', side: 'attacker', kind: 'RAM', strength: 100, position: [103, 53.5] },
      { id: 'spear', side: 'attacker', kind: 'P', strength: 100, position: [88, 52] },
    ]))
    const [main, side, ladder] = siege.entries
    expect(findBattleRoute(state, side.outside, side.inside, plain)).toBeNull()
    expect(issueBattleOrder(state, 'ram', { type: 'gate', gateId: side.id }, plain)).toBe(true)
    advance(state, 40)
    expect(battleGateStrength(state, side.id)).toBe(0)
    expect(battleGateStrength(state, main.id)).toBe(70)
    expect(state.logs).toContainEqual({ type: 'gate-open', tick: 40, gateId: side.id })
    expect(crossesWall(state, side.outside, side.inside)).toBe(false)
    expect(crossesWall(state, main.outside, main.inside)).toBe(true)
    expect(crossesWall(state, ladder.outside, ladder.inside)).toBe(true)
    expect(crossesWall(state, [93, 53], [93, 68])).toBe(true)
    expect(findBattleRoute(state, side.outside, side.inside, plain)).not.toBeNull()
  })

  it('lets siege AI choose a different gate when the main attack position is cut off', () => {
    const state = createBattle(prepare([
      { id: 'ram', side: 'attacker', kind: 'RAM', strength: 100, position: [103, 53.5] },
      { id: 'spear', side: 'attacker', kind: 'P', strength: 100, position: [88, 52] },
    ]))
    const bank = { costAt: ([x, z]: readonly [number, number]) => x >= 45 && x < 60 && z > 86 && z < 114 ? Infinity : 1 }
    stepBattle(state, bank, ['attacker'])
    expect(state.units[0].order).toEqual({ type: 'gate', gateId: 'gate-left' })
    for (let tick = 0; tick < 39; tick++) stepBattle(state, bank, ['attacker'])
    expect(battleGateStrength(state, 'gate-left')).toBe(0)
    expect(battleGateStrength(state)).toBe(70)
  })

  it('lets foot formations climb in turn while preserving the half-climbed save and the replay', () => {
    const spec = prepare([
      { id: 'spear', side: 'attacker', kind: 'P', strength: 100, position: [105, 147] },
      { id: 'sword', side: 'attacker', kind: 'L', strength: 100, position: [116, 153] },
      { id: 'horse', side: 'attacker', kind: 'RS', strength: 100, position: [94, 155] },
      { id: 'engine', side: 'attacker', kind: 'BAL', strength: 100, position: [80, 152] },
    ])
    const opening = createBattle(spec)
    const played = createBattle(spec)
    const climb = { type: 'climb', entryId: 'ladder-right' } as const
    expect(issueBattleOrder(played, 'spear', { type: 'move', to: [105, 133] }, plain)).toBe(false)
    expect(issueBattleOrder(played, 'horse', climb, plain)).toBe(false)
    expect(issueBattleOrder(played, 'engine', climb, plain)).toBe(false)
    expect(issueBattleOrder(played, 'spear', climb, plain)).toBe(true)
    expect(issueBattleOrder(played, 'sword', climb, plain)).toBe(true)
    advance(played, 45)
    expect(played.units[0].wallTraversal?.direction).toBe('assault')
    expect(battleUnitElevation(played, played.units[0], plain)).toBeGreaterThan(2)
    const restored = JSON.parse(JSON.stringify(played)) as BattleState
    advance(played, 230)
    advance(restored, 230)
    expect(restored).toEqual(played)
    expect(played.units.slice(0, 2).every(({ position }) => insideBattleCourt(played, position))).toBe(true)
    expect(played.units.slice(2, 4).some(({ position }) => insideBattleCourt(played, position))).toBe(false)
    expect(issueBattleOrder(played, 'spear', { type: 'move', to: [103, 101] }, plain)).toBe(true)
    advance(played, 300)
    expect(played.result).toMatchObject({ winner: 'attacker', reason: 'courtyard' })
    expect(battleGateStrength(played)).toBe(70)

    const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: played }, plain)!
    while (replay.status === 'running') stepBattleReplay(replay)
    expect(replay.status).toBe('complete')
    expect(replay.state).toEqual(played)
  })

  it('gives wall archers elevation and a reciprocal firing line while allowing the stairs down', () => {
    const spec = prepare([
      { id: 'archer', side: 'defender', kind: 'B', strength: 100, position: [78, 111] },
      { id: 'spear', side: 'defender', kind: 'P', strength: 100, position: [81, 127] },
      { id: 'rival', side: 'attacker', kind: 'B', strength: 100, position: [31, 112] },
    ])
    const state = createBattle(spec)
    expect(deployBattleWallUnit(state, 'rival', 'post-front', plain)).toBe(false)
    expect(deployBattleWallUnit(state, 'archer', 'post-front', plain)).toBe(true)
    expect(deployBattleWallUnit(state, 'spear', 'post-front', plain)).toBe(false)
    expect(battleUnitElevation(state, state.units[0], plain)).toBe(3)
    advance(state, 40)
    expect(state.units[0].strength).toBeLessThan(100)
    expect(state.units[2].strength).toBeLessThan(state.units[0].strength)
    expect(issueBattleOrder(state, 'archer', { type: 'move', to: [82, 115] }, plain)).toBe(true)
    advance(state, 80)
    expect(state.units[0]).toMatchObject({ position: [82, 115] })
    expect(state.units[0].wallStationId).toBeUndefined()
    expect(battleUnitElevation(state, state.units[0], plain)).toBe(0)

    const underAI = createBattle(spec)
    for (let tick = 0; tick < 100; tick++) stepBattle(underAI, plain, ['defender'])
    expect(underAI.units[0].wallStationId).toBe('post-front')
    expect(underAI.units[2].strength).toBeLessThan(100)
  })
})
