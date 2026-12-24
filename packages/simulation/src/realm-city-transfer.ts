import type { Point } from './atlas';
import { advanceDiplomacy, recordCapture } from './diplomacy';
import { realmCaptureHeadline } from './realm-chronicle';
import { cityFieldCapacity } from './realm-development';
import { realmEventWitnesses, recordRealmCityCaptureIntel } from './realm-intel';
import { atWar, cityCount, landRetreatOptions, province, realmFaction } from './realm-land';
import type { RealmArmy, RealmCaptureCause, RealmCity, RealmState } from './realm-model';
import { advanceRealmNegotiations } from './realm-negotiation';
import { holdsRealmObjective } from './realm-objective';
import { recognizeRealmCommunity } from './realm-rebellion';
import {
  clearRealmSiege, evictRealmGuests, fleetAtPort, leaveRealmCity, makeGarrison, noteRealm,
  relocateRealmPortFleet, removeRealmArmy, removeRealmFleet,
} from './realm-turn';

export function captureRealmCity(state: RealmState, city: RealmCity, attacker: RealmArmy, eventId: string): void {
  transferRealmCity(state, city, attacker.faction, eventId, attacker, 'assault');
}

export function transferRealmCity(state: RealmState, city: RealmCity, faction: number, eventId: string, attacker?: RealmArmy,
  cause?: RealmCaptureCause, actor?: number): void {
  const previous = city.owner;
  const occupant = state.armies.find(({ id }) => id === city.armyId);
  if (occupant) {
    if (attacker) retreatAfterBattle(state, occupant, attacker.position, attacker.id, true, attacker.lastApproach);
    else leaveRealmCity(state, occupant);
  }
  if (previous !== faction) {
    if (previous !== null) city.historicalOwners = [...(city.historicalOwners ?? []).filter((id) => id !== previous), previous];
    if (!state.tutorial && atWar(state, faction, previous)) city.conqueredRound = state.round;
    else delete city.conqueredRound;
  }
  city.owner = faction;
  delete city.loyalty;
  delete city.taxOverride;
  delete city.unrest;
  delete city.agentInfluenceRound;
  delete city.agentProtectedThrough;
  delete city.training;
  if (city.development) {
    city.development.project = null;
    delete city.development.projectQueue;
  }
  city.garrison = makeGarrison(city.id, 50, city.development, city.capitalSeat);
  city.armyId = null;
  city.siegeArmyId = null;
  city.servicesBlocked = true;
  city.servicesTurn = 0;
  state.blockades = state.blockades.filter(({ portId }) => portId !== city.id);
  if (state.freeBlockade?.portId === city.id) delete state.freeBlockade;
  if (attacker) {
    clearRealmSiege(state, attacker);
    if (attacker.units.length > 0 && attacker.units.length <= cityFieldCapacity(city)) {
      city.armyId = attacker.id;
      attacker.cityId = city.id;
      attacker.position = province(city.id).gate;
    }
    attacker.movement = 0;
  }
  const place = province(city.id);
  const capture = { from: previous, to: faction, ...(cause ? { cause } : {}), ...(actor === undefined ? {} : { actor }) };
  const witnesses = realmEventWitnesses(state, place.gate, faction, previous);
  recordRealmCityCaptureIntel(state, city.id, faction, witnesses);
  noteRealm(state, 'capture', realmCaptureHeadline(place.name, capture), faction, witnesses, undefined, { provinceId: city.id, capture });
  recordCapture(state.diplomacy, previous, faction, eventId);
  recognizeRealmCommunity(state, faction, city);

  const claimant = realmFaction(state, faction)!;
  if (holdsRealmObjective(state, faction)) claimant.streakSince ??= state.log.length;
  evictRealmGuests(state);
  if (!previous) return;
  const previousFaction = realmFaction(state, previous)!;
  const count = cityCount(state, previous);
  if (!holdsRealmObjective(state, previous)) {
    previousFaction.streak = 0;
    previousFaction.streakSince = null;
  }
  if (count === 0) {
    previousFaction.eliminated = true;
    state.queue = state.queue.filter((faction) => faction !== previous || faction === state.turn);
    for (const army of state.armies.filter(({ faction }) => faction === previous)) removeRealmArmy(state, army);
    for (const fleet of state.fleets.filter(({ faction }) => faction === previous)) removeRealmFleet(state, fleet);
    state.agents = state.agents?.filter(({ faction }) => faction !== previous);
    state.agentNetworks = state.agentNetworks?.filter(({ faction }) => faction !== previous);
    state.passages = state.passages?.filter(({ visitor, owner }) => visitor !== previous && owner !== previous);
    advanceDiplomacy(state.diplomacy, state.round, state.factions.filter(({ eliminated }) => !eliminated).map(({ id }) => id));
    advanceRealmNegotiations(state);
    noteRealm(state, 'elimination', 'The last city was lost.', previous);
    if (previous === state.player) state.phase = 'finished';
    return;
  }
  const fleet = fleetAtPort(state, city.id, previous);
  if (fleet) relocateRealmPortFleet(state, fleet);
}

export function retreatAfterBattle(state: RealmState, army: RealmArmy, opponent: Point, ignoredId: string | null, release = true, approach?: Point): boolean {
  const [fallback] = landRetreatOptions(state, army, opponent, ignoredId ?? undefined, approach);
  leaveRealmCity(state, army);
  clearRealmSiege(state, army);
  if (!fallback) {
    removeRealmArmy(state, army, release);
    return false;
  }
  army.position = fallback;
  army.movement = 0;
  army.retreated = true;
  return true;
}
