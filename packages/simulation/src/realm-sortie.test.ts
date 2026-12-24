import { expect, it } from 'vitest';
import { createBattle, stepBattle, withdrawBattleSide } from './battle';
import { declareWar } from './diplomacy';
import { actRealm, advanceRealmBot, createRealm, realmSortieProblem } from './realm';
import { CONTACT_COST, province, realmBattleTerrain } from './realm-land';
import type { RealmArmy } from './realm-model';

const cityId = 'P03';
const action = { type: 'sortie', cityId } as const;

function siege(player = 2) {
  const state = createRealm({ player, opponents: [player === 2 ? 1 : 2] });
  const city = state.cities.find(({ id }) => id === cityId)!;
  state.turn = 2;
  city.owner = 2;
  city.gate = 34;
  city.servicesBlocked = true;
  const makeArmy = (faction: number, tag: string, position: RealmArmy['position']): RealmArmy => ({
    id: `${faction}-${tag}`, faction, position, movement: CONTACT_COST, retreated: false,
    cityId: null, siegeCityId: null, commanderId: '', units: [{ id: `${faction}-${tag}-unit`, kind: 'P', strength: 100 }],
  });
  const gate = province(cityId).gate;
  const defender = makeArmy(2, 'sortie', gate);
  defender.cityId = city.id;
  city.armyId = defender.id;
  const besieger = makeArmy(1, 'siege', [433, 66]);
  besieger.siegeCityId = city.id;
  city.siegeArmyId = besieger.id;
  const relieving = makeArmy(2, 'relief', [446, 66]);
  const support = makeArmy(1, 'relief', [421, 66]);
  state.armies = [defender, besieger, relieving, support];
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  return { state, city, gate, defender, besieger, relieving, support };
}

it.each(['attacker', 'defender'] as const)('starts at the gate and applies the outcome of a sortie won by the %s', (winner) => {
  const { state, city, gate, defender, besieger, relieving, support } = siege();
  expect(realmSortieProblem(state, city.id)).toBeUndefined();
  const entered = actRealm(state, action);
  expect(entered.error).toBeUndefined();
  const encounter = entered.state.pending;
  if (encounter?.kind !== 'land') throw new Error('Expected sortie');
  expect(encounter).toMatchObject({ mode: 'sortie', cityId, attackerId: defender.id, defenderId: besieger.id, point: gate, attackerPosition: gate });
  expect(encounter.battle.kind).toBe('field');
  expect(encounter.battle.gate).toBeUndefined();
  expect(encounter.battle.units.some(({ id }) => city.garrison.some((guard) => guard.id === id))).toBe(false);
  expect(encounter.battle.reinforcements).toEqual(expect.arrayContaining([
    expect.objectContaining({ armyId: relieving.id, side: 'attacker' }), expect.objectContaining({ armyId: support.id, side: 'defender' }),
  ]));
  expect(entered.state.armies.find(({ id }) => id === defender.id)?.movement).toBe(0);

  const accepted = actRealm(entered.state, { type: 'answer-battle', choice: 'manual' });
  expect(accepted.error).toBeUndefined();
  const battle = createBattle(encounter.battle);
  const terrain = realmBattleTerrain(encounter);
  stepBattle(battle, terrain, []);
  withdrawBattleSide(battle, winner === 'attacker' ? 'defender' : 'attacker');
  const settled = actRealm(accepted.state, { type: 'apply-land-battle', battle });
  expect(settled.error).toBeUndefined();
  expect(settled.state.cities.find(({ id }) => id === city.id)).toMatchObject({
    owner: 2, armyId: defender.id, siegeArmyId: winner === 'attacker' ? null : besieger.id, servicesBlocked: true, gate: city.gate,
    garrison: city.garrison,
  });
  expect(settled.state.armies.find(({ id }) => id === defender.id)).toMatchObject({
    position: gate, cityId: city.id, movement: 0, units: [{ ...defender.units[0], battles: 1 }],
  });
  if (winner === 'attacker') expect(settled.state.armies.find(({ id }) => id === besieger.id)?.siegeCityId ?? null).toBeNull();
  else expect(settled.state.armies.find(({ id }) => id === besieger.id)).toMatchObject({ siegeCityId: city.id, movement: 0 });
});

it('keeps the siege if the entire city sortie force is destroyed', () => {
  const { state, defender, city, besieger } = siege();
  const entered = actRealm(state, action).state;
  const accepted = actRealm(entered, { type: 'answer-battle', choice: 'manual' });
  const encounter = accepted.state.pending;
  if (encounter?.kind !== 'land') throw new Error('Expected sortie');
  const battle = createBattle(encounter.battle);
  battle.units.find(({ id }) => id === defender.units[0].id)!.strength = 0;
  stepBattle(battle, realmBattleTerrain(encounter), []);
  withdrawBattleSide(battle, 'attacker');
  const settled = actRealm(accepted.state, { type: 'apply-land-battle', battle });
  expect(settled.error).toBeUndefined();
  expect(settled.state.armies.some(({ id }) => id === defender.id)).toBe(false);
  expect(settled.state.cities.find(({ id }) => id === city.id)).toMatchObject({ armyId: null, siegeArmyId: besieger.id, gate: city.gate });
  expect(realmSortieProblem(settled.state, city.id)).toMatch(/field army/);
});

it('denies a sortie without action points, a field army or a current siege', () => {
  const { state, city, defender, besieger } = siege();
  defender.movement = CONTACT_COST - 1;
  const exhausted = actRealm(state, action);
  expect(exhausted.state).toBe(state);
  expect(exhausted.error).toContain(`${CONTACT_COST} AP`);
  defender.movement = CONTACT_COST;
  defender.units[0].kind = 'RAM';
  expect(realmSortieProblem(state, city.id)).toMatch(/field army/);
  besieger.siegeCityId = null;
  expect(realmSortieProblem(state, city.id)).toContain('requires a besieged city');
});

it('allows a defending bot to sortie against the player on the same rules', () => {
  const { state, city, defender, besieger } = siege(1);
  for (const other of state.cities) if (other !== city && other.owner === state.turn) other.owner = null;
  const next = advanceRealmBot(state);
  expect(next.pending).toMatchObject({ kind: 'land', mode: 'sortie', phase: 'choice', attackerId: defender.id, defenderId: besieger.id });
  expect(next.armies.find(({ id }) => id === defender.id)?.movement).toBe(0);
});
