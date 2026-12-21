import { expect, it } from 'vitest';
import { autoResolveBattle, BATTLE_TICK_MS, battleGateStrength, createBattle, deployBattleUnit, issueBattleOrder, stepBattle } from './battle';
import type { BattlePoint, BattleState, BattleTerrain, BattleUnitSpec } from './battle';
import { createBattleReplay, stepBattleReplay } from './battle-replay';
import { add, distance, insideBattleCourt, scale } from './battle-navigation';
import { createRealm } from './realm';
import { districtTypes } from './realm-development';
import { prepareRealmLandBattle, realmBattleTerrain } from './realm-land';
import { planSettlement } from './settlement-plan';

function field(units: BattleUnitSpec[]) {
  return createBattle({ id: 'raised-court', kind: 'field', size: [220, 140], approach: [1, 0], units });
}

function advance(battle: BattleState, ticks: number, terrain?: BattleTerrain) {
  for (let tick = 0; tick < ticks; tick++) stepBattle(battle, terrain, []);
}

const platform: BattleTerrain = { costAt: () => 1, elevationAt: ([x]) => x >= 100 ? 2 : 0 };

it('gives elevated archers a longer shot and preserves sight obstruction', () => {
  function strength(terrain?: BattleTerrain) {
    const battle = field([
      { id: 'defender', side: 'defender', kind: 'B', strength: 100, position: [108, 70] },
      { id: 'attacker', side: 'attacker', kind: 'L', strength: 100, position: [47, 70] },
    ]);
    advance(battle, 40, terrain);
    return battle.units[1].strength;
  }
  expect(strength()).toBe(100);
  expect(strength(platform)).toBeLessThan(100);
  expect(strength({ ...platform, blocksSight: () => true })).toBe(100);
});

const hill = (summit: number): BattleTerrain => ({
  costAt: () => 1,
  elevationAt: ([x]) => Math.max(0, 3 * (1 - Math.abs(x - summit) / 24)),
});

it('deploys a ballista on a passable hill and extends its shot beyond flat range', () => {
  function artillery(enemy: number) {
    return field([
      { id: 'ballista', side: 'attacker', kind: 'BAL', strength: 100, position: [36, 70] },
      { id: 'target', side: 'defender', kind: 'L', strength: 100, position: [enemy, 70] },
    ]);
  }
  const summit: BattlePoint = [65, 70];
  const longShot = artillery(155);
  expect(deployBattleUnit(longShot, 'ballista', summit, hill(65))).toBe(true);
  expect(issueBattleOrder(longShot, 'ballista', { type: 'attack', targetId: 'target' }, hill(65))).toBe(true);
  advance(longShot, 40, hill(65));
  expect(longShot.units[0].position).toEqual(summit);
  expect(longShot.units[1].strength).toBeLessThan(100);

  const flat = artillery(155);
  const masked = artillery(155);
  expect(deployBattleUnit(flat, 'ballista', summit)).toBe(true);
  expect(deployBattleUnit(masked, 'ballista', summit, hill(65))).toBe(true);
  advance(flat, 40);
  advance(masked, 40, { ...hill(65), blocksSight: () => true });
  expect(flat.units[1].strength).toBe(100);
  expect(masked.units[1].strength).toBe(100);

  const flatShorter = artillery(145);
  const uphill = artillery(145);
  expect(deployBattleUnit(flatShorter, 'ballista', summit)).toBe(true);
  expect(deployBattleUnit(uphill, 'ballista', summit, hill(145))).toBe(true);
  advance(flatShorter, 40);
  advance(uphill, 40, hill(145));
  expect(flatShorter.units[1].strength).toBeLessThan(100);
  expect(uphill.units[1].strength).toBe(100);
});

it('uses the same height advantage when firing a ballista at a gate', () => {
  const spec = {
    id: 'hill-and-gate', kind: 'assault', size: [220, 140], approach: [1, 0], naturalRelief: true,
    gate: { position: [140, 70], courtyard: [166, 70], strength: 100, depth: 40, wallWidth: 42, openingWidth: 8 },
    units: [
      { id: 'ballista', side: 'attacker', kind: 'BAL', strength: 100, position: [38, 70] },
      { id: 'guard', side: 'defender', kind: 'P', strength: 100, position: [169, 70] },
    ],
  } as const;
  const live = createBattle({ ...spec, units: [...spec.units] });
  const flat = createBattle({ ...spec, units: [...spec.units] });
  const summit: BattlePoint = [60, 70];
  expect(deployBattleUnit(live, 'ballista', summit, hill(60))).toBe(true);
  expect(deployBattleUnit(flat, 'ballista', summit)).toBe(true);
  expect(issueBattleOrder(live, 'ballista', { type: 'gate' }, hill(60))).toBe(true);
  expect(issueBattleOrder(flat, 'ballista', { type: 'gate' })).toBe(true);
  expect(live.pending[0].path).toEqual([]);
  expect(flat.pending[0].path.length).toBeGreaterThan(0);
  advance(live, 40, hill(60));
  expect(live.units[0].position).toEqual(summit);
  expect(live.gateStrength).toBeLessThan(100);
});

it('slows a formation walking uphill while leaving the ramp passable', () => {
  const uphill: BattleTerrain = { costAt: () => 1, elevationAt: ([x]) => Math.max(0, Math.min(3, (x - 30) / 10)) };
  function position(terrain?: BattleTerrain) {
    const battle = field([
      { id: 'walker', side: 'attacker', kind: 'L', strength: 100, position: [30, 70] },
      { id: 'observer', side: 'defender', kind: 'L', strength: 100, position: [171, 90] },
    ]);
    expect(issueBattleOrder(battle, 'walker', { type: 'move', to: [80, 70] }, terrain)).toBe(true);
    advance(battle, 20, terrain);
    const firstStride = battle.units[0].position[0];
    advance(battle, 115, terrain);
    expect(battle.units[0].position).toEqual([80, 70]);
    return firstStride;
  }
  expect(position(uphill)).toBeLessThan(position());
});

it('replays a campaign assault against its serialized town and elevation', () => {
  const realm = createRealm({ player: 1, opponents: [4] });
  const city = realm.cities.find(({ id }) => id === 'P03')!;
  const attacker = realm.armies[0];
  attacker.position = [432, 71];
  attacker.cityId = null;
  const battle = prepareRealmLandBattle(realm, 'town-and-terrace', attacker, 'assault', undefined, city)!;
  expect(battle.battle.settlement?.cityId).toBe(city.id);
  expect(realmBattleTerrain(battle).elevationAt?.(battle.battle.gate!.courtyard)).toBeGreaterThan(0);
  const played = autoResolveBattle(battle.battle, realmBattleTerrain(battle));
  const restored = JSON.parse(JSON.stringify(battle)) as typeof battle;
  const opening = { kind: 'land', state: createBattle(restored.battle) } as const;
  const replay = createBattleReplay(opening, { kind: 'land', state: played }, realmBattleTerrain(restored))!;
  while (replay.status === 'running') stepBattleReplay(replay);
  expect(replay.status).toBe('complete');
  expect(replay.state).toEqual(played);
});

it('clears both Palace defenses when a ram and six formations advance together', () => {
  const realm = createRealm({ player: 1, opponents: [4] });
  const city = realm.cities.find(({ id }) => id === 'P11')!;
  city.development!.districts = Object.fromEntries(districtTypes.map((district) => [district, 3]));
  const settlement = planSettlement(city);
  const attacker = realm.armies[0];
  attacker.position = add(settlement.gate, scale(settlement.facing, -6));
  attacker.cityId = null;
  attacker.units = (['L', 'L', 'P', 'B', 'H', 'RS', 'RAM', 'BAL'] as const)
    .map((kind, index) => ({ id: `siege-${index}`, kind, strength: 100 }));
  const encounter = prepareRealmLandBattle(realm, 'palace-breach', attacker, 'assault', undefined, city)!;
  const terrain = realmBattleTerrain(encounter);
  const gate = encounter.battle.gate!;
  const positions: BattlePoint[] = [[20, 20], [20, 320], [460, 20], [460, 320]];
  const remote = positions.find((point) => Number.isFinite(terrain.costAt(point)) && distance(point, gate.courtyard) > 100)!;
  const guard = encounter.battle.units.find(({ side, kind }) => side === 'defender' && kind === 'P')!;
  const attackers = encounter.battle.units.filter(({ side }) => side === 'attacker');
  // Isolate both gate approaches from the alternate routes opened by artillery.
  const spec = { ...encounter.battle, siege: { ...encounter.battle.siege!, sections: undefined },
    units: [...attackers, { ...guard, position: remote }] };
  const opening = createBattle(spec);
  const played = createBattle(spec);
  const inside = new Set<string>();
  let orderedInnerGate = false;
  const innerGate = 'gate-inner-front';
  expect(battleGateStrength(played, innerGate)).toBeGreaterThan(0);
  for (let tick = 0; tick <= 240_000 / BATTLE_TICK_MS && !played.result; tick++) {
    if (!played.gateStrength && !orderedInnerGate) {
      orderedInnerGate = issueBattleOrder(played, 'siege-6', { type: 'gate', gateId: innerGate }, terrain);
    }
    stepBattle(played, terrain, ['attacker']);
    for (const unit of played.units) {
      if (unit.side === 'attacker' && !unit.commander && unit.kind !== 'RAM' && unit.kind !== 'BAL'
        && insideBattleCourt(played, unit.position)) inside.add(unit.id);
    }
  }
  expect(orderedInnerGate).toBe(true);
  expect(played.logs.filter(({ type }) => type === 'gate-open')).toEqual(expect.arrayContaining([
    expect.objectContaining({ gateId: 'gate-front' }), expect.objectContaining({ gateId: innerGate }),
  ]));
  expect(inside.size).toBe(6);
  expect(played.result).toMatchObject({ winner: 'attacker', reason: 'courtyard' });

  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: played }, terrain)!;
  while (replay.status === 'running') stepBattleReplay(replay);
  expect(replay.status).toBe('complete');
  expect(replay.state).toEqual(played);
}, 12000);
