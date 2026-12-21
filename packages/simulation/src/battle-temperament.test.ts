import { expect, it } from 'vitest';
import { createBattle, stepBattle, withdrawBattleSide } from './battle';
import type { BattleAITemperament, BattleSpec } from './battle';
import { createBattleReplay, stepBattleReplay } from './battle-replay';
import { heroForGroup } from './heroes';
import { createRealm } from './realm';
import { prepareRealmLandBattle } from './realm-land';

const plain = { costAt: () => 1 };

function field(temperament?: BattleAITemperament): BattleSpec {
  return {
    id: 'command-temperament', kind: 'field', size: [220, 180], approach: [1, 0],
    ...(temperament ? { aiTemperaments: { attacker: temperament, defender: temperament } } : {}),
    units: [
      { id: 'vanguard', side: 'attacker', kind: 'P', strength: 100, position: [72, 90] },
      { id: 'support', side: 'attacker', kind: 'L', strength: 100, position: [44, 90] },
      { id: 'defender', side: 'defender', kind: 'L', strength: 100, position: [165, 90] },
    ],
  };
}

it('gives a cautious army time to close up without delaying the following formations', () => {
  const careful = createBattle(field('cautious'));
  const balanced = createBattle(field('balanced'));
  const legacy = createBattle(field());
  for (const battle of [careful, balanced, legacy]) stepBattle(battle, plain, ['attacker']);
  expect(careful.units[0].order.type).toBe('hold');
  expect(careful.units[1].order.type).toBe('attack');
  expect(legacy.units).toEqual(balanced.units);
  expect(balanced.units[0].order.type).toBe('attack');
  for (let tick = 0; tick < 105; tick++) stepBattle(careful, plain, ['attacker']);
  expect(careful.units[0].order.type).toBe('attack');
});

it('lets an aggressive defender countercharge and preserves the decision in a replay', () => {
  const spec = field('aggressive');
  spec.units[2].position = [120, 90];
  const opening = createBattle(spec);
  const played = structuredClone(opening);
  const quiet = createBattle({ ...spec, aiTemperaments: { defender: 'cautious' } });
  stepBattle(played, plain, ['defender']);
  stepBattle(quiet, plain, ['defender']);
  expect(played.units[2].order).toEqual({ type: 'attack', targetId: 'vanguard' });
  expect(quiet.units[2].order.type).toBe('hold');
  for (let tick = 0; tick < 40; tick++) stepBattle(played, plain, ['defender']);
  withdrawBattleSide(played, 'attacker');
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: played }, plain)!;
  while (replay.status === 'running') stepBattleReplay(replay);
  expect(replay.status).toBe('complete');
  expect(replay.state).toEqual(played);
});

it('uses a general’s style first and the ruler’s temperament when the army has no general', () => {
  const realm = createRealm({ player: 1, opponents: [4] });
  const [attacker, defender] = realm.armies;
  attacker.position = [382, 113];
  defender.position = [388, 108];
  const commander = heroForGroup(realm.heroes, attacker.id)!;
  commander.trait = 'initiative';
  const styles = () => prepareRealmLandBattle(realm, 'leadership', attacker, 'field', defender)!.battle.aiTemperaments;
  expect(styles()).toEqual({ attacker: 'aggressive', defender: 'cautious' });
  commander.trait = 'careful';
  expect(styles()?.attacker).toBe('cautious');
  commander.groupId = null;
  attacker.commanderId = '';
  expect(styles()?.attacker).toBe('balanced');
});
