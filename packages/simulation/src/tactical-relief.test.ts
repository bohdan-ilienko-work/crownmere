import { expect, it } from 'vitest';
import { crossings, tacticalToWorld, worldToTactical } from './atlas';
import { createBattle, deployBattleUnit } from './battle';
import type { Point } from './atlas';
import { createRealm } from './realm';
import { prepareRealmLandBattle, realmBattleTerrain } from './realm-land';
import { buildRealmArmy } from './realm-turn';
import { tacticalSettlementTerrain } from './settlement-plan';
import { createTacticalRelief } from './tactical-relief';
import { createTacticalScenario, tacticalScenarios } from './tactical-scenarios';

it('allows campaign artillery to deploy on a crest shared by rendering and combat', () => {
  const realm = createRealm({ player: 4, opponents: [19], difficulty: 'calm' });
  const attacker = buildRealmArmy(realm, 4, [858, 596], [{ id: 'ballista', kind: 'BAL', strength: 100 }], null, true);
  const defender = buildRealmArmy(realm, 19, [864, 596], [{ id: 'defender', kind: 'L', strength: 100 }], null, true);
  const encounter = prepareRealmLandBattle(realm, 'artillery-crest', attacker, 'field', defender)!;
  expect(encounter.battle.naturalRelief).toBe(true);
  const { field } = encounter;
  const [minX, minY] = field.origin;
  const visual = createTacticalRelief({ minX, minY, maxX: minX + field.size[0], maxY: minY + field.size[1] }, undefined, true);
  const terrain = realmBattleTerrain(encounter);
  const battle = createBattle(encounter.battle);
  const original = battle.units.find(({ id }) => id === 'ballista')!;
  const [startX, startY] = original.position;
  const elevations: { point: Point; height: number }[] = [];
  for (let x = 12; x < battle.spec.size[0] - 12; x += 8) {
    for (let y = 12; y < battle.spec.size[1] - 12; y += 8) {
      const point: Point = [x, y];
      if (Math.hypot(x - startX, y - startY) > 160 || !Number.isFinite(terrain.costAt(point))) continue;
      const height = visual.height(tacticalToWorld(point, field));
      expect(terrain.elevationAt?.(point)).toBe(height);
      if (height >= 4) elevations.push({ point, height });
    }
  }
  elevations.sort((a, b) => b.height - a.height);
  const summit = elevations.find(({ point }) => deployBattleUnit(battle, 'ballista', point, terrain));
  expect(summit?.point).toEqual(original.position);
  expect(summit?.height).toBeGreaterThan(4);
  expect(tacticalSettlementTerrain(field).elevationAt).toBeUndefined();
});

it('keeps the active bridge deck and its approaches level in standalone battles', () => {
  const bridge = tacticalScenarios.find((scenario) => scenario.category === 'bridge')!;
  if (bridge.category !== 'bridge') throw new Error('Expected a bridge scenario.');
  const match = createTacticalScenario(bridge.id)!.pending!;
  if (match.kind !== 'land') throw new Error('Expected a land battle.');
  expect(match.battle.naturalRelief).toBe(true);
  const terrain = realmBattleTerrain(match);
  const crossing = crossings.filter(({ kind }) => kind === 'bridge')[bridge.crossing];
  for (const point of [crossing.center, ...crossing.centerline]) {
    const position = worldToTactical(point, match.field);
    expect(terrain.elevationAt?.(position)).toBe(0);
    expect(Number.isFinite(terrain.costAt(position))).toBe(true);
  }
});
