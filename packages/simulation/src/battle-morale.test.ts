import { expect, it } from 'vitest';
import { battleUnitCanAct, battleUnitFigureLimit, createBattle, issueBattleOrder, stepBattle, withdrawBattleSide } from './battle';
import type { BattleSpec, BattleTerrain, BattleUnitSpec } from './battle';
import { createBattleReplay, stepBattleReplay } from './battle-replay';
import { actRealm, createRealm } from './realm';
import { prepareRealmLandBattle } from './realm-land';

const field = (units: BattleUnitSpec[]): BattleSpec => ({
  id: 'morale-field', kind: 'field', size: [220, 140], approach: [1, 0], units, moraleRules: 'witness',
});

const advance = (battle: ReturnType<typeof createBattle>, ticks: number, terrain?: BattleTerrain) => {
  for (let tick = 0; tick < ticks; tick++) stepBattle(battle, terrain, []);
};

it('routes a shaken squad before lethal losses and leaves its survivors in the result', () => {
  const opening = field([
    { id: 'squad', side: 'attacker', kind: 'L', strength: 100, morale: 25, position: [92, 70] },
    { id: 'enemy', side: 'defender', kind: 'H', strength: 100, position: [100, 70] },
  ]);
  const battle = createBattle(opening);
  advance(battle, 40);
  expect(battle.units[0]).toMatchObject({ routed: true, strength: 89, morale: 16 });
  expect(battleUnitCanAct(battle.units[0])).toBe(false);
  expect(battle.result).toMatchObject({ winner: 'defender', reason: 'attacker-routed', units: { squad: 89 } });
  expect(battle.logs.filter(({ type }) => type === 'rout')).toEqual([{ type: 'rout', unitId: 'squad', tick: 40 }]);

  const legacy = createBattle({ ...opening, moraleRules: undefined });
  advance(legacy, 40);
  expect(legacy.result).toBeNull();
  expect(battleUnitCanAct(legacy.units[0])).toBe(true);
});

it('adds morale pressure while fighting outnumbered even if only one nearby enemy lands a hit', () => {
  const fighters: BattleUnitSpec[] = [
    { id: 'line', side: 'attacker', kind: 'L', strength: 100, morale: 60, position: [92, 70] },
    { id: 'enemy', side: 'defender', kind: 'H', strength: 100, position: [100, 70] },
    { id: 'reserve', side: 'defender', kind: 'P', strength: 100, position: [110, 75] },
  ];
  const outnumbered = createBattle(field(fighters));
  advance(outnumbered, 39);
  expect(outnumbered.units[0].morale).toBe(60);
  advance(outnumbered, 1);
  expect(outnumbered.logs).toContainEqual({ type: 'clash', tick: 40, unitId: 'line', strength: 89, morale: 47, pressure: 4 });

  const supported = createBattle(field([...fighters,
    { id: 'ally', side: 'attacker', kind: 'P', strength: 100, position: [79, 74] },
  ]));
  advance(supported, 40);
  expect(supported.units[0]).toMatchObject({ strength: 89, morale: 51 });

  const screened = createBattle(field(fighters));
  advance(screened, 40, { costAt: () => 1, blocksSight: (_from, to) => to[0] === 110 });
  expect(screened.units[0]).toMatchObject({ strength: 89, morale: 51 });

  const legacy = createBattle({ ...field(fighters), moraleRules: undefined });
  advance(legacy, 40);
  expect(legacy.units[0]).toMatchObject({ strength: 89, morale: 51 });
});

it('keeps a fresh formation in the fight through overlapping long-range fire', () => {
  const spec = field([
    { id: 'line', side: 'attacker', kind: 'L', strength: 100, position: [85, 70] },
    ...[54, 64, 76, 86].map((y): BattleUnitSpec => ({ id: `bow-${y}`, side: 'defender', kind: 'B', strength: 100, position: [135, y] })),
  ]);
  const original = createBattle(spec);
  const paced = createBattle({ ...spec, rangedRules: 'falloff' });
  advance(original, 120);
  advance(paced, 120);
  expect(original.units[0].routed).toBe(true);
  expect(paced.units[0].routed).toBeUndefined();
  expect(paced.units[0].strength).toBeGreaterThan(60);
  expect(paced.units[0].strength).toBeLessThan(100);
  expect(paced.units[0].morale).toBeGreaterThan(50);
});

it('still routs a depleted line under sustained close arrows and records the actual shots in a replay', () => {
  const spec: BattleSpec = { ...field([
    { id: 'line', side: 'attacker', kind: 'L', strength: 54, morale: 38, position: [85, 70] },
    { id: 'reserve', side: 'attacker', kind: 'P', strength: 100, position: [64, 70] },
    ...[62, 70, 78].map((y): BattleUnitSpec => ({ id: `bow-${y}`, side: 'defender', kind: 'B', strength: 100, position: [109, y] })),
  ]), rangedRules: 'falloff' };
  const opening = createBattle(spec);
  const battle = createBattle(spec);
  advance(battle, 160);
  expect(battle.units[0].routed).toBe(true);
  expect(battle.units[0].strength).toBeGreaterThan(0);
  expect(battle.logs).toContainEqual({ type: 'ranged-shot', tick: 40, unitId: 'bow-70', targetId: 'line', projectile: 'arrow',
    from: [109, 70], to: [85, 70], fromElevation: 1.1, toElevation: 1 });
  expect(battle.logs.find(({ type }) => type === 'morale-shock')).toMatchObject({ unitId: 'reserve', loss: 3 });

  withdrawBattleSide(battle, 'attacker');
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: battle })!;
  while (replay.status === 'running') stepBattleReplay(replay);
  expect(replay.status).toBe('complete');
  expect(replay.state).toEqual(battle);
});

it('shocks only nearby visible witnesses behind a beaten squad and does not cascade', () => {
  const terrain: BattleTerrain = {
    costAt: () => 1,
    blocksSight: (from, to) => from[1] === 60 && to[0] === 92,
  };
  const battle = createBattle(field([
    { id: 'front', side: 'attacker', kind: 'L', strength: 100, morale: 25, position: [92, 70] },
    { id: 'witness', side: 'attacker', kind: 'P', strength: 100, morale: 23, position: [72, 76] },
    { id: 'distant', side: 'attacker', kind: 'P', strength: 100, morale: 60, position: [47, 76] },
    { id: 'ahead', side: 'attacker', kind: 'P', strength: 100, morale: 60, position: [100, 94] },
    { id: 'screened', side: 'attacker', kind: 'P', strength: 100, morale: 60, position: [72, 60] },
    { id: 'enemy', side: 'defender', kind: 'H', strength: 100, position: [100, 70] },
  ]));
  advance(battle, 40, terrain);
  expect(battle.result).toBeNull();
  expect(battle.units[1]).toMatchObject({ routed: true, strength: 100, morale: 17 });
  expect(battle.units.slice(2, 5).map(({ morale }) => morale)).toEqual([60, 60, 60]);
  expect(issueBattleOrder(battle, 'front', { type: 'move', to: [150, 80] }, terrain)).toBe(false);
  advance(battle, 95, terrain);
  expect(battle.units[0].position[0]).toBeLessThan(80);
  expect(battle.logs.filter(({ type }) => type === 'morale-shock')).toEqual([
    { type: 'morale-shock', tick: 40, unitId: 'witness', sources: ['front'], loss: 6, morale: 17 },
  ]);
  expect(battle.logs.filter((event) => event.type === 'rout').map(({ unitId }) => unitId)).toEqual(['front', 'witness']);
});

it('shows a larger commander shock to nearby allies in any direction and replays the rout', () => {
  const spec = field([
    { id: 'escort', side: 'attacker', kind: 'R', strength: 100, morale: 19, position: [90, 60],
      commander: { id: 'hero', name: 'Commander' } },
    { id: 'front-witness', side: 'attacker', kind: 'P', strength: 100, morale: 60, position: [101, 86] },
    { id: 'distant', side: 'attacker', kind: 'P', strength: 100, morale: 60, position: [120, 107] },
    { id: 'enemy', side: 'defender', kind: 'P', strength: 100, position: [96, 60] },
  ]);
  const opening = createBattle(spec);
  const battle = createBattle(spec);
  expect(battleUnitFigureLimit(battle.units[0])).toBe(5);
  expect(battleUnitFigureLimit({ kind: 'R' })).toBe(40);
  advance(battle, 100);
  expect(battle.units[0].routed).toBe(true);
  expect(battle.units[1].morale).toBe(45);
  expect(battle.units[2].morale).toBe(60);
  expect(battle.logs.filter(({ type }) => type === 'morale-shock')).toEqual([
    { type: 'morale-shock', tick: 40, unitId: 'front-witness', sources: ['escort'], loss: 15, morale: 45 },
  ]);
  withdrawBattleSide(battle, 'defender');
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: battle })!;
  while (replay.status === 'running') stepBattleReplay(replay);
  expect(replay.status).toBe('complete');
  expect(replay.state).toEqual(battle);
});

it('combines simultaneous witnessed defeats into one capped shock', () => {
  const battle = createBattle(field([
    { id: 'screen', side: 'attacker', kind: 'L', strength: 5, position: [100, 54] },
    { id: 'escort', side: 'attacker', kind: 'R', strength: 100, morale: 19, position: [100, 80],
      commander: { id: 'hero', name: 'Commander' } },
    { id: 'witness', side: 'attacker', kind: 'P', strength: 100, morale: 60, position: [80, 67] },
    { id: 'north-enemy', side: 'defender', kind: 'H', strength: 100, position: [108, 54] },
    { id: 'south-enemy', side: 'defender', kind: 'P', strength: 100, position: [108, 80] },
  ]));
  advance(battle, 80);
  expect(battle.units[0].strength).toBe(0);
  expect(battle.units[1].routed).toBe(true);
  expect(battle.units[2].morale).toBe(40);
  expect(battle.logs.filter(({ type }) => type === 'morale-shock')).toEqual([
    { type: 'morale-shock', tick: 40, unitId: 'witness', sources: ['escort', 'screen'], loss: 20, morale: 40 },
  ]);
});

it('does not hold the field with a lone tactical bodyguard', () => {
  const battle = createBattle(field([
    { id: 'escort', side: 'attacker', kind: 'R', strength: 100, position: [30, 60], commander: { id: 'hero', name: 'Commander' } },
    { id: 'enemy', side: 'defender', kind: 'P', strength: 100, position: [96, 60] },
  ]));
  advance(battle, 1);
  expect(battle.result).toMatchObject({ winner: 'defender', reason: 'attacker-routed' });
});

it('pairs the assigned generals with tactical escorts while committing only real campaign units', () => {
  const realm = createRealm({ player: 1, opponents: [4] });
  const [attacker, defender] = realm.armies;
  attacker.position = [382, 113];
  defender.position = [388, 108];
  const pending = prepareRealmLandBattle(realm, 'landing', attacker, 'field', defender)!;
  const escort = pending.battle.units.find(({ side, commander }) => side === 'attacker' && commander)!;
  expect(pending.battle).toMatchObject({ moraleRules: 'witness' });
  expect(escort).toMatchObject({ kind: 'R', commander: { id: attacker.commanderId, name: 'Gulka' } });
  expect(pending.battle.units.filter(({ commander }) => commander)).toHaveLength(2);
  expect(pending.battle.units.filter(({ commander, side }) => !commander && side === 'attacker').map(({ id }) => id))
    .toEqual(attacker.units.map(({ id }) => id));

  realm.pending = { ...pending, phase: 'manual' };
  const battle = createBattle(pending.battle);
  battle.units.find(({ id }) => id === escort.id)!.strength = 0;
  withdrawBattleSide(battle, 'defender');
  const committed = actRealm(realm, { type: 'apply-land-battle', battle });
  expect(committed.error).toBeUndefined();
  expect(committed.state.armies.find(({ id }) => id === attacker.id)?.units).toEqual(attacker.units);
  expect(committed.state.report?.remaining).not.toHaveProperty(escort.id);
  expect(battle.result?.units).toHaveProperty(escort.id, 0);

  const firstBell = createRealm({ player: 1, tutorial: true });
  const opening = prepareRealmLandBattle(firstBell, 'first-bell', attacker, 'field', defender)!;
  expect(opening.battle.moraleRules).toBeUndefined();
  expect(opening.battle.units.some(({ commander }) => commander)).toBe(false);
});

it('gives a real attached monk’s army six starting morale without spawning any agents', () => {
  const realm = createRealm({ player: 1, opponents: [4] });
  const armyId = realm.armies[0].id;
  const hired = actRealm(realm, { type: 'recruit-agent', cityId: 'P01', kind: 'monk' });
  expect(hired.error).toBeUndefined();
  const monk = hired.state.agents!.find(({ kind }) => kind === 'monk')!;
  const ninja = hired.state.agents!.find(({ faction, kind }) => faction === 1 && kind === 'ninja')!;
  const attached = actRealm(hired.state, { type: 'attach-agent', agentId: monk.id, armyId });
  expect(attached.error).toBeUndefined();
  const withAgents = actRealm(attached.state, { type: 'attach-agent', agentId: ninja.id, armyId });
  expect(withAgents.error).toBeUndefined();
  const [attacker, defender] = withAgents.state.armies;
  attacker.position = [382, 113];
  defender.position = [388, 108];
  const begin = (campaign: typeof realm) => prepareRealmLandBattle(campaign, 'supported', attacker, 'field', defender)!.battle.units;
  const baseline = begin({ ...withAgents.state, agents: [] });
  const supported = begin(withAgents.state);
  expect(supported.map(({ id }) => id)).toEqual(baseline.map(({ id }) => id));
  expect(supported.some(({ id }) => id === monk.id || id === ninja.id)).toBe(false);
  expect(supported.filter(({ side }) => side === 'attacker').map(({ morale }, index) => morale! - baseline[index].morale!))
    .toEqual([6, 6, 6, 6, 6]);
  expect(supported.filter(({ side }) => side === 'defender')).toEqual(baseline.filter(({ side }) => side === 'defender'));
});
