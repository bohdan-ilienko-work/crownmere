import { expect, it } from 'vitest';
import { battleConstructionQuote, createBattle, issueBattleOrder, stepBattle, withdrawBattleSide } from './battle';
import type { BattleSide, BattleSpec, BattleState, BattleStructure, BattleTerrain, BattleUnitSpec, LandUnitKind } from './battle';
import { createBattleReplay, stepBattleReplay } from './battle-replay';

function fight(units: BattleUnitSpec[]): BattleState {
  return createBattle({ id: 'specialists', kind: 'field', size: [220, 140], approach: [1, 0], units });
}

function run(battle: BattleState, ticks: number, terrain?: BattleTerrain) {
  for (let tick = 0; tick < ticks; tick++) stepBattle(battle, terrain, []);
}

const soldier = (id: string, side: BattleSide, kind: LandUnitKind, x: number, z = 60): BattleUnitSpec => ({
  id, side, kind, strength: 100, position: [x, z],
});
const structure = (kind: BattleStructure['kind'], side: BattleSide, x: number): BattleStructure => ({
  id: kind, kind, side, position: [x, 60], facing: [1, 0], radius: kind === 'stakes' ? 6 : 7, builderId: 'engineer',
});

it('gives cavalry distinct anti-mounted, anti-infantry and ranged roles', () => {
  function losses(kind: LandUnitKind, foe: LandUnitKind, distance: number) {
    const battle = fight([soldier('own', 'attacker', kind, 60), soldier('enemy', 'defender', foe, 60 + distance)]);
    run(battle, 40);
    return 100 - battle.units[1].strength;
  }
  expect(losses('RS', 'R', 8)).toBeGreaterThan(losses('RW', 'R', 8));
  expect(losses('RW', 'ENG', 8)).toBeGreaterThan(losses('R', 'ENG', 8));
  expect(losses('RB', 'L', 40)).toBe(6);
  expect(losses('RB', 'L', 8)).toBe(2);
  expect(losses('RW', 'L', 40)).toBe(0);
  expect(losses('P', 'RS', 8)).toBe(12);
});

it('lets the ram batter gates and a ballista fire from behind the line', () => {
  const opening: BattleSpec = {
    id: 'new-siege', kind: 'assault', size: [220, 140], approach: [1, 0],
    gate: { position: [110, 60], courtyard: [142, 60], strength: 100, depth: 36, wallWidth: 44, openingWidth: 8 },
    units: [
      soldier('ram', 'attacker', 'RAM', 104),
      soldier('ballista', 'attacker', 'BAL', 60),
      soldier('enemy', 'defender', 'L', 135, 71),
    ],
  };
  const assault = createBattle(opening);
  expect(issueBattleOrder(assault, 'ram', { type: 'attack', targetId: 'enemy' })).toBe(false);
  expect(issueBattleOrder(assault, 'ram', { type: 'gate' })).toBe(true);
  expect(issueBattleOrder(assault, 'ballista', { type: 'gate' })).toBe(true);
  run(assault, 40);
  expect(assault.gateStrength).toBe(70);
  expect(assault.units[1].position).toEqual([60, 60]);

  const ranged = fight([soldier('ballista', 'attacker', 'BAL', 60), soldier('enemy', 'defender', 'L', 132)]);
  run(ranged, 40);
  expect(ranged.units[1].strength).toBe(86);
  const close = fight([soldier('ballista', 'attacker', 'BAL', 60), soldier('enemy', 'defender', 'L', 68)]);
  expect(issueBattleOrder(close, 'ballista', { type: 'attack', targetId: 'enemy' })).toBe(false);
  run(close, 40);
  expect(close.units[1].strength).toBe(100);
  const ramAlone = fight([soldier('ram', 'attacker', 'RAM', 60), soldier('enemy', 'defender', 'L', 132)]);
  run(ramAlone, 1);
  expect(ramAlone.result?.winner).toBe('defender');
});

it('reserves engineer work, consumes materials, restores active work and replays completed structures', () => {
  const opening = fight([soldier('engineer', 'attacker', 'ENG', 45), soldier('enemy', 'defender', 'P', 150, 100)]);
  const battle = createBattle(opening.spec);
  expect(battleConstructionQuote(battle, 'engineer', 'stakes', [38, 60])).toEqual({ error: null, supplies: 3, cost: 1, ticks: 80, radius: 6 });
  expect(battleConstructionQuote(battle, 'engineer', 'stakes', [39, 3]).error).toBeTruthy();
  expect(battleConstructionQuote(battle, 'engineer', 'stakes', [40, 60], { costAt: ([x]) => x < 42 ? Infinity : 1 }).error).toBeTruthy();
  expect(issueBattleOrder(battle, 'enemy', { type: 'build', structure: 'stakes', to: [150, 100] })).toBe(false);
  expect(issueBattleOrder(battle, 'engineer', { type: 'build', structure: 'stakes', to: [38, 60] })).toBe(true);

  run(battle, 1);
  expect(battle.units[0]).toMatchObject({ supplies: 2, construction: { startedTick: 1, completeTick: 81 } });
  const saved = JSON.parse(JSON.stringify(battle)) as BattleState;
  run(battle, 79);
  expect(battle.structures).toBeUndefined();
  run(saved, 80);
  run(battle, 1);
  expect(saved).toEqual(battle);
  expect(battle.structures).toMatchObject([{ kind: 'stakes', position: [38, 60], radius: 6, builderId: 'engineer' }]);
  expect(battleConstructionQuote(battle, 'engineer', 'earthwork', [38, 60]).error).toBe('Site occupied.');
  expect(issueBattleOrder(battle, 'engineer', { type: 'build', structure: 'earthwork', to: [52, 60] })).toBe(true);
  run(battle, 121);
  expect(battle.structures?.map(({ kind }) => kind)).toEqual(['stakes', 'earthwork']);
  expect(battle.units[0]).toMatchObject({ supplies: 0, order: { type: 'hold' } });
  expect(battleConstructionQuote(battle, 'engineer', 'stakes', [45, 70]).error).toBe('Insufficient materials.');

  withdrawBattleSide(battle, 'defender');
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: battle })!;
  while (replay.status === 'running') stepBattleReplay(replay);
  expect(replay.status).toBe('complete');
  expect(replay.state).toEqual(battle);
});

it('does not complete construction after damaging enemy fire or a replacement order', () => {
  const underFire = fight([soldier('engineer', 'attacker', 'ENG', 45), soldier('bow', 'defender', 'B', 80)]);
  expect(issueBattleOrder(underFire, 'engineer', { type: 'build', structure: 'stakes', to: [52, 60] })).toBe(true);
  run(underFire, 81);
  expect(underFire.structures).toBeUndefined();
  expect(underFire.units[0]).toMatchObject({ supplies: 2, order: { type: 'hold' } });
  expect(underFire.units[0].construction).toBeUndefined();

  const cancelled = fight([soldier('engineer', 'attacker', 'ENG', 45), soldier('foe', 'defender', 'P', 140)]);
  expect(issueBattleOrder(cancelled, 'engineer', { type: 'build', structure: 'earthwork', to: [52, 60] })).toBe(true);
  run(cancelled, 20);
  expect(issueBattleOrder(cancelled, 'engineer', { type: 'move', to: [65, 60] })).toBe(true);
  run(cancelled, 130);
  expect(cancelled.structures).toBeUndefined();
  expect(cancelled.units[0]).toMatchObject({ supplies: 1, position: [65, 60] });
});

it('walks around blocked terrain to a marked work site, spends on arrival and replays the march', () => {
  const terrain: BattleTerrain = { costAt: ([x, z]) => x >= 53 && x <= 60 && z < 93 ? Infinity : 1 };
  const opening = fight([soldier('engineer', 'attacker', 'ENG', 40), soldier('enemy', 'defender', 'P', 150, 100)]);
  const battle = structuredClone(opening);
  const order = { type: 'build', structure: 'stakes', to: [98, 60] } as const;
  const quoted = battleConstructionQuote(battle, 'engineer', order.structure, order.to, terrain);
  expect(quoted).toMatchObject({ error: null, supplies: 3, cost: 1 });
  expect(quoted.path?.some(([, z]) => z >= 93)).toBe(true);
  expect(issueBattleOrder(battle, 'engineer', order, terrain)).toBe(true);
  run(battle, 30, terrain);
  expect(battle.units[0].position).not.toEqual([40, 60]);
  expect(battle.units[0]).toMatchObject({ order, supplies: 3 });
  expect(battle.units[0].construction).toBeUndefined();
  const saved = structuredClone(battle);
  const before = battle.tick;
  while (!battle.units[0].construction && battle.units[0].order.type === 'build' && battle.tick < 600) run(battle, 1, terrain);
  expect(battle.units[0]).toMatchObject({ supplies: 2, position: quoted.destination, destination: null });
  expect(battle.units[0].construction).toMatchObject({ position: order.to, startedTick: battle.tick, completeTick: battle.tick + 80 });
  run(battle, 79, terrain);
  expect(battle.structures).toBeUndefined();
  run(battle, 1, terrain);
  run(saved, battle.tick - before, terrain);
  expect(saved).toEqual(battle);
  expect(battle.structures).toMatchObject([{ kind: 'stakes', position: order.to, builderId: 'engineer' }]);
  withdrawBattleSide(battle, 'defender');
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: battle }, terrain)!;
  while (replay.status === 'running') stepBattleReplay(replay);
  expect(replay.status).toBe('complete');
  expect(replay.state).toEqual(battle);
});

it('checks remote access, reserves the footprint en route and spends nothing when the march is interrupted', () => {
  const battle = fight([soldier('engineer', 'attacker', 'ENG', 40), soldier('helper', 'attacker', 'ENG', 35, 83),
    soldier('foe', 'defender', 'P', 127)]);
  const order = { type: 'build', structure: 'earthwork', to: [97, 60] } as const;
  const impassable: BattleTerrain = { costAt: ([x]) => x >= 53 && x <= 60 ? Infinity : 1 };
  expect(battleConstructionQuote(battle, 'engineer', order.structure, order.to, impassable).error).toBe('There is no clear route to the work site.');
  expect(issueBattleOrder(battle, 'engineer', order, impassable)).toBe(false);
  expect(issueBattleOrder(battle, 'engineer', order)).toBe(true);
  expect(issueBattleOrder(battle, 'helper', order)).toBe(false);
  run(battle, 1);
  expect(issueBattleOrder(battle, 'helper', order)).toBe(false);
  expect(issueBattleOrder(battle, 'foe', { type: 'move', to: [101, 60] })).toBe(true);
  run(battle, 140);
  expect(battle.units[0]).toMatchObject({ supplies: 3, order: { type: 'hold' } });
  expect(battle.units[0].construction).toBeUndefined();
  expect(battle.structures).toBeUndefined();
});

it('stakes slow enemy cavalry and blunt melee charges while earthworks cover defenders from arrows', () => {
  function advance(kind: LandUnitKind, owner: BattleSide) {
    const battle = fight([soldier('mover', 'attacker', kind, 45), soldier('foe', 'defender', 'P', 140)]);
    battle.structures = [structure('stakes', owner, 51)];
    expect(issueBattleOrder(battle, 'mover', { type: 'move', to: [88, 60] })).toBe(true);
    run(battle, 20);
    return battle.units[0].position[0] - 45;
  }
  expect(advance('RS', 'defender')).toBeLessThan(advance('RS', 'attacker'));
  expect(advance('L', 'defender')).toBeCloseTo(advance('L', 'attacker'));

  function damage(kind: LandUnitKind, x: number, cover?: BattleStructure) {
    const battle = fight([soldier('own', 'attacker', kind, 60), soldier('foe', 'defender', 'L', x)]);
    if (cover) battle.structures = [cover];
    run(battle, 40);
    return 100 - battle.units[1].strength;
  }
  expect(damage('RW', 68, structure('stakes', 'defender', 68))).toBeLessThan(damage('RW', 68));
  expect(damage('RB', 93, structure('earthwork', 'defender', 93))).toBeLessThan(damage('RB', 93));
  expect(damage('L', 68, structure('earthwork', 'defender', 68))).toBe(damage('L', 68));
});

it('lets a defending engineer build one safe work in response to the visible enemy', () => {
  function simulate(foe: LandUnitKind, x: number) {
    const battle = fight([soldier('engineer', 'defender', 'ENG', 150), soldier('foe', 'attacker', foe, x)]);
    for (let tick = 0; tick < 220; tick++) stepBattle(battle, undefined, ['defender']);
    return battle;
  }
  const cavalry = simulate('RS', 50);
  expect(cavalry.structures).toMatchObject([{ kind: 'stakes', side: 'defender', position: [139, 60] }]);
  expect(cavalry.units[0].supplies).toBe(2);
  withdrawBattleSide(cavalry, 'attacker');
  const replay = createBattleReplay({ kind: 'land', state: createBattle(cavalry.spec) }, { kind: 'land', state: cavalry })!;
  while (replay.status === 'running') stepBattleReplay(replay);
  expect(replay.status).toBe('complete');
  const archers = simulate('B', 20);
  expect(archers.structures).toMatchObject([{ kind: 'earthwork', side: 'defender' }]);
  expect(archers.units[0].supplies).toBe(1);
  const pressed = simulate('RS', 115);
  expect(pressed.structures).toBeUndefined();
  expect(pressed.units[0].supplies).toBe(3);
});
