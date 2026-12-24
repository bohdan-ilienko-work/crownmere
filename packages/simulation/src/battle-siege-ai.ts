import type { BattleOrder, BattlePoint, BattleSiegeEntry, BattleState, BattleUnit, BattleWallSection } from './battle'
import { battleGateStrength, battleWallSectionStrength, compareBattleIds, distance, insideBattleCourt, scale, add } from './battle-navigation'
import { landUnitIsHeavyEngine, landUnitIsLobArtillery, landUnitIsRangedSiege, siegeStrike, siegeWeaponProfile } from './battle-siege-weapons'

export const siegeEngine = (unit: BattleUnit) => landUnitIsHeavyEngine(unit.kind)

type BreachingOrder = Extract<BattleOrder, { type: 'gate' | 'wall-section' }>
interface BreachingTarget {
  id: string
  order: BreachingOrder
  position: BattlePoint
  strength: number
  resistance?: number
  width: number
}

/** Estimate seconds to open a route. Traffic and exposure are priced in the same units. */
export function rankBombardment(state: BattleState, engine: BattleUnit, gates: readonly BattleSiegeEntry[],
  sections: readonly BattleWallSection[], observed: readonly BattleUnit[], assigned: ReadonlyMap<string, number>,
  speed: number, reach: number, volleySeconds: number, canFire?: (target: BreachingTarget) => boolean) {
  const targets: BreachingTarget[] = gates.map(({ id, position, openingWidth, damageResistance }) => ({
    id, order: { type: 'gate', gateId: id }, position, strength: battleGateStrength(state, id),
    resistance: damageResistance ?? state.spec.gate?.damageResistance, width: openingWidth,
  }))
  for (const section of sections) {
    targets.push({ id: section.id, order: { type: 'wall-section', sectionId: section.id },
      position: scale(add(section.from, section.to), 0.5), strength: battleWallSectionStrength(state, section.id),
      resistance: section.damageResistance, width: distance(section.from, section.to) })
  }
  const style = state.spec.aiTemperaments?.attacker
  const risk = style === 'aggressive' ? 0.5 : style === 'cautious' ? 1.5 : 1
  const artillery = landUnitIsRangedSiege(engine.kind)
  const lobbed = landUnitIsLobArtillery(engine.kind) ? siegeWeaponProfile(engine.kind) : undefined
  const advancing = lobbed ? state.units.filter(ally => ally.side === engine.side && !ally.routed && ally.strength > 0
    && !ally.commander && !siegeEngine(ally) && ally.kind !== 'B' && ally.kind !== 'RB') : []
  return targets.filter((target) => target.strength > 0).map((target) => {
    const damage = Math.max(1, Math.round(siegeStrike(engine.kind, target.order.type === 'gate')
      * (1 - Math.min(0.75, Math.max(0, target.resistance ?? 0)))))
    const gap = distance(engine.position, target.position)
    const march = lobbed ? canFire?.(target) ? 0 : Math.max(7, gap - reach, lobbed.minimumRange + 5 - gap) / speed
      : Math.max(0, gap - reach) / speed
    const attacks = Math.ceil(target.strength / damage)
    const traffic = assigned.get(target.id) ?? 0
    // Artillery may share a target. Two rams can work abreast, a third only jams the opening.
    const jam = lobbed && attacks === 1 && traffic ? 13 : artillery ? (traffic > 1 ? 6 : 0) : traffic >= 2 ? 40 : traffic * 4
    let exposure = 0
    for (const enemy of observed) {
      const proximity = distance(enemy.position, target.position)
      if (proximity > 32) continue
      const danger = (1 - proximity / 32) * enemy.strength / 100
      // Toppling a staffed section also removes the defenders' height advantage.
      if (artillery && enemy.wallStationId && proximity < 8 && target.order.type === 'wall-section') exposure -= 5
      else if (!artillery) exposure += danger * (enemy.wallStationId ? 5 : 3)
    }
    const approach = advancing.length ? Math.min(...advancing.map(ally => distance(ally.position, target.position))) : 0
    const depth = state.spec.gate ? distance(target.position, state.spec.gate.courtyard) : 0
    const passage = lobbed ? Math.min(7, approach * 0.05) + depth * 0.025 + Math.max(0, 10 - target.width) * 0.7 : 0
    const score = march + attacks * volleySeconds + jam + exposure * risk + gap * 0.035 + passage
    return { ...target, score }
  }).sort((a, b) => a.score - b.score || compareBattleIds(a, b))
}

/** Cover likely breakthroughs with the nearest free line infantry, retaining a central reserve. */
export function assignBreachGuards(state: BattleState, pickets: BattleUnit[], observed: readonly BattleUnit[],
  entries: readonly BattleSiegeEntry[]) {
  const watch = new Map<string, BattleSiegeEntry>()
  const approaches = entries.map((entry) => {
    const open = entry.kind === 'gate' && !battleGateStrength(state, entry.id)
    let pressure = 0
    for (const enemy of observed) {
      if (enemy.commander) continue
      const gap = distance(entry.position, enemy.position)
      if (gap > (open ? 58 : 38)) continue
      const weight = open ? 1 : siegeEngine(enemy) ? 2 : 0.5
      pressure += weight * (1 - gap / (open ? 58 : 38)) * enemy.strength / 100
    }
    return { entry, score: pressure * (open ? 2 : 1) }
  }).filter(({ score }) => score > 0.3)
    .sort((a, b) => b.score - a.score || compareBattleIds(a.entry, b.entry))
  for (const { entry } of approaches) {
    const inner = insideBattleCourt(state, entry.inside, 'inner')
    const closest = pickets.filter((unit) => insideBattleCourt(state, unit.position, 'inner') === inner
      && distance(entry.inside, unit.position) < 90)
      .sort((a, b) => distance(a.position, entry.inside) - distance(b.position, entry.inside) || compareBattleIds(a, b))[0]
    if (!closest) continue
    watch.set(closest.id, entry)
    pickets.splice(pickets.indexOf(closest), 1)
    if (!pickets.length) break
  }
  return watch
}

/** Match the nearest available street patrols to each incursion. The stronghold
 * can be over a hundred steps from the outer wards, so reason per ring. */
export function streetDefence(state: BattleState, troops: BattleUnit[], invaders: BattleUnit[],
  reserve: number, ranged: (unit: BattleUnit) => boolean, bonus: (unit: BattleUnit, enemy: BattleUnit) => number) {
  const assignments = new Map<string, BattleUnit>()
  const center = state.spec.gate!.courtyard
  const style = state.spec.aiTemperaments?.defender
  const radius = style === 'aggressive' ? 120 : style === 'cautious' ? 85 : 100
  const core = troops.filter(u => distance(u.position, center) <= 35).slice(0, reserve)
  const inner = new Set([...troops, ...invaders].filter(u => insideBattleCourt(state, u.position, 'inner')))
  const options = []
  for (const enemy of invaders) {
    const urgency = Math.max(0, 42 - distance(enemy.position, center))
    for (const unit of troops) {
      if (inner.has(enemy) !== inner.has(unit)) continue
      const gap = distance(unit.position, enemy.position)
      const bow = ranged(unit)
      if (gap > radius + (bow ? 40 : 0)) continue
      if (core.includes(unit) && !urgency && gap > (bow ? 52 : 18)) continue
      // An existing interception should survive small changes in relative distance.
      const current = unit.order.type === 'attack' && unit.order.targetId === enemy.id
      const cost = gap - urgency - bonus(unit, enemy) * 4 - (current ? 14 : 0) - (gap < 10 ? 150 : 0)
      options.push({ unit, enemy, cost, bow })
    }
  }
  const lines = new Map<string, number>(), bows = new Map<string, number>()
  for (const { unit, enemy, bow } of options.sort((a, b) => a.cost - b.cost)) {
    if (assignments.has(unit.id)) continue
    const load = bow ? bows : lines
    const count = load.get(enemy.id) ?? 0
    if (count >= 2) continue
    assignments.set(unit.id, enemy)
    load.set(enemy.id, count + 1)
  }
  return assignments
}
