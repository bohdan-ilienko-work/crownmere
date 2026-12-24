import { findLandRoute, imperialCapitalId, portLandingPoint } from './atlas';
import type { Point, Province } from './atlas';
import { findWaterRoute, waterLineCost } from './naval';
import {
  applyMission, realmAgentMissionQuote, resolveCounterMission, resolveDiplomaticMission,
} from './realm-agent-missions';
import {
  activeAgent, agentById, ATTACH_RANGE, availableAgent, detachAgent, independentAgent, isCounterMission,
  isDiplomaticMission, LEARNING_LIMIT, MISSION_RANGE, orders, planRealmAgentMarch, PROVINCES,
  REALM_AGENT_RULES, REALM_AGENT_SKILLS, realmAgentAttachmentError, realmAgentCounterMission,
  realmAgentDiplomaticMission, realmAgentMovement, realmAgentProgress, realmAgentRecruitQuote,
  realmAgentSkillQuote, realmCityLoyalty, recruitAgent, seedRealmAgents, synchronizeRealmAgentAttachments,
  VOYAGE_SPEED, VOYAGE_UNAVAILABLE, walkable,
} from './realm-agent-service';
import type { RealmAgentQuote } from './realm-agent-service';
import { cityPortCapacity } from './realm-development';
import { realmDiplomaticLeads } from './realm-diplomatic-intel';
import { realmCitiesIntel } from './realm-intel';
import { atWar, distance, realmFaction } from './realm-land';
import { allowsRealmDock } from './realm-model';
import type { RealmAgentAction, RealmAgentMission, RealmState } from './realm-model';
import { noteRealm } from './realm-turn';

export {
  consumeRealmArmyMovementAdjustment, planRealmAgentMarch, REALM_AGENT_MISSIONS, REALM_AGENT_RULES,
  REALM_AGENT_SKILLS, realmAgentAttachmentError, realmAgentCounterMission, realmAgentDiplomaticMission,
  realmAgentList, realmAgentMovement, realmAgentProgress, realmAgentRank, realmAgentRecruitQuote,
  realmAgentSkillQuote, realmAgentVisible, realmAgentVisionPoints, realmArmyLoyalty, realmArmySupport,
  realmCityLoyalty, realmNinjaSpiesOn, regroupRealmAgents, releaseRealmArmyAgents, seedRealmAgents,
  synchronizeRealmAgentAttachments,
} from './realm-agent-service';
export type { RealmAgentMarchPlan, RealmAgentQuote } from './realm-agent-service';
export { realmAgentMissionQuote } from './realm-agent-missions';

function portAccess(state: RealmState, faction: number, cityId: string,
  visible?: { fleets: Set<string>; cities: ReturnType<typeof realmCitiesIntel> }): { town: Province; landing: Point } | undefined {
  const town = PROVINCES.get(cityId);
  const city = state.cities.find((entry) => entry.id === cityId);
  if (!town?.dock || !city) return undefined;
  const intel = visible?.cities[cityId];
  const ownOrActual = !visible || city.owner === faction;
  const owner = ownOrActual ? city.owner : intel?.owner;
  if (owner === undefined || !allowsRealmDock(state, faction, owner)) return undefined;
  if (ownOrActual && (city.marineBlocked || city.siegeArmyId || cityPortCapacity(city) === 0)) return undefined;
  if (intel?.status === 'live' && intel.details?.sieged) return undefined;
  if (state.blockades.some(({ portId, fleetId }) => portId === cityId && (ownOrActual || visible?.fleets.has(fleetId)))) return undefined;
  const landing = portLandingPoint(town);
  return landing && walkable(landing) ? { town, landing } : undefined;
}

function hostileWaters(state: RealmState, faction: number, visible?: ReadonlySet<string>): Point[] {
  return state.fleets.filter((fleet) => !fleet.held && atWar(state, faction, fleet.faction)
    && (!visible || visible.has(fleet.id))).map(({ position }) => position);
}

function routeObstructed(state: RealmState, faction: number, route: readonly Point[]): boolean {
  const blocked = hostileWaters(state, faction);
  return blocked.length > 0 && route.some((point, index) => index > 0 && !Number.isFinite(waterLineCost(route[index - 1], point, { blocked })));
}

export function realmAgentVoyageQuote(state: RealmState, agentId: string, fromPortId: string, toPortId: string): RealmAgentQuote {
  const movement = 20;
  const agent = availableAgent(state, agentId);
  const rejected = { gold: 0, movement, error: VOYAGE_UNAVAILABLE };
  if (!orders(state) || !agent || fromPortId === toPortId) return rejected;
  const visible = { fleets: new Set(state.seen[agent.faction]?.filter(({ kind, visible }) => kind === 'fleet' && visible).map(({ id }) => id)),
    cities: realmCitiesIntel(state, agent.faction) };
  const from = portAccess(state, agent.faction, fromPortId, visible);
  const to = portAccess(state, agent.faction, toPortId, visible);
  if (!from || !to || (distance(agent.position, from.town.gate) > MISSION_RANGE && distance(agent.position, from.landing) > MISSION_RANGE)
    || !findLandRoute(agent.position, from.landing)) return rejected;
  const route = findWaterRoute(from.town.dock!, to.town.dock!, { blocked: hostileWaters(state, agent.faction, visible.fleets) });
  if (!route) return rejected;
  const turns = Math.max(1, Math.ceil(route.cost / VOYAGE_SPEED));
  const gold = 25 + turns * 6;
  const error = agent.movement < movement ? 'The agent lacks movement points.'
    : realmFaction(state, agent.faction)!.gold < gold ? 'Not enough gold.' : null;
  return { gold, movement: Math.max(movement, agent.movement), turns, route, error };
}

export function applyRealmAgentAction(state: RealmState, action: RealmAgentAction): string | undefined {
  const faction = state.turn;
  switch (action.type) {
    case 'recruit-agent': {
      const quote = realmAgentRecruitQuote(state, action.cityId, action.kind);
      if (quote.error) return quote.error;
      seedRealmAgents(state);
      const city = state.cities.find(({ id }) => id === action.cityId)!;
      recruitAgent(state, action.kind, faction, PROVINCES.get(city.id)!.gate);
      city.agentRecruitTurn = state.turnSerial;
      realmFaction(state, faction)!.gold -= quote.gold;
      noteRealm(state, 'recruit', `${REALM_AGENT_RULES[action.kind].name} · ${PROVINCES.get(city.id)!.name}.`, faction, [faction]);
      return;
    }
    case 'agent-march': {
      const plan = planRealmAgentMarch(state, action.agentId, action.target);
      if (plan.error) return plan.error;
      const agent = agentById(state, action.agentId)!;
      agent.position = plan.stop;
      agent.movement -= plan.movement;
      return;
    }
    case 'attach-agent':
    case 'detach-agent': {
      const attaching = action.type === 'attach-agent';
      const error = realmAgentAttachmentError(state, action.agentId, attaching ? action.armyId : undefined, false);
      if (error) return error;
      const agent = agentById(state, action.agentId)!;
      const army = state.armies.find(({ id }) => id === (attaching ? action.armyId : agent.armyId))!;
      if (attaching) {
        agent.armyId = army.id;
        agent.position = army.position;
        agent.movement = 0;
      } else {
        detachAgent(agent, army.position);
      }
      const name = REALM_AGENT_RULES[agent.kind].name;
      noteRealm(state, 'march', attaching ? `${name} joined the army.` : `${name} left the army.`,
        faction, [faction]);
      return;
    }
    case 'learn-agent-skill': {
      const quote = realmAgentSkillQuote(state, action.agentId, action.skill);
      if (quote.error) return quote.error;
      const agent = agentById(state, action.agentId)!;
      (agent.skills ??= {})[action.skill] = quote.level + 1;
      noteRealm(state, 'march', `${REALM_AGENT_RULES[agent.kind].name} · ${REALM_AGENT_SKILLS[action.skill].name}, level ${quote.level + 1}.`, faction, [faction]);
      return;
    }
    case 'agent-mission': {
      const quote = realmAgentMissionQuote(state, action.agentId, action.mission, action.targetId);
      if (quote.error) return quote.error;
      const agent = agentById(state, action.agentId)!;
      realmFaction(state, faction)!.gold -= quote.gold;
      agent.movement -= quote.movement;
      agent.missionTurn = state.turnSerial;
      if (isCounterMission(action.mission)) {
        resolveCounterMission(state, agent, agentById(state, action.targetId)!, action.mission, quote.chance!);
      } else if (isDiplomaticMission(action.mission)) {
        resolveDiplomaticMission(state, agent, action.mission, action.targetId, quote);
      } else {
        applyMission(state, agent, action.mission, action.targetId);
      }
      agent.experience = Math.min(LEARNING_LIMIT, agent.experience + 1);
      return;
    }
    case 'agent-voyage': {
      const quote = realmAgentVoyageQuote(state, action.agentId, action.fromPortId, action.toPortId);
      if (quote.error) return quote.error;
      const agent = agentById(state, action.agentId)!;
      const from = portAccess(state, faction, action.fromPortId);
      const route = quote.route!.points;
      if (!from || !portAccess(state, faction, action.toPortId) || routeObstructed(state, faction, route)) return VOYAGE_UNAVAILABLE;
      realmFaction(state, faction)!.gold -= quote.gold;
      agent.position = from.landing;
      agent.transit = { fromPortId: action.fromPortId, toPortId: action.toPortId, route, remainingTurns: quote.turns! };
      agent.movement = 0;
      return;
    }
  }
}

export function prepareRealmAgents(state: RealmState, faction: number): void {
  seedRealmAgents(state);
  synchronizeRealmAgentAttachments(state);
  const owner = realmFaction(state, faction)!;
  if (state.agentNetworks) state.agentNetworks = state.agentNetworks.filter((item) => item.throughRound >= state.round);
  for (const agent of state.agents?.filter((item) => item.faction === faction) ?? []) {
    agent.movement = 0;
    if (agent.armyId) continue;
    if (agent.detainedBy !== undefined) {
      const custodian = realmFaction(state, agent.detainedBy);
      if ((agent.releaseTurn ?? Infinity) > owner.turns && custodian && !custodian.eliminated) continue;
      const home = state.cities.filter((city) => city.owner === faction && !city.siegeArmyId)
        .sort((a, b) => distance(agent.position, PROVINCES.get(a.id)!.gate) - distance(agent.position, PROVINCES.get(b.id)!.gate))[0];
      if (!home) continue;
      agent.position = PROVINCES.get(home.id)!.gate;
      delete agent.detainedBy;
      delete agent.releaseTurn;
    }
    if (agent.transit) {
      if (routeObstructed(state, faction, agent.transit.route)) continue;
      agent.transit.remainingTurns = Math.max(0, agent.transit.remainingTurns - 1);
      if (agent.transit.remainingTurns > 0) continue;
      const to = portAccess(state, faction, agent.transit.toPortId);
      const home = to ?? portAccess(state, faction, agent.transit.fromPortId);
      if (!home) continue;
      agent.position = home.landing;
      delete agent.transit;
      noteRealm(state, 'march', `${REALM_AGENT_RULES[agent.kind].name} arrived at port · ${home.town.name}.`, faction, [faction]);
    }
    agent.movement = realmAgentMovement(agent);
  }
}

export function chooseRealmAgentOrder(state: RealmState, fallback = false): RealmAgentAction | undefined {
  if (!orders(state)) return;
  const faction = state.turn;
  const treasury = realmFaction(state, faction)!.gold;
  const available = (state.agents ?? []).filter((agent) => agent.faction === faction);
  for (const agent of available) {
    if (!activeAgent(agent)) continue;
    const progress = realmAgentProgress(agent);
    if (!progress.available) continue;
    const skill = agent.armyId ? 'evasion' : progress.skills.operations === 0 ? 'operations' : agent.kind === 'ninja' ? 'mobility' : 'evasion';
    if (progress.skills[skill] < REALM_AGENT_SKILLS[skill].maxLevel) return { type: 'learn-agent-skill', agentId: agent.id, skill };
  }
  if (state.round < 2 || (!fallback && (state.botActions < 2 || (state.round + state.turn) % 2 !== 0))) return;
  const intel = realmCitiesIntel(state, faction);
  const targets = state.cities.filter(({ id }) => id !== imperialCapitalId && intel[id].owner !== faction);
  const homes = state.cities.filter(({ owner }) => owner === faction);
  const leads = realmDiplomaticLeads(state, faction);

  for (const agent of available) {
    if (!independentAgent(agent) || agent.movement < 10 || (state.botGroups[agent.id] ?? 0) >= 2) continue;
    const close = targets.filter(({ id }) => distance(agent.position, PROVINCES.get(id)!.gate) <= MISSION_RANGE);
    const attempt = (mission: RealmAgentMission, targetId: string): RealmAgentAction | undefined => {
      const quote = realmAgentMissionQuote(state, agent.id, mission, targetId);
      if (!quote.error && (quote.chance ?? 100) >= 40 && (treasury >= quote.gold + 100 || !quote.gold)) {
        return { type: 'agent-mission', agentId: agent.id, mission, targetId };
      }
    };
    for (const suspect of state.agents ?? []) {
      if (suspect.faction === faction || distance(agent.position, suspect.position) > MISSION_RANGE) continue;
      const exposedNetwork = agent.kind === 'lawyer' && (state.agentNetworks ?? []).some((network) => network.agentId === suspect.id
        && network.kind === 'network' && network.throughRound >= state.round && homes.some(({ id }) => id === network.cityId));
      if (!atWar(state, faction, suspect.faction) && !exposedNetwork) continue;
      const order = attempt(realmAgentCounterMission(agent.kind), suspect.id);
      if (order) return order;
    }
    for (const lead of leads) {
      const order = attempt(realmAgentDiplomaticMission(agent.kind), lead.id);
      if (order) return order;
    }
    if (agent.kind === 'ninja') {
      for (const sighting of state.seen[faction]?.filter((item) => item.visible && item.kind === 'army') ?? []) {
        const order = attempt('sabotage-army', sighting.id);
        if (order) return order;
      }
      for (const city of close) {
        const order = attempt('network', city.id) ?? attempt('scout', city.id);
        if (order) return order;
      }
    } else if (agent.kind === 'monk') {
      for (const city of homes.filter((item) => realmCityLoyalty(item) < 70)) {
        const order = attempt('protect', city.id);
        if (order) return order;
      }
      for (const city of close) {
        const order = attempt('influence', city.id);
        if (order) return order;
      }
    } else {
      for (const city of close) {
        const order = attempt('bribe-city', city.id);
        if (order) return order;
      }
      for (const sighting of state.seen[faction]?.filter((item) => item.visible && item.kind === 'army') ?? []) {
        const order = attempt('bribe-army', sighting.id);
        if (order) return order;
      }
    }
    if ((state.botGroups[agent.id] ?? 0) > 0) continue;
    if (agent.kind !== 'ninja') {
      const army = state.armies.find((army) => army.faction === faction && distance(army.position, agent.position) <= ATTACH_RANGE
        && !realmAgentAttachmentError(state, agent.id, army.id));
      if (army) return { type: 'attach-agent', agentId: agent.id, armyId: army.id };
    }
    const candidates = targets.map(({ id }) => ({ id, point: PROVINCES.get(id)!.gate }))
      .filter(({ id, point }) => distance(agent.position, point) > MISSION_RANGE && distance(agent.position, point) <= 165
        && (agent.kind === 'ninja' ? intel[id].status !== 'live' : intel[id].status === 'live' && atWar(state, faction, intel[id].owner ?? null)))
      .sort((a, b) => distance(agent.position, a.point) - distance(agent.position, b.point));
    for (const { point } of candidates.slice(0, 3)) {
      const plan = planRealmAgentMarch(state, agent.id, point);
      if (!plan.error) return { type: 'agent-march', agentId: agent.id, target: point };
    }
  }
  if (state.round < 3 || state.botGroups['agent-hire'] || (state.turn + state.round) % 3 !== 0) return;
  const kind = !available.some((agent) => agent.kind === 'monk') && treasury >= 330 ? 'monk'
    : !available.some((agent) => agent.kind === 'lawyer') && treasury >= 400 ? 'lawyer' : undefined;
  if (!kind) return;
  const home = homes.find(({ id }) => !realmAgentRecruitQuote(state, id, kind).error);
  if (home) return { type: 'recruit-agent', cityId: home.id, kind };
}
