import { limitRoute, minLandCost, nearestWorldPosition, worldContinentAt } from './atlas';
import type { Point } from './atlas';
import { LAND_UNITS } from './battle';
import type { LandUnitKind } from './battle';
import { releaseHero } from './heroes';
import { regroupRealmAgents } from './realm-agents';
import { cityFieldCapacity, cityRecruitmentRequirement } from './realm-development';
import { authorizedRealmRoute, clipRealmLandMarch, CONTACT_RANGE, directLegal, distance, planRealmMarchJourney, province,
  realmArmyInContact, realmCanEnter, realmFaction } from './realm-land';
import { realmArmyOnLand, realmRecruitKinds } from './realm-model';
import type { RealmArmy, RealmCity, RealmState } from './realm-model';
import { buildRealmArmy, nextRealmId, noteRealm, removeRealmArmy } from './realm-turn';
import { realmArmyMarchBudget, remainingRealmRoute } from './realm-movement';
import { interruptRealmPassage, realmPassageLocked } from './realm-passage';

export function realmArmyRoom(state: RealmState, army: RealmArmy): number {
  const city = army.cityId && state.cities.find(({ id }) => id === army.cityId);
  return Math.max(0, (city ? cityFieldCapacity(city) : 8) - army.units.length);
}

function joinedAt(state: RealmState, point: Point, army: RealmArmy) {
  return distance(point, army.position) <= CONTACT_RANGE
    && directLegal(point, army.position, (p) => realmCanEnter(state, army.faction, p));
}

export function dispatchTravel(state: RealmState, from: Point, army: RealmArmy) {
  if (army.held || army.embarkedOn || worldContinentAt(from)?.id !== worldContinentAt(army.position)?.id) return;
  if (joinedAt(state, from, army)) return { cost: distance(from, army.position), turns: 0 };
  const path = authorizedRealmRoute(state, army.faction, from, army.position);
  if (!path) return;
  // Do not count the last leg if both formations can transfer directly from its start.
  const marchPerTurn = realmArmyMarchBudget(army.faction);
  const turns = Math.ceil(path.cost / marchPerTurn);
  const previous = limitRoute(path, (turns - 1) * marchPerTurn).points.at(-1);
  return { cost: path.cost, turns: previous && joinedAt(state, previous, army) ? turns - 1 : turns };
}

function nearestRecruitSources(state: RealmState, army: RealmArmy, kinds: readonly LandUnitKind[]) {
  const landmass = worldContinentAt(army.position)?.id;
  const candidates = state.cities.flatMap((city) => {
    if (city.owner !== army.faction || city.servicesBlocked || city.siegeArmyId || city.servicesTurn !== state.turnSerial) return [];
    const gate = province(city.id).gate;
    return worldContinentAt(gate)?.id === landmass ? [{ city, gate, minimum: minLandCost * distance(gate, army.position) }] : [];
  }).sort((a, b) => a.minimum - b.minimum || a.city.id.localeCompare(b.city.id));
  const best = new Map<LandUnitKind, { city: RealmCity; cost: number; turns: number }>();
  // A city cannot win a class if even the cheapest straight line is more expensive.
  for (const { city, gate, minimum } of candidates) {
    const competing = kinds.filter((kind) => (best.get(kind)?.cost ?? Infinity) >= minimum && !cityRecruitmentRequirement(city, kind));
    if (!competing.length) continue;
    const trip = dispatchTravel(state, gate, army);
    if (!trip) continue;
    for (const kind of competing) {
      const current = best.get(kind);
      if (!current || trip.cost < current.cost || (trip.cost === current.cost && city.id.localeCompare(current.city.id) < 0)) {
        best.set(kind, { city, ...trip });
      }
    }
  }
  return kinds.map((kind) => ({ kind, source: best.get(kind) }));
}

export function realmRecruitSources(state: RealmState, armyId: string) {
  const army = state.armies.find((a) => a.id === armyId && a.faction === state.turn && realmArmyOnLand(a));
  return army && !state.tutorial && !army.dispatch ? nearestRecruitSources(state, army, realmRecruitKinds()) : [];
}

function dispatchMovementProblem(state: RealmState, army: RealmArmy): string | undefined {
  if (army.held || army.embarkedOn) return 'The army is outside the land map.';
  if (realmPassageLocked(state, army.id)) return 'The army is carrying out a withdrawal order.';
  if (army.siegeCityId || state.cities.some((c) => c.id === army.cityId && c.siegeArmyId)) return 'The army is busy conducting a siege.';
  if (realmArmyInContact(state, army, true)) return 'The army is in contact with the enemy.';
}

export function rememberRealmDispatchRoute(state: RealmState, column: RealmArmy, target: RealmArmy) {
  if (!column.dispatch || !realmArmyOnLand(target)) return;
  const journey = planRealmMarchJourney(state, column, target.position, false);
  if (journey) column.dispatch.route = journey.route;
}

export function dispatchTargetBlocked(state: RealmState, army: RealmArmy): string | undefined {
  return dispatchMovementProblem(state, army) ?? (!realmArmyRoom(state, army) ? 'The army has no room.' : undefined);
}

export function incomingCount(state: RealmState, armyId: string) {
  const sent = state.armies.reduce((count, army) => count + (army.dispatch?.destinationArmyId === armyId ? army.units.length : 0), 0);
  return sent + state.cities.reduce((total, city) => total + (city.training?.filter(({ request }) =>
    request.type === 'recruit' && request.destinationArmyId === armyId).length ?? 0), 0);
}

export interface RealmTransferQuote {
  room: number;
  incoming: number;
  error?: string;
  immediate?: boolean;
  turns?: number;
  cost?: number;
  arrivalTurn?: number;
}

export function realmTransferQuote(state: RealmState, sourceArmyId: string, unitIds: readonly string[], targetArmyId: string): RealmTransferQuote {
  const source = state.armies.find(({ id, faction }) => id === sourceArmyId && faction === state.turn);
  const target = state.armies.find(({ id, faction }) => id === targetArmyId && faction === state.turn);
  const selected = new Set(unitIds);
  const room = target ? realmArmyRoom(state, target) : 0;
  const incoming = target ? Math.max(0, incomingCount(state, target.id) - (source?.dispatch?.destinationArmyId === target.id ? selected.size : 0)) : 0;
  const quote = { room, incoming };
  if (!source || !target || source === target || !realmArmyOnLand(source) || source.movement <= 0) {
    return { ...quote, error: 'Select two available armies on land.' };
  }
  if (!selected.size || source.units.filter(({ id }) => selected.has(id)).length !== selected.size) {
    return { ...quote, error: 'Select whole units to transfer.' };
  }
  const blocked = dispatchMovementProblem(state, source) ?? dispatchMovementProblem(state, target);
  if (blocked) return { ...quote, error: blocked };
  if (selected.size + incoming > room) return { ...quote, error: 'All remaining slots are reserved for units already on their way.' };
  const trip = dispatchTravel(state, source.position, target);
  if (!trip) return { ...quote, error: 'There is no permitted route over land to this army.' };
  const current = realmFaction(state, source.faction)?.turns ?? 0;
  return { ...quote, ...trip, immediate: trip.turns === 0, arrivalTurn: current + trip.turns };
}

export function dispatchOrderError(state: RealmState, armyId: string, cityId: string, kind: LandUnitKind) {
  const army = state.armies.find((group) => group.id === armyId && group.faction === state.turn);
  if (!army || army.dispatch || state.tutorial) return 'Select a field army you control.';
  const blocked = dispatchTargetBlocked(state, army);
  if (blocked) return blocked;
  if (incomingCount(state, armyId) >= realmArmyRoom(state, army)) return 'All available slots are filled by orders.';
  const origin = realmRecruitKinds().includes(kind) ? nearestRecruitSources(state, army, [kind])[0]?.source : undefined;
  if (origin?.city.id !== cityId) return 'Check the nearest city and the route to the army.';
}

// A dispatched formation is a normal field army. It can be seen, intercepted,
// supplied and ordered by the player. Only the rendezvous is automated.
export function dispatchTrainedUnit(state: RealmState, city: RealmCity, kind: LandUnitKind, destinationArmyId: string) {
  const target = state.armies.find((army) => army.id === destinationArmyId && army.faction === city.owner);
  if (!target || target.cityId === city.id) return false;
  const gate = province(city.id).gate;
  if (realmArmyOnLand(target) && worldContinentAt(gate)?.id !== worldContinentAt(target.position)?.id) return false;
  if (realmArmyOnLand(target) && joinedAt(state, gate, target) && !dispatchTargetBlocked(state, target)
    && !realmArmyInContact(state, target)) {
    target.units.push({ id: nextRealmId(state, 'unit'), kind, strength: 100 });
    noteRealm(state, 'march', LAND_UNITS[kind].name + ' joined the army at the gates.', target.faction, [target.faction]);
    return true;
  }
  const position = nearestWorldPosition(gate, (point) => distance(gate, point) >= 1
    && directLegal(gate, point, (p) => realmCanEnter(state, target.faction, p))
    && !state.armies.some((a) => realmArmyOnLand(a) && distance(a.position, point) < 0.9)
    && !realmArmyInContact(state, { ...target, position: point, held: undefined, embarkedOn: undefined }, false), 6);
  if (!position) return false;
  const column = buildRealmArmy(state, target.faction, position,
    [{ id: nextRealmId(state, 'unit'), kind, strength: 100 }], null);
  column.dispatch = { cityId: city.id, destinationArmyId, departureTurn: realmFaction(state, target.faction)!.turns };
  rememberRealmDispatchRoute(state, column, target);
  noteRealm(state, 'march', province(city.id).name + ' · ' + LAND_UNITS[kind].name + ' set out to join the army.', target.faction, [target.faction]);
  return true;
}

function joinDispatchedArmy(state: RealmState, column: RealmArmy, target: RealmArmy): void {
  const { cityId, replacementCommander } = column.dispatch!;
  if (replacementCommander && replacementCommander === column.commanderId) {
    const hero = state.heroes.heroes.find(({ id, groupId }) => id === replacementCommander && groupId === column.id);
    if (hero) {
      releaseHero(state.heroes, target.id, realmFaction(state, target.faction)?.turns ?? 0);
      hero.groupId = target.id;
      target.commanderId = hero.id;
    }
  }
  target.units.push(...column.units);
  regroupRealmAgents(state, column, target);
  if (column.agentSabotageTurn !== undefined) target.agentSabotageTurn = Math.max(target.agentSabotageTurn ?? 0, column.agentSabotageTurn);
  const description = cityId ? `Reinforcements from ${province(cityId).name}` : 'Transferred units';
  removeRealmArmy(state, column);
  noteRealm(state, 'march', `${description} · ${column.units.length} units joined the army.`, target.faction, [target.faction]);
}

export function advanceRealmDispatches(state: RealmState, faction: number) {
  const turn = realmFaction(state, faction)!.turns;
  for (const column of state.armies.filter((a) => a.faction === faction && a.dispatch)) {
    const destination = column.dispatch!;
    const target = state.armies.find((a) => a.id === destination.destinationArmyId && a.faction === faction);
    const disconnected = target && realmArmyOnLand(target) && worldContinentAt(column.position)?.id !== worldContinentAt(target.position)?.id;
    if (!target || !realmArmyOnLand(column) || realmPassageLocked(state, column.id) || column.siegeCityId || column.cityId || !column.units.length || disconnected) {
      delete column.dispatch;
      noteRealm(state, 'march', 'The rendezvous was lost. Reinforcements await orders on the map.', faction, [faction]);
      continue;
    }
    if (destination.departureTurn >= turn) { column.movement = 0; continue; }
    if (column.retreated || realmArmyInContact(state, column)) {
      delete column.dispatch;
      noteRealm(state, 'march', 'Units halted their march after encountering an enemy.', faction, [faction]);
      continue;
    }
    if (!realmArmyOnLand(target) || realmArmyInContact(state, target)) continue;
    const canJoin = () => column.units.length <= realmArmyRoom(state, target)
      && !dispatchTargetBlocked(state, target) && !realmArmyInContact(state, target);
    if (!joinedAt(state, column.position, target)) {
      const journey = planRealmMarchJourney(state, column, target.position, false);
      if (!journey) continue;
      if (journey.deniedOwner) {
        delete column.dispatch;
        interruptRealmPassage(state, column, journey.deniedOwner);
        continue;
      }
      const plan = clipRealmLandMarch(state, column, journey, false);
      if (!plan || !plan.route.cost) continue;
      const arrives = !plan.contact && joinedAt(state, plan.stop, target);
      if (!arrives || !canJoin()) {
        // Never stack two armies at a full or besieged destination.
        let route = plan.route;
        while (route.cost > 0 && state.armies.some((a) => a !== column && realmArmyOnLand(a)
          && distance(a.position, route.points.at(-1)!) < 1)) route = limitRoute(route, Math.max(0, route.cost - 1));
        if (route.cost <= 0) continue;
        column.position = route.points.at(-1)!;
        column.marchPath = route.points;
        column.movement = Math.max(0, column.movement - route.cost);
        destination.route = remainingRealmRoute(journey.route, route);
        if (plan.contact && route.cost + 0.000001 >= plan.route.cost) {
          delete column.dispatch;
          noteRealm(state, 'march', 'Units halted their march after encountering an enemy.', faction, [faction]);
        }
        continue;
      }
    }
    if (!canJoin()) continue;
    joinDispatchedArmy(state, column, target);
  }
}
