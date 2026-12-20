import { expect, it } from 'vitest'
import { autoResolveBattle, battleGateStrength, battleLadderQuote, battleSiegeEntries, createBattle, deployBattleWallUnit,
  issueBattleOrder, stepBattle, withdrawBattleSide } from './battle'
import type { BattlePoint, BattleSiegeEntry, BattleSpec, BattleState, BattleUnitSpec, BattleWallLayer, BattleWallSegment } from './battle'
import { crossesWall, direction, findBattleRoute, insideBattleCourt, scale, tangent } from './battle-navigation'
import { createBattleReplay, stepBattleReplay } from './battle-replay'

const plain = { costAt: () => 1 }

function ring(layer: BattleWallLayer, points: readonly BattlePoint[], height: number): BattleWallSegment[] {
  return points.map((from, index) => {
    const to = points[(index + 1) % points.length]
    return { id: `${layer}/${index}`, from, to, layer, height, inward: scale(tangent(direction(from, to)), -1) }
  })
}

const outer = ring('outer', [[60, 70], [60, 130], [76, 150], [170, 150], [185, 130], [185, 70], [170, 50], [76, 50]], 3)
const inner = ring('inner', [[110, 75], [110, 125], [122, 135], [155, 135], [167, 125], [167, 75], [155, 65], [122, 65]], 7)
const entries: BattleSiegeEntry[] = [
  { id: 'gate-front', kind: 'gate', wall: 'front', wallId: 'outer/0', position: [60, 100], outside: [52, 100], inside: [69, 100],
    openingWidth: 10, approach: [[45, 100]], strength: 16 },
  { id: 'gate-inner-front', kind: 'gate', wall: 'front', wallId: 'inner/0', position: [110, 100], outside: [102, 100], inside: [119, 100],
    openingWidth: 10, approach: [[96, 100]], strength: 16 },
]

function fortress(units: BattleUnitSpec[]): BattleSpec {
  return { id: 'two-curtains', kind: 'assault', size: [220, 200], approach: [1, 0],
    gate: { position: [60, 100], courtyard: [125, 100], strength: 16, depth: 125, wallWidth: 100, openingWidth: 10 },
    siege: { walls: [...outer, ...inner], entries, wallPositions: [
      { id: 'upper-post', wallId: 'inner/0', wall: 'front', position: [114, 84], access: [122, 84], elevation: 7 },
    ] }, units }
}

const observer: BattleUnitSpec = { id: 'observer', side: 'defender', kind: 'P', strength: 100, position: [200, 185] }

function advance(state: BattleState, ticks: number) {
  while (ticks-- > 0) stepBattle(state, plain, [])
}

it('blocks the diagonal wall and each of the two gates independently', () => {
  const state = createBattle(fortress([
    { id: 'ram', side: 'attacker', kind: 'RAM', strength: 100, position: [54, 100] },
    { id: 'spear', side: 'attacker', kind: 'P', strength: 100, position: [48, 113] }, observer,
  ]))
  expect(insideBattleCourt(state, [63, 53])).toBe(false)
  expect(crossesWall(state, [62, 57], [81, 69])).toBe(true)
  expect(crossesWall(state, [61, 58], [64, 54])).toBe(false)
  expect(findBattleRoute(state, [52, 100], [91, 100], plain)).toBeNull()
  expect(issueBattleOrder(state, 'ram', { type: 'gate', gateId: 'gate-front' }, plain)).toBe(true)
  advance(state, 40)
  expect(battleGateStrength(state)).toBe(0)
  expect(battleGateStrength(state, 'gate-inner-front')).toBe(16)
  expect(findBattleRoute(state, [52, 100], [91, 100], plain)).not.toBeNull()
  expect(findBattleRoute(state, [52, 100], [125, 100], plain)).toBeNull()
  expect(crossesWall(state, [99, 90], [120, 90])).toBe(true)
  state.gateStrengths!['gate-inner-front'] = 0
  expect(findBattleRoute(state, [52, 100], [125, 100], plain)).not.toBeNull()
  expect(crossesWall(state, [99, 90], [120, 90])).toBe(true)
})

it('does not capture an objective within radius through a still intact inner wall', () => {
  const state = createBattle(fortress([{ id: 'spear', side: 'attacker', kind: 'P', strength: 100, position: [109.5, 100] }, observer]))
  state.gateStrength = 0
  advance(state, 205)
  expect(state.courtyardTicks).toBe(0)
  expect(state.result).toBeNull()
})

it('lets infantry fight nearby gate defenders before resuming the gate order', () => {
  const state = createBattle(fortress([
    { id: 'spear', side: 'attacker', kind: 'P', strength: 100, position: [54, 100] },
    { id: 'guard', side: 'defender', kind: 'L', strength: 100, position: [50, 98] }, observer,
  ]))
  expect(issueBattleOrder(state, 'spear', { type: 'gate', gateId: 'gate-front' }, plain)).toBe(true)
  advance(state, 40)
  expect(state.units[1].strength).toBeLessThan(100)
  expect(state.units[0].order.type).toBe('gate')
  expect(battleGateStrength(state)).toBe(16)
  state.units[1].position = [42, 127]
  advance(state, 40)
  expect(battleGateStrength(state)).toBeLessThan(16)
})

it('lets several foot squads share an engineer-assisted ladder, resume deployment, and cross both walls in the replay', () => {
  const spec = fortress([
    { id: 'spear', side: 'attacker', kind: 'P', strength: 100, position: [52, 84] },
    { id: 'engineer', side: 'attacker', kind: 'ENG', strength: 100, position: [39, 78] },
    { id: 'sword', side: 'attacker', kind: 'L', strength: 100, position: [40, 100] },
    { id: 'horse', side: 'attacker', kind: 'RS', strength: 100, position: [29, 90] }, observer,
  ])
  const opening = createBattle(spec)
  const played = createBattle(spec)
  const deploy = { type: 'deploy-ladder', to: [59, 84] } as const
  expect(battleLadderQuote(played, 'spear', deploy.to, plain)).toMatchObject({ ticks: 45, accelerated: true, entry: { position: [60, 84], wallId: 'outer/0' } })
  expect(battleLadderQuote(played, 'spear', entries[0].position, plain).entry).toBeUndefined()
  expect(issueBattleOrder(played, 'horse', deploy, plain)).toBe(false)
  for (const id of ['spear', 'engineer', 'sword']) expect(issueBattleOrder(played, id, deploy, plain)).toBe(true)
  expect(new Set(played.pending.map(({ destination }) => destination?.join(','))).size).toBe(3)
  advance(played, 25)
  expect(played.ladders).toHaveLength(1)
  expect(played.ladders![0].progress).toBeGreaterThan(25)
  expect(battleSiegeEntries(played)).toHaveLength(2)
  const restored = JSON.parse(JSON.stringify(played)) as BattleState
  advance(played, 500)
  advance(restored, 500)
  expect(restored).toEqual(played)
  expect(played.ladders).toHaveLength(1)
  expect(played.ladders![0]).toMatchObject({ progress: 90, required: 90 })
  expect(played.units.slice(0, 3).map(({ id, position, order, blockedTicks }) => ({ id, position, order, blockedTicks,
    inside: insideBattleCourt(played, position) }))).toEqual(['spear', 'engineer', 'sword'].map((id) => expect.objectContaining({ id, inside: true })))
  expect(played.units[3].position).toEqual([29, 90])
  expect(findBattleRoute(played, [52, 84], [69, 84], plain)).toBeNull()
  expect(issueBattleOrder(played, 'spear', { type: 'deploy-ladder', to: [110, 84] }, plain)).toBe(true)
  advance(played, 350)
  expect(insideBattleCourt(played, played.units[0].position, 'inner')).toBe(true)
  expect(played.ladders).toHaveLength(2)
  expect(played.gateStrength).toBe(16)
  expect(battleGateStrength(played, 'gate-inner-front')).toBe(16)
  withdrawBattleSide(played, 'defender')
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: played }, plain)!
  while (replay.status === 'running') stepBattleReplay(replay)
  expect(replay.status).toBe('complete')
  expect(replay.state).toEqual(played)
})

it('uses the real inner stair and takes advantage of height for ranged defense', () => {
  const state = createBattle(fortress([
    { id: 'archer', side: 'defender', kind: 'B', strength: 100, position: [130, 84] },
    { id: 'bow', side: 'attacker', kind: 'B', strength: 100, position: [64, 126] },
    { id: 'second', side: 'attacker', kind: 'B', strength: 100, position: [92, 82] },
  ]))
  expect(deployBattleWallUnit(state, 'archer', 'upper-post', plain)).toBe(true)
  expect(issueBattleOrder(state, 'archer', { type: 'attack', targetId: 'bow' }, plain)).toBe(true)
  advance(state, 40)
  expect(state.units[1].strength).toBeLessThan(100)
  expect(state.units[0].strength).toBeGreaterThanOrEqual(95)
  expect(issueBattleOrder(state, 'archer', { type: 'move', to: [124, 84] }, plain)).toBe(true)
  advance(state, 80)
  expect(state.units[0]).toMatchObject({ position: [124, 84] })
  expect(state.units[0].wallStationId).toBeUndefined()
})

it('lets siege AI breach the outer entrance and then approach and breach the inner gate', () => {
  const spec = fortress([
    { id: 'ram', side: 'attacker', kind: 'RAM', strength: 100, position: [54, 100] },
    { id: 'spear', side: 'attacker', kind: 'P', strength: 100, position: [45, 112] },
    { id: 'sword', side: 'attacker', kind: 'H', strength: 100, position: [45, 90] }, observer,
  ])
  const played = autoResolveBattle(spec, plain)
  expect(played.logs.filter(({ type }) => type === 'gate-open')).toEqual([
    expect.objectContaining({ gateId: 'gate-front' }), expect.objectContaining({ gateId: 'gate-inner-front' }),
  ])
  expect(played.result).toMatchObject({ winner: 'attacker', reason: 'courtyard' })
  expect(played.result!.tick).toBeLessThan(900)
})
