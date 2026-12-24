import { navalWeatherModifiers, navalWeatherRange, type BattleWeather } from './battle-weather';
import { findTerrainRoute, tacticalToWorld, waterCost } from './atlas';
import type { BattleWindow, Point } from './atlas';
import { BATTLE_TICK_MS, PACED_BATTLE_TICKS } from './battle';
import type { BattleAITemperament, BattleSide } from './battle';
import { planNavalOrders } from './naval-ai';
import { add, compareBattleIds, direction, distance, scale, subtract, tangent } from './battle-navigation';
import { battleLineDeploymentZone, deploymentZoneFits } from './battle-deployment';
import { footprintFits, footprintLineFits, nearbyBattlePoints } from './battle-placement';
import { NAVAL_SHIPS } from './naval-navigation';
import type { Ship } from './naval-navigation';

export const NAVAL_CIRCLE_RADIUS = 24;
export const NAVAL_CONTEST_RADIUS = 16;
export const NAVAL_HOLD_TICKS = 400;
export const NAVAL_MAX_TICKS = 3000;
const SHIP_RADIUS = 3;
const TICKS_PER_SECOND = 1000 / BATTLE_TICK_MS;
const EPSILON = 1e-8;

export interface NavalShipSpec extends Ship {
  position: Point;
  side: BattleSide;
  shield?: number;
  shoalSpeed?: number;
}

export interface NavalBattleSpec {
  weather?: BattleWeather;
  id: string;
  field: BattleWindow;
  meeting: Point;
  approach: Point;
  size: Point;
  ships: NavalShipSpec[];
  tacticalRules?: 'paced';
  aiTemperaments?: Partial<Record<BattleSide, BattleAITemperament>>;
}

export function navalBattleDurationTicks(spec: NavalBattleSpec): number {
  return spec.tacticalRules === 'paced' ? PACED_BATTLE_TICKS : NAVAL_MAX_TICKS;
}

export interface NavalTerrain {
  costAt(point: Point): number;
}

export type NavalOrder = { type: 'move'; to: Point } | { type: 'contest'; targetId: string } | { type: 'circle' } | { type: 'hold' };

export interface NavalBattleShip extends NavalShipSpec {
  facing: Point;
  order: NavalOrder;
  shield: number;
  destination: Point | null;
  path: Point[];
  shipsSunk?: number;
  conditionLost?: number;
}

export type NavalEndReason = 'destroyed' | 'mutual-destruction' | 'circle' | 'timeout' | 'withdrawal';

export interface NavalBattleResult {
  id: string;
  winner: BattleSide | null;
  reason: NavalEndReason;
  tick: number;
  ships: Record<string, number>;
  shipStats?: Record<string, NavalShipStatistics>;
}

export interface NavalShipStatistics {
  shipsSunk: number;
  conditionLost: number;
  sunk: boolean;
}

export type NavalBattleEvent =
  | { type: 'order'; tick: number; shipId: string; order: NavalOrder; destination?: Point | null; path?: Point[] }
  | { type: 'contest'; tick: number; shipId: string; condition: number; shield: number }
  | { type: 'result'; tick: number; winner: BattleSide | null; reason: NavalEndReason };

interface NavalPendingOrder {
  shipId: string;
  order: NavalOrder;
  destination: Point | null;
  path: Point[];
}

export interface NavalBattleState {
  id: string;
  spec: NavalBattleSpec;
  tick: number;
  ships: NavalBattleShip[];
  holdTicks: Record<BattleSide, number>;
  weight: Record<BattleSide, number>;
  pending: NavalPendingOrder[];
  logs: NavalBattleEvent[];
  result: NavalBattleResult | null;
  /** Present when this battle has recorded attribution from its opening. */
  trackCombatStats?: true;
}

const HOLD: NavalOrder = { type: 'hold' };
const SIDES = ['attacker', 'defender'] as const;

export function navalTerrain(spec: NavalBattleSpec): NavalTerrain {
  return { costAt: (point) => waterCost(tacticalToWorld(point, spec.field)) };
}

function radiusContains(center: Point, radius: number, position: Point): boolean {
  return distance(center, position) <= radius + EPSILON;
}

function availableWater(spec: NavalBattleSpec, point: Point, terrain: NavalTerrain): boolean {
  return point[0] >= 0 && point[0] <= spec.size[0] && point[1] >= 0 && point[1] <= spec.size[1]
    && Number.isFinite(terrain.costAt(point));
}

function sailingPace(spec: NavalBattleSpec): number {
  return spec.tacticalRules === 'paced' ? 0.72 : 1;
}

function sailRate(cost: number, shoalSpeed: number): number {
  return cost === 2 ? 1 / shoalSpeed : cost;
}

function directWater(spec: NavalBattleSpec, from: Point, to: Point, terrain: NavalTerrain): boolean {
  const length = distance(from, to);
  const samples = Math.max(1, Math.ceil(length / 1.5));
  const delta = scale(subtract(to, from), 1 / samples);
  return Array.from({ length: samples + 1 }, (_, index) => add(from, scale(delta, index)))
    .every((point) => availableWater(spec, point, terrain));
}

function navalBattleRoute(spec: NavalBattleSpec, from: Point, to: Point, terrain: NavalTerrain, shoalSpeed = 0.5) {
  return findTerrainRoute(from, to, {
    window: { origin: [0, 0], size: spec.size },
    costAt: (point) => sailRate(terrain.costAt(point), shoalSpeed),
    minCost: 1,
    gridStep: 4,
    sampleSize: 1.5,
  });
}

export function findNavalBattlePath(spec: NavalBattleSpec, from: Point, to: Point, terrain: NavalTerrain, shoalSpeed = 0.5): Point[] | null {
  return navalBattleRoute(spec, from, to, terrain, shoalSpeed)?.points.slice(1) ?? null;
}

function setupShips(spec: NavalBattleSpec): NavalBattleShip[] {
  return spec.ships.map((ship) => ({
    ...ship,
    condition: Math.max(0, Math.min(100, Math.round(ship.condition))),
    shield: Math.max(0, ship.shield ?? 0),
    facing: scale(direction([0, 0], spec.approach), ship.side === 'attacker' ? 1 : -1),
    order: HOLD,
    destination: null,
    path: [],
  })).sort(compareBattleIds);
}

export function createNavalBattle(spec: NavalBattleSpec): NavalBattleState {
  const state: NavalBattleState = {
    id: spec.id, spec, tick: 0, ships: setupShips(spec), holdTicks: { attacker: 0, defender: 0 },
    weight: { attacker: 0, defender: 0 }, pending: [], logs: [], result: null, trackCombatStats: true,
  };
  updateWeight(state);
  return state;
}

export function navalDeploymentZone(spec: NavalBattleSpec, side: BattleSide): readonly Point[] {
  return battleLineDeploymentZone(spec, spec.ships, side, NAVAL_CIRCLE_RADIUS + SHIP_RADIUS);
}

export function deployNavalShip(state: NavalBattleState, shipId: string, point: Point, terrain = navalTerrain(state.spec)): boolean {
  const ship = state.ships.find(({ id }) => id === shipId);
  if (!ship || ship.condition <= 0 || state.tick || state.result || !shipFits(state.spec, point, terrain)) return false;
  const zone = navalDeploymentZone(state.spec, ship.side);
  if (!deploymentZoneFits(zone, point, SHIP_RADIUS)) return false;
  const initial = state.spec.ships.find(({ id }) => id === shipId);
  if (!initial || state.ships.some((other) => other.id !== shipId && other.condition > 0
    && distance(point, other.position) < 2 * SHIP_RADIUS - EPSILON)) return false;
  const staysInZone = deploymentZoneFits(zone, initial.position);
  const fits = (position: Point) => distance(position, initial.position) <= EPSILON
    || ((!staysInZone || deploymentZoneFits(zone, position)) && shipFits(state.spec, position, terrain));
  if (!footprintLineFits(initial.position, point, fits)) {
    const footprintTerrain = { costAt: (position: Point) => fits(position) ? terrain.costAt(position) : Infinity };
    if (!findNavalBattlePath(state.spec, initial.position, point, footprintTerrain, ship.shoalSpeed)) return false;
  }
  ship.position = point;
  state.pending = state.pending.filter((queued) => queued.shipId !== shipId);
  updateWeight(state);
  return true;
}

function shipFits(spec: NavalBattleSpec, point: Point, terrain: NavalTerrain): boolean {
  return footprintFits(point, SHIP_RADIUS, (sample) => availableWater(spec, sample, terrain));
}

export function resetNavalDeployment(state: NavalBattleState): void {
  if (state.tick || state.result) return;
  state.ships = setupShips(state.spec);
  state.pending = [];
  updateWeight(state);
}

function inContest(state: NavalBattleState, ship: NavalBattleShip, enemy: NavalBattleShip, terrain: NavalTerrain): boolean {
  return enemy.condition > 0 && radiusContains(ship.position, NAVAL_CONTEST_RADIUS * navalWeatherRange(state.spec.weather), enemy.position)
    && directWater(state.spec, ship.position, enemy.position, terrain);
}

function nearestRival(state: NavalBattleState, ship: NavalBattleShip, terrain: NavalTerrain): NavalBattleShip | undefined {
  const rivals = state.ships.filter((other) => other.side !== ship.side && inContest(state, ship, other, terrain));
  if (ship.order.type === 'contest') {
    const { targetId } = ship.order;
    const selected = rivals.find(({ id }) => id === targetId);
    if (selected) return selected;
  }
  return rivals.sort((a, b) => distance(a.position, ship.position) - distance(b.position, ship.position) || compareBattleIds(a, b))[0];
}

function occupied(state: NavalBattleState, ship: NavalBattleShip, point: Point): boolean {
  return state.ships.some((other) => {
    if (other.id === ship.id || other.condition <= 0) return false;
    if (distance(other.position, point) < 2 * SHIP_RADIUS - EPSILON) return true;
    const destination = state.pending.find((queued) => queued.shipId === other.id)?.destination ?? other.destination;
    return destination && distance(destination, point) < 2 * SHIP_RADIUS - EPSILON;
  });
}

function berthOrder(state: NavalBattleState, ship: NavalBattleShip, order: Extract<NavalOrder, { type: 'circle' | 'move' }>, terrain: NavalTerrain): NavalPendingOrder | null {
  const center = state.spec.meeting;
  if (order.type === 'circle' && radiusContains(center, NAVAL_CIRCLE_RADIUS, ship.position)) {
    return { shipId: ship.id, order, destination: ship.position, path: [] };
  }
  if (order.type === 'move' && !availableWater(state.spec, order.to, terrain)) return null;
  const points = [...nearbyBattlePoints(order.type === 'circle' ? center : order.to, 2 * SHIP_RADIUS)];
  if (order.type === 'circle') points.sort((a, b) => distance(ship.position, a) - distance(ship.position, b));
  function seek(points: Point[]): NavalPendingOrder | null {
    for (const point of points) {
      if (!shipFits(state.spec, point, terrain) || occupied(state, ship, point)) continue;
      const path = findNavalBattlePath(state.spec, ship.position, point, terrain, ship.shoalSpeed);
      if (path) return { shipId: ship.id, order, destination: point, path };
    }
    return null;
  }
  const berth = seek(points);
  if (berth || order.type === 'move') return berth;
  const waitingRadius = NAVAL_CIRCLE_RADIUS + SHIP_RADIUS;
  const waiting = [...nearbyBattlePoints(center, waitingRadius / 4)]
    .filter((point) => distance(center, point) > NAVAL_CIRCLE_RADIUS)
    .sort((a, b) => distance(ship.position, a) - distance(ship.position, b));
  return seek(waiting) ?? { shipId: ship.id, order, destination: null, path: [] };
}

function prepareOrder(state: NavalBattleState, ship: NavalBattleShip, order: NavalOrder, terrain: NavalTerrain): NavalPendingOrder | null {
  if (order.type === 'circle' || order.type === 'move') return berthOrder(state, ship, order, terrain);
  if (order.type === 'hold') return { shipId: ship.id, order, destination: null, path: [] };
  const rival = state.ships.find(({ id, side, condition }) => id === order.targetId && side !== ship.side && condition > 0);
  if (!rival) return null;
  const path = inContest(state, ship, rival, terrain) ? [] : findNavalBattlePath(state.spec, ship.position, rival.position, terrain, ship.shoalSpeed);
  return path ? { shipId: ship.id, order, destination: rival.position, path } : null;
}

export function issueNavalOrder(state: NavalBattleState, shipId: string, order: NavalOrder, terrain = navalTerrain(state.spec)): boolean {
  if (state.result) return false;
  const ship = state.ships.find(({ id, condition }) => id === shipId && condition > 0);
  if (!ship) return false;
  const prepared = prepareOrder(state, ship, order, terrain);
  if (!prepared) return false;
  queueNavalOrder(state, prepared);
  return true;
}

function queueNavalOrder(state: NavalBattleState, order: NavalPendingOrder) {
  state.pending = state.pending.filter((queued) => queued.shipId !== order.shipId);
  state.pending.push(order);
}

export function issueGroupNavalMove(state: NavalBattleState, shipIds: readonly string[], target: Point,
  terrain = navalTerrain(state.spec)): number {
  if (state.result) return 0;
  const selectedIds = new Set(shipIds);
  const ships = state.ships.filter((ship) => ship.condition > 0 && selectedIds.has(ship.id));
  const order = { type: 'move', to: target } as const;
  if (!ships.length) return 0;
  if (ships.length === 1) return Number(issueNavalOrder(state, ships[0].id, order, terrain));
  if (!availableWater(state.spec, target, terrain)) return 0;
  const ranked = ships.map((ship) => ({
    ship, cost: navalBattleRoute(state.spec, ship.position, target, terrain, ship.shoalSpeed)?.cost ?? Infinity,
  })).sort((a, b) => a.cost === b.cost ? compareBattleIds(a.ship, b.ship) : a.cost - b.cost);
  let accepted = 0;
  for (const { ship } of ranked) {
    const prepared = berthOrder(state, ship, order, terrain);
    if (!prepared) continue;
    queueNavalOrder(state, prepared);
    accepted++;
  }
  return accepted;
}

function setOrder(state: NavalBattleState, ship: NavalBattleShip, pending: NavalPendingOrder): void {
  ship.order = pending.order;
  ship.destination = pending.destination;
  ship.path = pending.path;
  state.logs.push({
    type: 'order', tick: state.tick, shipId: ship.id, order: ship.order,
    destination: pending.destination, path: [...pending.path],
  });
}

function stop(ship: NavalBattleShip): void {
  ship.order = HOLD;
  ship.path = [];
  ship.destination = null;
}

function canSail(state: NavalBattleState, ship: NavalBattleShip, next: Point, terrain: NavalTerrain): boolean {
  if (!directWater(state.spec, ship.position, next, terrain)) return false;
  return state.ships.every((other) => other === ship || other.condition <= 0
    || distance(other.position, next) >= SHIP_RADIUS * 2 - EPSILON
    || distance(other.position, next) > distance(other.position, ship.position));
}

function progressShip(state: NavalBattleState, ship: NavalBattleShip, terrain: NavalTerrain): void {
  if (ship.condition <= 0 || ship.order.type === 'hold') return;
  if (ship.order.type === 'contest') {
    const { targetId } = ship.order;
    const target = state.ships.find(({ id, condition }) => id === targetId && condition > 0);
    if (!target) return stop(ship);
    if (inContest(state, ship, target, terrain)) {
      ship.facing = direction(ship.position, target.position);
      return;
    }
    if (!ship.path.length || (state.tick % TICKS_PER_SECOND === 0 && ship.destination && distance(ship.destination, target.position) > 4)) {
      const path = findNavalBattlePath(state.spec, ship.position, target.position, terrain, ship.shoalSpeed);
      if (!path) return stop(ship);
      ship.path = path;
      ship.destination = target.position;
    }
  }
  if (ship.order.type === 'circle' && !ship.path.length && !radiusContains(state.spec.meeting, NAVAL_CIRCLE_RADIUS, ship.position)
    && state.tick % TICKS_PER_SECOND === 0) {
    const resumed = berthOrder(state, ship, ship.order, terrain);
    if (resumed) {
      ship.destination = resumed.destination;
      ship.path = resumed.path;
    }
  }
  const speed = NAVAL_SHIPS[ship.kind].speed * navalWeatherModifiers(state.spec.weather, ship.kind).speed;
  let budget = speed * sailingPace(state.spec) / TICKS_PER_SECOND;
  while (ship.path.length && budget > EPSILON) {
    const waypoint = ship.path[0];
    const remaining = distance(ship.position, waypoint);
    // A passing hull can push us beyond a bend and then block the old
    // waypoint. Rejoin the next leg only if we can sail it in open water.
    if (remaining <= EPSILON || (ship.path.length > 1 && remaining < SHIP_RADIUS
      && state.ships.some(other => other !== ship && other.condition > 0 && distance(other.position, waypoint) < 2 * SHIP_RADIUS)
      && directWater(state.spec, ship.position, ship.path[1], terrain))) {
      ship.path.shift();
      continue;
    }
    const heading = direction(ship.position, waypoint);
    const rate = sailRate(terrain.costAt(add(ship.position, scale(heading, Math.min(remaining / 2, 0.4)))), ship.shoalSpeed ?? 0.5);
    const stride = Math.min(remaining, budget / rate);
    if (stride <= EPSILON) return;
    const next = remaining - stride <= EPSILON ? waypoint : add(ship.position, scale(heading, stride));
    if (canSail(state, ship, next, terrain)) {
      if (remaining - stride <= EPSILON) ship.path.shift();
      ship.position = next;
      ship.facing = heading;
      budget -= rate * stride;
      continue;
    }
    for (const side of [-1, 1]) {
      const course = direction([0, 0], add(heading, scale(tangent(heading), side * 2)));
      const detour = add(ship.position, scale(course, stride));
      if (!canSail(state, ship, detour, terrain)) continue;
      ship.position = detour;
      ship.facing = course;
      break;
    }
    return;
  }
  if (!ship.path.length && ship.order.type === 'move') stop(ship);
}

function exchangePressure(state: NavalBattleState, terrain: NavalTerrain): void {
  const impacts = new Map<NavalBattleShip, { pressure: number; strongest: NavalBattleShip }>();
  for (const ship of state.ships) {
    if (ship.condition <= 0) continue;
    const target = nearestRival(state, ship, terrain);
    if (!target) continue;
    const pressure = NAVAL_SHIPS[ship.kind].pressure;
    const impact = impacts.get(target);
    if (!impact) impacts.set(target, { pressure, strongest: ship });
    else {
      impact.pressure += pressure;
      const strongest = NAVAL_SHIPS[impact.strongest.kind].pressure;
      if (pressure > strongest || pressure === strongest && compareBattleIds(ship, impact.strongest) < 0) impact.strongest = ship;
    }
  }
  for (const [ship, { pressure, strongest }] of impacts) {
    const priorCondition = ship.condition;
    ship.condition = Math.max(0, ship.condition - Math.max(0, pressure - ship.shield));
    ship.shield = Math.max(0, ship.shield - pressure);
    if (state.trackCombatStats && ship.condition < priorCondition) {
      ship.conditionLost = (ship.conditionLost ?? 0) + priorCondition - ship.condition;
      // Exchanges are simultaneous. Credit a sinking once to its strongest contributor.
      if (!ship.condition) strongest.shipsSunk = (strongest.shipsSunk ?? 0) + 1;
    }
    if (ship.condition === 0) stop(ship);
    state.logs.push({ type: 'contest', tick: state.tick, shipId: ship.id, condition: ship.condition, shield: ship.shield });
  }
}

function updateWeight(state: NavalBattleState, terrain?: NavalTerrain): void {
  for (const side of SIDES) state.weight[side] = 0;
  for (const ship of state.ships) {
    if (ship.condition > 0 && radiusContains(state.spec.meeting, NAVAL_CIRCLE_RADIUS, ship.position)
      && (!terrain || availableWater(state.spec, ship.position, terrain))) state.weight[ship.side] += NAVAL_SHIPS[ship.kind].weight;
  }
}

function finishNavalBattle(state: NavalBattleState, winner: BattleSide | null, reason: NavalEndReason): void {
  state.result = { id: state.id, tick: state.tick, winner, reason,
    ships: Object.fromEntries(state.ships.map(({ id, condition }) => [id, condition])),
    ...(state.trackCombatStats ? { shipStats: Object.fromEntries(state.ships.map(({ id, condition, conditionLost, shipsSunk }) => [id, {
      shipsSunk: shipsSunk ?? 0, conditionLost: conditionLost ?? 0, sunk: condition === 0 && !!conditionLost,
    }])) } : {}),
  };
  state.pending = [];
  state.logs.push({ type: 'result', tick: state.tick, winner, reason });
}

export function withdrawNavalSide(state: NavalBattleState, side: BattleSide): void {
  if (!state.result) finishNavalBattle(state, side === 'attacker' ? 'defender' : 'attacker', 'withdrawal');
}

function orderNavalSide(state: NavalBattleState, side: BattleSide, terrain: NavalTerrain): void {
  planNavalOrders(state, side, {
    radius: NAVAL_CIRCLE_RADIUS, reach: NAVAL_CONTEST_RADIUS * navalWeatherRange(state.spec.weather),
    ticks: TICKS_PER_SECOND, hold: NAVAL_HOLD_TICKS,
    pace: ship => sailingPace(state.spec) * navalWeatherModifiers(state.spec.weather, ship.kind).speed,
    fits: point => shipFits(state.spec, point, terrain),
    clear: (from, to) => directWater(state.spec, from, to, terrain),
    rate: (ship, point) => sailRate(terrain.costAt(point), ship.shoalSpeed ?? 0.5),
    issue: (ship, order) => issueNavalOrder(state, ship.id, order, terrain),
  });
}

export function stepNavalBattle(
  state: NavalBattleState, terrain = navalTerrain(state.spec), aiSides: readonly BattleSide[] = ['defender'],
): NavalBattleState {
  if (state.result) return state;
  state.tick++;
  if (state.tick % TICKS_PER_SECOND === 1) {
    for (const side of SIDES) if (aiSides.includes(side)) orderNavalSide(state, side, terrain);
  }
  const orders = state.pending;
  state.pending = [];
  for (const pending of orders) {
    const ship = state.ships.find(({ id, condition }) => id === pending.shipId && condition > 0);
    if (ship) setOrder(state, ship, pending);
  }
  for (const ship of state.ships) progressShip(state, ship, terrain);
  if (state.tick % TICKS_PER_SECOND === 0) exchangePressure(state, terrain);
  updateWeight(state, terrain);
  const living = SIDES.filter((side) => state.ships.some((ship) => ship.side === side && ship.condition > 0));
  if (living.length === 0) finishNavalBattle(state, null, 'mutual-destruction');
  else if (living.length === 1) finishNavalBattle(state, living[0], 'destroyed');
  else {
    const difference = state.weight.attacker - state.weight.defender;
    state.holdTicks.attacker = difference > 0 ? state.holdTicks.attacker + 1 : 0;
    state.holdTicks.defender = difference < 0 ? state.holdTicks.defender + 1 : 0;
    const controlling = SIDES.find((side) => state.holdTicks[side] >= NAVAL_HOLD_TICKS);
    if (controlling) finishNavalBattle(state, controlling, 'circle');
    else if (state.tick >= navalBattleDurationTicks(state.spec)) finishNavalBattle(state, 'defender', 'timeout');
  }
  return state;
}

export function autoResolveNavalBattle(spec: NavalBattleSpec, terrain = navalTerrain(spec)): NavalBattleState {
  const state = createNavalBattle(spec);
  while (!state.result) stepNavalBattle(state, terrain, SIDES);
  return state;
}
