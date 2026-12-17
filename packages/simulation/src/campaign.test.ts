import { describe, expect, it } from 'vitest'
import { crossings } from './atlas'
import { autoResolveBattle, stepBattle } from './battle'
import type { BattleState } from './battle'
import {
  applyBattle, bridgePoint, createEncounterBattle, endTurn, homeCity, march, planMarch, recruit,
  startCampaign, terrainFor, turnIncome, willowTown,
} from './campaign'
import type { Campaign } from './campaign'

function restore<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function finishAutomated(campaign: Campaign, battle: BattleState): BattleState {
  const terrain = terrainFor(campaign.encounter!)
  while (!battle.result) stepBattle(battle, terrain, ['attacker', 'defender'])
  return battle
}

function expectSurvivorsById(original: Campaign, final: Campaign, battle: BattleState): void {
  const survivors = original.units.flatMap((unit) => {
    const strength = battle.result!.units[unit.id]
    return strength ? [{ ...unit, strength }] : []
  })
  expect(final.units).toEqual(survivors)
  expect(final.report?.units).toEqual(original.units.map((unit) => ({
    ...unit, before: unit.strength, remaining: battle.result!.units[unit.id],
  })))
}

function reachBridge(): Campaign {
  const campaign = march(startCampaign(), bridgePoint)
  expect(campaign.encounter).toMatchObject({ type: 'bridge', place: bridgePoint })
  return campaign
}

function reachWillowGate(campaign: Campaign): Campaign {
  const nextRound = endTurn({ ...campaign, report: null })
  const approaching = march(nextRound, willowTown.gate)
  expect(approaching.encounter).toMatchObject({ type: 'assault', place: willowTown.gate })
  return approaching
}

describe('Willow Bridge campaign', () => {
  it('starts on the GDD treasury and pays income, recruitment and upkeep once per turn', () => {
    const start = startCampaign()
    expect(start).toMatchObject({ round: 1, gold: 338, reserves: 79, movement: 100, cities: ['P01', 'P02'] })
    expect(turnIncome(start)).toEqual({ gold: 80, reserves: 24, trade: 25, maintenance: 27, net: 78 })

    const withRecruits = recruit(start, homeCity.id, 'L')
    expect(withRecruits).toMatchObject({ gold: 283, reserves: 67, movement: 0, ordersUsed: [homeCity.id] })
    expect(withRecruits.units.at(-1)).toEqual({ id: 'g5', kind: 'L', strength: 100 })
    expect(recruit(withRecruits, homeCity.id, 'P')).toBe(withRecruits)
    expect(planMarch(withRecruits, bridgePoint)).toBeNull()
    expect(endTurn(withRecruits)).toMatchObject({ round: 2, gold: 357, reserves: 91, movement: 100, ordersUsed: [] })
  })

  it('stops short of the contact without ten movement points and enters after passing the turn', () => {
    const lowMovement = { ...startCampaign(), movement: 18 }
    const plan = planMarch(lowMovement, bridgePoint)
    expect(plan).toMatchObject({ encounter: null, movement: 0 })
    expect(plan?.route.cost).toBeCloseTo(18)
    expect(plan?.stop).not.toEqual(bridgePoint)
    const stopped = march(lowMovement, bridgePoint)
    expect(stopped.position).toEqual(plan?.stop)
    expect(stopped.encounter).toBeNull()
    expect(march(stopped, bridgePoint)).toBe(stopped)

    const passed = endTurn(stopped)
    expect(passed).toMatchObject({ round: 2, gold: 416, reserves: 103, movement: 100 })
    const committed = planMarch(passed, bridgePoint)!
    expect(committed.encounter).toBe('bridge')
    expect(committed.movement).toBeCloseTo(100 - committed.route.cost - 10)
    const encounter = march(passed, bridgePoint)
    expect(encounter.encounter?.spec.meeting).toEqual([240, 180])
    const [near, far] = crossings.find(({ center }) => center === bridgePoint)!.centerline
    const span = Math.hypot(far[0] - near[0], far[1] - near[1])
    expect(encounter.encounter?.spec.approach[0]).toBeCloseTo((far[0] - near[0]) / span)
    expect(encounter.encounter?.spec.approach[1]).toBeCloseTo((far[1] - near[1]) / span)
    expect(endTurn(encounter)).toBe(encounter)
  })

  it('restores a partially played authored encounter from JSON and reaches the uninterrupted result', () => {
    const campaign = reachBridge()
    const encounter = campaign.encounter!
    const initial = createEncounterBattle(encounter)
    const terrain = terrainFor(encounter)
    for (let tick = 0; tick < 95; tick++) stepBattle(initial, terrain, ['attacker', 'defender'])
    expect(initial).toMatchObject({ tick: 95, result: null })
    const resumed = restore({ campaign, battle: initial })
    expect(resumed).toEqual({ campaign, battle: initial })

    const completed = finishAutomated(resumed.campaign, resumed.battle)
    const uninterrupted = autoResolveBattle(encounter.spec, terrain)
    expect(completed).toEqual(uninterrupted)
    expect(applyBattle(resumed.campaign, completed)).toEqual(applyBattle(campaign, uninterrupted))
  })

  it('carries losses by original ID into the assault and applies each encounter result only once', () => {
    const atBridge = reachBridge()
    const bridge = atBridge.encounter!
    const clash = autoResolveBattle(bridge.spec, terrainFor(bridge))
    expect(clash.result).toMatchObject({ id: bridge.spec.id, winner: 'attacker' })
    const crossed = applyBattle(atBridge, clash)
    expect(crossed).toMatchObject({ bridgeHeld: true, position: bridgePoint, movement: 0, cities: ['P01', 'P02'], applied: [bridge.spec.id] })
    expectSurvivorsById(atBridge, crossed, clash)
    expect(crossed.report?.units.some(({ before, remaining }) => remaining < before)).toBe(true)
    expect(applyBattle(crossed, clash)).toBe(crossed)
    expect(endTurn(crossed)).toBe(crossed)

    const atGate = reachWillowGate(crossed)
    const siege = atGate.encounter!
    expect(applyBattle(atGate, clash)).toBe(atGate)
    expect(siege.spec.units.filter(({ side }) => side === 'attacker').map(({ id, kind, strength }) => ({ id, kind, strength }))).toEqual(crossed.units)
    const assault = autoResolveBattle(siege.spec, terrainFor(siege))
    expect(assault.result).toMatchObject({ id: siege.spec.id, winner: 'attacker' })
    const restoredSiege = restore(siege)
    expect(autoResolveBattle(restoredSiege.spec, terrainFor(restoredSiege))).toEqual(assault)
    expect(assault.logs.some(({ type }) => type === 'gate-open')).toBe(true)
    const captured = applyBattle(atGate, assault)
    expect(captured).toMatchObject({ position: willowTown.gate, movement: 0, cities: ['P01', 'P02', willowTown.id], applied: [bridge.spec.id, siege.spec.id] })
    expectSurvivorsById(atGate, captured, assault)
    expect(applyBattle(captured, assault)).toBe(captured)
  })
})
