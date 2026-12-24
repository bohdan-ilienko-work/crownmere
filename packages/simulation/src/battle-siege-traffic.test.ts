import { describe, expect, it } from 'vitest'
import { createBattle, stepBattle, withdrawBattleSide } from './battle'
import type { BattleState, BattleTerrain, BattleUnit } from './battle'
import { distance, findBattleRoute, insideBattleCourt } from './battle-navigation'
import { createBattleReplay, stepBattleReplay } from './battle-replay'

const plain: BattleTerrain = { costAt: () => 1 }

function siegeQueue(kind: 'L' | 'RAM') {
  const state = createBattle({
    id: 'congested-apron', kind: 'assault', tacticalRules: 'paced', size: [220, 180], approach: [1, 0],
    gate: { position: [80, 90], courtyard: [125, 90], strength: 100, openingWidth: 10, depth: 100 },
    siege: {
      walls: [
        { id: 'front', from: [80, 20], to: [80, 160], layer: 'outer', height: 4, inward: [1, 0] },
        { id: 'south', from: [80, 160], to: [180, 160], layer: 'outer', height: 4, inward: [0, -1] },
        { id: 'east', from: [180, 160], to: [180, 20], layer: 'outer', height: 4, inward: [-1, 0] },
        { id: 'north', from: [180, 20], to: [80, 20], layer: 'outer', height: 4, inward: [0, 1] },
      ],
      entries: [{ id: 'gate-front', kind: 'gate', wall: 'front', wallId: 'front',
        position: [80, 90], inside: [88, 90], outside: [72, 90], approach: [[65, 90]], openingWidth: 10, strength: 100 }],
      wallPositions: [],
    },
    units: [
      { id: 'column', kind, side: 'attacker', allied: true, position: [32, 60], strength: 100 },
      { id: 'friendly', kind: 'P', side: 'attacker', position: [40, 60], strength: 100 },
      { id: 'reserve', kind: 'P', side: 'defender', position: [135, 120], strength: 100 },
    ],
  })
  state.ladders = [{ id: 'ladder', builderId: 'friendly', side: 'attacker', progress: 90, required: 90, entry: {
    id: 'ladder', kind: 'ladder', wall: 'front', wallId: 'front', position: [80, 60], outside: [74, 60],
    inside: [86, 60], openingWidth: 6, approach: [[60, 60]],
  } }]
  // As in a resumed siege, the next few four-unit grid nodes are now occupied.
  const column = state.units[0]
  column.order = kind === 'L' ? { type: 'climb', entryId: 'ladder' } : { type: 'gate', gateId: 'gate-front' }
  column.destination = kind === 'L' ? [74, 60] : [74, 90]
  column.path = [[36, 60], [40, 60], [44, 60], [48, 60], [52, 60], column.destination]
  return state
}

function progress(state: BattleState, done: (unit: BattleUnit) => boolean, terrain = plain) {
  const [column, friendly] = state.units
  for (let tick = 0; tick < 500 && !done(column); tick++) {
    const before = column.position
    stepBattle(state, terrain, [])
    expect(distance(column.position, before)).toBeLessThan(1)
    expect(distance(column.position, friendly.position)).toBeGreaterThanOrEqual(7.99)
  }
}

describe('siege traffic', () => {
  it('rejects a sealed ring before searching the grid, but follows a newly open gate or a gap in a partial wall', () => {
    const state = siegeQueue('L')
    let queries = 0
    const terrain = { costAt: () => { queries++; return 1 } }
    const acrossWall = () => findBattleRoute(state, [40, 60], [100, 60], terrain)
    expect(acrossWall()).toBeNull()
    expect(queries).toBeLessThan(5)
    state.gateStrength = 0
    expect(acrossWall()).not.toBeNull()
    state.gateStrength = 100
    state.spec.siege!.walls = state.spec.siege!.walls!.filter(({ id }) => id !== 'north')
    expect(acrossWall()!.some(([, z]) => z < 20)).toBe(true)
  })

  it('takes an open side lane to the same ladder and replays the detour', () => {
    const opening = siegeQueue('L')
    const played = structuredClone(opening)
    const blockedSide: BattleTerrain = { costAt: ([, z]) => z < 55 ? Infinity : 1 }
    progress(played, (column) => !column.wallTraversal && insideBattleCourt(played, column.position), blockedSide)
    expect(insideBattleCourt(played, played.units[0].position)).toBe(true)
    expect(played.logs[0]).toMatchObject({ type: 'order', unitId: 'column', order: { type: 'climb', entryId: 'ladder' } })
    expect(played.gateStrength).toBe(100)
    withdrawBattleSide(played, 'attacker')
    const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: played }, blockedSide)!
    while (replay.status === 'running') stepBattleReplay(replay)
    expect(replay.status).toBe('complete')
  })

  it('keeps the siege engine moving to the gate behind a stationary ally', () => {
    const played = siegeQueue('RAM')
    progress(played, () => played.gateStrength < 100)
    expect(played.gateStrength).toBeLessThan(100)
    expect(played.logs[0]).toMatchObject({ type: 'order', unitId: 'column', order: { type: 'gate', gateId: 'gate-front' } })
  })

  it('lets two simultaneous approaches take the same ladder in turn', () => {
    const state = siegeQueue('L')
    const assault = state.units.slice(0, 2)
    for (const [i, unit] of assault.entries()) {
      unit.position = [74, 56 + 8 * i]
      unit.order = { type: 'climb', entryId: 'ladder' }
      unit.destination = [74, 60]
      unit.path = [unit.destination]
      unit.groupMove = true
    }
    const ascended = new Set<string>()
    // Two full formations need time to file off the far side of the ladder one after the other.
    for (let tick = 0; tick < 560; tick++) {
      stepBattle(state, plain, ['attacker'])
      const onLadder = assault.filter(u => u.wallTraversal?.id === 'ladder')
      expect(onLadder.length).toBeLessThanOrEqual(1)
      if (onLadder.length) ascended.add(onLadder[0].id)
      if (assault.every(u => !u.wallTraversal && insideBattleCourt(state, u.position))) break
    }
    expect(ascended.size).toBe(2)
    expect(assault.every(u => !u.wallTraversal && insideBattleCourt(state, u.position))).toBe(true)
    expect(state.gateStrength).toBe(100)
  })

  it('funnels three converging columns through the assigned breach without waiting for the gate', () => {
    const state = siegeQueue('L')
    state.spec.siege!.sections = [{ id: 'gap', wallId: 'front', from: [80, 55], to: [80, 65], strength: 0 }]
    const assault = [state.units[0], state.units[1], { ...state.units[0], id: 'third' }]
    state.units.push(assault[2])
    for (const [i, unit] of assault.entries()) {
      unit.position = i === 2 ? [67, 60] : [74, 56 + i * 8]
      unit.destination = [125, 81 + i * 9]
      unit.order = { type: 'move', viaBreach: 'gap', to: unit.destination }
      unit.path = [[74, 60], [80, 60], [86, 60], unit.destination]
      unit.groupMove = true
    }
    for (let tick = 0; tick < 280 && !assault.every(u => u.position[0] > 86); tick++) {
      const before = assault.map(u => u.position)
      stepBattle(state, plain, ['attacker'])
      assault.forEach((unit, i) => {
        expect(distance(before[i], unit.position)).toBeLessThan(1)
        if (before[i][0] < 80 && unit.position[0] >= 80) expect(Math.abs(unit.position[1] - 60)).toBeLessThan(1)
      })
    }
    expect(assault.every(u => u.position[0] > 86)).toBe(true)
    expect(state.gateStrength).toBe(100)
  })

  it('does not replace a player’s orders when an approach is blocked', () => {
    const played = siegeQueue('L')
    delete played.units[0].allied
    for (let tick = 0; tick < 100; tick++) stepBattle(played, plain, [])
    expect(played.logs.filter((event) => event.type === 'order' && !event.internal)).toEqual([])
  })
})

it('continues past an occupied sub-step at a bend without cutting through a neighbour', () => {
  const state = siegeQueue('RAM')
  const [ram, neighbour] = state.units
  ram.allied = false
  ram.position = [40.04, 60]
  neighbour.position = [32.01, 60]
  ram.path = [[40, 60], [40, 64], [44, 68], ram.destination!]
  progress(state, unit => unit.position[1] > 63)
  expect(ram.position[1]).toBeGreaterThan(63)
})
