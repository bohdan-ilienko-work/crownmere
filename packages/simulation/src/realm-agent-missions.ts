import { imperialCapitalId, landCost } from './atlas';
import { recordDiplomaticMemory } from './diplomacy';
import { assignHero, releaseHero } from './heroes';
import {
  agentById, agentEscort, agentLandContact, availableAgent, closeAgentNetworks, detachAgent, evasionChance,
  homeCity, isCounterMission, isDiplomaticMission, isSeenArmy, masteryChance, MISSION_RANGE, NOT_READY,
  orders, PROVINCES, REALM_AGENT_MISSIONS, REALM_AGENT_RULES, realmAgentRank, realmAgentVisible,
  realmArmyLoyalty, realmArmySupport, realmCityLoyalty, releaseRealmArmyAgents, skillLevel, UNKNOWN_CITY,
  UNKNOWN_GROUP,
} from './realm-agent-service';
import type { RealmAgentQuote } from './realm-agent-service';
import { transferRealmCity } from './realm-combat';
import { realmDiplomaticOperationTarget, recordRealmDiplomaticOperation } from './realm-diplomatic-intel';
import type { RealmDiplomaticOperationResult } from './realm-diplomatic-intel';
import { realmFactionIdentity } from './realm-faction-identity';
import { realmCityIntel } from './realm-intel';
import { atWar, cityCount, directLegal, realmFaction } from './realm-land';
import type {
  RealmAgent, RealmAgentCounterMission, RealmAgentDiplomaticMission, RealmAgentMission, RealmArmy, RealmState,
} from './realm-model';
import { nextRealmId, noteRealm } from './realm-turn';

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

export function resolveDiplomaticMission(state: RealmState, agent: RealmAgent, mission: RealmAgentDiplomaticMission, leadId: string, quote: RealmAgentQuote) {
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

export function resolveCounterMission(state: RealmState, agent: RealmAgent, suspect: RealmAgent, mission: RealmAgentCounterMission, chance: number) {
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

export function applyMission(state: RealmState, agent: RealmAgent, mission: RealmAgentMission, targetId: string): void {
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
