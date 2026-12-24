import type { RealmState } from './realm-model';
import { province } from './realm-land';
import { realmCityIntel, refreshRealmSight } from './realm-intel';
import { expect, it } from 'vitest';
import { armyOf, commit, fixture, nextOwnTurn, nextRound, service, side, town } from './realm-agent-test-fixtures';
import {
  actRealm, REALM_AGENT_RULES, realmAgentAttachmentError, realmAgentList, realmAgentMissionQuote,
  realmAgentVoyageQuote, realmArmySupport,
} from './realm';
import { declareWar, getDiplomaticPair } from './diplomacy';
import { portLandingPoint, waterCost } from './atlas';
import type { Point } from './atlas';
import { realmAgentVisionPoints } from './realm-agents';

function observeForeignHarbor(state: RealmState) {
  const fleet = state.fleets.find(({ faction }) => faction === 1)!;
  const departure = fleet.position;
  fleet.position = province('P05').dock!;
  refreshRealmSight(state);
  fleet.position = departure;
  refreshRealmSight(state);
}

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
  expect(blocked).toMatchObject({ error: 'No connection is available between these ports.' });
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
  expect(blocked!.log.at(-1)?.text).toContain('failed');
  expect(successful!.log.at(-1)?.text).toContain('delay');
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
