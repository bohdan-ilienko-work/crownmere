import { expect, it } from 'vitest';
import { createBattle, LAND_UNITS, landUnitCanClimb, landUnitCanUseWall, stepBattle } from './battle';
import type { BattlePoint, BattleSpec } from './battle';
import { realmRecruitOptions } from './realm-model';
import { unitExperience } from './unit-experience';

it('uses only the current experience tier and gives new or legacy units no starting bonus', () => {
  expect([undefined, 1, 2, 3, 4, 5, 20].map((battles) => unitExperience(battles).rank.id))
    .toEqual(['recruit', 'seasoned', 'experienced', 'veteran', 'veteran', 'guard', 'guard']);
  expect(unitExperience(4)).toMatchObject({ battles: 4, rank: { morale: 6, cohesion: 2 }, next: { battles: 5 } });
  expect(unitExperience(20)).toMatchObject({ rank: { morale: 8, cohesion: 3 } });
  expect(unitExperience(20).next).toBeUndefined();
  const battle = createBattle({ id: 'rank-morale', kind: 'field', size: [180, 90], approach: [1, 0], units: [
    { id: 'new', side: 'attacker', kind: 'M', strength: 100, position: [20, 35] },
    { id: 'guard', side: 'attacker', kind: 'M', strength: 100, battles: 5, position: [20, 48] },
    { id: 'cap', side: 'attacker', kind: 'H', strength: 100, morale: 97, battles: 5, position: [20, 61] },
    { id: 'escort', side: 'defender', kind: 'R', strength: 100, morale: 50, battles: 5, position: [120, 61],
      commander: { id: 'general', name: 'Commander' } },
  ] });
  expect(battle.units.map(({ morale }) => morale)).toEqual([LAND_UNITS.M.morale, LAND_UNITS.M.morale + 8, 100, 50]);
});

it('reduces only the combined positional morale penalty and leaves strength losses unchanged', () => {
  const front: BattlePoint = [100, 70];
  const rear: BattlePoint = [85, 70];
  function fight(battles: number, enemies: BattlePoint[]) {
    const opening: BattleSpec = {
      id: 'rank-cohesion', kind: 'field', size: [220, 140], approach: [1, 0], moraleRules: 'witness', units: [
        { id: 'line', side: 'attacker', kind: 'M', strength: 100, battles, morale: 70, position: [92, 70] },
        ...enemies.map((position, index) => ({ id: `enemy-${index}`, side: 'defender' as const, kind: 'L' as const, strength: 100, position })),
      ],
    };
    const battle = createBattle(opening);
    const unit = battle.units[0];
    const morale = unit.morale;
    for (let tick = 0; tick < 40; tick++) stepBattle(battle, undefined, []);
    return { lost: 100 - unit.strength, morale: morale - unit.morale };
  }
  expect(fight(3, [front])).toEqual(fight(0, [front]));
  for (const enemies of [[rear], [front, rear]]) {
    const rookie = fight(0, enemies);
    expect(rookie.lost).toBeGreaterThan(0);
    expect(fight(3, enemies)).toEqual({ lost: rookie.lost, morale: rookie.morale - 2 });
  }
  const sameFront = [front, [97, 75] as BattlePoint];
  const rookie = fight(0, sameFront);
  expect(fight(5, sameFront)).toEqual({ lost: rookie.lost, morale: rookie.morale - 2 });
});

it('balances the militia below light swordsmen while keeping ordinary infantry actions', () => {
  for (const stat of ['attack', 'defense', 'morale'] as const) expect(LAND_UNITS.M[stat]).toBeLessThan(LAND_UNITS.L[stat]);
  for (const cost of ['gold', 'reserves', 'upkeep'] as const) expect(realmRecruitOptions.M[cost]).toBeLessThan(realmRecruitOptions.L[cost]);
  expect(realmRecruitOptions.M.materials).toEqual({ food: 2, timber: 1 });
  expect(landUnitCanUseWall('M')).toBe(true);
  expect(landUnitCanClimb('M')).toBe(true);
});
