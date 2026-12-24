import { landCost } from './atlas';
import type { Point } from './atlas';
import { heroAvailability, releaseHero } from './heroes';
import type { Hero, HeroProfession } from './heroes';
import { NAVAL_SHIPS, waterLineCost } from './naval';
import type { Fleet } from './naval';
import { regroupRealmAgents } from './realm-agents';
import { cityPortCapacity } from './realm-development';
import { realmTransferQuote, rememberRealmDispatchRoute } from './realm-dispatch';
import { musterRealmShogun, realmCommanderIsHeld, realmCourtCommander } from './realm-dynasty';
import { atWar, CONTACT_RANGE, directLegal, distance, province, realmArmyInContact, realmCanEnter, realmFaction } from './realm-land';
import { realmArmyOnLand, realmRecruitOptions } from './realm-model';
import type { RealmAction, RealmArmy, RealmCity, RealmState, RealmUnit } from './realm-model';
import { realmPortBlockaders } from './realm-port-blockades';
import { realmFleetCargo, realmFleetTransportCapacity, realmFleetTransportLoad } from './realm-transport';
import { buildRealmArmy, buildRealmFleet, finishRealmPreparation, fleetAtPort, leaveRealmCity, noteRealm, realmPorts, removeRealmArmy,
  removeRealmFleet } from './realm-turn';

export function ownedArmy(state: RealmState, id: string) {
  return state.armies.find((army) => realmArmyOnLand(army) && army.id === id && army.faction === state.turn);
}

export function ownedFleet(state: RealmState, id: string) {
  return state.fleets.find((fleet) => !fleet.held && fleet.id === id && fleet.faction === state.turn);
}

function commandPost(state: RealmState, group: RealmArmy | Fleet) {
  if (group.movement <= 0) return;
  const land = 'units' in group;
  const cityId = land ? group.cityId : realmPorts(state).find(({ owner, dock }) =>
    owner === group.faction && distance(dock, group.position) < 0.1)?.id;
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === group.faction);
  if (!city || city.siegeArmyId || (!land && (!cityPortCapacity(city) || realmPortBlockaders(state, city.id).length))) return;
  return city;
}

export function realmCommanderAssignments(state: RealmState, groupId: string) {
  if (state.phase !== 'orders' || state.pending) return [];
  const group = ownedArmy(state, groupId) ?? ownedFleet(state, groupId);
  const city = group && commandPost(state, group);
  const faction = realmFaction(state, state.turn);
  if (!group || !city || !faction) return [];
  const profession = 'units' in group ? 'general' : 'admiral';
  const court = realmCourtCommander(state, faction.id);
  const roster = court ? [...state.heroes.heroes, court] : state.heroes.heroes;
  return roster.flatMap<{ hero: Hero; profession: HeroProfession; from: RealmArmy | Fleet | null }>((hero) => {
    if (hero.factionId !== faction.id || hero.groupId === groupId || realmCommanderIsHeld(state, hero)) return [];
    if (!hero.groupId) return heroAvailability(hero, faction.turns) === 'ready' ? [{ hero, profession, from: null }] : [];
    if (hero.profession === profession) return [];
    const from = hero.profession === 'general' ? ownedArmy(state, hero.groupId) : ownedFleet(state, hero.groupId);
    if (!from || commandPost(state, from)?.id !== city.id) return [];
    return [{ hero, profession, from }];
  }).sort((a, b) => Number(a.hero.profession !== a.profession) - Number(b.hero.profession !== b.profession)
    || b.hero.experience - a.hero.experience || a.hero.name.localeCompare(b.hero.name, 'ru'));
}

export function appointCommander(state: RealmState, groupId: string, heroId: string): string | undefined {
  const group = ownedArmy(state, groupId) ?? ownedFleet(state, groupId);
  if (!group || !commandPost(state, group)) return 'You can make the assignment in a city you control or an open port while the formation has movement points.';
  const candidate = realmCommanderAssignments(state, groupId).find(({ hero }) => hero.id === heroId);
  if (!candidate) return 'The commander is currently unavailable.';
  const hero = state.heroes.heroes.find(({ id }) => id === heroId) ?? musterRealmShogun(state, state.turn, heroId);
  if (!hero) return 'The commander is currently unavailable.';
  releaseHero(state.heroes, groupId, realmFaction(state, state.turn)!.turns);
  if (candidate.from) {
    candidate.from.commanderId = '';
    candidate.from.movement = 0;
  }
  hero.groupId = groupId;
  hero.profession = candidate.profession;
  delete hero.woundedUntil;
  group.commanderId = hero.id;
  group.movement = 0;
}

function splitPoint(start: Point, available: (point: Point) => boolean): Point | undefined {
  for (let bearing = 0; bearing < 360; bearing += 15) {
    const angle = bearing * Math.PI / 180;
    const candidate: Point = [start[0] + Math.cos(angle), start[1] + Math.sin(angle)];
    if (available(candidate)) return candidate;
  }
}

function fleetInContact(state: RealmState, fleet: Fleet): boolean {
  const canReach = (point: Point) => distance(fleet.position, point) <= CONTACT_RANGE + 0.00001
    && Number.isFinite(waterLineCost(fleet.position, point));
  return state.fleets.some((other) => !other.held && other.id !== fleet.id && atWar(state, fleet.faction, other.faction) && canReach(other.position))
    || realmPorts(state).some(({ owner, dock }) => atWar(state, fleet.faction, owner) && canReach(dock));
}

export function armyBesieged(state: RealmState, army: RealmArmy) {
  return Boolean(army.cityId && state.cities.some(({ id, siegeArmyId }) => id === army.cityId && siegeArmyId));
}

function recruitService(state: RealmState, cityId: string, sea = false): RealmCity | undefined {
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === state.turn);
  if (!city || city.servicesTurn !== state.turnSerial || city.servicesBlocked || city.siegeArmyId) return undefined;
  if (sea && (cityPortCapacity(city) === 0 || state.blockades.some(({ portId }) => portId === city.id) || !province(city.id).dock)) return undefined;
  return city;
}

export function replenishLand(state: RealmState, cityId: string, unitId: string): string | undefined {
  const city = recruitService(state, cityId);
  const group = state.armies.find(({ id }) => id === city?.armyId);
  const unit = group?.units.find(({ id }) => id === unitId);
  const faction = realmFaction(state, state.turn)!;
  if (!city || city.refillUsed || !group || !unit || unit.strength >= 100) return 'This unit cannot be reinforced right now.';
  if (faction.gold < 5 || faction.reserves < 2) return 'Insufficient gold or reserves.';
  faction.gold -= 5;
  faction.reserves -= 2;
  city.refillUsed = true;
  group.movement = 0;
  unit.strength = Math.min(100, unit.strength + 20);
  noteRealm(state, 'refill', `${province(city.id).name} · Strength restored to ${unit.strength}.`, faction.id, [faction.id]);
}

export function disband(state: RealmState, unitIds: string[]): string | undefined {
  const remove = new Set(unitIds);
  const armies = state.armies.filter(({ faction, units }) => faction === state.turn && units.some(({ id }) => remove.has(id)));
  const fleets = state.fleets.filter(({ faction, ships }) => faction === state.turn && ships.some(({ id }) => remove.has(id)));
  if (!remove.size || armies.flatMap(({ units }) => units).filter(({ id }) => remove.has(id)).length
    + fleets.flatMap(({ ships }) => ships).filter(({ id }) => remove.has(id)).length !== remove.size) return 'Select troops or ships you control.';
  if (fleets.some((fleet) => realmFleetCargo(state, fleet.id).reduce((total, army) =>
    total + army.units.filter(({ id }) => !remove.has(id)).length, 0) > realmFleetTransportCapacity({ ships: fleet.ships.filter(({ id }) => !remove.has(id)) }))) {
    return 'Disembark or transfer the army before disbanding the ships carrying it.';
  }
  const faction = realmFaction(state, state.turn)!;
  const due = faction.ledger;
  if (state.phase === 'deficit') {
    const land = armies.flatMap(({ units }) => units).filter(({ id }) => remove.has(id)).reduce((sum, unit) => sum + realmRecruitOptions[unit.kind].upkeep, 0);
    const water = fleets.flatMap(({ ships }) => ships).filter(({ id }) => remove.has(id)).reduce((sum, ship) => sum + NAVAL_SHIPS[ship.kind].upkeep, 0);
    if (!due || faction.gold < due.landUpkeep + due.fleetUpkeep - land - water) return 'There is still too little gold after disbanding.';
    faction.ledger = { ...due, landUpkeep: due.landUpkeep - land, fleetUpkeep: due.fleetUpkeep - water, net: due.net + land + water };
  } else if (armies.some(({ held }) => held) || fleets.some(({ held }) => held)) {
    return 'The formation is waiting to return to the map.';
  } else if (armies.some((army) => army.siegeCityId || armyBesieged(state, army) || realmArmyInContact(state, army))
    || fleets.some((fleet) => state.blockades.some(({ fleetId }) => fleetId === fleet.id) || fleetInContact(state, fleet))) {
    return 'Disengage the formation from contact, siege, or blockade first.';
  }
  for (const army of armies) {
    army.units = army.units.filter(({ id }) => !remove.has(id));
    if (!army.units.length) removeRealmArmy(state, army);
  }
  for (const fleet of fleets) {
    fleet.ships = fleet.ships.filter(({ id }) => !remove.has(id));
    if (!fleet.ships.length) removeRealmFleet(state, fleet);
  }
  noteRealm(state, 'disband', `Units disbanded · ${remove.size}.`, faction.id, [faction.id]);
  if (state.phase === 'deficit') finishRealmPreparation(state, faction.ledger!);
}

function dispatchLandTransfer(state: RealmState, source: RealmArmy, parts: RealmUnit[], target: RealmArmy,
  replacementCommander?: string): string | undefined {
  const origin = source.cityId ?? undefined;
  const all = parts.length === source.units.length;
  const wantsDeparturePoint = !all || origin !== undefined;
  const position = wantsDeparturePoint ? splitPoint(source.position, (point) => !state.armies.some((army) => realmArmyOnLand(army)
    && distance(army.position, point) < 0.1) && directLegal(source.position, point, (sample) => realmCanEnter(state, source.faction, sample))
    && !realmArmyInContact(state, { ...source, position: point, cityId: null })) : source.position;
  if (!position) return 'There is no clear exit for the marching column.';
  const remaining = source.movement - distance(source.position, position) * landCost(position);
  if (remaining < 0) return 'The column requires more movement points to form up.';
  const column = all ? source : buildRealmArmy(state, source.faction, position, parts, null);
  if (all) {
    leaveRealmCity(state, source);
    column.position = position;
  } else {
    const sent = new Set(parts.map(({ id }) => id));
    const previousSize = source.units.length;
    source.units = source.units.filter(({ id }) => !sent.has(id));
    source.movement = remaining * source.units.length / previousSize;
    column.retreated = source.retreated;
  }
  column.movement = 0;
  column.dispatch = { ...(origin ? { cityId: origin } : {}), destinationArmyId: target.id, departureTurn: realmFaction(state, source.faction)!.turns,
    ...(all && replacementCommander === source.commanderId ? { replacementCommander } : {}) };
  rememberRealmDispatchRoute(state, column, target);
  noteRealm(state, 'march', 'The units are on their way to join the army.', source.faction, [source.faction]);
}

export function transferLand(state: RealmState, action: Extract<RealmAction, { type: 'transfer' }>): string | undefined {
  const source = ownedArmy(state, action.armyId);
  const target = action.targetArmyId ? ownedArmy(state, action.targetArmyId) : undefined;
  if (!source || source.movement <= 0 || source.siegeCityId || armyBesieged(state, source) || realmArmyInContact(state, source)) return 'This army is unavailable for unit transfers.';
  const selection = new Set(action.unitIds);
  const units = source.units.filter(({ id }) => selection.has(id));
  if (!units.length || units.length !== selection.size) return 'Select whole units to transfer.';
  if (action.targetArmyId) {
    const quote = realmTransferQuote(state, source.id, action.unitIds, action.targetArmyId);
    if (quote.error || !target) return quote.error ?? 'Units cannot be transferred to this army.';
    if (!quote.immediate) return dispatchLandTransfer(state, source, units, target, action.replacementCommander);
    if (realmArmyInContact(state, target)) return 'Units cannot be transferred to this army.';
  }
  const retreat = source.retreated || Boolean(target?.retreated);
  let movement = 0;
  if (target) {
    if (action.replacementCommander && units.length === source.units.length && action.replacementCommander === source.commanderId) {
      releaseHero(state.heroes, target.id, realmFaction(state, source.faction)?.turns ?? 0);
      const incoming = state.heroes.heroes.find(({ id }) => id === source.commanderId);
      if (incoming) incoming.groupId = target.id;
      target.commanderId = source.commanderId;
    }
    target.units.push(...units);
    target.movement = 0;
    target.retreated = retreat;
  } else {
    const available = (point: Point) => {
      const gap = distance(source.position, point);
      return gap <= 1.00001 && gap >= 0.01 && !state.armies.some((army) => realmArmyOnLand(army) && distance(army.position, point) < 0.1)
        && directLegal(source.position, point, (sample) => realmCanEnter(state, source.faction, sample))
        && !realmArmyInContact(state, { ...source, position: point, cityId: null });
    };
    const point = action.target ?? splitPoint(source.position, available);
    if (!point || units.length === source.units.length || !available(point)) return 'There is no room for a new army.';
    const center: Point = [(source.position[0] + point[0]) / 2, (source.position[1] + point[1]) / 2];
    const remaining = source.movement - distance(source.position, point) * landCost(center);
    if (remaining < 0) return 'Splitting the army requires more movement points.';
    const newArmy = buildRealmArmy(state, source.faction, point, units, null);
    newArmy.movement = remaining * units.length / source.units.length;
    newArmy.marchPath = [source.position, point];
    newArmy.retreated = retreat;
    movement = remaining - newArmy.movement;
  }
  source.units = source.units.filter(({ id }) => !selection.has(id));
  source.movement = movement;
  source.retreated = retreat;
  delete source.dispatch;
  if (!source.units.length) {
    if (target) {
      regroupRealmAgents(state, source, target);
      if (source.agentSabotageTurn !== undefined) target.agentSabotageTurn = Math.max(source.agentSabotageTurn, target.agentSabotageTurn ?? 0);
    }
    removeRealmArmy(state, source);
  }
}

export function repairShip(state: RealmState, action: Extract<RealmAction, { type: 'repair-ship' }>): string | undefined {
  const city = recruitService(state, action.cityId, true);
  const fleet = city ? fleetAtPort(state, city.id, state.turn) : undefined;
  const ship = fleet?.ships.find(({ id }) => id === action.shipId);
  const faction = realmFaction(state, state.turn)!;
  if (!city || city.shipRefillUsed || !fleet || !ship || ship.condition >= 100) return 'The ship cannot be repaired right now.';
  if (faction.gold < 5) return 'Insufficient gold.';
  faction.gold -= 5;
  ship.condition = Math.min(100, ship.condition + 20);
  fleet.movement = 0;
  city.shipRefillUsed = true;
}

export function transferShips(state: RealmState, action: Extract<RealmAction, { type: 'transfer-ships' }>): string | undefined {
  const fleet = ownedFleet(state, action.fleetId);
  const target = action.targetFleetId ? ownedFleet(state, action.targetFleetId) : undefined;
  const available = (group: Fleet) => group.movement > 0 && !state.blockades.some(({ fleetId }) => fleetId === group.id)
    && !fleetInContact(state, group);
  if (!fleet || !available(fleet)) return 'This fleet is unavailable for ship transfers.';
  const selection = new Set(action.shipIds);
  const ships = fleet.ships.filter(({ id }) => selection.has(id));
  if (!ships.length || ships.length !== selection.size) return 'Select whole ships.';
  const remaining = fleet.ships.filter(({ id }) => !selection.has(id));
  const departingCargo = realmFleetCargo(state, fleet.id);
  if (remaining.length && realmFleetTransportLoad(state, fleet.id) > realmFleetTransportCapacity({ ships: remaining })) {
    return 'The remaining ships will have too little room for the army.';
  }
  const retreat = fleet.retreated || Boolean(target?.retreated);
  if (action.targetFleetId && (!target || target === fleet || !available(target) || distance(target.position, fleet.position) > CONTACT_RANGE
    || target.ships.length + ships.length > 4 || !Number.isFinite(waterLineCost(fleet.position, target.position)))) return 'Ships cannot be transferred to this fleet.';
  if (target) {
    if (!remaining.length && realmFleetTransportLoad(state, fleet.id) + realmFleetTransportLoad(state, target.id)
      > realmFleetTransportCapacity({ ships: [...target.ships, ...ships] })) return 'The combined fleet will have too little room for the armies.';
    if (action.replacementCommander === fleet.commanderId && ships.length === fleet.ships.length) {
      releaseHero(state.heroes, target.id, realmFaction(state, fleet.faction)?.turns ?? 0);
      const incoming = state.heroes.heroes.find(({ id }) => id === fleet.commanderId);
      if (incoming) incoming.groupId = target.id;
      target.commanderId = fleet.commanderId;
    }
    target.ships.push(...ships);
    if (!remaining.length && departingCargo.length) {
      for (const army of departingCargo) army.embarkedOn = target.id;
      if (!target.transportPortId && fleet.transportPortId) target.transportPortId = fleet.transportPortId;
    }
    target.movement = 0;
    target.retreated = retreat;
  } else {
    const available = (point: Point) => {
      const gap = distance(point, fleet.position);
      return gap <= 1.00001 && gap >= 0.01 && !state.fleets.some((other) => !other.held && distance(other.position, point) < 0.1)
        && Number.isFinite(waterLineCost(fleet.position, point)) && !fleetInContact(state, { ...fleet, position: point });
    };
    const position = action.target ?? splitPoint(fleet.position, available);
    if (!position || !remaining.length || !available(position)) return 'There is no room for a new fleet.';
    const created = buildRealmFleet(state, state.turn, position, ships);
    created.marchPath = [fleet.position, position];
    created.retreated = retreat;
  }
  fleet.ships = remaining;
  fleet.movement = 0;
  fleet.retreated = retreat;
  if (!fleet.ships.length) removeRealmFleet(state, fleet);
}
