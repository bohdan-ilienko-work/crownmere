import { landCost, nearestWorldPosition, provinceAt, waterCost } from './atlas';
import type { Point } from './atlas';
import { canEnterLand } from './diplomacy';
import { fleetDockedAt, nearestFreeWater } from './naval';
import type { Fleet } from './naval';
import { clearRealmSiege, leaveRealmCity } from './realm-forces';
import { noteRealm } from './realm-journal';
import { atWar, directLegal, distance, province, realmCanEnter } from './realm-land';
import { allowsRealmDock, realmArmyOnLand } from './realm-model';
import type { RealmArmy, RealmState } from './realm-model';
import { reconcileRealmMarchPermissions } from './realm-movement';
import { interruptRealmFleetPassage, interruptRealmPassage } from './realm-passage';
import { realmPorts } from './realm-turn-economy';

export function armyHomePlacement(state: RealmState, army: RealmArmy, available: (point: Point) => boolean): Point | undefined {
  const homes = state.cities.filter(({ owner }) => owner === army.faction).map(({ id }) => province(id).gate)
    .sort((a, b) => distance(a, army.position) - distance(b, army.position));
  for (const home of homes) {
    const position = nearestWorldPosition(home, (point) => distance(home, point) >= 1 && available(point), 12);
    if (position) return position;
  }
}

export function occupiedLand(state: RealmState, army: RealmArmy, point: Point): boolean {
  return state.armies.some((other) => realmArmyOnLand(other) && other.id !== army.id && distance(point, other.position) < 0.1);
}

export function relocateRealmPortFleet(state: RealmState, fleet: Fleet): void {
  const active = state.fleets.filter(({ id, held }) => !held && id !== fleet.id);
  const ports = realmPorts(state);
  const blocked = active.filter(({ faction }) => atWar(state, fleet.faction, faction)).map(({ position }) => position);
  const occupied = active.map(({ position }) => position);
  const forbiddenDocks = ports.filter(({ owner }) => !allowsRealmDock(state, fleet.faction, owner)).map(({ dock }) => dock);
  const restrictions = { blocked, occupied, forbiddenDocks };
  const free = (point: Point) => Number.isFinite(waterCost(point)) && blocked.every((other) => distance(point, other) > 8)
    && occupied.every((other) => distance(point, other) >= 0.1) && forbiddenDocks.every((other) => distance(point, other) >= 0.1);
  let destination = free(fleet.position) ? fleet.position : nearestFreeWater(fleet.position, restrictions);
  if (!destination) {
    const homes = ports.filter(({ owner }) => owner === fleet.faction)
      .sort((a, b) => distance(a.dock, fleet.position) - distance(b.dock, fleet.position) || a.id.localeCompare(b.id));
    for (const home of homes) {
      destination = free(home.dock) ? home.dock : nearestFreeWater(home.dock, restrictions);
      if (destination) break;
    }
  }
  const wasHeld = fleet.held;
  fleet.movement = 0;
  state.blockades = state.blockades.filter(({ fleetId }) => fleetId !== fleet.id);
  if (state.freeBlockade?.fleetId === fleet.id) delete state.freeBlockade;
  if (destination) {
    fleet.position = destination;
    delete fleet.held;
    if (wasHeld) noteRealm(state, 'naval', 'The fleet returned to the map.', fleet.faction, [fleet.faction]);
  } else {
    fleet.held = true;
    if (!wasHeld) noteRealm(state, 'naval', 'The fleet is waiting for a safe return point.', fleet.faction, [fleet.faction]);
  }
}

export function evictRealmGuests(state: RealmState, departing?: { from: number; to: number }): void {
  reconcileRealmMarchPermissions(state);
  const ownerAt = (point: Point) => {
    const region = provinceAt(point)?.id;
    return state.cities.find(({ id }) => id === region)?.owner ?? null;
  };
  const ordered = [...state.armies].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  for (const army of ordered) {
    if (!realmArmyOnLand(army)) continue;
    const originOwner = ownerAt(army.position);
    const leavingWarPartner = departing && ((army.faction === departing.from && originOwner === departing.to)
      || (army.faction === departing.to && originOwner === departing.from));
    if (!leavingWarPartner) {
      if (originOwner && !canEnterLand(state.diplomacy, army.faction, originOwner)) interruptRealmPassage(state, army, originOwner);
      continue;
    }
    // A surprise declaration still separates former partners before hostilities.
    delete army.marchOrder;
    delete army.dispatch;
    const hostile = state.armies.filter((other) => realmArmyOnLand(other) && other.id !== army.id && !other.cityId && other.faction !== originOwner
      && atWar(state, army.faction, other.faction));
    const allowed = (point: Point) => realmCanEnter(state, army.faction, point)
      && (!leavingWarPartner || ownerAt(point) !== originOwner)
      && hostile.every((other) => distance(other.position, point) > 8);
    const available = (point: Point) => allowed(point) && !occupiedLand(state, army, point);
    let destination: Point | undefined;
    for (let radius = 1; radius <= 96 && !destination; radius += 1) {
      for (let bearing = 0; bearing < 360; bearing += 15) {
        const angle = bearing * Math.PI / 180;
        const point: Point = [army.position[0] + Math.cos(angle) * radius, army.position[1] + Math.sin(angle) * radius];
        if (!available(point)) continue;
        const usable = directLegal(army.position, point, (sample) => {
          if (!Number.isFinite(landCost(sample))) return false;
          if (hostile.some((other) => distance(other.position, sample) <= 8 && distance(other.position, sample) < distance(other.position, army.position))) return false;
          return allowed(sample) || ownerAt(sample) === originOwner;
        });
        if (usable) { destination = point; break; }
      }
    }
    destination ??= armyHomePlacement(state, army, available);
    leaveRealmCity(state, army);
    clearRealmSiege(state, army);
    delete army.marchPath;
    army.movement = 0;
    if (destination) {
      army.position = destination;
      noteRealm(state, 'diplomacy', 'The army withdrew from the closed province.', army.faction, [army.faction]);
    } else {
      army.held = true;
      noteRealm(state, 'diplomacy', 'The army is waiting for a safe return point.', army.faction, [army.faction]);
    }
  }
  const ports = realmPorts(state);
  for (const fleet of state.fleets) {
    const closed = ports.find(({ owner, dock }) => fleetDockedAt(fleet, dock) && !allowsRealmDock(state, fleet.faction, owner));
    if (fleet.held || !closed) continue;
    if (closed.owner && !departing) interruptRealmFleetPassage(state, fleet, closed.owner, closed.id);
    delete fleet.marchOrder;
    relocateRealmPortFleet(state, fleet);
  }
}
