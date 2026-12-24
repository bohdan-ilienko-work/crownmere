import { describe, expect, it } from 'vitest';
import type { Point } from './atlas';
import { distance } from './battle-navigation';
import { createBattleReplay, stepBattleReplay } from './battle-replay';
import {
  autoResolveNavalBattle, createNavalBattle, issueNavalOrder, NAVAL_CIRCLE_RADIUS, NAVAL_HOLD_TICKS, stepNavalBattle,
} from './naval-battle';
import type { NavalBattleSpec, NavalShipSpec } from './naval-battle';
import { createTacticalScenario } from './tactical-scenarios';

const open = { costAt: () => 1 };

function ship(id: string, side: NavalShipSpec['side'], kind: NavalShipSpec['kind'], x: number, y = 180, condition = 100): NavalShipSpec {
  return { id, side, kind, condition, position: [x, y] };
}

function sea(...ships: NavalShipSpec[]): NavalBattleSpec {
  return { id: 'channel', tacticalRules: 'paced', meeting: [240, 180], size: [480, 360],
    approach: [1, 0], field: { origin: [0, 0], size: [120, 90] }, ships };
}

describe('naval command', () => {
  it('closes the gap when tied on opposite edges instead of waiting for a timeout', () => {
    const spec = sea(ship('a', 'attacker', 'boat', 216), ship('b', 'defender', 'boat', 264));
    const battle = autoResolveNavalBattle(spec, open);
    expect(battle.logs.some(event => event.type === 'contest')).toBe(true);
    expect(battle.result?.reason).toBe('mutual-destruction');
  });

  it('keeps the heavier ship inside while winning by control', () => {
    const state = createNavalBattle(sea(ship('a', 'attacker', 'barge', 216), ship('b', 'defender', 'boat', 264)));
    for (let i = 0; i < NAVAL_HOLD_TICKS; i++) stepNavalBattle(state, open, ['attacker']);
    expect(state.result).toMatchObject({ winner: 'attacker', reason: 'circle' });
    expect(state.ships[0].position).toEqual([216, 180]);
  });

  it.each([-1, 1])('sends a swift around the shoal on wing %d while a barge anchors the objective', side => {
    const state = createNavalBattle(sea(
      ship('a', 'attacker', 'barge', 160), ship('b', 'attacker', 'swift', 160, 190), ship('c', 'defender', 'boat', 320),
    ));
    const shoals = { costAt: ([, y]: Point) => (y - 180) * side > 10 ? 2 : 1 };
    stepNavalBattle(state, shoals, ['attacker']);
    const [barge, swift] = state.ships;
    expect(distance(barge.destination!, state.spec.meeting)).toBeLessThan(NAVAL_CIRCLE_RADIUS);
    expect((swift.destination![1] - 180) * side).toBeLessThan(-NAVAL_CIRCLE_RADIUS);
  });

  it('breaks off a flank to interrupt an imminent capture', () => {
    const state = createNavalBattle(sea(
      ship('a', 'attacker', 'swift', 180), ship('b', 'attacker', 'barge', 140), ship('c', 'defender', 'boat', 240),
    ));
    issueNavalOrder(state, 'a', { type: 'move', to: [225, 210] }, open);
    while (state.tick < 300) stepNavalBattle(state, open, []);
    expect(state.holdTicks.defender).toBe(300);
    while (state.tick < NAVAL_HOLD_TICKS) stepNavalBattle(state, open, ['attacker']);
    expect(state.result).toBeNull();
    expect(state.holdTicks.defender).toBe(0);
  });

  it('finishes a crippled target without wasting both salvos', () => {
    const state = createNavalBattle(sea(
      ship('a', 'attacker', 'boat', 230, 175), ship('b', 'attacker', 'boat', 230, 185),
      ship('c', 'defender', 'boat', 240, 180, 5), ship('d', 'defender', 'boat', 240, 187),
    ));
    for (let i = 0; i < 20; i++) stepNavalBattle(state, open, ['attacker']);
    expect(state.ships.slice(2).map(s => s.condition)).toEqual([0, 95]);
  });

  it('lets a cautious captain retreat behind support without abandoning the objective', () => {
    const spec = sea(ship('a', 'attacker', 'boat', 240, 180, 32),
      ship('b', 'attacker', 'barge', 225), ship('c', 'defender', 'boat', 252));
    function captain(attacker: 'aggressive' | 'cautious') {
      const state = createNavalBattle({ ...spec, aiTemperaments: { attacker } });
      stepNavalBattle(state, open, ['attacker']);
      return state.ships[0];
    }
    const cautious = captain('cautious');
    expect(cautious.order.type).toBe('move');
    expect(distance(cautious.destination!, spec.meeting)).toBeLessThan(NAVAL_CIRCLE_RADIUS);
    expect(captain('aggressive').order).toEqual({ type: 'contest', targetId: 'c' });
  });

  it('rejoins a clear course when another hull blocks the bend just behind it', () => {
    const state = createNavalBattle(sea(
      ship('a', 'attacker', 'boat', 191), ship('b', 'attacker', 'barge', 185), ship('c', 'defender', 'boat', 320),
    ));
    const vessel = state.ships[0];
    vessel.order = { type: 'move', to: [230, 180] };
    vessel.path = [[189, 180], vessel.order.to];
    stepNavalBattle(state, open, []);
    expect(vessel.position[0]).toBeGreaterThan(191);
  });

  it.each(['cedar-strait', 'fog-bay', 'azure-shoals', 'southern-convoy'])('engages and replays %s', id => {
    const pending = createTacticalScenario(id)?.pending;
    if (pending?.kind !== 'naval') throw new Error('Expected naval battle.');
    const opening = createNavalBattle(pending.spec);
    for (const vessel of opening.ships) {
      expect(distance(vessel.position, pending.spec.meeting), vessel.id).toBeGreaterThan(NAVAL_CIRCLE_RADIUS);
    }
    const end = autoResolveNavalBattle(pending.spec);
    expect(end.result?.reason).not.toBe('timeout');
    expect(end.logs.some(event => event.type === 'contest')).toBe(true);
    const replay = createBattleReplay({ kind: 'naval', state: opening }, { kind: 'naval', state: end })!;
    while (replay.status === 'running') stepBattleReplay(replay);
    expect(replay.status).toBe('complete');
  });
});
