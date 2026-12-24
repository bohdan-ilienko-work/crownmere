import type { BattleState, BattleUnit, LandUnitKind } from './battle-model'
import { compareBattleIds, distance } from './battle-navigation'
import { battleRangeAtHeight, battleUnitAttackRange } from './battle-targeting'
import { BATTLE_COMMANDER_GUARD, battleUnitCombatKind, LAND_UNITS, landUnitIsCavalry } from './battle-units'

export function classBonus(kind: LandUnitKind, enemy: LandUnitKind, loose = false): number {
  if (kind === 'L' && enemy === 'P') return 2
  if (kind === 'P' && landUnitIsCavalry(enemy)) return loose ? 2 : 5
  if (kind === 'RS' && landUnitIsCavalry(enemy)) return 4
  if (kind === 'RW' && (enemy === 'L' || enemy === 'ENG')) return 2
  if (kind === 'RW' && enemy === 'B') return 3
  if (kind === 'R' && enemy === 'B') return 3
  return 0
}

// At the lip of a ladder only the leading files can fight. Use the same
// simultaneous damage, shield, morale and rout pass as the ground battle.
export function meleeAttack(unit: BattleUnit): number {
  const kind = battleUnitCombatKind(unit)
  if (kind === 'B' || kind === 'RB') return LAND_UNITS[kind].dagger
  return unit.commander ? BATTLE_COMMANDER_GUARD.attack : LAND_UNITS[kind].attack
}

export function combatReadiness(unit: BattleUnit): number {
  const formation = unit.formation === 'column' && !unit.wallStationId && !unit.wallTraversal ? 0.85 : 1
  return formation * (1 - 0.002 * (unit.fatigue ?? 0))
}

export function parapetDamage(unit: BattleUnit, target: BattleUnit): number {
  const defending = unit.side === 'defender'
  const leverage = defending ? 1 : 0.65
  const kind = battleUnitCombatKind(unit)
  const targetKind = battleUnitCombatKind(target)
  const thrust = defending && kind === 'P' ? 3 : 0
  const power = (meleeAttack(unit) + thrust + classBonus(kind, targetKind)) * leverage * combatReadiness(unit)
  const armor = LAND_UNITS[targetKind].defense * 0.7
  return Math.max(1, Math.round(power * (100 + unit.strength) / 200 - armor))
}

export function parapetResolve(unit: BattleUnit): number {
  const power = (meleeAttack(unit) + LAND_UNITS[battleUnitCombatKind(unit)].defense) * combatReadiness(unit)
  return power * unit.strength * (50 + unit.morale) * (unit.side === 'defender' ? 1.35 : 1)
}

export interface ClashImpact {
  damage: number
  arrowDamage: number
  strongestArrow: number
  contact: boolean
  rear: boolean
  sources: number
  ambush: boolean
  interruptsLadder: boolean
  footDamage?: number
  mountedHorseLosses?: number
  damageSources?: { unit: BattleUnit; damage: number; arrow: boolean }[]
}

export function emptyImpact(): ClashImpact {
  return { damage: 0, arrowDamage: 0, strongestArrow: 0, contact: false,
    rear: false, sources: 0, ambush: false, interruptsLadder: false }
}

export function arrowPowerAtRange(state: BattleState, unit: BattleUnit, target: BattleUnit, elevation: number): number {
  const maximum = battleRangeAtHeight(battleUnitAttackRange(state, unit), elevation, Boolean(state.spec.siege?.walls?.length))
  const distanceFraction = distance(unit.position, target.position) / maximum
  const falloff = Math.max(0, Math.min(1, (distanceFraction - 0.4) / 0.6))
  return 1 - falloff * 0.42
}

export function volleyDamage(impact: ClashImpact): { damage: number; arrows: number } {
  const overlapping = impact.arrowDamage - impact.strongestArrow
  // The leading volley can cover the entire target. More flights overlap its footprint.
  const arrows = impact.strongestArrow + Math.round(24 * overlapping / (24 + overlapping))
  return { damage: impact.damage - impact.arrowDamage + arrows, arrows }
}

export function addClashDamage(state: BattleState, impact: ClashImpact, damage: number, unit?: BattleUnit, arrow = false): void {
  impact.damage += damage
  impact.sources++
  if (arrow) {
    impact.arrowDamage += damage
    impact.strongestArrow = Math.max(impact.strongestArrow, damage)
  }
  if (state.trackCombatStats && unit) (impact.damageSources ??= []).push({ unit, damage, arrow })
}

export function creditClashLosses(impact: ClashImpact, arrowDamage: number, losses: number, counter: 'kills' | 'enginesDestroyed'): void {
  const sources = impact.damageSources
  if (!sources?.length) return
  if (sources.length === 1) {
    const [{ unit }] = sources
    unit[counter] = (unit[counter] ?? 0) + losses
    return
  }
  const leadingArrow = sources.filter(({ arrow }) => arrow)
    .sort((a, b) => b.damage - a.damage || compareBattleIds(a.unit, b.unit))[0]
  const arrowOverlap = impact.arrowDamage - impact.strongestArrow
  const weightScale = Math.max(1, arrowOverlap)
  const weights = new Map<BattleUnit, number>()
  for (const source of sources) {
    // The leading volley applies in full. Supporting volleys share the
    // reduced contribution used by the damage calculation.
    const weight = source.damage * (source.arrow && source !== leadingArrow ? arrowDamage - impact.strongestArrow : weightScale)
    weights.set(source.unit, (weights.get(source.unit) ?? 0) + weight)
  }
  const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0)
  const shares = [...weights].map(([unit, weight]) => ({
    unit, whole: Math.floor(losses * weight / total), remainder: losses * weight % total,
  }))
  // Whole figures lost to a simultaneous strike go to the largest shares
  // first, with stable IDs breaking ties. Shielded damage and overkill add nothing.
  const remaining = losses - shares.reduce((sum, share) => sum + share.whole, 0)
  shares.sort((a, b) => b.remainder - a.remainder || compareBattleIds(a.unit, b.unit))
  for (const [index, { unit, whole }] of shares.entries()) {
    const credited = whole + Number(index < remaining)
    if (credited) unit[counter] = (unit[counter] ?? 0) + credited
  }
}
