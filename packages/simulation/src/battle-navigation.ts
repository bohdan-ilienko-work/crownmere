import type { BattlePoint, BattleState, BattleTerrain, BattleWallLayer } from './battle-model'
import { BATTLE_FRONT_GATE, EPSILON, MIN_BATTLE_TRAVEL_COST, battleGateStrength, battleTravelCost,
  battleWallSectionStrength, battleWidthClear, direction, distance, insideBattleCourt, segmentCost } from './battle-ground'

export { add, BATTLE_FRONT_GATE, battleFlanksCrossWall, battleGateStrength, battlePathCost, battleTravelCost,
  battleWallProjection, battleWallSectionOpenAt, battleWallSectionStrength, battleWidthClear, compareBattleIds,
  crossesWall, direction, distance, dot, insideBattle, insideBattleCourt, MIN_BATTLE_TRAVEL_COST, scale, segmentCost,
  subtract, tangent } from './battle-ground'

const GRID_SIZE = 4
const neighbors: readonly BattlePoint[] = [
  [-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1],
]
interface BattlePassage {
  outside: BattlePoint
  position: BattlePoint
  inside: BattlePoint
  layer?: BattleWallLayer
}

type PassageLeg = (from: BattlePoint, to: BattlePoint, terrain: BattleTerrain, endpoint: BattlePoint) => BattlePoint[] | null

const passageTerrains = new WeakMap<BattleState, { base?: BattleTerrain; regions: Map<string, BattleTerrain> }>()

function passageTerrain(state: BattleState, layer: BattleWallLayer, inside: boolean, terrain?: BattleTerrain): BattleTerrain {
  let cached = passageTerrains.get(state)
  if (!cached || cached.base !== terrain) {
    cached = { base: terrain, regions: new Map() }
    passageTerrains.set(state, cached)
  }
  const key = `${layer}:${inside}`
  let region = cached.regions.get(key)
  if (!region) {
    region = { costAt: (point) => insideBattleCourt(state, point, layer) === inside ? terrain?.costAt(point) ?? 1 : Infinity }
    cached.regions.set(key, region)
  }
  return region
}

export function findBattlePassageRoute(state: BattleState, start: BattlePoint, passage: BattlePassage,
  target: BattlePoint, terrain?: BattleTerrain, planLeg?: PassageLeg): BattlePoint[] | null {
  const { outside, position, inside } = passage
  const layer = passage.layer ?? (insideBattleCourt(state, inside, 'inner') && !insideBattleCourt(state, outside, 'inner') ? 'inner' : 'outer')
  const startedInside = insideBattleCourt(state, start, layer)
  if (insideBattleCourt(state, target, layer) === startedInside
    || insideBattleCourt(state, outside, layer) || !insideBattleCourt(state, inside, layer)) return null
  const near = startedInside ? inside : outside
  const far = startedInside ? outside : inside
  if (!battleWidthClear(state, position, direction(near, far), terrain)
    || !Number.isFinite(segmentCost(state, near, position, terrain) + segmentCost(state, position, far, terrain))) return null
  const approach = passageTerrain(state, layer, startedInside, terrain)
  const departure = passageTerrain(state, layer, !startedInside, terrain)
  // A clear route at ordinary speed has no reason to search around its own wall.
  const path = (from: BattlePoint, to: BattlePoint, region: BattleTerrain) =>
    segmentCost(state, from, to, region) <= distance(from, to) + EPSILON ? [to] : findBattleRoute(state, from, to, region)
  const plan = planLeg ?? path
  const before = plan(start, near, approach, near)
  if (!before) return null
  const after = plan(far, target, departure, far)
  return after ? [...before, position, far, ...after] : null
}

/** Batch route checks against the same walls, terrain, and passage endpoints. */
export function battlePassageRoutePlanner(state: BattleState, terrain?: BattleTerrain) {
  const endpoints = new Map<BattlePoint, {
    paths: Map<BattlePoint, BattlePoint[] | null>
    reachable?: ReturnType<typeof battleReachability>
  }>()
  const plan: PassageLeg = (from, to, region, endpoint) => {
    const point = to === endpoint ? from : to
    let check = endpoints.get(endpoint)
    if (!check) endpoints.set(endpoint, check = { paths: new Map() })
    const cached = check.paths.get(point)
    if (cached !== undefined) return cached
    const straight = segmentCost(state, from, to, region)
    if (!Number.isFinite(straight)) check.reachable ??= battleReachability(state, endpoint, region)
    const route = straight <= distance(from, to) + EPSILON ? [to]
      : Number.isFinite(straight) || check.reachable?.(point) ? findBattleRoute(state, from, to, region) : null
    check.paths.set(point, route)
    return route
  }
  return (start: BattlePoint, passage: BattlePassage, target: BattlePoint) =>
    findBattlePassageRoute(state, start, passage, target, terrain, plan)
}

interface SearchNode {
  id: number
  priority: number
  cost: number
  length: number
}

function first(a: SearchNode, b: SearchNode): boolean {
  return a.priority < b.priority || (a.priority === b.priority && (a.length < b.length || (a.length === b.length && a.id < b.id)))
}

class SearchQueue {
  private heap: SearchNode[] = []

  push(node: SearchNode): void {
    let index = this.heap.length
    this.heap.push(node)
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2)
      if (!first(node, this.heap[parent])) break
      this.heap[index] = this.heap[parent]
      index = parent
    }
    this.heap[index] = node
  }

  pop(): SearchNode | undefined {
    const root = this.heap[0]
    const last = this.heap.pop()
    if (!last || !this.heap.length) return root
    let index = 0
    while (index * 2 + 1 < this.heap.length) {
      let child = index * 2 + 1
      if (child + 1 < this.heap.length && first(this.heap[child + 1], this.heap[child])) child++
      if (!first(this.heap[child], last)) break
      this.heap[index] = this.heap[child]
      index = child
    }
    this.heap[index] = last
    return root
  }
}

interface TerrainGrid {
  columns: number
  rows: number
  edges: Map<number, number>
}

const terrainGrids = new WeakMap<BattleTerrain, Map<string, TerrainGrid>>()

function terrainGrid(state: BattleState, terrain: BattleTerrain | undefined, clearance: number, maxSampleDistance = 2): TerrainGrid {
  const [width, height] = state.spec.size
  const columns = Math.floor(width / GRID_SIZE) + 1
  const rows = Math.floor(height / GRID_SIZE) + 1
  if (!terrain) return { columns, rows, edges: new Map() }
  let grids = terrainGrids.get(terrain)
  if (!grids) {
    grids = new Map()
    terrainGrids.set(terrain, grids)
  }
  const gate = state.spec.gate
  const openGates = state.spec.siege?.entries.filter(({ id, kind }) => kind === 'gate' && id !== BATTLE_FRONT_GATE && battleGateStrength(state, id) === 0)
    .map(({ wall, wallId, position, openingWidth }) => [wall, wallId, position, openingWidth]);
  const walls = state.spec.siege?.walls?.map(({ id, from, to }) => [id, from, to])
  const breaches = state.spec.siege?.sections?.filter(({ id }) => battleWallSectionStrength(state, id) <= 0)
    .map(({ wallId, from, to }) => [wallId, from, to])
  const key = JSON.stringify([state.spec.size, gate?.position, gate?.courtyard, gate?.openingWidth, gate?.wallWidth, gate?.depth,
    state.gateStrength > 0, openGates, walls, breaches, clearance, maxSampleDistance])
  const existing = grids.get(key)
  if (existing) return existing
  if (grids.size >= 24) grids.delete(grids.keys().next().value!)
  const grid = { columns, rows, edges: new Map<number, number>() }
  grids.set(key, grid)
  return grid
}

function routeToNode(previous: Int32Array, node: number, pointFor: (id: number) => BattlePoint, target: BattlePoint): BattlePoint[] {
  const path = [target]
  for (let id = node; id !== -1; id = previous[id]) path.push(pointFor(id))
  return path.reverse()
}

/** Checks many deployment points against a fixed destination using the same movement grid.
 * Call with a fixed set of walls and gate states for the lifetime of the check. */
export function battleReachability(state: BattleState, target: BattlePoint, terrain: BattleTerrain, clearance = 2) {
  if (!Number.isFinite(battleTravelCost(state, target, terrain))) return () => false
  const { columns, rows, edges } = terrainGrid(state, terrain, clearance)
  const size = columns * rows
  const localRadius = GRID_SIZE * Math.SQRT2 + EPSILON
  const reachable = new Uint8Array(size)
  const frontier: number[] = []
  let head = 0

  const pointFor = (id: number): BattlePoint => [id % columns * GRID_SIZE, Math.floor(id / columns) * GRID_SIZE]
  function nearbyNodes(point: BattlePoint, connects: (id: number, gridPoint: BattlePoint) => void) {
    const startX = Math.floor(point[0] / GRID_SIZE)
    const startZ = Math.floor(point[1] / GRID_SIZE)
    for (let z = Math.max(0, startZ - 1); z < Math.min(rows, startZ + 3); z++) {
      for (let x = Math.max(0, startX - 1); x < Math.min(columns, startX + 3); x++) {
        const id = z * columns + x
        const gridPoint = pointFor(id)
        if (distance(point, gridPoint) <= localRadius) connects(id, gridPoint)
      }
    }
  }

  nearbyNodes(target, (id, point) => {
    if (Number.isFinite(battleTravelCost(state, point, terrain))
      && Number.isFinite(segmentCost(state, point, target, terrain, clearance))) {
      reachable[id] = 1
      frontier.push(id)
    }
  })

  return (start: BattlePoint): boolean => {
    if (Number.isFinite(segmentCost(state, start, target, terrain, clearance))) return true
    const entries = new Set<number>()
    nearbyNodes(start, (id, point) => {
      if (Number.isFinite(segmentCost(state, start, point, terrain, clearance))) entries.add(id)
    })
    if (!entries.size) return false
    for (const id of entries) if (reachable[id]) return true

    // Expand from the destination only as far as the queried entries. Later
    // queries reuse every visited grid point, including failed searches.
    while (head < frontier.length) {
      const current = frontier[head++]
      const point = pointFor(current)
      let found = false
      for (const [dx, dz] of neighbors) {
        const x = current % columns + dx
        const z = Math.floor(current / columns) + dz
        if (x < 0 || x >= columns || z < 0 || z >= rows) continue
        const next = z * columns + x
        if (reachable[next]) continue
        const edge = Math.min(current, next) * size + Math.max(current, next)
        // The path search treats its grid edges as undirected. Test both
        // endpoints here before adding a node to that same grid.
        const candidate = pointFor(next)
        if (!Number.isFinite(battleTravelCost(state, candidate, terrain))) continue
        let cost = edges.get(edge)
        if (cost === undefined) {
          cost = segmentCost(state, candidate, point, terrain, clearance)
          edges.set(edge, cost)
        }
        if (!Number.isFinite(cost)) continue
        reachable[next] = 1
        frontier.push(next)
        if (entries.has(next)) found = true
      }
      if (found) return true
    }
    return false
  }
}

/** Do not flood the entire map trying to reach a post on the other side of a
 * sealed curtain. Unfinished walls and any uncertain openings still use A*. */
function separatedByIntactRing(state: BattleState, start: BattlePoint, target: BattlePoint): boolean {
  const siege = state.spec.siege
  if (!siege?.walls?.length) return false
  for (const layer of ['outer', 'inner'] as const) {
    if (insideBattleCourt(state, start, layer) === insideBattleCourt(state, target, layer)) continue
    const ring = siege.walls.filter((wall) => wall.layer === layer)
    if (ring.length < 3 || !ring.every(({ to }, i) => distance(to, ring[(i + 1) % ring.length].from) <= EPSILON)) continue
    const walls = new Set(ring.map(({ id }) => id))
    if (siege.entries.some(({ id, kind, wallId }) => kind === 'gate' && (!wallId || walls.has(wallId))
      && !battleGateStrength(state, id))) continue
    if (siege.sections?.some(({ id, wallId }) => walls.has(wallId) && !battleWallSectionStrength(state, id))) continue
    if (siege.towers?.some((tower) => tower.layer === layer && (state.towerStrengths?.[tower.id] ?? tower.strength) <= 0)) continue
    return true
  }
  return false
}

export function findBattleRoute(state: BattleState, start: BattlePoint, target: BattlePoint, terrain?: BattleTerrain, clearance = 2,
  { maxSampleDistance = 2 }: { maxSampleDistance?: number } = {}): BattlePoint[] | null {
  if (!Number.isFinite(battleTravelCost(state, target, terrain))) return null
  const costOf = (from: BattlePoint, to: BattlePoint) => segmentCost(state, from, to, terrain, clearance, maxSampleDistance)
  const straight = costOf(start, target)
  if (!Number.isFinite(straight) && separatedByIntactRing(state, start, target)) return null
  const maxShortcutCost = distance(start, target) * MIN_BATTLE_TRAVEL_COST + EPSILON
  if (straight <= maxShortcutCost || (!terrain && Number.isFinite(straight))) return [target]

  const { columns, rows, edges } = terrainGrid(state, terrain, clearance, maxSampleDistance)
  const size = columns * rows
  const localRadius = GRID_SIZE * Math.SQRT2 + EPSILON
  const pointFor = (id: number): BattlePoint => [id % columns * GRID_SIZE, Math.floor(id / columns) * GRID_SIZE]
  const costs = new Float64Array(size).fill(Infinity)
  const lengths = new Float64Array(size).fill(Infinity)
  const previous = new Int32Array(size).fill(-1)
  const queue = new SearchQueue()
  let bestCost = straight
  let bestLength = Number.isFinite(straight) ? distance(start, target) : Infinity
  let bestNode = -1

  function enqueue(id: number, cost: number, length: number, from: number): void {
    if (cost > costs[id] || (cost === costs[id] && length >= lengths[id])) return
    const priority = cost + distance(pointFor(id), target) * MIN_BATTLE_TRAVEL_COST
    if (!Number.isFinite(priority) || priority > bestCost) return
    costs[id] = cost
    lengths[id] = length
    previous[id] = from
    queue.push({ id, priority, cost, length })
  }

  const startX = Math.floor(start[0] / GRID_SIZE)
  const startZ = Math.floor(start[1] / GRID_SIZE)
  for (let z = Math.max(0, startZ - 1); z < Math.min(rows, startZ + 3); z++) {
    for (let x = Math.max(0, startX - 1); x < Math.min(columns, startX + 3); x++) {
      const id = z * columns + x
      const point = pointFor(id)
      const length = distance(start, point)
      if (length <= localRadius) enqueue(id, costOf(start, point), length, -1)
    }
  }

  for (let current = queue.pop(); current; current = queue.pop()) {
    const { id, cost, length, priority } = current
    if (priority > bestCost) break
    if (cost !== costs[id] || length !== lengths[id]) continue
    const point = pointFor(id)
    const remaining = distance(point, target)
    if (remaining <= localRadius) {
      const total = cost + costOf(point, target)
      if (Number.isFinite(total) && (total < bestCost || (total === bestCost && length + remaining < bestLength))) {
        bestCost = total
        bestLength = length + remaining
        bestNode = id
      }
    }
    for (let n = 0; n < neighbors.length; n++) {
      const [dx, dz] = neighbors[n]
      const x = id % columns + dx
      const z = Math.floor(id / columns) + dz
      if (x < 0 || x >= columns || z < 0 || z >= rows) continue
      const next = z * columns + x
      const nextPoint = pointFor(next)
      const edge = Math.min(id, next) * size + Math.max(id, next)
      let weight = edges.get(edge)
      if (weight === undefined) {
        weight = costOf(point, nextPoint)
        edges.set(edge, weight)
      }
      enqueue(next, cost + weight, length + distance(point, nextPoint), id)
    }
  }

  if (bestNode >= 0) return routeToNode(previous, bestNode, pointFor, target)
  return Number.isFinite(straight) ? [target] : null
}
