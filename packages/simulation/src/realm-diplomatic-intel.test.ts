import { expect, it } from 'vitest';
import { advanceDiplomacy, declareWar, getDiplomaticPair } from './diplomacy';
import { chooseRealmAgentOrder, realmAgentDiplomaticMission, realmAgentMissionQuote } from './realm-agents';
import { realmDiplomaticIntel, realmDiplomaticLeads, realmDiplomaticOperationResults } from './realm-diplomatic-intel';
import { realmHostageCandidates } from './realm-dynasty';
import { realmFactionIdentity } from './realm-faction-identity';
import { realmVisibleLog, refreshRealmSight } from './realm-intel';
import { province } from './realm-land';
import type { RealmAction, RealmAgentKind, RealmState } from './realm-model';
import { actRealm, advanceRealmBot, createRealm } from './realm';

const site = realmFactionIdentity(4)!.capital;
const gate = province(site).gate;
const observer = 1;
const host = 4;
const sender = 2;

function commit(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function scenario(network: 'scout' | 'network' | null = null) {
  let state = createRealm({ player: 1, opponents: [2, 3, 4] });
  const ninja = state.agents!.find(({ faction }) => faction === observer)!;
  ninja.position = gate;
  refreshRealmSight(state);
  if (network) state = commit(state, { type: 'agent-mission', agentId: ninja.id, mission: network, targetId: site });
  state.turn = sender;
  state.player = host;
  const hostage = realmHostageCandidates(state, sender)[0];
  state = commit(state, { type: 'negotiate', target: host, terms: [
    { kind: 'treaty', treaty: 'trade', duration: 7 },
    { kind: 'treaty', treaty: 'passage', duration: 4, grantor: host },
    { kind: 'tribute', from: sender, to: host, gold: 31, turns: 4 },
    { kind: 'hostage', from: sender, to: host, characterId: hostage.id, turns: 4 },
  ] });
  const offerId = state.diplomacy.negotiation!.id;
  const before = state;
  state = commit(state, { type: 'answer-negotiation', id: offerId, response: { kind: 'accept' } });
  state.player = observer;
  state.turn = observer;
  state.turnSerial++;
  return { before, state, ninja, hostage };
}

function leadId(state: RealmState) {
  return realmDiplomaticLeads(state)[0].id;
}

function operator(state: RealmState, kind: RealmAgentKind, targetId: string) {
  const agentId = `operative-${kind}`;
  state.agents!.push({ id: agentId, kind, faction: observer, position: gate, movement: 75, experience: 0 });
  return { type: 'agent-mission', mission: realmAgentDiplomaticMission(kind), targetId, agentId } as const;
}

it('keeps foreign relations unknown during negotiation, on sight, and in legacy saves, and uses the original venue for later networks', () => {
  const { before, state, ninja } = scenario('scout');
  expect(realmDiplomaticLeads(before, observer)).toEqual([]);
  expect(realmDiplomaticLeads(state)).toEqual([]);
  expect(realmDiplomaticIntel(state, observer, sender, host)).toBeUndefined();
  expect(realmDiplomaticIntel(state, sender, sender, host)).toMatchObject({ source: 'direct', quality: 'full',
    pair: { treaties: expect.arrayContaining([expect.objectContaining({ kind: 'trade' })]) } });
  const legacy: RealmState = JSON.parse(JSON.stringify(state));
  delete legacy.diplomaticIntel;
  const withNetwork = commit(legacy, { type: 'agent-mission', mission: 'network', agentId: ninja.id, targetId: site });
  expect(realmDiplomaticLeads(withNetwork)).toEqual([]);

  const newNetwork = commit(state, { type: 'agent-mission', mission: 'network', agentId: ninja.id, targetId: site });
  expect(realmDiplomaticLeads(newNetwork)).toEqual([expect.objectContaining({ cityId: site, parties: [sender, host], observedRound: state.round })]);
  expect(realmDiplomaticLeads(newNetwork, sender)).toEqual([]);
  expect(realmDiplomaticLeads(newNetwork, 3)).toEqual([]);
  expect(realmDiplomaticIntel(newNetwork, observer, sender, host)).toBeUndefined();
  expect(newNetwork.log.at(-1)).toMatchObject({ visibleTo: [observer], provinceId: site });
});

it.each(['ninja', 'lawyer', 'monk'] as const)('quotes and resolves %s diplomatic work in the existing transactional action', (kind) => {
  const { state } = scenario('network');
  const id = leadId(state);
  const action = operator(state, kind, id);
  const actor = state.agents!.find(({ id }) => id === action.agentId)!;
  const quote = () => realmAgentMissionQuote(state, action.agentId, action.mission, id);
  const basic = quote();
  expect(basic).toMatchObject({ error: null, factors: expect.arrayContaining([{ label: 'Local network', value: 9 }]) });
  expect(basic.factors!.reduce((sum, { value }) => sum + value, 0)).toBe(basic.chance);
  expect(basic.fullChance).toBeLessThan(basic.chance!);
  const reserve = actor.position;
  actor.position = province('P01').gate;
  expect(quote().error).toBeTruthy();
  expect(quote().chance).toBeUndefined();
  actor.position = reserve;
  actor.experience = 3;
  actor.skills = { operations: 1 };
  expect(quote().chance).toBeGreaterThan(basic.chance!);
  actor.experience = 0;
  delete actor.skills;

  const outcomes = new Map<string, { state: RealmState; seed: number }>();
  const desired = kind === 'ninja' ? ['full', 'partial', 'escape', 'death'] : ['full', 'partial', 'failed'];
  for (let seed = 0; seed < 100 && outcomes.size < desired.length; seed++) {
    state.eventSeed = seed;
    const result = commit(state, action);
    const event = realmDiplomaticOperationResults(result)[0];
    expect(event).toMatchObject({ agentId: actor.id, mission: action.mission, leadId: id, cityId: site });
    expect(result.factions.find(({ id }) => id === observer)!.gold).toBe(state.factions.find(({ id }) => id === observer)!.gold - basic.gold);
    expect(realmDiplomaticLeads(result)).toEqual([]);
    expect(realmDiplomaticOperationResults(result, host)).toEqual([]);
    outcomes.set(event.outcome, { state: result, seed });
  }
  expect([...outcomes.keys()].sort()).toEqual(desired.sort());
  const full = outcomes.get('full')!;
  state.eventSeed = full.seed;
  expect(commit(JSON.parse(JSON.stringify(state)), action)).toEqual(full.state);
  expect(actRealm(full.state, action).state).toBe(full.state);
  const partial = realmDiplomaticIntel(outcomes.get('partial')!.state, observer, sender, host)!;
  expect(partial.quality).toBe('partial');
  expect(partial.pair.treaties).toEqual([{ kind: 'trade', signedRound: state.round }]);
  expect(partial.compacts).toEqual([]);
  expect(realmDiplomaticIntel(outcomes.get(kind === 'ninja' ? 'death' : 'failed')!.state, observer, sender, host)).toBeUndefined();
  if (kind === 'ninja') {
    expect(outcomes.get('death')!.state.agents!.some(({ id }) => id === actor.id)).toBe(false);
    expect(outcomes.get('escape')!.state.agents!.find(({ id }) => id === actor.id)?.exposedTo?.[host]).toBe(state.round + 1);
  }
});

it('keeps the acquired full report fixed after the foreign pair starts a new war', () => {
  const { state, hostage } = scenario('network');
  const action = operator(state, 'lawyer', leadId(state));
  let reported: RealmState | undefined;
  for (let seed = 0; seed < 60 && !reported; seed++) {
    state.eventSeed = seed;
    const next = commit(state, action);
    if (realmDiplomaticOperationResults(next)[0].outcome === 'full') reported = next;
  }
  const report = realmDiplomaticIntel(reported!, observer, sender, host)!;
  expect(report).toMatchObject({ source: 'report', quality: 'full', learnedRound: state.round,
    compacts: [expect.objectContaining({ tribute: [expect.objectContaining({ remaining: 3 })], hostages: [3] })],
    payerTurns: { [sender]: expect.any(Number) }, queue: expect.any(Array),
  });
  expect(JSON.stringify(report)).not.toContain(hostage.id);
  expect(JSON.stringify(report)).not.toContain(hostage.name);
  expect(report.history.some(({ kind }) => kind === 'package-accepted')).toBe(true);
  expect(realmDiplomaticIntel(reported!, 3, sender, host)).toBeUndefined();

  reported!.turn = sender;
  reported!.round++;
  advanceDiplomacy(reported!.diplomacy, reported!.round);
  const after = commit(reported!, { type: 'war', target: host, confirmBreach: true });
  expect(getDiplomaticPair(after.diplomacy, sender, host)?.status).toBe('war');
  expect(realmDiplomaticLeads(after)).toHaveLength(1);
  expect(realmDiplomaticIntel(after, observer, sender, host)).toEqual(report);
  expect(realmDiplomaticIntel(after, sender, sender, host)?.pair.status).toBe('war');
});

it('discovers a ratified bot-to-bot agreement through the regular worker turn path, before the player learns its terms', () => {
  let state = createRealm({ player: 1, opponents: [3, 4, 5] });
  const ninja = state.agents!.find(({ faction }) => faction === observer)!;
  ninja.position = gate;
  state.round = 3;
  advanceDiplomacy(state.diplomacy, state.round);
  state = commit(state, { type: 'agent-mission', agentId: ninja.id, mission: 'network', targetId: site });
  expect(declareWar(state.diplomacy, 3, 5).ok).toBe(true);
  expect(declareWar(state.diplomacy, 4, 5).ok).toBe(true);
  for (const [viewer, learned] of [[3, 4], [4, 3]]) {
    const intel = structuredClone(realmDiplomaticIntel(state, learned, learned, 5)!);
    const ledger = state.diplomaticIntel ??= { meetings: [], observers: {} };
    ledger.observers[viewer] = { leads: [], results: [], reports: { [`${learned}/5`]: { order: state.diplomacy.sequence,
      intel: { ...intel, source: 'report' } } } };
  }
  state.turn = 3;
  state.firstOrder = false;
  const next = advanceRealmBot(state);
  expect(getDiplomaticPair(next.diplomacy, 3, 4)?.treaties.some(({ kind }) => kind === 'alliance')).toBe(true);
  expect(realmDiplomaticLeads(next, observer)).toContainEqual(expect.objectContaining({ parties: [3, 4], cityId: site }));
  expect(realmDiplomaticIntel(next, observer, 3, 4)).toBeUndefined();
});

it('gives observers distinct private operation IDs and lets bots investigate only leads from their own networks', () => {
  const { state } = scenario('network');
  const playerLead = leadId(state);
  const bot = state.agents!.find(({ faction }) => faction === 3)!;
  bot.position = gate;
  bot.movement = 95;
  state.turn = 3;
  state.round = 2;
  state.turnSerial++;
  advanceDiplomacy(state.diplomacy, state.round);
  expect(chooseRealmAgentOrder(state, true)).not.toMatchObject({ mission: 'interrogate-diplomat' });
  expect(realmAgentMissionQuote(state, bot.id, 'interrogate-diplomat', playerLead).chance).toBeUndefined();
  const prepared = commit(state, { type: 'agent-mission', agentId: bot.id, mission: 'network', targetId: site });
  const botLead = realmDiplomaticLeads(prepared, 3)[0].id;
  expect(botLead).not.toBe(playerLead);
  expect(realmDiplomaticLeads(prepared)[0].id).toBe(playerLead);
  prepared.turnSerial++;
  const operation = chooseRealmAgentOrder(prepared, true);
  expect(operation).toMatchObject({ type: 'agent-mission', mission: 'interrogate-diplomat', targetId: botLead });
  const operated = commit(prepared, operation!);
  const entry = operated.log.at(-1)!;
  expect(entry.visibleTo).toEqual([3]);
  expect(realmVisibleLog(operated, 3)).toContainEqual(entry);
  for (const other of [observer, sender, host]) expect(realmVisibleLog(operated, other)).not.toContainEqual(entry);
  expect(realmDiplomaticOperationResults(operated, 3)[0].id).toBe(`${botLead}/${bot.id}`);
  expect(realmDiplomaticOperationResults(operated, observer)).toEqual([]);
  expect(realmDiplomaticIntel(operated, observer, sender, host)).toBeUndefined();
});
