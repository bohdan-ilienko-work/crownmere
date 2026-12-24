import { describe, expect, it } from 'vitest'
import { createBattle, deployBattleUnit, deployBattleWallUnit, resetBattleDeployment, stepBattle, withdrawBattleSide } from './battle'
import type { BattlePoint, BattleSpec, BattleTerrain, BattleUnitSpec, LandUnitKind } from './battle'
import { createBattleReplay, stepBattleReplay } from './battle-replay'

const plain: BattleTerrain = { costAt: () => 1 }
const formation = (id: string, kind: LandUnitKind, position: BattlePoint, defender = false): BattleUnitSpec =>
  ({ id, kind, side: defender ? 'defender' : 'attacker', position, strength: 100 })
const reserve = formation('reserve', 'H', [142, 100], true)

function keep(units: BattleUnitSpec[], gateHP = 100, panelHP = 80) {
  const spec: BattleSpec = {
    id: 'siege-roles', kind: 'assault', tacticalRules: 'paced', size: [220, 200], approach: [1, 0],
    gate: { position: [92, 100], courtyard: [142, 100], strength: gateHP, depth: 80, wallWidth: 120, openingWidth: 10 },
    units: [...units, reserve],
    siege: {
      walls: [
        { id: 'front', from: [92, 40], to: [92, 160], inward: [1, 0], layer: 'outer', height: 3 },
        { id: 'south', from: [92, 160], to: [172, 160], inward: [0, -1], layer: 'outer', height: 3 },
        { id: 'rear', from: [172, 160], to: [172, 40], inward: [-1, 0], layer: 'outer', height: 3 },
        { id: 'north', from: [172, 40], to: [92, 40], inward: [0, 1], layer: 'outer', height: 3 },
      ],
      entries: [{ id: 'gate-front', kind: 'gate', wall: 'front', wallId: 'front', position: [92, 100], outside: [84, 100],
        inside: [100, 100], openingWidth: 10, approach: [[77, 100]], strength: gateHP }],
      wallPositions: [{ id: 'post', wallId: 'front', wall: 'front', position: [95, 67], access: [102, 67], elevation: 3 }],
      sections: [{ id: 'panel', wallId: 'front', from: [92, 61], to: [92, 73], strength: panelHP, capacity: 80 }],
    },
  }
  return createBattle(spec)
}

describe('coordinated siege orders', () => {
  it('restores a posted watch on reset, never on a collapsed wall', () => {
    const archer = { ...formation('bow', 'B', [112, 67], true), initialWallStationId: 'post' }
    const state = keep([archer])
    expect(state.units[0].wallStationId).toBe('post')
    expect(deployBattleUnit(state, 'bow', [112, 67], plain)).toBe(true)
    expect(state.units[0].wallStationId).toBeUndefined()
    resetBattleDeployment(state)
    expect(state.units[0].position).toEqual([95, 67])
    expect(keep([archer], 100, 0).units[0].wallStationId).toBeUndefined()
  })

  it('can counter an exposed battery through an open gate without sending the reserve after it', () => {
    const sortie = (hp: number, escort: boolean) => {
      const state = keep([formation('artillery', 'BAL', [72, 100]), formation('line', 'L', [102, 100], true),
        ...(escort ? [formation('screen', 'P', [80, 108])] : [])], hp)
      stepBattle(state, plain, ['defender'])
      expect(state.units.at(-1)?.order.type).toBe('hold')
      return state.units[1].order
    }
    expect(sortie(0, false)).toEqual({ type: 'attack', targetId: 'artillery' })
    expect(sortie(100, false).type).not.toBe('attack')
    expect(sortie(0, true).type).not.toBe('attack')
  })

  it('sorties through a reachable wall breach against a weakened formation while retaining the reserve', () => {
    function response(strength: number, panel: number, screened = false, terrain = plain) {
      const state = keep([{ ...formation('target', 'L', [69, 67]), strength }, formation('picket', 'L', [106, 67], true),
        ...(screened ? [formation('screen', 'P', [78, 70])] : [])], 100, panel)
      stepBattle(state, terrain, ['defender'])
      expect(state.gateStrength).toBe(100)
      expect(state.units.at(-1)?.order.type).toBe('hold')
      return state
    }
    const open = response(33, 0)
    expect(open.units[1].order).toEqual({ type: 'attack', targetId: 'target' })
    expect(open.units[1].path).toContainEqual([92, 67])
    for (let tick = 0; tick < 60; tick++) stepBattle(open, plain, ['defender'])
    expect(open.units[1].position[0]).toBeLessThan(92)
    expect(open.units.at(-1)?.position).toEqual(reserve.position)
    expect(response(100, 0).units[1].order.type).not.toBe('attack')
    expect(response(33, 0, true).units[1].order.type).not.toBe('attack')
    expect(response(33, 80).units[1].order.type).not.toBe('attack')
    const blocked: BattleTerrain = { costAt: ([x, y]) => Math.abs(x - 92) < 3 && Math.abs(y - 67) < 9 ? Infinity : 1 }
    expect(response(33, 0, false, blocked).units[1].order.type).not.toBe('attack')

    const bait = response(33, 0)
    for (let tick = 0; tick < 40 && bait.units[1].position[0] >= 92; tick++) stepBattle(bait, plain, ['defender'])
    expect(bait.units[1].position[0]).toBeLessThan(92)
    bait.units[0].position = [42, 67]
    for (let tick = 0; tick < 20; tick++) stepBattle(bait, plain, ['defender'])
    expect(bait.units[1].order).toEqual({ type: 'move', to: [106, 67] })
  })

  it('protects the closed infantry line facing a gap, but leaves its back exposed', () => {
    const remaining = (x: number, loose: boolean) => {
      const state = keep([formation('push', 'H', [x, 100]), formation('line', 'P', [98, 100], true)], 0)
      if (loose) state.units[1].spacing = 'loose'
      for (let i = 0; i < 40; i++) stepBattle(state, plain, [])
      return state.units[1].strength
    }
    expect(remaining(90, false)).toBeGreaterThan(remaining(90, true))
    expect(remaining(90, false)).toBeGreaterThan(remaining(106, false))
  })

  it('switches bombardment from a weak gate to a better breach as the relative damage changes', () => {
    const army = [formation('artillery', 'BAL', [45, 93])]
    const gate = keep(army, 11)
    const panel = keep(army, 100, 11)
    for (const battle of [gate, panel]) for (let n = 0; n < 40; n++) stepBattle(battle, plain, ['attacker'])
    expect(gate.gateStrength).toBe(0)
    expect(gate.wallSectionStrengths!.panel).toBe(80)
    expect(panel.gateStrength).toBe(100)
    expect(panel.wallSectionStrengths!.panel).toBe(0)
  })

  it('uses a trebuchet to open a weak wall section from outside its minimum range', () => {
    const state = keep([formation('trebuchet', 'TREB', [45, 93]), formation('screen', 'P', [66, 75])], 100, 15)
    stepBattle(state, plain, ['attacker'])
    expect(state.units[0].order).toMatchObject({ type: 'wall-section', sectionId: 'panel' })
    for (let tick = 0; tick < 140; tick++) stepBattle(state, plain, ['attacker'])
    expect(state.wallSectionStrengths!.panel).toBe(0)
    expect(state.units[0].position[0]).toBeLessThan(80)
  })

  it('suppresses a staffed wall instead of shooting the closest decoy and replays the exchange', () => {
    const state = keep([formation('bow', 'B', [60, 67]), formation('decoy', 'P', [47, 67], true),
      formation('ram', 'RAM', [53, 100]), formation('watch', 'B', [102, 67], true)])
    expect(deployBattleWallUnit(state, 'watch', 'post', plain)).toBe(true)
    const opening = structuredClone(state)
    for (let n = 0; n < 40; n++) stepBattle(state, plain, ['attacker', 'defender'])
    expect(state.units[0].order).toEqual({ type: 'attack', targetId: 'watch' })
    expect(state.units[1].strength).toBe(100)
    expect(state.units[3].strength).toBeLessThan(100)
    expect(state.units[3].order).toEqual({ type: 'attack', targetId: 'ram' })
    expect(state.units[2].strength).toBeLessThan(100)
    withdrawBattleSide(state, 'attacker')
    const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state }, plain)!
    while (replay.status === 'running') stepBattleReplay(replay)
    expect(replay.status).toBe('complete')
    expect(replay.state).toEqual(state)
  })

  it('keeps the approach clear for the ram, then sends infantry through the resulting gate', () => {
    const army = [formation('ram', 'RAM', [70, 100]), formation('pikes', 'P', [53, 88]), formation('swords', 'L', [56, 122])]
    const state = keep(army, 18)
    stepBattle(state, plain, ['attacker'])
    expect(state.units[0].order).toMatchObject({ type: 'gate' })
    expect(state.units.slice(1, 3).every(({ order }) => order.type !== 'gate')).toBe(true)
    for (let n = 0; n < 280; n++) stepBattle(state, plain, ['attacker'])
    expect(state.gateStrength).toBe(0)
    expect(state.units.slice(1, 3).some(({ position }) => position[0] > 98)).toBe(true)
  })

  it('intercepts a sortie against the artillery only after spotting it', () => {
    const army = [formation('artillery', 'BAL', [27, 74]), formation('guard', 'P', [37, 57]),
      formation('raider', 'L', [27, 101], true)]
    const hidden = keep(army)
    const observed = keep(army)
    stepBattle(hidden, { ...plain, forestAt: ([x, y]) => x < 30 && y > 97 }, ['attacker'])
    stepBattle(observed, plain, ['attacker'])
    expect(hidden.units[1].order.type).not.toBe('attack')
    expect(observed.units[1].order).toEqual({ type: 'attack', targetId: 'raider' })
  })

  it('protects the threatened entrance while keeping the central reserve back', () => {
    const state = keep([formation('ram', 'RAM', [72, 100]), formation('line', 'L', [55, 80]),
      formation('picket', 'P', [123, 80], true)])
    stepBattle(state, plain, ['defender'])
    expect(state.units[2].order).toEqual({ type: 'move', to: [100, 100] })
    expect(state.units[3].order.type).toBe('hold')
  })

  it('counterattacks a distant incursion in the outer streets while protecting the objective', () => {
    const state = keep([formation('raiders', 'RW', [102, 48]), formation('patrol', 'P', [119, 86], true),
      formation('archers', 'B', [145, 146], true)])
    stepBattle(state, plain, ['defender'])
    for (const ally of state.units.slice(1, 3)) expect(ally.order).toEqual({ type: 'attack', targetId: 'raiders' })
    expect(state.units[3].order.type).toBe('hold')
    for (let tick = 1; tick < 220; tick++) stepBattle(state, plain, ['defender'])
    expect(state.units[0].strength).toBeLessThan(100)
    expect(state.units[3].position).toEqual(reserve.position)
  })

  it('divides the relief column between targets while it is outside the walls', () => {
    const state = keep([formation('first', 'P', [71, 97]), formation('second', 'P', [72, 120])])
    state.spec.reinforcements = [{ armyId: 'aid', name: 'aid', arrivalTick: 1, side: 'defender', allied: true,
      units: [78, 89, 100, 111, 122].map(y => formation('inf-' + y, 'L', [10, y], true)) }]
    for (let i = 0; i < 6; i++) stepBattle(state, plain, [])
    const relief = state.units.filter(u => u.reinforcementArmyId)
    expect(new Set(relief.map(({ order }) => order.type === 'attack' && order.targetId))).toEqual(new Set(['first', 'second']))
    expect(relief.every(u => u.pace === 'run')).toBe(true)
    expect(state.units[2].order.type).toBe('hold')
  })

  it('reserves the approach for a ram at a single-curtain town without wall sections', () => {
    const state = keep([formation('line', 'L', [46, 99]), formation('ram', 'RAM', [69, 100])])
    state.spec.siege!.walls = undefined
    state.spec.siege!.sections = undefined
    stepBattle(state, plain, ['attacker'])
    expect(state.units[0].order.type).toBe('move')
    expect(Math.abs(state.units[0].destination![1] - 100)).toBeGreaterThanOrEqual(10)
    expect(state.units[1].order).toMatchObject({ type: 'gate' })
  })

  it('does not use the position of a hidden enemy to shift the staging line', () => {
    const force = [formation('line', 'H', [28, 99]), formation('ram', 'RAM', [45, 114])]
    const baseline = keep(force)
    stepBattle(baseline, plain, ['attacker'])
    const slot = baseline.units[0].destination!
    const concealed = keep([...force, formation('ambush', 'L', slot, true)])
    const fog: BattleTerrain = { ...plain, forestAt: ([x, y]) => x === slot[0] && y === slot[1] }
    stepBattle(concealed, fog, ['attacker'])
    expect(concealed.units[0].order).toEqual(baseline.units[0].order)
  })

  it('limits each active ladder to a pair of infantry formations and keeps bows off it', () => {
    const state = keep([formation('pike', 'P', [67, 67]), formation('rear', 'L', [57, 55]),
      formation('flank', 'H', [52, 83]), formation('bow', 'B', [38, 67])])
    state.ladders = [{ id: 'ladder', progress: 90, required: 90, builderId: 'pike', side: 'attacker',
      entry: { id: 'ladder', kind: 'ladder', wall: 'front', wallId: 'front', position: [92, 67],
        outside: [84, 67], inside: [100, 67], openingWidth: 0, approach: [[77, 67]], elevation: 3 } }]
    stepBattle(state, plain, ['attacker'])
    expect(state.units.filter(({ order }) => order.type === 'climb')).toHaveLength(2)
    expect(state.units[3].order.type).not.toBe('climb')
  })
})
