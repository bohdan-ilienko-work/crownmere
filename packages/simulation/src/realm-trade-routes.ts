import { atlas, landCost, provinceAt } from './atlas';
import type { Point } from './atlas';
import { landUnitCanFight } from './battle';
import { canEnterLand, diplomaticStatus, getDiplomaticPair, recordDiplomaticEvent, recordDiplomaticMemory, vassalageBetween } from './diplomacy';
import { calculateTrade, findWaterRoute, waterLineCost } from './naval';
import type { TradeVoyage } from './naval';
import type { RealmTradeContract } from './realm-commerce';
import { cityProduction, commodityNames, emptyProvinceStock } from './realm-development';
import type { ProvinceCommodity } from './realm-development';
import { changeRealmHonor } from './realm-dynasty';
import { realmSightAreas } from './realm-intel';
import type { RealmSightArea } from './realm-intel';
import { CONTACT_COST, directLegal, distance, realmFaction } from './realm-land';
import { realmArmyOnLand, realmCityYield } from './realm-model';
import type { RealmLedger, RealmState } from './realm-model';
import { realmPassageLocked } from './realm-passage';
import { payRealmPortTradeToll, portTradeBlockade } from './realm-port-blockades';
import { noteRealm, realmPorts } from './realm-turn';
import { realmProvinceWeatherKind } from './realm-weather';

export const tradeInterceptRange = { land: 8, sea: 12 } as const;
export const tradeInterceptTributeShare = 0.25;
export const tradeInterceptCargoShare = 0.5;
export const tradeInterceptDiplomacy = {
  tribute: { attitude: -18, honor: -2 },
  raid: { attitude: -28, honor: -4 },
  memoryRounds: 8,
} as const;
export const realmVassalTradeRates = [0, 10, 20, 30] as const;
export type RealmVassalTradeRate = typeof realmVassalTradeRates[number];
export type RealmTradeInterceptionMethod = 'tribute' | 'raid';

export interface RealmTradeInterception {
  routeId: string;
  groupId: string;
  faction: number;
  method: RealmTradeInterceptionMethod;
  point: Point;
  sinceRound: number;
  station?: Point;
}

interface TradeFlow { gold: number; commodity?: ProvinceCommodity; amount?: number }

export interface RealmTradeRoute {
  id: string;
  mode: 'land' | 'sea';
  kind: 'income' | 'contract';
  owner: number;
  partnerId?: number;
  fromCityId?: string;
  toCityId?: string;
  points: readonly Point[];
  segments: readonly (readonly Point[])[];
  flow: TradeFlow;
  active: boolean;
  interception?: RealmTradeInterception;
  protection?: string;
}

interface ActiveRoute extends Omit<RealmTradeRoute, 'segments' | 'interception' | 'fromCityId'> { fromCityId: string }
interface RoadEdge { to: string; length: number; points: readonly Point[]; territories: readonly string[] }
interface CarriedTrade { gold: number; amount: number }

const lerp = ([ax, ay]: Point, [bx, by]: Point, t: number): Point => [ax + (bx - ax) * t, ay + (by - ay) * t];
const partiesOf = (route: Pick<ActiveRoute, 'owner' | 'partnerId'>) => route.partnerId === undefined ? [route.owner] : [route.owner, route.partnerId];
const statusIsOngoing = ({ status }: RealmTradeContract) => status === 'active' || status === 'paused';
const contractRouteId = (id: string) => `contract/${id}`;
const seaRouteId = (owner: number, from: string) => `sea/${owner}/${from}`;
const landRouteId = (owner: number, from: string) => `land/${owner}/${from}`;
const sites = new Map(atlas.provinces.map((site) => [site.id, site]));
const rank = { capital: 4, marketTown: 3, settlement: 2, hamlet: 1 };
const tradeStock = (state: RealmState, faction: number) => {
  const house = realmFaction(state, faction)!;
  return house.stock ??= emptyProvinceStock();
};

let roadGraph: Map<string, RoadEdge[]> | undefined;
function tradeRoadGraph() {
  if (roadGraph) return roadGraph;
  roadGraph = new Map(atlas.provinces.map(({ id }) => [id, []]));
  for (const { from, to, centerline: points } of atlas.roads) {
    const territories = new Set([from, to]);
    let length = 0;
    for (let i = 1; i < points.length; i++) {
      const segment = distance(points[i - 1], points[i]);
      length += segment;
      const samples = Math.max(1, Math.ceil(segment / 3));
      for (let step = 0; step < samples; step++) {
        const region = provinceAt(lerp(points[i - 1], points[i], step / samples));
        if (region) territories.add(region.id);
      }
    }
    roadGraph.get(from)?.push({ to, points, length, territories: [...territories] });
    roadGraph.get(to)?.push({ to: from, points: [...points].reverse(), length, territories: [...territories] });
  }
  return roadGraph;
}

function landRoutePaths(from: string, graph: Map<string, RoadEdge[]>, pass: (edge: RoadEdge) => boolean) {
  const open = new Set([from]);
  const costs = new Map([[from, 0]]);
  const previous = new Map<string, { from: string; edge: RoadEdge }>();
  while (open.size) {
    const current = [...open].sort((a, b) => costs.get(a)! - costs.get(b)! || a.localeCompare(b))[0];
    open.delete(current);
    for (const edge of graph.get(current) ?? []) {
      const cost = costs.get(current)! + edge.length;
      if (cost >= (costs.get(edge.to) ?? Infinity) || !pass(edge)) continue;
      costs.set(edge.to, cost);
      previous.set(edge.to, { from: current, edge });
      open.add(edge.to);
    }
  }
  function path(target: string): Point[] {
    const links: RoadEdge[] = [];
    for (let node = target; node !== from;) {
      const link = previous.get(node);
      if (!link) return [];
      links.push(link.edge);
      node = link.from;
    }
    return links.reverse().flatMap(({ points }, index) => !index ? points : points.slice(1));
  }
  return { costs, path };
}

function landTradeRoutes(state: RealmState, faction?: number): ActiveRoute[] {
  const owners = new Map(state.cities.map(({ id, owner }) => [id, owner]));
  const closed = new Set(state.cities.filter((city) => city.siegeArmyId || realmProvinceWeatherKind(state, city) === 'flood')
    .map(({ id }) => id));
  const graph = tradeRoadGraph();
  return state.cities.flatMap((city) => {
    const { id, owner } = city;
    const site = sites.get(id);
    if (!site || !owner || (faction !== undefined && faction !== owner) || closed.has(id)) return [];
    const hubs = state.cities.filter((item) => item.id !== id && item.owner === owner && !closed.has(item.id)
      && rank[sites.get(item.id)!.type] > rank[site.type] && sites.get(item.id)?.landmassId === site.landmassId);
    if (!hubs.length) return [];
    const pass = ({ territories }: RoadEdge) => territories.every((region) => {
      const other = owners.get(region) ?? null;
      return !closed.has(region) && (!other || other === owner || diplomaticStatus(state.diplomacy, owner, other) !== 'war'
        && canEnterLand(state.diplomacy, owner, other));
    });
    const { costs, path } = landRoutePaths(id, graph, pass);
    const target = hubs.filter(({ id }) => costs.has(id)).sort((a, b) => costs.get(a.id)! - costs.get(b.id)! || a.id.localeCompare(b.id))[0];
    if (!target) return [];
    const { commodity, amount } = cityProduction(city);
    const gold = Math.max(3, Math.floor(realmCityYield[site.type][0] / 3));
    return [{ id: landRouteId(owner, id), active: true, mode: 'land', kind: 'income', owner, fromCityId: id, toCityId: target.id,
      points: path(target.id), flow: { gold, commodity, amount: Math.max(1, Math.floor(amount / 2)) } }];
  });
}

function seaTradeRoutes(state: RealmState, owner: number, voyages: readonly TradeVoyage[]): ActiveRoute[] {
  return voyages.flatMap(({ portId, income, route }) => {
    const city = state.cities.find(({ id }) => id === portId);
    if (!city || !route || income <= 0) return [];
    const { commodity, amount } = cityProduction(city);
    return [{ id: seaRouteId(owner, portId), active: true, mode: 'sea', kind: 'income', owner, fromCityId: portId,
      points: route.points, flow: { gold: income, commodity, amount: Math.max(1, Math.floor(amount / 2)) } }];
  });
}

const contractPaths = new Map<string, readonly Point[]>();
function contractPath(from: string, to: string) {
  const key = `${from}/${to}`;
  const cached = contractPaths.get(key);
  if (cached) return cached;
  const source = sites.get(from)?.dock;
  const target = sites.get(to)?.dock;
  const points = source && target ? findWaterRoute(source, target)?.points ?? [] : [];
  contractPaths.set(key, points);
  return points;
}

function contractTradeRoute(state: RealmState, contract: RealmTradeContract): ActiveRoute | undefined {
  if (!statusIsOngoing(contract)) return;
  const source = contract.direction === 'buy' ? contract.partnerPortId : contract.cityId;
  const target = contract.direction === 'buy' ? contract.cityId : contract.partnerPortId;
  const seller = contract.direction === 'buy' ? contract.partnerId : contract.faction;
  const buyer = contract.direction === 'buy' ? contract.faction : contract.partnerId;
  if (state.cities.find(({ id }) => id === source)?.owner !== seller || state.cities.find(({ id }) => id === target)?.owner !== buyer) return;
  const points = contractPath(source, target);
  if (points.length < 2) return;
  const active = contract.status === 'active' && ![source, target].some((port) => portTradeBlockade(state, port)?.closed)
    && diplomaticStatus(state.diplomacy, seller, buyer) === 'peace';
  return { id: contractRouteId(contract.id), mode: 'sea', kind: 'contract', owner: seller, partnerId: buyer, fromCityId: source, toCityId: target,
    points, active, flow: { gold: contract.payment, commodity: contract.commodity, amount: contract.amount } };
}

function actualSeaVoyages(state: RealmState, owner: number, ports = realmPorts(state)) {
  return calculateTrade(owner, ports, state.fleets, (a, b) => diplomaticStatus(state.diplomacy, a, b) === 'war', state.blockades).voyages;
}

function allTradeRoutes(state: RealmState): ActiveRoute[] {
  if (state.tutorial) return [];
  const ports = realmPorts(state);
  return [...landTradeRoutes(state),
    ...state.factions.filter(({ eliminated }) => !eliminated).flatMap(({ id }) => seaTradeRoutes(state, id, actualSeaVoyages(state, id, ports))),
    ...(state.tradeContracts ?? []).flatMap((contract) => contractTradeRoute(state, contract) ?? [])];
}

function marketOwner(id: string) {
  const [kind, owner] = id.split('/');
  return kind === 'land' || kind === 'sea' ? Number(owner) : undefined;
}

function actualRoute(state: RealmState, id: string): ActiveRoute | undefined {
  if (state.tutorial) return;
  const owner = marketOwner(id);
  if (id.startsWith('land/') && owner) return landTradeRoutes(state, owner).find((route) => route.id === id);
  if (id.startsWith('sea/') && owner) return seaTradeRoutes(state, owner, actualSeaVoyages(state, owner)).find((route) => route.id === id);
  const contract = state.tradeContracts?.find((item) => contractRouteId(item.id) === id);
  return contract && contractTradeRoute(state, contract);
}

const epsilon = 1e-6;
function visibleInterval(a: Point, b: Point, { point, range }: RealmSightArea): [number, number] | undefined {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const ox = a[0] - point[0], oy = a[1] - point[1];
  const quadratic = dx * dx + dy * dy;
  if (quadratic < epsilon) return;
  const halfLinear = dx * ox + dy * oy;
  const discriminant = halfLinear ** 2 - quadratic * (ox * ox + oy * oy - range * range);
  if (discriminant <= 0) return;
  const root = Math.sqrt(discriminant);
  const left = Math.max(0, (-halfLinear - root) / quadratic);
  const right = Math.min(1, (-halfLinear + root) / quadratic);
  if (right - left > epsilon) return [left, right];
}

function visibleSegments(points: readonly Point[], areas: readonly RealmSightArea[]) {
  const segments: Point[][] = [];
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1], b = points[index];
    const intervals = areas.flatMap((area) => {
      const interval = visibleInterval(a, b, area);
      return interval ? [interval] : [];
    }).sort(([a], [b]) => a - b);
    const merged: [number, number][] = [];
    for (const [left, right] of intervals) {
      const latest = merged.at(-1);
      if (latest && left <= latest[1] + epsilon) latest[1] = Math.max(latest[1], right);
      else merged.push([left, right]);
    }
    for (const [left, right] of merged) {
      const start = lerp(a, b, left), end = lerp(a, b, right);
      const last = segments.at(-1);
      if (last && distance(last.at(-1)!, start) <= epsilon) last.push(end);
      else segments.push([start, end]);
    }
  }
  return segments;
}

export function realmTradeRoutes(state: RealmState, viewer?: number): RealmTradeRoute[] {
  const areas = viewer === undefined ? [] : realmSightAreas(state, viewer);
  const sees = (point: Point) => areas.some((area) => distance(area.point, point) <= area.range + epsilon);
  return allTradeRoutes(state).flatMap((route) => {
    const own = viewer === undefined || partiesOf(route).includes(viewer);
    const segments = own ? [route.points] : visibleSegments(route.points, areas);
    if (!segments.length) return [];
    const from = sites.get(route.fromCityId)!;
    const to = route.toCityId ? sites.get(route.toCityId) : undefined;
    const fromCityId = own || sees(route.mode === 'sea' ? from.dock ?? from.gate : from.gate) ? route.fromCityId : undefined;
    const canSeeDestination = to && sees(route.mode === 'sea' ? to.dock ?? to.gate : to.gate);
    const toCityId = own || canSeeDestination ? route.toCityId : undefined;
    const claim = state.tradeInterceptions?.find(({ routeId }) => routeId === route.id);
    const interception = claim && (own || viewer === claim.faction || sees(claim.point))
      ? { routeId: claim.routeId, groupId: claim.groupId, faction: claim.faction, method: claim.method, point: claim.point, sinceRound: claim.sinceRound }
      : undefined;
    return [{ ...route, fromCityId, toCityId, partnerId: own || canSeeDestination ? route.partnerId : undefined,
      points: segments[0], segments, interception, protection: viewer === undefined ? undefined : relationshipProblem(state, viewer, route) }];
  });
}

interface TradeGroup { id: string; faction: number; point: Point; movement: number; mode: 'land' | 'sea' }
function availableGroup(state: RealmState, faction: number, id: string): TradeGroup | undefined {
  const army = state.armies.find((item) => item.id === id && item.faction === faction);
  if (army && realmArmyOnLand(army) && !army.cityId && !army.siegeCityId && !realmPassageLocked(state, army.id)
    && army.units.some(({ kind, strength }) => strength > 0 && landUnitCanFight(kind))) {
    return { id, faction, point: army.position, movement: army.movement, mode: 'land' };
  }
  const fleet = state.fleets.find((item) => item.id === id && item.faction === faction);
  if (fleet && !fleet.held && fleet.ships.some(({ condition }) => condition > 0)
    && !state.blockades.some(({ fleetId }) => fleetId === id)) return { id, faction, point: fleet.position, movement: fleet.movement, mode: 'sea' };
}

function approachPoint(route: Pick<RealmTradeRoute, 'mode' | 'points'>, group: TradeGroup): Point | undefined {
  if (group.mode !== route.mode) return;
  const best = route.points.slice(1).map((b, index) => {
    const a = route.points[index];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const lengthSq = dx * dx + dy * dy;
    const ratio = lengthSq < epsilon ? 0 : ((group.point[0] - a[0]) * dx + (group.point[1] - a[1]) * dy) / lengthSq;
    const point = lerp(a, b, Math.min(1, Math.max(0, ratio)));
    return { point, range: distance(group.point, point) };
  }).filter(({ range }) => range <= tradeInterceptRange[route.mode] + epsilon).sort((a, b) => a.range - b.range);
  return best.find(({ point }) => route.mode === 'sea' ? Number.isFinite(waterLineCost(group.point, point))
    : directLegal(group.point, point, (sample) => Number.isFinite(landCost(sample))))?.point;
}

function relationshipProblem(state: RealmState, faction: number, route: Pick<RealmTradeRoute, 'owner' | 'partnerId'>) {
  for (const other of partiesOf(route)) {
    if (other === faction) return 'Your trade route is protected.';
    if (!realmFaction(state, other) || realmFaction(state, other)?.eliminated) return 'The realm has been eliminated.';
    if (vassalageBetween(state.diplomacy, faction, other)) return 'Vassalage protects this route.';
    const pair = getDiplomaticPair(state.diplomacy, faction, other);
    if (pair?.treaties.some(({ kind }) => kind === 'alliance')) return 'Your ally\'s trade route is protected.';
  }
}

function claimAt(state: RealmState, route: ActiveRoute, claim: RealmTradeInterception) {
  const group = availableGroup(state, claim.faction, claim.groupId);
  return group && !relationshipProblem(state, claim.faction, route) && (!claim.station || distance(group.point, claim.station) <= epsilon)
    && approachPoint(route, group) ? group : undefined;
}

export interface RealmTradeRouteOptions { tribute?: string; raid?: string; canRelease: boolean; point?: Point }

export function realmTradeRouteOptions(state: RealmState, routeOrId: RealmTradeRoute | string, groupId?: string): RealmTradeRouteOptions {
  const routeId = typeof routeOrId === 'string' ? routeOrId : routeOrId.id;
  const existing = state.tradeInterceptions?.find((claim) => claim.routeId === routeId);
  const canAct = state.phase === 'orders' && !state.report && !state.pending;
  const canRelease = canAct && existing?.faction === state.turn;
  const no = (reason: string) => ({ tribute: reason, raid: reason, canRelease });
  if (!canAct) return no('Wait for your turn and resolve the current event.');
  const route = typeof routeOrId === 'string' ? actualRoute(state, routeId) : routeOrId;
  if (!route?.active) return no('This trade route is currently closed.');
  const relationship = route.protection ?? relationshipProblem(state, state.turn, route);
  if (relationship) return no(relationship);
  if (existing) return no('The route has already been intercepted.');
  if (!groupId) return no(route.mode === 'sea' ? 'Select a fleet.' : 'Select a field army.');
  const group = availableGroup(state, state.turn, groupId);
  if (group?.mode !== route.mode) return no(route.mode === 'sea' ? 'An active fleet is required.' : 'An active field army is required.');
  if (group.movement < CONTACT_COST) return no('Interception requires 10 MP.');
  if (state.tradeInterceptions?.some((claim) => claim.groupId === groupId)) return no('The unit already controls a trade route.');
  const candidates = 'segments' in route ? route.segments.flatMap((points) => {
    const point = approachPoint({ mode: route.mode, points }, group);
    return point ? [point] : [];
  })
    .sort((a, b) => distance(a, group.point) - distance(b, group.point)) : [];
  const point = 'segments' in route ? candidates[0] : approachPoint(route, group);
  if (!point) return no(`Move within ${tradeInterceptRange[route.mode]} steps of the route.`);
  return { canRelease, point, tribute: route.flow.gold > 0 ? undefined : 'The route generates no revenue.',
    raid: route.flow.amount ? undefined : 'There are no goods on this route.' };
}

export function interceptRealmTradeRoute(state: RealmState, routeId: string, groupId: string, method: RealmTradeInterceptionMethod): string | undefined {
  if (method !== 'tribute' && method !== 'raid') return 'Choose tribute or raiding.';
  const options = realmTradeRouteOptions(state, routeId, groupId);
  if (options[method] || !options.point) return options[method] ?? 'Interception is unavailable.';
  const route = actualRoute(state, routeId)!;
  const group = route.mode === 'sea' ? state.fleets.find(({ id }) => id === groupId)! : state.armies.find(({ id }) => id === groupId)!;
  group.movement -= CONTACT_COST;
  delete group.marchOrder;
  if ('dispatch' in group) delete group.dispatch;
  state.tradeInterceptions = [...(state.tradeInterceptions ?? []).filter((item) => item.routeId !== routeId), {
    routeId, groupId, faction: state.turn, method, point: options.point, sinceRound: state.round, station: group.position,
  }];
  const kind = method === 'tribute' ? 'trade-tribute' : 'trade-raid';
  const diplomacy = tradeInterceptDiplomacy[method];
  let newPeacetimeOffense = false;
  for (const victim of partiesOf(route)) {
    const id = `trade-interception/${state.turn}/${victim}/${routeId}/${state.round}`;
    if (state.diplomacy.recorded[id]) continue;
    recordDiplomaticEvent(state.diplomacy, kind, state.turn, victim, undefined, routeId);
    recordDiplomaticMemory(state.diplomacy, id, victim, state.turn, 'trade-interception', diplomacy.attitude, tradeInterceptDiplomacy.memoryRounds,
      state.round, routeId);
    if (diplomaticStatus(state.diplomacy, state.turn, victim) !== 'war') newPeacetimeOffense = true;
  }
  if (newPeacetimeOffense) changeRealmHonor(state, state.turn, diplomacy.honor, 'Interception of trade in peacetime');
  noteRealm(state, 'diplomacy', method === 'tribute' ? 'Trade route interception · Tribute imposed.' : 'Trade route interception · Goods are being seized.',
    state.turn, [state.turn, ...partiesOf(route)]);
}

export function releaseRealmTradeInterception(state: RealmState, routeId: string): string | undefined {
  const existing = state.tradeInterceptions?.find((claim) => claim.routeId === routeId && claim.faction === state.turn);
  if (!existing) return 'This trade route is outside your control.';
  state.tradeInterceptions = state.tradeInterceptions!.filter((item) => item !== existing);
}

export function reconcileRealmTradeInterceptions(state: RealmState) {
  if (!state.tradeInterceptions?.length) return;
  state.tradeInterceptions = state.tradeInterceptions.filter((claim) => {
    const route = actualRoute(state, claim.routeId);
    return Boolean(route && claimAt(state, route, claim));
  });
}

export function realmVassalTradeLevy(state: RealmState, target: number, suzerain = state.turn): { percent: RealmVassalTradeRate; reason?: string } {
  const relation = vassalageBetween(state.diplomacy, target, suzerain);
  if (relation?.vassal !== target || relation.independenceSince !== undefined || state.tutorial) {
    return { percent: 0, reason: 'You can collect trade tribute only from your vassal.' };
  }
  return { percent: relation.tradeLevy ?? 0 };
}

export function setRealmVassalTradeLevy(state: RealmState, target: number, percent: RealmVassalTradeRate): string | undefined {
  if (!realmVassalTradeRates.includes(percent)) return 'Select an allowed tribute rate.';
  const { reason } = realmVassalTradeLevy(state, target);
  if (reason) return reason;
  vassalageBetween(state.diplomacy, target, state.turn)!.tradeLevy = percent;
  noteRealm(state, 'diplomacy', percent ? `Vassal trade tribute set · ${percent}%.` : 'Vassal trade tribute canceled.',
    state.turn, [state.turn, target]);
}

export function levyRealmTradeGold(state: RealmState, seller: number, gold: number) {
  const relation = state.diplomacy.vassalages?.find(({ vassal, independenceSince }) => vassal === seller && independenceSince === undefined);
  if (!relation?.tradeLevy || state.tutorial) return 0;
  const suzerain = realmFaction(state, relation.suzerain);
  if (!suzerain || suzerain.eliminated) return 0;
  const due = Math.floor(Math.max(0, gold) * relation.tradeLevy / 100);
  if (!due) return 0;
  suzerain.gold += due;
  noteRealm(state, 'diplomacy', `Trade tribute · ${due} gold.`, seller, [seller, relation.suzerain]);
  return due;
}

function takeFromRoute(state: RealmState, route: ActiveRoute, gold: number, amount: number): CarriedTrade {
  const claim = state.tradeInterceptions?.find(({ routeId }) => routeId === route.id);
  if (!claim || !claimAt(state, route, claim)) return { gold: 0, amount: 0 };
  const raider = realmFaction(state, claim.faction)!;
  const tribute = claim.method === 'tribute' && gold > 0 ? Math.max(1, Math.floor(gold * tradeInterceptTributeShare)) : 0;
  const stolen = claim.method === 'raid' && route.flow.commodity && amount > 0 ? Math.max(1, Math.floor(amount * tradeInterceptCargoShare)) : 0;
  if (tribute) raider.gold += tribute;
  if (stolen && route.flow.commodity) tradeStock(state, raider.id)[route.flow.commodity] += stolen;
  if (tribute || stolen) noteRealm(state, 'naval', tribute ? `Trade route tribute · ${tribute} gold.`
    : `Trade route raid · ${stolen} units of ${commodityNames[route.flow.commodity!]}.`, raider.id, [raider.id, ...partiesOf(route)]);
  return { gold: tribute, amount: stolen };
}

export function settleRealmContractRoute(state: RealmState, contract: RealmTradeContract) {
  if (!state.tradeInterceptions?.length) return { gold: 0, amount: 0 };
  const route = contractTradeRoute(state, contract);
  return route ? takeFromRoute(state, route, contract.payment, contract.amount) : { gold: 0, amount: 0 };
}

export function collectRealmTradeRoutes(state: RealmState, faction: number, ledger: RealmLedger) {
  const relation = state.diplomacy.vassalages?.find(({ vassal, tradeLevy }) => vassal === faction && tradeLevy);
  const tollVoyages = (ledger.voyages ?? []).filter(({ blockadeCollectors }) => blockadeCollectors?.length);
  if (state.tutorial || !state.tradeInterceptions?.length && !relation && !tollVoyages.length) return;
  const house = realmFaction(state, faction)!;
  if (state.tradeSettlements?.[faction] === house.turns) return;
  (state.tradeSettlements ??= {})[faction] = house.turns;
  const land = landTradeRoutes(state, faction);
  const sea = seaTradeRoutes(state, faction, ledger.voyages ?? []);
  let collected = tollVoyages.reduce((sum, { income, blockadeCollectors }) =>
    sum + payRealmPortTradeToll(state, faction, income, blockadeCollectors!), 0);
  for (const route of [...land, ...sea]) {
    const { commodity, gold, amount } = route.flow;
    const stolen = takeFromRoute(state, route, gold, commodity ? Math.min(house.stock?.[commodity] ?? 0, amount ?? 0) : 0);
    if (commodity && stolen.amount) tradeStock(state, faction)[commodity] -= stolen.amount;
    collected += stolen.gold;
  }
  const fromLand = land.reduce((total, { flow }) => total + flow.gold, 0);
  const levy = levyRealmTradeGold(state, faction, fromLand + ledger.portIncome + ledger.treatyIncome - collected);
  house.gold -= collected + levy;
  ledger.net -= collected + levy;
  if (collected) ledger.tradeTributePaid = collected;
  if (levy) ledger.tradeLevyPaid = levy;
}
