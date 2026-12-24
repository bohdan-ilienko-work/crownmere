import { worldToTactical } from './atlas';
import type { Point } from './atlas';
import { createBattle } from './battle';
import type { BattleSpec, BattleTerrain, LandUnitKind } from './battle';
import { battleReachability, dot, subtract } from './battle-navigation';
import { siegeWeaponProfile } from './battle-siege-weapons';
import { landWeatherModifiers } from './battle-weather';
import { distance, EPSILON } from './realm-land-routes';
import type { RealmLandEncounter } from './realm-model';
import { wallSegmentDistance } from './settlement-fortifications';
import { tacticalSettlementTerrain } from './settlement-plan';
import { planTacticalCamp, whiteBraidCampCity } from './tactical-camp';

export function realmBattleTerrain(encounter: Pick<RealmLandEncounter, 'field' | 'cityId' | 'mode' | 'battle'>): BattleTerrain {
  const assault = encounter.mode === 'assault';
  return tacticalSettlementTerrain(encounter.field, {
    cityId: assault ? encounter.cityId : undefined, gateOpen: assault, settlement: encounter.battle.settlement,
    naturalRelief: encounter.battle.naturalRelief, fieldCamp: encounter.battle.fieldCamp,
  });
}

export interface CampBattleRanks {
  columns: number;
  interval: number;
  lateral: number;
  firstLine: number;
  rowStep: number;
  direction: number;
  minimum: number;
  maximum?: number;
}

export function campBattleRanks(encounter: RealmLandEncounter, attackers: number, defenders: number,
  broadRanks: boolean, openingGap: number): readonly [CampBattleRanks, CampBattleRanks] | undefined {
  if (encounter.mode !== 'field' || encounter.battle.fieldCamp !== 'populated') return;
  const { field, battle } = encounter;
  const camp = planTacticalCamp(field, whiteBraidCampCity, 'populated');
  if (!camp || !battle.meeting) return;
  const meeting = battle.meeting;
  const [east, south] = battle.approach;
  const depth = (point: Point) => (point[0] - meeting[0]) * east + (point[1] - meeting[1]) * south;
  const center = worldToTactical(camp.center, field);
  const across = (center[1] - meeting[1]) * east - (center[0] - meeting[0]) * south;
  const campDepth = depth(center);
  // Use the camp only when it is on one army's side, near the actual point of contact.
  if (Math.abs(campDepth) < 24 || Math.hypot(campDepth, across) > 160) return;
  const forward = campDepth < 0 ? 1 : -1;
  const columns = broadRanks ? 12 : 5;
  const step = broadRanks ? 15 : 13;
  const minimum = 17 + Math.max(...camp.outline.map((point) => forward * depth(worldToTactical(point, field))));
  const files = Math.floor((forward === 1 ? attackers : defenders) / columns);
  const first = minimum + files * step;
  const lateral = Math.max(-34, Math.min(34, across));
  const home = { columns, interval: broadRanks ? 20 : 17, lateral, firstLine: forward * first, rowStep: -forward * step,
    direction: forward, minimum, ...(openingGap ? { maximum: first + 2 } : {}) };
  const farLine = Math.max(64, first + Math.max(56, openingGap + 10));
  const rival = { columns, interval: broadRanks ? 18 : 15, lateral, firstLine: forward * farLine, rowStep: forward * (broadRanks ? 18 : 16),
    direction: forward, minimum: farLine - 8 };
  return forward === 1 ? [home, rival] : [rival, home];
}

export interface OpeningRoom {
  fieldGap: number;
  gateBuffer: number;
  artilleryBuffer: number;
}

export function siegeOpeningClearance(battle: BattleSpec, room: OpeningRoom, kind: LandUnitKind): number {
  const weapon = siegeWeaponProfile(kind);
  return weapon ? Math.max(room.gateBuffer, room.artilleryBuffer + weapon.structureRange * landWeatherModifiers(battle.weather, kind).range)
    : room.gateBuffer;
}

export function openingZone(battle: BattleSpec, attacker: boolean, room: OpeningRoom, ranks?: CampBattleRanks) {
  const meeting = battle.meeting!;
  const walls = (battle.siege?.walls ?? []).filter(({ layer }) => layer === 'outer');
  const towers = (battle.siege?.towers ?? []).filter(({ layer }) => layer === 'outer');
  return (point: Point, kind: LandUnitKind) => {
    const depth = dot(subtract(point, meeting), battle.approach);
    if (ranks) return depth * ranks.direction >= ranks.minimum - EPSILON
      && depth * ranks.direction <= (ranks.maximum ?? Infinity) + EPSILON;
    if (!battle.gate) return !room.fieldGap || depth * (attacker ? -1 : 1) >= room.fieldGap / 2 - EPSILON;
    if (!attacker || !room.gateBuffer) return true;
    const clearance = siegeOpeningClearance(battle, room, kind);
    return -depth >= 5 - EPSILON && distance(point, battle.gate.position) >= clearance - EPSILON
      && walls.every(({ from, to }) => wallSegmentDistance(point, from, to) >= clearance - EPSILON)
      && towers.every(({ position, radius }) => distance(point, position) - radius >= clearance - EPSILON);
  };
}

export function siegeDeploymentTerrain(encounter: RealmLandEncounter) {
  const { battle } = encounter;
  const terrain = realmBattleTerrain(encounter);
  if (!battle.gate || !battle.settlement) return { terrain };
  const state = createBattle(battle);
  // Both armies use the same reachability grid with the breach and inner passages open.
  state.gateStrength = 0;
  for (const entry of battle.siege?.entries ?? []) {
    if (entry.kind === 'gate' && state.gateStrengths
      && battle.siege?.walls?.some((wall) => wall.id === entry.wallId && wall.layer === 'inner')) {
      state.gateStrengths[entry.id] = 0;
    }
  }
  return { terrain, state, connected: battleReachability(state, battle.gate.courtyard, terrain) };
}
