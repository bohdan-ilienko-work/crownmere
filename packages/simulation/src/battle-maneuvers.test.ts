import { describe, expect, it } from 'vitest';
import {
  battleDurationTicks, battleUnitCombatKind, battleUnitFigureLimit, battleUnitIsMounted, configureBattleDeployment, createBattle,
  issueBattleOrder, stepBattle, withdrawBattleSide,
} from './battle';
import type { BattleSpec } from './battle';
import { createBattleReplay, stepBattleReplay } from './battle-replay';
import { createNavalBattle, navalBattleDurationTicks, stepNavalBattle } from './naval-battle';
import type { NavalBattleSpec } from './naval-battle';

const flat = { costAt: () => 1 };
const land: BattleSpec = {
  id: 'maneuvers', kind: 'field', tacticalRules: 'paced', size: [800, 200], approach: [1, 0],
  units: [
    { id: 'riders', side: 'attacker', kind: 'RS', strength: 100, position: [50, 50] },
    { id: 'guard', side: 'defender', kind: 'P', strength: 100, position: [750, 150] },
  ],
};

describe('tactical maneuvers', () => {
  it('keeps the queued destination while changing pace and formation, and recovers after stopping', () => {
    const walking = createBattle(land);
    const running = createBattle(land);
    const destination = [400, 50] as const;
    for (const battle of [walking, running]) {
      expect(issueBattleOrder(battle, 'riders', { type: 'move', to: destination }, flat)).toBe(true);
    }

    expect(issueBattleOrder(running, 'riders', { type: 'pace', pace: 'run' })).toBe(true);
    expect(issueBattleOrder(running, 'riders', { type: 'formation', formation: 'column' })).toBe(true);
    for (let tick = 0; tick < 160; tick++) {
      stepBattle(walking, flat, []);
      stepBattle(running, flat, []);
    }
    const rider = running.units[0];
    expect(rider).toMatchObject({ destination, formation: 'column', pace: 'run' });
    expect(rider.position[0]).toBeGreaterThan(walking.units[0].position[0] + 30);
    expect(walking.units[0].fatigue ?? 0).toBe(0);
    const fatigue = rider.fatigue!;
    expect(fatigue).toBeGreaterThan(12);
    expect(issueBattleOrder(running, rider.id, { type: 'hold' })).toBe(true);
    for (let tick = 0; tick < 100; tick++) stepBattle(running, flat, []);
    expect(rider.fatigue!).toBeLessThan(fatigue);
  });

  it('keeps dismounted cavalry in its campaign roster and replays its changed combat profile and orders', () => {
    const battle = createBattle(land);
    const rider = battle.units[0];
    expect(configureBattleDeployment(battle, rider.id, { type: 'formation', formation: 'column' })).toBe(true);
    const opening = structuredClone(battle);
    const destination = [250, 50] as const;

    expect(issueBattleOrder(battle, rider.id, { type: 'dismount' })).toBe(true);
    expect(issueBattleOrder(battle, rider.id, { type: 'move', to: destination }, flat)).toBe(true);
    expect(issueBattleOrder(battle, rider.id, { type: 'pace', pace: 'run' })).toBe(true);
    for (let tick = 0; tick < 120; tick++) stepBattle(battle, flat, []);
    expect(rider).toMatchObject({ kind: 'RS', dismounted: true, destination });
    expect(battleUnitCombatKind(rider)).toBe('P');
    expect(battleUnitIsMounted(rider)).toBe(false);
    expect(battleUnitFigureLimit(rider)).toBe(40);
    expect(issueBattleOrder(battle, rider.id, { type: 'dismount' })).toBe(false);
    withdrawBattleSide(battle, 'defender');

    const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: battle }, flat)!;
    while (replay.status === 'running') stepBattleReplay(replay);
    expect(replay.status).toBe('complete');
    expect(replay.state).toEqual(battle);
  });

  it('ends new land and sea battles at ten minutes and retains the original clock for saved openings', () => {
    const naval: NavalBattleSpec = {
      id: 'maneuvers-sea', tacticalRules: 'paced', field: { origin: [0, 0], size: [200, 50] }, size: [800, 200],
      approach: [1, 0], meeting: [400, 100],
      ships: [
        { id: 'a', side: 'attacker', kind: 'boat', condition: 100, position: [50, 50] },
        { id: 'b', side: 'defender', kind: 'boat', condition: 100, position: [750, 150] },
      ],
    };
    const landBattle = createBattle(land);
    const seaBattle = createNavalBattle(naval);
    landBattle.tick = seaBattle.tick = 11_998;
    stepBattle(landBattle, flat, []);
    stepNavalBattle(seaBattle, flat, []);
    expect(landBattle.result).toBeNull();
    expect(seaBattle.result).toBeNull();

    stepBattle(landBattle, flat, []);
    stepNavalBattle(seaBattle, flat, []);
    expect(landBattle.result).toMatchObject({ reason: 'timeout', tick: 12_000 });
    expect(seaBattle.result).toMatchObject({ reason: 'timeout', tick: 12_000 });
    expect(battleDurationTicks({ ...land, tacticalRules: undefined })).toBe(3_600);
    expect(navalBattleDurationTicks({ ...naval, tacticalRules: undefined })).toBe(3_000);
  });
});
