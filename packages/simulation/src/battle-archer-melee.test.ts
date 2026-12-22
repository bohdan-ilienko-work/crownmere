import { describe, expect, it } from 'vitest'
import { BATTLE_TICK_MS, battleArcherInMelee, battleUnitMeleeOpponent, createBattle, deployBattleWallUnit, issueBattleOrder, stepBattle, withdrawBattleSide } from './battle'
import type { BattlePoint, BattleSide, BattleSpec, BattleState, BattleTerrain, BattleUnitSpec, LandUnitKind } from './battle'
import { createBattleReplay, stepBattleReplay } from './battle-replay'
import { distance } from './battle-navigation'

const plain = { costAt: () => 1 }
const clashTicks = 2000 / BATTLE_TICK_MS
const soldier = (id: string, side: BattleSide, kind: LandUnitKind, position: BattlePoint): BattleUnitSpec => ({ id, side, kind, position, strength: 100 })

function field(...units: BattleUnitSpec[]): BattleState {
  return createBattle({ id: 'archer-melee', kind: 'field', size: [220, 160], approach: [1, 0], units })
}

function advance(state: BattleState, ticks: number, terrain: BattleTerrain = plain): void {
  while (ticks-- > 0) stepBattle(state, terrain, [])
}

function fortress(...units: BattleUnitSpec[]): BattleState {
  const spec: BattleSpec = { id: 'archer-parapet', kind: 'assault', size: [220, 160], approach: [1, 0], units,
    gate: { position: [60, 100], courtyard: [108, 100], strength: 100, depth: 80, wallWidth: 90, openingWidth: 10 },
    siege: { walls: [
      { id: 'front', from: [60, 55], to: [60, 145], inward: [1, 0], layer: 'outer', height: 3 },
      { id: 'south', from: [60, 145], to: [140, 145], inward: [0, -1], layer: 'outer', height: 3 },
      { id: 'rear', from: [140, 145], to: [140, 55], inward: [-1, 0], layer: 'outer', height: 3 },
      { id: 'north', from: [140, 55], to: [60, 55], inward: [0, 1], layer: 'outer', height: 3 },
    ], entries: [
      { id: 'gate-front', kind: 'gate', wall: 'front', wallId: 'front', position: [60, 100], outside: [52, 100],
        inside: [68, 100], openingWidth: 10, approach: [[45, 100]], strength: 100 },
    ], wallPositions: [{ id: 'parapet', wall: 'front', wallId: 'front', position: [64, 82], access: [71, 82], elevation: 3 }] },
  }
  return createBattle(spec)
}

describe('archer daggers', () => {
  it.each(['B', 'RB'] as const)('uses %s daggers at the melee boundary even when ordered to shoot farther, then resumes shooting', (kind) => {
    const bow = soldier('bow', 'attacker', kind, [50, 70])
    const screen = soldier('screen', 'defender', 'L', [50, 80])
    const mark = soldier('mark', 'defender', 'P', [82, 70])
    const beyondContact = field(bow, { ...screen, position: [50, 80.01] }, mark)
    expect(battleArcherInMelee(beyondContact, beyondContact.units[0], plain)).toBe(false)

    const state = field(bow, screen, mark)
    const [archer, swords, rangedTarget] = state.units
    expect(battleArcherInMelee(state, archer, plain)).toBe(true)
    const shoot = { type: 'attack', targetId: mark.id } as const
    expect(issueBattleOrder(state, bow.id, shoot, plain)).toBe(true)
    advance(state, clashTicks)
    expect(archer.order).toEqual(shoot)
    expect(archer.position).toEqual(bow.position)
    expect(swords.strength).toBeLessThan(100)
    expect(rangedTarget.strength).toBe(100)

    expect(issueBattleOrder(state, screen.id, { type: 'back' }, plain)).toBe(true)
    advance(state, clashTicks)
    expect(battleArcherInMelee(state, archer, plain)).toBe(false)
    expect(archer.order).toEqual(shoot)
    expect(rangedTarget.strength).toBeLessThan(100)
  })

  it('can shoot past a nearby enemy who cannot reach the archer through terrain', () => {
    const obstacle = { costAt: ([, z]: BattlePoint) => z >= 74 && z <= 76 ? Infinity : 1,
      blocksSight: ([, from]: BattlePoint, [, to]: BattlePoint) => (from < 75) !== (to < 75) }
    const state = field(soldier('bow', 'attacker', 'B', [50, 70]), soldier('screen', 'defender', 'L', [50, 78]),
      soldier('mark', 'defender', 'P', [82, 70]))
    const [archer, screened, mark] = state.units
    expect(battleArcherInMelee(state, archer, plain)).toBe(true)
    expect(battleArcherInMelee(state, archer, obstacle)).toBe(false)
    advance(state, clashTicks, obstacle)
    expect(archer.strength).toBe(100)
    expect(screened.strength).toBe(100)
    expect(mark.strength).toBeLessThan(100)
  })

  it('keeps the bow when an impassable channel blocks melee but leaves clear sight', () => {
    const channel = { costAt: ([, z]: BattlePoint) => z >= 73 && z <= 77 ? Infinity : 1 }
    const state = field(soldier('bow', 'attacker', 'B', [50, 70]), soldier('bank', 'defender', 'L', [50, 79]),
      soldier('mark', 'defender', 'P', [82, 70]))
    const [archer, bank, mark] = state.units
    expect(battleArcherInMelee(state, archer, channel)).toBe(false)
    expect(battleUnitMeleeOpponent(state, bank, channel)).toBeUndefined()
    expect(battleUnitMeleeOpponent(state, archer, channel)).toBeUndefined()
    expect(issueBattleOrder(state, 'bow', { type: 'attack', targetId: 'mark' }, channel)).toBe(true)
    advance(state, clashTicks, channel)
    expect(bank.strength).toBe(100)
    expect(archer.strength).toBe(100)
    expect(mark.strength).toBeLessThan(100)
  })

  it('keeps ground archers at range when an adjacent opponent is behind a closed wall', () => {
    const state = fortress(soldier('bow', 'defender', 'B', [66, 82]), soldier('screen', 'attacker', 'L', [56, 82]),
      soldier('mark', 'attacker', 'P', [96, 82]))
    const [archer, screened, mark] = state.units
    expect(battleArcherInMelee(state, archer, plain)).toBe(false)
    advance(state, clashTicks)
    expect(archer.strength).toBe(100)
    expect(screened.strength).toBe(100)
    expect(mark.strength).toBeLessThan(100)
  })

  it.each(['L', 'H'] as const)('lets foot archers wound %s with daggers but lose an even open melee', (kind) => {
    const state = field(soldier('bow', 'attacker', 'B', [50, 70]), soldier('swords', 'defender', kind, [60, 70]))
    const [archer, swords] = state.units
    advance(state, clashTicks)
    expect(swords.strength).toBeLessThan(100)
    expect(archer.strength).toBeLessThan(swords.strength)
    for (let tick = 0; tick < 600 && !state.result; tick++) stepBattle(state, plain, [])
    expect(state.result).toMatchObject({ winner: 'defender', reason: 'attacker-routed' })
  })

  it('lets surviving builders reach the crest under continuous bow fire', () => {
    const state = fortress(soldier('bow', 'defender', 'B', [76, 82]), soldier('climber', 'attacker', 'L', [55, 82]))
    expect(deployBattleWallUnit(state, 'bow', 'parapet', plain)).toBe(true)
    const [archer, climber] = state.units
    expect(issueBattleOrder(state, climber.id, { type: 'deploy-ladder', to: [60, 82] }, plain)).toBe(true)
    advance(state, 2 * clashTicks)
    expect(climber.strength).toBeLessThan(100)
    expect(climber.ladderDeployment).toBeDefined()
    for (let tick = 0; tick < 140 && !climber.wallTraversal?.contestedBy; tick++) stepBattle(state, plain, [])
    expect(battleArcherInMelee(state, archer, plain)).toBe(true)
    const before = archer.strength
    advance(state, clashTicks)
    expect(archer.strength).toBeLessThan(before)
  })

  it('gives an archer on a post a dagger only at a contested ladder crest and replays the exchange', () => {
    const state = fortress(soldier('bow', 'defender', 'B', [76, 82]), soldier('climber', 'attacker', 'L', [55, 82]),
      soldier('mark', 'attacker', 'P', [30, 106]))
    expect(deployBattleWallUnit(state, 'bow', 'parapet', plain)).toBe(true)
    const opening = structuredClone(state)
    const [archer, climber, mark] = state.units
    expect(distance(archer.position, climber.position)).toBeLessThan(10)
    expect(battleArcherInMelee(state, archer, plain)).toBe(false)
    advance(state, clashTicks)
    expect(archer.strength).toBe(100)
    expect(climber.strength).toBeLessThan(100)

    expect(issueBattleOrder(state, climber.id, { type: 'deploy-ladder', to: [60, 82] }, plain)).toBe(true)
    expect(issueBattleOrder(state, archer.id, { type: 'attack', targetId: mark.id }, plain)).toBe(true)
    for (let tick = 0; tick < 210 && !climber.wallTraversal?.contestedBy; tick++) {
      expect(battleArcherInMelee(state, archer, plain)).toBe(false)
      stepBattle(state, plain, [])
    }
    expect(climber.wallTraversal?.contestedBy).toBe(archer.id)
    expect(battleArcherInMelee(state, archer, plain)).toBe(true)
    expect(battleUnitMeleeOpponent(state, archer, plain)).toBe(climber.id)
    expect(battleUnitMeleeOpponent(state, climber, plain)).toBe(archer.id)
    expect(mark.strength).toBeLessThan(100)
    const before = [archer.strength, climber.strength, mark.strength]
    advance(state, clashTicks)
    expect(archer.strength).toBeLessThan(before[0])
    expect(climber.strength).toBeLessThan(before[1])
    expect(mark.strength).toBe(before[2])
    withdrawBattleSide(state, 'attacker')

    const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state }, plain)!
    while (replay.status === 'running') stepBattleReplay(replay)
    expect(replay.status).toBe('complete')
    expect(replay.state).toEqual(state)
  })
})
