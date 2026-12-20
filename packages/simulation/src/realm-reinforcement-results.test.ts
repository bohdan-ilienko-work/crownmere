import { expect, it } from 'vitest';
import { battleWindow } from './atlas';
import { createBattle } from './battle';
import type { BattleSide, BattleSpec, BattleUnitSpec } from './battle';
import { declareWar } from './diplomacy';
import { heroForGroup } from './heroes';
import { actRealm, createRealm } from './realm';
import { landRetreatOptions, province } from './realm-land';
import type { RealmArmy } from './realm-model';

function fixture(mode: 'field' | 'assault' = 'field') {
  const state = createRealm({ player: 1, opponents: [4] });
  const attacker = state.armies.find(({ faction }) => faction === 1)!;
  const defender = state.armies.find(({ faction }) => faction === 4)!;
  const town = state.cities.find(({ id }) => id === 'P03')!;
  const point = province(town.id).gate;
  const homeland = province('P13').gate;
  const reinforce = (base: RealmArmy, id: string, position: RealmArmy['position']): RealmArmy => ({
    ...base, id, commanderId: `general-${id}`, position, cityId: null, siegeCityId: null, movement: 32,
    units: base.units.slice(0, 2).map((unit, index) => ({ ...unit, id: `${id}-${index}` })),
  });
  const support = reinforce(attacker, 'support', point);
  const late = reinforce(attacker, 'late', attacker.position);
  const counter = reinforce(defender, 'counter', [homeland[0] + 8, homeland[1] + 7]);
  state.armies.push(support, late, counter);
  expect(declareWar(state.diplomacy, 1, 4).ok).toBe(true);
  const specs = (army: RealmArmy, side: BattleSide): BattleUnitSpec[] => army.units.map((unit, index) => ({
    ...unit, side, position: [side === 'attacker' ? 45 : 105, 25 + index * 12],
  }));
  const spec: BattleSpec = {
    id: 'regional-reinforcements', kind: mode === 'field' ? 'field' : 'assault', size: [160, 120],
    units: [...specs(attacker, 'attacker'), ...specs(defender, 'defender')],
    reinforcements: [
      { armyId: support.id, name: 'Подкрепление', side: 'attacker', arrivalTick: 30, units: specs(support, 'attacker') },
      { armyId: late.id, name: 'Опоздавшие', side: 'attacker', arrivalTick: 600, units: specs(late, 'attacker') },
      { armyId: counter.id, name: 'Резерв защитника', side: 'defender', arrivalTick: 50, units: specs(counter, 'defender') },
    ],
    approach: [1, 0],
    ...(mode === 'assault' ? { gate: { position: [75, 65], courtyard: [82, 65], strength: 10 } } : {}),
  };
  state.pending = {
    id: spec.id, kind: 'land', phase: 'manual', mode, attackerId: attacker.id, defenderId: defender.id,
    attackerFaction: 1, defenderFaction: 4, ...(mode === 'assault' ? { cityId: town.id } : {}),
    attackerPosition: [homeland[0] - 12, homeland[1] - 8], defenderPosition: point,
    point, field: battleWindow(point), battle: spec, canRetreat: [],
  };
  state.phase = 'interruption';
  return { state, spec, attacker, defender, support, late, counter, town };
}

function resolved(spec: BattleSpec, participants: string[], strength: (id: string, before: number) => number) {
  const arrivals = spec.reinforcements!.flatMap(({ armyId, units }) => units
    .filter(({ id }) => participants.includes(id)).map((unit) => ({ unit, armyId })));
  const battle = createBattle({ ...spec, units: [...spec.units, ...arrivals.map(({ unit }) => unit)] });
  for (const { unit, armyId } of arrivals) battle.units.find(({ id }) => id === unit.id)!.reinforcementArmyId = armyId;
  battle.result = { id: spec.id, winner: 'attacker', tick: 100, reason: 'defender-routed',
    units: Object.fromEntries(battle.units.map(({ id, strength: before }) => [id, strength(id, before)])) };
  return battle;
}

it('applies only the losses and movement of deployed support, with a coherent retreat for the loser', () => {
  const { state, spec, support, late, counter, attacker } = fixture();
  const supportingUnit = support.units[0];
  const enemyUnit = counter.units[0];
  const pending = state.pending!;
  if (pending.kind !== 'land') throw new Error('Expected land battle');
  const retreat = landRetreatOptions(state, counter, pending.attackerPosition, attacker.id)[0];
  expect(retreat).toBeDefined();
  const battle = resolved(spec, [supportingUnit.id, enemyUnit.id], (id, before) =>
    id === supportingUnit.id ? 42 : id === enemyUnit.id ? 63 : before);
  const result = actRealm(state, { type: 'apply-land-battle', battle });
  expect(result.error).toBeUndefined();
  expect(result.state.armies.find(({ id }) => id === support.id)).toMatchObject({
    position: support.position, movement: 0, units: [{ ...supportingUnit, strength: 42 }, support.units[1]],
  });
  expect(result.state.armies.find(({ id }) => id === counter.id)).toMatchObject({
    position: retreat, retreated: true, movement: 0, units: [{ ...enemyUnit, strength: 63 }, counter.units[1]],
  });
  expect(result.state.armies.find(({ id }) => id === late.id)).toEqual(late);
  expect(result.state.report?.remaining).toMatchObject({ [supportingUnit.id]: 42, [enemyUnit.id]: 63 });
  expect(result.state.report?.remaining).not.toHaveProperty(late.units[0].id);
  expect(actRealm(result.state, { type: 'apply-land-battle', battle }).state.armies).toEqual(result.state.armies);
});

it('lets the surviving supporting army occupy a city after the original attackers fall', () => {
  const { state, spec, support, attacker, defender, counter, town } = fixture('assault');
  const hero = heroForGroup(state.heroes, defender.id)!;
  hero.groupId = counter.id;
  counter.commanderId = hero.id;
  const enemyLoss = new Set([...attacker.units, ...counter.units].map(({ id }) => id));
  const battle = resolved(spec, [support.units[0].id, ...counter.units.map(({ id }) => id)],
    (id, before) => enemyLoss.has(id) ? 0 : before);
  const result = actRealm(state, { type: 'apply-land-battle', battle });
  expect(result.error).toBeUndefined();
  expect(result.state.cities.find(({ id }) => id === town.id)).toMatchObject({ owner: 1, armyId: support.id });
  expect(result.state.armies.find(({ id }) => id === support.id)).toMatchObject({ cityId: town.id, movement: 0 });
  expect(result.state.armies.some(({ id }) => id === attacker.id || id === counter.id)).toBe(false);
  expect(heroForGroup(result.state.heroes, counter.id)).toBeUndefined();
  expect(result.state.heroes.heroes.find(({ id }) => id === hero.id)?.woundedUntil).toBeDefined();
});
