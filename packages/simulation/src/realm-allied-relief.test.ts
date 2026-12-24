import { expect, it } from 'vitest';
import { autoResolveBattle, createBattle, issueBattleOrder, stepBattle } from './battle';
import { insideBattleCourt } from './battle-navigation';
import { canEnterLand, declareWar, getDiplomaticPair, offerAgreement, respondToAgreement } from './diplomacy';
import { actRealm, createRealm } from './realm';
import { enterRealmLandBattle } from './realm-combat';
import { prepareRealmLandBattle, province, realmBattleTerrain } from './realm-land';
import type { RealmArmy, RealmState } from './realm-model';

function fixture(player = 1) {
  const state = createRealm({ player, opponents: [1, 2, 3, 4, 5].filter((n) => n !== player) });
  const city = state.cities.find((c) => c.id === 'P03')!;
  city.owner = 2;
  for (const c of state.cities) c.armyId = null;
  const group = (faction: number, x: number): RealmArmy => ({
    id: 'group-' + faction, faction, position: [x, 66], cityId: null, siegeCityId: null, movement: 75,
    retreated: false, commanderId: '', units: [
      { id: faction + '-pikes', kind: 'P', strength: 100 }, { id: faction + '-bows', kind: 'B', strength: 100 },
    ],
  });
  const attacker = group(1, 433);
  const defender = group(2, 438);
  const west = group(3, 421);
  const east = group(4, 446);
  state.armies = [attacker, defender, west, east];
  state.turn = 1;
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  return { state, city, attacker, defender, west, east };
}

function ally(state: RealmState, a: number, b: number) {
  expect(offerAgreement(state.diplomacy, a, b, 'alliance').ok).toBe(true);
  expect(respondToAgreement(state.diplomacy, b, state.diplomacy.pending!.id, true).ok).toBe(true);
}

function coalition(player = 1) {
  const s = fixture(player);
  expect(declareWar(s.state.diplomacy, 3, 2).ok).toBe(true);
  expect(declareWar(s.state.diplomacy, 4, 1).ok).toBe(true);
  ally(s.state, 1, 3);
  ally(s.state, 2, 4);
  return s;
}

it.each(['field', 'assault', 'sortie'] as const)('sends allies to both flanks of a %s without granting general passage', (mode) => {
  const { state, attacker, defender, city, east, west } = coalition();
  const sortie = mode === 'sortie';
  if (mode !== 'field') { defender.cityId = city.id; city.armyId = defender.id; }
  if (sortie) { city.siegeArmyId = attacker.id; attacker.siegeCityId = city.id; }
  expect(canEnterLand(state.diplomacy, 4, 2)).toBe(false);
  const room = prepareRealmLandBattle(state, 'test', sortie ? defender : attacker, mode,
    sortie ? attacker : defender, mode === 'field' ? undefined : city)!;
  const waves = room.battle.reinforcements!;
  expect(waves).toHaveLength(2);
  expect(room.playerReliefSide).toBeUndefined();
  expect(waves).toContainEqual(expect.objectContaining({ armyId: west.id, side: sortie ? 'defender' : 'attacker', faction: 3, allied: true }));
  expect(waves).toContainEqual(expect.objectContaining({ armyId: east.id, side: sortie ? 'attacker' : 'defender', faction: 4, allied: true }));
  const fight = createBattle(room.battle);
  const terrain = realmBattleTerrain(room);
  const arrived = Math.max(...waves.map((wave) => wave.arrivalTick)) + 6;
  while (fight.tick < arrived && !fight.result) stepBattle(fight, terrain, []);
  for (const group of [east, west]) {
    const unit = fight.units.find((u) => u.id === group.units[0].id)!;
    expect(unit).toMatchObject({ allied: true, faction: group.faction, reinforcementArmyId: group.id });
    expect(insideBattleCourt(fight, unit.position)).toBe(false);
    expect(issueBattleOrder(fight, unit.id, { type: 'hold' }, terrain)).toBe(false);
    expect(unit.order.type).not.toBe('hold');
  }
  expect(canEnterLand(state.diplomacy, 4, 2)).toBe(false);
}, 15000);

it('does not silently enter a war, break a truce or revive an expired alliance', () => {
  const { state, attacker, defender } = fixture();
  ally(state, 1, 3);
  const match = () => prepareRealmLandBattle(state, 'treaties', attacker, 'field', defender)!.battle.reinforcements;
  expect(match()).toBeUndefined();
  expect(getDiplomaticPair(state.diplomacy, 2, 3)?.status).toBe('peace');
  expect(declareWar(state.diplomacy, 3, 2).ok).toBe(true);
  expect(match()).toHaveLength(1);
  const pair = getDiplomaticPair(state.diplomacy, 2, 3)!;
  pair.status = 'truce';
  expect(match()).toBeUndefined();
  pair.status = 'war';
  getDiplomaticPair(state.diplomacy, 1, 3)!.treaties[0].terminatesAfter = state.round - 1;
  expect(match()).toBeUndefined();
});

it('resolves two bot armies and their two allies without interrupting an unrelated player', () => {
  const { state, attacker, defender, west, east } = coalition(5);
  expect(enterRealmLandBattle(state, attacker, 'field', defender)).toBeUndefined();
  expect(state.pending).toBeNull();
  expect(state.report).toBeNull();
  expect(state.applied).toHaveLength(1);
  expect(west.movement).toBe(0);
  expect(east.movement).toBe(0);
  expect(state.log.at(-1)?.text).toMatch(/Beavers.*Herons|Herons.*Beavers/);
}, 15000);

it.each([3, 4])('asks for consent before committing the player’s army as allied relief (%s)', (player) => {
  const { state, attacker, defender, east, west } = coalition(player);
  const own = player === 3 ? west : east;
  expect(enterRealmLandBattle(state, attacker, 'field', defender)).toBeUndefined();
  expect(state.pending).toMatchObject({ playerReliefSide: player === 3 ? 'attacker' : 'defender', phase: 'choice' });
  expect(actRealm(state, { type: 'answer-battle', choice: 'manual' }).error).toBeDefined();
  const decline = actRealm(state, { type: 'answer-battle', choice: 'decline-relief' });
  expect(decline.error).toBeUndefined();
  expect(decline.state.pending).toBeNull();
  expect(decline.state.armies.find((g) => g.id === own.id)).toEqual(own);
  const accepted = actRealm(state, { type: 'answer-battle', choice: 'auto' });
  expect(accepted.error).toBeUndefined();
  const pending = accepted.state.pending;
  if (pending?.kind !== 'land') throw Error('Expected land combat');
  const fight = autoResolveBattle(pending.battle, realmBattleTerrain(pending));
  expect(fight.arrivedReinforcements).toContain(own.id);
  const outcome = actRealm(accepted.state, { type: 'apply-land-battle', battle: fight });
  expect(outcome.error).toBeUndefined();
  expect(outcome.state.report?.remaining).toHaveProperty(own.units[0].id);
  expect(outcome.state.armies.find((g) => g.id === own.id)?.movement ?? 0).toBe(0);
}, 15000);

it('captures a city for the principal if only its allied relief army survives', () => {
  const { state, attacker, defender, city, west } = coalition();
  defender.cityId = city.id;
  city.armyId = defender.id;
  defender.position = province(city.id).gate;
  expect(enterRealmLandBattle(state, attacker, 'assault', defender, city)).toBeUndefined();
  const accepted = actRealm(state, { type: 'answer-battle', choice: 'manual' });
  const pending = accepted.state.pending;
  if (pending?.kind !== 'land') throw Error('Expected assault');
  const fight = createBattle(pending.battle);
  const terrain = realmBattleTerrain(pending);
  while (fight.tick < 400 && !fight.result) stepBattle(fight, terrain, []);
  const units = Object.fromEntries(fight.units.map((unit) => [unit.id, unit.faction === 3 ? 73 : 0]));
  fight.result = { id: fight.id, tick: fight.tick, winner: 'attacker', reason: 'courtyard', units };
  const outcome = actRealm(accepted.state, { type: 'apply-land-battle', battle: fight });
  expect(outcome.error).toBeUndefined();
  expect(outcome.state.occupation).toMatchObject({ cityId: city.id, faction: 1 });
  const closed = actRealm(outcome.state, { type: 'dismiss-report' });
  expect(closed.error).toBeUndefined();
  const annexed = actRealm(closed.state, { type: 'resolve-occupation', id: closed.state.occupation!.id, choice: 'annex' });
  expect(annexed.error).toBeUndefined();
  expect(annexed.state.cities.find((c) => c.id === city.id)).toMatchObject({ owner: 1, armyId: null });
  expect(annexed.state.armies.find((a) => a.id === west.id)).toMatchObject({ faction: 3, cityId: null, movement: 0,
    units: west.units.map((u) => ({ ...u, strength: 73 })) });
}, 15000);
