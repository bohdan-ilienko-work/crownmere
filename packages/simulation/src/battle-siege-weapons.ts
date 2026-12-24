import type { LandUnitKind } from './battle'

export type RangedSiegeKind = 'BAL' | 'CAT' | 'TREB'
export type LobArtilleryKind = Exclude<RangedSiegeKind, 'BAL'>

interface SiegeWeaponProfile {
  range: number
  structureRange: number
  minimumRange: number
  reloadTicks: number
  arcHeight: number
  launchHeight: number
  wallDamage: number
  gateDamage: number
  towerDamage: number
  splashRadius: number
  splashDamageMultiplier: number
  looseDamageMultiplier: number
}

const weapons: Record<RangedSiegeKind, Readonly<SiegeWeaponProfile>> = {
  BAL: { range: 98, structureRange: 96, minimumRange: 12, reloadTicks: 40, arcHeight: 0, launchHeight: 0,
    wallDamage: 16, gateDamage: 12, towerDamage: 16, splashRadius: 0, splashDamageMultiplier: 0, looseDamageMultiplier: 0.7 },
  CAT: { range: 68, structureRange: 68, minimumRange: 14, reloadTicks: 68, arcHeight: 10, launchHeight: 2,
    wallDamage: 19, gateDamage: 15, towerDamage: 19, splashRadius: 14, splashDamageMultiplier: 0.55, looseDamageMultiplier: 0.42 },
  TREB: { range: 136, structureRange: 146, minimumRange: 28, reloadTicks: 104, arcHeight: 19, launchHeight: 4,
    wallDamage: 52, gateDamage: 29, towerDamage: 48, splashRadius: 8, splashDamageMultiplier: 0.35, looseDamageMultiplier: 0.62 },
}

export function landUnitIsHeavyEngine(kind: string | undefined): kind is 'S' | 'RAM' | RangedSiegeKind {
  return kind === 'S' || kind === 'RAM' || landUnitIsRangedSiege(kind)
}

export function landUnitIsRangedSiege(kind: string | undefined): kind is RangedSiegeKind {
  return kind === 'BAL' || landUnitIsLobArtillery(kind)
}

export function landUnitIsLobArtillery(kind: string | undefined): kind is LobArtilleryKind {
  return kind === 'CAT' || kind === 'TREB'
}

export function siegeWeaponProfile(kind: RangedSiegeKind): Readonly<SiegeWeaponProfile>
export function siegeWeaponProfile(kind: LandUnitKind): Readonly<SiegeWeaponProfile> | undefined
export function siegeWeaponProfile(kind: LandUnitKind): Readonly<SiegeWeaponProfile> | undefined {
  return landUnitIsRangedSiege(kind) ? weapons[kind] : undefined
}

export function siegeStrike(kind: LandUnitKind, gate: boolean): number {
  const weapon = siegeWeaponProfile(kind)
  if (weapon) return gate ? weapon.gateDamage : weapon.wallDamage
  if (gate) return kind === 'RAM' ? 18 : kind === 'S' ? 10 : 2
  return kind === 'RAM' ? 11 : 9
}
