import { expect, it } from 'vitest';
import { declareWar } from './diplomacy';
import type { Fleet, NavalEndReason } from './naval';
import { actRealm, advanceRealmBot, createRealm } from './realm';
import { chooseRealmBotAction } from './realm-ai';
import { BOT_NAVAL_RETRY_TURNS } from './realm-model';
import type { RealmAction, RealmState } from './realm-model';

function commit(state: RealmState, action: RealmAction): RealmState {
  const updated = actRealm(state, action);
  expect(updated.error).toBeUndefined();
  return updated.state;
}

function visible(state: RealmState, faction: number, others: Fleet[]) {
  state.seen[faction] = others.map(({ id, faction: owner, position }) =>
    ({ id, owner, position, kind: 'fleet', round: state.round, visible: true, strength: 200 }));
}

function contact() {
  const state = createRealm({ player: 1, opponents: [4, 6] });
  const attacker = state.fleets.find(({ faction }) => faction === 6)!;
  const defender = state.fleets.find(({ faction }) => faction === 1)!;
  expect(declareWar(state.diplomacy, 6, 1).ok).toBe(true);
  state.turn = 6;
  state.botActions = 1;
  state.armies = [];
  for (const faction of state.factions) faction.gold = 0;
  attacker.position = [360, 167];
  attacker.movement = 30;
  defender.position = [360, 160];
  visible(state, 6, [defender]);
  return { state, attacker, defender, engage: { type: 'engage-fleet', fleetId: attacker.id, targetId: defender.id } as const };
}

function completed(reason: NavalEndReason = 'timeout') {
  const scene = contact();
  const opened = commit(scene.state, scene.engage);
  const battle = opened.pending;
  if (battle?.kind !== 'naval') throw new Error('Expected dockside naval contact');
  const ready = commit(opened, { type: 'answer-battle', choice: 'auto' });
  const finished = commit(ready, { type: 'apply-naval-battle', result: {
    id: battle.id, winner: 'defender', reason, tick: 3000,
    ships: Object.fromEntries(battle.spec.ships.map(({ id, condition }) => [id, condition])),
  } });
  expect(finished.report).toMatchObject({ kind: 'naval', reason, winner: 1 });
  const state = commit(finished, { type: 'dismiss-report' });
  const attacker = state.fleets.find(({ id }) => id === scene.attacker.id)!;
  const defender = state.fleets.find(({ id }) => id === scene.defender.id)!;
  attacker.position = scene.attacker.position;
  attacker.movement = 30;
  defender.movement = 30;
  for (const hero of state.heroes.heroes) hero.experience = 0;
  visible(state, 6, [defender]);
  visible(state, 1, [attacker]);
  return { state, attacker, defender, engage: scene.engage };
}

it('treats a completed timeout as a saved, temporary pause for the same bot and target', () => {
  const { state, attacker, defender, engage } = completed();
  expect(state.navalTimeouts?.[0]).toMatchObject({ attacker: { id: attacker.id }, defender: { id: defender.id } });
  const saved = JSON.parse(JSON.stringify(state)) as RealmState;
  expect(chooseRealmBotAction(saved)).not.toEqual(engage);
  expect(advanceRealmBot(saved).pending).toBeNull();
  const oldSave = structuredClone(saved);
  delete oldSave.navalTimeouts;
  expect(chooseRealmBotAction(oldSave)).toEqual(engage);
  const faction = saved.factions.find(({ id }) => id === attacker.faction)!;
  faction.turns += BOT_NAVAL_RETRY_TURNS - 1;
  expect(chooseRealmBotAction(saved)).not.toEqual(engage);
  faction.turns++;
  expect(chooseRealmBotAction(saved)).toEqual(engage);
});

it('leaves other targets, a bot counterattack, reinforcements, and manual attack available', () => {
  const { state, attacker, defender, engage } = completed();
  const manual = { ...state, player: attacker.faction };
  expect(commit(manual, engage).pending).toMatchObject({ kind: 'naval', phase: 'choice', attackerId: attacker.id });
  const counter = { ...state, player: 4, turn: defender.faction };
  expect(chooseRealmBotAction(counter)).toEqual({ type: 'engage-fleet', fleetId: defender.id, targetId: attacker.id });
  attacker.ships.push({ ...attacker.ships[0], id: 'reinforcement' });
  expect(chooseRealmBotAction(state)).toEqual(engage);
  attacker.ships.pop();
  const nearby: Fleet = { ...defender, id: 'patrol', position: [364, 162],
    ships: defender.ships.map((ship) => ({ ...ship, id: `patrol-${ship.id}` })) };
  state.fleets.push(nearby);
  visible(state, attacker.faction, [defender, nearby]);
  expect(chooseRealmBotAction(state)).toEqual({ ...engage, targetId: nearby.id });
});

it('does not pause the same contact after an ordinary defender victory', () => {
  const { state, engage } = completed('circle');
  expect(state.navalTimeouts).toBeUndefined();
  expect(chooseRealmBotAction(state)).toEqual(engage);
});
