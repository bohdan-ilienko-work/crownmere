import type { LandUnitKind } from './battle';
import type { ShipKind } from './naval-navigation';

export const BATTLE_WEATHERS = ['clear', 'rain', 'mist', 'frost', 'drought', 'snow', 'storm'] as const;
export type BattleWeather = typeof BATTLE_WEATHERS[number];

interface LandWeatherModifiers {
  speed: number;
  range: number;
  ranged: number;
  melee: number;
  fatigue: number;
}

interface LandConditions {
  foot?: number;
  horse?: number;
  wheel?: number;
  bowRange?: number;
  bowPower?: number;
  ballistaRange?: number;
  artilleryRange?: number;
  mountedMelee?: number;
  fatigue?: number;
  ladenFatigue?: number;
}

// Build once. Movement, range checks and target scoring all use the same factors every tick.
function land({ foot = 1, horse = 1, wheel = 1, bowRange = 1, bowPower = 1, ballistaRange = 1, artilleryRange = ballistaRange,
  mountedMelee = 1, fatigue = 1, ladenFatigue = fatigue }: LandConditions = {}) {
  const infantry = { speed: foot, range: 1, ranged: 1, melee: 1, fatigue };
  const rider = { ...infantry, speed: horse, melee: mountedMelee, fatigue: ladenFatigue };
  const siege = { ...infantry, speed: wheel };
  const artillery = { ...siege, range: artilleryRange, fatigue: ladenFatigue };
  const bow = { range: bowRange, ranged: bowPower };
  return {
    M: infantry, L: infantry, P: infantry, ENG: infantry, H: { ...infantry, fatigue: ladenFatigue },
    B: { ...infantry, ...bow }, R: rider, RS: rider, RW: rider, RB: { ...rider, ...bow },
    S: siege, RAM: siege, BAL: { ...siege, range: ballistaRange }, CAT: artillery, TREB: artillery,
  } satisfies Record<LandUnitKind, LandWeatherModifiers>;
}

const landConditions = {
  clear: land(),
  rain: land({ horse: 0.88, wheel: 0.82, bowRange: 0.9, bowPower: 0.88, ballistaRange: 0.94, artilleryRange: 0.97 }),
  mist: land({ bowRange: 0.7, ballistaRange: 0.7 }),
  frost: land({ horse: 0.9, mountedMelee: 0.9, wheel: 1.05 }),
  drought: land({ fatigue: 1.2, ladenFatigue: 1.4, wheel: 1.08 }),
  snow: land({ foot: 0.92, horse: 0.8, wheel: 0.76, bowRange: 0.85, ballistaRange: 0.85 }),
  storm: land({ horse: 0.84, wheel: 0.8, bowRange: 0.75, bowPower: 0.82, ballistaRange: 0.85, artilleryRange: 0.9 }),
} satisfies Record<BattleWeather, ReturnType<typeof land>>;

/** Use the current combat kind so a dismounted rider gets infantry modifiers. */
export function landWeatherModifiers(weather: BattleWeather | undefined, kind: LandUnitKind): Readonly<LandWeatherModifiers> {
  return landConditions[weather ?? 'clear'][kind];
}

function sea(boat: number, swift: number, barge: number, range = 1) {
  return { range, boat: { speed: boat, range }, swift: { speed: swift, range }, barge: { speed: barge, range } };
}

const seaConditions = {
  clear: sea(1, 1, 1),
  rain: sea(0.96, 0.92, 0.94, 0.95),
  mist: sea(0.96, 0.9, 0.94, 0.7),
  frost: sea(0.94, 0.94, 0.88),
  drought: sea(1, 0.9, 0.86),
  snow: sea(0.88, 0.84, 0.82, 0.85),
  storm: sea(0.78, 0.7, 0.88, 0.8),
} satisfies Record<BattleWeather, ReturnType<typeof sea>>;

export function navalWeatherModifiers(weather: BattleWeather | undefined, kind: ShipKind): Readonly<{ speed: number; range: number }> {
  return seaConditions[weather ?? 'clear'][kind];
}

export function navalWeatherRange(weather?: BattleWeather): number {
  return seaConditions[weather ?? 'clear'].range;
}
