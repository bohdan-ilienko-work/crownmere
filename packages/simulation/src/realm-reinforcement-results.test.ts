import { expect, it } from 'vitest';
import { battleWindow } from './atlas';
import { autoResolveBattle, createBattle, withdrawBattleSide } from './battle';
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
      { armyId: support.id, name: 'Reinforcement', side: 'attacker', arrivalTick: 30, units: specs(support, 'attacker') },
      { armyId: late.id, name: 'Late arrivals', side: 'attacker', arrivalTick: 600, units: specs(late, 'attacker') },
      { armyId: counter.id, name: 'Defender reserve', side: 'defender', arrivalTick: 50, units: specs(counter, 'defender') },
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
  supportingUnit.battles = 2;
  const pending = state.pending!;
  if (pending.kind !== 'land') throw new Error('Expected land battle');
  const retreat = landRetreatOptions(state, counter, pending.attackerPosition, attacker.id)[0];
  expect(retreat).toBeDefined();
  const battle = resolved(spec, [supportingUnit.id, enemyUnit.id], (id, before) =>
    id === supportingUnit.id ? 42 : id === enemyUnit.id ? 63 : before);
  const result = actRealm(state, { type: 'apply-land-battle', battle });
  expect(result.error).toBeUndefined();
  expect(result.state.armies.find(({ id }) => id === support.id)).toMatchObject({
    position: support.position, movement: 0, units: [{ ...supportingUnit, strength: 42, battles: 3 }, support.units[1]],
  });
  expect(result.state.armies.find(({ id }) => id === counter.id)).toMatchObject({
    position: retreat, retreated: true, movement: 0, units: [{ ...enemyUnit, strength: 63, battles: 1 }, counter.units[1]],
  });
  expect(result.state.armies.find(({ id }) => id === support.id)?.units[1].battles).toBeUndefined();
  expect(result.state.armies.find(({ id }) => id === counter.id)?.units[1].battles).toBeUndefined();
  expect(result.state.armies.find(({ id }) => id === late.id)).toEqual(late);
  expect(result.state.report?.remaining).toMatchObject({ [supportingUnit.id]: 42, [enemyUnit.id]: 63 });
  expect(result.state.report?.remaining).not.toHaveProperty(late.units[0].id);
  expect(result.state.report?.promotions).toContainEqual({
    unitId: supportingUnit.id, faction: 1, kind: supportingUnit.kind, battles: 3, previousRank: 'experienced', rank: 'veteran',
  });
  const report = result.state.log.filter(({ type }) => type === 'battle').at(-1)?.battleReport;
  expect(report).toMatchObject({ kind: 'land', id: pending.id, attacker: 1, defender: 4, winner: 'attacker', point: pending.point });
  const supportRow = report?.units.find(({ id }) => id === supportingUnit.id);
  expect(supportRow).toMatchObject({ faction: 1, side: 'attacker', wave: 'Reinforcement', remaining: 42 });
  expect(supportRow?.kills).toBeUndefined();
  expect(report?.units.some(({ id }) => id === late.units[0].id || id === support.units[1].id)).toBe(false);
  const reloaded = JSON.parse(JSON.stringify(result.state)) as typeof result.state;
  const repeated = actRealm(reloaded, { type: 'apply-land-battle', battle });
  expect(repeated.state.armies).toEqual(result.state.armies);
  expect(repeated.state.report).toEqual(result.state.report);
  const dismissed = actRealm(repeated.state, { type: 'dismiss-report' });
  expect(dismissed.error).toBeUndefined();
  expect(dismissed.state.report).toBeNull();
  expect(dismissed.state.log.filter(({ battleReport }) => battleReport?.id === pending.id).map(({ battleReport }) => battleReport)).toEqual([report]);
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
  expect(result.state.occupation).toMatchObject({ cityId: town.id, attackerId: support.id });
  const closed = actRealm(result.state, { type: 'dismiss-report' });
  expect(closed.error).toBeUndefined();
  const annexed = actRealm(closed.state, { type: 'resolve-occupation', id: closed.state.occupation!.id, choice: 'annex' });
  expect(annexed.error).toBeUndefined();
  expect(annexed.state.cities.find(({ id }) => id === town.id)).toMatchObject({ owner: 1, armyId: support.id });
  expect(annexed.state.armies.find(({ id }) => id === support.id)).toMatchObject({ cityId: town.id, movement: 0 });
  expect(annexed.state.armies.some(({ id }) => id === attacker.id || id === counter.id)).toBe(false);
  expect(heroForGroup(annexed.state.heroes, counter.id)).toBeUndefined();
  expect(annexed.state.heroes.heroes.find(({ id }) => id === hero.id)?.woundedUntil).toBeDefined();
});

it('awards defending city guards and resets training for a guard restored after complete destruction', () => {
  const { state, spec, town } = fixture('assault');
  const veteran = { id: 'veteran-guard', kind: 'P' as const, strength: 100, battles: 2 };
  const lost = { id: 'lost-guard', kind: 'B' as const, strength: 100, battles: 4 };
  town.garrison = [veteran, lost];
  spec.units.push({ ...veteran, side: 'defender', position: [110, 75] }, { ...lost, side: 'defender', position: [110, 90] });
  const battle = resolved(spec, [], (id, before) => id === lost.id ? 0 : before);
  battle.result = { ...battle.result!, winner: 'defender', reason: 'timeout' };
  const outcome = actRealm(state, { type: 'apply-land-battle', battle });
  expect(outcome.error).toBeUndefined();
  expect(outcome.state.cities.find(({ id }) => id === town.id)?.garrison).toEqual([
    { ...veteran, battles: 3 }, { id: lost.id, kind: lost.kind, strength: 0 },
  ]);
  expect(outcome.state.report?.promotions).toContainEqual({
    unitId: veteran.id, faction: town.owner, kind: veteran.kind, battles: 3, previousRank: 'experienced', rank: 'veteran', garrison: true,
  });
  expect(outcome.state.report?.promotions?.some(({ unitId }) => unitId === lost.id)).toBe(false);
});

it('awards the auto-resolved roster and skips a withdrawal before the first tick', () => {
  const { state, spec, defender } = fixture();
  spec.reinforcements = [];
  const pending = state.pending!;
  if (pending.kind !== 'land') throw new Error('Expected land battle');
  pending.phase = 'auto';
  const automatic = autoResolveBattle(spec);
  expect(automatic.result?.tick).toBeGreaterThan(0);
  const settled = actRealm(state, { type: 'apply-land-battle', battle: automatic });
  expect(settled.error).toBeUndefined();
  const winningArmy = automatic.result?.winner === 'attacker' ? pending.attackerId : pending.defenderId;
  const survivors = settled.state.armies.find(({ id }) => id === winningArmy)!.units;
  expect(survivors.length).toBeGreaterThan(0);
  expect(survivors.every(({ id, battles }) => battles === 1 && automatic.result!.units[id] > 0)).toBe(true);
  const saved = settled.state.log.filter(({ type }) => type === 'battle').at(-1)?.battleReport;
  expect(saved?.units.length).toBe(spec.units.length);
  expect(saved?.units.every(unit => unit.kills === automatic.result?.unitStats?.[unit.id]?.kills
    && unit.lost === automatic.result?.unitStats?.[unit.id]?.losses)).toBe(true);

  const withdrew = createBattle(spec);
  withdrawBattleSide(withdrew, 'attacker');
  const retreated = actRealm(state, { type: 'apply-land-battle', battle: withdrew });
  expect(retreated.error).toBeUndefined();
  expect(retreated.state.armies.find(({ id }) => id === defender.id)?.units).toEqual(defender.units);
  expect(retreated.state.report?.promotions).toBeUndefined();
});
