import { spendWedgeCharge } from './battle-charge'
import {
  addClashDamage, arrowPowerAtRange, classBonus, combatReadiness, creditClashLosses, emptyImpact, meleeAttack,
  parapetDamage, volleyDamage,
} from './battle-damage'
import type { ClashImpact } from './battle-damage'
import { nearStructure } from './battle-engineering'
import { recordBattleLoss } from './battle-fallen'
import {
  cancelLadderWork, gateTarget, siegeAttackStrength, siegeAttackTarget, structureAim, wallHeight,
  wallPosition, wallSectionMidpoint, wallSegment,
} from './battle-fortifications'
import type { GateTarget } from './battle-fortifications'
import type {
  ArtilleryImpact, BattleEvent, BattleMountGroup, BattlePoint, BattleState, BattleTerrain, BattleUnit,
  SiegeAttackOrder, StructureAttackOrder,
} from './battle-model'
import { localMoralePressure, loseMorale, routIfShaken, witnessDefeat } from './battle-morale'
import { addMountGroup, setMountedFigures } from './battle-mounts'
import {
  BATTLE_FRONT_GATE, battleGateStrength, battleWallSectionStrength, compareBattleIds, distance, dot, subtract,
} from './battle-navigation'
import { CLASH_TICKS, EPSILON, MELEE_RANGE, TICKS_PER_SECOND, WALL_CREST } from './battle-rules'
import {
  landUnitIsHeavyEngine, landUnitIsLobArtillery, landUnitIsRangedSiege, siegeStrike, siegeWeaponProfile,
} from './battle-siege-weapons'
import type { LobArtilleryKind } from './battle-siege-weapons'
import {
  attackRange, battleUnitElevation, breachContact, canHitGate, daggerTarget, groundElevation, hasLineOfSight,
  inRangeFromPosition, looseMountGroup, targetInRange, unitSightPoint,
} from './battle-targeting'
import {
  BATTLE_COMMANDER_GUARD, battleUnitCanUseWedge, battleUnitCombatKind, battleUnitFigureCount,
  battleUnitFigureLimit, battleUnitFootCohort, battleUnitIsMounted, battleUnitMountedFigures,
  battleUnitSpacing, hold, isCombatant, isPresent, LAND_UNITS, landUnitCanFight,
} from './battle-units'
import { clearCollapsedWall, resolveLanding } from './battle-wall-traversal'
import { landWeatherModifiers } from './battle-weather'
import { unitExperience } from './unit-experience'

const WOODLAND_REVEAL_TICKS = 5 * TICKS_PER_SECOND

// Only the outward face of an intact parapet shields its watch. A shot
// from the courtyard or an adjacent higher rampart bypasses the cover.
function parapetCover(state: BattleState, target: BattleUnit, source: BattleUnit): number {
  const post = wallPosition(state, target.wallStationId)
  const wall = wallSegment(state, post?.wallId)
  if (!wall || dot(subtract(source.position, wall.from), wall.inward) >= 0) return 1
  const material = state.spec.settlement?.fortifications?.layers?.find(r => r.id === wall.layer)?.material
  return material === 'stone' ? 0.53 : material === 'timber' ? 0.61 : 0.7
}

function holdsPassage(state: BattleState, target: BattleUnit, source: BattleUnit): boolean {
  const siege = state.spec.siege
  if (!siege?.walls?.length || target.side !== 'defender' || target.wallStationId || target.wallTraversal
    || battleUnitSpacing(target) === 'loose' || battleUnitIsMounted(target) || attackRange(target) > MELEE_RANGE) return false
  const atLip = (position: BattlePoint, wallId?: string) => {
    if (distance(position, target.position) > 13 || distance(position, source.position) > 10) return false
    const normal = wallSegment(state, wallId)?.inward
    return normal && dot(subtract(target.position, position), normal) > 0
      && dot(subtract(target.position, source.position), normal) > 1
  }
  return siege.entries.some(e => e.kind === 'gate' && !battleGateStrength(state, e.id) && atLip(e.position, e.wallId))
    || !!siege.sections?.some(s => !battleWallSectionStrength(state, s.id) && atLip(wallSectionMidpoint(s), s.wallId))
}

function recordArtilleryShot(state: BattleState, unit: BattleUnit, kind: LobArtilleryKind, targetId: string,
  targetType: Extract<BattleEvent, { type: 'artillery-shot' }>['targetType'], to: BattlePoint, toElevation: number,
  terrain?: BattleTerrain): number | undefined {
  const { arcHeight, launchHeight, reloadTicks } = siegeWeaponProfile(kind)
  const flightSeconds = Math.max(0.4, Math.min(1.45, distance(unit.position, to) * 0.0095))
  const impactTick = state.artilleryFlightFrom === undefined ? undefined : state.tick + Math.ceil(flightSeconds * TICKS_PER_SECOND)
  unit.nextArtilleryShotTick = state.tick + reloadTicks
  state.logs.push({ type: 'artillery-shot', tick: state.tick, unitId: unit.id, kind, from: unit.position, to,
    fromElevation: battleUnitElevation(state, unit, terrain) + launchHeight, toElevation, arcHeight, targetId, targetType,
    ...(impactTick === undefined ? {} : { impactTick }) })
  return impactTick
}

function recordRangedShot(state: BattleState, unit: BattleUnit, targetId: string, to: BattlePoint, toElevation: number,
  terrain?: BattleTerrain): void {
  const projectile = unit.kind === 'BAL' ? 'bolt' : unit.kind === 'B' || unit.kind === 'RB' ? 'arrow' : undefined
  if (!projectile) return
  state.logs.push({ type: 'ranged-shot', tick: state.tick, unitId: unit.id, targetId, projectile,
    from: unitSightPoint(state, unit), to, fromElevation: battleUnitElevation(state, unit, terrain) + 1.1, toElevation })
}

export function artilleryReady(state: BattleState, unit: BattleUnit): boolean {
  return landUnitIsLobArtillery(unit.kind) && isPresent(unit) && (unit.nextArtilleryShotTick ?? CLASH_TICKS) <= state.tick
    && unit.order.type !== 'move' && unit.order.type !== 'back'
}

function addStoneDamage(state: BattleState, impacts: Map<BattleUnit, ClashImpact>, mountDamage: Map<BattleMountGroup, number>,
  flight: Exclude<ArtilleryImpact, { order: StructureAttackOrder }>, terrain?: BattleTerrain): void {
  const weapon = siegeWeaponProfile(flight.kind)
  const source = state.trackCombatStats && flight.unitId ? state.units.find(({ id }) => id === flight.unitId) : undefined
  for (const victim of state.units) {
    if (victim.side === flight.side || !isPresent(victim)) continue
    const foot = battleUnitFootCohort(victim)
    const exposed = foot && distance(foot.position, flight.position) < distance(unitSightPoint(state, victim), flight.position) ? foot : victim
    const gap = distance(unitSightPoint(state, exposed), flight.position)
    if (gap >= weapon.splashRadius || Math.abs(battleUnitElevation(state, exposed, terrain) - flight.height) > 3) continue
    const direct = victim.id === flight.targetId && gap <= 3
    if (!direct && !hasLineOfSight(state, flight.position, exposed.position, terrain)) continue
    const fraction = direct ? 1 : weapon.splashDamageMultiplier * (1 - 0.65 * gap / weapon.splashRadius)
    const defense = exposed.commander ? BATTLE_COMMANDER_GUARD.defense : LAND_UNITS[battleUnitCombatKind(exposed)].defense
    const earthwork = nearStructure(state, exposed.position, 'earthwork', exposed.side) ? 0.65 : 1
    const spacing = battleUnitSpacing(exposed) === 'loose' ? weapon.looseDamageMultiplier : 1
    const damage = Math.floor((flight.damage * fraction - defense) * earthwork * spacing)
    if (!direct && damage <= 0) continue
    const total = impacts.get(victim) ?? emptyImpact()
    const applied = Math.max(1, damage)
    addClashDamage(state, total, applied, source)
    if (exposed === foot) total.footDamage = (total.footDamage ?? 0) + applied
    total.ambush ||= flight.ambush
    total.interruptsLadder ||= direct
    impacts.set(victim, total)
  }
  for (const group of state.looseMounts ?? []) {
    if (!group.count || group.side === flight.side) continue
    const gap = distance(group.position, flight.position)
    const direct = group.id === flight.targetId && gap <= 3
    if (gap >= weapon.splashRadius || Math.abs(groundElevation(group.position, terrain) - flight.height) > 3
      || !direct && !hasLineOfSight(state, flight.position, group.position, terrain)) continue
    const scale = direct ? 1 : weapon.splashDamageMultiplier * (1 - 0.65 * gap / weapon.splashRadius)
    const damage = Math.floor(flight.damage * scale - LAND_UNITS.R.defense)
    if (damage > 0) mountDamage.set(group, (mountDamage.get(group) ?? 0) + damage)
  }
}

export function clash(state: BattleState, terrain: BattleTerrain | undefined, artilleryOnly?: readonly BattleUnit[]): void {
  const impacts = new Map<BattleUnit, ClashImpact>()
  const mountDamage = new Map<BattleMountGroup, number>()
  const falloff = state.spec.rangedRules === 'falloff'
  const firedFromCover = new Set<BattleUnit>()
  const gateDamage = new Map<string, number>()
  const siegeDamage = new Map<string, { order: SiegeAttackOrder; target: GateTarget; damage: number }>()
  const landings = new Map<BattleUnit, BattleUnit>()
  const addStructureDamage = (order: StructureAttackOrder, target: GateTarget, damage: number) => {
    if (order.type === 'gate') {
      gateDamage.set(target.id, (gateDamage.get(target.id) ?? 0) + damage)
      return
    }
    const key = `${order.type}:${target.id}`
    const impact = siegeDamage.get(key)
    if (impact) impact.damage += damage
    else siegeDamage.set(key, { order, target, damage })
  }
  const strikeStructure = (unit: BattleUnit, artillery: LobArtilleryKind | undefined,
    order: StructureAttackOrder, target: GateTarget, damage: number) => {
    const aim = structureAim(unit.position, target)
    const elevation = groundElevation(aim, terrain) + (target.strikeHeight ?? 1.3)
    if (artillery) {
      const tick = recordArtilleryShot(state, unit, artillery, target.id, order.type, aim, elevation, terrain)
      if (tick !== undefined) {
        (state.artilleryFlights ??= []).push({ tick, order, damage })
        return
      }
    } else recordRangedShot(state, unit, target.id, aim, elevation, terrain)
    addStructureDamage(order, target, damage)
  }
  if (state.artilleryFlights?.some(({ tick }) => tick <= state.tick)) {
    state.artilleryFlights = state.artilleryFlights.filter((flight) => {
      if (flight.tick > state.tick) return true
      if ('order' in flight) {
        const { order } = flight
        const target = order.type === 'gate' ? gateTarget(state, order.gateId) : siegeAttackTarget(state, order)
        const strength = order.type === 'gate' ? battleGateStrength(state, order.gateId) : siegeAttackStrength(state, order)
        if (target && strength > 0) addStructureDamage(order, target, flight.damage)
      } else addStoneDamage(state, impacts, mountDamage, flight, terrain)
      return false
    })
    if (!state.artilleryFlights.length) delete state.artilleryFlights
  }
  for (const climber of artilleryOnly ? [] : state.units) {
    const guardId = climber.wallTraversal?.contestedBy
    if (!guardId || !isPresent(climber)) continue
    const guard = state.units.find((unit) => unit.id === guardId && isPresent(unit) && unit.wallStationId && !unit.wallTraversal)
    if (guard) {
      landings.set(climber, guard)
      landings.set(guard, climber)
    }
  }
  const fighters = (artilleryOnly ?? state.units).flatMap(parent => {
    const foot = battleUnitFootCohort(parent)
    if (!foot) return [{ unit: parent, parent, share: 1 }]
    const mountedShare = battleUnitMountedFigures(parent) / battleUnitFigureCount(parent)
    return [{ unit: { ...parent, footPosition: undefined }, parent, share: mountedShare }, { unit: foot, parent, share: 1 - mountedShare }]
  })
  for (const { unit, parent, share } of fighters) {
    if (!isPresent(unit)) continue
    const artillery = landUnitIsLobArtillery(unit.kind) ? unit.kind : undefined
    if (artillery && !artilleryReady(state, unit)) continue
    const opponent = landings.get(unit)
    if (opponent) {
      const total = impacts.get(opponent) ?? emptyImpact()
      addClashDamage(state, total, parapetDamage(unit, opponent), unit)
      total.contact = true
      total.interruptsLadder = true
      impacts.set(opponent, total)
      continue
    }
    if (unit.wallTraversal && (unit.kind === 'B' || unit.kind === 'RB'
      || unit.wallTraversal.direction === 'assault' && unit.wallTraversal.ticks <= WALL_CREST)) continue
    const dagger = daggerTarget(state, unit, terrain)
    const breach = unit.order.type === 'gate' || unit.order.type === 'move' && unit.groupMove ? dagger ?? breachContact(state, unit, terrain) : undefined
    if (unit.order.type === 'gate' && !breach) {
      const gate = gateTarget(state, unit.order.gateId)
      if (gate && battleGateStrength(state, gate.id) > 0 && canHitGate(state, unit, unit.position, gate, terrain)) {
        strikeStructure(unit, artillery, unit.order, gate, siegeStrike(unit.kind, true))
      }
      continue
    }
    if (unit.order.type === 'wall-section' || unit.order.type === 'siege-tower') {
      const { order } = unit
      const target = siegeAttackTarget(state, order)
      if (target && siegeAttackStrength(state, order) > 0 && canHitGate(state, unit, unit.position, target, terrain)) {
        const damage = order.type === 'siege-tower' ? siegeWeaponProfile(unit.kind)?.towerDamage ?? siegeStrike(unit.kind, false)
          : siegeStrike(unit.kind, false)
        strikeStructure(unit, artillery, order, target, damage)
      }
      continue
    }
    if (!isCombatant(unit) || unit.order.type === 'move' && !breach || unit.order.type === 'back' || unit.order.type === 'build' || unit.order.type === 'deploy-ladder'
      || (unit.order.type === 'climb' || unit.order.type === 'wall') && !unit.wallTraversal) continue
    const trackedTarget = dagger ?? breach ?? targetInRange(state, unit, terrain)
    if (!trackedTarget) continue
    const footTarget = battleUnitFootCohort(trackedTarget)
    const range = dagger ? MELEE_RANGE : undefined
    const target = footTarget && inRangeFromPosition(state, unit, footTarget, terrain, range)
      && (distance(unit.position, footTarget.position) < distance(unit.position, trackedTarget.position)
        || !inRangeFromPosition(state, unit, trackedTarget, terrain, range)) ? footTarget : trackedTarget
    const herd = looseMountGroup(state, target.id)
    const weapon = artillery ? siegeWeaponProfile(artillery) : undefined
    const rear = !weapon && dot(target.facing, subtract(unit.position, target.position)) < -EPSILON
    const ranged = !dagger && attackRange(unit) > MELEE_RANGE
    const kind = battleUnitCombatKind(unit)
    const arrow = falloff && ranged && (kind === 'B' || kind === 'RB')
    const targetKind = battleUnitCombatKind(target)
    const wedgeImpact = !ranged && unit.formation === 'wedge' && battleUnitCanUseWedge(unit) && !herd
      && spendWedgeCharge(state, parent, target, terrain)
    const base = ranged ? LAND_UNITS[kind].attack : meleeAttack(unit)
    const wooded = !!terrain?.forestAt?.(unit.position)
    const cavalry = battleUnitIsMounted(unit)
    const woodedCavalry = cavalry && (wooded || terrain?.forestAt?.(target.position))
    const stakes = cavalry && !ranged && (nearStructure(state, unit.position, 'stakes', target.side)
      || nearStructure(state, target.position, 'stakes', target.side))
    const ambush = unit.ambushReady === true && wooded
    const elevation = battleUnitElevation(state, unit, terrain) - battleUnitElevation(state, target, terrain)
    const highGround = ranged ? Math.max(0.7, Math.min(1.3, 1 + elevation * 0.1)) : 1
    const shotPower = arrow ? arrowPowerAtRange(state, unit, target, elevation) : 1
    const looseMelee = !ranged && battleUnitSpacing(unit) === 'loose'
    const conditions = landWeatherModifiers(state.spec.weather, kind)
    const power = (base + classBonus(kind, targetKind, looseMelee) + (rear ? 2 : 0) + (ambush ? 4 : 0))
      * (woodedCavalry ? 0.68 : 1) * (stakes ? 0.65 : 1) * highGround * combatReadiness(unit) * (looseMelee ? 0.82 : 1)
      * (ranged ? conditions.ranged * shotPower : conditions.melee)
    const strike = Math.floor(power * (100 + unit.strength) / 200)
    const addImpact = (victim: BattleUnit, fraction = 1, recipient = victim) => {
      const defense = victim.commander ? BATTLE_COMMANDER_GUARD.defense : LAND_UNITS[battleUnitCombatKind(victim)].defense
      const earthworkCover = ranged && nearStructure(state, victim.position, 'earthwork', victim.side) ? 0.65 : 1
      const wallCover = !weapon && ranged && victim.wallStationId && elevation <= -1.5 ? parapetCover(state, victim, unit)
        : !ranged && !rear && holdsPassage(state, victim, unit) ? 0.72 : 1
      const dispersedCover = ranged && battleUnitSpacing(victim) === 'loose' ? (weapon?.looseDamageMultiplier ?? 0.7) : 1
      const cover = earthworkCover * wallCover * dispersedCover
      const damage = Math.floor((strike * fraction - defense) * cover * share)
      if ((fraction < 1 || share < 1) && damage <= 0) return
      const total = impacts.get(recipient) ?? emptyImpact()
      const arrowExposure = ranged && (kind === 'B' || kind === 'RB') && victim.formation === 'wedge' && battleUnitCanUseWedge(victim)
      const applied = Math.max(1, Math.round(damage * (wedgeImpact ? 1.2 : arrowExposure ? 1.15 : 1)))
      total.interruptsLadder ||= !ranged || (fraction === 1 && landUnitIsRangedSiege(unit.kind))
      addClashDamage(state, total, applied, parent, arrow)
      if (victim !== recipient) total.footDamage = (total.footDamage ?? 0) + applied
      if (state.mountRules && !ranged && (kind === 'P' || kind === 'RS') && battleUnitMountedFigures(victim)) {
        total.mountedHorseLosses = (total.mountedHorseLosses ?? 0) + Math.max(1, Math.floor(applied / 6))
      }
      total.contact ||= !ranged
      total.rear ||= rear && !arrow
      total.ambush ||= ambush
      impacts.set(recipient, total)
    }
    if (!artillery || state.artilleryFlightFrom === undefined) {
      if (herd) mountDamage.set(herd, (mountDamage.get(herd) ?? 0) + Math.max(1, Math.floor((strike - LAND_UNITS.R.defense) * share)))
      else addImpact(target, 1, trackedTarget)
    }
    if (ranged && !artillery) recordRangedShot(state, unit, target.id, unitSightPoint(state, target), battleUnitElevation(state, target, terrain) + 1, terrain)
    if (artillery && weapon) {
      const impactHeight = battleUnitElevation(state, target, terrain)
      const position = unitSightPoint(state, target)
      const tick = recordArtilleryShot(state, unit, artillery, target.id, 'unit', position, impactHeight + 1, terrain)
      if (tick !== undefined) {
        (state.artilleryFlights ??= []).push({ tick, kind: artillery, side: unit.side, targetId: target.id,
          position, height: impactHeight, damage: strike, ambush, ...(state.trackCombatStats ? { unitId: unit.id } : {}) })
      } else {
        // Early recordings resolved hits immediately and retain their original casualties.
        for (const neighbor of state.units) {
          if (neighbor === trackedTarget || neighbor.side === unit.side || !isPresent(neighbor)) continue
          const gap = distance(neighbor.position, target.position)
          if (gap >= weapon.splashRadius || Math.abs(battleUnitElevation(state, neighbor, terrain) - impactHeight) > 3
            || !hasLineOfSight(state, target.position, neighbor.position, terrain)) continue
          addImpact(neighbor, weapon.splashDamageMultiplier * (1 - 0.65 * gap / weapon.splashRadius))
        }
      }
    }
    if (wooded) firedFromCover.add(parent)
  }
  for (const [group, damage] of mountDamage) {
    const lost = Math.min(group.count, Math.max(1, Math.floor(damage * 0.4)))
    group.count -= lost
    group.fallen = (group.fallen ?? 0) + lost
  }
  for (const unit of firedFromCover) {
    delete unit.ambushReady
    unit.revealedUntil = state.tick + WOODLAND_REVEAL_TICKS
  }
  const pressure = new Map<BattleUnit, number>()
  if (state.spec.moraleRules) {
    for (const [unit, impact] of impacts) {
      if ((!falloff || impact.contact) && impact.damage > unit.shield && isCombatant(unit)) pressure.set(unit, localMoralePressure(state, unit, terrain))
    }
  }
  const defeated: BattleUnit[] = []
  const arrowLosses = new Set<BattleUnit>()
  for (const [unit, impact] of impacts) {
    const volley = volleyDamage(impact)
    const damage = Math.min(unit.strength, Math.max(0, volley.damage - unit.shield))
    const riders = state.mountRules ? battleUnitMountedFigures(unit) : 0
    const horsesLost = impact.mountedHorseLosses ?? 0
    unit.shield = Math.max(0, unit.shield - volley.damage)
    if (!damage) {
      if (riders && horsesLost) {
        addMountGroup(state, unit, unit.position, 0, Math.min(riders, horsesLost))
        setMountedFigures(state, unit, riders - horsesLost, terrain)
      }
      continue
    }
    if (unit.construction) hold(unit)
    unit.strength -= damage
    const casualties = recordBattleLoss(state, unit, damage, battleUnitFigureLimit(unit), wallHeight(state, unit), battleUnitIsMounted(unit))
    if (riders && (unit.mountedFigures !== undefined || horsesLost)) {
      const total = battleUnitFigureCount(unit) + casualties
      const footShare = (impact.footDamage ?? 0) / impact.damage
      const proportionalLosses = Math.round(casualties * (1 - footShare))
      const riderLosses = Math.min(riders, Math.max(casualties - (total - riders), proportionalLosses))
      addMountGroup(state, unit, unit.position, 0, Math.min(riders - riderLosses, horsesLost))
      setMountedFigures(state, unit, riders - riderLosses - horsesLost, terrain)
    }
    if (state.trackCombatStats && casualties) {
      unit.losses = (unit.losses ?? 0) + casualties
      const equipment = !unit.commander && landUnitIsHeavyEngine(unit.kind)
      creditClashLosses(impact, volley.arrows, casualties, equipment ? 'enginesDestroyed' : 'kills')
    }
    const outnumbered = pressure.get(unit) ?? 0
    const arrowsOnly = volley.arrows === volley.damage
    const positional = (impact.rear ? 4 : 0) + (impact.sources > 1 && !arrowsOnly ? 2 : 0)
    const cohesion = unit.commander ? 0 : unitExperience(unit.battles).rank.cohesion
    const arrowCasualties = damage * volley.arrows / volley.damage
    const depleted = Math.min(arrowCasualties, Math.max(0, 35 - unit.strength))
    const casualtyShock = (damage - arrowCasualties) * 0.75 + arrowCasualties * 0.4 + depleted * 0.55
    const loss = Math.ceil(casualtyShock) + Math.max(0, positional - cohesion) + (impact.ambush ? 4 : 0) + outnumbered
    loseMorale(unit, loss)
    // Volley cadence is faster than even an assisted ladder deployment.
    // Arrows wear the builders down, but only contact, artillery or a lost
    // formation stops the work. A morale rout also cancels it below.
    if (unit.ladderDeployment && (impact.interruptsLadder || !isPresent(unit))) {
      cancelLadderWork(state, unit)
      hold(unit)
    }
    state.logs.push({ type: 'clash', tick: state.tick, unitId: unit.id, strength: unit.strength, morale: unit.morale,
      ...(outnumbered ? { pressure: outnumbered } : {}) })
    const routed = routIfShaken(state, unit, terrain)
    if (!routed && !isPresent(unit)) hold(unit)
    if (state.spec.moraleRules && landUnitCanFight(unit.kind) && (routed || unit.strength === 0)) {
      defeated.push(unit)
      if (arrowsOnly) arrowLosses.add(unit)
    }
  }
  witnessDefeat(state, defeated.sort(compareBattleIds), arrowLosses, terrain)
  for (const [climber, guard] of landings) {
    if (climber.side === 'attacker') resolveLanding(state, climber, guard, terrain)
  }
  for (const [gateId, impact] of gateDamage) {
    const resistance = Math.max(0, Math.min(0.75, gateTarget(state, gateId)?.resistance ?? 0))
    const damage = Math.max(1, Math.round(impact * (1 - resistance)))
    const strength = Math.max(0, battleGateStrength(state, gateId) - damage)
    if (gateId === BATTLE_FRONT_GATE) state.gateStrength = strength
    else (state.gateStrengths ??= {})[gateId] = strength
    if (!strength) state.logs.push({ type: 'gate-open', tick: state.tick, ...(state.spec.siege ? { gateId } : {}) })
  }
  let wallCollapsed = false
  for (const { order, target, damage } of siegeDamage.values()) {
    const impact = Math.max(1, Math.round(damage * (1 - Math.max(0, Math.min(0.75, target.resistance)))))
    const strength = Math.max(0, siegeAttackStrength(state, order) - impact)
    if (order.type === 'wall-section') {
      const strengths = state.wallSectionStrengths ??= {}
      strengths[order.sectionId] = strength
      if (!strength) {
        wallCollapsed = true
        state.logs.push({ type: 'wall-breach', tick: state.tick, sectionId: order.sectionId })
      }
    } else {
      const strengths = state.towerStrengths ??= {}
      strengths[order.towerId] = strength
      if (!strength) state.logs.push({ type: 'tower-destroyed', tick: state.tick, towerId: order.towerId })
    }
  }
  if (wallCollapsed) clearCollapsedWall(state, terrain)
}
