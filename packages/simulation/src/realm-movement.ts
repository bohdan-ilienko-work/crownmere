import { landCost, limitRoute, provinceAt } from './atlas';
import type { LandRoute, Point } from './atlas';
import { canEnterLand } from './diplomacy';
import { factionTraditionBonus } from './faction-traditions';
import { clipFleetRoute, FLEET_CONTACT_RANGE, FLEET_MOVEMENT, waterLineCost } from './naval-navigation';
import type { Fleet, WaterRouteOptions } from './naval-navigation';
import { regroupRealmAgents } from './realm-agents';
import { cityFieldCapacity } from './realm-development';
import { atWar, clipRealmLandMarch, distance, planRealmMarchJourney, province, realmArmyInContact, realmLandRouteContact } from './realm-land';
import { allowsRealmDock, realmArmyOnLand } from './realm-model';
import type { RealmArmy, RealmMarchOrder, RealmMarchPlan, RealmState } from './realm-model';
import { interruptRealmFleetPassage, interruptRealmPassage, realmPassageLocked } from './realm-passage';
import { planRealmSeaPassage, realmWaterRestrictions, synchronizeRealmCargo } from './realm-transport';
import { clearRealmSiege, leaveRealmCity, noteRealm, realmPorts, removeRealmArmy } from './realm-turn';

const EPSILON = 0.000001;
const LAND_MARCH_MOVEMENT = 100;

export function realmArmyMarchBudget(faction: number): number {
  return LAND_MARCH_MOVEMENT + factionTraditionBonus(faction, 'army-movement');
}

export function realmFleetMarchBudget(faction: number): number {
  return FLEET_MOVEMENT + factionTraditionBonus(faction, 'fleet-movement');
}

export interface RealmTravelLeg {
  turn: number;
  points: Point[];
  cost: number;
}

export interface RealmTravelForecast {
  target: Point;
  stop: Point;
  legs: RealmTravelLeg[];
  contact?: { kind: 'army' | 'city' | 'fleet' | 'port'; id: string };
  reason?: string;
}

function through(from: Point, to: Point, fraction: number): Point {
  return [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction];
}

// Subtract a committed leg from the saved route without running a new search.
export function remainingRealmRoute(route: LandRoute, leg: LandRoute): LandRoute {
  if (!leg.segmentCosts.length) return route;
  const index = leg.segmentCosts.length;
  const end = leg.points.at(-1)!;
  const rest = route.segmentCosts[index - 1] - leg.segmentCosts[index - 1];
  const costs = route.segmentCosts.slice(index);
  if (rest > EPSILON) costs.unshift(rest);
  const points = [end, ...route.points.slice(rest > EPSILON ? index : index + 1)];
  return { points, segmentCosts: costs, cost: costs.reduce((total, cost) => total + cost, 0) };
}

type ClipTravelLeg = (route: LandRoute, budget: number) => LandRoute | undefined;

function travelLegs(route: LandRoute, movement: number, fullMovement: number, clip: ClipTravelLeg): RealmTravelLeg[] {
  const legs: RealmTravelLeg[] = [];
  let turn = movement > EPSILON ? 0 : 1;
  while (route.cost > EPSILON) {
    const leg = clip(route, turn ? fullMovement : movement);
    if (!leg?.cost) break;
    legs.push({ turn, points: leg.points, cost: leg.cost });
    route = remainingRealmRoute(route, leg);
    turn++;
  }
  return legs;
}

function capacity(state: RealmState, cityId: string | null): number {
  const city = cityId ? state.cities.find(({ id }) => id === cityId) : undefined;
  return city ? cityFieldCapacity(city) : 8;
}

export function applyLandMarch(state: RealmState, army: RealmArmy, plan: RealmMarchPlan): string | undefined {
  const destination = state.cities.find((city) => city.owner === state.turn && distance(province(city.id).gate, plan.stop) < 0.0001);
  if (destination) {
    if (destination.siegeArmyId) return 'The city is under siege. Defeat the besiegers first.';
    const stationed = state.armies.find((other) => other.id === destination.armyId);
    if ((stationed?.units.length ?? 0) + army.units.length > capacity(state, destination.id)) {
      return 'The garrison has no room for the whole army. Send an individual unit.';
    }
    if (stationed && stationed !== army) {
      if (stationed.faction !== army.faction || stationed.cityId !== destination.id) return 'The garrison is unavailable.';
      stationed.units.push(...army.units);
      stationed.retreated ||= army.retreated;
      stationed.movement = 0;
      regroupRealmAgents(state, army, stationed);
      if (army.agentSabotageTurn) stationed.agentSabotageTurn = Math.max(stationed.agentSabotageTurn ?? 0, army.agentSabotageTurn);
      for (const other of state.armies) if (other.dispatch?.destinationArmyId === army.id) other.dispatch.destinationArmyId = stationed.id;
      for (const city of state.cities) for (const { request } of city.training ?? []) {
        if (request.type === 'recruit' && request.destinationArmyId === army.id) request.destinationArmyId = stationed.id;
      }
      removeRealmArmy(state, army);
      noteRealm(state, 'march', `${province(destination.id).name} · troops joined the garrison.`, stationed.faction, [stationed.faction]);
      return;
    }
  }
  if (state.armies.some((other) => realmArmyOnLand(other) && other.id !== army.id && distance(plan.stop, other.position) < 0.1)) return 'Another army occupies this location.';
  clearRealmSiege(state, army);
  leaveRealmCity(state, army);
  const previous = plan.route.points.at(-2) ?? army.position;
  const lastLength = distance(previous, plan.stop);
  if (lastLength > 0.000001) army.lastApproach = [(plan.stop[0] - previous[0]) / lastLength, (plan.stop[1] - previous[1]) / lastLength];
  army.marchPath = [...plan.route.points];
  army.position = plan.stop;
  army.movement = plan.movement;
  if (destination) {
    army.cityId = destination.id;
    destination.armyId = army.id;
  }
  noteRealm(state, 'march', destination ? `${province(destination.id).name} · the army joined the garrison.`
    : army.units.length === 1 ? 'The unit has completed its march.' : 'The army has completed its march.', army.faction, [army.faction]);
}

function passableLandOwner(state: RealmState, army: RealmArmy, route?: LandRoute): number | undefined {
  const blocked = new Set(state.factions.filter(({ id }) => !canEnterLand(state.diplomacy, army.faction, id)).map(({ id }) => id));
  if (!blocked.size) return undefined;
  const territories = new Map(state.cities.map(({ id, owner }) => [id, owner]));
  const blockedOwner = (point: Point) => {
    const owner = territories.get(provinceAt(point)?.id ?? '');
    return owner && blocked.has(owner) ? owner : undefined;
  };
  const current = blockedOwner(army.position);
  if (current) return current;
  if (!route) return undefined;
  for (let index = 1; index < route.points.length; index++) {
    const start = route.points[index - 1];
    const end = route.points[index];
    const samples = Math.max(1, Math.ceil(distance(start, end) / 0.4));
    for (let step = 1; step <= samples; step++) {
      const owner = blockedOwner(through(start, end, step / samples));
      if (owner) return owner;
    }
  }
}

export function reconcileRealmMarchPermissions(state: RealmState): void {
  for (const army of state.armies) {
    if (!realmArmyOnLand(army) || (!army.marchOrder && !army.dispatch)) continue;
    const route = army.marchOrder?.route ?? army.dispatch?.route;
    const owner = passableLandOwner(state, army, route);
    if (!owner) continue;
    delete army.marchOrder;
    delete army.dispatch;
    interruptRealmPassage(state, army, owner);
  }
  for (const fleet of state.fleets) {
    const dockId = fleet.marchOrder?.dockId;
    if (!dockId || fleet.held) continue;
    const port = state.cities.find(({ id }) => id === dockId);
    if (!port || allowsRealmDock(state, fleet.faction, port.owner)) continue;
    delete fleet.marchOrder;
    if (port.owner !== null) interruptRealmFleetPassage(state, fleet, port.owner, dockId);
    else noteRealm(state, 'naval', 'Route cancelled · destination pier closed.', fleet.faction, [fleet.faction]);
  }
}

function forecast(route: LandRoute, target: Point, legs: RealmTravelLeg[], contact?: RealmTravelForecast['contact'], reason?: string): RealmTravelForecast {
  return { target, stop: legs.at(-1)?.points.at(-1) ?? route.points[0], legs, ...(contact ? { contact } : {}), ...(reason ? { reason } : {}) };
}

export function forecastRealmMarch(state: RealmState, armyId: string, target?: Point, unitId?: string): RealmTravelForecast | null {
  const army = state.armies.find(({ id }) => id === armyId);
  if (!army || !realmArmyOnLand(army) || (target && army.faction !== state.turn) || realmPassageLocked(state, army.id)) return null;
  if (unitId && (!army.units.some(({ id, strength }) => id === unitId && strength > 0)
    || army.units.length > 1 && (army.siegeCityId || realmArmyInContact(state, army, true)))) return null;
  const recipient = !target && army.dispatch && state.armies.find(({ id }) => id === army.dispatch?.destinationArmyId);
  const order = target ? planRealmMarchJourney(state, army, target, true) : army.marchOrder
    ?? (recipient ? planRealmMarchJourney(state, army, recipient.position, true) : undefined);
  if (!order) return null;
  const prefix = realmLandRouteContact(state, army, order.route, true);
  const route = limitRoute(order.route, prefix.cost);
  const deferred = recipient && army.dispatch?.departureTurn === state.factions.find(({ id }) => id === army.faction)?.turns;
  const legs = travelLegs(route, army.faction === state.turn && !deferred ? army.movement : 0, realmArmyMarchBudget(army.faction), limitRoute);
  return forecast(route, order.target, legs, prefix.contact ?? undefined, prefix.explanation ?? order.reason);
}

function seaContact(state: RealmState, fleet: Fleet, target: Point, visibleOnly: boolean): RealmTravelForecast['contact'] {
  const rival = state.fleets.find((other) => other.id !== fleet.id && !other.held && distance(other.position, target) < 0.1
    && atWar(state, fleet.faction, other.faction) && (!visibleOnly || state.seen[fleet.faction]?.some(({ id, visible }) => id === other.id && visible)));
  if (rival) return { kind: 'fleet', id: rival.id };
  const port = realmPorts(state, visibleOnly ? fleet.faction : undefined, true).find(({ dock, owner }) => distance(dock, target) < 0.1 && atWar(state, fleet.faction, owner));
  return port ? { kind: 'port', id: port.id } : undefined;
}

function planWaterJourney(state: RealmState, fleet: Fleet, target: Point, visibleOnly: boolean): RealmMarchOrder | undefined {
  const plan = planRealmSeaPassage(state, { ...fleet, movement: Infinity }, target, visibleOnly);
  if (!plan || plan.route.cost <= EPSILON) return undefined;
  const berth = realmPorts(state, visibleOnly ? fleet.faction : undefined, true).find(({ dock, owner }) =>
    distance(dock, target) < EPSILON && allowsRealmDock(state, fleet.faction, owner));
  return { target, route: plan.route, ...(berth ? { dockId: berth.id } : {}) };
}

function waterPrefix(route: LandRoute, options: WaterRouteOptions): { cost: number; obstructed: boolean } {
  let cost = 0;
  for (let index = 0; index < route.segmentCosts.length; index++) {
    const from = route.points[index];
    const to = route.points[index + 1];
    if (Number.isFinite(waterLineCost(from, to, { ...options, allowExit: true }))) {
      cost += route.segmentCosts[index];
      continue;
    }
    let legal = 0;
    let blocked = 1;
    for (let search = 0; search < 16; search++) {
      const mid = (legal + blocked) / 2;
      if (Number.isFinite(waterLineCost(from, through(from, to, mid), { ...options, allowExit: true }))) legal = mid;
      else blocked = mid;
    }
    return { cost: cost + route.segmentCosts[index] * legal, obstructed: true };
  }
  return { cost, obstructed: false };
}

export function forecastRealmFleetMarch(state: RealmState, fleetId: string, target?: Point): RealmTravelForecast | null {
  const fleet = state.fleets.find(({ id, held }) => id === fleetId && !held);
  if (!fleet || (target && fleet.faction !== state.turn)) return null;
  const order = target ? planWaterJourney(state, fleet, target, true) : fleet.marchOrder;
  if (!order) return null;
  const options = realmWaterRestrictions(state, fleet, true);
  const prefix = waterPrefix(order.route, options);
  const route = limitRoute(order.route, prefix.cost);
  const clip = (part: LandRoute, movement: number) => clipFleetRoute({ ...fleet, position: part.points[0], movement }, part, options)?.route;
  const legs = travelLegs(route, fleet.faction === state.turn ? fleet.movement : 0, realmFleetMarchBudget(fleet.faction), clip);
  return forecast(route, order.target, legs, seaContact(state, fleet, order.target, true), prefix.obstructed ? 'The route is blocked.' : undefined);
}

export function keepRealmMarchRemainder(group: RealmArmy | Fleet, journey: RealmMarchOrder, route: LandRoute, interrupted: boolean): void {
  const remaining = remainingRealmRoute(journey.route, route);
  if (interrupted || remaining.cost <= EPSILON || distance(group.position, remaining.points[0]) > EPSILON) delete group.marchOrder;
  else group.marchOrder = { ...journey, route: remaining };
}

function executeLandLeg(state: RealmState, army: RealmArmy, order: RealmMarchOrder): string | undefined {
  const leg = clipRealmLandMarch(state, army, order, false);
  if (leg.route.cost <= EPSILON) return leg.explanation ?? 'This route is unavailable to the army.';
  const error = applyLandMarch(state, army, leg);
  if (!error) keepRealmMarchRemainder(army, order, leg.route, Boolean(leg.contact));
  return error;
}

export function startRealmMarch(state: RealmState, army: RealmArmy, target: Point): string | undefined {
  if (realmPassageLocked(state, army.id)) return 'The army is carrying out a withdrawal order.';
  const order = planRealmMarchJourney(state, army, target, false);
  if (!order || order.route.cost <= EPSILON) return order?.reason ?? 'This route is unavailable to the army.';
  if (army.movement <= EPSILON) { army.marchOrder = order; return; }
  return executeLandLeg(state, army, order);
}

function fleetHasContact(state: RealmState, fleet: Fleet): boolean {
  return state.fleets.some((other) => other.id !== fleet.id && !other.held && atWar(state, fleet.faction, other.faction)
    && other.ships.some(({ condition }) => condition > 0) && distance(fleet.position, other.position) <= FLEET_CONTACT_RANGE + EPSILON
    && Number.isFinite(waterLineCost(fleet.position, other.position)));
}

function executeSeaLeg(state: RealmState, fleet: Fleet, order: RealmMarchOrder): string | undefined {
  const options = realmWaterRestrictions(state, fleet, false);
  const prefix = waterPrefix(order.route, options);
  const route = limitRoute(order.route, prefix.cost);
  const leg = clipFleetRoute(fleet, route, options);
  if (!leg) return 'This route is unavailable to the fleet.';
  if (fleet.id === state.freeBlockade?.fleetId) delete state.freeBlockade;
  fleet.position = leg.stop;
  fleet.marchPath = [...leg.route.points];
  fleet.movement = leg.movement;
  state.blockades = state.blockades.filter(({ fleetId }) => fleet.id !== fleetId);
  keepRealmMarchRemainder(fleet, order, leg.route, prefix.obstructed && leg.route.cost + EPSILON >= prefix.cost || fleetHasContact(state, fleet));
}

export function startRealmFleetMarch(state: RealmState, fleet: Fleet, target: Point): string | undefined {
  const order = planWaterJourney(state, fleet, target, false);
  if (!order) return 'This route is unavailable to the fleet.';
  if (fleet.movement <= EPSILON) { fleet.marchOrder = order; return; }
  return executeSeaLeg(state, fleet, order);
}

function marchCanceled(state: RealmState, group: RealmArmy | Fleet, reason: string): void {
  delete group.marchOrder;
  noteRealm(state, 'march', `Route cancelled · ${reason}`, group.faction, [group.faction]);
}

export function advanceRealmMarches(state: RealmState, faction: number): void {
  reconcileRealmMarchPermissions(state);
  for (const army of [...state.armies]) {
    const order = army.marchOrder;
    if (army.faction !== faction || !order || army.movement <= EPSILON) continue;
    if (!realmArmyOnLand(army) || army.siegeCityId || realmPassageLocked(state, army.id)
      || state.cities.some(({ id, siegeArmyId }) => id === army.cityId && siegeArmyId)) {
      marchCanceled(state, army, 'The army is temporarily unable to march.');
      continue;
    }
    if (realmArmyInContact(state, army)) { marchCanceled(state, army, 'The army encountered an enemy.'); continue; }
    if (distance(army.position, order.route.points[0]) > EPSILON || !Number.isFinite(landCost(army.position))) {
      marchCanceled(state, army, 'The army changed position.');
      continue;
    }
    const error = executeLandLeg(state, army, order);
    if (error) marchCanceled(state, army, error);
  }
  for (const fleet of state.fleets) {
    const order = fleet.marchOrder;
    if (fleet.faction !== faction || !order || fleet.movement <= EPSILON) continue;
    if (fleet.held || fleetHasContact(state, fleet)) { marchCanceled(state, fleet, 'The fleet stopped near an enemy.'); continue; }
    if (distance(fleet.position, order.route.points[0]) > EPSILON) { marchCanceled(state, fleet, 'The fleet changed position.'); continue; }
    const error = executeSeaLeg(state, fleet, order);
    if (error) marchCanceled(state, fleet, error);
  }
  synchronizeRealmCargo(state);
}
