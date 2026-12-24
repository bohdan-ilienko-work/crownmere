export const BATTLE_TICK_MS = 50
export const TICKS_PER_SECOND = 1000 / BATTLE_TICK_MS
export const PACED_BATTLE_TICKS = 600 * TICKS_PER_SECOND
export const CLASH_TICKS = 2 * TICKS_PER_SECOND

export const COURTYARD_RADIUS = 16
export const MELEE_RANGE = 10
export const EPSILON = 1e-8

export const WALL_STAIRS_TICKS = 30
export const WALL_ASSAULT_TICKS = 90
export const WALL_CREST = WALL_ASSAULT_TICKS / 2

export const BATTLE_ENGINEER_SUPPLIES = 3
export const BATTLE_CONSTRUCTIONS = {
  stakes: { name: 'Stakes', cost: 1, ticks: 80, radius: 6 },
  earthwork: { name: 'Earthwork', cost: 2, ticks: 120, radius: 7 },
} as const
