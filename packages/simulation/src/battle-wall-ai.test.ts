import { describe, expect, it } from 'vitest'
import {
  battleWallGuardAt, createBattle, deployBattleWallUnit, issueBattleOrder, stepBattle, withdrawBattleSide,
} from './battle'
import type { BattlePoint, BattleSpec, BattleState, BattleTerrain, BattleUnitSpec, BattleWallSegment } from './battle'
import { distance, insideBattleCourt } from './battle-navigation'
import { createBattleReplay, stepBattleReplay } from './battle-replay'

const plain = { costAt: () => 1 }
const walls: BattleWallSegment[] = [
  { id: 'front', from: [60, 55], to: [60, 145], inward: [1, 0], layer: 'outer', height: 3 },
  { id: 'south', from: [60, 145], to: [140, 145], inward: [0, -1], layer: 'outer', height: 3 },
  { id: 'rear', from: [140, 145], to: [140, 55], inward: [-1, 0], layer: 'outer', height: 3 },
  { id: 'north', from: [140, 55], to: [60, 55], inward: [0, 1], layer: 'outer', height: 3 },
]
const center: BattlePoint = [107, 100]
const archer = (id: string, position: BattlePoint, allied?: boolean): BattleUnitSpec => ({ id, kind: 'B', side: 'defender', position, strength: 100, allied })
const reserve: BattleUnitSpec = { id: 'reserve', kind: 'H', side: 'defender', position: center, strength: 100 }
const invader: BattleUnitSpec = { id: 'invader', kind: 'P', side: 'attacker', position: [52, 81], strength: 100 }

function fortress(units: BattleUnitSpec[]): BattleSpec {
  return { id: 'wall-ai', kind: 'assault', size: [220, 200], approach: [1, 0], units,
    gate: { position: [60, 100], courtyard: center, strength: 100, depth: 80, wallWidth: 90, openingWidth: 10 },
    siege: { walls, entries: [{ id: 'gate-front', kind: 'gate', wall: 'front', wallId: 'front', position: [60, 100],
      outside: [52, 100], inside: [68, 100], openingWidth: 10, approach: [[45, 100]], strength: 100 }], wallPositions: [
      { id: 'front-north', wall: 'front', wallId: 'front', position: [64, 81], access: [71, 81], elevation: 3 },
      { id: 'front-south', wall: 'front', wallId: 'front', position: [64, 119], access: [71, 119], elevation: 3 },
      { id: 'north', wall: 'left', wallId: 'north', position: [88, 59], access: [88, 67], elevation: 3 },
    ] },
  }
}

function advance(state: BattleState, count: number, terrain: BattleTerrain = plain): void {
  while (count-- > 0) stepBattle(state, terrain, ['defender'])
}

describe('defensive wall orders', () => {
  it('keeps more archers in reserve under a cautious commander during a siege', () => {
    const spec = fortress([
      archer('first', [72, 81]), archer('second', [72, 119]), archer('third', [95, 78]), archer('fourth', [97, 106]),
      { ...invader, position: [28, 93] },
    ]);
    const aggressive = createBattle({ ...spec, aiTemperaments: { defender: 'aggressive' } });
    const cautious = createBattle({ ...spec, aiTemperaments: { defender: 'cautious' } });
    for (const battle of [aggressive, cautious]) advance(battle, 1);
    const sentToWalls = (battle: BattleState) => battle.units.filter(({ order }) => order.type === 'wall').length;
    expect(sentToWalls(aggressive)).toBe(3);
    expect(sentToWalls(cautious)).toBe(2);
  });

  it('prefers a clear shot, commits separate posts and leaves a formation in the courtyard', () => {
    const state = createBattle(fortress([
      archer('first', [72, 81]), archer('second', [72, 119]), archer('third', [95, 78]),
      { ...invader, position: [28, 93] },
    ]))
    const screened = { ...plain, blocksSight: ([x, z]: BattlePoint) => x === 60 && z < 100 }
    advance(state, 1, screened)
    expect(state.units[0].order).toEqual({ type: 'wall', stationId: 'front-south' })
    const posts = state.units.flatMap(({ order }) => order.type === 'wall' ? [order.stationId] : [])
    expect(posts).toHaveLength(2)
    expect(new Set(posts).size).toBe(2)
    advance(state, 130, screened)
    expect(state.units[2]).toMatchObject({ order: { type: 'hold' }, position: [95, 78] })
    expect(state.logs.filter((event) => event.type === 'order' && event.order.type === 'wall')).toHaveLength(2)
  })

  it.each(['L', 'P', 'H'] as const)('sends %s infantry to an active ladder before it is ready', (kind) => {
    const state = createBattle(fortress([invader, { ...reserve, id: 'guard', kind, position: [71, 81] }, reserve]))
    expect(issueBattleOrder(state, invader.id, { type: 'deploy-ladder', to: [60, 81] }, plain)).toBe(true)
    advance(state, 21)
    const ladder = state.ladders![0]
    expect(ladder.progress).toBeLessThan(ladder.required)
    expect(state.units.find(({ id }) => id === 'guard')?.order).toEqual({ type: 'wall', stationId: 'front-north' })
    advance(state, 35)
    expect(battleWallGuardAt(state, ladder.entry)?.id).toBe('guard')
    expect(state.units.find(({ id }) => id === reserve.id)?.position).toEqual(center)
  })

  it('covers an already operational ladder and holds the crest against an incoming climber', () => {
    const guard = { ...reserve, id: 'guard', position: [71, 81] } as const
    const state = createBattle(fortress([invader, guard, reserve]))
    expect(issueBattleOrder(state, invader.id, { type: 'deploy-ladder', to: [60, 81] }, plain)).toBe(true)
    for (let tick = 0; tick < 160 && !state.ladders?.some(({ progress, required }) => progress >= required); tick++) {
      stepBattle(state, plain, [])
    }
    expect(state.ladders?.[0].progress).toBe(state.ladders?.[0].required)
    advance(state, 60)
    expect(state.units[0].wallTraversal?.contestedBy).toBe(guard.id)
    expect(state.units[1].wallStationId).toBe('front-north')
    expect(state.logs.filter((event) => event.type === 'order' && event.order.type === 'wall')).toHaveLength(1)
  })

  it('honors a manual same-tick post reservation when an allied archer chooses independently', () => {
    const spec = fortress([invader, archer('player', [71, 81]), archer('ally', [71, 91], true), reserve])
    const state = createBattle(spec)
    expect(issueBattleOrder(state, 'player', { type: 'wall', stationId: 'front-north' }, plain)).toBe(true)
    stepBattle(state, plain, [])
    const orders = state.logs.flatMap((event) => event.type === 'order' && event.order.type === 'wall'
      ? [{ unit: event.unitId, post: event.order.stationId, ai: event.ai ?? false }] : [])
    expect(orders).toHaveLength(2)
    expect(orders[0]).toEqual({ unit: 'player', post: 'front-north', ai: false })
    expect(orders[1]).toMatchObject({ unit: 'ally', ai: true })
    expect(orders[1].post).not.toBe(orders[0].post)
  })

  it('leaves a breached quiet wall, reinforces the courtyard and replays the withdrawal exactly', () => {
    const spec = fortress([{ ...invader, position: [15, 20] }, archer('watch', [76, 80]), reserve])
    spec.gate!.strength = 0
    const state = createBattle(spec)
    expect(deployBattleWallUnit(state, 'watch', 'front-north', plain)).toBe(true)
    const opening = JSON.parse(JSON.stringify(state)) as BattleState
    advance(state, 1)
    expect(state.units[1].wallTraversal?.direction).toBe('down')
    advance(state, 145)
    expect(state.units[1].wallStationId).toBeUndefined()
    expect(insideBattleCourt(state, state.units[1].position)).toBe(true)
    expect(distance(state.units[1].position, center)).toBeLessThanOrEqual(16)
    expect(state.logs.filter((event) => event.type === 'order' && event.order.type === 'wall')).toHaveLength(0)
    withdrawBattleSide(state, 'attacker')

    const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state }, plain)!
    while (replay.status === 'running') stepBattleReplay(replay)
    expect(replay.status).toBe('complete')
    expect(replay.state).toEqual(state)
  })
})
