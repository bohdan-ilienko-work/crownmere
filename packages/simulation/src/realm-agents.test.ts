import { expect, it } from 'vitest';
import { imperialCapitalId, portLandingPoint, waterCost } from './atlas';
import type { Point } from './atlas';
import { declareWar, getDiplomaticPair } from './diplomacy';
import { heroForGroup } from './heroes';
import { actRealm, advanceRealmBot, createRealm, planRealmAgentMarch, realmAgentAttachmentError, realmAgentCounterMission, realmAgentList,
  realmAgentMissionQuote, realmAgentMovement, realmAgentProgress, realmAgentRecruitQuote, realmAgentSkillQuote, realmAgentVoyageQuote,
  realmArmyLoyalty, realmArmySupport, realmCityLoyalty, realmNinjaSpiesOn, REALM_AGENT_RULES } from './realm';
import { realmCityIntel, refreshRealmSight } from './realm-intel';
import { province, realmCanEnter } from './realm-land';
import type { RealmAction, RealmAgent, RealmAgentKind, RealmState } from './realm-model';
import { prepareRealmAgents, realmAgentVisionPoints } from './realm-agents';
import { evictRealmGuests } from './realm-turn';

function commit(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

const town = (state: RealmState, id: string) => state.cities.find((city) => city.id === id)!;
const service = (state: RealmState, kind: RealmAgentKind, faction = 1) => state.agents!.find((agent) => agent.kind === kind && agent.faction === faction)!;
const side = (state: RealmState, id: number) => state.factions.find((faction) => faction.id === id)!;
const fixture = () => createRealm({ player: 1, opponents: [2, 4] });
const armyOf = (state: RealmState, faction = 1) => state.armies.find((army) => army.faction === faction)!;

function nextOwnTurn(state: RealmState) {
  const faction = state.turn;
  do state = commit(state, { type: 'end-turn' }); while (state.turn !== faction);
  return state;
}

function observeForeignHarbor(state: RealmState) {
  const fleet = state.fleets.find(({ faction }) => faction === 1)!;
  const departure = fleet.position;
  fleet.position = province('P05').dock!;
  refreshRealmSight(state);
  fleet.position = departure;
  refreshRealmSight(state);
}

function nextRound(state: RealmState) {
  state.round++;
  state.turnSerial++;
  side(state, state.turn).turns++;
  prepareRealmAgents(state, state.turn);
  refreshRealmSight(state);
}

it('seeds ordinary campaigns, upgrades old saves on turn preparation, and leaves First Bell intact', () => {
  const state = fixture();
  expect(state.agents?.map(({ faction, kind }) => [faction, kind])).toEqual([[1, 'ninja'], [2, 'ninja'], [4, 'ninja']]);
  expect(service(state, 'ninja').movement).toBe(REALM_AGENT_RULES.ninja.movement);
  expect(realmAgentList(state).map(({ faction }) => faction)).toEqual([1]);
  expect(createRealm({ player: 1, tutorial: true }).agents).toBeUndefined();
  delete state.agents;
  expect(realmAgentList(state)).toEqual([]);
  prepareRealmAgents(state, 1);
  expect(service(state, 'ninja').id).toBeDefined();
  const quote = realmAgentRecruitQuote(state, 'P01', 'monk');
  expect(quote).toMatchObject({ error: null, gold: 120 });
  const result = commit(state, { type: 'recruit-agent', cityId: 'P01', kind: 'monk' });
  expect(service(result, 'monk')).toMatchObject({ movement: 0, position: province('P01').gate });
  expect(side(result, 1).gold).toBe(side(state, 1).gold - quote.gold);
  expect(actRealm(result, { type: 'recruit-agent', cityId: 'P01', kind: 'lawyer' }).state).toBe(result);
});

it('marches on real land, stores a targeted ninja network, persists its live intel and then remembers it', () => {
  let state = fixture();
  const ninja = service(state, 'ninja');
  expect(planRealmAgentMarch(state, ninja.id, province('P05').gate).error).toBeTruthy();
  const walk = planRealmAgentMarch(state, ninja.id, province('P02').gate);
  expect(walk.error).toBeNull();
  state = commit(state, { type: 'agent-march', agentId: ninja.id, target: province('P02').gate });
  expect(service(state, 'ninja')).toMatchObject({ position: walk.stop, movement: ninja.movement - walk.movement });

  const destination = province('P05').gate;
  const agent = service(state, 'ninja');
  agent.position = [destination[0] + 12, destination[1]];
  expect(realmCityIntel(state, 1, 'P05').status).toBe('unknown');
  state = commit(state, { type: 'agent-mission', agentId: ninja.id, mission: 'network', targetId: 'P05' });
  expect(realmNinjaSpiesOn(state, 1, 'P05')).toBe(true);
  expect(realmNinjaSpiesOn(state, 4, 'P05')).toBe(false);
  expect(realmCityIntel(state, 1, 'P05')).toMatchObject({ status: 'live', source: 'spy', owner: 2 });
  expect(state.seen[1].some((item) => item.kind === 'army' && item.owner === 2)).toBe(false);
  expect(actRealm(state, { type: 'agent-mission', agentId: ninja.id, mission: 'scout', targetId: 'P05' }).state).toBe(state);

  state = JSON.parse(JSON.stringify(state)) as RealmState;
  service(state, 'ninja').position = province('P01').gate;
  nextRound(state);
  nextRound(state);
  expect(realmCityIntel(state, 1, 'P05')).toMatchObject({ status: 'live', source: 'spy' });
  nextRound(state);
  expect(realmNinjaSpiesOn(state, 1, 'P05')).toBe(false);
  expect(realmCityIntel(state, 1, 'P05')).toMatchObject({ status: 'remembered', owner: 2, source: 'spy' });
});

it('allows every kind of agent across a closed frontier without extending the army’s passage or sea travel', () => {
  let state = fixture();
  const foreignTown = town(state, 'P02');
  foreignTown.owner = 2;
  const home = province('P01').gate;
  const destination = province(foreignTown.id).gate;
  expect(realmCanEnter(state, 1, destination)).toBe(false);

  for (const kind of ['ninja', 'monk', 'lawyer'] as const) {
    const agent: RealmAgent = { id: `agent-frontier-${kind}`, kind, faction: 1, position: home, movement: 150, experience: 0 };
    state.agents!.push(agent);
    const plan = planRealmAgentMarch(state, agent.id, destination);
    expect(plan).toMatchObject({ error: null, stop: destination });
    expect(planRealmAgentMarch(state, agent.id, province('P05').gate).error).toBeTruthy();
    state = commit(state, { type: 'agent-march', agentId: agent.id, target: destination });
    expect(state.agents!.find(({ id }) => id === agent.id)?.position).toEqual(destination);
  }

  const lawyer = service(state, 'lawyer');
  lawyer.armyId = 'army-removed-by-old-save';
  state = JSON.parse(JSON.stringify(state)) as RealmState;
  evictRealmGuests(state);
  prepareRealmAgents(state, 1);
  expect(service(state, 'lawyer')).toMatchObject({ position: destination, movement: REALM_AGENT_RULES.lawyer.movement });
  expect(service(state, 'lawyer').armyId).toBeUndefined();
  expect(state.passages?.some(({ armyId }) => armyId === lawyer.id)).toBeFalsy();
});

it.each(['ninja', 'lawyer', 'monk'] as const)('handles the %s counter-agent action on a detected army escort', (kind) => {
  const state = fixture();
  const gate = province('P01').gate;
  const actor: RealmAgent = { id: `agent-counter-${kind}`, faction: 1, kind, position: gate, movement: 100, experience: 6 };
  state.agents!.push(actor);
  const target = service(state, 'ninja', 2);
  target.experience = 6;
  const army = armyOf(state, 2);
  target.armyId = army.id;
  army.position = gate;
  state.agentNetworks = [{ agentId: target.id, faction: 2, cityId: 'P01', kind: 'network', throughRound: state.round + 2 }];
  side(state, 1).gold = 600;
  const action = { type: 'agent-mission', agentId: actor.id, mission: realmAgentCounterMission(kind), targetId: target.id } as const;
  expect(realmAgentMissionQuote(state, actor.id, action.mission, target.id)).toMatchObject({ error: expect.any(String) });
  expect(realmAgentMissionQuote(state, actor.id, action.mission, target.id).chance).toBeUndefined();
  target.exposedTo = { 1: state.round };
  const base = realmAgentMissionQuote(state, actor.id, action.mission, target.id).chance!;
  expect(base).toBeGreaterThan(0);
  target.experience = 3;
  expect(realmAgentMissionQuote(state, actor.id, action.mission, target.id).chance).toBeGreaterThan(base);
  target.experience = 6;
  target.skills = { evasion: 1, mobility: 1 };
  expect(realmAgentMissionQuote(state, actor.id, action.mission, target.id).chance).toBeLessThan(base);
  actor.skills = { operations: 2 };
  const quote = realmAgentMissionQuote(state, actor.id, action.mission, target.id);
  expect(quote.chance).toBeGreaterThan(base);

  let success: RealmState | undefined;
  let winningSeed = 0;
  let failure: RealmState | undefined;
  for (let seed = 0; seed < 100 && (!success || !failure); seed++) {
    state.eventSeed = seed;
    const result = commit(state, action);
    const after = result.agents!.find(({ id }) => id === target.id);
    if (!after?.armyId && !success) { success = result; winningSeed = seed; }
    else if (after?.armyId) failure ??= result;
  }
  expect(success).toBeDefined();
  expect(failure).toBeDefined();
  state.eventSeed = winningSeed;
  const replay = commit(JSON.parse(JSON.stringify(state)) as RealmState, action);
  expect(replay).toEqual(success);
  expect(side(replay, 1).gold).toBe(side(state, 1).gold - quote.gold);
  expect(side(failure!, 1).gold).toBe(side(state, 1).gold - quote.gold);
  for (const outcome of [replay, failure!]) {
    expect(outcome.log.at(-1)).toMatchObject({ visibleTo: [1, 2], details: expect.stringMatching(/ниндзя.*Карпы/) });
  }
  expect(failure!.agents!.find(({ id }) => id === actor.id)?.exposedTo?.[2]).toBeGreaterThanOrEqual(state.round);
  expect(failure!.agents!.find(({ id }) => id === target.id)?.armyId).toBe(army.id);
  expect(replay.agentNetworks?.find(({ agentId }) => agentId === target.id)).toBeUndefined();
  expect(realmArmySupport(replay, army.id).ninja).toBe(false);
  expect(actRealm(replay, action).state).toBe(replay);

  const after = replay.agents!.find(({ id }) => id === target.id);
  if (kind === 'ninja') expect(after).toBeUndefined();
  else if (kind === 'lawyer') expect(after).toMatchObject({ faction: 2, detainedBy: 1, releaseTurn: side(state, 2).turns + 2, movement: 0, position: gate });
  else expect(after).toMatchObject({ faction: 1, movement: 0, position: gate, experience: 6, skills: target.skills });
});

it('lets the player spend rank points on existing mission bonuses and future movement after loading a legacy agent', () => {
  let state = fixture();
  const ninja = service(state, 'ninja');
  ninja.experience = 3;
  expect(realmAgentProgress(JSON.parse(JSON.stringify(ninja)) as RealmAgent)).toEqual({ rank: 2, experience: 3,
    skills: { operations: 0, evasion: 0, mobility: 0 }, available: 1, nextExperience: 6 });
  state = commit(state, { type: 'learn-agent-skill', agentId: ninja.id, skill: 'mobility' });
  expect(realmAgentSkillQuote(state, ninja.id, 'operations').error).toBeTruthy();
  expect(service(state, 'ninja').movement).toBe(REALM_AGENT_RULES.ninja.movement);
  state = JSON.parse(JSON.stringify(state)) as RealmState;
  nextRound(state);
  expect(service(state, 'ninja').movement).toBe(REALM_AGENT_RULES.ninja.movement + 8);
  expect(realmAgentMovement(service(state, 'ninja'))).toBe(service(state, 'ninja').movement);

  service(state, 'ninja').experience = 6;
  state = commit(state, { type: 'learn-agent-skill', agentId: ninja.id, skill: 'operations' });
  service(state, 'ninja').position = province('P03').gate;
  state = commit(state, { type: 'agent-mission', agentId: ninja.id, mission: 'network', targetId: 'P03' });
  expect(state.agentNetworks?.find(({ agentId }) => agentId === ninja.id)?.throughRound).toBe(state.round + 3);
  expect(realmAgentProgress(service(state, 'ninja'))).toMatchObject({ rank: 3, available: 0, nextExperience: null });
});

it('spends skill points and then chooses a counter-agent mission through the ordinary bot entry point', () => {
  const state = fixture();
  state.player = 2;
  state.round = 3;
  state.botActions = 3;
  state.firstOrder = true;
  side(state, 1).gold = 450;
  for (const group of [...state.armies, ...state.fleets]) group.movement = 0;
  for (const city of state.cities) city.servicesBlocked = true;
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  const actor = service(state, 'ninja');
  actor.experience = 3;
  service(state, 'ninja', 2).position = actor.position;
  const trained = advanceRealmBot(state);
  expect(service(trained, 'ninja').skills).toMatchObject({ operations: 1 });
  const acted = advanceRealmBot(trained);
  expect(service(acted, 'ninja').missionTurn).toBe(state.turnSerial);
  expect(side(acted, 1).gold).toBe(side(state, 1).gold - 45);
  expect(acted.diplomacy.memories.some(({ id }) => id.startsWith('eliminate-agent/'))).toBe(true);
});

it('requires low loyalty and fresh intel, prevents buying the Palace, and transfers a real neutral city', () => {
  let state = commit(fixture(), { type: 'recruit-agent', cityId: 'P01', kind: 'monk' });
  nextRound(state);
  state = commit(state, { type: 'recruit-agent', cityId: 'P01', kind: 'lawyer' });
  nextRound(state);
  side(state, 1).gold = 600;
  const monkId = service(state, 'monk').id;
  const lawyerId = service(state, 'lawyer').id;
  const cityId = 'P03';
  service(state, 'monk').position = province(cityId).gate;
  service(state, 'lawyer').position = province(cityId).gate;
  const bribe = { type: 'agent-mission', agentId: lawyerId, mission: 'bribe-city', targetId: cityId } as const;
  expect(realmAgentMissionQuote(state, lawyerId, 'bribe-city', cityId)).toMatchObject({ loyalty: 58, threshold: 28 });
  expect(actRealm(state, bribe).state).toBe(state);
  const influence = { type: 'agent-mission', agentId: monkId, mission: 'influence', targetId: cityId } as const;
  state = commit(state, influence);
  expect(realmCityLoyalty(town(state, cityId))).toBe(36);
  expect(actRealm(state, influence).state).toBe(state);
  nextRound(state);
  state = commit(state, influence);
  expect(realmCityLoyalty(town(state, cityId))).toBe(14);

  service(state, 'lawyer').position = province(imperialCapitalId).gate;
  expect(realmAgentMissionQuote(state, lawyerId, 'bribe-city', imperialCapitalId).error).toMatch(/Двор/);
  service(state, 'lawyer').position = province(cityId).gate;

  const price = realmAgentMissionQuote(state, lawyerId, 'bribe-city', cityId).gold;
  const purchased = commit(state, bribe);
  expect(side(purchased, 1).gold).toBe(side(state, 1).gold - price);
  expect(town(purchased, cityId)).toMatchObject({ owner: 1, armyId: null, servicesBlocked: true });
  expect(purchased.armies).toEqual(state.armies);
  expect(town(state, cityId).owner).toBeNull();
});

it('strengthens loyalty, detects an infiltrator on home ground and releases it after detention', () => {
  let state = commit(fixture(), { type: 'recruit-agent', cityId: 'P01', kind: 'monk' });
  nextRound(state);
  state = commit(state, { type: 'recruit-agent', cityId: 'P01', kind: 'lawyer' });
  nextRound(state);
  side(state, 1).gold = 650;
  const old = service(state, 'ninja', 2);
  old.position = province('P01').gate;
  const infiltrated = { agentId: old.id, faction: 2, cityId: 'P01', kind: 'network' as const, throughRound: state.round + 2 };
  state.agentNetworks = [infiltrated];
  town(state, 'P01').loyalty = 30;
  expect(realmAgentList(state, 1)).toContainEqual(old);
  const arrest = { type: 'agent-mission', agentId: service(state, 'lawyer').id, mission: 'arrest', targetId: old.id } as const;
  state = commit(state, arrest);
  expect(service(state, 'ninja', 2)).toMatchObject({ id: old.id, detainedBy: 1, movement: 0 });
  expect(realmNinjaSpiesOn(state, 2, 'P01')).toBe(false);
  expect(realmAgentList(state, 1).some(({ id }) => id === old.id)).toBe(false);

  state.agentNetworks = [{ ...infiltrated, cityId: 'P01' }];
  const protect = { type: 'agent-mission', agentId: service(state, 'monk').id, mission: 'protect', targetId: 'P01' } as const;
  state = commit(state, protect);
  expect(realmCityLoyalty(town(state, 'P01'))).toBe(51);
  expect(realmNinjaSpiesOn(state, 2, 'P01')).toBe(false);
  side(state, 2).turns++;
  prepareRealmAgents(state, 2);
  expect(service(state, 'ninja', 2).detainedBy).toBe(1);
  side(state, 2).turns++;
  prepareRealmAgents(state, 2);
  const released = service(state, 'ninja', 2);
  expect(released).toMatchObject({ id: old.id, movement: 95 });
  expect(state.cities.filter(({ owner }) => owner === 2).map(({ id }) => province(id).gate)).toContainEqual(released.position);
  expect(service(state, 'ninja', 2).detainedBy).toBeUndefined();
});

it('only bribes a visible low-loyalty field army and preserves its roster, id, and commander assignments', () => {
  let state = commit(fixture(), { type: 'recruit-agent', cityId: 'P01', kind: 'lawyer' });
  nextRound(state);
  side(state, 1).gold = 600;
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  const target = state.armies.find(({ faction }) => faction === 2)!;
  town(state, target.cityId!).armyId = null;
  target.cityId = null;
  target.loyalty = 18;
  const oldCommander = target.commanderId;
  const escort = service(state, 'ninja', 2);
  const move = { type: 'agent-mission', agentId: service(state, 'lawyer').id, mission: 'bribe-army', targetId: target.id } as const;
  expect(actRealm(state, move).state).toBe(state);
  target.position = province('P02').gate;
  escort.armyId = target.id;
  escort.position = target.position;
  escort.movement = 0;
  service(state, 'lawyer').position = target.position;
  refreshRealmSight(state);
  const result = commit(state, move);
  const transferred = result.armies.find(({ id }) => id === target.id)!;
  expect(transferred).toMatchObject({ id: target.id, faction: 1, units: target.units, movement: 0 });
  expect(realmArmyLoyalty(transferred)).toBe(58);
  expect(heroForGroup(result.heroes, target.id)).toMatchObject({ factionId: 1, id: transferred.commanderId });
  expect(result.heroes.heroes.find(({ id }) => id === oldCommander)?.groupId).toBeNull();
  expect(service(result, 'ninja', 2)).toMatchObject({ position: target.position, movement: 0 });
  expect(service(result, 'ninja', 2).armyId).toBeUndefined();
  expect(realmArmySupport(result, target.id).ninja).toBe(false);
});

it('makes passage voyages transactional and removes embarked agent sight until arrival', () => {
  let state = fixture();
  const ninja = service(state, 'ninja');
  const trip = { type: 'agent-voyage', agentId: ninja.id, fromPortId: 'P01', toPortId: 'P05' } as const;
  expect(actRealm(state, trip).state).toBe(state);
  getDiplomaticPair(state.diplomacy, 1, 2)!.treaties.push({ kind: 'passage', signedRound: state.round });
  expect(realmAgentVoyageQuote(state, ninja.id, 'P01', 'P05').error).toBeTruthy();
  observeForeignHarbor(state);
  const quote = realmAgentVoyageQuote(state, ninja.id, 'P01', 'P05');
  expect(quote.error).toBeNull();
  expect(quote.turns).toBeGreaterThan(0);
  expect(quote.route?.points.at(-1)).toEqual(province('P05').dock);
  state = commit(state, trip);
  expect(service(state, 'ninja')).toMatchObject({ id: ninja.id, movement: 0, transit: { remainingTurns: quote.turns } });
  expect(realmAgentList(state, 2).some(({ id }) => id === ninja.id)).toBe(false);
  expect(actRealm(state, { type: 'agent-mission', agentId: ninja.id, mission: 'scout', targetId: 'P01' }).state).toBe(state);
  state = JSON.parse(JSON.stringify(state)) as RealmState;
  for (let turn = 0; turn < quote.turns!; turn++) nextRound(state);
  expect(service(state, 'ninja')).toMatchObject({ id: ninja.id, position: portLandingPoint(province('P05')), movement: 95 });
  expect(service(state, 'ninja').transit).toBeUndefined();
});

it('keeps hidden naval restrictions out of a voyage quote and rejects the actual booking without spending gold', () => {
  const state = fixture();
  const ninja = service(state, 'ninja');
  getDiplomaticPair(state.diplomacy, 1, 2)!.treaties.push({ kind: 'passage', signedRound: state.round });
  expect(declareWar(state.diplomacy, 1, 4).ok).toBe(true);
  observeForeignHarbor(state);
  const trip = { type: 'agent-voyage', agentId: ninja.id, fromPortId: 'P01', toPortId: 'P05' } as const;
  const quote = () => realmAgentVoyageQuote(state, ninja.id, trip.fromPortId, trip.toPortId);
  const unrestricted = quote();
  town(state, 'P05').owner = 4;
  refreshRealmSight(state);
  expect(realmCityIntel(state, 1, 'P05')).toMatchObject({ status: 'remembered', owner: 2 });
  expect(quote()).toEqual(unrestricted);
  expect(actRealm(state, trip).state).toBe(state);
  town(state, 'P05').owner = 2;
  const dock = unrestricted.route!.points.at(-1)!;
  const approach = unrestricted.route!.points.at(-2)!;
  const distance = Math.hypot(dock[0] - approach[0], dock[1] - approach[1]);
  expect(distance).toBeGreaterThan(5);
  const fromDock = (steps: number): Point => [dock[0] + (approach[0] - dock[0]) * steps / distance,
    dock[1] + (approach[1] - dock[1]) * steps / distance];
  const fleet = state.fleets.find(({ faction }) => faction === 4)!;
  fleet.position = fromDock(5);
  expect(Number.isFinite(waterCost(fleet.position))).toBe(true);
  refreshRealmSight(state);
  expect(state.seen[1].some(({ id, visible }) => id === fleet.id && visible)).toBe(false);
  expect(quote()).toEqual(unrestricted);
  const treasury = side(state, 1).gold;
  const blocked = actRealm(state, trip);
  expect(blocked).toMatchObject({ error: 'Нет доступного сообщения между этими портами.' });
  expect(blocked.state).toBe(state);
  expect(side(blocked.state, 1).gold).toBe(treasury);
  expect(service(blocked.state, 'ninja').transit).toBeUndefined();

  state.blockades.push({ portId: 'P05', fleetId: fleet.id });
  town(state, 'P05').marineBlocked = true;
  expect(quote()).toEqual(unrestricted);
  state.fleets.find(({ faction }) => faction === 1)!.position = fromDock(Math.min(20, distance));
  refreshRealmSight(state);
  expect(state.seen[1].some(({ id, visible }) => id === fleet.id && visible)).toBe(true);
  expect(quote().error).toBe(blocked.error);
});

it('lets a bot scout and spend its agent order through the ordinary bot entry point', () => {
  const state = fixture();
  state.player = 2;
  state.round = 3;
  state.botActions = 3;
  state.firstOrder = true;
  side(state, 1).gold = 35;
  for (const group of [...state.armies, ...state.fleets]) group.movement = 0;
  const ninja = service(state, 'ninja');
  ninja.position = province('P03').gate;
  refreshRealmSight(state);
  const next = advanceRealmBot(state);
  expect(next.turn).toBe(1);
  expect(next.botGroups[ninja.id]).toBe(1);
  expect(next.agentNetworks).toContainEqual({ agentId: ninja.id, faction: 1, cityId: 'P03', kind: 'scout', throughRound: 3 });
  expect(side(next, 1).gold).toBe(side(state, 1).gold);
});

it('lets a nearby agent march with an army, without independent vision or orders, and detach in place', () => {
  let state = fixture();
  const agentId = service(state, 'ninja').id;
  const armyId = armyOf(state).id;
  const attach = { type: 'attach-agent', agentId, armyId } as const;
  const detach = { type: 'detach-agent', agentId } as const;
  expect(realmAgentAttachmentError(state, agentId, armyOf(state, 2).id)).toBeTruthy();
  service(state, 'ninja').position = province('P02').gate;
  expect(actRealm(state, attach).state).toBe(state);
  service(state, 'ninja').position = armyOf(state).position;

  state = commit(state, attach);
  expect(service(state, 'ninja')).toMatchObject({ armyId, movement: 0, position: armyOf(state).position });
  expect(realmArmySupport(state, armyId)).toEqual({ ninja: true, monk: false, lawyer: false, morale: 0 });
  expect(armyOf(state).movement).toBe(100);
  expect(realmAgentVisionPoints(state, 1)).toEqual([]);
  expect(realmAgentList(state, 2).some(({ id }) => id === agentId)).toBe(false);
  expect(actRealm(state, { type: 'agent-march', agentId, target: province('P02').gate }).state).toBe(state);
  expect(actRealm(state, { type: 'agent-mission', agentId, mission: 'scout', targetId: 'P03' }).state).toBe(state);
  expect(actRealm(state, { type: 'agent-voyage', agentId, fromPortId: 'P01', toPortId: 'P05' }).state).toBe(state);

  state = nextOwnTurn(JSON.parse(JSON.stringify(state)));
  expect(armyOf(state).movement).toBe(110);
  expect(service(state, 'ninja').movement).toBe(0);
  state = commit(state, { type: 'march', armyId, target: province('P02').gate });
  expect(service(state, 'ninja').position).toEqual(armyOf(state).position);
  expect(service(state, 'ninja').position).not.toEqual(province('P01').gate);
  state = commit(state, detach);
  expect(service(state, 'ninja').armyId).toBeUndefined();
  expect(service(state, 'ninja')).toMatchObject({ movement: 0, position: armyOf(state).position });
  expect(realmAgentVisionPoints(state, 1)).toEqual([{ position: armyOf(state).position, range: 10 }]);
  state = nextOwnTurn(state);
  expect(armyOf(state).movement).toBe(100);
  expect(service(state, 'ninja').movement).toBe(REALM_AGENT_RULES.ninja.movement);
});

it('keeps agents aboard with their army through sailing and landing, and disables support while held', () => {
  let state = fixture();
  const { id: armyId } = armyOf(state);
  const { id: agentId } = service(state, 'ninja');
  const fleetId = state.fleets.find(({ faction }) => faction === 1)!.id;
  state = commit(state, { type: 'attach-agent', agentId, armyId });
  const reserved = structuredClone(state);
  armyOf(reserved).held = true;
  expect(realmArmySupport(reserved, armyId).ninja).toBe(false);
  expect(actRealm(reserved, { type: 'detach-agent', agentId }).state).toBe(reserved);
  expect(realmAgentVisionPoints(reserved, 1)).toEqual([]);
  const returned = nextOwnTurn(reserved);
  expect(armyOf(returned).held).toBeUndefined();
  expect(armyOf(returned).movement).toBe(110);
  expect(service(returned, 'ninja')).toMatchObject({ armyId, position: armyOf(returned).position });

  state = commit(state, { type: 'embark', armyId, fleetId, portId: 'P01' });
  expect(realmArmySupport(state, armyId).ninja).toBe(false);
  expect(actRealm(state, { type: 'detach-agent', agentId }).state).toBe(state);
  expect(realmAgentVisionPoints(state, 1)).toEqual([]);
  state = commit(state, { type: 'fleet-march', fleetId, target: [360, 200] });
  const carrier = state.fleets.find(({ id }) => id === fleetId)!;
  expect(service(state, 'ninja')).toMatchObject({ armyId, position: carrier.position });
  expect(carrier.position).not.toEqual(province('P01').dock);
  const shipwreck = structuredClone(state);
  shipwreck.fleets = shipwreck.fleets.filter(({ id }) => id !== fleetId);
  const lost = commit(shipwreck, { type: 'end-turn' });
  expect(lost.armies.some(({ id }) => id === armyId)).toBe(false);
  expect(lost.agents?.some(({ id }) => id === agentId)).toBe(false);

  state = nextOwnTurn(state);
  state = commit(state, { type: 'fleet-march', fleetId, target: province('P01').dock! });
  state = commit(state, { type: 'disembark', armyId, fleetId, portId: 'P01' });
  expect(service(state, 'ninja')).toMatchObject({ armyId, position: armyOf(state).position, movement: 0 });
  expect(realmArmySupport(state, armyId).ninja).toBe(true);
});

it('keeps the escort with its army during a split and follows a full regroup without duplicating support', () => {
  let state = commit(fixture(), { type: 'recruit-agent', cityId: 'P01', kind: 'monk' });
  const agentId = service(state, 'monk').id;
  const army = armyOf(state);
  state = commit(state, { type: 'attach-agent', agentId, armyId: army.id });
  expect(realmArmySupport(state, army.id)).toMatchObject({ monk: true, morale: 6 });
  state = commit(state, { type: 'transfer', armyId: army.id, unitIds: [army.units.at(-1)!.id] });
  const newArmy = state.armies.find(({ faction, id }) => faction === 1 && id !== army.id)!;
  expect(service(state, 'monk').armyId).toBe(army.id);
  expect(realmArmySupport(state, newArmy.id).monk).toBe(false);
  state = commit(state, { type: 'transfer', armyId: army.id, unitIds: army.units.slice(0, -1).map(({ id }) => id), targetArmyId: newArmy.id });
  expect(state.armies.some(({ id }) => id === army.id)).toBe(false);
  expect(service(state, 'monk')).toMatchObject({ armyId: newArmy.id, position: newArmy.position });
  expect(realmArmySupport(state, newArmy.id)).toMatchObject({ monk: true, morale: 6 });
  const another = { ...service(state, 'monk'), id: 'another-monk' };
  delete another.armyId;
  state.agents!.push(another);
  expect(actRealm(state, { type: 'attach-agent', agentId: another.id, armyId: newArmy.id }).state).toBe(state);
  state = commit(state, { type: 'disband', unitIds: army.units.map(({ id }) => id) });
  expect(service(state, 'monk').armyId).toBeUndefined();
  expect(service(state, 'monk')).toMatchObject({ position: newArmy.position, movement: 0 });
});

it('lets an escort lawyer reduce hostile sabotage without exposing protection in the quote', () => {
  const state = fixture();
  const ninja = service(state, 'ninja');
  const target = armyOf(state, 2);
  const action = { type: 'agent-mission', agentId: ninja.id, mission: 'sabotage-army', targetId: target.id } as const;
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  expect(actRealm(state, action).state).toBe(state);
  town(state, target.cityId!).armyId = null;
  target.cityId = null;
  ninja.position = target.position = province('P02').gate;
  refreshRealmSight(state);
  expect(realmAgentMissionQuote(state, ninja.id, action.mission, target.id).error).toBeNull();
  let blocked: RealmState | undefined;
  let successful: RealmState | undefined;
  for (let turn = 1; turn <= 20; turn++) {
    state.turnSerial = turn;
    const guarded = structuredClone(state);
    guarded.agents!.push({ id: 'defender-lawyer', kind: 'lawyer', faction: 2, position: target.position, movement: 0, experience: 0, armyId: target.id });
    expect(realmAgentMissionQuote(guarded, ninja.id, action.mission, target.id)).toEqual(realmAgentMissionQuote(state, ninja.id, action.mission, target.id));
    const unguardedAttempt = commit(state, action);
    const guardedAttempt = commit(guarded, action);
    const sabotagedTurn = armyOf(unguardedAttempt, 2).agentSabotageTurn;
    if (sabotagedTurn === undefined) expect(armyOf(guardedAttempt, 2).agentSabotageTurn).toBeUndefined();
    else if (armyOf(guardedAttempt, 2).agentSabotageTurn === undefined) {
      blocked = guardedAttempt;
      successful = unguardedAttempt;
      break;
    }
  }
  expect(successful).toBeDefined();
  expect(blocked!.log.at(-1)?.text).toContain('сорвалась');
  expect(successful!.log.at(-1)?.text).toContain('задержит');
  expect(service(blocked!, 'ninja').movement).toBe(ninja.movement - 20);
  expect(side(blocked!, 1).gold).toBe(side(state, 1).gold - 25);
  expect(actRealm(blocked!, action).state).toBe(blocked);
  const unguardedTurn = commit(successful!, { type: 'end-turn' });
  const guardedTurn = commit(blocked!, { type: 'end-turn' });
  expect(unguardedTurn.turn).toBe(2);
  expect(armyOf(unguardedTurn, 2).movement).toBe(80);
  expect(armyOf(unguardedTurn, 2).agentSabotageTurn).toBeUndefined();
  expect(armyOf(guardedTurn, 2).movement).toBe(100);
});
