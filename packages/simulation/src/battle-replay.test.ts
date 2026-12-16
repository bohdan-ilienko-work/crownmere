import { describe, expect, it } from 'vitest';
import { createBattle, issueBattleOrder, stepBattle, withdrawBattleSide } from './battle';
import type { BattleSpec } from './battle';
import { createBattleReplay, stepBattleReplay } from './battle-replay';
import type { BattleReplaySession } from './battle-replay';
import { createNavalBattle, issueNavalOrder, stepNavalBattle, withdrawNavalSide } from './naval-battle';
import type { NavalBattleSpec } from './naval-battle';

const openWater = { costAt: () => 1 };

function run(replay: BattleReplaySession | null): BattleReplaySession {
  expect(replay).not.toBeNull();
  while (replay!.status === 'running') stepBattleReplay(replay!);
  return replay!;
}

describe('recorded combat replay', () => {
  it('replays the actual land deployment, orders and gate transition through the committed result', () => {
    const spec: BattleSpec = {
      id: 'real-opening', kind: 'assault', size: [220, 140], approach: [1, 0],
      gate: { position: [110, 70], courtyard: [142, 70], strength: 2, depth: 36, wallWidth: 44, openingWidth: 8 },
      units: [
        { id: 'frogs', side: 'attacker', kind: 'L', strength: 100, position: [96, 70] },
        { id: 'guard', side: 'defender', kind: 'P', strength: 42, position: [132, 70] },
      ],
    };
    const played = createBattle(spec);
    played.units[0].position = [103, 70];
    const opening = JSON.parse(JSON.stringify(played)) as typeof played;
    expect(issueBattleOrder(played, 'frogs', { type: 'gate' })).toBe(true);
    while (!played.result) stepBattle(played, undefined, ['defender']);
    expect(played.logs).toContainEqual({ type: 'gate-open', tick: 40 });
    expect(played.logs.some((event) => event.type === 'order' && event.internal)).toBe(true);

    const playback = run(createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: played }));
    expect(playback.status).toBe('complete');
    expect(playback.state).toEqual(played);
    expect(opening).toMatchObject({ tick: 0, logs: [], units: [{ position: [103, 70] }, { position: [132, 70] }] });
  });

  it('replays naval destinations reserved by an order that was replaced while paused', () => {
    const spec: NavalBattleSpec = {
      id: 'naval-queue', field: { origin: [0, 0], size: [120, 90] }, size: [480, 360], meeting: [240, 180], approach: [1, 0],
      ships: [
        { id: 'a', side: 'attacker', kind: 'boat', condition: 100, position: [100, 160] },
        { id: 'b', side: 'attacker', kind: 'swift', condition: 100, position: [100, 180] },
        { id: 'c', side: 'defender', kind: 'barge', condition: 100, position: [360, 180] },
      ],
    };
    const opening = createNavalBattle(spec);
    const played = createNavalBattle(spec);
    expect(issueNavalOrder(played, 'a', { type: 'move', to: [210, 180] }, openWater)).toBe(true);
    expect(issueNavalOrder(played, 'b', { type: 'move', to: [210, 180] }, openWater)).toBe(true);
    expect(issueNavalOrder(played, 'a', { type: 'move', to: [210, 120] }, openWater)).toBe(true);
    while (played.tick < 120) stepNavalBattle(played, openWater, ['defender']);
    withdrawNavalSide(played, 'defender');

    const playback = run(createBattleReplay({ kind: 'naval', state: opening }, { kind: 'naval', state: played }, openWater));
    expect(playback.status).toBe('complete');
    expect(playback.state).toEqual(played);
    expect(playback.state.result).toMatchObject({ tick: 120, winner: 'attacker', reason: 'withdrawal' });
    expect(opening.tick).toBe(0);
  });

  it('shows a withdrawal before the first tick and rejects a different committed outcome', () => {
    const spec: BattleSpec = {
      id: 'withdrawn', kind: 'field', size: [220, 140], approach: [1, 0], units: [
        { id: 'a', side: 'attacker', kind: 'L', strength: 100, position: [50, 70] },
        { id: 'b', side: 'defender', kind: 'P', strength: 100, position: [170, 70] },
      ],
    };
    const opening = createBattle(spec);
    const played = createBattle(spec);
    withdrawBattleSide(played, 'attacker');
    const complete = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: played });
    expect(complete).toMatchObject({ status: 'complete', state: { tick: 0, result: { reason: 'withdrawal', winner: 'defender' } } });
    played.result!.units.a = 60;
    expect(createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: played })?.status).toBe('mismatch');
  });
});
