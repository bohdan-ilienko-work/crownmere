import { planArtilleryFire } from './battle-field-ai'
import {
  attackLayer, battleSiegeEntries, gateTarget, layerGates, layerSections, sectionPassage, siegeAttackStrength,
  siegeAttackTarget, wallPosition, wallSectionMidpoint, wallSegment,
} from './battle-fortifications'
import type {
  BattlePoint, BattleSiegeEntry, BattleState, BattleTerrain, BattleUnit, BattleWallLayer, BattleWallSection,
  QueuedOrder,
} from './battle-model'
import { movementSpeed } from './battle-movement'
import {
  add, battleGateStrength, battlePathCost, battleWallProjection, battleWallSectionStrength, compareBattleIds,
  direction, distance, dot, insideBattleCourt, scale, subtract, tangent,
} from './battle-navigation'
import { prepareOrder } from './battle-orders'
import { nearbyBattlePoints } from './battle-placement'
import { CLASH_TICKS, COURTYARD_RADIUS, MELEE_RANGE, TICKS_PER_SECOND } from './battle-rules'
import { rankBombardment, siegeEngine } from './battle-siege-ai'
import { assaultTraffic, assessSiege, siegeVolley } from './battle-siege-assessment'
import { bestAssaultPassage, hasBreach, passLayerGate } from './battle-siege-passage'
import { freeSiegeSlot } from './battle-siege-position'
import { landUnitIsLobArtillery, landUnitIsRangedSiege, siegeWeaponProfile } from './battle-siege-weapons'
import { attackRange, battleUnitAttackRange, canHitGate, closestTarget, gateRange, inRange } from './battle-targeting'
import {
  battleUnitCombatKind, battleUnitIsMounted, HOLD, isCombatant, isPresent, landUnitCanAttackGate,
  landUnitCanAttackWallSection, landUnitCanClimb, landUnitCanFight,
} from './battle-units'

function engineOrder(state: BattleState, unit: BattleUnit, gates: readonly BattleSiegeEntry[], sections: readonly BattleWallSection[],
  terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null {
  const { force, seen } = assessSiege(state, unit.side, terrain)
  const assigned = assaultTraffic(force, unit, planned, true)
  const reload = siegeWeaponProfile(unit.kind)?.reloadTicks ?? CLASH_TICKS
  const targets = rankBombardment(state, unit, gates, sections, seen, assigned, movementSpeed(state, unit),
    gateRange(state, unit), reload / TICKS_PER_SECOND, ({ order }) => {
      const target = order.type === 'gate' ? gateTarget(state, order.gateId) : siegeAttackTarget(state, order)
      return !!target && canHitGate(state, unit, unit.position, target, terrain)
    })
  for (const { order } of targets.slice(0, 5)) {
    const command = prepareOrder(state, unit, order, terrain)
    if (command) return command
  }
  return null
}

export function artillerySiegeOrder(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  const gate = state.spec.gate
  if (!gate) return null
  const { force, seen } = assessSiege(state, unit.side, terrain)
  const layer = attackLayer(state, unit.position)
  const layered = Boolean(state.spec.siege?.walls?.length)
  const gates = !layer ? [] : layered ? layerGates(state, layer) : battleSiegeEntries(state).filter(({ kind }) => kind === 'gate')
  const sections = layer ? layerSections(state, layer) : []
  const open = !layer || (!layered && !state.gateStrength) || gates.some(({ id }) => !battleGateStrength(state, id))
    || sections.some(({ id }) => !battleWallSectionStrength(state, id))
  const defender = unit.side === 'defender'
  const volley = state.tick % TICKS_PER_SECOND === 1
  const assigned = new Map<string, number>()
  const destinations: BattlePoint[] = []
  for (const ally of force) {
    if (ally === unit) continue
    const { order, destination } = planned.find(({ unitId }) => unitId === ally.id) ?? ally
    if (destination) destinations.push(destination)
    if (landUnitIsLobArtillery(ally.kind) && order.type === 'attack') assigned.set(order.targetId, (assigned.get(order.targetId) ?? 0) + 1)
  }
  const tactical = planArtilleryFire(state, unit, terrain, {
    friends: force, enemies: seen, assigned, destinations,
    melee: MELEE_RANGE, reach: battleUnitAttackRange(state, unit),
    ready: (position, enemy) => inRange(state, { ...unit, position }, enemy, terrain),
    prepare: (order) => order.type === 'move' && attackLayer(state, order.to) !== layer ? null : prepareOrder(state, unit, order, terrain),
    allowAdvance: false,
    retreatOnly: !volley || !defender && !open,
  })
  if (tactical || defender || !volley) return tactical
  if (unit.order.type === 'move' && unit.path.length && (unit.blockedTicks ?? 0) < TICKS_PER_SECOND) return null
  if (unit.order.type === 'attack' && open && closestTarget(state, unit, terrain)) return null
  if (unit.order.type === 'gate' && battleGateStrength(state, unit.order.gateId) > 0
    || (unit.order.type === 'wall-section' || unit.order.type === 'siege-tower') && siegeAttackStrength(state, unit.order) > 0) return null
  if (!open) return engineOrder(state, unit, gates, sections, terrain, planned)
    ?? (!layered && state.gateStrength > 0 ? prepareOrder(state, unit, { type: 'gate' }, terrain) : null)
  if (layer === 'outer' && state.spec.siege?.walls?.some((wall) => wall.layer === 'inner')) {
    return engineOrder(state, unit, layerGates(state, 'inner'), layerSections(state, 'inner'), terrain, planned)
  }
  return null
}

function screenSiegeTrain(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null | undefined {
  if (siegeEngine(unit) || attackRange(unit) > MELEE_RANGE) return
  const { force, seen } = assessSiege(state, unit.side, terrain)
  const machines = force.filter((ally) => siegeEngine(ally) && attackLayer(state, ally.position) === layer)
  if (!machines.length) return
  const contacts = seen.filter((enemy) => !enemy.wallStationId && !enemy.wallTraversal
    && distance(unit.position, enemy.position) <= 56 && attackLayer(state, enemy.position) === layer
    && machines.some((engine) => distance(engine.position, enemy.position) < (battleUnitIsMounted(enemy) ? 42 : 30)))
    .sort((a, b) => distance(unit.position, a.position) - distance(unit.position, b.position) || compareBattleIds(a, b))
  for (const enemy of contacts) {
    if (unit.order.type === 'attack' && unit.order.targetId === enemy.id) return null
    const supports = force.filter((ally) => {
      const order = planned.find(({ unitId }) => unitId === ally.id)?.order ?? ally.order
      return order.type === 'attack' && order.targetId === enemy.id && attackRange(ally) === MELEE_RANGE
    })
    if (supports.length >= 2 && !inRange(state, unit, enemy, terrain)) continue
    const command = prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
    if (command && battlePathCost(state, unit.position, command.path, terrain) < 70) return command
  }
}

// Wait to either side of the projected breach. Keep the centreline free
// for the ram and the first assault wave; later waves use deeper positions.
function stageAssault(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, entry: BattleSiegeEntry,
  terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null {
  const inward = direction(entry.outside, entry.inside)
  const across = tangent(inward)
  const relative = subtract(unit.position, entry.position)
  const lateral = dot(relative, across)
  const depth = -dot(relative, inward)
  const bow = attackRange(unit) > MELEE_RANGE
  const row = battleUnitIsMounted(unit) ? 53 : bow ? 35 : 21
  const clear = Math.abs(lateral) >= 10 && Math.abs(lateral) < 72 && depth >= row - 6 && depth < row + 24
  if (clear || unit.order.type === 'move' && unit.path.length) return null
  const flank = lateral < 0 ? -1 : 1
  const file = Math.min(5, Math.max(0, Math.round((Math.abs(lateral) - 13) / 11)))
  for (const rank of [0, 1, 2]) {
    const base = add(entry.position, scale(inward, -row - rank * 12))
    for (const shift of [0, 1, -1, 2, -2, 3]) {
      if (file + shift < 0) continue
      const to = add(base, scale(across, flank * (13 + (file + shift) * 11)))
      if (distance(unit.position, to) < 6 || insideBattleCourt(state, to, layer)
        || !freeSiegeSlot(state, unit, to, terrain, planned, 9)) continue
      const command = prepareOrder(state, unit, { type: 'move', to }, terrain)
      if (command && battlePathCost(state, unit.position, command.path, terrain) < distance(unit.position, to) * 1.65 + 14)
        return { ...command, groupMove: true }
      break
    }
  }
  return null
}

function assaultWaveOrder(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, gates: BattleSiegeEntry[],
  openings: BattleSiegeEntry[], terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null | undefined {
  const { force } = assessSiege(state, unit.side, terrain)
  const traffic = assaultTraffic(force, unit, planned)
  const nearest = gates[0]
  const lane = gates.find((gate) => battleGateStrength(state, gate.id) && (traffic.get(gate.id) ?? 0) < 2
    && distance(gate.outside, unit.position) <= distance(nearest.outside, unit.position) + 65)
  const machines = force.filter((ally) => siegeEngine(ally) && attackLayer(state, ally.position) === layer)
  const bow = attackRange(unit) > MELEE_RANGE
  const support = bow && force.some((ally) => isCombatant(ally) && attackRange(ally) === MELEE_RANGE
    && attackLayer(state, ally.position) === layer)
  // Prefer specialized equipment. Release the vanguard if the train falls
  // behind or stalls; a cautious commander gives his crews more time.
  const style = state.spec.aiTemperaments?.attacker
  const patience = style === 'aggressive' ? 32 : style === 'cautious' ? 58 : 45
  const wait = state.tick < patience * TICKS_PER_SECOND && machines.some((engine) =>
    distance(engine.position, nearest.position) <= 170 && (engine.blockedTicks ?? 0) < 2 * TICKS_PER_SECOND)
  if (lane && !wait && !support && !openings.length) {
    for (const gate of [lane, ...gates.filter((gate) => gate !== lane && (traffic.get(gate.id) ?? 0) < 2)]) {
      const command = prepareOrder(state, unit, { type: 'gate', gateId: gate.id }, terrain)
      if (command) return command
    }
    return // No gate can be reached. Try the remaining siege options, including ladders.
  }
  const aimed = machines.find((ally) => ally.order.type === 'wall-section' && distance(ally.position, unit.position) <= 68)
  const section = aimed && state.spec.siege?.sections?.find(({ id }) => aimed.order.type === 'wall-section' && id === aimed.order.sectionId)
  const rally = section ? sectionPassage(state, section) : [...openings, nearest]
    .sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position))[0]
  return stageAssault(state, unit, layer, rally, terrain, planned)
}

export function siegeSupportOrder(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null | undefined {
  const siege = state.spec.siege
  if (!siege || unit.commander) return
  if (unit.side === 'defender') {
    if (state.courtyardTicks) return
    if (attackRange(unit) > MELEE_RANGE && state.tick % TICKS_PER_SECOND === 1)
      return siegeVolley(state, unit, assessSiege(state, unit.side, terrain).seen, terrain)
    return
  }
  if (state.tick % TICKS_PER_SECOND !== 1) return
  const layer = attackLayer(state, unit.position)
  const { seen } = assessSiege(state, unit.side, terrain)
  const bow = unit.kind === 'B' || unit.kind === 'RB'
  const gates = layer === 'outer' && !siege.walls?.length ? siege.entries.filter((entry) => entry.kind === 'gate')
    : layer ? layerGates(state, layer) : []
  const sections = layer ? layerSections(state, layer) : []
  const open = !layer || gates.some(({ id }) => !battleGateStrength(state, id))
    || sections.some(({ id }) => !battleWallSectionStrength(state, id))
  if (bow || unit.kind === 'BAL' && open) {
    const volley = siegeVolley(state, unit, seen, terrain)
    if (volley !== undefined) return volley
  }
  if (siegeEngine(unit) && !open && unit.order.type === 'hold') {
    const order = engineOrder(state, unit, gates, sections, terrain, planned)
    if (order) return order
  }
  if (!layer) return
  const screen = screenSiegeTrain(state, unit, layer, terrain, planned)
  if (screen !== undefined) return screen
  if (open) return
  const mark = unit.order.type === 'attack' ? unit.order.targetId : undefined
  if (bow && mark && unit.path.length && seen.some((enemy) => enemy.wallStationId && enemy.id === mark)) return null
  if (bow && !unit.path.length) {
    const exposed = seen.filter((other) => other.wallStationId
      && (wallSegment(state, wallPosition(state, other.wallStationId)?.wallId)?.layer ?? 'outer') === layer)
      .sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position) || compareBattleIds(a, b))
    for (const target of exposed.slice(0, 2)) {
      const suppress = prepareOrder(state, unit, { type: 'attack', targetId: target.id }, terrain)
      if (suppress && battlePathCost(state, unit.position, suppress.path, terrain) <= 145) return suppress
    }
  }
  if (!siege.walls?.length && gates.length && !siegeEngine(unit) && unit.order.type !== 'gate') {
    const flank = assaultFlankOrder(state, unit, terrain)
    if (flank) return flank
    gates.sort((a, b) => distance(a.outside, unit.position) - distance(b.outside, unit.position) || compareBattleIds(a, b))
    return assaultWaveOrder(state, unit, layer, gates, [], terrain, planned)
  }
}

export function assaultFlankOrder(state: BattleState, unit: BattleUnit, terrain?: BattleTerrain): QueuedOrder | null {
  if (state.tick !== 1 || !state.spec.siege || !landUnitCanClimb(battleUnitCombatKind(unit))) return null
  const force = state.units.filter((ally) => ally.side === 'attacker' && !ally.commander && isPresent(ally))
  if (force.length < 6 || !force.some(({ kind }) => kind === 'RAM' || landUnitIsRangedSiege(kind))) return null
  const flank = force.filter(({ kind }) => kind === 'M' || kind === 'L' || kind === 'P' || kind === 'H').sort(compareBattleIds)[0]
  if (unit !== flank) return null
  const gate = state.spec.gate!
  const entries = state.spec.siege.entries.filter((entry) => entry.kind === 'ladder' && entry.wall !== 'front')
    .sort((a, b) => distance(a.outside, unit.position) - distance(b.outside, unit.position) || compareBattleIds(a, b))
  for (const entry of entries.slice(0, 3)) {
    const command = prepareOrder(state, unit, { type: 'climb', entryId: entry.id }, terrain)
    if (command && battlePathCost(state, unit.position, command.path, terrain) <= distance(unit.position, gate.position) + 60) return command
  }
  return null
}

function bombardWall(state: BattleState, unit: BattleUnit, sections: readonly BattleWallSection[], terrain?: BattleTerrain): QueuedOrder | null {
  const candidates = sections.filter(({ id }) => battleWallSectionStrength(state, id) > 0).sort((a, b) =>
    distance(unit.position, wallSectionMidpoint(a)) - distance(unit.position, wallSectionMidpoint(b)) || compareBattleIds(a, b))
  for (const section of candidates.slice(0, 4)) {
    const command = prepareOrder(state, unit, { type: 'wall-section', sectionId: section.id }, terrain)
    if (command) return command
  }
  return null
}

function climbFlank(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, forced: boolean, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  if (!landUnitCanClimb(battleUnitCombatKind(unit)) || attackRange(unit) > MELEE_RANGE) return null
  const ladders = (state.ladders ?? []).filter(({ entry }) => wallSegment(state, entry.wallId)?.layer === layer)
    .sort((a, b) => distance(a.entry.outside, unit.position) - distance(b.entry.outside, unit.position))
  for (const ladder of ladders) {
    if (ladder.progress < ladder.required || !forced && distance(ladder.entry.outside, unit.position) > 66) continue
    const waiting = state.units.filter((ally) => {
      if (ally.side !== unit.side || !isPresent(ally)) return false
      const order = planned.find(({ unitId }) => unitId === ally.id)?.order ?? ally.order
      return order.type === 'climb' && order.entryId === ladder.id
    })
    if (waiting.length >= 2) continue
    const order = prepareOrder(state, unit, { type: 'climb', entryId: ladder.id }, terrain)
    if (order) return order
  }
  if (Math.floor((state.tick - 1) / TICKS_PER_SECOND) % 5 !== 0 || ladders.some(({ progress, required }) => progress < required)) return null
  const formation = state.units.filter((ally) => ally.side === 'attacker' && !ally.commander && isPresent(ally) && attackLayer(state, ally.position) === layer)
  const volunteersNeeded = state.spec.aiTemperaments?.attacker === 'aggressive' ? 4 : 6
  if (!forced && formation.length < volunteersNeeded) return null
  const lead = formation.filter(({ kind }) => kind === 'ENG' || kind === 'L' || kind === 'P' || kind === 'H')
    .sort((a, b) => Number(b.kind === 'ENG') - Number(a.kind === 'ENG') || compareBattleIds(a, b))[0]
  if (lead !== unit) return null
  const nearby = state.spec.siege!.walls!.filter((wall) => wall.layer === layer)
    .map((wall) => ({ wall, ...battleWallProjection(wall, unit.position) }))
    .sort((a, b) => distance(a.position, unit.position) - distance(b.position, unit.position) || compareBattleIds(a.wall, b.wall))
  for (const { wall, along, length } of nearby.slice(0, 3)) {
    if (length < 16) continue
    const axis = direction(wall.from, wall.to)
    for (const offset of [Math.max(8, Math.min(length - 8, along)), length * 0.40, length * 0.65]) {
      const order = prepareOrder(state, unit, { type: 'deploy-ladder', to: add(wall.from, scale(axis, offset)) }, terrain)
      if (order && (forced || battlePathCost(state, unit.position, order.path, terrain) < 70)) return order
    }
  }
  return null
}

export function layeredAssaultOrder(state: BattleState, unit: BattleUnit, layer: BattleWallLayer, terrain: BattleTerrain | undefined,
  planned: readonly QueuedOrder[]): QueuedOrder | null {
  if (unit.order.type === 'wall-section' || unit.order.type === 'siege-tower'
    || unit.order.type === 'move' && unit.path.length && (siegeEngine(unit)
      || insideBattleCourt(state, unit.order.to, layer) || !hasBreach(state))) return null
  const gateOrder = unit.order.type === 'gate' ? unit.order : undefined
  const attackingGate = gateOrder && gateTarget(state, gateOrder.gateId)
  const anyBreachedSection = state.spec.siege?.sections?.some(({ id }) => !battleWallSectionStrength(state, id))
  if (gateOrder && (!anyBreachedSection || !landUnitCanClimb(battleUnitCombatKind(unit)) || !unit.path.length || !attackingGate
    || distance(unit.position, attackingGate.position) <= 11 || battleGateStrength(state, attackingGate.id) <= 24)) return null
  const broadAssault = anyBreachedSection && state.spec.units.filter(({ side }) => side === 'attacker').length >= 12
  const rank = broadAssault ? state.units.indexOf(unit) % 4 : 0
  const interval = (gateOrder ? 2 : 1) * TICKS_PER_SECOND
  if (state.tick % interval !== 1 + rank * 5) return null
  const enemy = isCombatant(unit) ? closestTarget(state, unit, terrain) : undefined
  if (gateOrder && enemy && distance(enemy.position, unit.position) <= MELEE_RANGE) return null
  if (enemy && (attackRange(unit) > MELEE_RANGE && unit.kind !== 'BAL' || distance(enemy.position, unit.position) <= MELEE_RANGE
    || unit.order.type === 'attack')) return unit.order.type === 'attack' && unit.order.targetId === enemy.id
    ? null : prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
  const gates = layerGates(state, layer).sort((a, b) => distance(unit.position, a.outside) - distance(unit.position, b.outside) || compareBattleIds(a, b))
  const sections = layerSections(state, layer)
  const opened = sections.filter(({ id }) => !battleWallSectionStrength(state, id))
    .map((section) => sectionPassage(state, section))
  const openGates = gates.filter(({ id }) => !battleGateStrength(state, id))
  if (gateOrder) {
    if (!opened.length) return null
    const alternate = bestAssaultPassage(state, unit, layer, openGates, opened, terrain, planned, 56)
    if (!alternate) return null
    const crossing = alternate.path.findIndex((point) => insideBattleCourt(state, point, layer))
    const toOpening = battlePathCost(state, unit.position, alternate.path.slice(0, crossing + 1), terrain)
    const toGate = battlePathCost(state, unit.position, unit.path, terrain)
    return crossing >= 0 && toOpening <= toGate + 20 ? alternate : null
  }
  if (opened.length || openGates.length > 1 || openGates.length && state.spec.units.length >= 16) {
    const pass = bestAssaultPassage(state, unit, layer, openGates, opened, terrain, planned)
    if (pass) return pass
  } else for (const entry of openGates) {
    const pass = passLayerGate(state, unit, entry, terrain, planned)
    if (pass) return pass
  }
  if (state.spec.aiTemperaments?.attacker !== 'cautious') {
    const flank = climbFlank(state, unit, layer, false, terrain, planned)
    if (flank) return flank
  }
  if (unit.kind === 'BAL' && sections.length) {
    const order = bombardWall(state, unit, sections, terrain)
    if (order) return order
  }
  if (!siegeEngine(unit) && gates.length) {
    const wave = assaultWaveOrder(state, unit, layer, gates, [...openGates, ...opened], terrain, planned)
    if (wave !== undefined) return wave
  }
  if (landUnitCanAttackGate(battleUnitCombatKind(unit))) for (const gate of gates) {
    const order = prepareOrder(state, unit, { type: 'gate', gateId: gate.id }, terrain)
    if (order) return order
  }
  if (unit.kind !== 'BAL' && landUnitCanAttackWallSection(unit.kind) && sections.length) {
    const order = bombardWall(state, unit, sections, terrain)
    if (order) return order
  }
  return climbFlank(state, unit, layer, true, terrain, planned)
}

export function secureLayerCourt(state: BattleState, unit: BattleUnit, terrain: BattleTerrain | undefined, planned: readonly QueuedOrder[]): QueuedOrder | null {
  if (!landUnitCanFight(unit.kind) || unit.order.type === 'gate' || state.tick % TICKS_PER_SECOND !== 1) return null
  const center = state.spec.gate!.courtyard
  const layer = insideBattleCourt(state, center, 'inner') ? 'inner' : 'outer'
  const onObjective = (point: BattlePoint) => distance(point, center) <= COURTYARD_RADIUS && insideBattleCourt(state, point, layer)
  if (unit.order.type === 'move' && unit.path.length && unit.destination && onObjective(unit.destination)) return null
  if (onObjective(unit.position)) return unit.order.type === 'hold' ? null : prepareOrder(state, unit, HOLD, terrain)
  const enemy = closestTarget(state, unit, terrain)
  if (enemy && distance(enemy.position, unit.position) <= MELEE_RANGE) return unit.order.type === 'attack' && unit.order.targetId === enemy.id
    ? null : prepareOrder(state, unit, { type: 'attack', targetId: enemy.id }, terrain)
  for (const to of nearbyBattlePoints(center, 8)) {
    if (distance(to, center) > COURTYARD_RADIUS) break
    if (!onObjective(to) || !freeSiegeSlot(state, unit, to, terrain, planned)) continue
    const command = prepareOrder(state, unit, { type: 'move', to }, terrain)
    if (command) return { ...command, groupMove: true }
  }
  return null
}
