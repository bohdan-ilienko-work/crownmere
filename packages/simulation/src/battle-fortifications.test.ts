import { expect, it } from 'vitest'
import { battleSiegeTowerStrength, battleUnitElevation, battleWallSectionOpenAt, battleWallSectionStrength, createBattle,
  deployBattleWallUnit, issueBattleOrder, issueGroupBattleMove, stepBattle, withdrawBattleSide } from './battle'
import type { BattleSpec, BattleState, BattleTerrain, BattleUnitSpec, BattleWallSegment } from './battle'
import { battleTravelCost, crossesWall, findBattlePassageRoute, findBattleRoute, insideBattleCourt, segmentCost } from './battle-navigation'
import { createBattleReplay, stepBattleReplay } from './battle-replay'
import { findBattleWallWalk } from './battle-wall-walk'

const outer: BattleWallSegment[] = [
  { id: 'front', from: [80, 40], to: [80, 230], inward: [1, 0], layer: 'outer', height: 5 },
  { id: 'south', from: [80, 230], to: [242, 230], inward: [0, -1], layer: 'outer', height: 5 },
  { id: 'east', from: [242, 230], to: [242, 40], inward: [-1, 0], layer: 'outer', height: 5 },
  { id: 'north', from: [242, 40], to: [80, 40], inward: [0, 1], layer: 'outer', height: 5 },
]
const inner: BattleWallSegment[] = [
  { id: 'keep-front', from: [145, 90], to: [145, 188], inward: [1, 0], layer: 'inner', height: 8 },
  { id: 'keep-south', from: [145, 188], to: [216, 188], inward: [0, -1], layer: 'inner', height: 8 },
  { id: 'keep-east', from: [216, 188], to: [216, 90], inward: [-1, 0], layer: 'inner', height: 8 },
  { id: 'keep-north', from: [216, 90], to: [145, 90], inward: [0, 1], layer: 'inner', height: 8 },
]
const specification: BattleSpec = {
  id: 'sectioned-siege', kind: 'assault', size: [288, 256], approach: [1, 0],
  gate: { position: [80, 142], courtyard: [178, 142], strength: 100, openingWidth: 12 },
  units: [
    { id: 'ballista', side: 'attacker', kind: 'BAL', strength: 100, position: [37, 58] },
    { id: 'spears', side: 'attacker', kind: 'P', strength: 100, position: [33, 75] },
    { id: 'wall-archer', side: 'defender', kind: 'B', strength: 100, position: [101, 57] },
    { id: 'reserve', side: 'defender', kind: 'P', strength: 100, position: [187, 143] },
  ],
  siege: {
    walls: [...outer, ...inner],
    entries: [
      { id: 'gate-front', kind: 'gate', wall: 'front', wallId: 'front', position: [80, 142], outside: [73, 142], inside: [87, 142],
        approach: [[73, 142]], openingWidth: 12, strength: 100 },
      { id: 'inner-gate', kind: 'gate', wall: 'front', wallId: 'keep-front', position: [145, 142], outside: [138, 142], inside: [152, 142],
        approach: [[138, 142]], openingWidth: 10, strength: 100 },
    ],
    wallPositions: [{ id: 'parapet', wall: 'front', wallId: 'front', position: [82, 57], access: [91, 57], elevation: 5 }],
    sections: [
      ...[52, 64, 76, 88, 100, 112, 124, 154, 166, 178, 190, 202].map((z, i) => ({
        id: `panel-${i}`, wallId: 'front', from: [80, z] as const, to: [80, z + 10] as const,
        strength: i === 0 ? 24 : 70, capacity: 70,
      })),
      { id: 'keep-panel', wallId: 'keep-front', from: [145, 108], to: [145, 120], strength: 90 },
    ],
    towers: [{ id: 'flank-tower', layer: 'outer', position: [80, 44], radius: 5, strength: 16, capacity: 80 }],
  },
}
const plain: BattleTerrain = { costAt: () => 1 }

function wallTransferBattle() {
  return createBattle({ ...specification, units: [
    { id: 'outside', side: 'attacker', kind: 'P', strength: 100, position: [10, 25] },
    { id: 'watch', side: 'defender', kind: 'B', strength: 100, position: [92, 70] },
  ], siege: { ...specification.siege!, wallPositions: [
    { id: 'start', wall: 'front', wallId: 'front', position: [82, 70], access: [92, 70], elevation: 5 },
    { id: 'corner', wall: 'back', wallId: 'north', position: [110, 42], access: [110, 51], elevation: 5 },
    { id: 'end', wall: 'front', wallId: 'front', position: [82, 105], access: [92, 105], elevation: 5 },
  ] } })
}

it('walks around a connected wall corner on the shortest deck route and replays the transfer', () => {
  const state = wallTransferBattle()
  const watch = state.units[1]
  expect(deployBattleWallUnit(state, watch.id, 'start', plain)).toBe(true)
  const opening = structuredClone(state)
  expect(issueBattleOrder(state, watch.id, { type: 'wall', stationId: 'corner' }, plain)).toBe(true)
  expect(state.pending[0].wallWalk?.legs.some(leg => leg.joiningWallId === 'north')).toBe(true)
  for (let tick = 0; tick < 240 && watch.wallStationId !== 'corner'; tick++) {
    stepBattle(state, plain, [])
    expect(battleUnitElevation(state, watch, plain)).toBe(5)
    expect(watch.wallTraversal).toBeUndefined()
  }
  expect(watch.wallStationId).toBe('corner')
  expect(watch.position).toEqual([110, 42])
  withdrawBattleSide(state, 'attacker')
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state }, plain)!
  while (replay.status === 'running') stepBattleReplay(replay)
  expect(replay.status).toBe('complete')
  expect(replay.state).toEqual(state)
})

it('takes the stairs around a broken panel without walking across the gap', () => {
  const state = wallTransferBattle()
  const watch = state.units[1]
  expect(deployBattleWallUnit(state, watch.id, 'start', plain)).toBe(true)
  expect(issueBattleOrder(state, watch.id, { type: 'wall', stationId: 'end' }, plain)).toBe(true)
  for (let tick = 0; tick < 5; tick++) stepBattle(state, plain, [])
  expect(watch.wallWalk).toBeDefined()
  state.wallSectionStrengths!['panel-2'] = 0
  let usedGround = false
  for (let tick = 0; tick < 240 && watch.wallStationId !== 'end'; tick++) {
    stepBattle(state, plain, [])
    const height = battleUnitElevation(state, watch, plain)
    if (!height) usedGround = true
    if (watch.position[1] > 76 && watch.position[1] < 86) expect(height).toBe(0)
  }
  expect(usedGround).toBe(true)
  expect(watch.wallStationId).toBe('end')
})

it('cannot join wall ends across an open corner gap', () => {
  const state = wallTransferBattle()
  const siege = state.spec.siege!
  const [start, corner] = siege.wallPositions
  expect(findBattleWallWalk(state, start, corner, 'watch')).not.toBeNull()
  state.spec = { ...state.spec, siege: { ...siege, walls: siege.walls!.map(wall =>
    wall.id === 'north' ? { ...wall, to: [81, 40] } : wall) } }
  expect(findBattleWallWalk(state, start, corner, 'watch')).toBeNull()
})

it('blocks swept flanks at an opening edge and still routes through a gate or breached panel', () => {
  const state = wallTransferBattle()
  expect(findBattleRoute(state, [70, 142], [93, 142], plain)).toBeNull()
  state.gateStrength = 0
  expect(crossesWall(state, [75, 136.4], [85, 136.4])).toBe(false)
  expect(segmentCost(state, [75, 136.4], [85, 136.4], plain)).toBe(Infinity)
  expect(findBattleRoute(state, [70, 142], [93, 142], plain)).not.toBeNull()
  state.gateStrength = 100
  state.wallSectionStrengths!['panel-2'] = 0
  expect(findBattleRoute(state, [70, 81], [93, 81], plain)).not.toBeNull()
})

it('keeps ladder crest timing while giving a full formation longer to file off', () => {
  const approach = (strength: number) => {
    const state = createBattle({ ...specification, units: [
      { id: 'spear', side: 'attacker', kind: 'P', strength, position: [74, 105] },
      { id: 'reserve', side: 'defender', kind: 'P', strength: 100, position: [205, 170] },
    ] })
    const entry = { id: 'ladder', kind: 'ladder', wall: 'front', wallId: 'front', position: [80, 105], outside: [74, 105],
      inside: [86, 105], approach: [], openingWidth: 0, elevation: 5 } as const
    state.ladders = [{ id: entry.id, side: 'attacker', entry, builderId: 'spear', progress: 90, required: 90 }]
    expect(issueBattleOrder(state, 'spear', { type: 'climb', entryId: entry.id }, plain)).toBe(true)
    const spear = state.units[0]
    for (let tick = 0; tick < 46; tick++) stepBattle(state, plain, [])
    expect(spear.position).toEqual(entry.position)
    expect(battleUnitElevation(state, spear, plain)).toBe(5)
    while (spear.wallTraversal && state.tick < 400) stepBattle(state, plain, [])
    expect(spear.wallTraversal).toBeUndefined()
    expect(insideBattleCourt(state, spear.position)).toBe(true)
    return state.tick
  }
  expect(approach(100) - approach(20)).toBe(120)
})

function advanceClashes(state: BattleState, count: number, terrain = plain): void {
  for (let tick = 0; tick < count * 40; tick++) stepBattle(state, terrain, [])
}

it('opens only the exact attacked curtain interval and clears the affected wall post', () => {
  const state = createBattle(specification)
  const outside = [44, 57] as const
  const inside = [106, 57] as const
  expect(state.spec.siege!.sections!.filter(({ wallId }) => wallId === 'front')).toHaveLength(12)
  expect(deployBattleWallUnit(state, 'wall-archer', 'parapet', plain)).toBe(true)
  expect(findBattleRoute(state, outside, inside, plain)).toBeNull()
  expect(issueBattleOrder(state, 'spears', { type: 'wall-section', sectionId: 'panel-0' }, plain)).toBe(false)
  expect(issueBattleOrder(state, 'ballista', { type: 'wall-section', sectionId: 'panel-0' }, plain)).toBe(true)
  advanceClashes(state, 1)
  expect(battleWallSectionStrength(state, 'panel-0')).toBe(8)
  expect(crossesWall(state, outside, inside)).toBe(true)
  advanceClashes(state, 1)
  expect(battleWallSectionStrength(state, 'panel-0')).toBe(0)
  expect(battleWallSectionStrength(state, 'panel-1')).toBe(70)
  expect(battleWallSectionStrength(state, 'keep-panel')).toBe(90)
  expect(battleSiegeTowerStrength(state, 'flank-tower')).toBe(16)
  expect(state.gateStrength).toBe(100)
  expect(state.gateStrengths?.['inner-gate']).toBe(100)
  expect(battleWallSectionOpenAt(state, 'front', [82, 57])).toBe(true)
  expect(battleTravelCost(state, [80, 57], plain)).toBe(1)
  expect(battleTravelCost(state, [80, 62.01], plain)).toBe(Infinity)
  expect(crossesWall(state, [77, 69], [83, 69])).toBe(true)
  expect(crossesWall(state, [141, 114], [149, 114])).toBe(true)
  expect(findBattleRoute(state, outside, inside, plain)).not.toBeNull()
  expect(state.units.find(({ id }) => id === 'wall-archer')).toMatchObject({ position: [91, 57] })
  expect(state.units.find(({ id }) => id === 'wall-archer')?.wallStationId).toBeUndefined()
  expect(state.logs).toContainEqual({ type: 'wall-breach', tick: 80, sectionId: 'panel-0' })
})

it('tracks and replays tower damage independently of walls and reports ruined towers to projectile terrain', () => {
  const seenRuins = new Set<string>()
  const terrain: BattleTerrain = { ...plain, blocksSight: (_a, _b, destroyed) => {
    for (const id of destroyed ?? []) seenRuins.add(id)
    return false
  } }
  const state = createBattle(specification)
  const opening = structuredClone(state)
  expect(issueBattleOrder(state, 'ballista', { type: 'siege-tower', towerId: 'flank-tower' }, terrain)).toBe(true)
  advanceClashes(state, 1, terrain)
  expect(battleSiegeTowerStrength(state, 'flank-tower')).toBe(0)
  expect(crossesWall(state, [76, 44], [84, 44])).toBe(true)
  expect(battleWallSectionStrength(state, 'panel-0')).toBe(24)
  expect(state.gateStrength).toBe(100)
  expect(state.logs).toContainEqual({ type: 'tower-destroyed', tick: 40, towerId: 'flank-tower' })
  expect(issueBattleOrder(state, 'ballista', { type: 'wall-section', sectionId: 'panel-0' }, terrain)).toBe(true)
  advanceClashes(state, 2, terrain)
  expect([...seenRuins]).toEqual(['flank-tower'])
  expect(battleWallSectionStrength(state, 'panel-0')).toBe(0)
  withdrawBattleSide(state, 'defender')
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state }, terrain)!
  while (replay.status === 'running') stepBattleReplay(replay)
  expect(replay.status).toBe('complete')
})

it('restores already destroyed curtain sections and towers with zero strength', () => {
  const spec = structuredClone(specification)
  spec.siege!.sections![0].strength = 0
  spec.siege!.towers![0].strength = 0
  const state = createBattle(spec)
  const loaded = JSON.parse(JSON.stringify(state)) as BattleState
  expect(battleWallSectionStrength(loaded, 'panel-0')).toBe(0)
  expect(battleSiegeTowerStrength(loaded, 'flank-tower')).toBe(0)
  expect(deployBattleWallUnit(loaded, 'wall-archer', 'parapet', plain)).toBe(false)
  expect(findBattleRoute(loaded, [38, 57], [108, 57], plain)).not.toBeNull()
  expect(issueBattleOrder(loaded, 'ballista', { type: 'siege-tower', towerId: 'flank-tower' }, plain)).toBe(false)
})

function openApproaches(guards: BattleUnitSpec[] = []): BattleState {
  const spec = structuredClone(specification)
  spec.units = [{ ...spec.units[1], position: [43, 57] }, spec.units[3], ...guards]
  spec.gate = { ...spec.gate!, strength: 0, position: [80, 98] }
  spec.siege!.entries = [
    { ...spec.siege!.entries[0], position: [80, 98], outside: [73, 98], inside: [87, 98], approach: [[73, 98]], strength: 0 },
    spec.siege!.entries[1],
  ]
  spec.siege!.sections = spec.siege!.sections!.filter(({ id }) => id === 'panel-0' || id === 'panel-1')
    .map((section) => ({ ...section, strength: 0 }))
  return createBattle(spec)
}

it('orders AI infantry through the cheaper breach and follows its actual aperture', () => {
  const state = openApproaches()
  stepBattle(state, plain, ['attacker'])
  const order = state.logs.find((event) => event.type === 'order' && event.unitId === 'spears')
  expect(order).toMatchObject({ order: { type: 'move', viaBreach: 'panel-0' }, path: expect.arrayContaining([[80, 57]]) })
  expect(state.units[0].path).not.toContainEqual([80, 98])
  for (let tick = 0; tick < 140; tick++) stepBattle(state, plain, ['attacker'])
  expect(insideBattleCourt(state, state.units[0].position)).toBe(true)
  expect(state.logs.filter((event) => event.type === 'order' && event.order.type === 'move' && event.order.viaBreach)).toHaveLength(1)
})

it('routes around impassable rubble through a different breach', () => {
  const state = openApproaches()
  const rubble = { costAt: ([x, y]: readonly [number, number]) => x >= 79 && x <= 81 && y >= 52 && y <= 62 ? Infinity : 1 }
  stepBattle(state, rubble, ['attacker'])
  const order = state.logs.find((event) => event.type === 'order' && event.unitId === 'spears')
  expect(order).toMatchObject({ order: { type: 'move', viaBreach: 'panel-1' }, path: expect.arrayContaining([[80, 69]]) })
})

it('redirects marching infantry from an intact gate when a nearby artillery breach opens', () => {
  const state = openApproaches()
  state.gateStrength = 100
  state.wallSectionStrengths!['panel-0'] = 1
  state.wallSectionStrengths!['panel-1'] = 1
  expect(issueBattleOrder(state, 'spears', { type: 'gate', gateId: 'gate-front' }, plain)).toBe(true)
  advanceClashes(state, 1)
  expect(state.units[0].order.type).toBe('gate')
  state.wallSectionStrengths!['panel-0'] = 0
  stepBattle(state, plain, ['attacker'])
  expect(state.units[0].order).toMatchObject({ type: 'move', viaBreach: 'panel-0' })
  expect(state.units[0].path).toContainEqual([80, 57])
  expect(state.gateStrength).toBe(100)
})

it('chooses a safer open gate over nearby defended breaches without reacting to unseen defenders', () => {
  const guards: BattleUnitSpec[] = [
    { id: 'guard-a', side: 'defender', kind: 'P', strength: 100, position: [87, 57] },
    { id: 'guard-b', side: 'defender', kind: 'H', strength: 100, position: [91, 63] },
  ]
  const exposed = openApproaches(guards)
  stepBattle(exposed, plain, ['attacker'])
  const visibleOrder = exposed.logs.find((event) => event.type === 'order' && event.unitId === 'spears')
  expect(visibleOrder).toMatchObject({ order: { type: 'move' }, path: expect.arrayContaining([[80, 98]]) })
  const concealed = openApproaches(guards)
  const forest = { ...plain, forestAt: ([x, y]: readonly [number, number]) => x >= 83 && x <= 93 && y <= 68 }
  stepBattle(concealed, forest, ['attacker'])
  const hiddenOrder = concealed.logs.find((event) => event.type === 'order' && event.unitId === 'spears')
  expect(hiddenOrder).toMatchObject({ order: { type: 'move', viaBreach: 'panel-0' }, path: expect.arrayContaining([[80, 57]]) })
})

it('honours the chosen opening when routing through the wall in either direction', () => {
  const state = openApproaches()
  const passage = { outside: [74, 69] as const, position: [80, 69] as const, inside: [86, 69] as const }
  const outside = [43, 57] as const
  const inside = [109, 57] as const
  const entry = findBattlePassageRoute(state, outside, passage, inside, plain)
  const exit = findBattlePassageRoute(state, inside, passage, outside, plain)
  expect(entry).toEqual(expect.arrayContaining([passage.outside, passage.position, passage.inside]))
  expect(exit).toEqual(expect.arrayContaining([passage.inside, passage.position, passage.outside]))
  expect(entry).not.toContainEqual([80, 57])
  state.wallSectionStrengths!['panel-1'] = 1
  expect(findBattlePassageRoute(state, outside, passage, inside, plain)).toBeNull()
})

it('keeps orders assigned to their chosen breaches and moves both formations clear of the wall', () => {
  const spec = structuredClone(specification)
  spec.units = [
    { id: 'swords', side: 'attacker', kind: 'L', strength: 100, position: [48, 69] },
    { id: 'spears', side: 'attacker', kind: 'P', strength: 100, position: [48, 57] },
    spec.units.find(({ id }) => id === 'reserve')!,
  ]
  spec.siege!.sections![0].strength = 0
  spec.siege!.sections![1].strength = 0
  const state = createBattle(spec)
  expect(issueGroupBattleMove(state, ['swords'], [119, 90], plain, 'panel-0')).toBe(1)
  expect(issueGroupBattleMove(state, ['spears'], [112, 52], plain, 'panel-1')).toBe(1)
  expect(issueGroupBattleMove(state, ['spears'], [112, 52], plain, 'panel-2')).toBe(0)
  expect(state.pending.find(({ unitId }) => unitId === 'swords')?.path).toContainEqual([80, 57])
  expect(state.pending.find(({ unitId }) => unitId === 'spears')?.path).toContainEqual([80, 69])
  advanceClashes(state, 8)
  expect(state.units.find(({ id }) => id === 'swords')).toMatchObject({ position: [119, 90], path: [], strength: 100 })
  expect(state.units.find(({ id }) => id === 'spears')).toMatchObject({ position: [112, 52], path: [], strength: 100 })
  expect(state.gateStrength).toBe(100)
  expect(state.ladders ?? []).toHaveLength(0)
})
