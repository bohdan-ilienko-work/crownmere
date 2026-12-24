import { describe, expect, it } from 'vitest'
import { battleUnitAttackRange, battleUnitVisibleTo, issueBattleOrder, stepBattle, withdrawBattleSide } from './battle'
import type { BattleState, BattleTerrain, BattleUnitSpec } from './battle'
import { flat, squad, field, run } from './battle-field-fixtures'
import { createBattleReplay, stepBattleReplay } from './battle-replay'
import { distance } from './battle-navigation'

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
