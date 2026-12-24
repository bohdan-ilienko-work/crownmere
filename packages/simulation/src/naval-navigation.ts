import { atlas, findTerrainRouteToAny, limitRoute, waterCost } from './atlas';
import type { BattleWindow, LandRoute, Point } from './atlas';
import type { RealmMarchOrder } from './realm-model';
import type { PortBlockadePolicy, PortTradeBlockade } from './realm-port-blockades';
import { add, direction, distance, dot, scale, subtract } from './battle-navigation';

export const FLEET_MOVEMENT = 120;
export const FLEET_VISION = 60;
export const FLEET_CONTACT_RANGE = 8;
export const FLEET_CONTACT_COST = 10;
export const NAVAL_RETREAT_DISTANCE = 24;
const EPSILON = 1e-8;

export const NAVAL_SHIPS = {
  boat: { name: 'Boat', gold: 65, reserves: 6, upkeep: 4, transport: 2, speed: 14, weight: 1, pressure: 5 },
  barge: { name: 'Barge', gold: 100, reserves: 10, upkeep: 7, transport: 4, speed: 10, weight: 2, pressure: 4 },
  swift: { name: 'Swift', gold: 85, reserves: 8, upkeep: 6, transport: 1, speed: 22, weight: 1, pressure: 3 },
} as const;

export type ShipKind = keyof typeof NAVAL_SHIPS;

export interface Ship {
  id: string;
  kind: ShipKind;
  condition: number;
}

export interface Fleet {
  id: string;
  faction: number;
  held?: true;
  transportPortId?: string;
  position: Point;
  marchPath?: Point[];
  marchOrder?: RealmMarchOrder;
  movement: number;
  retreated: boolean;
  ships: Ship[];
  commanderId: string;
}

export function fleetTransportCapacity(fleet: Pick<Fleet, 'ships'>): number {
  return fleet.ships.reduce((total, { kind, condition }) => total + (condition > 0 ? NAVAL_SHIPS[kind].transport : 0), 0);
}

export interface Blockade {
  portId: string;
  fleetId: string;
  policy?: PortBlockadePolicy;
}

export interface NavalPort {
  id: string;
  dock: Point;
  owner: number | null;
  capacity?: number;
  tradeBlockade?: PortTradeBlockade;
}

export type NavalRelationship = (a: number, b: number) => boolean;

export interface WaterRouteOptions {
  blocked?: readonly Point[];
  window?: BattleWindow;
  allowExit?: boolean;
  occupied?: readonly Point[];
  forbiddenDocks?: readonly Point[];
  approach?: Point;
}

function obstacleBlocks(from: Point, to: Point, center: Point, origin: Point, allowExit: boolean): boolean {
  const move = subtract(to, from);
  const relative = subtract(from, center);
  const radius = FLEET_CONTACT_RANGE + EPSILON;
  if (allowExit && distance(origin, center) <= radius && distance(from, center) <= radius && dot(relative, move) >= 0) return false;
  const squaredLength = dot(move, move);
  const t = squaredLength ? Math.max(0, Math.min(1, -dot(relative, move) / squaredLength)) : 0;
  return distance(add(from, scale(move, t)), center) < FLEET_CONTACT_RANGE - EPSILON;
}

function validWaterEdge(origin: Point, from: Point, to: Point, options: WaterRouteOptions): boolean {
  return !options.blocked?.some((point) => obstacleBlocks(from, to, point, origin, options.allowExit === true));
}

export function waterLineCost(from: Point, to: Point, options: WaterRouteOptions = {}): number {
  const withinWindow = (point: Point) => !options.window || point.every((coordinate, axis) => (
    coordinate >= options.window!.origin[axis] && coordinate <= options.window!.origin[axis] + options.window!.size[axis]
  ));
  if (!withinWindow(from) || !withinWindow(to) || !Number.isFinite(waterCost(from)) || !Number.isFinite(waterCost(to)) || !validWaterEdge(from, from, to, options)) return Infinity;
  const length = distance(from, to);
  const count = Math.max(1, Math.ceil(length * 2));
  const delta = scale(subtract(to, from), 1 / count);
  let units = 0;
  for (let index = 0; index < count; index++) {
    const cost = waterCost(add(from, scale(delta, index + 0.5)));
    if (!Number.isFinite(cost)) return Infinity;
    units += cost;
  }
  return units * length / count;
}

export function findWaterRoute(start: Point, target: Point, options: WaterRouteOptions = {}): LandRoute | null {
  return routeToWaterPoints(start, [target], options);
}

function routeToWaterPoints(start: Point, targets: readonly Point[], options: WaterRouteOptions): LandRoute | null {
  const blocked = (target: Point) => options.blocked?.some(point => distance(target, point) < FLEET_CONTACT_RANGE - EPSILON);
  if (!options.allowExit && blocked(start)) return null;
  return findTerrainRouteToAny(start, targets.filter(target => !blocked(target)), {
    window: options.window,
    costAt: waterCost,
    minCost: 1,
    validEdge: (from, to) => validWaterEdge(start, from, to, options),
  });
}

function protectedEntrance(point: Point): boolean {
  return atlas.water.tradeEntrances.some((entry) => distance(entry.point, point) < atlas.water.tradeEntranceNoParkingRadius - EPSILON);
}

function unavailableStop(point: Point, options: WaterRouteOptions): boolean {
  return protectedEntrance(point) || [...options.occupied ?? [], ...options.forbiddenDocks ?? []]
    .some((occupied) => distance(point, occupied) < 0.25);
}

export interface FleetMarch {
  route: LandRoute;
  stop: Point;
  movement: number;
}

export function clipFleetRoute(fleet: Fleet, route: LandRoute, options: WaterRouteOptions): FleetMarch | null {
  let budget = Math.min(fleet.movement, route.cost);
  let clipped = limitRoute(route, budget);
  while (budget > 0 && unavailableStop(clipped.points.at(-1)!, options)) {
    budget = Math.max(0, budget - 0.25);
    clipped = limitRoute(route, budget);
  }
  return clipped.cost > EPSILON ? { route: clipped, stop: clipped.points.at(-1)!, movement: Math.max(0, fleet.movement - clipped.cost) } : null;
}

export function planFleetMarch(fleet: Fleet, target: Point, options: WaterRouteOptions = {}): FleetMarch | null {
  if (fleet.held || !fleet.ships.length || fleet.movement <= 0 || distance(fleet.position, target) < EPSILON) return null;
  const route = findWaterRoute(fleet.position, target, { ...options, allowExit: true });
  return route ? clipFleetRoute(fleet, route, options) : null;
}

function rotate([x, z]: Point, degrees: number): Point {
  const radians = degrees * Math.PI / 180;
  return [x * Math.cos(radians) - z * Math.sin(radians), x * Math.sin(radians) + z * Math.cos(radians)];
}

export function planFleetApproach(fleet: Fleet, target: Point, options: WaterRouteOptions = {}): FleetMarch | null {
  if (fleet.held || !fleet.ships.some(({ condition }) => condition > 0) || !Number.isFinite(waterCost(target))) return null;
  if (distance(fleet.position, target) <= FLEET_CONTACT_RANGE + EPSILON && Number.isFinite(waterLineCost(fleet.position, target))) {
    return { route: { points: [fleet.position], cost: 0, segmentCosts: [] }, stop: fleet.position, movement: fleet.movement };
  }
  if (fleet.movement <= 0) return null;
  const axis = direction(target, fleet.position);
  const turns = [0];
  for (let angle = 5; angle < 180; angle += 5) turns.push(angle, -angle);
  turns.push(180);
  const destinations = turns.map(turn => add(target, scale(rotate(axis, turn), FLEET_CONTACT_RANGE)))
    .filter(point => !unavailableStop(point, options) && Number.isFinite(waterLineCost(point, target)));
  const route = routeToWaterPoints(fleet.position, destinations, { ...options, allowExit: true });
  return route ? clipFleetRoute(fleet, route, options) : null;
}

function* legalFleetRetreats(fleet: Fleet, opponentPosition: Point, options: WaterRouteOptions): Generator<Point, void> {
  if (fleet.held) return;
  const axis = distance(opponentPosition, fleet.position) > EPSILON
    ? direction(opponentPosition, fleet.position)
    : direction([0, 0], options.approach ?? [1, 0]);
  const restrictions = { ...options, allowExit: true, blocked: [...options.blocked ?? [], opponentPosition] };
  for (let angle = 0; angle <= 60; angle++) {
    for (const degrees of angle === 0 ? [0] : [angle, -angle]) {
      const finish = add(fleet.position, scale(rotate(axis, degrees), NAVAL_RETREAT_DISTANCE));
      if (unavailableStop(finish, restrictions)) continue;
      if (restrictions.blocked.some((point) => distance(point, finish) < FLEET_CONTACT_RANGE - EPSILON)) continue;
      if (Number.isFinite(waterLineCost(fleet.position, finish, restrictions))) yield finish;
    }
  }
}

export function fleetRetreat(fleet: Fleet, opponentPosition: Point, options: WaterRouteOptions = {}): Point | null {
  return legalFleetRetreats(fleet, opponentPosition, options).next().value ?? null;
}

export function fleetRetreatOptions(fleet: Fleet, opponentPosition: Point, options: WaterRouteOptions = {}): Point[] {
  return [...legalFleetRetreats(fleet, opponentPosition, options)];
}

export function nearestFreeWater(position: Point, options: WaterRouteOptions = {}): Point | null {
  for (let radius = 0.5; radius <= NAVAL_RETREAT_DISTANCE; radius += 0.5) {
    for (let degrees = 0; degrees < 360; degrees += 5) {
      const point = add(position, scale(rotate([1, 0], degrees), radius));
      if (unavailableStop(point, options) || options.blocked?.some((enemy) => distance(enemy, point) < FLEET_CONTACT_RANGE - EPSILON)) continue;
      if (Number.isFinite(waterLineCost(position, point, { ...options, allowExit: true }))) return point;
    }
  }
  return null;
}

export function fleetDockedAt(fleet: Fleet, dock: Point): boolean {
  return !fleet.held && distance(fleet.position, dock) < EPSILON;
}

export function navalContact(attacker: Fleet, defender: Fleet, atWar: NavalRelationship): boolean {
  return !attacker.held && !defender.held && attacker.faction !== defender.faction && atWar(attacker.faction, defender.faction)
    && attacker.ships.some(({ condition }) => condition > 0) && defender.ships.some(({ condition }) => condition > 0)
    && distance(attacker.position, defender.position) <= FLEET_CONTACT_RANGE + EPSILON
    && Number.isFinite(waterLineCost(attacker.position, defender.position));
}

export function clearInvalidBlockades(blockades: readonly Blockade[], ports: readonly NavalPort[], fleets: readonly Fleet[], atWar: NavalRelationship): Blockade[] {
  return blockades.filter(({ portId, fleetId }) => {
    const fleet = fleets.find(({ id }) => id === fleetId);
    const port = ports.find(({ id }) => id === portId);
    return fleet && port && !fleet.held && fleet.ships.some(({ condition }) => condition > 0)
      && (port.owner === null || (port.owner !== fleet.faction && atWar(fleet.faction, port.owner)))
      && distance(fleet.position, port.dock) <= FLEET_CONTACT_RANGE + EPSILON
      && Number.isFinite(waterLineCost(fleet.position, port.dock));
  });
}

export function canBlockade(
  fleet: Fleet, port: NavalPort, owner: number | null, atWar: NavalRelationship,
  fleets: readonly Fleet[], blockades: readonly Blockade[] = [], freeAfterBattle = false,
): string | null {
  if (owner === fleet.faction || (owner !== null && !atWar(fleet.faction, owner))) return 'A blockade is only allowed against neutral or enemy ports.';
  if (fleet.held || !fleet.ships.some(({ condition }) => condition > 0)) return 'An active fleet is required for a blockade.';
  if (!freeAfterBattle && fleet.movement < FLEET_CONTACT_COST) return 'A blockade requires 10 MP.';
  if (distance(fleet.position, port.dock) > FLEET_CONTACT_RANGE + EPSILON || !Number.isFinite(waterLineCost(fleet.position, port.dock))) {
    return 'Approach to within 8 steps of the pier by water.';
  }
  if (blockades.some(({ portId, fleetId }) => portId === port.id || fleetId === fleet.id)) return 'The blockade position is already occupied.';
  if (fleets.some((other) => other.id !== fleet.id && other.ships.some(({ condition }) => condition > 0) && fleetDockedAt(other, port.dock))) {
    return 'Clear the pier first.';
  }
  return null;
}

export interface TradeVoyage {
  portId: string;
  income: number;
  entranceId: number | null;
  route: LandRoute | null;
  reason: 'open' | 'blockade' | 'intercepted' | 'damaged';
  blockadeCollectors?: number[];
}

interface TradeRoute {
  id: number;
  route: LandRoute;
}

const tradeRouteCache = new Map<string, TradeRoute | null>();

function marketRoute(dock: Point, blocked: Point[]): TradeRoute | null {
  if (blocked.some((point) => distance(point, dock) < FLEET_CONTACT_RANGE - EPSILON)) return null;
  const key = JSON.stringify([dock, blocked]);
  const known = tradeRouteCache.get(key);
  if (known !== undefined) return known;
  let best: TradeRoute | null = null;
  const byDistance = [...atlas.water.tradeEntrances].sort((a, b) => distance(a.point, dock) - distance(b.point, dock) || a.id - b.id);
  for (const entrance of byDistance) {
    if (best && distance(entrance.point, dock) > best.route.cost + EPSILON) break;
    const route = findWaterRoute(dock, entrance.point, { blocked });
    if (!route) continue;
    if (!best || route.cost < best.route.cost - EPSILON || (Math.abs(route.cost - best.route.cost) <= EPSILON && entrance.id < best.id)) {
      best = { id: entrance.id, route };
    }
  }
  if (tradeRouteCache.size >= 256) tradeRouteCache.clear();
  tradeRouteCache.set(key, best);
  return best;
}

export interface TradeIncome {
  income: number;
  portIncome: number;
  treatyIncome: number;
  treatyPartners: number[];
  voyages: TradeVoyage[];
}

export function calculateTrade(
  faction: number, ports: readonly NavalPort[], fleets: readonly Fleet[], atWar: NavalRelationship,
  blockades: readonly Blockade[], tradingWith?: NavalRelationship,
): TradeIncome {
  const activeBlockades = clearInvalidBlockades(blockades, ports, fleets, atWar);
  function voyagesFor(owner: number): TradeVoyage[] {
    const hostileFleets = fleets.filter((fleet) => !fleet.held && fleet.ships.some(({ condition }) => condition > 0) && atWar(owner, fleet.faction))
      .sort((a, b) => a.position[0] - b.position[0] || a.position[1] - b.position[1]);
    return ports.filter((port) => port.owner === owner).map((port) => {
      const blockade = activeBlockades.find(({ portId }) => portId === port.id);
      const tollFleet = blockade?.policy && blockade.policy !== 'closed' ? fleets.find(({ id }) => id === blockade.fleetId) : undefined;
      const tradeBlockade = port.tradeBlockade ?? (blockade && {
        closed: !tollFleet,
        collectors: tollFleet && blockade.policy === 'tribute' ? [tollFleet.faction] : [],
        fleetId: tollFleet?.id,
      });
      if (tradeBlockade?.closed) {
        return { portId: port.id, income: 0, entranceId: null, route: null, reason: 'blockade' };
      }
      const capacity = port.capacity ?? 1;
      if (!Number.isFinite(capacity) || capacity <= 0) return { portId: port.id, income: 0, entranceId: null, route: null, reason: 'damaged' };
      const route = marketRoute(port.dock, hostileFleets.filter(({ id }) => id !== tradeBlockade?.fleetId).map(({ position }) => position));
      return route
        ? { portId: port.id, income: Math.floor(25 * capacity + EPSILON), entranceId: route.id, route: route.route, reason: 'open',
            ...(tradeBlockade?.collectors.length ? { blockadeCollectors: tradeBlockade.collectors } : {}) }
        : { portId: port.id, income: 0, entranceId: null, route: null, reason: 'intercepted' };
    });
  }
  const voyages = voyagesFor(faction);
  const portIncome = voyages.reduce((total, { income }) => total + income, 0);
  let treatyPartners: number[] = [];
  if (tradingWith && portIncome) {
    const partners = new Set(ports.flatMap(({ owner }) => owner !== null && owner !== faction && tradingWith(faction, owner) ? [owner] : []));
    treatyPartners = [...partners].filter((partner) => voyagesFor(partner).some(({ income }) => income > 0)).sort((a, b) => a - b);
  }
  const treatyIncome = 8 * treatyPartners.length;
  return { income: portIncome + treatyIncome, portIncome, treatyIncome, treatyPartners, voyages };
}
