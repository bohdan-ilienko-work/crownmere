import type { RealmAction, RealmAgentKind, RealmState } from './realm-model';
import { actRealm, createRealm } from './realm';
import { expect } from 'vitest';
import { prepareRealmAgents } from './realm-agents';
import { refreshRealmSight } from './realm-intel';

export function commit(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

export const town = (state: RealmState, id: string) => state.cities.find((city) => city.id === id)!;

export const service = (state: RealmState, kind: RealmAgentKind, faction = 1) => state.agents!.find((agent) => agent.kind === kind && agent.faction === faction)!;

export const side = (state: RealmState, id: number) => state.factions.find((faction) => faction.id === id)!;

export const fixture = () => createRealm({ player: 1, opponents: [2, 4] });

export const armyOf = (state: RealmState, faction = 1) => state.armies.find((army) => army.faction === faction)!;

export function nextOwnTurn(state: RealmState) {
  const faction = state.turn;
  do state = commit(state, { type: 'end-turn' }); while (state.turn !== faction);
  return state;
}

export function nextRound(state: RealmState) {
  state.round++;
  state.turnSerial++;
  side(state, state.turn).turns++;
  prepareRealmAgents(state, state.turn);
  refreshRealmSight(state);
}
