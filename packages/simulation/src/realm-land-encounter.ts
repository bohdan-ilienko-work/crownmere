import { atlas, battleWindow, cityCourtyard, crossings, provinceAt, worldToTactical } from './atlas';
import type { Point } from './atlas';
import { battleBaseAttackRange, battleRangeAtHeight } from './battle';
import type { BattleAITemperament, BattleSpec } from './battle';
import { BATTLE_FRONT_GATE } from './battle-navigation';
import type { BattleWeather } from './battle-weather';
import { heroForGroup } from './heroes';
import { cityFortification } from './realm-development';
import { realmRulerProfile } from './realm-dynasty';
import { deployRealmBattleOpening } from './realm-land-deployment';
import { landRetreatOptions } from './realm-land-march';
import { enlistReinforcements } from './realm-land-reinforcements';
import { add, direction, distance, EPSILON, pointAlong, province } from './realm-land-routes';
import { realmArmyOnLand } from './realm-model';
import type { RealmArmy, RealmCity, RealmLandEncounter, RealmState, RealmUnit } from './realm-model';
import { realmCityDamage } from './realm-tax';
import { realmBattleWeather } from './realm-weather';
import { planSettlement } from './settlement-plan';

function battleLeadership(state: RealmState, faction: number | null, army?: RealmArmy): BattleAITemperament {
  if (faction === null) return 'balanced';
  const commander = army?.faction === faction ? heroForGroup(state.heroes, army.id) : undefined;
  if (commander?.profession === 'general') {
    if (commander.trait === 'initiative') return 'aggressive';
    if (commander.trait === 'careful') return 'cautious';
  }
  const temperament = realmRulerProfile(state, faction)?.temperament;
  if (temperament === 'hotheaded') return 'aggressive';
  return temperament === 'friendly' || temperament === 'deceitful' ? 'cautious' : 'balanced';
}

interface RealmLandBattleOptions {
  broadRanks?: boolean;
  ambush?: boolean;
  weather?: BattleWeather;
}

export function prepareRealmLandBattle(state: RealmState, id: string, attacker: RealmArmy,
  mode: RealmLandEncounter['mode'], defender?: RealmArmy, city?: RealmCity, options: RealmLandBattleOptions = {}): RealmLandEncounter | null {
  if (!realmArmyOnLand(attacker) || (defender && !realmArmyOnLand(defender))) return null;
  const { broadRanks = false } = options;
  const exit = mode === 'sortie' && city ? province(city.id).gate : undefined;
  const attackerPosition = exit ?? attacker.position;
  const defenderPosition = mode === 'assault' && city ? province(city.id).gate : defender?.position;
  if (!defenderPosition) return null;
  const point = exit ?? (mode === 'assault' ? defenderPosition : pointAlong(attackerPosition, defenderPosition, 0.5));
  let axis = distance(attackerPosition, defenderPosition) > EPSILON ? direction(attackerPosition, defenderPosition) : attacker.lastApproach ?? [1, 0];
  if (exit && city && distance(exit, defenderPosition) <= EPSILON) {
    const court = cityCourtyard(province(city.id));
    axis = direction(pointAlong(court[2], court[3], 0.5), exit);
  }
  const settlement = mode === 'assault' && city && !state.tutorial ? planSettlement(city) : undefined;
  const defenderFaction = mode === 'assault' ? city?.owner ?? null : defender?.faction ?? null;
  const aiTemperaments = !state.tutorial ? {
    attacker: battleLeadership(state, attacker.faction, attacker),
    defender: battleLeadership(state, defenderFaction, defender),
  } : undefined;
  let courtAxis = axis;
  if (mode === 'assault' && city) {
    const court = cityCourtyard(province(city.id));
    courtAxis = settlement?.facing ?? direction(defenderPosition, pointAlong(court[2], court[3], 0.5));
  }
  const broadFortress = settlement && (distance(settlement.court[1], settlement.court[2]) > 43
    || distance(settlement.court[0], settlement.court[1]) > 50);
  const fieldCenter = settlement && (broadFortress || distance(point, settlement.gate) > 18)
    ? pointAlong(point, settlement.objective, 0.6) : point;
  const port = settlement?.port;
  const waterfront = port ? [port.shore, port.dock,
    ...port.boats.flatMap(([x, y]): Point[] => [[x - 3, y - 3], [x + 3, y + 3]])] : [];
  const weather = options.weather ?? realmBattleWeather(state, point, city?.id ?? provinceAt(point)?.id ?? provinceAt(attackerPosition)?.id);
  const defending = [...(defender?.units ?? []), ...(mode === 'assault' ? city?.garrison.filter(({ strength }) => strength > 0) ?? [] : [])];
  const crossing = crossings.some(({ center }) => distance(center, point) <= 5);
  const openField = !state.tutorial && mode === 'field' && !crossing && !options.ambush;
  const baseRange = (units: readonly RealmUnit[]) => Math.max(battleBaseAttackRange('B', weather),
    ...units.map(({ kind }) => battleBaseAttackRange(kind, weather)));
  // Give the lines ground to cross before even a downhill opening shot, and the siege crews a march to their firing positions.
  const fieldGap = openField ? Math.max(136, battleRangeAtHeight(Math.max(baseRange(attacker.units), baseRange(defending)), Infinity, false) + 24) : 0;
  const gateBuffer = settlement ? Math.max(90, battleRangeAtHeight(baseRange(defending), Infinity, true) + 14) : 0;
  const artilleryBuffer = battleRangeAtHeight(0, Infinity, true) + 14;
  const developedGround = broadFortress && settlement ? [
    ...settlement.buildings.flatMap(({ footprint }) => footprint),
    ...settlement.lanes.flatMap(({ centerline }) => centerline),
  ] : [];
  for (let size = 0; size < 3; size++) {
    const field = battleWindow(fieldCenter, size);
    const outside = ([x, y]: Point) => x < field.origin[0] || x > field.origin[0] + field.size[0]
      || y < field.origin[1] || y > field.origin[1] + field.size[1];
    const walls = settlement?.fortifications?.perimeter;
    if (walls?.some(outside) || (size < 2 && (waterfront.some(outside) || developedGround.some(outside)))) continue;
    const meeting = worldToTactical(settlement?.gate ?? point, field);
    const battle: BattleSpec = {
      id, kind: mode === 'assault' ? 'assault' : 'field', size: [field.size[0] * 4, field.size[1] * 4],
      approach: courtAxis, meeting, units: [], tacticalRules: 'paced', rangedRules: 'falloff', weather,
      ...(aiTemperaments ? { aiTemperaments } : {}),
      ...(state.tutorial ? {} : { moraleRules: 'witness', naturalRelief: true }),
      ...(!state.tutorial && mode !== 'assault' ? { fieldCamp: 'populated' } : {}),
      ...(settlement && city ? { settlement, settlementDamage: realmCityDamage(city) } : {}),
    };
    if (mode === 'assault' && city) {
      const scale = atlas.coordinates.tacticalUnitsPerStep;
      const resistance = cityFortification(city).gateProtection;
      battle.gate = { position: meeting, courtyard: settlement ? worldToTactical(settlement.objective, field) : add(meeting, courtAxis, 28),
        strength: city.gate, openingWidth: settlement ? settlement.openingWidth * scale : 8,
        wallWidth: settlement ? distance(settlement.court[0], settlement.court[1]) * scale : 44,
        depth: settlement ? distance(settlement.court[1], settlement.court[2]) * scale : 36,
        damageResistance: resistance };
      if (settlement?.siege) {
        const tactical = (point: Point) => worldToTactical(point, field);
        battle.siege = {
          walls: settlement.siege.walls?.map(({ from, to, id, layer, height, inward }) => ({
            id, layer, height, inward, from: tactical(from), to: tactical(to),
          })),
          sections: settlement.siege.sections?.map(({ id, wallId, from, to, strength: capacity, damageResistance }) => ({
            id, wallId, from: tactical(from), to: tactical(to), capacity, damageResistance,
            strength: Math.max(0, capacity - (city.fortificationDamage?.[id] ?? 0)),
          })),
          towers: settlement.siege.towers?.map(({ id, position, radius, layer, strength: capacity, damageResistance }) => ({
            id, layer, position: tactical(position), radius: radius * scale, capacity, damageResistance,
            strength: Math.max(0, capacity - (city.fortificationDamage?.[id] ?? 0)),
          })),
          entries: settlement.siege.entries.map(({ position, outside, inside, openingWidth, approach, strengthFactor, ...entry }) => {
            const factor = strengthFactor ?? 1;
            const capacity = Math.ceil(100 * factor);
            const strength = entry.id === BATTLE_FRONT_GATE ? city.gate
              : Math.max(0, capacity - (city.flankGateDamage?.[entry.id] ?? 0));
            return { ...entry, position: tactical(position), outside: tactical(outside), inside: tactical(inside), openingWidth: openingWidth * scale,
              approach: approach.map(tactical),
              ...(entry.kind === 'gate' ? { strength, capacity, damageResistance: resistance * factor } : {}) };
          }),
          wallPositions: settlement.siege.wallPositions.map(({ position, access, ...station }) => ({
            ...station, position: tactical(position), access: tactical(access),
          })),
        };
      }
    }
    const encounter: RealmLandEncounter = {
      kind: 'land', phase: 'choice', mode, id, attackerId: attacker.id, defenderId: defender?.id ?? null,
      attackerFaction: attacker.faction, defenderFaction,
      cityId: city?.id, point, field, battle, attackerPosition, defenderPosition,
      canRetreat: mode === 'field' && defender && !defender.retreated ? landRetreatOptions(state, defender, attacker.position, attacker.id, axis) : [],
    };

    const clearance = { fieldGap, gateBuffer, artilleryBuffer };
    if (!deployRealmBattleOpening(state, encounter, attacker, defender, defending, city, broadRanks, clearance, size === 2)) continue;
    if (!state.tutorial) {
      const reserves = enlistReinforcements(state, encounter);
      if (reserves.length) battle.reinforcements = reserves;
      const invitation = reserves.find(({ allied, faction }) => allied && faction === state.player);
      if (invitation) encounter.playerReliefSide = invitation.side;
    }
    return encounter;
  }
  return null;
}
