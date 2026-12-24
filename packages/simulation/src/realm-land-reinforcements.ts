import { provinceAt, worldToTactical } from './atlas';
import type { Point } from './atlas';
import { BATTLE_COMMANDER_GUARD, BATTLE_TICK_MS, createBattle, landUnitCanFight, LAND_UNITS } from './battle';
import type { BattleReinforcement, BattleUnitSpec } from './battle';
import { battleReachability, insideBattleCourt } from './battle-navigation';
import { footprintFits } from './battle-placement';
import { getDiplomaticPair, treatyPartner } from './diplomacy';
import { factionTraditionBonus } from './faction-traditions';
import { heroBattleEffects, heroForGroup } from './heroes';
import { realmArmySupport } from './realm-agents';
import { battlefieldDrill } from './realm-drill';
import { realmBattleTerrain } from './realm-land-deployment-zones';
import { atWar, authorizedRealmRoute, directLegal, direction, distance, realmFaction } from './realm-land-routes';
import { realmArmyOnLand } from './realm-model';
import type { RealmLandEncounter, RealmState, RealmUnit } from './realm-model';

// Strategic steps, including the cost of detours to a ford or a bridge.
export const REINFORCEMENT_RANGE = 42;
export const MAX_RELIEF_COST = 52;

function reinforcementEntries(encounter: RealmLandEncounter, source: Point, count: number, occupied: Point[]): Point[] {
  const { battle } = encounter;
  const [width, height] = battle.size;
  const center = battle.meeting!;
  const from = worldToTactical(source, encounter.field);
  const bearing = direction(center, from);
  const terrain = realmBattleTerrain(encounter);
  const scene = createBattle(battle);
  // Both sides must be able to reach the fighting outside the walls, even
  // when the besieged city's only defenders are inside the citadel.
  const target = battle.units.find(({ side }) => side === 'attacker')!.position;
  const connected = battleReachability(scene, target, terrain);
  const legal = (p: Point) => p[0] > 0 && p[1] > 0 && p[0] < width && p[1] < height
    && Number.isFinite(terrain.costAt(p)) && (!battle.gate || !insideBattleCourt(scene, p));
  const result: Point[] = [];
  const candidates: { p: Point; score: number }[] = [];
  // Prefer the edge facing the approaching army. At a cliff or coast,
  // follow the edge to a landing or fall back inland on the same flank.
  for (let inset = 9; inset < Math.min(width, height) * 0.41; inset += 16) {
    const offer = (p: Point) => {
      const axes = direction(center, p);
      const similarity = axes[0] * bearing[0] + axes[1] * bearing[1];
      if (similarity < -0.15 || distance(p, center) < 70) return;
      candidates.push({ p, score: (1 - similarity) * 172 + inset });
    };
    for (let x = inset; x <= width - inset; x += 16) { offer([x, inset]); offer([x, height - inset]); }
    for (let y = inset + 16; y < height - inset; y += 16) { offer([inset, y]); offer([width - inset, y]); }
  }
  candidates.sort((a, b) => a.score - b.score);
  for (const { p } of candidates) {
    if (occupied.some((other) => distance(p, other) < 14) || result.some((other) => distance(p, other) < 14)
      || !footprintFits(p, 4, legal)) continue;
    const adjacent = result.some((other) => distance(p, other) < 26 && directLegal(p, other, (q) => footprintFits(q, 2, legal), 1));
    if (!adjacent && !connected(p)) continue;
    result.push(p);
    if (result.length === count) break;
  }
  return result;
}

// A defensive pact grants local relief through the beneficiary's land, not
// general passage. An alliance must never silently break peace with a third
// party. Unclaimed towns have no treaty obligations.
function reliefPartner(state: RealmState, principal: number | null, enemy: number | null): number | undefined {
  if (principal === null) return;
  const ally = treatyPartner(state.diplomacy, principal, 'alliance');
  if (ally === undefined || ally === enemy || realmFaction(state, ally)?.eliminated !== false
    || !atWar(state, ally, enemy)) return;
  const pair = getDiplomaticPair(state.diplomacy, principal, ally);
  if (pair?.status !== 'peace' || !pair.treaties.some(({ kind, terminatesAfter }) =>
    kind === 'alliance' && (terminatesAfter ?? Infinity) >= state.round)) return;
  return ally;
}

function reliefPartners(state: RealmState, principal: number | null, enemy: number | null, encounter: RealmLandEncounter) {
  const partners = new Set<number>();
  const ally = reliefPartner(state, principal, enemy);
  if (ally !== undefined) partners.add(ally);
  const cityId = encounter.cityId ?? provinceAt(encounter.point)?.id;
  for (const pledge of state.landAidPledges ?? []) {
    if (pledge.beneficiary === principal && pledge.enemy === enemy && pledge.cityId === cityId && pledge.expiresRound >= state.round
      && !atWar(state, pledge.donor, pledge.beneficiary) && atWar(state, pledge.donor, pledge.enemy)
      && atWar(state, pledge.beneficiary, pledge.enemy) && realmFaction(state, pledge.donor)?.eliminated === false
      && state.cities.some(({ id, owner }) => id === cityId && owner === principal)) partners.add(pledge.donor);
  }
  return partners;
}

export function enlistReinforcements(state: RealmState, encounter: RealmLandEncounter): BattleReinforcement[] {
  const { attackerId, defenderId, attackerFaction, defenderFaction, point, battle } = encounter;
  const occupied = battle.units.map(({ position }) => position);
  const attackerAllies = reliefPartners(state, attackerFaction, defenderFaction, encounter);
  const defenderAllies = reliefPartners(state, defenderFaction, attackerFaction, encounter);
  const waves: BattleReinforcement[] = [];
  for (const army of state.armies) {
    if (army.id === attackerId || army.id === defenderId || !realmArmyOnLand(army) || army.retreated
      || army.cityId || army.siegeCityId || distance(army.position, point) > REINFORCEMENT_RANGE) continue;
    const attacking = army.faction === attackerFaction || attackerAllies.has(army.faction);
    if (!attacking && army.faction !== defenderFaction && !defenderAllies.has(army.faction)) continue;
    const principal = attacking ? attackerFaction : defenderFaction;
    const allied = army.faction !== principal;
    const troops = army.units.filter(({ strength }) => strength > 0);
    if (!troops.some(({ kind }) => landUnitCanFight(kind))) continue;
    const passage = allied ? principal : attacking ? defenderFaction : attackerFaction;
    const route = authorizedRealmRoute(state, army.faction, army.position, point, passage ?? undefined);
    if (!route || route.cost > MAX_RELIEF_COST) continue;
    const side = attacking ? 'attacker' : 'defender';
    const hero = heroForGroup(state.heroes, army.id);
    const guard = hero?.profession === 'general' ? hero : undefined;
    const positions = reinforcementEntries(encounter, army.position, troops.length + Number(!!guard), occupied);
    if (positions.length !== troops.length + Number(!!guard)) continue;
    occupied.push(...positions);
    const morale = realmArmySupport(state, army.id).morale;
    const effects = (strength: number, baseMorale: number, unit?: RealmUnit) => {
      const drill = unit && battlefieldDrill(state, army.faction, unit.kind);
      const archeryMorale = unit?.kind === 'B' ? factionTraditionBonus(army.faction, 'bow-morale') : 0;
      return heroBattleEffects(hero, {
        strength, morale: baseMorale + morale + archeryMorale + (drill?.morale ?? 0), factionShield: drill?.shield,
        defendingHome: !allied && !attacking && encounter.mode === 'assault',
      });
    };
    const units: BattleUnitSpec[] = troops.map((unit, i) => ({
      ...unit, side, position: positions[i], facing: direction(positions[i], battle.meeting!),
      ...effects(unit.strength, LAND_UNITS[unit.kind].morale, unit),
      rally: army.faction === 1 && (unit.kind === 'L' || unit.kind === 'P'),
    }));
    if (guard) {
      const position = positions[troops.length];
      units.push({ id: 'commander-' + guard.id, kind: 'R', side, position, strength: 100,
        facing: direction(position, battle.meeting!), commander: { id: guard.id, name: guard.name },
        ...effects(100, BATTLE_COMMANDER_GUARD.morale) });
    }
    const seconds = 6 + Math.ceil(route.cost * 0.55);
    waves.push({ armyId: army.id, name: hero?.name ?? 'Reserves', side, faction: army.faction,
      ...(allied ? { allied: true } : {}), arrivalTick: seconds * (1000 / BATTLE_TICK_MS), units });
  }
  return waves.sort((a, b) => a.arrivalTick - b.arrivalTick || a.armyId.localeCompare(b.armyId));
}
