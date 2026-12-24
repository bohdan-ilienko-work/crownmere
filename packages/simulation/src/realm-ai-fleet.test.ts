import { expect, it } from 'vitest';
import { declareWar } from './diplomacy';
import { heroForGroup } from './heroes';
import { actRealm, advanceRealmBot, createRealm } from './realm';
import { chooseRealmBotAction } from './realm-ai';
import { planRealmFleetDefence } from './realm-ai-fleet';
import { refreshRealmSight } from './realm-intel';
import { distance } from './realm-land';
import { buildRealmFleet, realmPorts } from './realm-turn';

function coast() {
  const state = createRealm({ player: 4, opponents: [1, 6] });
  const fleet = state.fleets.find(f => f.faction === state.turn)!;
  const enemy = state.fleets.find(f => f.faction === state.player)!;
  expect(declareWar(state.diplomacy, state.turn, state.player).ok).toBe(true);
  state.botActions = 1;
  const army = state.armies.find(group => group.faction === state.turn)!;
  state.armies = [];
  for (const city of state.cities) city.armyId = null;
  for (const faction of state.factions) faction.gold = 0;
  fleet.position = [360, 190];
  enemy.position = [360, 167];
  refreshRealmSight(state);
  return { state, fleet, enemy, army };
}

it('approaches a blockade, then lifts it with the relief order and both admirals’ temperaments', () => {
  const { state, fleet, enemy } = coast();
  state.blockades.push({ portId: 'P01', fleetId: enemy.id });
  expect(chooseRealmBotAction(state)).toEqual({ type: 'fleet-march', fleetId: fleet.id, target: enemy.position });
  const next = advanceRealmBot(state);
  expect(chooseRealmBotAction(next)).toEqual({ type: 'relieve-port', groupId: fleet.id, portId: 'P01', blockaderId: enemy.id });
  expect(advanceRealmBot(next).pending).toMatchObject({
    kind: 'naval', reliefPortId: 'P01', spec: { aiTemperaments: { attacker: 'cautious', defender: 'aggressive' } },
  });
});

it('does not send a patrol after a stale sighting or through a closed passage', () => {
  const { state, fleet } = coast();
  const ports = realmPorts(state, state.turn, true);
  expect(planRealmFleetDefence(state, ports).action).toBeDefined();
  const visible = state.seen[state.turn];
  state.seen[state.turn] = visible.map(report => ({ ...report, visible: false }));
  expect(planRealmFleetDefence(state, ports).action).toBeUndefined();
  state.seen[state.turn] = visible;
  fleet.held = true;
  expect(planRealmFleetDefence(state, ports).action).toBeUndefined();
});

it('brings two weaker groups together, then legally transfers their ships under the veteran admiral', () => {
  const { state, fleet } = coast();
  const reserve = buildRealmFleet(state, state.turn, [360, 208], [fleet.ships.pop()!]);
  reserve.movement = 100;
  heroForGroup(state.heroes, fleet.id)!.experience = 2;
  const close = advanceRealmBot(state);
  expect(chooseRealmBotAction(close)).toEqual({
    type: 'transfer-ships', fleetId: reserve.id, targetFleetId: fleet.id, shipIds: [reserve.ships[0].id],
  });
  const combined = advanceRealmBot(close);
  expect(combined.fleets.find(group => group.id === fleet.id)?.ships).toHaveLength(2);
  expect(combined.fleets.some(group => group.id === reserve.id)).toBe(false);
});

it('does not charge a stronger fleet in contact or undo its own withdrawal', () => {
  const { state, fleet, enemy } = coast();
  fleet.position = [360, 173];
  fleet.ships.pop();
  refreshRealmSight(state);
  const next = advanceRealmBot(state);
  const withdrawn = next.fleets.find(group => group.id === fleet.id)!;
  expect(distance(withdrawn.position, enemy.position)).toBeGreaterThan(24);
  expect(chooseRealmBotAction(next)).toEqual({ type: 'end-turn' });
  expect(next.pending).toBeNull();
});

it('changes its risk threshold with the commander even at identical contact and hull condition', () => {
  const { state, fleet, enemy } = coast();
  fleet.position = [360, 173];
  fleet.ships[0].condition = 76;
  refreshRealmSight(state);
  expect(chooseRealmBotAction(state).type).toBe('fleet-march');
  heroForGroup(state.heroes, fleet.id)!.trait = 'initiative';
  expect(chooseRealmBotAction(state)).toEqual({ type: 'engage-fleet', fleetId: fleet.id, targetId: enemy.id });
});

it('intercepts a threat with an escort rather than risking the embarked army', () => {
  const { state, fleet, enemy, army } = coast();
  state.armies.push({ ...army, cityId: null, embarkedOn: fleet.id, position: fleet.position });
  enemy.position = [360, 196];
  const escort = buildRealmFleet(state, state.turn, [360, 216], fleet.ships.map(ship => ({ ...ship, id: 'escort-' + ship.id })));
  escort.movement = 100;
  refreshRealmSight(state);
  expect(chooseRealmBotAction(state)).toEqual({ type: 'fleet-march', fleetId: escort.id, target: enemy.position });
  const ready = advanceRealmBot(state);
  expect(advanceRealmBot(ready).pending).toMatchObject({ kind: 'naval', attackerId: escort.id, defenderId: enemy.id });
  escort.held = true;
  const escape = chooseRealmBotAction(state);
  expect(escape).toMatchObject({ type: 'fleet-march', fleetId: fleet.id });
  const result = actRealm(state, escape);
  expect(result.error).toBeUndefined();
  expect(result.state.armies[0].embarkedOn).toBe(fleet.id);
  expect(distance(result.state.armies[0].position, enemy.position)).toBeGreaterThan(24);
});

it('returns a badly damaged squadron to an operational home port and pays for repairs', () => {
  const { state, fleet, enemy } = coast();
  enemy.position = [706, 510];
  refreshRealmSight(state);
  fleet.ships[0].condition = 52;
  state.factions.find(faction => faction.id === state.turn)!.gold = 5;
  expect(chooseRealmBotAction(state)).toEqual({ type: 'fleet-march', fleetId: fleet.id, target: [360, 160] });
  const next = advanceRealmBot(state);
  expect(chooseRealmBotAction(next)).toEqual({ type: 'repair-ship', cityId: 'P01', shipId: fleet.ships[0].id });
  expect(advanceRealmBot(next).fleets.find(group => group.id === fleet.id)?.ships[0].condition).toBe(72);
});

it('stages outside contact when a rescue would leave too little movement to engage', () => {
  const { state, fleet, enemy } = coast();
  state.blockades.push({ portId: 'P01', fleetId: enemy.id });
  fleet.position = [360, 227];
  fleet.movement = 58;
  const next = advanceRealmBot(state);
  const rescue = next.fleets.find(group => group.id === fleet.id)!;
  const gap = distance(rescue.position, enemy.position);
  expect(gap).toBeGreaterThan(18);
  expect(gap).toBeLessThan(35);
  expect(rescue.marchOrder).toBeUndefined();
  expect(chooseRealmBotAction(next)).toEqual({ type: 'end-turn' });
});
