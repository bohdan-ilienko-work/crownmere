import { expect, it } from 'vitest';
import { imperialCapitalId, portLandingPoint, waterCost } from './atlas';
import type { Point } from './atlas';
import { declareWar, getDiplomaticPair } from './diplomacy';
import { heroForGroup } from './heroes';
import { actRealm, advanceRealmBot, createRealm, planRealmAgentMarch, realmAgentList, realmAgentMissionQuote, realmAgentRecruitQuote, realmAgentVoyageQuote,
  realmArmyLoyalty, realmCityLoyalty, realmNinjaSpiesOn, REALM_AGENT_RULES } from './realm';
import { realmCityIntel, refreshRealmSight } from './realm-intel';
import { province } from './realm-land';
import type { RealmAction, RealmAgentKind, RealmState } from './realm-model';
import { prepareRealmAgents } from './realm-agents';

function commit(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

const town = (state: RealmState, id: string) => state.cities.find((city) => city.id === id)!;
const service = (state: RealmState, kind: RealmAgentKind, faction = 1) => state.agents!.find((agent) => agent.kind === kind && agent.faction === faction)!;
const side = (state: RealmState, id: number) => state.factions.find((faction) => faction.id === id)!;
const fixture = () => createRealm({ player: 1, opponents: [2, 4] });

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
  agent.position = [destination[0] - 12, destination[1]];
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
  const move = { type: 'agent-mission', agentId: service(state, 'lawyer').id, mission: 'bribe-army', targetId: target.id } as const;
  expect(actRealm(state, move).state).toBe(state);
  target.position = province('P02').gate;
  service(state, 'lawyer').position = target.position;
  refreshRealmSight(state);
  const result = commit(state, move);
  const transferred = result.armies.find(({ id }) => id === target.id)!;
  expect(transferred).toMatchObject({ id: target.id, faction: 1, units: target.units, movement: 0 });
  expect(realmArmyLoyalty(transferred)).toBe(58);
  expect(heroForGroup(result.heroes, target.id)).toMatchObject({ factionId: 1, id: transferred.commanderId });
  expect(result.heroes.heroes.find(({ id }) => id === oldCommander)?.groupId).toBeNull();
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
