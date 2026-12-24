import { describe, expect, it } from 'vitest'
import { battleUnitAttackRange, battleUnitVisibleTo, createBattle, issueBattleOrder, stepBattle, withdrawBattleSide } from './battle'
import type { BattleSide, BattleState, BattleTerrain, BattleUnitSpec, LandUnitKind } from './battle'
import { createBattleReplay, stepBattleReplay } from './battle-replay'
import { distance } from './battle-navigation'

const flat: BattleTerrain = { costAt: () => 1 }
const squad = (id: string, side: BattleSide, kind: LandUnitKind, x: number, y = 100): BattleUnitSpec =>
  ({ id, side, kind, strength: 100, position: [x, y] })

function field(...units: BattleUnitSpec[]) {
  return createBattle({ id: 'flank', kind: 'field', size: [250, 200], tacticalRules: 'paced', approach: [1, 0], units })
}

function column(...pickets: BattleUnitSpec[]) {
  return field(squad('horse', 'attacker', 'RW', 35), squad('foot', 'attacker', 'H', 75),
    squad('spears', 'defender', 'P', 146), squad('bow', 'defender', 'B', 165), ...pickets)
}

function run(state: BattleState, ticks: number, terrain = flat, side: BattleSide = 'attacker') {
  for (let i = 0; i < ticks; i++) stepBattle(state, terrain, [side])
}

describe('field decisions', () => {
  const crossing: BattleTerrain = {
    costAt: ([x, y]) => Math.abs(x - 125) < 7 && Math.abs(y - 100) > 9 ? Infinity : 1,
    forestAt: ([x]) => x < 76 || x > 180,
  }

  it('lets hidden infantry lead at a crossing, keeps the bow on the bank and releases the riders', () => {
    const state = field(squad('foot', 'attacker', 'P', 65, 87), squad('horse', 'attacker', 'RW', 87, 124),
      squad('bow', 'attacker', 'B', 70), squad('hidden', 'defender', 'L', 205))
    state.spec.meeting = [125, 100]
    run(state, 1, crossing)
    const [foot, horse, bow] = state.units
    expect(foot.position[0]).toBeGreaterThan(65)
    expect(horse.order.type).toBe('hold')
    expect(bow.destination?.[0]).toBeLessThan(118)
    expect(Math.abs(bow.destination![1] - 100)).toBeGreaterThan(12)
    run(state, 155, crossing)
    expect(distance(horse.position, [87, 124])).toBeGreaterThan(2)
  })

  it('yields the bridge mouth to approaching infantry only if a shot from the bank is possible', () => {
    const orders = (blocked: boolean) => {
      const state = field(squad('foot', 'attacker', 'P', 93), squad('bow', 'attacker', 'B', 105),
        squad('guard', 'defender', 'H', 142))
      state.spec.meeting = [125, 100]
      const [foot, bow, guard] = state.units
      foot.order = { type: 'attack', targetId: guard.id }
      foot.destination = guard.position
      foot.path = [guard.position]
      run(state, 1, { ...crossing, blocksSight: ([, y]) => blocked && Math.abs(y - 100) > 10 })
      return bow.order
    }
    const open = orders(false)
    expect(open.type).toBe('move')
    if (open.type === 'move') expect(Math.abs(open.to[1] - 100)).toBeGreaterThan(10)
    expect(orders(true)).toMatchObject({ type: 'attack', targetId: 'guard' })
  })

  it.each(['CAT', 'TREB'] as const)('interrupts a long %s march once a legal shot opens', kind => {
    const state = field(squad('gun', 'attacker', kind, 42), squad('target', 'defender', 'H', 100))
    const gun = state.units[0]
    gun.order = { type: 'move', to: [210, 80] }
    gun.destination = gun.order.to
    gun.path = [gun.destination]
    run(state, 1)
    expect(gun.order).toMatchObject({ type: 'attack', targetId: 'target' })
    run(state, 40)
    expect(state.logs.some(e => e.type === 'artillery-shot' && e.unitId === gun.id)).toBe(true)
    expect(gun.position).toEqual([42, 100])
  })

  it('sends one scout past a distant commander without looking up concealed troops', () => {
    const search = (y: number) => {
      const state = field(squad('bow', 'attacker', 'B', 125), squad('horse', 'attacker', 'R', 115),
        squad('general', 'defender', 'R', 165), squad('hidden', 'defender', 'P', 205, y))
      state.units[2].commander = { id: 'general', name: 'Guard' }
      state.tick = 1800
      run(state, 1, { ...flat, forestAt: ([x]) => x > 185 })
      return state.units.slice(0, 2).map(u => u.order)
    }
    const orders = search(35)
    expect(orders).toEqual(search(165))
    expect(orders).toMatchObject([{ type: 'attack', targetId: 'general' }, { type: 'move' }])
  })

  it('prioritises the remaining visible formation over a distant guard in the closing exchange', () => {
    const state = field(squad('bow', 'attacker', 'RB', 60), squad('general', 'defender', 'R', 105),
      squad('heavy', 'defender', 'H', 174, 48))
    state.units[1].commander = { id: 'general', name: 'Guard' }
    state.units[0].order = { type: 'attack', targetId: 'general' }
    state.tick = 1900
    run(state, 200)
    expect(state.units[0].order).toMatchObject({ type: 'attack', targetId: 'heavy' })
    expect(state.units[2].strength).toBeLessThan(100)
  })

  it('does not send a distant wing around fresh spears when the infantry is already upon them', () => {
    const state = field(squad('horse', 'attacker', 'RW', 20, 45), squad('foot', 'attacker', 'L', 155),
      squad('support', 'attacker', 'H', 130), squad('spear', 'defender', 'P', 172))
    run(state, 1)
    expect(state.fieldPlans?.attacker?.kind).not.toBe('pincer')
    expect(state.units[1].order).toMatchObject({ type: 'attack', targetId: 'spear' })
  })

  it('finishes a short final approach instead of sidestepping around an occupied rally point', () => {
    const state = field(squad('horse', 'attacker', 'RW', 55), squad('ally', 'attacker', 'H', 63),
      squad('enemy', 'defender', 'H', 166))
    const horse = state.units[0]
    horse.order = { type: 'move', to: [55.4, 100] }
    horse.destination = horse.order.to
    horse.path = [horse.destination]
    run(state, 1)
    expect(horse.path).toHaveLength(0)
    expect(horse.position).toEqual([55, 100])
    run(state, 20)
    expect(horse.order.type).not.toBe('hold')
  })

  it('backs out from between two friendly ranks instead of pushing through their centres', () => {
    const state = field(squad('bow', 'attacker', 'B', 60), squad('a', 'attacker', 'P', 67, 96),
      squad('b', 'attacker', 'P', 67, 104), squad('target', 'defender', 'L', 142))
    const [bow, a, b, target] = state.units
    for (const guard of [a, b]) guard.commander = { id: guard.id, name: 'Guard' }
    bow.order = { type: 'attack', targetId: target.id }
    bow.destination = target.position
    bow.path = [target.position]
    bow.blockedTicks = 90
    run(state, 1)
    expect(bow.path[0][0]).toBeLessThan(60)
    expect(bow.order).toMatchObject({ type: 'attack', targetId: target.id })
    run(state, 180)
    expect(bow.position[0]).toBeGreaterThan(68)
    expect(target.strength).toBeLessThan(100)
  })

  it('changes its first heading when the shoulder of a formation clips the shore', () => {
    const state = field(squad('foot', 'attacker', 'P', 60), squad('target', 'defender', 'L', 140))
    const [foot, target] = state.units
    const shore: BattleTerrain = { costAt: ([x, y]) => x < 60.6 && y > 101.9 ? Infinity : 1 }
    foot.order = { type: 'attack', targetId: target.id }
    foot.destination = target.position
    foot.path = [target.position, target.position]
    foot.blockedTicks = 60
    run(state, 1, shore)
    expect(foot.path[0][1]).toBeLessThan(100)
    expect(foot.path.filter(point => point[0] === 140)).toHaveLength(1)
    run(state, 50, shore)
    expect(foot.position[0]).toBeGreaterThan(70)
  })

  it('rejoins beyond a friendly queue when several waypoints are occupied', () => {
    const state = field(squad('foot', 'attacker', 'P', 60), squad('left', 'attacker', 'L', 67, 96),
      squad('right', 'attacker', 'L', 67, 104), squad('front', 'attacker', 'P', 75),
      squad('enemy', 'defender', 'L', 135))
    const [foot, , , , target] = state.units
    for (const guard of state.units.slice(1, 4)) guard.commander = { id: guard.id, name: 'Guard' }
    foot.order = { type: 'attack', targetId: target.id }
    foot.destination = target.position
    foot.path = [[64, 100], [68, 100], [72, 100], [76, 100], [80, 100], [84, 100], target.position]
    foot.blockedTicks = 160
    run(state, 1)
    expect(foot.path).not.toContainEqual([76, 100])
    expect(foot.path.at(-1)).toEqual(target.position)
    run(state, 200)
    expect(foot.position[0]).toBeGreaterThan(80)
  })

  it.each([-1, 1])('takes the wing opposite a spear screen on side %i and actually hits the archers from behind', side => {
    const state = column(squad('picket', 'defender', 'P', 145, 100 + 25 * side))
    run(state, 1)
    const [horse, foot, , bow] = state.units
    expect(horse.order.type).toBe('move')
    expect((horse.path[0][1] - 100) * side).toBeLessThan(-16)
    expect(foot.order).toMatchObject({ type: 'attack', targetId: 'spears' })
    run(state, 259)
    expect(horse.order).toMatchObject({ type: 'attack', targetId: 'bow' })
    expect(horse.position[0]).toBeGreaterThan(bow.position[0])
    expect(bow.strength).toBeLessThan(100)
  })

  it('avoids a wooded wing, stakes and a blocked shoreline, and uses the crossing when both sides are blocked', () => {
    const woods = column()
    run(woods, 1, { ...flat, forestAt: point => point[1] < 93 })
    expect(woods.units[0].path[0][1]).toBeGreaterThan(100)
    const works = column()
    works.structures = [55, 76].map(y => ({ id: 'stakes-' + y, kind: 'stakes', position: [117, y], side: 'defender',
      facing: [-1, 0], radius: 6, builderId: 'sappers' }))
    run(works, 1)
    expect(works.units[0].path[0][1]).toBeGreaterThan(100)
    const river: BattleTerrain = { costAt: ([x, y]) => x >= 92 && x <= 105 && Math.abs(y - 100) > 5 ? Infinity : 1 }
    const narrow = column()
    run(narrow, 1, river)
    expect(narrow.units[0].order.type).toBe('attack')
    expect(narrow.units[0].path.every(p => Number.isFinite(river.costAt(p)))).toBe(true)
  })

  it('does not use a concealed picket to choose the wing; a new visible interception changes the order', () => {
    const terrain = { ...flat, forestAt: ([x, y]: readonly number[]) => x > 99 && x < 111 && y > 56 && y < 70 }
    const hidden = column(squad('hidden', 'defender', 'P', 105, 62))
    const empty = column()
    run(hidden, 1, terrain)
    run(empty, 1, terrain)
    expect(battleUnitVisibleTo(hidden, hidden.units[4], 'attacker', terrain)).toBe(false)
    expect(hidden.units[0].order.type).toBe('move')
    expect(hidden.units[0].path).toEqual(empty.units[0].path)
    const original = hidden.units[0].order
    hidden.units[4].position = hidden.units[0].path[0]
    run(hidden, 20, terrain)
    expect(hidden.units[0].order).not.toEqual(original)
  })

  it('has a defender intercept a rider threatening a friendly bow instead of chasing a closer decoy', () => {
    const state = field(squad('guard', 'defender', 'P', 150), squad('bow', 'defender', 'B', 170),
      squad('decoy', 'attacker', 'L', 128), squad('raider', 'attacker', 'RW', 168, 126))
    run(state, 1, flat, 'defender')
    expect(state.units[0].order).toMatchObject({ type: 'attack', targetId: 'raider' })
  })

  it('spreads under bow fire, closes for contact and does not kite through a melee', () => {
    const state = field(squad('swords', 'attacker', 'L', 80), squad('archer', 'defender', 'B', 132))
    run(state, 6)
    expect(state.units[0].spacing).toBe('loose')
    run(state, 80)
    expect(state.units[0].spacing).toBe('close')
    const riders = field(squad('riders', 'attacker', 'RB', 100), squad('threat', 'defender', 'P', 119))
    run(riders, 24)
    expect(riders.units[0].position[0]).toBeLessThan(90)
    const caught = field(squad('riders', 'attacker', 'RB', 100), squad('threat', 'defender', 'P', 109))
    run(caught, 40)
    expect(caught.units[0].position).toEqual([100, 100])
    expect(caught.units[1].strength).toBeLessThan(100)
  })

  it('uses a nearby firing crest with a line of sight instead of chasing the target downhill', () => {
    const state = field(squad('machine', 'attacker', 'BAL', 40), squad('target', 'defender', 'L', 148))
    const slope: BattleTerrain = { ...flat, elevationAt: ([x, y]) => x > 52 && y <= 90 ? 2 : 0 }
    run(state, 1, slope)
    expect(state.units[0].order.type).toBe('move')
    run(state, 159, slope)
    expect(slope.elevationAt!(state.units[0].position)).toBe(2)
    expect(state.units[1].strength).toBeLessThan(100)
  })

  it('aims a catapult at a packed formation instead of the nearer isolated decoy', () => {
    const state = field(squad('catapult', 'attacker', 'CAT', 60), squad('screen', 'attacker', 'P', 79),
      squad('decoy', 'defender', 'L', 98, 78), squad('center', 'defender', 'H', 112),
      squad('first-flank', 'defender', 'P', 117, 106), squad('second-flank', 'defender', 'P', 117, 95))
    run(state, 1)
    expect(state.units[0].order).toMatchObject({ type: 'attack', targetId: 'center' })
    expect(state.units[0].path).toHaveLength(0)
  })

  it('splits neighboring catapults between separate clusters', () => {
    const state = field(squad('first', 'attacker', 'CAT', 60, 99), squad('second', 'attacker', 'CAT', 50),
      ...[79, 84, 89].map(y => squad(`north-${y}`, 'defender', 'P', 110, y)),
      ...[111, 116, 121].map(y => squad(`south-${y}`, 'defender', 'P', 110, y)))
    run(state, 1)
    expect(state.units[0].order).toMatchObject({ type: 'attack', targetId: expect.stringMatching(/^north-/) })
    expect(state.units[1].order).toMatchObject({ type: 'attack', targetId: expect.stringMatching(/^south-/) })
  })

  it('backs a trebuchet away from an approaching foe inside its minimum range', () => {
    const state = field(squad('engine', 'attacker', 'TREB', 100), squad('screen', 'attacker', 'P', 110, 108),
      squad('raider', 'defender', 'L', 121), squad('battery', 'defender', 'BAL', 173))
    run(state, 1)
    expect(state.units[0].order).toMatchObject({ type: 'move' })
    expect(state.units[0].destination?.[0]).toBeLessThan(90)
  })

  it('moves a catapult onto the screened rise with a clear trajectory', () => {
    const state = field(squad('catapult', 'attacker', 'CAT', 35), squad('screen', 'attacker', 'P', 86, 85),
      squad('target', 'defender', 'H', 125))
    const terrain: BattleTerrain = { ...flat, elevationAt: ([x, y]) => x >= 60 && x <= 80 && y < 90 ? 4 : 0,
      blocksSight: ([, fromY], [toX]) => toX > 120 && fromY >= 90 }
    run(state, 1, terrain)
    const destination = state.units[0].destination
    expect(state.units[0].order).toMatchObject({ type: 'move' })
    expect(destination && terrain.elevationAt!(destination)).toBe(4)
    expect(destination?.[0]).toBeLessThan(state.units[1].position[0])
  })

  it('preserves a forest ambush until the enemy approaches, but does not wait forever', () => {
    const state = field(squad('scouts', 'attacker', 'L', 40), squad('target', 'defender', 'P', 150))
    const forest: BattleTerrain = { ...flat, forestAt: ([x]) => x < 50 }
    run(state, 120, forest)
    expect(state.units[0]).toMatchObject({ order: { type: 'hold' }, ambushReady: true })
    run(state, 80, forest)
    expect(state.units[0].order.type).toBe('attack')
  })

  it('sweeps the flanks after losing sight of the enemy without knowing which wood is occupied', () => {
    const terrain: BattleTerrain = { ...flat, forestAt: ([x, y]) => x >= 170 && Math.abs(y - 100) >= 42 }
    const search = (y: number) => {
      const state = field(squad('archers', 'attacker', 'B', 125), squad('hidden', 'defender', 'M', 185, y))
      state.tick = 1800
      expect(battleUnitVisibleTo(state, state.units[1], 'attacker', terrain)).toBe(false)
      run(state, 1, terrain)
      return state
    }
    const right = search(148), left = search(52)
    expect(right.units[0].order).toEqual(left.units[0].order)
    expect(right.units[0].order.type).toBe('move')
    for (let i = 0; i < 300 && !battleUnitVisibleTo(right, right.units[1], 'attacker', terrain); i++) {
      run(right, 1, terrain)
    }
    expect(battleUnitVisibleTo(right, right.units[1], 'attacker', terrain)).toBe(true)
  })

  it('sidesteps a blocked path waypoint without teleporting or switching the target', () => {
    const state = field(squad('runner', 'attacker', 'L', 40), squad('guard', 'attacker', 'P', 48), squad('foe', 'defender', 'P', 140))
    const [runner, guard, foe] = state.units
    guard.commander = { id: 'chief', name: 'Guard' }
    runner.order = { type: 'attack', targetId: foe.id }
    runner.destination = foe.position
    runner.path = [[44, 100], [64, 100], foe.position]
    runner.blockedTicks = 80
    run(state, 1)
    expect(runner.path[0][1]).not.toBe(100)
    expect(distance(runner.position, [40, 100])).toBeLessThan(1)
    run(state, 115)
    expect(runner.position[0]).toBeGreaterThan(guard.position[0])
    expect(runner.order).toMatchObject({ type: 'attack', targetId: foe.id })
  })

  it('replays allied flanking, pace and spacing after a mid-manoeuvre save without taking player commands', () => {
    const state = column()
    state.units[0].allied = true
    const opening = structuredClone(state)
    for (let i = 0; i < 80; i++) stepBattle(state, flat, [])
    const resumed = JSON.parse(JSON.stringify(state)) as BattleState
    for (let i = 0; i < 200; i++) {
      stepBattle(state, flat, [])
      stepBattle(resumed, flat, [])
    }
    expect(resumed).toEqual(state)
    expect(state.logs.some(e => e.type === 'order' && e.order.type === 'pace' && e.ai)).toBe(true)
    expect(state.logs.some(e => e.type === 'order' && e.unitId !== 'horse')).toBe(false)
    withdrawBattleSide(state, 'defender')
    const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state }, flat)!
    while (replay.status === 'running') stepBattleReplay(replay)
    expect(replay.status).toBe('complete')
    expect(replay.state).toEqual(state)
  })
})

describe('shared field decisions', () => {
  function pincer(side: number, ...others: BattleUnitSpec[]) {
    return field(squad('horse', 'attacker', 'RW', 60), squad('shield', 'attacker', 'P', 35, 85),
      squad('sword', 'attacker', 'H', 35), squad('blade', 'attacker', 'L', 35, 115),
      squad('spear', 'defender', 'P', 170), squad('picket', 'defender', 'P', 170, 100 + side * 23),
      squad('bow', 'defender', 'B', 190), ...others)
  }

  it('strikes on the way in when infantry makes contact and the old waiting point comes under fire', () => {
    const state = pincer(1)
    run(state, 20)
    const plan = state.fieldPlans?.attacker
    if (plan?.kind !== 'pincer') throw new Error('Expected a staging order')
    const [horse, , sword, , spear, , bow] = state.units
    horse.position = [204, 65]
    sword.position = [160, 100]
    sword.order = { type: 'attack', targetId: spear.id }
    bow.position = [190, 85]
    const wait = plan.wings[0].destination
    expect(distance(horse.position, wait)).toBeGreaterThan(15)
    expect(distance(bow.position, wait)).toBeLessThan(battleUnitAttackRange(state, bow))
    run(state, 1)
    expect(state.fieldPlans?.attacker).toMatchObject({ kind: 'pincer', committed: true, target: 'bow' })
    expect(horse.order).toMatchObject({ type: 'attack', targetId: 'bow' })
    run(state, 59)
    expect(bow.strength).toBeLessThan(100)
  })

  it('moves the waiting point when the enemy advances before the line is engaged', () => {
    const state = pincer(1)
    run(state, 20)
    const plan = state.fieldPlans?.attacker
    if (plan?.kind !== 'pincer') throw new Error('Expected a staging order')
    const [horse, , , , , , bow] = state.units
    bow.position = [190, 89]
    expect(distance(bow.position, plan.wings[0].destination)).toBeLessThan(battleUnitAttackRange(state, bow))
    run(state, 1)
    const adjusted = state.fieldPlans?.attacker
    if (adjusted?.kind !== 'pincer') throw new Error('Expected a new station')
    const [wing] = adjusted.wings
    expect(wing.redirected).toBe(true)
    expect(wing.destination[1]).toBeLessThan(bow.position[1])
    expect(distance(bow.position, wing.destination)).toBeGreaterThan(battleUnitAttackRange(state, bow))
    expect(adjusted.until).toBe(plan.until)
    expect(horse.order).toEqual({ type: 'move', to: wing.destination })
  })

  it('distinguishes a guard behind a pinned formation from a spear screen in the path', () => {
    const setUp = (guardY: number) => {
      const state = field(squad('wing', 'attacker', 'RW', 150, 65), squad('line', 'attacker', 'H', 140),
        squad('reserve', 'attacker', 'L', 105, 127), squad('foe', 'defender', 'L', 150),
        squad('guard', 'defender', 'P', 150, guardY))
      state.units[1].order = { type: 'attack', targetId: 'foe' }
      run(state, 1)
      return state
    }
    const open = setUp(108)
    expect(open.fieldPlans?.attacker).toMatchObject({ kind: 'pincer', committed: true, target: 'foe' })
    const screened = setUp(86)
    expect(screened.fieldPlans?.attacker).not.toMatchObject({ kind: 'pincer', committed: true })
    expect(screened.units[0].order).not.toEqual({ type: 'attack', targetId: 'foe' })
  })

  it('uses both free wings against a pinned line and leaves a frontal rider out of the pincer', () => {
    const state = field(squad('left', 'attacker', 'RW', 150, 65), squad('right', 'attacker', 'RS', 150, 135),
      squad('front', 'attacker', 'RW', 115), squad('line', 'attacker', 'H', 140), squad('foe', 'defender', 'L', 150))
    state.units[3].order = { type: 'attack', targetId: 'foe' }
    run(state, 1)
    const plan = state.fieldPlans?.attacker
    if (plan?.kind !== 'pincer') throw new Error('Expected converging wings')
    expect(plan.committed).toBe(true)
    expect(plan.wings.map(w => w.unitId).sort()).toEqual(['left', 'right'])
    expect(state.units.slice(0, 2).every(u => u.order.type === 'attack' && u.order.targetId === 'foe')).toBe(true)
  })

  it('breaks off before the next full planning pass when spears step into a charge', () => {
    const state = field(squad('wing', 'attacker', 'RW', 150, 55), squad('line', 'attacker', 'H', 140),
      squad('reserve', 'attacker', 'L', 105, 127), squad('foe', 'defender', 'L', 150),
      squad('picket', 'defender', 'P', 192, 83))
    const [wing, line, , , picket] = state.units
    line.order = { type: 'attack', targetId: 'foe' }
    run(state, 1)
    expect(wing.order).toEqual({ type: 'attack', targetId: 'foe' })
    picket.position = [150, 80]
    run(state, 5)
    expect(wing.order.type).not.toBe('attack')
    run(state, 15)
    expect(distance(wing.position, picket.position)).toBeGreaterThan(15)
    expect(wing.order).not.toEqual({ type: 'attack', targetId: 'foe' })
    let nearest = Infinity
    for (let i = 0; i < 80; i++) {
      run(state, 1)
      nearest = Math.min(nearest, distance(wing.position, picket.position))
    }
    expect(nearest).toBeGreaterThan(10)
    expect(wing.order).toEqual({ type: 'attack', targetId: 'foe' })
    expect(distance(wing.position, state.units[3].position)).toBeLessThanOrEqual(10)
    expect(wing.position[0]).toBeGreaterThan(state.units[3].position[0])
  })

  it.each([-1, 1])('stages the faster wing opposite picket %i and strikes after the infantry pins the line', side => {
    const state = pincer(side)
    const [horse, shield, sword, blade, spear, picket, bow] = state.units
    const front = [shield, sword, blade]
    const gap = () => Math.min(...front.flatMap(u => [distance(u.position, spear.position), distance(u.position, picket.position)]))
    run(state, 1)
    expect(state.fieldPlans?.attacker).toMatchObject({ kind: 'pincer', target: 'bow', wings: [{ unitId: 'horse' }] })
    expect(front.some(u => u.order.type === 'attack' && ['spear', 'picket'].includes(u.order.targetId))).toBe(true)
    expect(horse.order.type).toBe('move')
    expect((horse.path[0][1] - 100) * side).toBeLessThan(-12)
    let heldOutside = 0
    while (state.tick < 600 && !state.result && bow.strength === 100) {
      run(state, 1)
      if (gap() > 35 && (horse.position[1] - 100) * side < -15 && !horse.path.length) {
        expect(distance(horse.position, bow.position)).toBeGreaterThan(battleUnitAttackRange(state, bow))
        heldOutside++
      }
    }
    expect(heldOutside).toBeGreaterThan(10)
    expect(state.logs.some(e => e.type === 'field-plan' && e.plan?.kind === 'pincer' && e.plan.committed)).toBe(true)
    expect(gap()).toBeLessThan(20)
    expect(horse.order).toMatchObject({ type: 'attack', targetId: 'bow' })
    expect(horse.position[0]).toBeGreaterThan(bow.position[0])
    expect(bow.strength).toBeLessThan(100)
  })

  it('keeps the same flank orders until an unseen spear screen is discovered on the route', () => {
    const terrain: BattleTerrain = { ...flat, forestAt: ([x, y]) => Math.hypot(x - 128, y - 37) <= 2 }
    const empty = pincer(1)
    const concealed = pincer(1, squad('ambush', 'defender', 'P', 128, 37))
    run(empty, 61, terrain)
    run(concealed, 61, terrain)
    expect(battleUnitVisibleTo(concealed, concealed.units[7], 'attacker', terrain)).toBe(false)
    expect(empty.fieldPlans?.attacker?.kind).toBe('pincer')
    expect(concealed.fieldPlans).toEqual(empty.fieldPlans)
    expect(concealed.logs.filter(e => e.type === 'order')).toEqual(empty.logs.filter(e => e.type === 'order'))
    const horse = concealed.units[0], ambush = concealed.units[7]
    while (concealed.tick < 150 && !concealed.result && !battleUnitVisibleTo(concealed, ambush, 'attacker', terrain)) {
      run(concealed, 1, terrain)
    }
    expect(battleUnitVisibleTo(concealed, ambush, 'attacker', terrain)).toBe(true)
    run(concealed, 45, terrain)
    expect(distance(horse.position, ambush.position)).toBeGreaterThan(12)
    expect(horse.strength).toBe(100)
    run(concealed, 350, terrain)
    expect(concealed.units[6].strength).toBeLessThan(100)
    expect(horse.order).toMatchObject({ type: 'attack', targetId: 'bow' })
  })

  it('resumes a coordinated allied advance without commandeering the player reserve', () => {
    const units = pincer(1).spec.units.map(unit => unit.side === 'attacker' ? { ...unit, allied: true } : unit)
    const state = field(...units, squad('player', 'attacker', 'P', 16, 86))
    const opening = structuredClone(state)
    expect(issueBattleOrder(state, 'player', { type: 'move', to: [35, 46] }, flat)).toBe(true)
    for (let i = 0; i < 160; i++) stepBattle(state, flat, [])
    const plan = state.fieldPlans?.attacker
    if (plan?.kind !== 'pincer') throw new Error('Expected the allied wing to flank')
    expect(plan.wings).toMatchObject([{ unitId: 'horse' }])
    expect(plan.anchor).not.toBe('player')
    expect(plan.reserve).not.toBe('player')
    const savedTick = state.tick
    const savedPlans = structuredClone(state.fieldPlans)
    const resumed = JSON.parse(JSON.stringify(state)) as BattleState
    for (const battle of [state, resumed]) {
      expect(issueBattleOrder(battle, 'player', { type: 'move', to: [28, 93] }, flat)).toBe(true)
    }
    for (let i = 0; i < 300; i++) {
      stepBattle(state, flat, [])
      stepBattle(resumed, flat, [])
    }
    expect(resumed).toEqual(state)
    const orders = state.logs.filter(e => e.type === 'order')
    expect(orders.some(e => e.unitId === 'horse' && e.order.type === 'attack' && e.order.targetId === 'bow')).toBe(true)
    expect(orders.filter(e => e.unitId === 'player').map(e => e.order)).toEqual([
      { type: 'move', to: [35, 46] }, { type: 'move', to: [28, 93] },
    ])
    expect(orders.filter(e => !e.ai).map(e => e.unitId)).toEqual(['player', 'player'])
    withdrawBattleSide(state, 'defender')
    const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state }, flat)!
    if (replay.kind !== 'land') throw new Error('Expected a land replay')
    while (replay.status === 'running' && replay.state.tick < savedTick) stepBattleReplay(replay)
    expect(replay.state.fieldPlans).toEqual(savedPlans)
    while (replay.status === 'running') stepBattleReplay(replay)
    expect(replay.status).toBe('complete')
    expect(replay.state).toEqual(state)
  })

  function retreat(strength: number, morale: number) {
    return field({ ...squad('hurt', 'attacker', 'H', 110), strength, morale },
      squad('line', 'attacker', 'L', 105, 84), squad('shield', 'attacker', 'P', 105, 118),
      squad('guard', 'attacker', 'P', 77, 98), squad('shot', 'attacker', 'B', 68, 86),
      squad('enemy', 'defender', 'H', 132), squad('side', 'defender', 'P', 135, 83), squad('sword', 'defender', 'L', 137, 116))
  }

  it('covers the retreat of a weakened unit with fresh troops while healthy troops keep fighting', () => {
    const state = retreat(30, 25)
    const fit = retreat(100, 80)
    const [hurt, , , , , enemy] = state.units
    run(state, 1)
    run(fit, 1)
    expect(hurt.order.type).toBe('move')
    expect(hurt.destination?.[0]).toBeLessThan(105)
    expect(fit.units[0].order.type).toBe('attack')
    const plan = state.fieldPlans?.attacker
    if (plan?.kind !== 'fallback') throw new Error('Expected a covered fallback')
    const guard = state.units.find(unit => unit.id === plan.guard)!
    run(state, 80)
    expect(hurt.position[0]).toBeLessThan(100)
    expect(guard.position[0]).toBeGreaterThan(hurt.position[0])
    expect(guard.position[0]).toBeLessThan(enemy.position[0])
    expect(distance(guard.position, plan.guardPoint)).toBeLessThanOrEqual(4)
    expect(state.logs.filter(e => e.type === 'order' && e.unitId === guard.id && e.order.type === 'move')).toHaveLength(1)
    expect(hurt.routed).not.toBe(true)
  })

  it('intercepts a rear reinforcement without sending the entire front chasing it', () => {
    const state = field(squad('heavy', 'attacker', 'H', 84), squad('flank', 'attacker', 'L', 83, 83),
      squad('shield', 'attacker', 'P', 84, 116), squad('guard', 'attacker', 'P', 55), squad('shot', 'attacker', 'B', 47),
      squad('one', 'defender', 'L', 175), squad('two', 'defender', 'P', 175, 81),
      squad('three', 'defender', 'H', 175, 117), squad('archers', 'defender', 'B', 196))
    state.spec.reinforcements = [{ armyId: 'raid', name: 'Raid', side: 'defender', arrivalTick: 41,
      units: [squad('raider', 'defender', 'RW', 41, 89)] }]
    const [heavy, flank, shield, guard, bow] = state.units
    run(state, 40)
    const line = [heavy, flank, shield]
    const start = line.map(u => u.position[0])
    expect(distance(guard.position, bow.position)).toBeLessThan(25)
    run(state, 60)
    expect(guard.order).toMatchObject({ type: 'attack', targetId: 'raider' })
    expect(line.filter((unit, i) => unit.position[0] > start[i]).length).toBeGreaterThanOrEqual(2)
  })
})
