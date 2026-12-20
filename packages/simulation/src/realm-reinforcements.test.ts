import { expect, it } from 'vitest';
import { createBattle, stepBattle } from './battle';
import { findBattleRoute, insideBattleCourt } from './battle-navigation';
import { declareWar } from './diplomacy';
import { createRealm } from './realm';
import { authorizedRealmRoute, prepareRealmLandBattle, province, realmBattleTerrain } from './realm-land';
import type { RealmArmy } from './realm-model';

function fixture() {
  const state = createRealm({ player: 1, opponents: [2, 3], difficulty: 'current' });
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  const city = state.cities.find(({ id }) => id === 'P11')!;
  city.owner = 2;
  const army = (id: string, faction: number, position: RealmArmy['position']): RealmArmy => ({
    id, faction, position, movement: 70, retreated: false, cityId: null, siegeCityId: null, commanderId: '',
    units: [{ id: id + '-pikes', kind: 'P', strength: 83 }, { id: id + '-bows', kind: 'B', strength: 91 }],
  });
  const a = army('main-a', 1, [934, 552]);
  const b = army('main-b', 2, province(city.id).gate);
  const left = army('left', 1, [919, 552]);
  const right = army('right', 2, [964, 552]);
  state.armies = [a, b, left, right];
  return { state, city, a, b, left, right, army };
}

it.each(['field', 'assault'] as const)('brings local armies from both flanks into a %s battle after a real march', (mode) => {
  const { state, city, a, b, left, right } = fixture();
  if (mode === 'assault') { b.cityId = city.id; city.armyId = b.id; }
  const match = prepareRealmLandBattle(state, 'relief', a, mode, b, mode === 'assault' ? city : undefined)!;
  const waves = match.battle.reinforcements!;
  expect(waves.map(({ side, armyId }) => [side, armyId])).toEqual([['attacker', left.id], ['defender', right.id]]);
  const [early, late] = waves;
  expect(early.arrivalTick).toBeLessThan(late.arrivalTick);
  const terrain = realmBattleTerrain(match);
  const fight = createBattle(match.battle);
  for (const wave of waves) for (const { id, position } of wave.units) {
    expect(fight.units.some((u) => u.id === id)).toBe(false);
    expect(position[0] < match.battle.meeting![0]).toBe(wave === early);
    expect(insideBattleCourt(fight, position)).toBe(false);
    expect(findBattleRoute(fight, position, match.battle.units[0].position, terrain)).toBeTruthy();
  }
  while (fight.tick < late.arrivalTick && !fight.result) stepBattle(fight, terrain, []);
  expect(fight.arrivedReinforcements).toEqual(['left', 'right']);
  expect(fight.units.filter((u) => u.reinforcementArmyId).map((u) => u.id)).toEqual([...left.units, ...right.units].map((u) => u.id));
}, 15000);

it('excludes missing routes, distant armies, late retreaters, third parties, embarked and committed groups', () => {
  const { state, city, a, b, left, right, army } = fixture();
  left.position = [965, 524];
  expect(authorizedRealmRoute(state, 1, left.position, b.position, 2)).toBeNull();
  right.retreated = true;
  state.armies.push(army('third', 3, [919, 552]), army('far', 1, [873, 552]),
    { ...army('transport', 1, [919, 552]), embarkedOn: 'fleet' },
    { ...army('elsewhere', 2, [919, 552]), siegeCityId: 'P01' },
    { ...army('garrison', 2, [919, 552]), cityId: 'P01' },
    { ...army('detained', 1, [919, 552]), held: true });
  const match = prepareRealmLandBattle(state, 'closed', a, 'assault', b, city)!;
  expect(match.battle.reinforcements).toBeUndefined();
});
