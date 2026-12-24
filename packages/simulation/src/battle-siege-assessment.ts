import { classBonus } from './battle-damage'
import { sectionPassage } from './battle-fortifications'
import type {
  BattlePoint, BattleSide, BattleSiegeEntry, BattleState, BattleTerrain, BattleUnit, QueuedOrder,
} from './battle-model'
import {
  BATTLE_FRONT_GATE, battleGateStrength, battlePassageRoutePlanner, battlePathCost, battleWallSectionStrength,
  compareBattleIds, distance, insideBattleCourt, MIN_BATTLE_TRAVEL_COST,
} from './battle-navigation'
import { prepareOrder } from './battle-orders'
import { MELEE_RANGE } from './battle-rules'
import { assignBreachGuards, siegeEngine, streetDefence } from './battle-siege-ai'
import { landUnitIsRangedSiege } from './battle-siege-weapons'
import {
  attackRange, battleUnitAttackRange, battleUnitVisibleTo, daggerTarget, inRange, nearbyMeleeOpponent,
} from './battle-targeting'
import { battleUnitCombatKind, isCombatant, isPresent } from './battle-units'

interface SiegeAssessment {
  tick: number
  terrain?: BattleTerrain
  force: BattleUnit[]
  seen: BattleUnit[]
  guards: Map<string, BattleSiegeEntry>
  patrols: Map<string, BattleUnit>
  exits: BattleSiegeEntry[]
  sortie?: QueuedOrder
}

// A decision frame shares observations, never orders or state, between formations.
const siegeFrames = new WeakMap<BattleState, Partial<Record<BattleSide, SiegeAssessment>>>()

export function sortieTactics(state: BattleState) {
  const style = state.spec.aiTemperaments?.defender
  return style === 'aggressive' ? { reach: 56, holdValue: 1 }
    : style === 'cautious' ? { reach: 30, holdValue: 12 } : { reach: 43, holdValue: 6 }
}

export function sortieOpposition(target: BattleUnit, exit: BattleSiegeEntry, seen: BattleUnit[]): number {
  let opposition = 0
  for (const enemy of seen) {
    if (enemy.wallStationId || enemy.wallTraversal || !isCombatant(enemy) || siegeEngine(enemy)) continue
    const gap = Math.min(distance(enemy.position, target.position), distance(enemy.position, exit.outside))
    const melee = attackRange(enemy) === MELEE_RANGE
    const weight = enemy === target ? melee ? 0.42 : 0 : melee ? 1 : 0.3
    opposition += Math.max(0, 1 - gap / 27) * weight * enemy.strength * (0.5 + enemy.morale / 100)
  }
  return opposition
}

/** Value a local sortie against the visible defenders of the target and its exit. */
export function sortieScore(unit: BattleUnit, target: BattleUnit, opposition: number, travel: number): number {
  const readiness = unit.strength * (0.5 + unit.morale / 100) * (1 - (unit.fatigue ?? 0) / 150)
  if (unit.morale < 32 || readiness < 35) return -Infinity
  const value = siegeEngine(target) ? 39 : attackRange(target) > MELEE_RANGE ? 25 : 4
  const weakness = (100 - target.strength) * 0.48 + Math.max(0, 55 - target.morale) * 0.4
  return value + weakness - travel * 0.4 - opposition * 65 / readiness
}

// Pick one local opportunity from the spare ground troops. Rank the cheap estimates
// first, then confirm the approach actually fits through the selected passage.
function siegeSortie(state: BattleState, pickets: BattleUnit[], seen: BattleUnit[], exits: BattleSiegeEntry[],
  terrain?: BattleTerrain): QueuedOrder | undefined {
  const { reach, holdValue } = sortieTactics(state)
  const available = pickets.filter(u => !nearbyMeleeOpponent(state, u, terrain))
  const targets = seen.filter(enemy => !enemy.commander && !enemy.wallStationId && !enemy.wallTraversal
    && !insideBattleCourt(state, enemy.position))
  const opportunities = []
  for (const exit of exits) {
    const approach = available.map(unit => ({ unit, inward: distance(unit.position, exit.inside) }))
      .filter(({ inward }) => inward <= reach)
    if (!approach.length) continue
    const recess = distance(exit.position, exit.inside)
    for (const target of targets) {
      const outward = distance(exit.position, target.position)
      if (outward > reach) continue
      const opposition = sortieOpposition(target, exit, seen)
      for (const { unit, inward } of approach) {
        const estimate = (inward + outward + recess) * MIN_BATTLE_TRAVEL_COST
        const committed = unit.order.type === 'attack' && unit.order.targetId === target.id ? 8 : 0
        const score = sortieScore(unit, target, opposition, estimate) + committed
        if (score > holdValue) opportunities.push({ unit, target, exit, opposition, score, committed })
      }
    }
  }
  opportunities.sort((a, b) => b.score - a.score || compareBattleIds(a.unit, b.unit)
    || compareBattleIds(a.target, b.target) || compareBattleIds(a.exit, b.exit))
  if (!opportunities.length) return
  const findPassage = battlePassageRoutePlanner(state, terrain)
  let best: QueuedOrder | undefined
  let threshold = holdValue
  for (const { unit, target, exit, opposition, score, committed } of opportunities) {
    // The optimistic path cost is a lower bound. Stop once none can beat the current route.
    if (score <= threshold) break
    const path = findPassage(unit.position, exit, target.position)
    if (!path) continue
    const actual = sortieScore(unit, target, opposition, battlePathCost(state, unit.position, path, terrain)) + committed
    if (actual <= threshold) continue
    threshold = actual
    best = { unitId: unit.id, order: { type: 'attack', targetId: target.id }, destination: target.position, path }
  }
  return best
}

export function assessSiege(state: BattleState, side: BattleSide, terrain?: BattleTerrain): SiegeAssessment {
  const frames = siegeFrames.get(state) ?? {}
  const previous = frames[side]
  if (previous?.tick === state.tick && previous.terrain === terrain) return previous
  const force = state.units.filter((unit) => unit.side === side && !unit.commander && isPresent(unit))
  const seen = state.units.filter((unit) => unit.side !== side && isPresent(unit) && battleUnitVisibleTo(state, unit, side, terrain))
  let sortie: QueuedOrder | undefined
  let guards = new Map<string, BattleSiegeEntry>()
  let patrols = new Map<string, BattleUnit>()
  let exits: BattleSiegeEntry[] = []
  if (side === 'defender' && state.spec.siege && !state.courtyardTicks) {
    const center = state.spec.gate!.courtyard
    const troops = force.filter((ally) => !ally.wallStationId && !ally.wallTraversal && isCombatant(ally)
      && ally.order.type !== 'wall' && insideBattleCourt(state, ally.position))
      .sort((a, b) => distance(a.position, center) - distance(b.position, center) || compareBattleIds(a, b))
    const reserve = courtyardReserve(state, troops.length)
    if (state.spec.tacticalRules === 'paced' && state.spec.siege!.walls?.length) {
      const invaders = seen.filter(enemy => !enemy.wallTraversal && !enemy.wallStationId && isCombatant(enemy)
        && insideBattleCourt(state, enemy.position))
      if (invaders.length) patrols = streetDefence(state, troops, invaders, reserve, u => attackRange(u) > MELEE_RANGE,
        (u, enemy) => classBonus(battleUnitCombatKind(u), battleUnitCombatKind(enemy), u.spacing === 'loose'))
    }
    const pickets = troops.slice(reserve)
      .filter((ally) => !patrols.has(ally.id) && attackRange(ally) === MELEE_RANGE && ally.kind !== 'ENG')
    const alreadyOutside = force.some(u => !u.reinforcementArmyId && !u.wallStationId && !u.wallTraversal
      && !insideBattleCourt(state, u.position))
    if (pickets.length || alreadyOutside) {
      const entries = state.spec.siege!.entries.filter(({ kind }) => kind === 'gate')
      for (const section of state.spec.siege!.sections ?? []) {
        if (!battleWallSectionStrength(state, section.id)) entries.push(sectionPassage(state, section))
      }
      exits = entries.filter(entry => !battleGateStrength(state, entry.id) && !insideBattleCourt(state, entry.outside))
      if (pickets.length && !patrols.size && state.spec.siege!.walls?.length && !alreadyOutside) {
        sortie = siegeSortie(state, pickets, seen, exits, terrain)
      }
      guards = assignBreachGuards(state, pickets.filter(u => u.id !== sortie?.unitId), seen, entries)
    }
  }
  frames[side] = { tick: state.tick, terrain, force, seen, guards, patrols, exits, sortie }
  siegeFrames.set(state, frames)
  return frames[side]
}

// Never tell a posted archer to chase an enemy down the stairs. Reassign
// volleys only if the previous mark has gone or another target is more urgent.
export function siegeVolley(state: BattleState, unit: BattleUnit, seen: BattleUnit[], terrain?: BattleTerrain): QueuedOrder | null | undefined {
  if (daggerTarget(state, unit, terrain)) return null
  const mark = unit.order.type === 'attack' ? unit.order.targetId : undefined
  let best: BattleUnit | undefined
  let highest = -Infinity
  for (const enemy of seen) {
    const gap = distance(unit.position, enemy.position)
    if (gap > battleUnitAttackRange(state, unit) + 22 || !inRange(state, unit, enemy, terrain)) continue
    const priority = unit.side === 'attacker'
      ? (enemy.wallStationId ? 48 : 0) + (attackRange(enemy) > MELEE_RANGE ? 25 : 0)
      : (enemy.ladderDeployment || enemy.wallTraversal ? 78 : landUnitIsRangedSiege(enemy.kind) ? 66 : siegeEngine(enemy) ? 52 : attackRange(enemy) > MELEE_RANGE ? 38 : 0)
    const score = priority - gap * 0.4 + (enemy.id === mark ? 12 : 0) + (100 - enemy.strength) * 0.1
    if (score > highest) { highest = score; best = enemy }
  }
  if (best) return mark === best.id ? null : prepareOrder(state, unit, { type: 'attack', targetId: best.id }, terrain)
}

export function assaultTraffic(force: BattleUnit[], unit: BattleUnit, planned: readonly QueuedOrder[], enginesOnly = false) {
  const assigned = new Map<string, number>()
  for (const ally of force) {
    if (ally === unit || enginesOnly && !siegeEngine(ally)) continue
    const order = planned.find(({ unitId }) => unitId === ally.id)?.order ?? ally.order
    const id = order.type === 'gate' ? order.gateId ?? BATTLE_FRONT_GATE : order.type === 'wall-section' ? order.sectionId : undefined
    if (id) assigned.set(id, (assigned.get(id) ?? 0) + 1)
  }
  return assigned
}

// Defenders stay on their side of the rampart: even the closest destination
// in another ring can require a trip outside, or be completely unreachable.
export function sameRing(state: BattleState, from: BattlePoint, to: BattlePoint): boolean {
  return insideBattleCourt(state, from, 'inner') === insideBattleCourt(state, to, 'inner')
}

export function courtyardReserve(state: BattleState, defenders: number): number {
  const temperament = state.spec.aiTemperaments?.defender
  const parts = temperament === 'cautious' ? 2 : temperament === 'aggressive' ? 4 : 3
  return Math.ceil(defenders / parts)
}
