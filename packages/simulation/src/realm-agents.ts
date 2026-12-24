import { atlas, findLandRoute, imperialCapitalId, landCost, limitRoute, portLandingPoint, worldContinentAt } from './atlas';
import type { LandRoute, Point, Province } from './atlas';
import { recordDiplomaticMemory } from './diplomacy';
import { factionTraditionBonus } from './faction-traditions';
import { assignHero, releaseHero } from './heroes';
import { findWaterRoute, waterLineCost } from './naval';
import { transferRealmCity } from './realm-combat';
import { realmDiplomaticLeads, realmDiplomaticOperationTarget, recordRealmDiplomaticOperation } from './realm-diplomatic-intel';
import type { RealmDiplomaticOperationResult } from './realm-diplomatic-intel';
import { realmFactionIdentity } from './realm-faction-identity';
import { realmCitiesIntel, realmCityIntel } from './realm-intel';
import { atWar, cityCount, directLegal, distance, realmArmyInContact, realmFaction } from './realm-land';
import { allowsRealmDock, realmArmyOnLand } from './realm-model';
import type { RealmAgent, RealmAgentAction, RealmAgentCounterMission, RealmAgentDiplomaticMission, RealmAgentKind, RealmAgentMission, RealmAgentSkill, RealmArmy, RealmCity, RealmState } from './realm-model';
import { cityTaxLoyalty } from './realm-tax';
import { nextRealmId, noteRealm } from './realm-turn';
import { cityPortCapacity } from './realm-development';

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

const masteryChance = 12;
const evasionChance = 13;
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

const PROVINCES = new Map(atlas.provinces.map((city) => [city.id, city]));
const ATTACH_RANGE = 4;
const MISSION_RANGE = 15;
const SECURITY_RANGE = 16;
const VOYAGE_SPEED = 210;
const LEARNING_LIMIT = 6;
const EXPERIENCE_PER_RANK = 3;
const NINJA_MOVEMENT = 10;
const MONK_MORALE = 6;
const SABOTAGE_MOVEMENT = 20;
const UNKNOWN_CITY = 'First obtain fresh intelligence on the city.';
const UNKNOWN_GROUP = 'The target is currently unavailable.';
const NOT_READY = 'The agent is currently unavailable.';
const VOYAGE_UNAVAILABLE = 'No connection is available between these ports.';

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

function orders(state: RealmState) {
  return !state.tutorial && state.phase === 'orders' && !state.report && !state.occupation && !state.diplomacy.pending;
}

function agentById(state: RealmState, id: string) {
  return state.agents?.find((agent) => agent.id === id);
}

function activeAgent(agent: RealmAgent) {
  return agent.detainedBy === undefined && !agent.transit;
}

function independentAgent(agent: RealmAgent) {
  return activeAgent(agent) && !agent.armyId;
}

function agentEscort(state: RealmState, agent: RealmAgent) {
  return agent.armyId ? state.armies.find(({ id, faction }) => id === agent.armyId && faction === agent.faction) : undefined;
}

function walkable(point: Point): boolean {
  return Number.isFinite(landCost(point));
}

function agentLandContact(from: Point, to: Point, range: number): boolean {
  if (distance(from, to) > range || !walkable(from) || !walkable(to) || worldContinentAt(from)?.id !== worldContinentAt(to)?.id) return false;
  return directLegal(from, to, walkable) || (findLandRoute(from, to)?.cost ?? Infinity) <= range;
}

export function realmAgentCounterMission(kind: RealmAgentKind): RealmAgentCounterMission {
  return counterMissions[kind];
}

export function realmAgentDiplomaticMission(kind: RealmAgentKind): RealmAgentDiplomaticMission {
  return diplomaticMissions[kind];
}

function isDiplomaticMission(mission: RealmAgentMission): mission is RealmAgentDiplomaticMission {
  return mission === 'interrogate-diplomat' || mission === 'bribe-diplomat' || mission === 'persuade-diplomat';
}

function isCounterMission(mission: RealmAgentMission): mission is RealmAgentCounterMission {
  return mission === 'eliminate-agent' || mission === 'arrest' || mission === 'convert-agent';
}

function skillLevel(agent: Pick<RealmAgent, 'skills'>, skill: RealmAgentSkill): number {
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

function availableAgent(state: RealmState, agentId: string): RealmAgent | undefined {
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

function detachAgent(agent: RealmAgent, position: Point) {
  delete agent.armyId;
  agent.position = position;
  agent.movement = 0;
}

function closeAgentNetworks(state: RealmState, agentIds: ReadonlySet<string>) {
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

function homeCity(state: RealmState, viewer: number, position: Point, range = SECURITY_RANGE): RealmCity | undefined {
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

function recruitAgent(state: RealmState, kind: RealmAgentKind, faction: number, position: Point): RealmAgent {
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

function isSeenArmy(state: RealmState, faction: number, army: RealmArmy | undefined): army is RealmArmy {
  return Boolean(army && realmArmyOnLand(army) && state.seen[faction]?.some((item) => item.kind === 'army' && item.id === army.id
    && item.visible && item.position[0] === army.position[0] && item.position[1] === army.position[1]));
}

function validBribeArmy(army: RealmArmy) {
  return !army.cityId && !army.siegeCityId && !army.retreated;
}

const counterChances: Record<RealmAgentCounterMission, number> = { 'eliminate-agent': 55, arrest: 60, 'convert-agent': 43 };

function counterChance(state: RealmState, agent: RealmAgent, suspect: RealmAgent, mission: RealmAgentCounterMission): number {
  const rank = 9 * (realmAgentRank(agent) - realmAgentRank(suspect));
  const training = masteryChance * skillLevel(agent, 'operations') - evasionChance * skillLevel(suspect, 'evasion');
  const position = agentEscort(state, suspect)?.position ?? suspect.position;
  const localArrest = mission === 'arrest' && homeCity(state, agent.faction, position) ? 12 : 0;
  const escort = suspect.armyId ? 5 : 0;
  return Math.max(15, Math.min(90, counterChances[mission] + rank + training + localArrest - escort));
}

const diplomaticChances: Record<RealmAgentDiplomaticMission, { useful: number; full: number }> = {
  'interrogate-diplomat': { useful: 64, full: 36 },
  'bribe-diplomat': { useful: 77, full: 39 },
  'persuade-diplomat': { useful: 57, full: 22 },
};

function diplomaticMissionQuote(state: RealmState, agent: RealmAgent, mission: RealmAgentDiplomaticMission, targetId: string): RealmAgentQuote {
  const { gold, movement } = REALM_AGENT_MISSIONS[mission];
  const target = realmDiplomaticOperationTarget(state, agent.faction, targetId);
  if (!target) return { gold, movement, error: 'The diplomatic contact is no longer available.' };
  const site = PROVINCES.get(target.cityId);
  if (!site || !agentLandContact(agent.position, site.gate, MISSION_RANGE)) return { gold, movement, error: 'Move the agent to the meeting site.' };
  if (state.cities.find(({ id }) => id === target.cityId)?.owner !== target.host) {
    return { gold, movement, error: 'The diplomatic contact is no longer available.' };
  }
  const localNetwork = (state.agentNetworks ?? []).some((network) => network.faction === agent.faction && network.cityId === target.cityId
    && network.kind === 'network' && network.throughRound >= state.round);
  const base = diplomaticChances[mission];
  const factors = [{ label: 'Base operation chance', value: base.useful },
    { label: 'Agent rank', value: (realmAgentRank(agent) - 1) * 7 },
    { label: 'Mastery', value: skillLevel(agent, 'operations') * 8 },
    { label: 'Local network', value: localNetwork ? 9 : 0 },
    { label: 'Guards at the meeting site', value: -target.security },
    { label: 'Age of the lead', value: -Math.min(16, 4 * (state.round - target.sourceRound)) }].filter(({ value }) => value !== 0);
  const total = factors.reduce((sum, { value }) => sum + value, 0);
  const chance = Math.max(15, Math.min(93, total));
  if (total !== chance) factors.push({ label: 'Chance cap', value: chance - total });
  const fullChance = Math.max(5, Math.min(chance - 5, base.full + chance - base.useful));
  const risky = mission === 'interrogate-diplomat';
  const deathChance = risky ? Math.min(100 - chance, Math.max(2, 12 + Math.floor(target.security / 3)
    - 4 * skillLevel(agent, 'evasion') - 2 * (realmAgentRank(agent) - 1))) : 0;
  return { gold, movement, chance, fullChance, deathChance, escapeChance: risky ? 100 - chance - deathChance : 0, factors,
    error: realmFaction(state, agent.faction)!.gold < gold ? 'Not enough gold.' : null };
}

export function realmAgentMissionQuote(state: RealmState, agentId: string, mission: RealmAgentMission, targetId: string): RealmAgentQuote {
  const rules = REALM_AGENT_MISSIONS[mission];
  if (!rules) return { gold: 0, movement: 0, error: NOT_READY };
  const { movement } = rules;
  let gold: number = rules.gold;
  let chance: number | undefined;
  const fail = (error: string, loyalty?: number, threshold?: number): RealmAgentQuote => ({ gold, movement, error, loyalty, threshold, ...(chance !== undefined ? { chance } : {}) });
  const agent = availableAgent(state, agentId);
  if (!orders(state) || !agent || agent.kind !== rules.kind) return fail(NOT_READY);
  if (agent.missionTurn === state.turnSerial) return fail('The agent has already completed a mission this turn.');
  if (agent.movement < movement) return fail('The agent lacks movement points.');
  if (isDiplomaticMission(mission)) return diplomaticMissionQuote(state, agent, mission, targetId);
  const rank = realmAgentRank(agent);
  const mastery = skillLevel(agent, 'operations');
  const faction = agent.faction;
  const city = state.cities.find(({ id }) => id === targetId);
  const army = state.armies.find(({ id }) => id === targetId);
  const suspect = agentById(state, targetId);
  let loyalty: number | undefined;
  let threshold: number | undefined;
  if (isCounterMission(mission)) {
    if (!suspect || suspect.faction === faction || !realmAgentVisible(state, faction, suspect)) return fail(UNKNOWN_GROUP);
    const position = agentEscort(state, suspect)?.position ?? suspect.position;
    if (!agentLandContact(agent.position, position, MISSION_RANGE)) return fail(UNKNOWN_GROUP);
    chance = counterChance(state, agent, suspect, mission);
  } else if (mission === 'sabotage-army' || mission === 'bribe-army' || (mission === 'influence' && !city)) {
    if (!isSeenArmy(state, faction, army) || !atWar(state, faction, army.faction) || !agentLandContact(agent.position, army.position, MISSION_RANGE)) {
      return fail(UNKNOWN_GROUP);
    }
    if (mission === 'sabotage-army' && (army.cityId
      || !directLegal(agent.position, army.position, (point) => Number.isFinite(landCost(point))))) return fail(UNKNOWN_GROUP);
    if (mission !== 'sabotage-army') loyalty = realmArmyLoyalty(army);
    if (mission === 'influence' && (army.agentInfluenceRound === state.round || army.cityId || army.siegeCityId)) return fail('This army is currently resistant to influence.', loyalty);
    if (mission === 'bribe-army') {
      if (!validBribeArmy(army)) return fail('You can sway an unencumbered enemy army.', loyalty);
      gold += army.units.length * 22;
      threshold = 26 + rank * 4 + mastery * 2;
    }
  } else {
    if (!city) return fail(UNKNOWN_CITY);
    if (!agentLandContact(agent.position, PROVINCES.get(city.id)!.gate, MISSION_RANGE)) return fail('Move the agent close to the city first.');
    if (mission === 'scout' || mission === 'network') {
      if (city.owner === faction) return fail('Intelligence about your own city is already available.');
      if (mission === 'network' && (city.agentProtectedThrough ?? 0) >= state.round) return fail('The agent could not establish a network in this city.');
      const already = state.agentNetworks?.some((item) => item.faction === faction && item.cityId === city.id
        && (mission === 'scout' ? item.throughRound >= state.round : item.kind === 'network' && item.throughRound > state.round));
      if (already) return fail('This intelligence is already up to date.');
    } else {
      const intel = realmCityIntel(state, faction, city.id);
      if (intel.status !== 'live' || !intel.details) return fail(UNKNOWN_CITY);
      loyalty = realmCityLoyalty(city);
      if (mission === 'protect') {
        if (city.owner !== faction) return fail('You can protect a city you control.', loyalty);
        if ((city.agentProtectedThrough ?? 0) > state.round) return fail('The city already has protection.', loyalty);
      } else {
        if (!atWar(state, faction, city.owner)) return fail('The target must be neutral or hostile.', loyalty);
        if (city.id === imperialCapitalId) return fail('The court\'s fate is being decided in battle.', loyalty);
        if ((city.agentProtectedThrough ?? 0) >= state.round) return fail('A monk protects the city.', loyalty);
        if (mission === 'influence' && city.agentInfluenceRound === state.round) return fail('The city has already been influenced this round.', loyalty);
        if (mission === 'bribe-city') {
          if (city.armyId || city.siegeArmyId || (city.owner !== null && cityCount(state, city.owner) <= 1)) return fail('A garrison, a siege, or the city\'s status as the realm\'s last stronghold prevents a change of control.', loyalty);
          gold += city.garrison.reduce((sum, unit) => sum + Math.ceil(unit.strength / 10), 0);
          threshold = 24 + rank * 4 + mastery * 2;
        }
      }
    }
  }
  if (loyalty !== undefined && threshold !== undefined && loyalty > threshold) return fail('The target\'s loyalty is too high.', loyalty, threshold);
  if (realmFaction(state, faction)!.gold < gold) return fail('Not enough gold.', loyalty, threshold);
  return { gold, movement, loyalty, threshold, error: null, ...(chance !== undefined ? { chance } : {}) };
}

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

function attemptSabotage(state: RealmState, agent: RealmAgent, army: RealmArmy): boolean {
  const support = realmArmySupport(state, army.id);
  const chance = (support.lawyer ? 30 : 65) + (realmAgentRank(agent) - 1) * 5 + skillLevel(agent, 'operations') * 5;
  // Keep the outcome stable across reloads without relying on save-wide mutable random state.
  let roll = 2166136261;
  for (const char of `${agent.id}:${army.id}:${state.turnSerial}`) roll = Math.imul(roll ^ char.charCodeAt(0), 16777619);
  if ((roll >>> 0) % 100 >= chance) return false;
  army.agentSabotageTurn = realmFaction(state, army.faction)!.turns + 1;
  return true;
}

function exposeAgent(agent: RealmAgent, observer: number, round: number) {
  const sightings = agent.exposedTo ??= {};
  sightings[observer] = Math.max(sightings[observer] ?? 0, round);
}

function resolveDiplomaticMission(state: RealmState, agent: RealmAgent, mission: RealmAgentDiplomaticMission, leadId: string, quote: RealmAgentQuote) {
  const { faction } = agent;
  const target = realmDiplomaticOperationTarget(state, faction, leadId)!;
  const seed = state.eventSeed ?? state.campaignStart?.seed ?? 0;
  let hash = 2166136261;
  for (const char of `${seed}/${agent.id}/${mission}/${leadId}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  const roll = (hash >>> 0) % 100;
  const useful = quote.chance!;
  const escapeEnd = useful + (quote.escapeChance ?? 0);
  const outcome: RealmDiplomaticOperationResult['outcome'] = roll < quote.fullChance! ? 'full' : roll < useful ? 'partial'
    : roll < escapeEnd ? 'escape' : roll < escapeEnd + (quote.deathChance ?? 0) ? 'death' : 'failed';
  const result = recordRealmDiplomaticOperation(state, faction, agent.id, mission, leadId, outcome);
  if (outcome === 'escape' || outcome === 'death') {
    recordDiplomaticMemory(state.diplomacy, result.id, target.host, faction, 'threat', -12, 4);
    if (outcome === 'escape') exposeAgent(agent, target.host, state.round + 1);
    else {
      state.agents = state.agents?.filter(({ id }) => id !== agent.id);
      closeAgentNetworks(state, new Set([agent.id]));
    }
  }
  const messages = { full: 'Full diplomatic intelligence obtained.', partial: 'Partial diplomatic intelligence obtained.',
    escape: 'The operation failed. The agent escaped.', death: 'The operation failed. The agent died.', failed: 'The diplomat revealed nothing.' };
  noteRealm(state, 'event', messages[outcome], faction, [faction], undefined, { provinceId: target.cityId });
}

function resolveCounterMission(state: RealmState, agent: RealmAgent, suspect: RealmAgent, mission: RealmAgentCounterMission, chance: number) {
  const actor = agent.faction;
  const opponent = suspect.faction;
  const operation = `${mission}/${agent.id}/${suspect.id}/${state.turnSerial}`;
  const seed = state.eventSeed ?? state.campaignStart?.seed ?? 0;
  let roll = 2166136261;
  for (const char of `${seed}/${operation}`) roll = Math.imul(roll ^ char.charCodeAt(0), 16777619);
  const success = (roll >>> 0) % 100 < chance;
  const audience = [actor, opponent];
  const targetRole = REALM_AGENT_RULES[suspect.kind].name.toLowerCase();
  const targetFaction = realmFactionIdentity(opponent)?.name ?? String(opponent);
  const details = `Operation target: ${targetRole} of ${targetFaction}.`;
  exposeAgent(agent, opponent, state.round + Number(skillLevel(agent, 'evasion') === 0));
  recordDiplomaticMemory(state.diplomacy, operation, opponent, actor, 'threat', success ? (mission === 'eliminate-agent' ? -16 : -12) : -5, 5);
  if (!success) {
    noteRealm(state, 'march', `${REALM_AGENT_MISSIONS[mission].name} · mission failed.`, actor, audience, details);
    return;
  }
  closeAgentNetworks(state, new Set([suspect.id]));
  detachAgent(suspect, agentEscort(state, suspect)?.position ?? suspect.position);
  if (mission === 'eliminate-agent') {
    state.agents = state.agents?.filter(({ id }) => id !== suspect.id);
    noteRealm(state, 'march', 'The agent was eliminated.', actor, audience, details);
  } else if (mission === 'arrest') {
    suspect.detainedBy = actor;
    suspect.releaseTurn = realmFaction(state, opponent)!.turns + 2;
    noteRealm(state, 'march', 'The agent is detained until their second following turn.', actor, audience, details);
  } else {
    suspect.faction = actor;
    suspect.missionTurn = state.turnSerial;
    delete suspect.exposedTo;
    noteRealm(state, 'march', 'The agent defected.', actor, audience, details);
  }
}

function applyMission(state: RealmState, agent: RealmAgent, mission: RealmAgentMission, targetId: string): void {
  const city = state.cities.find(({ id }) => id === targetId);
  const army = state.armies.find(({ id }) => id === targetId);
  const rank = realmAgentRank(agent);
  const mastery = skillLevel(agent, 'operations');
  const faction = agent.faction;
  let other: number | null | undefined;
  if (mission === 'sabotage-army' && army) {
    const success = attemptSabotage(state, agent, army);
    if (success) (agent.exposedTo ??= {})[army.faction] = state.round + 1;
    noteRealm(state, 'march', success ? 'Sabotage will delay the army next turn.'
      : 'Army sabotage failed.', faction, success ? [faction, army.faction] : [faction]);
    return;
  } else if (mission === 'scout' || mission === 'network') {
    const networks = (state.agentNetworks ??= []);
    const existing = networks.find((item) => item.faction === faction && item.cityId === targetId);
    const entry = { agentId: agent.id, faction, cityId: targetId, kind: mission, throughRound: state.round + (mission === 'network' ? 2 + mastery : 0) };
    if (existing) Object.assign(existing, entry);
    else networks.push(entry);
  } else if (mission === 'protect' && city) {
    city.loyalty = Math.min(100, realmCityLoyalty(city) + 18 + rank * 3 + mastery * 2);
    city.agentProtectedThrough = state.round + 1;
    state.agentNetworks = state.agentNetworks?.filter((item) => item.cityId !== city.id || item.faction === faction || item.kind !== 'network');
  } else if (mission === 'influence') {
    const target = city ?? army!;
    const protection = army && realmArmySupport(state, army.id).lawyer ? 10 : 0;
    target.loyalty = Math.max(0, (city ? realmCityLoyalty(city) : realmArmyLoyalty(army!)) - 19 - rank * 3 - mastery * 2 + protection);
    target.agentInfluenceRound = state.round;
    other = city ? city.owner : army?.faction;
  } else if (mission === 'bribe-city' && city) {
    other = city.owner;
    transferRealmCity(state, city, faction, nextRealmId(state, 'bribe'), undefined, 'bribery');
  } else if (mission === 'bribe-army' && army) {
    other = army.faction;
    releaseRealmArmyAgents(state, army);
    releaseHero(state.heroes, army.id, realmFaction(state, other)!.turns);
    army.faction = faction;
    army.commanderId = assignHero(state.heroes, { factionId: faction, profession: 'general', groupId: army.id,
      ownTurn: realmFaction(state, faction)!.turns })?.id ?? '';
    army.movement = 0;
    army.loyalty = 58;
    delete army.agentSabotageTurn;
    delete army.lastApproach;
    delete army.marchPath;
    delete army.marchOrder;
    delete army.dispatch;
  }
  if (typeof other === 'number' && other !== faction) (agent.exposedTo ??= {})[other] = state.round + 1;
  noteRealm(state, 'march', `${REALM_AGENT_MISSIONS[mission].name} · ${city ? PROVINCES.get(city.id)!.name : targetId}.`,
    faction, typeof other === 'number' ? [faction, other] : [faction]);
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
