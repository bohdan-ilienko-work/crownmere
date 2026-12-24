import { landCost, portLandingPoint, worldContinentAt } from './atlas';
import type { Point } from './atlas';
import { compareBattleIds } from './battle-navigation';
import { releaseHero } from './heroes';
import { calculateTrade, fleetDockedAt, fleetTransportCapacity, FLEET_CONTACT_RANGE, planFleetApproach, planFleetMarch, waterLineCost } from './naval-navigation';
import type { Fleet, TradeVoyage, WaterRouteOptions } from './naval-navigation';
import { atWar, directLegal, distance, province, realmArmyInContact, realmCanEnter, realmFaction } from './realm-land';
import { realmCitiesIntel, realmEventWitnesses } from './realm-intel';
import { cityPortCapacity } from './realm-development';
import { allowsRealmDock, realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmArmy, RealmState } from './realm-model';
import { clearRealmSiege, forecastRealmTrade, leaveRealmCity, noteRealm, realmPorts, removeRealmArmy } from './realm-turn';

const EPSILON = 0.00001;
export const HOSTILE_LANDING_COST = 10;
export const realmFleetTransportCapacity = fleetTransportCapacity;

export function realmFleetCargo(state: RealmState, fleetId: string): RealmArmy[] {
  return state.armies.filter(({ embarkedOn }) => embarkedOn === fleetId);
}

export function realmFleetTransportLoad(state: RealmState, fleetId: string): number {
  return realmFleetCargo(state, fleetId).reduce((total, { units }) => total + units.length, 0);
}

function ownFleet(state: RealmState, fleetId: string): Fleet | undefined {
  return state.fleets.find((fleet) => fleet.id === fleetId && fleet.faction === state.turn && !fleet.held && fleet.ships.some(({ condition }) => condition > 0));
}

export function realmWaterRestrictions(state: RealmState, fleet: Fleet, visibleOnly: boolean): WaterRouteOptions {
  const visible = new Set((state.seen[fleet.faction] ?? []).filter(({ visible }) => visible).map(({ id }) => id));
  const coastal = state.fleets.filter((other) => !other.held && other.id !== fleet.id
    && (!visibleOnly || other.faction === fleet.faction || visible.has(other.id)));
  return {
    blocked: coastal.filter((other) => atWar(state, fleet.faction, other.faction)).map(({ position }) => position),
    occupied: coastal.map(({ position }) => position),
    forbiddenDocks: realmPorts(state, visibleOnly ? fleet.faction : undefined, true)
      .filter(({ owner }) => !allowsRealmDock(state, fleet.faction, owner)).map(({ dock }) => dock),
  };
}

export function planRealmSeaPassage(state: RealmState, fleet: Fleet, target: Point, visibleOnly = true) {
  const options = realmWaterRestrictions(state, fleet, visibleOnly);
  const contact = options.blocked?.some((point) => distance(point, target) < 0.1)
    || realmPorts(state, visibleOnly ? fleet.faction : undefined, true)
      .some(({ owner, dock }) => owner !== fleet.faction && atWar(state, fleet.faction, owner) && distance(dock, target) < 0.1);
  return contact ? planFleetApproach(fleet, target, options) : planFleetMarch(fleet, target, options);
}

function cargoArmy(state: RealmState, armyId: string): RealmArmy | undefined {
  return state.armies.find((army) => army.id === armyId && army.faction === state.turn && !army.held && army.units.length > 0);
}

function portState(state: RealmState, portId: string) {
  const city = state.cities.find(({ id }) => id === portId);
  if (!city) return null;
  const port = province(city.id);
  return port.dock ? { city, port, dock: port.dock } : null;
}

function navalThreat(state: RealmState, fleet: Fleet, point: Point = fleet.position, visibleOnly = false): boolean {
  return state.fleets.some((other) => !other.held && other.id !== fleet.id && other.ships.some(({ condition }) => condition > 0)
    && atWar(state, fleet.faction, other.faction) && distance(point, other.position) <= FLEET_CONTACT_RANGE + EPSILON
    && (!visibleOnly || state.seen[fleet.faction]?.some(({ id, visible }) => id === other.id && visible))
    && Number.isFinite(waterLineCost(point, other.position)));
}

export function realmEmbarkProblem(state: RealmState, armyId: string, fleetId: string, portId: string, visibleOnly = true): string | null {
  const army = cargoArmy(state, armyId);
  const fleet = ownFleet(state, fleetId);
  const port = portState(state, portId);
  if (state.phase !== 'orders' || state.report || !army || !realmArmyOnLand(army) || !fleet || !port) return 'Select your army, fleet, and port.';
  if (!fleetDockedAt(fleet, port.dock) || distance(army.position, port.port.gate) > 0.1) return 'The army must be at the gates and the fleet at the dock of the same port.';
  if (!allowsRealmDock(state, army.faction, port.city.owner)) return 'Embarkation requires a port you control or a right-of-passage treaty.';
  if ((!visibleOnly || port.city.owner === army.faction) && cityPortCapacity(port.city) === 0) return 'Dock closed until repaired.';
  if (army.movement <= 0) return 'The army has run out of movement points.';
  if (army.siegeCityId || port.city.siegeArmyId || realmArmyInContact(state, army, visibleOnly)) return 'Embarkation is unavailable during a siege or enemy contact.';
  if (state.blockades.some(({ portId }) => portId === port.city.id) || navalThreat(state, fleet, fleet.position, visibleOnly)) return 'Clear the enemy from the dock first.';
  if (realmFleetTransportLoad(state, fleet.id) + army.units.length > fleetTransportCapacity(fleet)) return 'The fleet has too little room for the whole army.';
  return null;
}

export function beginRealmEmbark(state: RealmState, action: Extract<RealmAction, { type: 'embark' }>): string | undefined {
  const error = realmEmbarkProblem(state, action.armyId, action.fleetId, action.portId, false);
  if (error) return error;
  const army = cargoArmy(state, action.armyId)!;
  const fleet = ownFleet(state, action.fleetId)!;
  clearRealmSiege(state, army);
  leaveRealmCity(state, army);
  army.embarkedOn = fleet.id;
  army.position = fleet.position;
  army.movement = 0;
  delete army.marchPath;
  if (action.destinationPortId && portState(state, action.destinationPortId)) fleet.transportPortId = action.destinationPortId;
  noteRealm(state, 'naval', `The army embarked at ${province(action.portId).name} port.`, army.faction, [army.faction]);
}

function landingPoint(state: RealmState, army: RealmArmy, port: ReturnType<typeof province>, visibleOnly: boolean): Point | null {
  const anchor = portLandingPoint(port);
  if (!anchor) return null;
  const observed = new Set((state.seen[army.faction] ?? []).filter(({ visible }) => visible).map(({ id }) => id));
  const armies = state.armies.filter((other) => realmArmyOnLand(other) && other.id !== army.id
    && (!visibleOnly || other.faction === army.faction || observed.has(other.id)));
  const known = visibleOnly ? realmCitiesIntel(state, army.faction) : undefined;
  const available = (point: Point) => realmCanEnter(state, army.faction, point, known)
    && state.cities.every(({ id }) => distance(province(id).gate, point) >= 0.1)
    && armies.every((other) => distance(other.position, point) >= 0.1
      && (other.cityId || !atWar(state, army.faction, other.faction) || distance(other.position, point) > FLEET_CONTACT_RANGE + EPSILON))
    && directLegal(anchor, point, (sample) => realmCanEnter(state, army.faction, sample));
  if (available(anchor)) return anchor;
  for (const radius of [1, 2, 3, 4]) {
    for (let bearing = 0; bearing < 16; bearing++) {
      const angle = bearing * Math.PI / 8;
      const point: Point = [anchor[0] + radius * Math.cos(angle), anchor[1] + radius * Math.sin(angle)];
      if (available(point)) return point;
    }
  }
  return null;
}

export interface RealmDisembarkPlan {
  position: Point;
  hostile: boolean;
  movementCost: number;
}

type Landing = { plan: RealmDisembarkPlan; error?: never } | { plan?: never; error: string };

function disembark(state: RealmState, armyId: string, fleetId: string, portId: string, visibleOnly: boolean): Landing {
  const army = cargoArmy(state, armyId);
  const fleet = ownFleet(state, fleetId);
  const port = portState(state, portId);
  if (state.phase !== 'orders' || state.report || !army || army.embarkedOn !== fleetId || !fleet || !port) return { error: 'Select an embarked army and a landing port.' };
  if (distance(fleet.position, port.dock) > FLEET_CONTACT_RANGE + EPSILON) return { error: 'Move the fleet closer to the landing site.' };
  const hostile = !allowsRealmDock(state, army.faction, port.city.owner);
  if (hostile && !atWar(state, army.faction, port.city.owner)) return { error: 'Landing requires right of passage or war with the port\'s owner.' };
  if (!hostile && (!visibleOnly || port.city.owner === army.faction) && cityPortCapacity(port.city) === 0) return { error: 'Dock closed until repaired.' };
  const reachable = hostile
    ? distance(fleet.position, port.dock) <= FLEET_CONTACT_RANGE + EPSILON && Number.isFinite(waterLineCost(fleet.position, port.dock))
    : fleetDockedAt(fleet, port.dock);
  if (!reachable) return { error: hostile ? 'Move within eight steps of the dock by water.' : 'Move the fleet to the dock first.' };
  const occupiedDock = hostile && state.fleets.some((other) => !other.held && other.id !== fleet.id && fleetDockedAt(other, port.dock)
    && (!visibleOnly || other.faction === fleet.faction || state.seen[fleet.faction]?.some(({ id, visible }) => id === other.id && visible)));
  const blocked = state.blockades.some(({ portId, fleetId }) => portId === port.city.id
    && state.fleets.some((blockader) => blockader.id === fleetId && blockader.faction !== fleet.faction));
  if (occupiedDock || blocked || navalThreat(state, fleet, port.dock, visibleOnly)) return { error: 'Clear enemy ships from the landing site first.' };
  if (!hostile && port.city.siegeArmyId) return { error: 'Landing is unavailable at a besieged port.' };
  const movementCost = hostile ? HOSTILE_LANDING_COST : 0;
  if (fleet.movement + EPSILON < movementCost) return { error: 'Landing at another realm\'s dock costs the fleet 10 MP.' };
  const position = landingPoint(state, army, port.port, visibleOnly);
  if (!position || !Number.isFinite(landCost(position))) return { error: 'There is no clear route ashore from the dock.' };
  return { plan: { position, hostile, movementCost } };
}

export function planRealmDisembark(state: RealmState, armyId: string, fleetId: string, portId: string): RealmDisembarkPlan | null {
  return disembark(state, armyId, fleetId, portId, true).plan ?? null;
}

export function realmDisembarkProblem(state: RealmState, armyId: string, fleetId: string, portId: string): string | null {
  return disembark(state, armyId, fleetId, portId, true).error ?? null;
}

export function finishRealmDisembark(state: RealmState, action: Extract<RealmAction, { type: 'disembark' }>): string | undefined {
  const landing = disembark(state, action.armyId, action.fleetId, action.portId, false);
  if (!landing.plan) return landing.error;
  const fleet = ownFleet(state, action.fleetId)!;
  const army = cargoArmy(state, action.armyId)!;
  delete army.embarkedOn;
  army.position = landing.plan.position;
  army.movement = 0;
  fleet.movement = Math.max(0, fleet.movement - landing.plan.movementCost);
  noteRealm(state, 'naval', `The army landed at ${province(action.portId).name} port.`, army.faction,
    realmEventWitnesses(state, army.position, army.faction));
}

export function realmCargoTransferProblem(state: RealmState, armyId: string, fromFleetId: string, toFleetId: string, visibleOnly = true): string | null {
  const army = cargoArmy(state, armyId);
  const source = ownFleet(state, fromFleetId);
  const target = ownFleet(state, toFleetId);
  if (state.phase !== 'orders' || state.report || !army || army.embarkedOn !== fromFleetId || !source || !target || source === target) return 'Select an embarked army and another fleet you control.';
  if (distance(source.position, target.position) > FLEET_CONTACT_RANGE + EPSILON || !Number.isFinite(waterLineCost(source.position, target.position))) return 'The fleets must be close together across open water.';
  if ([source, target].some((fleet) => fleet.movement <= 0 || state.blockades.some(({ fleetId }) => fleetId === fleet.id)
    || navalThreat(state, fleet, fleet.position, visibleOnly))) return 'Enemy contact, blockade, or insufficient MP prevents the transfer.';
  if (realmFleetTransportLoad(state, target.id) + army.units.length > fleetTransportCapacity(target)) return 'The receiving fleet has no room for the army.';
  return null;
}

export function transferRealmCargo(state: RealmState, action: Extract<RealmAction, { type: 'transfer-cargo' }>): string | undefined {
  const error = realmCargoTransferProblem(state, action.armyId, action.fromFleetId, action.toFleetId, false);
  if (error) return error;
  const army = cargoArmy(state, action.armyId)!;
  const source = ownFleet(state, action.fromFleetId)!;
  const target = ownFleet(state, action.toFleetId)!;
  army.embarkedOn = target.id;
  army.position = target.position;
  source.movement = 0;
  target.movement = 0;
  target.retreated ||= source.retreated;
  source.retreated ||= target.retreated;
  noteRealm(state, 'naval', 'The army transferred to another fleet.', army.faction, [army.faction]);
}

export function synchronizeRealmCargo(state: RealmState): void {
  if (!state.armies.some(({ embarkedOn }) => embarkedOn) && !state.fleets.some(({ transportPortId }) => transportPortId)) return;
  const fleets = new Map(state.fleets.map((fleet) => [fleet.id, fleet]));
  const room = new Map(state.fleets.map((fleet) => [fleet.id, fleetTransportCapacity(fleet)]));
  const carrying = new Set<string>();
  for (const army of state.armies.filter(({ embarkedOn }) => embarkedOn).sort(compareBattleIds)) {
    const fleet = fleets.get(army.embarkedOn!);
    const available = fleet ? room.get(fleet.id)! : 0;
    if (!fleet || fleet.faction !== army.faction || available < army.units.length) {
      removeRealmArmy(state, army, false);
      releaseHero(state.heroes, army.id, realmFaction(state, army.faction)?.turns ?? 0, true);
      noteRealm(state, 'naval', 'The army was lost with its transport.', army.faction, [army.faction]);
      continue;
    }
    room.set(fleet.id, available - army.units.length);
    carrying.add(fleet.id);
    army.position = fleet.position;
    army.movement = 0;
  }
  for (const fleet of state.fleets) if (!carrying.has(fleet.id)) delete fleet.transportPortId;
}

export interface RealmTradeHarborPair {
  partnerFaction: number;
  market: 'local' | 'overseas';
  portId: string;
  partnerPortId: string;
  from: TradeVoyage;
  to: TradeVoyage;
}

export function realmTradeHarborPair(
  state: RealmState, factionId: number, partnerId: number, visibleOnly = false, requiredPortId?: string,
  partnerPortEligible?: (portId: string) => boolean,
): RealmTradeHarborPair | null {
  if (factionId === partnerId || atWar(state, factionId, partnerId) || realmFaction(state, factionId)?.eliminated
    || realmFaction(state, partnerId)?.eliminated) return null;
  const ports = realmPorts(state);
  const war = (a: number, b: number) => atWar(state, a, b);
  const openHarbors = (faction: number) => (visibleOnly ? forecastRealmTrade(state, faction, factionId)
    : calculateTrade(faction, ports, state.fleets, war, state.blockades)).voyages
      .filter(({ income, route }) => income > 0 && route)
      .sort((a, b) => a.route!.cost - b.route!.cost || a.portId.localeCompare(b.portId));
  const from = openHarbors(factionId).find(({ portId }) => !requiredPortId || portId === requiredPortId);
  const to = from ? openHarbors(partnerId).find(({ portId }) => !partnerPortEligible || partnerPortEligible(portId)) : undefined;
  if (!from || !to) return null;
  const home = worldContinentAt(province(from.portId).gate)?.id;
  const destination = worldContinentAt(province(to.portId).gate)?.id;
  return { partnerFaction: partnerId, market: home && destination && home !== destination ? 'overseas' : 'local', portId: from.portId, partnerPortId: to.portId, from, to };
}
