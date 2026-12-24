import type { BattlePoint, BattleState, BattleTerrain, BattleWall, BattleWallLayer, BattleWallSection, BattleWallSegment } from './battle-model'

export const MIN_BATTLE_TRAVEL_COST = 0.7
export const EPSILON = 1e-8
export const BATTLE_FRONT_GATE = 'gate-front'

export const add = (a: BattlePoint, b: BattlePoint): BattlePoint => [a[0] + b[0], a[1] + b[1]]
export const subtract = (a: BattlePoint, b: BattlePoint): BattlePoint => [a[0] - b[0], a[1] - b[1]]
export function scale(point: BattlePoint, factor: number): BattlePoint {
  const x = point[0] * factor
  const z = point[1] * factor
  return [x === 0 ? 0 : x, z === 0 ? 0 : z]
}
export const dot = (a: BattlePoint, b: BattlePoint): number => a[0] * b[0] + a[1] * b[1]
export const tangent = (point: BattlePoint): BattlePoint => [-point[1], point[0]]
export const distance = (a: BattlePoint, b: BattlePoint): number => Math.hypot(a[0] - b[0], a[1] - b[1])

const battleIds = new Intl.Collator('en', { numeric: true })
export function compareBattleIds(a: { id: string }, b: { id: string }): number {
  return battleIds.compare(a.id, b.id) || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)
}
export function direction(from: BattlePoint, to: BattlePoint): BattlePoint {
  const length = distance(from, to)
  return length > EPSILON ? scale(subtract(to, from), 1 / length) : [1, 0]
}

export function insideBattle(state: BattleState, [x, z]: BattlePoint): boolean {
  return x >= 0 && x <= state.spec.size[0] && z >= 0 && z <= state.spec.size[1]
}

function crossesPlane(a: number, b: number, plane: number): number | undefined {
  if ((a < plane - EPSILON && b > plane + EPSILON) || (b < plane - EPSILON && a > plane + EPSILON)) {
    return (plane - a) / (b - a)
  }
  return undefined
}

function interpolate(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function battleGateStrength(state: BattleState, gateId = BATTLE_FRONT_GATE): number {
  if (gateId === BATTLE_FRONT_GATE) return state.gateStrength
  const entry = state.spec.siege?.entries.find(({ id, kind }) => id === gateId && kind === 'gate')
  return entry ? state.gateStrengths?.[gateId] ?? Math.min(100, Math.max(0, entry.strength ?? state.spec.gate?.strength ?? 0)) : 0
}

export function battleWallSectionStrength(state: BattleState, sectionId: string): number {
  return state.wallSectionStrengths?.[sectionId]
    ?? Math.max(0, state.spec.siege?.sections?.find(({ id }) => id === sectionId)?.strength ?? 0)
}

function secondaryGateOpenAt(state: BattleState, wall: BattleWall, point: BattlePoint): boolean {
  return state.spec.siege?.entries.some((entry) => entry.kind === 'gate' && entry.id !== BATTLE_FRONT_GATE && entry.wall === wall
    && battleGateStrength(state, entry.id) === 0 && distance(point, entry.position) <= entry.openingWidth / 2 + EPSILON) ?? false
}

interface WallLine {
  wall: BattleWallSegment
  axis: BattlePoint
  normal: BattlePoint
  length: number
  minX: number
  minZ: number
  maxX: number
  maxZ: number
}

const wallLines = new WeakMap<readonly BattleWallSegment[], readonly WallLine[]>()

function linesFor(walls: readonly BattleWallSegment[]): readonly WallLine[] {
  const cached = wallLines.get(walls)
  if (cached) return cached
  const lines = walls.map((wall) => {
    const { from, to } = wall
    const axis = direction(from, to)
    return { wall, axis, normal: tangent(axis), length: distance(from, to),
      minX: Math.min(from[0], to[0]), minZ: Math.min(from[1], to[1]), maxX: Math.max(from[0], to[0]), maxZ: Math.max(from[1], to[1]) }
  })
  wallLines.set(walls, lines)
  return lines
}

export function battleWallProjection(wall: BattleWallSegment, point: BattlePoint): { position: BattlePoint; along: number; length: number } {
  const axis = direction(wall.from, wall.to)
  const length = distance(wall.from, wall.to)
  const along = Math.max(0, Math.min(length, dot(subtract(point, wall.from), axis)))
  return { position: add(wall.from, scale(axis, along)), along, length }
}

function isOnLine(line: WallLine, [x, z]: BattlePoint): boolean {
  if (x < line.minX - EPSILON || x > line.maxX + EPSILON || z < line.minZ - EPSILON || z > line.maxZ + EPSILON) return false
  return Math.abs((x - line.wall.from[0]) * line.normal[0] + (z - line.wall.from[1]) * line.normal[1]) <= EPSILON
}

interface SectionInterval {
  section: BattleWallSection
  axis: BattlePoint
  length: number
}

const wallSections = new WeakMap<readonly BattleWallSection[], Map<string, SectionInterval[]>>()

export function battleWallSectionOpenAt(state: BattleState, wallId: string | undefined, point: BattlePoint): boolean {
  const sections = state.spec.siege?.sections
  if (!wallId || !sections?.length) return false
  let byWall = wallSections.get(sections)
  if (!byWall) {
    byWall = new Map()
    for (const section of sections) {
      const { from, to } = section
      const length = distance(from, to)
      if (length <= EPSILON) continue
      const interval = { section, axis: direction(from, to), length }
      const list = byWall.get(section.wallId)
      if (list) list.push(interval)
      else byWall.set(section.wallId, [interval])
    }
    wallSections.set(sections, byWall)
  }
  return byWall.get(wallId)?.some(({ section, axis, length }) => {
    if ((state.wallSectionStrengths?.[section.id] ?? section.strength) > 0) return false
    const along = dot(subtract(point, section.from), axis)
    return along >= -EPSILON && along <= length + EPSILON
  }) ?? false
}

function wallOpening(state: BattleState, wall: BattleWallSegment, point: BattlePoint): boolean {
  return battleWallSectionOpenAt(state, wall.id, point)
    || (state.spec.siege?.entries.some((entry) => entry.kind === 'gate' && entry.wallId === wall.id
      && battleGateStrength(state, entry.id) === 0 && distance(point, entry.position) <= entry.openingWidth / 2 + EPSILON) ?? false)
}

export function insideBattleCourt(state: BattleState, point: BattlePoint, layer: BattleWallLayer = 'outer'): boolean {
  const walls = state.spec.siege?.walls
  if (walls?.length) {
    let contained = false
    for (const line of linesFor(walls)) {
      if (line.wall.layer !== layer) continue
      if (isOnLine(line, point)) return false
      const { from: [ax, az], to: [bx, bz] } = line.wall
      if ((az > point[1]) !== (bz > point[1]) && point[0] < ax + (point[1] - az) * (bx - ax) / (bz - az)) contained = !contained
    }
    return contained
  }
  if (layer === 'inner') return false
  const gate = state.spec.gate
  if (!gate?.depth) return false
  const normal = direction(gate.position, gate.courtyard)
  const local = subtract(point, gate.position)
  const depth = dot(local, normal)
  return depth > EPSILON && depth < gate.depth - EPSILON && Math.abs(dot(local, tangent(normal))) < (gate.wallWidth ?? 64) / 2 - EPSILON
}

export function crossesWall(state: BattleState, from: BattlePoint, to: BattlePoint, ignoreWallId?: string,
  clears?: (point: BattlePoint, wall: Pick<BattleWallSegment, 'height'>, fraction: number) => boolean): boolean {
  const walls = state.spec.siege?.walls
  if (walls?.length) {
    const minX = Math.min(from[0], to[0])
    const minZ = Math.min(from[1], to[1])
    const maxX = Math.max(from[0], to[0])
    const maxZ = Math.max(from[1], to[1])
    for (const line of linesFor(walls)) {
      if (line.wall.id === ignoreWallId || line.minX > maxX + EPSILON || line.maxX < minX - EPSILON
        || line.minZ > maxZ + EPSILON || line.maxZ < minZ - EPSILON) continue
      const start = subtract(from, line.wall.from)
      const end = subtract(to, line.wall.from)
      const t = crossesPlane(dot(start, line.normal), dot(end, line.normal), 0)
      if (t === undefined) continue
      const along = interpolate(dot(start, line.axis), dot(end, line.axis), t)
      if (along < -EPSILON || along > line.length + EPSILON) continue
      const point = add(line.wall.from, scale(line.axis, along))
      if (!wallOpening(state, line.wall, point) && !clears?.(point, line.wall, t)) return true
    }
    return false
  }
  const gate = state.spec.gate
  if (!gate) return false
  const normal = direction(gate.position, gate.courtyard)
  const sideways = tangent(normal)
  const relativeFrom = subtract(from, gate.position)
  const relativeTo = subtract(to, gate.position)
  const fromDepth = dot(relativeFrom, normal)
  const toDepth = dot(relativeTo, normal)
  const fromSide = dot(relativeFrom, sideways)
  const toSide = dot(relativeTo, sideways)
  const width = (gate.wallWidth ?? 64) / 2
  const opening = (gate.openingWidth ?? 8) / 2
  const legacyWall = { height: 3 }
  const pointAt = (t: number) => add(from, scale(subtract(to, from), t))
  const frontCrossing = crossesPlane(fromDepth, toDepth, 0)
  if (frontCrossing !== undefined) {
    const offset = Math.abs(interpolate(fromSide, toSide, frontCrossing))
    const crossing = pointAt(frontCrossing)
    if (offset <= width && (state.gateStrength > 0 || offset > opening) && !secondaryGateOpenAt(state, 'front', crossing)
      && !clears?.(crossing, legacyWall, frontCrossing)) return true
  }
  if (!gate.depth) return false
  const backCrossing = crossesPlane(fromDepth, toDepth, gate.depth)
  if (backCrossing !== undefined && Math.abs(interpolate(fromSide, toSide, backCrossing)) <= width
    && !secondaryGateOpenAt(state, 'back', pointAt(backCrossing)) && !clears?.(pointAt(backCrossing), legacyWall, backCrossing)) return true
  return [-width, width].some((edge) => {
    const t = crossesPlane(fromSide, toSide, edge)
    if (t === undefined) return false
    const depth = interpolate(fromDepth, toDepth, t)
    return depth >= 0 && depth <= gate.depth! && !secondaryGateOpenAt(state, edge < 0 ? 'left' : 'right', pointAt(t))
      && !clears?.(pointAt(t), legacyWall, t)
  })
}

function standsOnWall(state: BattleState, point: BattlePoint): boolean {
  const walls = state.spec.siege?.walls
  if (walls?.length) return linesFor(walls).some((line) => isOnLine(line, point) && !wallOpening(state, line.wall, point))
  const gate = state.spec.gate
  if (!gate) return false
  const normal = direction(gate.position, gate.courtyard)
  const relative = subtract(point, gate.position)
  const depth = dot(relative, normal)
  const width = (gate.wallWidth ?? 64) / 2
  const side = dot(relative, tangent(normal))
  const offset = Math.abs(side)
  if (Math.abs(depth) < EPSILON && offset <= width) {
    return (state.gateStrength > 0 || offset > (gate.openingWidth ?? 8) / 2) && !secondaryGateOpenAt(state, 'front', point)
  }
  if (!gate.depth) return false
  return (Math.abs(depth - gate.depth) < EPSILON && offset <= width && !secondaryGateOpenAt(state, 'back', point))
    || (Math.abs(offset - width) < EPSILON && depth >= 0 && depth <= gate.depth && !secondaryGateOpenAt(state, side < 0 ? 'left' : 'right', point))
}

export function battleTravelCost(state: BattleState, point: BattlePoint, terrain?: BattleTerrain): number {
  if (!insideBattle(state, point) || standsOnWall(state, point)) return Infinity
  const cost = terrain?.costAt(point) ?? 1
  return cost >= MIN_BATTLE_TRAVEL_COST ? cost : Infinity
}

export function battleWidthClear(state: BattleState, point: BattlePoint, heading: BattlePoint, terrain?: BattleTerrain, clearance = 2): boolean {
  if (!clearance || (!terrain && !state.spec.gate && !state.spec.siege?.walls?.length)) return true
  const lateral = scale(tangent(heading), clearance)
  const left = add(point, lateral)
  const right = subtract(point, lateral)
  return Number.isFinite(battleTravelCost(state, left, terrain)) && Number.isFinite(battleTravelCost(state, right, terrain))
    && !crossesWall(state, point, left) && !crossesWall(state, point, right)
}

/** A center can clear a gate while a flank still sweeps across the intact curtain. */
export function battleFlanksCrossWall(state: BattleState, from: BattlePoint, to: BattlePoint, heading: BattlePoint, width: number): boolean {
  if (state.wallRoutingFrom === undefined || !width || !state.spec.siege?.walls?.length) return false
  const across = scale(tangent(heading), width)
  return crossesWall(state, add(from, across), add(to, across)) || crossesWall(state, subtract(from, across), subtract(to, across))
}

export function segmentCost(state: BattleState, from: BattlePoint, to: BattlePoint, terrain?: BattleTerrain, clearance = 2,
  maxSampleDistance = 2): number {
  if (crossesWall(state, from, to) || !Number.isFinite(battleTravelCost(state, to, terrain))) return Infinity
  const length = distance(from, to)
  const pieces = Math.max(1, Math.ceil(length / maxSampleDistance))
  const step = scale(subtract(to, from), 1 / pieces)
  const heading = direction(from, to)
  if (battleFlanksCrossWall(state, from, to, heading, clearance)) return Infinity
  if (maxSampleDistance < 2 && length > EPSILON && (!battleWidthClear(state, from, heading, terrain, clearance)
    || !battleWidthClear(state, to, heading, terrain, clearance))) return Infinity
  let total = 0
  for (let i = 0; i < pieces; i++) {
    const center = add(from, scale(step, i + 0.5))
    const cost = battleTravelCost(state, center, terrain)
    if (!Number.isFinite(cost) || (length > EPSILON && !battleWidthClear(state, center, heading, terrain, clearance))) return Infinity
    total += cost
  }
  return total * length / pieces
}

export function battlePathCost(state: BattleState, start: BattlePoint, path: readonly BattlePoint[], terrain?: BattleTerrain): number {
  return path.reduce((total, point, index) => total + segmentCost(state, path[index - 1] ?? start, point, terrain, 0), 0)
}
