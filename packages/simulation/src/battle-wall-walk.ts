import type { BattlePoint, BattleState, BattleWallSegment } from './battle'
import { add, battleWallProjection, battleWallSectionStrength, direction, distance, dot, scale, subtract } from './battle-navigation'

const EPSILON = 1e-6
const DECK_INSET = 3.52

export interface BattleWallWalkLeg {
  point: BattlePoint
  wallId: string
  joiningWallId?: string
}

interface DeckPoint {
  position: BattlePoint
  wallId?: string
}

interface DeckNode {
  position: BattlePoint
  corner?: BattlePoint
  wall: BattleWallSegment
}

function intactSpan(state: BattleState, wall: BattleWallSegment, from: BattlePoint, to: BattlePoint) {
  const axis = direction(wall.from, wall.to)
  const along = (point: BattlePoint) => dot(subtract(point, wall.from), axis)
  const begin = Math.min(along(from), along(to))
  const end = Math.max(along(from), along(to))
  const overlaps = (a: number, b: number) => begin <= Math.max(a, b) + EPSILON && end >= Math.min(a, b) - EPSILON
  const { entries, sections } = state.spec.siege!
  if (entries.some(gate => gate.kind === 'gate' && gate.wallId === wall.id
    && overlaps(along(gate.position) - gate.openingWidth / 2, along(gate.position) + gate.openingWidth / 2))) return false
  return !sections?.some(section => section.wallId === wall.id && !battleWallSectionStrength(state, section.id)
    && overlaps(along(section.from), along(section.to)))
}

export function battleWallWalkClear(state: BattleState, from: BattlePoint, { point, wallId, joiningWallId }: BattleWallWalkLeg): boolean {
  const walls = state.spec.siege?.walls
  const wall = walls?.find(candidate => candidate.id === wallId)
  if (!wall || !intactSpan(state, wall, from, point)) return false
  if (!joiningWallId) return true
  const joining = walls?.find(candidate => candidate.id === joiningWallId)
  return Boolean(joining && intactSpan(state, joining, from, point))
}

export function findBattleWallWalk(state: BattleState, from: DeckPoint, to: DeckPoint, unitId: string, avoidWalkers = false): BattleWallWalkLeg[] | null {
  const walls = state.spec.siege?.walls
  const first = walls?.find(wall => wall.id === from.wallId)
  const last = walls?.find(wall => wall.id === to.wallId)
  if (!walls || !first || !last || first.layer !== last.layer) return null
  const nodes: DeckNode[] = [{ position: from.position, wall: first }, { position: to.position, wall: last }]
  for (const wall of walls) {
    if (wall.layer !== first.layer) continue
    const station = state.spec.siege?.wallPositions.find(post => post.wallId === wall.id)
    const inset = station ? dot(subtract(station.position, battleWallProjection(wall, station.position).position), wall.inward) : DECK_INSET
    for (const corner of [wall.from, wall.to]) nodes.push({ wall, corner, position: add(corner, scale(wall.inward, inset)) })
  }
  const occupied = state.units.flatMap<DeckPoint>(unit => {
    if (unit.id === unitId || unit.wallTraversal || unit.strength <= 0 || unit.routed) return []
    if (avoidWalkers && unit.wallWalk) return [{ position: unit.position, wallId: unit.wallWalk.wallId }]
    if (!unit.wallStationId) return []
    const post = state.spec.siege?.wallPositions.find(candidate => candidate.id === unit.wallStationId)
    return post ? [post] : []
  })
  const lengths = Array<number>(nodes.length).fill(Infinity)
  const incoming: (BattleWallWalkLeg | undefined)[] = new Array(nodes.length)
  const parent = new Int32Array(nodes.length).fill(-1)
  const visited = new Uint8Array(nodes.length)
  lengths[0] = 0
  while (true) {
    let best = -1
    for (let i = 0; i < nodes.length; i++) {
      if (!visited[i] && Number.isFinite(lengths[i]) && (best < 0 || lengths[i] < lengths[best])) best = i
    }
    if (best < 0) return null
    if (best === 1) break
    visited[best] = 1
    const start = nodes[best]
    for (const [index, end] of nodes.entries()) {
      if (visited[index]) continue
      const joining = start.wall.id !== end.wall.id
      if (joining && (!start.corner || !end.corner || distance(start.corner, end.corner) > EPSILON
        || Math.abs(start.wall.height - end.wall.height) > 0.6)) continue
      const leg: BattleWallWalkLeg = { point: end.position, wallId: start.wall.id, ...(joining ? { joiningWallId: end.wall.id } : {}) }
      const weight = lengths[best] + distance(start.position, end.position)
      if (weight + EPSILON >= lengths[index] || !battleWallWalkClear(state, start.position, leg)) continue
      const projected = battleWallProjection(start.wall, start.position).along
      const finish = battleWallProjection(start.wall, end.position).along
      if (occupied.some(post => {
        if (post.wallId !== start.wall.id) return false
        const fixed = battleWallProjection(start.wall, post.position).along
        return fixed >= Math.min(projected, finish) - 2 && fixed <= Math.max(projected, finish) + 2
      })) continue
      lengths[index] = weight
      parent[index] = best
      incoming[index] = leg
    }
  }
  const route: BattleWallWalkLeg[] = []
  for (let index = 1; index > 0; index = parent[index]) route.unshift(incoming[index]!)
  return route
}
