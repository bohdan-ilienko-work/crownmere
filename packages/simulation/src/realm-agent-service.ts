import { atlas, findLandRoute, landCost, limitRoute, worldContinentAt } from './atlas';
import type { LandRoute, Point } from './atlas';
import { factionTraditionBonus } from './faction-traditions';
import { directLegal, distance, realmArmyInContact, realmFaction } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type {
  RealmAgent, RealmAgentCounterMission, RealmAgentDiplomaticMission, RealmAgentKind, RealmAgentMission,
  RealmAgentSkill, RealmArmy, RealmCity, RealmState,
} from './realm-model';
import { cityTaxLoyalty } from './realm-tax';
import { nextRealmId } from './realm-turn';

export const REALM_AGENT_RULES = {
  ninja: { name: 'Ninja', gold: 80, movement: 95 },
  monk: { name: 'Monk', gold: 120, movement: 80 },
  lawyer: { name: 'Jurist', gold: 150, movement: 75 },
} as const;

export const REALM_AGENT_MISSIONS = {
  scout: { name: 'Scout City', kind: 'ninja', gold: 0, movement: 10 },
  network: { name: 'Establish Network', kind: 'ninja', gold: 25, movement: 15 },
  influence: { name: 'Undermine Loyalty', kind: 'monk', gold: 15, movement: 15 },
  protect: { name: 'Strengthen Loyalty', kind: 'monk', gold: 10, movement: 12 },
  arrest: { name: 'Arrest Agent', kind: 'lawyer', gold: 30, movement: 20 },
  'eliminate-agent': { name: 'Eliminate Agent', kind: 'ninja', gold: 45, movement: 22 },
  'convert-agent': { name: 'Convert Agent', kind: 'monk', gold: 55, movement: 24 },
  'interrogate-diplomat': { name: 'Capture Diplomat', kind: 'ninja', gold: 36, movement: 24 },
  'bribe-diplomat': { name: 'Bribe Diplomat', kind: 'lawyer', gold: 75, movement: 20 },
  'persuade-diplomat': { name: 'Persuade Diplomat', kind: 'monk', gold: 22, movement: 18 },
  'bribe-city': { name: 'Bribe City', kind: 'lawyer', gold: 145, movement: 20 },
  'bribe-army': { name: 'Win Over Army', kind: 'lawyer', gold: 90, movement: 20 },
  'sabotage-army': { name: 'Sabotage Army', kind: 'ninja', gold: 25, movement: 20 },
} as const;

export const masteryChance = 12;

export const evasionChance = 13;

const mobilityMovement = 8;

export const REALM_AGENT_SKILLS = {
  operations: { name: 'Mastery', description: `+${masteryChance} pp per level to the chance of success against agents. Also improves other missions.`, maxLevel: 2 },
  evasion: { name: 'Vigilance', description: `−${evasionChance} pp per level to an enemy operation's chance of success. The agent is harder to detect.`, maxLevel: 2 },
  mobility: { name: 'Endurance', description: `+${mobilityMovement} movement points per level at the start of your turn.`, maxLevel: 2 },
} as const;

const counterMissions: Record<RealmAgentKind, RealmAgentCounterMission> = { ninja: 'eliminate-agent', lawyer: 'arrest', monk: 'convert-agent' };

const diplomaticMissions: Record<RealmAgentKind, RealmAgentDiplomaticMission> = {
  ninja: 'interrogate-diplomat', lawyer: 'bribe-diplomat', monk: 'persuade-diplomat',
};

const agentSkills = Object.keys(REALM_AGENT_SKILLS) as RealmAgentSkill[];

export const PROVINCES = new Map(atlas.provinces.map((city) => [city.id, city]));

export const ATTACH_RANGE = 4;

export const MISSION_RANGE = 15;

const SECURITY_RANGE = 16;

export const VOYAGE_SPEED = 210;

export const LEARNING_LIMIT = 6;

const EXPERIENCE_PER_RANK = 3;

const NINJA_MOVEMENT = 10;

const MONK_MORALE = 6;

const SABOTAGE_MOVEMENT = 20;

export const UNKNOWN_CITY = 'First obtain fresh intelligence on the city.';

export const UNKNOWN_GROUP = 'The target is currently unavailable.';

export const NOT_READY = 'The agent is currently unavailable.';

export const VOYAGE_UNAVAILABLE = 'No connection is available between these ports.';

export interface RealmAgentQuote {
  gold: number;
  movement: number;
  error: string | null;
  chance?: number;
  fullChance?: number;
  escapeChance?: number;
  deathChance?: number;
  factors?: readonly { label: string; value: number }[];
  loyalty?: number;
  threshold?: number;
  turns?: number;
  route?: LandRoute;
}

export interface RealmAgentMarchPlan {
  route: LandRoute | null;
  stop: Point;
  movement: number;
  error: string | null;
}

export function orders(state: RealmState) {
  return !state.tutorial && state.phase === 'orders' && !state.report && !state.occupation && !state.diplomacy.pending;
}

export function agentById(state: RealmState, id: string) {
  return state.agents?.find((agent) => agent.id === id);
}

export function activeAgent(agent: RealmAgent) {
  return agent.detainedBy === undefined && !agent.transit;
}

export function independentAgent(agent: RealmAgent) {
  return activeAgent(agent) && !agent.armyId;
}

export function agentEscort(state: RealmState, agent: RealmAgent) {
  return agent.armyId ? state.armies.find(({ id, faction }) => id === agent.armyId && faction === agent.faction) : undefined;
}

export function walkable(point: Point): boolean {
  return Number.isFinite(landCost(point));
}

export function agentLandContact(from: Point, to: Point, range: number): boolean {
  if (distance(from, to) > range || !walkable(from) || !walkable(to) || worldContinentAt(from)?.id !== worldContinentAt(to)?.id) return false;
  return directLegal(from, to, walkable) || (findLandRoute(from, to)?.cost ?? Infinity) <= range;
}

export function realmAgentCounterMission(kind: RealmAgentKind): RealmAgentCounterMission {
  return counterMissions[kind];
}

export function realmAgentDiplomaticMission(kind: RealmAgentKind): RealmAgentDiplomaticMission {
  return diplomaticMissions[kind];
}

export function isDiplomaticMission(mission: RealmAgentMission): mission is RealmAgentDiplomaticMission {
  return mission === 'interrogate-diplomat' || mission === 'bribe-diplomat' || mission === 'persuade-diplomat';
}

export function isCounterMission(mission: RealmAgentMission): mission is RealmAgentCounterMission {
  return mission === 'eliminate-agent' || mission === 'arrest' || mission === 'convert-agent';
}

export function skillLevel(agent: Pick<RealmAgent, 'skills'>, skill: RealmAgentSkill): number {
  const level = agent.skills?.[skill];
  return Number.isFinite(level) ? Math.min(REALM_AGENT_SKILLS[skill].maxLevel, Math.max(0, Math.trunc(level!))) : 0;
}

export function realmAgentProgress(agent: Pick<RealmAgent, 'experience' | 'skills'>) {
  const experience = Number.isFinite(agent.experience) ? Math.min(LEARNING_LIMIT, Math.max(0, Math.trunc(agent.experience))) : 0;
  const rank = realmAgentRank({ experience });
  const skills = { operations: skillLevel(agent, 'operations'), evasion: skillLevel(agent, 'evasion'), mobility: skillLevel(agent, 'mobility') };
  const spent = skills.operations + skills.evasion + skills.mobility;
  return { rank, experience, skills, available: Math.max(0, rank - 1 - spent), nextExperience: experience >= LEARNING_LIMIT ? null : rank * EXPERIENCE_PER_RANK };
}

export function realmAgentMovement(agent: Pick<RealmAgent, 'kind' | 'skills'> & Partial<Pick<RealmAgent, 'faction'>>): number {
  return REALM_AGENT_RULES[agent.kind].movement + mobilityMovement * skillLevel(agent, 'mobility')
    + factionTraditionBonus(agent.faction, 'agent-movement');
}

export function realmAgentSkillQuote(state: RealmState, agentId: string, skill: RealmAgentSkill): { level: number; error: string | null } {
  const agent = agentById(state, agentId);
  if (!orders(state) || !agent || agent.faction !== state.turn || !activeAgent(agent) || !Object.hasOwn(REALM_AGENT_SKILLS, skill)) {
    return { level: 0, error: NOT_READY };
  }
  const progress = realmAgentProgress(agent);
  const level = progress.skills[skill];
  return { level, error: level >= REALM_AGENT_SKILLS[skill].maxLevel ? 'This skill is already at its maximum level.'
    : progress.available <= 0 ? 'The agent has no unspent skill points.' : null };
}

export function availableAgent(state: RealmState, agentId: string): RealmAgent | undefined {
  const agent = agentById(state, agentId);
  return agent && agent.faction === state.turn && independentAgent(agent) ? agent : undefined;
}

export function realmArmySupport(state: RealmState, armyId: string) {
  const support = { ninja: false, monk: false, lawyer: false, morale: 0 };
  const army = state.armies.find(({ id }) => id === armyId);
  if (!army || !realmArmyOnLand(army) || !army.units.some(({ strength }) => strength > 0) || realmFaction(state, army.faction)?.eliminated) return support;
  for (const agent of state.agents ?? []) {
    if (agent.armyId === army.id && agent.faction === army.faction && activeAgent(agent)) support[agent.kind] = true;
  }
  support.morale = support.monk ? MONK_MORALE : 0;
  return support;
}

export function consumeRealmArmyMovementAdjustment(state: RealmState, army: RealmArmy, ownTurn: number): number {
  const sabotaged = army.agentSabotageTurn === ownTurn;
  if ((army.agentSabotageTurn ?? Infinity) <= ownTurn) delete army.agentSabotageTurn;
  return (realmArmySupport(state, army.id).ninja ? NINJA_MOVEMENT : 0) - (sabotaged ? SABOTAGE_MOVEMENT : 0);
}

export function realmAgentAttachmentError(state: RealmState, agentId: string, armyId?: string, visibleOnly = true): string | null {
  const agent = agentById(state, agentId);
  if (!orders(state) || !agent || agent.faction !== state.turn || !activeAgent(agent)) return NOT_READY;
  if (armyId !== undefined && agent.armyId) return 'The agent is already attached to an army.';
  if (armyId === undefined && !agent.armyId) return 'The agent is operating independently.';
  const army = state.armies.find(({ id }) => id === (armyId ?? agent.armyId));
  if (!army || army.faction !== agent.faction || !realmArmyOnLand(army) || !army.units.some(({ strength }) => strength > 0)) {
    return 'You need an army you control on land.';
  }
  const besieged = state.cities.some(({ id, siegeArmyId }) => id === army.cityId && siegeArmyId);
  if (army.siegeCityId || besieged || realmArmyInContact(state, army, visibleOnly)) {
    return 'The army must leave the siege or break contact first.';
  }
  if (armyId === undefined) return walkable(army.position) ? null : 'The agent cannot leave the army at this location.';
  if (realmArmySupport(state, army.id)[agent.kind]) return 'The army already has an agent of this profession.';
  const gap = distance(agent.position, army.position);
  if (gap > ATTACH_RANGE || !directLegal(agent.position, army.position, walkable)) return 'Move the agent within four steps of the army.';
  if (gap > 1e-6) {
    const approach = findLandRoute(agent.position, army.position);
    if (!approach || Math.ceil(approach.cost - 1e-8) > agent.movement) return 'The agent lacks movement points.';
  }
  return null;
}

export function detachAgent(agent: RealmAgent, position: Point) {
  delete agent.armyId;
  agent.position = position;
  agent.movement = 0;
}

export function closeAgentNetworks(state: RealmState, agentIds: ReadonlySet<string>) {
  if (state.agentNetworks?.length && agentIds.size) state.agentNetworks = state.agentNetworks.filter(({ agentId }) => !agentIds.has(agentId));
}

export function regroupRealmAgents(state: RealmState, source: RealmArmy, target: RealmArmy) {
  const support = realmArmySupport(state, target.id);
  for (const agent of state.agents ?? []) {
    if (agent.armyId !== source.id || agent.faction !== source.faction || !activeAgent(agent) || support[agent.kind]) continue;
    agent.armyId = target.id;
    agent.position = target.position;
    support[agent.kind] = true;
  }
}

export function releaseRealmArmyAgents(state: RealmState, army: RealmArmy) {
  const escorts = state.agents?.filter((agent) => agent.armyId === army.id) ?? [];
  if (!escorts.length) return;
  const safe = realmArmyOnLand(army) && !realmFaction(state, army.faction)?.eliminated && walkable(army.position);
  if (safe) {
    for (const agent of escorts) detachAgent(agent, army.position);
  } else {
    state.agents = state.agents?.filter((agent) => agent.armyId !== army.id);
    closeAgentNetworks(state, new Set(escorts.map(({ id }) => id)));
  }
}

export function synchronizeRealmAgentAttachments(state: RealmState) {
  if (!state.agents) return;
  const lost = new Set<string>();
  state.agents = state.agents.filter((agent) => {
    if (realmFaction(state, agent.faction)?.eliminated) { lost.add(agent.id); return false; }
    if (!agent.armyId) return true;
    if (!activeAgent(agent)) { detachAgent(agent, agent.position); return true; }
    const army = state.armies.find(({ id }) => id === agent.armyId);
    if (army?.faction === agent.faction) {
      agent.position = army.position;
      agent.movement = 0;
      return true;
    }
    if (!walkable(agent.position)) { lost.add(agent.id); return false; }
    detachAgent(agent, agent.position);
    return true;
  });
  closeAgentNetworks(state, lost);
  if (state.agentNetworks) state.agentNetworks = state.agentNetworks.filter(({ faction }) => !realmFaction(state, faction)?.eliminated);
}

export function homeCity(state: RealmState, viewer: number, position: Point, range = SECURITY_RANGE): RealmCity | undefined {
  return state.cities.find((city) => city.owner === viewer && distance(PROVINCES.get(city.id)!.gate, position)
    <= ((city.agentProtectedThrough ?? 0) >= state.round ? range + 7 : range));
}

export function realmAgentRank(agent: Pick<RealmAgent, 'experience'>): number {
  const experience = Number.isFinite(agent.experience) ? Math.max(0, agent.experience) : 0;
  return Math.min(3, 1 + Math.floor(experience / EXPERIENCE_PER_RANK));
}

export function realmAgentVisible(state: RealmState, viewer: number, agent: RealmAgent): boolean {
  if (agent.faction === viewer) return true;
  if (!activeAgent(agent) || realmFaction(state, agent.faction)?.eliminated) return false;
  const exposed = (agent.exposedTo?.[viewer] ?? 0) >= state.round;
  const escort = agentEscort(state, agent);
  if (agent.armyId && (!escort || !realmArmyOnLand(escort) || (!exposed && !isSeenArmy(state, viewer, escort)))) return false;
  const position = escort?.position ?? agent.position;
  const reach = SECURITY_RANGE - 2 * skillLevel(agent, 'evasion');
  return exposed || Boolean(homeCity(state, viewer, position, reach))
    || Boolean(state.agents?.some((observer) => independentAgent(observer) && observer.faction === viewer
      && distance(observer.position, position) <= reach))
    || state.armies.some((army) => army.faction === viewer && realmArmyOnLand(army) && distance(army.position, position) <= reach)
    || state.fleets.some((fleet) => fleet.faction === viewer && !fleet.held && distance(fleet.position, position) <= reach);
}

export function realmAgentList(state: RealmState, viewer = state.player): RealmAgent[] {
  return (state.agents ?? []).filter((agent) => !realmFaction(state, agent.faction)?.eliminated && realmAgentVisible(state, viewer, agent));
}

export function realmAgentVisionPoints(state: RealmState, viewer: number): { position: Point; range: number }[] {
  const bonus = factionTraditionBonus(viewer, 'agent-vision');
  return (state.agents ?? []).filter((agent) => agent.faction === viewer && independentAgent(agent))
    .map(({ position, kind }) => ({ position, range: (kind === 'ninja' ? 10 : 7) + bonus }));
}

export function realmNinjaSpiesOn(state: RealmState, viewer: number, cityId: string): boolean {
  return Boolean(state.agentNetworks?.some((network) => network.faction === viewer && network.cityId === cityId
    && network.throughRound >= state.round));
}

export function realmCityLoyalty(city: RealmCity): number {
  return cityTaxLoyalty(city);
}

export function realmArmyLoyalty(army: RealmArmy): number {
  return army.loyalty ?? 76;
}

export function recruitAgent(state: RealmState, kind: RealmAgentKind, faction: number, position: Point): RealmAgent {
  const agent = { id: nextRealmId(state, 'agent'), faction, kind, position, movement: 0, experience: 0 };
  (state.agents ??= []).push(agent);
  return agent;
}

export function seedRealmAgents(state: RealmState): void {
  if (state.tutorial || state.agents) return;
  state.agents = [];
  for (const { id, capital } of atlas.factions) {
    const side = realmFaction(state, id);
    if (!side || side.eliminated) continue;
    const city = state.cities.find((item) => item.id === capital && item.owner === id)
      ?? state.cities.find(({ owner }) => owner === id);
    if (city) recruitAgent(state, 'ninja', id, PROVINCES.get(city.id)!.gate);
  }
}

export function realmAgentRecruitQuote(state: RealmState, cityId: string, kind: RealmAgentKind): RealmAgentQuote {
  const city = state.cities.find(({ id }) => id === cityId);
  const baseGold = REALM_AGENT_RULES[kind]?.gold ?? 0;
  const discount = factionTraditionBonus(city?.owner, 'agent-discount');
  const gold = Math.round(baseGold * (100 - discount) / 100);
  let error: string | null = null;
  if (!orders(state) || !city || city.owner !== state.turn || !REALM_AGENT_RULES[kind]) error = 'Select a city you control during the orders phase.';
  else if (city.servicesBlocked || city.siegeArmyId) error = 'City services are unavailable.';
  else if (city.agentRecruitTurn === state.turnSerial) error = 'The city has already hired an agent this turn.';
  else if (realmFaction(state, state.turn)!.gold < gold) error = 'Not enough gold.';
  return { gold, movement: 0, error };
}

export function planRealmAgentMarch(state: RealmState, agentId: string, target: Point): RealmAgentMarchPlan {
  const agent = availableAgent(state, agentId);
  const unavailable = { route: null, stop: agent?.position ?? target, movement: 0, error: NOT_READY };
  if (!orders(state) || !agent || agent.movement <= 0) return unavailable;
  if (!Array.isArray(target) || target.length !== 2 || target.some((value) => !Number.isFinite(value))) {
    return { ...unavailable, error: 'Choose a location on land.' };
  }
  const landmass = worldContinentAt(agent.position)?.id;
  if (!landmass || worldContinentAt(target)?.id !== landmass) return { ...unavailable, error: 'There is no available route over land.' };
  const route = findLandRoute(agent.position, target);
  if (!route || (route.cost <= 0.000001)) return { ...unavailable, error: 'There is no available route over land.' };
  const path = limitRoute(route, agent.movement);
  const stop = path.points.at(-1)!;
  if (distance(agent.position, stop) < 0.000001) return { ...unavailable, error: 'The route is blocked ahead.' };
  return { route: path, stop, movement: Math.min(agent.movement, Math.ceil(path.cost - 1e-8)), error: null };
}

export function isSeenArmy(state: RealmState, faction: number, army: RealmArmy | undefined): army is RealmArmy {
  return Boolean(army && realmArmyOnLand(army) && state.seen[faction]?.some((item) => item.kind === 'army' && item.id === army.id
    && item.visible && item.position[0] === army.position[0] && item.position[1] === army.position[1]));
}
