import { expect, it } from 'vitest';
import { landCost } from './atlas';
import { createBattle, withdrawBattleSide } from './battle';
import { declareWar, getDiplomaticPair } from './diplomacy';
import { actRealm, createRealm, realmIncome } from './realm';
import { directLegal, distance, province } from './realm-land';
import type { RealmAction, RealmState } from './realm-model';
import { realmLandPortBlockadeAvailability, realmPortReliefProblem } from './realm-port-actions';
import { realmPortBlockaders } from './realm-port-blockades';

const portId = 'P05';

function fixture() {
  const state = createRealm({ player: 2, opponents: [1] });
  state.turn = 1;
  const city = state.cities.find(({ id }) => id === portId)!;
  const blockader = state.armies.find(({ faction }) => faction === 1)!;
  const defender = state.armies.find(({ faction }) => faction === 2)!;
  const gate = province(portId).gate;
  const offsets = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
  const ground = (point: typeof gate) => Number.isFinite(landCost(point));
  const line = offsets.map(([x, y]) => ({ near: [gate[0] + x * 4, gate[1] + y * 4] as const,
    farther: [gate[0] + x * 7, gate[1] + y * 7] as const }))
    .find(({ farther }) => directLegal(gate, farther, ground))!;
  expect(line).toBeDefined();
  for (const other of state.cities) if (other.armyId === blockader.id || other.armyId === defender.id) other.armyId = null;
  blockader.cityId = null;
  blockader.position = line.near;
  blockader.movement = 100;
  defender.cityId = city.id;
  defender.position = gate;
  defender.movement = 100;
  city.armyId = defender.id;
  return { state, city, blockader, defender, farther: line.farther };
}

function act(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

it('holds a hostile port without city siege, persists after reload, and leaves after lift, march, siege or peace', () => {
  const { state, city, blockader, farther } = fixture();
  const order = { type: 'blockade-land', armyId: blockader.id, portId } as const;
  expect(realmLandPortBlockadeAvailability(state, blockader.id, portId)).toMatch(/противника/);
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  blockader.movement = 9;
  expect(actRealm(state, order).error).toMatch(/10 ОП/);
  blockader.movement = 100;
  const closed = act(state, order);
  const cityAt = (realm: RealmState) => realm.cities.find(({ id }) => id === portId)!;
  const armyAt = (realm: RealmState) => realm.armies.find(({ id }) => id === blockader.id)!;
  const voyage = (realm: RealmState) => realmIncome(realm, 2).voyages?.find((item) => item.portId === portId);
  expect(cityAt(closed)).toMatchObject({ siegeArmyId: null, gate: city.gate, servicesBlocked: false });
  expect(armyAt(closed)).toMatchObject({ portBlockadeId: portId, movement: 90, siegeCityId: null });
  expect(realmPortBlockaders(closed, portId)).toEqual([{ kind: 'land', groupId: blockader.id, faction: 1, policy: 'closed' }]);
  expect(voyage(closed)).toMatchObject({ income: 0, reason: 'blockade' });
  expect(actRealm(closed, order).error).toMatch(/уже действует/);

  const restored = JSON.parse(JSON.stringify(closed)) as RealmState;
  const toll = act(restored, { type: 'port-blockade-policy', portId, groupId: blockader.id, policy: 'tribute' });
  expect(voyage(toll)).toMatchObject({ reason: 'open', blockadeCollectors: [1] });
  const lifted = act(toll, { type: 'lift-land-blockade', armyId: blockader.id });
  expect(armyAt(lifted).portBlockadePolicy).toBeUndefined();
  expect(realmPortBlockaders(lifted, portId)).toEqual([]);

  const marched = act(closed, { type: 'march', armyId: blockader.id, target: farther });
  expect(distance(armyAt(marched).position, province(portId).gate)).toBeLessThanOrEqual(8);
  expect(armyAt(marched).portBlockadeId).toBeUndefined();
  const siege = act(toll, { type: 'siege', cityId: portId, armyId: blockader.id });
  expect(armyAt(siege).portBlockadeId).toBeUndefined();
  expect(realmPortBlockaders(siege, portId)).toEqual([{ kind: 'land', groupId: blockader.id, faction: 1, policy: 'closed', siege: true }]);

  getDiplomaticPair(closed.diplomacy, 1, 2)!.status = 'peace';
  expect(realmPortBlockaders(closed, portId)).toEqual([]);
  expect(armyAt(act(closed, { type: 'dismiss-report' })).portBlockadeId).toBeUndefined();
});

it('uses a garrison sortie to relieve an independent land blockade and preserves it when the sortie is canceled', () => {
  const { state, blockader, defender, farther } = fixture();
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  blockader.retreated = true;
  const closed = act(state, { type: 'blockade-land', armyId: blockader.id, portId });
  closed.turn = 2;
  const relief = { type: 'relieve-port', portId, groupId: defender.id, blockaderId: blockader.id } as const;
  expect(realmPortReliefProblem(closed, portId, defender.id, blockader.id)).toBeUndefined();
  const pending = act(closed, relief);
  expect(pending.pending).toMatchObject({ kind: 'land', mode: 'sortie', cityId: portId, reliefPortId: portId, phase: 'choice' });
  expect(realmPortBlockaders(act(pending, { type: 'answer-battle', choice: 'retreat' }), portId)).toHaveLength(1);
  const fought = act(pending, { type: 'answer-battle', choice: 'manual' });
  if (fought.pending?.kind !== 'land') throw new Error('Expected a land sortie');
  const battle = createBattle(fought.pending.battle);
  withdrawBattleSide(battle, 'defender');
  const relieved = act(fought, { type: 'apply-land-battle', battle });
  expect(realmPortBlockaders(relieved, portId)).toEqual([]);
  expect(relieved.armies.find(({ id }) => id === blockader.id)?.portBlockadeId).toBeUndefined();
  expect(relieved.armies.find(({ id }) => id === defender.id)?.cityId).toBe(portId);

  const field = { ...defender, id: 'outside-relief', units: [{ id: 'outside-spears', kind: 'P' as const, strength: 100 }],
    position: farther, cityId: null, commanderId: '' };
  closed.armies.push(field);
  expect(act(closed, { ...relief, groupId: field.id }).pending).toMatchObject({ kind: 'land', mode: 'field', reliefPortId: portId });
});
