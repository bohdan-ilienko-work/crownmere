import { assignHero, releaseHero } from './heroes';
import type { Fleet } from './naval';
import { releaseRealmArmyAgents } from './realm-agents';
import { cityGuardKinds } from './realm-development';
import type { CityDevelopment } from './realm-development';
import { realmFaction } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmArmy, RealmCity, RealmState, RealmUnit } from './realm-model';
import { planSettlement } from './settlement-plan';

// The footprint is fixed by province, keep level and wall rank. A long siege
// should not rebuild a whole tactical map every time the armies end a turn.
const innerGates = new Map<string, { id: string; capacity: number } | null>();

export function innerGateOf(city: RealmCity) {
  const level = city.development?.level ?? 1;
  const rank = city.development?.districts.walls ?? 0;
  if (level < 5 || rank < 2) return;
  const key = `${city.id}/${level}/${rank}`;
  if (!innerGates.has(key)) {
    const siege = planSettlement(city).siege;
    const gate = siege?.entries.find((entry) => entry.kind === 'gate' && entry.wall === 'front'
      && siege.walls?.some((wall) => wall.id === entry.wallId && wall.layer === 'inner'));
    innerGates.set(key, gate ? { id: gate.id, capacity: Math.ceil(100 * (gate.strengthFactor ?? 1)) } : null);
  }
  return innerGates.get(key);
}

function cityFieldDefenders(state: RealmState, city: RealmCity) {
  return state.armies.find((army) => army.id === city.armyId && army.faction === city.owner
    && army.cityId === city.id && realmArmyOnLand(army));
}

export function realmCityCanEnterWithoutBattle(state: RealmState, city: RealmCity): boolean {
  return !city.garrison.some(({ strength }) => strength > 0)
    && !cityFieldDefenders(state, city)?.units.some(({ strength }) => strength > 0);
}

export function exhaustCityDefenders(state: RealmState, city: RealmCity, blockaded: boolean) {
  const garrisonLoss = blockaded ? 30 : 25;
  for (const unit of city.garrison) {
    unit.strength = Math.max(0, unit.strength - garrisonLoss);
    if (!unit.strength) delete unit.battles;
  }
  const army = cityFieldDefenders(state, city);
  if (!army) return;
  const armyLoss = blockaded ? 25 : 20;
  for (const unit of army.units) unit.strength = Math.max(0, unit.strength - armyLoss);
  army.units = army.units.filter(({ strength }) => strength > 0);
  if (!army.units.length) removeRealmArmy(state, army);
}

export function nextRealmId(state: RealmState, prefix: string): string {
  return `${prefix}-${state.serial++}`;
}

export function makeGarrison(city: string, strength: number, development?: CityDevelopment, capitalSeat = false): RealmUnit[] {
  return cityGuardKinds(city, development, capitalSeat).map((kind, index) => ({
    id: `${city}-${index < 2 ? kind : `guard-${index}`}`, kind, strength,
  }));
}

export function buildRealmArmy(state: RealmState, faction: number, position: RealmArmy['position'], units: RealmUnit[], cityId: string | null, founding = false): RealmArmy {
  const id = nextRealmId(state, 'army');
  const hero = founding ? assignHero(state.heroes, { factionId: faction, profession: 'general', groupId: id, ownTurn: realmFaction(state, faction)?.turns ?? 0 }) : undefined;
  const army: RealmArmy = { id, faction, position, movement: 0, retreated: false, units, cityId, siegeCityId: null, commanderId: hero?.id ?? '' };
  state.armies.push(army);
  return army;
}

export function buildRealmFleet(state: RealmState, faction: number, position: Fleet['position'], ships: Fleet['ships']): Fleet {
  const id = nextRealmId(state, 'fleet');
  const hero = assignHero(state.heroes, { factionId: faction, profession: 'admiral', groupId: id, ownTurn: realmFaction(state, faction)?.turns ?? 0 });
  const fleet: Fleet = { id, faction, position, ships, movement: 0, retreated: false, commanderId: hero?.id ?? '' };
  state.fleets.push(fleet);
  return fleet;
}

export function clearRealmSiege(state: RealmState, army: RealmArmy) {
  const city = state.cities.find(({ id }) => id === army.siegeCityId);
  if (city?.siegeArmyId === army.id) city.siegeArmyId = null;
  army.siegeCityId = null;
  delete army.portBlockadePolicy;
}

export function leaveRealmCity(state: RealmState, army: RealmArmy) {
  const city = state.cities.find(({ id }) => id === army.cityId);
  if (city?.armyId === army.id) city.armyId = null;
  army.cityId = null;
}

export function removeRealmArmy(state: RealmState, army: RealmArmy, release = true) {
  releaseRealmArmyAgents(state, army);
  clearRealmSiege(state, army);
  leaveRealmCity(state, army);
  state.armies = state.armies.filter(({ id }) => id !== army.id);
  if (release) releaseHero(state.heroes, army.id, realmFaction(state, army.faction)?.turns ?? 0);
}

export function removeRealmFleet(state: RealmState, fleet: Fleet, release = true) {
  state.blockades = state.blockades.filter(({ fleetId }) => fleetId !== fleet.id);
  state.fleets = state.fleets.filter(({ id }) => id !== fleet.id);
  if (release) releaseHero(state.heroes, fleet.id, realmFaction(state, fleet.faction)?.turns ?? 0);
}
