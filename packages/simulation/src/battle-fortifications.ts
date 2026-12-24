import type {
  BattleLadder, BattlePoint, BattleSide, BattleSiegeEntry, BattleState, BattleTerrain, BattleUnit,
  BattleWallLayer, BattleWallPosition, BattleWallSection, BattleWallSegment, SiegeAttackOrder,
} from './battle-model'
import {
  add, BATTLE_FRONT_GATE, battleWallProjection, battleWallSectionOpenAt, battleWallSectionStrength,
  compareBattleIds, crossesWall, direction, distance, dot, insideBattleCourt, scale, subtract,
} from './battle-navigation'
import { footprintLineFits } from './battle-placement'
import { WALL_CREST, WALL_STAIRS_TICKS } from './battle-rules'
import { battleUnitCombatKind, isPresent, landUnitCanUseWall } from './battle-units'

const WALL_GUARD_REACH = 14

const LADDER_ENGINEER_RANGE = 22

export interface GateTarget {
  id: string
  position: BattlePoint
  inward: BattlePoint
  resistance: number
  section?: true
  towerRadius?: number
  strikeHeight?: number
}

export function gateTarget(state: BattleState, gateId = BATTLE_FRONT_GATE): GateTarget | undefined {
  const gate = state.spec.gate
  if (!gate) return undefined
  const entry = state.spec.siege?.entries.find(({ id, kind }) => id === gateId && kind === 'gate')
  if (gateId === BATTLE_FRONT_GATE && (!entry || !state.spec.siege?.walls?.length)) {
    return { id: gateId, position: gate.position, inward: direction(gate.position, gate.courtyard), resistance: gate.damageResistance ?? 0 }
  }
  return entry && { id: gateId, position: entry.position, inward: direction(entry.outside, entry.inside),
    resistance: (gateId === BATTLE_FRONT_GATE ? gate.damageResistance : entry.damageResistance ?? gate.damageResistance) ?? 0,
    strikeHeight: Math.max(1.3, (entry.elevation ?? 0) * 0.7) }
}

function wallSectionTarget(state: BattleState, sectionId: string): GateTarget | undefined {
  const section = state.spec.siege?.sections?.find(({ id }) => id === sectionId)
  const wall = wallSegment(state, section?.wallId)
  if (!section || !wall) return undefined
  return { id: section.id, position: wallSectionMidpoint(section), inward: wall.inward,
    resistance: section.damageResistance ?? 0, section: true, strikeHeight: wall.height * 0.75 }
}

export function battleSiegeTowerStrength(state: BattleState, towerId: string): number {
  return state.towerStrengths?.[towerId] ?? Math.max(0, state.spec.siege?.towers?.find(({ id }) => id === towerId)?.strength ?? 0)
}

function siegeTowerTarget(state: BattleState, towerId: string): GateTarget | undefined {
  const tower = state.spec.siege?.towers?.find(({ id }) => id === towerId)
  if (!tower) return undefined
  const adjoiningWalls = state.spec.siege?.walls?.filter((wall) => wall.layer === tower.layer
    && distance(battleWallProjection(wall, tower.position).position, tower.position) <= tower.radius) ?? []
  const inward = adjoiningWalls.length ? direction([0, 0], adjoiningWalls.reduce((total, wall) => add(total, wall.inward), [0, 0] as BattlePoint))
    : direction(tower.position, state.spec.gate?.courtyard ?? add(tower.position, state.spec.approach))
  return { id: tower.id, position: tower.position, inward, resistance: tower.damageResistance ?? 0, towerRadius: tower.radius,
    strikeHeight: Math.max(2.5, ...adjoiningWalls.map(({ height }) => height)) }
}

export function siegeAttackTarget(state: BattleState, order: SiegeAttackOrder): GateTarget | undefined {
  return order.type === 'wall-section' ? wallSectionTarget(state, order.sectionId) : siegeTowerTarget(state, order.towerId)
}

export function siegeAttackStrength(state: BattleState, order: SiegeAttackOrder): number {
  return order.type === 'wall-section' ? battleWallSectionStrength(state, order.sectionId) : battleSiegeTowerStrength(state, order.towerId)
}

export function structureAim(point: BattlePoint, gate: GateTarget): BattlePoint {
  return gate.towerRadius === undefined ? gate.position
    : add(gate.position, scale(direction(gate.position, point), gate.towerRadius + 0.1))
}

export function wallPosition(state: BattleState, id?: string): BattleWallPosition | undefined {
  const post = id ? state.spec.siege?.wallPositions.find((candidate) => candidate.id === id) : undefined
  return post && !battleWallSectionOpenAt(state, post.wallId, post.position) ? post : undefined
}

export function battleSiegeEntries(state: BattleState): readonly BattleSiegeEntry[] {
  const entries = state.spec.siege?.entries ?? []
  if (!state.spec.siege?.walls?.length) return entries
  return [...entries.filter(({ kind }) => kind === 'gate'), ...(state.ladders ?? [])
    .filter(({ progress, required }) => progress >= required).map(({ entry }) => entry)]
}

export function wallSegment(state: BattleState, wallId?: string): BattleWallSegment | undefined {
  return wallId ? state.spec.siege?.walls?.find(({ id }) => id === wallId) : undefined
}

export function wallSegmentClear(from: BattlePoint, to: BattlePoint, terrain?: BattleTerrain): boolean {
  return !terrain || footprintLineFits(from, to, (point) => Number.isFinite(terrain.costAt(point)))
}

export function assaultLadder(state: BattleState, id: string): BattleSiegeEntry | undefined {
  if (!state.spec.siege?.walls?.length) return state.spec.siege?.entries.find((entry) => entry.id === id && entry.kind === 'ladder')
  const entry = state.ladders?.find((ladder) => ladder.id === id && ladder.progress >= ladder.required)?.entry
  return entry && !battleWallSectionOpenAt(state, entry.wallId, entry.position) ? entry : undefined
}

export function attackLayer(state: BattleState, position: BattlePoint): BattleWallLayer | undefined {
  if (!insideBattleCourt(state, position)) return 'outer'
  if (state.spec.siege?.walls?.some(({ layer }) => layer === 'inner') && !insideBattleCourt(state, position, 'inner')) return 'inner'
  return undefined
}

export function ladderEngineer(state: BattleState, builder: BattleUnit, foot: BattlePoint): boolean {
  return builder.kind === 'ENG' || state.units.some((unit) => unit.side === builder.side && unit.kind === 'ENG' && isPresent(unit)
    && distance(unit.position, foot) <= LADDER_ENGINEER_RANGE && !crossesWall(state, unit.position, foot))
}

export function existingLadderAt(state: BattleState, side: BattleSide, point: BattlePoint): BattleLadder | undefined {
  return state.ladders?.find((ladder) => ladder.side === side && distance(ladder.entry.position, point) <= 6)
}

// Ladders, including free placements, need to meet the same stretch of
// parapet. A post across the gate, around a corner or on a second ring
// cannot defend this landing.
export function battleWallPostCovers(state: BattleState, post: BattleWallPosition, entry: BattleSiegeEntry): boolean {
  if (entry.kind !== 'ladder' || distance(post.position, entry.position) > WALL_GUARD_REACH) return false
  if (post.wallId || entry.wallId) {
    if (post.wallId !== entry.wallId) return false
  } else if (post.wall !== entry.wall) return false
  const line = wallSegment(state, post.wallId)
  const origin = line ? battleWallProjection(line, post.position).position : post.position
  return !state.spec.siege?.entries.some((gate) => gate.kind === 'gate'
    && (line ? gate.wallId === line.id : gate.wall === post.wall)
    && dot(subtract(origin, gate.position), subtract(entry.position, gate.position)) < 0)
}

export function battleWallGuardAt(state: BattleState, entry: BattleSiegeEntry): BattleUnit | undefined {
  let nearest: BattleUnit | undefined
  let gap = Infinity
  for (const unit of state.units) {
    if (unit.side !== 'defender' || !unit.wallStationId || unit.wallTraversal || !isPresent(unit)
      || !landUnitCanUseWall(battleUnitCombatKind(unit))) continue
    const post = wallPosition(state, unit.wallStationId)
    if (!post || !battleWallPostCovers(state, post, entry)) continue
    // A second ladder nearby can outflank the same formation.
    if (state.units.some((other) => other.wallTraversal?.contestedBy === unit.id
      && other.wallTraversal.id !== entry.id && isPresent(other))) continue
    const d = distance(unit.position, entry.position)
    if (!nearest || d < gap || d === gap && compareBattleIds(unit, nearest) < 0) {
      nearest = unit
      gap = d
    }
  }
  return nearest
}

export function battleWallClimbProgress(unit: BattleUnit): number | undefined {
  const transit = unit.wallTraversal
  if (!transit) return undefined
  if (transit.direction === 'assault') return 1 - Math.abs(1 - transit.ticks / WALL_CREST)
  const fraction = transit.ticks / WALL_STAIRS_TICKS
  return transit.direction === 'up' ? fraction : 1 - fraction
}

export function wallHeight(state: BattleState, unit: BattleUnit): number {
  if (unit.wallWalk) return wallSegment(state, unit.wallWalk.wallId)?.height ?? 0
  const transit = unit.wallTraversal
  if (!transit) return wallPosition(state, unit.wallStationId)?.elevation ?? 0
  const height = transit.direction === 'assault' ? assaultLadder(state, transit.id)?.elevation ?? 3
    : wallPosition(state, transit.id)?.elevation ?? 0
  return height * battleWallClimbProgress(unit)!
}

export function cancelLadderWork(state: BattleState, unit: BattleUnit): void {
  const building = unit.ladderDeployment
  if (!building) return
  state.ladders = state.ladders?.filter(({ id, progress, required }) => id !== building.ladderId || progress >= required)
  delete unit.ladderDeployment
}

export function layerGates(state: BattleState, layer: BattleWallLayer): BattleSiegeEntry[] {
  return state.spec.siege?.entries.filter(({ kind, wallId }) => kind === 'gate' && wallSegment(state, wallId)?.layer === layer) ?? []
}

export function layerSections(state: BattleState, layer: BattleWallLayer): readonly BattleWallSection[] {
  return state.spec.siege?.sections?.filter(({ wallId }) => wallSegment(state, wallId)?.layer === layer) ?? []
}

export function wallSectionMidpoint({ from, to }: BattleWallSection): BattlePoint {
  return scale(add(from, to), 0.5)
}

export function sectionPassage(state: BattleState, section: BattleWallSection): BattleSiegeEntry {
  const wall = wallSegment(state, section.wallId)!
  const position = wallSectionMidpoint(section)
  const inset = scale(wall.inward, 6)
  const outside = subtract(position, inset)
  return { id: section.id, kind: 'gate', wall: 'front', wallId: wall.id, position, outside,
    inside: add(position, inset), approach: [outside], openingWidth: distance(section.from, section.to) }
}
