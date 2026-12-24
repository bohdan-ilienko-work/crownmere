import { describe, expect, it } from 'vitest'
import { battleBaseAttackRange, battleRangeAtHeight, battleWallSectionStrength, battleWeaponStructureRange, createBattle, issueBattleOrder,
  stepBattle, withdrawBattleSide,
  type BattleEvent, type BattlePoint, type BattleSpec, type BattleState, type BattleTerrain, type LandUnitKind } from './battle'
import { createBattleReplay, stepBattleReplay } from './battle-replay'
import { BATTLE_WEATHERS } from './battle-weather'

const plain: BattleTerrain = { costAt: () => 1 }

function field(kind: LandUnitKind, target: BattlePoint = [89, 80]): BattleSpec {
  return { id: 'artillery-field', kind: 'field', size: [220, 150], approach: [1, 0], units: [
    { id: 'engine', kind, side: 'attacker', position: [35, 80], strength: 100 },
    { id: 'mark', kind: 'P', side: 'defender', position: target, strength: 100 },
  ] }
}

function duel(kind: LandUnitKind, target: BattlePoint = [89, 80], terrain = plain): BattleState {
  const state = createBattle(field(kind, target))
  advance(state, 70, terrain)
  return state
}

function advance(state: BattleState, toTick: number, terrain = plain): void {
  while (!state.result && state.tick < toTick) stepBattle(state, terrain, [])
}

function shots(state: BattleState) {
  return state.logs.filter((event): event is Extract<BattleEvent, { type: 'artillery-shot' }> => event.type === 'artillery-shot')
}

function siege(kind: LandUnitKind): BattleSpec {
  const spec = field(kind, [131, 80])
  return { ...spec, kind: 'assault', gate: { position: [78, 70], courtyard: [156, 80], strength: 100 }, siege: {
    walls: [
      { id: 'west', from: [78, 31], to: [78, 126], inward: [1, 0], height: 7, layer: 'outer' },
      { id: 'south', from: [78, 126], to: [185, 126], inward: [0, -1], height: 7, layer: 'outer' },
      { id: 'east', from: [185, 126], to: [185, 31], inward: [-1, 0], height: 7, layer: 'outer' },
      { id: 'north', from: [185, 31], to: [78, 31], inward: [0, 1], height: 7, layer: 'outer' },
    ],
    entries: [], wallPositions: [], sections: [
      { id: 'curtain', wallId: 'west', from: [78, 75], to: [78, 85], strength: 74, damageResistance: 0.2 },
      { id: 'adjoining', wallId: 'west', from: [78, 85], to: [78, 95], strength: 74, damageResistance: 0.2 },
    ],
  } }
}

describe('lob artillery', () => {
  it('distinguishes the trebuchet’s reach and minimum distance from the catapult and ballista', () => {
    expect(duel('TREB', [168, 80]).units[1].strength).toBeLessThan(100)
    expect(duel('TREB', [174, 80]).units[1].strength).toBe(100)
    const hill: BattleTerrain = { ...plain, elevationAt: ([x]) => x <= 40 ? 3 : 0 }
    expect(duel('TREB', [174, 80], hill).units[1].strength).toBeLessThan(100)
    expect(duel('TREB', [136, 80]).units[1].strength).toBeLessThan(100)
    expect(duel('CAT', [136, 80]).units[1].strength).toBe(100)
    expect(duel('BAL', [136, 80]).units[1].strength).toBe(100)
    expect(duel('TREB', [55, 80]).units[1].strength).toBe(100)
    expect(duel('CAT', [55, 80]).units[1].strength).toBeLessThan(100)
    expect(duel('CAT', [43, 80]).units[1].strength).toBe(100)
  })

  it('concentrates catapult damage on tightly packed enemies and preserves its own screen', () => {
    const spec = field('CAT')
    spec.units = [...spec.units,
      { id: 'neighbor', kind: 'P', side: 'defender', position: [89, 88], strength: 100 },
      { id: 'screen', kind: 'P', side: 'attacker', position: [89, 68], strength: 100 },
    ]
    const strike = (spacing: 'loose' | 'close') => {
      const state = createBattle(spec)
      for (const unit of state.units) if (unit.side === 'defender') unit.spacing = spacing
      expect(issueBattleOrder(state, 'engine', { type: 'attack', targetId: 'mark' }, plain)).toBe(true)
      advance(state, 70)
      return state.units.map(({ strength }) => strength)
    }
    const close = strike('close')
    const loose = strike('loose')
    expect(close[1]).toBeLessThan(duel('TREB').units[1].strength)
    expect(close[2]).toBeLessThan(100)
    expect(loose[1] - close[1]).toBeGreaterThan(10)
    expect(loose[2]).toBeGreaterThan(close[2])
    expect(close[3]).toBe(100)
    expect(loose[3]).toBe(100)
  })

  it('resolves a stone against units at its impact tick even if its engine has stopped', () => {
    const state = createBattle(field('CAT'))
    advance(state, 40)
    const shot = shots(state)[0]
    expect(shot.impactTick).toBeGreaterThan(shot.tick)
    expect(state.units[1].strength).toBe(100)
    expect(issueBattleOrder(state, 'engine', { type: 'hold' }, plain)).toBe(true)
    advance(state, shot.impactTick! - 1)
    expect(state.units[1].strength).toBe(100)
    advance(state, shot.impactTick!)
    expect(state.units[1].strength).toBeLessThan(100)
    expect(state.logs).toContainEqual(expect.objectContaining({ type: 'clash', unitId: 'mark', tick: shot.impactTick }))
  })

  it('lobs over a parapet but can be screened by high terrain', () => {
    const state = createBattle(siege('TREB'))
    advance(state, 40)
    expect(shots(state)[0]).toMatchObject({ targetId: 'mark', targetType: 'unit', arcHeight: 19 })
    const ballista = createBattle(siege('BAL'))
    advance(ballista, 40)
    expect(ballista.units[1].strength).toBe(100)
    const ridge: BattleTerrain = { ...plain, elevationAt: ([x]) => x >= 60 && x <= 65 ? 25 : 0 }
    expect(shots(duel('TREB', [89, 80], ridge))).toHaveLength(0)
  })

  it('can bombard a wall beyond the range of its elevated archers', () => {
    const spec = siege('TREB')
    const shift = ([x, y]: BattlePoint): BattlePoint => [x + 67, y]
    const fort = spec.siege!
    const state = createBattle({
      ...spec, size: [270, 150],
      gate: { ...spec.gate!, position: shift(spec.gate!.position), courtyard: shift(spec.gate!.courtyard) },
      siege: {
        ...fort,
        walls: fort.walls!.map((wall) => ({ ...wall, from: shift(wall.from), to: shift(wall.to) })),
        sections: fort.sections!.map((section) => ({ ...section, from: shift(section.from), to: shift(section.to) })),
        wallPositions: [{ id: 'watch', wall: 'front', wallId: 'west', position: [145, 92], access: [153, 92], elevation: 7 }],
      },
      units: [spec.units[0], { ...spec.units[1], kind: 'B', position: [153, 92], initialWallStationId: 'watch' }],
    })
    expect(issueBattleOrder(state, 'engine', { type: 'wall-section', sectionId: 'curtain' }, plain)).toBe(true)
    advance(state, 75)
    expect(shots(state)[0]).toMatchObject({ from: [35, 80], to: [145, 80], targetId: 'curtain' })
    expect(battleWallSectionStrength(state, 'curtain')).toBeLessThan(74)
    expect(state.logs.some(({ type }) => type === 'ranged-shot')).toBe(false)
    expect(state.units[0].strength).toBe(100)
  })

  it('breaches masonry faster with a trebuchet and replays its exact volleys and cooldown', () => {
    const state = createBattle(siege('TREB'))
    const catapult = createBattle(siege('CAT'))
    const opening = structuredClone(state)
    for (const battle of [state, catapult]) {
      expect(issueBattleOrder(battle, 'engine', { type: 'wall-section', sectionId: 'curtain' }, plain)).toBe(true)
      advance(battle, 143)
    }
    expect(shots(state).map(({ tick }) => tick)).toEqual([40])
    expect(battleWallSectionStrength(state, 'curtain')).toBeLessThan(battleWallSectionStrength(catapult, 'curtain'))
    expect(shots(catapult).map(({ tick }) => tick)).toEqual([40, 108])
    advance(state, 144)
    expect(shots(state).map(({ tick }) => tick)).toEqual([40, 144])
    const lastImpact = shots(state)[1].impactTick!
    advance(state, lastImpact - 1)
    expect(battleWallSectionStrength(state, 'curtain')).toBeGreaterThan(0)
    advance(state, lastImpact)
    expect(battleWallSectionStrength(state, 'curtain')).toBe(0)
    expect(battleWallSectionStrength(state, 'adjoining')).toBe(74)
    expect(state.gateStrength).toBe(100)
    expect(shots(state)[0]).toMatchObject({ kind: 'TREB', targetId: 'curtain', targetType: 'wall-section',
      from: [35, 80], to: [78, 80], fromElevation: 4, toElevation: 5.25 })
    withdrawBattleSide(state, 'defender')
    const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state }, plain)!
    while (replay.status === 'running') stepBattleReplay(replay)
    expect(replay.status).toBe('complete')
    expect(replay.state).toEqual(state)
  })
})

describe('ballista standoff range', () => {
  const ramp: BattleTerrain = { ...plain, elevationAt: ([x]) => Math.max(0, Math.min(4, x - 136)) }

  function wallWatch(engine: BattlePoint): BattleSpec {
    return {
      ...field('BAL'), kind: 'assault', weather: 'mist', naturalRelief: true,
      gate: { position: [140, 70], courtyard: [175, 70], strength: 100, openingWidth: 8 },
      units: [
        { id: 'engine', kind: 'BAL', side: 'attacker', position: engine, strength: 100 },
        { id: 'watch', kind: 'B', side: 'defender', position: [147, 76], strength: 100, initialWallStationId: 'watch-post' },
      ],
      siege: {
        entries: [],
        walls: [{ id: 'curtain', from: [140, 28], to: [140, 122], inward: [1, 0], layer: 'outer', height: 9 }],
        wallPositions: [{ id: 'watch-post', wall: 'front', wallId: 'curtain', position: [140, 76], access: [147, 76], elevation: 9 }],
      },
    }
  }

  it('keeps worst-case ballistas beyond all bow types and worst-case trebuchets beyond ballistas in every weather', () => {
    for (const weather of BATTLE_WEATHERS) {
      const state = createBattle({ ...field('BAL'), weather })
      for (const layered of [false, true]) {
        const bow = Math.max(...(['B', 'RB'] as const).map(kind => battleRangeAtHeight(battleBaseAttackRange(kind, weather), Infinity, layered, kind)))
        expect(battleRangeAtHeight(battleBaseAttackRange('BAL', weather), -Infinity, layered, 'BAL')).toBeGreaterThan(bow)
        expect(battleRangeAtHeight(battleWeaponStructureRange(state, 'BAL')!, -Infinity, layered, 'BAL')).toBeGreaterThan(bow)
        const longestBallista = battleRangeAtHeight(battleBaseAttackRange('BAL', weather), Infinity, layered, 'BAL')
        expect(battleRangeAtHeight(battleBaseAttackRange('TREB', weather), -Infinity, layered, 'TREB')).toBeGreaterThan(longestBallista)
        expect(battleRangeAtHeight(battleWeaponStructureRange(state, 'TREB')!, -Infinity, layered, 'TREB')).toBeGreaterThan(longestBallista)
      }
    }
  })

  it('hits a raised watch in mist from outside its reach and preserves the earlier range in a replay', () => {
    const opening = createBattle(wallWatch([76, 76]))
    const battle = structuredClone(opening)
    expect(issueBattleOrder(battle, 'engine', { type: 'attack', targetId: 'watch' }, ramp)).toBe(true)
    expect(battle.pending[0].path).toEqual([])
    advance(battle, 40, ramp)
    expect(battle.units[0]).toMatchObject({ position: [76, 76], strength: 100 })
    expect(battle.units[1].strength).toBeLessThan(100)

    const earlier = structuredClone(opening)
    delete earlier.ballistaRangeRules
    advance(earlier, 40, ramp)
    expect(earlier.units[1].strength).toBe(100)
    withdrawBattleSide(earlier, 'defender')
    const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: earlier }, ramp)!
    while (replay.status === 'running') stepBattleReplay(replay)
    expect(replay.status).toBe('complete')
    expect(replay.state).toEqual(earlier)
  })

  it('approaches only as far as needed to bombard a gate below the watch in mist', () => {
    const battle = createBattle(wallWatch([45, 70]))
    expect(issueBattleOrder(battle, 'engine', { type: 'gate' }, ramp)).toBe(true)
    expect(Math.hypot(battle.pending[0].destination![0] - 140, battle.pending[0].destination![1] - 76)).toBeGreaterThan(61.2)
    advance(battle, 140, ramp)
    expect(battle.gateStrength).toBeLessThan(100)
    expect(battle.units[0].strength).toBe(100)
  })
})
