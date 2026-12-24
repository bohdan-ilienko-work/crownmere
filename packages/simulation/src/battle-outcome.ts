import type { BattleEndReason, BattleSide, BattleSpec, BattleState, BattleUnit } from './battle-model'
import { distance, insideBattleCourt } from './battle-navigation'
import { COURTYARD_RADIUS, EPSILON, PACED_BATTLE_TICKS, TICKS_PER_SECOND } from './battle-rules'
import { reinforcementResolved } from './battle-setup'
import { isCombatant, landUnitCanFight, opposite } from './battle-units'

const COURTYARD_TICKS = 10 * TICKS_PER_SECOND

const REINFORCEMENT_RALLY_TICKS = 6 * TICKS_PER_SECOND

export function battleDurationTicks(spec: BattleSpec): number {
  return spec.tacticalRules === 'paced' ? PACED_BATTLE_TICKS : TICKS_PER_SECOND * (spec.kind === 'assault' ? 240 : 180)
}

function finish(state: BattleState, winner: BattleSide, reason: BattleEndReason): void {
  state.result = {
    id: state.spec.id,
    winner,
    reason,
    tick: state.tick,
    units: Object.fromEntries(state.units.map(({ id, strength }) => [id, strength])),
    ...(state.trackCombatStats ? { unitStats: Object.fromEntries(state.units.map((unit) => [unit.id, {
      kills: unit.kills ?? 0, losses: unit.losses ?? 0, routed: Boolean(unit.routed || unit.strength > 0 && unit.morale <= 0),
      ...(unit.enginesDestroyed ? { enginesDestroyed: unit.enginesDestroyed } : {}),
    }])) } : {}),
  }
  state.logs.push({ type: 'result', tick: state.tick, winner, reason })
  state.pending = []
  delete state.artilleryFlights
}

function awaitingReinforcement(state: BattleState, side: BattleSide, hasForce: boolean, tickLimit: number): boolean {
  if (hasForce) {
    if (state.reinforcementGraceSince) delete state.reinforcementGraceSince[side]
    return false
  }
  if (!state.spec.reinforcements?.length) return false
  const since = state.reinforcementGraceSince?.[side] ?? state.tick
  const deadline = Math.min(tickLimit, since + REINFORCEMENT_RALLY_TICKS)
  if (state.tick >= deadline) return false
  const expected = state.spec.reinforcements.some((wave) => wave.side === side && wave.arrivalTick <= deadline
    && !reinforcementResolved(state, wave) && wave.units.some((unit) => !unit.commander && unit.strength > 0 && landUnitCanFight(unit.kind)))
  if (expected) (state.reinforcementGraceSince ??= {})[side] = since
  return expected
}

export function checkOutcome(state: BattleState): void {
  const attackers = state.units.filter((unit) => unit.side === 'attacker' && !unit.commander && isCombatant(unit))
  const defenders = state.units.filter((unit) => unit.side === 'defender' && !unit.commander && isCombatant(unit))
  const tickLimit = battleDurationTicks(state.spec)
  const waitingAttacker = awaitingReinforcement(state, 'attacker', attackers.length > 0, tickLimit)
  const waitingDefender = awaitingReinforcement(state, 'defender', defenders.length > 0, tickLimit)
  if (!attackers.length && !defenders.length && (waitingAttacker || waitingDefender)) return
  if (!attackers.length && !waitingAttacker) return finish(state, 'defender', 'attacker-routed')
  if (!defenders.length && !waitingDefender) return finish(state, 'attacker', 'defender-routed')
  if (state.spec.gate && (!state.gateStrength || state.spec.siege)) {
    const center = state.spec.gate.courtyard
    const protectedCourt = insideBattleCourt(state, center, 'inner')
    const inCourtyard = (unit: BattleUnit) => distance(unit.position, center) <= COURTYARD_RADIUS + EPSILON
      && (!state.spec.siege || !unit.wallStationId && !unit.wallTraversal && !unit.wallWalk && insideBattleCourt(state, unit.position, protectedCourt ? 'inner' : 'outer'))
    state.courtyardTicks = !waitingDefender && attackers.some(inCourtyard) && !defenders.some(inCourtyard) ? state.courtyardTicks + 1 : 0
    if (state.courtyardTicks >= COURTYARD_TICKS) return finish(state, 'attacker', 'courtyard')
  }
  if (state.tick >= tickLimit) finish(state, 'defender', 'timeout')
}

export function withdrawBattleSide(state: BattleState, side: BattleSide): void {
  if (!state.result) finish(state, opposite(side), 'withdrawal')
}
