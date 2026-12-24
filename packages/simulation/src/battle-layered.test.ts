import { expect, it } from 'vitest'
import { autoResolveBattle, battleGateStrength, battleLadderQuote, battleSiegeEntries, battleWallClimbProgress,
  battleWallGuardAt, battleWallPostCovers, createBattle, deployBattleUnit, deployBattleWallUnit,
  issueBattleOrder, stepBattle, withdrawBattleSide } from './battle'
import type { BattlePoint, BattleSiegeEntry, BattleSpec, BattleState, BattleUnitSpec, BattleWallLayer, BattleWallSegment, LandUnitKind } from './battle'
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

function advanceUntil(state: BattleState, limit: number, done: () => boolean): number {
  const start = state.tick
  while (state.tick - start < limit && !state.result && !done()) stepBattle(state, plain, [])
  expect(done(), JSON.stringify({ tick: state.tick, result: state.result, units: state.units.map(({ id, position, order, path, wallTraversal }) => ({ id, position, order, path, wallTraversal })) })).toBe(true)
  return state.tick - start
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
  const outerArrival = advanceUntil(played, 1000, () => played.units.slice(0, 3).every(unit =>
    !unit.wallTraversal && insideBattleCourt(played, unit.position)))
  advance(restored, outerArrival)
  expect(restored).toEqual(played)
  expect(played.ladders).toHaveLength(1)
  expect(played.ladders![0]).toMatchObject({ progress: 90, required: 90 })
  expect(played.units.slice(0, 3).map(({ id, position, order, blockedTicks }) => ({ id, position, order, blockedTicks,
    inside: insideBattleCourt(played, position) }))).toEqual(['spear', 'engineer', 'sword'].map((id) => expect.objectContaining({ id, inside: true })))
  expect(played.units[3].position).toEqual([29, 90])
  expect(findBattleRoute(played, [52, 84], [69, 84], plain)).toBeNull()
  expect(issueBattleOrder(played, 'spear', { type: 'deploy-ladder', to: [110, 84] }, plain)).toBe(true)
  advanceUntil(played, 500, () => !played.units[0].wallTraversal && insideBattleCourt(played, played.units[0].position, 'inner'))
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

function guardedLadder(guard: LandUnitKind = 'P', strength = 100, attacker: LandUnitKind = 'L') {
  const spec = fortress([
    { id: 'guard', side: 'defender', kind: guard, strength, position: [130, 84] },
    { id: 'climber', side: 'attacker', kind: attacker, strength: 100, position: [102, 84] },
    observer,
  ])
  spec.moraleRules = 'witness'
  return createBattle(spec)
}

const ladderOrder = { type: 'deploy-ladder', to: [110, 84] } as const

it.each(['B', 'L', 'H', 'P'] as const)('allows %s to deploy, descend and return up the stairs to the same wall', (kind) => {
  const state = guardedLadder(kind)
  expect(deployBattleWallUnit(state, 'guard', 'upper-post', plain)).toBe(true)
  expect(issueBattleOrder(state, 'guard', { type: 'move', to: [130, 84] }, plain)).toBe(true)
  advance(state, 70)
  expect(state.units[0].wallStationId).toBeUndefined()
  expect(issueBattleOrder(state, 'guard', { type: 'wall', stationId: 'upper-post' }, plain)).toBe(true)
  advance(state, 80)
  expect(state.units[0].wallStationId).toBe('upper-post')
})

it.each(['ENG', 'RB', 'R', 'RS', 'RW', 'BAL', 'S', 'RAM'] as const)('excludes %s from manning the parapet', (kind) => {
  const state = guardedLadder(kind)
  expect(deployBattleWallUnit(state, 'guard', 'upper-post', plain)).toBe(false)
  expect(issueBattleOrder(state, 'guard', { type: 'wall', stationId: 'upper-post' }, plain)).toBe(false)
})

it('lets the garrison deploy on the inner curtain without opening any gate for live movement', () => {
  const state = createBattle(fortress([
    { id: 'guard', side: 'defender', kind: 'P', strength: 100, position: [84, 92] },
    { id: 'climber', side: 'attacker', kind: 'L', strength: 100, position: [45, 80] },
    observer,
  ]))
  expect(deployBattleWallUnit(state, 'observer', 'upper-post', plain)).toBe(false)
  expect(deployBattleWallUnit(state, 'climber', 'upper-post', plain)).toBe(false)
  expect(deployBattleWallUnit(state, 'guard', 'upper-post', plain)).toBe(true)
  expect(battleGateStrength(state, 'gate-inner-front')).toBe(16)
  expect(state.gateStrength).toBe(16)
  advance(state, 1)
  expect(issueBattleOrder(state, 'guard', { type: 'move', to: [84, 92] }, plain)).toBe(false)
})

it('lets garrison formations take positions in either ward during deployment', () => {
  const state = createBattle(fortress([
    { id: 'guard', side: 'defender', kind: 'P', strength: 100, position: [84, 92] },
    { id: 'attacker', side: 'attacker', kind: 'L', strength: 100, position: [45, 80] },
  ]))
  const innerCourt: BattlePoint = [123, 106]
  expect(deployBattleUnit(state, 'guard', innerCourt, plain)).toBe(true)
  expect(state.units[0].position).toEqual(innerCourt)
  expect(deployBattleUnit(state, 'attacker', innerCourt, plain)).toBe(false)
  expect(deployBattleUnit(state, 'guard', [48, 100], plain)).toBe(false)
  expect(battleGateStrength(state, 'gate-inner-front')).toBe(16)
  expect(state.gateStrength).toBe(16)
  advance(state, 1)
  expect(issueBattleOrder(state, 'guard', { type: 'move', to: [84, 92] }, plain)).toBe(false)
})

it('reserves one stair per formation including queued commands', () => {
  const state = guardedLadder()
  state.units[2].position = [135, 96]
  const order = { type: 'wall', stationId: 'upper-post' } as const
  expect(issueBattleOrder(state, 'guard', order, plain)).toBe(true)
  expect(issueBattleOrder(state, 'observer', order, plain)).toBe(false)
  advance(state, 8)
  expect(issueBattleOrder(state, 'observer', order, plain)).toBe(false)
})

it('holds a defended ladder at the crest, trades losses over time and drives survivors back down in live, save and replay', () => {
  const played = guardedLadder()
  expect(deployBattleWallUnit(played, 'guard', 'upper-post', plain)).toBe(true)
  const opening = structuredClone(played)
  expect(issueBattleOrder(played, 'climber', ladderOrder, plain)).toBe(true)
  const [guard, climber] = played.units
  advance(played, 150)
  expect(climber.wallTraversal?.contestedBy).toBe('guard')
  expect(battleWallClimbProgress(climber)).toBe(1)
  expect(climber.strength).toBe(100)
  advance(played, 20)
  expect(climber.strength).toBeLessThan(100)
  expect(guard.strength).toBeLessThan(100)
  const saved = JSON.parse(JSON.stringify(played)) as BattleState
  const strength = climber.strength
  const morale = climber.morale
  advance(played, 40)
  expect(climber.strength).toBeLessThan(strength)
  expect(climber.morale).toBeLessThan(morale)
  expect(played.courtyardTicks).toBe(0)
  advance(played, 40)
  expect(climber.wallTraversal?.repelled).toBe(true)
  expect(battleWallClimbProgress(climber)).toBeLessThan(1)
  expect(played.logs).toContainEqual({ type: 'ladder-repelled', tick: 240, unitId: 'climber', defenderId: 'guard' })
  advance(played, 50)
  advance(saved, 130)
  expect(saved).toEqual(played)
  expect(climber.wallTraversal).toBeUndefined()
  expect(climber.position).toEqual([102, 84])
  expect(climber.strength).toBeGreaterThan(0)
  expect(guard.wallStationId).toBe('upper-post')
  expect(battleSiegeEntries(played).some(({ kind }) => kind === 'ladder')).toBe(true)
  withdrawBattleSide(played, 'attacker')
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: played }, plain)!
  while (replay.status === 'running') stepBattleReplay(replay)
  expect(replay.status).toBe('complete')
  expect(replay.state).toEqual(played)
})

it('lets the attacker overwhelm a depleted watch and descend inside without breaking a gate', () => {
  const state = guardedLadder('L', 38, 'H')
  expect(deployBattleWallUnit(state, 'guard', 'upper-post', plain)).toBe(true)
  expect(issueBattleOrder(state, 'climber', ladderOrder, plain)).toBe(true)
  advance(state, 335)
  expect(state.units[0].wallStationId).toBeUndefined()
  expect(state.units[1].wallTraversal?.landingTicks).toBeDefined()
  advanceUntil(state, 200, () => !state.units[1].wallTraversal)
  expect(state.units[1].wallTraversal).toBeUndefined()
  expect(insideBattleCourt(state, state.units[1].position, 'inner')).toBe(true)
  expect(battleGateStrength(state, 'gate-inner-front')).toBe(16)
})

it('guards the local curtain only, and frees the landing if the defender leaves mid-fight', () => {
  const state = guardedLadder()
  expect(deployBattleWallUnit(state, 'guard', 'upper-post', plain)).toBe(true)
  expect(issueBattleOrder(state, 'climber', ladderOrder, plain)).toBe(true)
  advance(state, 145)
  const post = state.spec.siege!.wallPositions[0]
  const ladder = state.ladders![0].entry
  expect(battleWallGuardAt(state, ladder)?.id).toBe('guard')
  expect(battleWallPostCovers(state, { ...post, wallId: 'outer/0' }, ladder)).toBe(false)
  expect(battleWallPostCovers(state, post, { ...ladder, position: [110, 120] })).toBe(false)
  expect(battleWallPostCovers(state, { ...post, position: [114, 94] }, { ...ladder, position: [110, 106] })).toBe(false)
  expect(issueBattleOrder(state, 'guard', { type: 'move', to: [140, 80] }, plain)).toBe(true)
  advance(state, 2)
  expect(state.units[1].wallTraversal?.contestedBy).toBeUndefined()
  expect(state.units[1].wallTraversal?.landingTicks).toBeDefined()
  advanceUntil(state, 240, () => !state.units[1].wallTraversal)
  expect(state.units[1].wallTraversal).toBeUndefined()
  expect(insideBattleCourt(state, state.units[1].position, 'inner')).toBe(true)
  expect(state.logs.some(({ type }) => type === 'ladder-repelled')).toBe(false)
})
