import { battleDeploymentZone, deploymentZoneFits } from './battle-deployment'
import { formationFits, formationRadius, formationsOverlap } from './battle-formation-placement'
import { wallPosition, wallSegment, wallSegmentClear } from './battle-fortifications'
import type {
  BattlePoint, BattleReinforcement, BattleSpec, BattleState, BattleTerrain, BattleUnit,
} from './battle-model'
import {
  BATTLE_FRONT_GATE, battleTravelCost, compareBattleIds, crossesWall, direction, distance, findBattleRoute,
  insideBattleCourt,
} from './battle-navigation'
import { footprintLineFits, nearbyBattlePoints } from './battle-placement'
import { EPSILON, TICKS_PER_SECOND } from './battle-rules'
import {
  battleUnitCanReceiveOrders, battleUnitCombatKind, isPresent, landUnitCanUseWall, setupUnit,
} from './battle-units'

const REINFORCEMENT_RETRY_TICKS = 3 * TICKS_PER_SECOND

// Ground slots stay in the spec so the player can redeploy from a post and
// replays can reconstruct the default watch before applying manual changes.
function musterWallWatch(state: BattleState): void {
  for (const unit of state.units) {
    if (!unit.initialWallStationId || unit.side !== 'defender' || unit.kind !== 'B' || unit.commander) continue
    const post = wallPosition(state, unit.initialWallStationId)
    if (!post || state.units.some(other => other.wallStationId === post.id)) continue
    unit.wallStationId = post.id
    unit.position = post.position
    unit.facing = direction(post.access, post.position)
  }
}

export function createBattle(spec: BattleSpec): BattleState {
  const gates = spec.siege?.entries.filter(({ id, kind }) => kind === 'gate' && id !== BATTLE_FRONT_GATE) ?? []
  const sections = spec.siege?.sections
  const towers = spec.siege?.towers
  const state: BattleState = {
    id: spec.id,
    spec,
    tick: 0,
    units: spec.units.map((unit) => setupUnit(spec, unit)),
    pending: [],
    gateStrength: Math.min(100, Math.max(0, spec.gate?.strength ?? 0)),
    ...(gates.length ? { gateStrengths: Object.fromEntries(gates.map(({ id, strength }) => [id, Math.min(100, Math.max(0, strength ?? spec.gate?.strength ?? 0))])) } : {}),
    ...(sections?.length ? { wallSectionStrengths: Object.fromEntries(sections.map(({ id, strength }) => [id, Math.max(0, strength)])) } : {}),
    ...(towers?.length ? { towerStrengths: Object.fromEntries(towers.map(({ id, strength }) => [id, Math.max(0, strength)])) } : {}),
    ...(spec.siege?.walls?.length ? { wallRoutingFrom: 0 } : {}),
    courtyardTicks: 0,
    result: null,
    logs: [],
    trackCombatStats: true,
    ballistaRangeRules: true,
    mountRules: true,
  }
  musterWallWatch(state)
  return state
}

export function deployBattleUnit(state: BattleState, unitId: string, point: BattlePoint, terrain?: BattleTerrain): boolean {
  const post = state.spec.siege?.wallPositions.find(({ position }) => distance(position, point) <= EPSILON)
  if (post) return deployBattleWallUnit(state, unitId, post.id, terrain)
  const unit = state.units.find(({ id }) => id === unitId)
  if (!unit || !battleUnitCanReceiveOrders(unit) || state.tick || state.result || !formationFits(state, point, terrain)) return false
  const zone = battleDeploymentZone(state.spec, unit.side)
  if (!deploymentZoneFits(zone, point, formationRadius(state, point, terrain))) return false
  if (formationsOverlap(state, unit, point, terrain)) return false
  const original = state.spec.units.find(({ id }) => id === unitId)
  if (!original) return false
  const routeState = unit.side === 'defender' ? friendlyDeploymentGates(state, original.position, point) : state
  const staysInZone = deploymentZoneFits(zone, original.position)
  const fits = (position: BattlePoint) => distance(position, original.position) <= EPSILON
    || ((!staysInZone || deploymentZoneFits(zone, position)) && formationFits(routeState, position, terrain))
  if (crossesWall(routeState, original.position, point) || !footprintLineFits(original.position, point, fits)) {
    const footprintTerrain = { costAt: (position: BattlePoint) => fits(position) ? battleTravelCost(routeState, position, terrain) : Infinity }
    if (!findBattleRoute(routeState, original.position, point, footprintTerrain, 0)) return false
  }
  unit.position = point
  delete unit.wallStationId
  state.pending = state.pending.filter((queued) => queued.unitId !== unitId)
  return true
}

// The garrison can pass through its own inner gates while setting up. Keep the
// outer perimeter sealed, and never change gate strength in the live battle.
function friendlyDeploymentGates(state: BattleState, from: BattlePoint, to: BattlePoint): BattleState {
  const siege = state.spec.siege
  if (siege?.walls?.length && insideBattleCourt(state, from)
    && insideBattleCourt(state, from, 'inner') !== insideBattleCourt(state, to, 'inner')) {
    const gateStrengths = { ...state.gateStrengths }
    for (const entry of siege.entries) {
      if (entry.kind === 'gate' && wallSegment(state, entry.wallId)?.layer === 'inner') gateStrengths[entry.id] = 0
    }
    return { ...state, gateStrengths }
  }
  return state
}

export function deployBattleWallUnit(state: BattleState, unitId: string, stationId: string, terrain?: BattleTerrain): boolean {
  const unit = state.units.find(({ id }) => id === unitId)
  const post = wallPosition(state, stationId)
  const original = state.spec.units.find(({ id }) => id === unitId)
  if (state.tick || state.result || !unit || !battleUnitCanReceiveOrders(unit) || unit.side !== 'defender' || unit.commander
    || !landUnitCanUseWall(battleUnitCombatKind(unit)) || !post || !original || !insideBattleCourt(state, post.access) || !wallSegmentClear(post.access, post.position, terrain)
    || state.units.some((other) => other !== unit && isPresent(other) && other.wallStationId === post.id)
    || !findBattleRoute(friendlyDeploymentGates(state, original.position, post.access), original.position, post.access, terrain)) return false
  unit.position = post.position
  unit.wallStationId = post.id
  unit.facing = direction(post.access, post.position)
  state.pending = state.pending.filter((queued) => queued.unitId !== unitId)
  return true
}

export function resetBattleDeployment(state: BattleState): void {
  if (state.tick || state.result) return
  state.units = state.spec.units.map((unit) => setupUnit(state.spec, unit))
  musterWallWatch(state)
  state.pending = []
  delete state.looseMounts
}

function reinforcementPosition(state: BattleState, unit: BattleUnit, placed: readonly BattleUnit[], terrain?: BattleTerrain): BattlePoint | undefined {
  const entry = unit.position
  if (!entry.every(Number.isFinite)) return undefined
  const surrounded = Boolean(state.spec.gate?.depth || state.spec.siege?.walls?.length)
  const compartment = surrounded ? [insideBattleCourt(state, entry), insideBattleCourt(state, entry, 'inner')] : undefined
  for (const point of nearbyBattlePoints(entry, 7)) {
    if (compartment && (insideBattleCourt(state, point) !== compartment[0] || insideBattleCourt(state, point, 'inner') !== compartment[1])) continue
    if (!formationFits(state, point, terrain) || formationsOverlap(state, unit, point, terrain)) continue
    const radius = formationRadius(state, point, terrain)
    if (placed.some((other) => distance(other.position, point) < radius + formationRadius(state, other.position, terrain) - EPSILON)) continue
    if (distance(entry, point) > EPSILON && (crossesWall(state, entry, point) || !footprintLineFits(entry, point, (sample) =>
      distance(entry, sample) <= 1.5 || Number.isFinite(battleTravelCost(state, sample, terrain))))) continue
    return point
  }
  return undefined
}

export function reinforcementResolved(state: BattleState, reinforcement: BattleReinforcement): boolean {
  return Boolean(state.arrivedReinforcements?.includes(reinforcement.armyId) || state.unavailableReinforcements?.includes(reinforcement.armyId))
}

export function arriveReinforcements(state: BattleState, terrain?: BattleTerrain): void {
  if (!state.spec.reinforcements?.length) return
  const arrivals = state.spec.reinforcements.filter((wave) => wave.arrivalTick <= state.tick && !reinforcementResolved(state, wave))
    .sort((a, b) => a.arrivalTick - b.arrivalTick || compareBattleIds({ id: a.armyId }, { id: b.armyId }))
  for (const wave of arrivals) {
    if (reinforcementResolved(state, wave)) continue
    const elapsed = state.tick - wave.arrivalTick
    const lastAttempt = elapsed >= REINFORCEMENT_RETRY_TICKS
    if (!lastAttempt && elapsed > 1 && elapsed % 5 !== 0) continue
    const waiting = wave.units.filter((unit) => unit.strength > 0 && !state.units.some(({ id }) => id === unit.id))
    const added: BattleUnit[] = []
    for (const candidate of waiting) {
      if (added.some(({ id }) => id === candidate.id)) continue
      const { faction, allied } = wave
      const unit = setupUnit(state.spec, { ...candidate, side: wave.side,
        ...(faction === undefined ? {} : { faction }), ...(allied === undefined ? {} : { allied }) })
      const point = reinforcementPosition(state, unit, added, terrain)
      if (point) added.push({ ...unit, position: point, reinforcementArmyId: wave.armyId })
    }
    if (added.length < waiting.length && !lastAttempt) continue
    if (added.length) {
      state.units.push(...added)
      const arrived = state.arrivedReinforcements ??= []
      arrived.push(wave.armyId)
      state.logs.push({ type: 'reinforcement-arrived', tick: state.tick, armyId: wave.armyId, side: wave.side,
        unitIds: added.map(({ id }) => id) })
    } else {
      const unavailable = state.unavailableReinforcements ??= []
      unavailable.push(wave.armyId)
    }
  }
}
