import { describe, expect, it } from 'vitest';
import { atlas, battleWindow, landCost, tacticalToWorld, worldToTactical } from './atlas';
import type { Point } from './atlas';
import { createBattle, issueBattleOrder, stepBattle } from './battle';
import { realmBattleTerrain } from './realm-land';
import { planTacticalCamp, tacticalCampBlocksSight, tacticalCampContains, tacticalCampObstructs, whiteBraidCampCity } from './tactical-camp';
import { createTacticalScenario } from './tactical-scenarios';

const field = battleWindow([861, 596]);
const camp = () => planTacticalCamp(field, whiteBraidCampCity)!;

function along(from: Point, to: Point, step: number) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const length = Math.hypot(dx, dy);
  const count = Math.max(1, Math.ceil(length / step));
  return Array.from({ length: count + 1 }, (_, i): Point => [from[0] + dx * i / count, from[1] + dy * i / count]);
}

describe('White Braid camp', () => {
  it('groups the tents on both sides of the lane and equips the awnings for loading and repair', () => {
    const plan = camp();
    const tents = plan.props.filter(({ kind }) => kind === 'tent');
    const [front, back] = plan.gates;
    const side = ([x, y]: Point) => (back.position[0] - front.position[0]) * (y - front.position[1])
      - (back.position[1] - front.position[1]) * (x - front.position[0]);
    expect(tents).toHaveLength(6);
    expect(tents.filter(({ center }) => side(center) < 0)).toHaveLength(3);
    expect(tents.filter(({ center }) => side(center) > 0)).toHaveLength(3);

    const awnings = plan.props.filter(({ kind }) => kind === 'canopy');
    expect(awnings).toHaveLength(2);
    for (const kind of ['wagon', 'cart', 'workbench'] as const) {
      const prop = plan.props.find(({ kind: other }) => other === kind)!;
      expect(prop, kind).toBeDefined();
      expect(awnings.some(({ center }) => Math.hypot(center[0] - prop.center[0], center[1] - prop.center[1]) < 4.25)).toBe(true);
      expect(tacticalCampObstructs(plan, prop.center)).toBe(true);
    }
    expect(plan.props.filter(({ kind }) => kind === 'supplies')).toHaveLength(3);
  });

  it('keeps the previous camp plan for battles saved with the original layout', () => {
    const populated = camp();
    const original = planTacticalCamp(field, whiteBraidCampCity, 'original')!;
    expect(original.center).toEqual(populated.center);
    expect(original.outline).toEqual(populated.outline);
    expect(original.gates).toEqual(populated.gates);
    expect(original.lanes).toEqual(populated.lanes);
    expect(original.props.map(({ kind }) => kind)).toEqual([
      'pavilion', 'tent', 'tent', 'canopy', 'supplies', 'rack', 'hearth', 'bench', 'banner',
    ]);
  });

  it('uses the same nearby site in adjacent battle windows and leaves the atlas roads open', () => {
    const plan = camp();
    expect(plan).toBeDefined();
    expect(planTacticalCamp(battleWindow([853, 607]), whiteBraidCampCity)).toEqual(plan);
    expect(planTacticalCamp(battleWindow([125, 125]), whiteBraidCampCity)).toBeUndefined();
    const city = atlas.provinces.find(({ id }) => id === whiteBraidCampCity)!;
    expect(Math.hypot(plan.center[0] - city.gate[0], plan.center[1] - city.gate[1])).toBeLessThan(20);
    const roads = atlas.roads.filter(({ from, to }) => from === city.id || to === city.id);
    expect(roads).toHaveLength(5);
    for (const { id, centerline } of roads) {
      for (let index = 1; index < centerline.length; index += 1) {
        for (const position of along(centerline[index - 1], centerline[index], 1)) {
          expect(tacticalCampContains(plan, position), id).toBe(false);
          expect(tacticalCampObstructs(plan, position), id).toBe(false);
        }
      }
    }
  });

  it('keeps six world steps of usable width through both gates and the central track', () => {
    const plan = camp();
    const [mainLane, approach] = plan.lanes;
    expect(approach).toBeDefined();
    expect(plan.gates).toHaveLength(2);
    for (let index = 1; index < mainLane.length; index += 1) {
      const from = mainLane[index - 1];
      const to = mainLane[index];
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const normal: Point = [(to[1] - from[1]) / length, (from[0] - to[0]) / length];
      for (const center of along(from, to, 0.3)) {
        for (const width of [-3, -1.5, 0, 1.5, 3]) {
          const point: Point = [center[0] + normal[0] * width, center[1] + normal[1] * width];
          expect(tacticalCampObstructs(plan, point)).toBe(false);
          expect(Number.isFinite(landCost(point))).toBe(true);
        }
      }
    }
    for (let index = 1; index < approach.length; index += 1) {
      for (const position of along(approach[index - 1], approach[index], 0.3)) {
        expect(tacticalCampObstructs(plan, position)).toBe(false);
        expect(landCost(position)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('blocks movement on solid walls and tents and keeps the entrances clear of sight blockers', () => {
    const plan = camp();
    const pavilion = plan.props.find(({ kind }) => kind === 'pavilion')!;
    expect(tacticalCampObstructs(plan, pavilion.center)).toBe(true);
    const wall = plan.walls.find(({ style }) => style === 'palisade')!;
    const middle: Point = [(wall.from[0] + wall.to[0]) / 2, (wall.from[1] + wall.to[1]) / 2];
    expect(tacticalCampObstructs(plan, middle)).toBe(true);
    expect(tacticalCampBlocksSight(plan, middle, plan.center)).toBe(true);
    for (const { outside, inside, width } of plan.gates) {
      expect(width).toBeGreaterThan(6);
      expect(tacticalCampBlocksSight(plan, outside, inside)).toBe(false);
    }
    const [{ position, outside }] = plan.gates;
    const nearby: Point = [(position[0] + outside[0]) / 2, (position[1] + outside[1]) / 2];
    expect(tacticalCampContains(plan, nearby)).toBe(false);
    expect(tacticalCampContains(plan, nearby, 2.8)).toBe(true);
    expect(tacticalCampContains(plan, outside, 2.8)).toBe(false);
  });

  it('deploys the large battle clear of the camp and marches a formation through it', () => {
    const encounter = createTacticalScenario('white-braid')!.pending!;
    if (encounter.kind !== 'land') throw new Error('Expected the White Braid land battle.');
    const plan = planTacticalCamp(encounter.field, whiteBraidCampCity)!;
    expect(encounter.battle.units).toHaveLength(80);
    for (const { position } of encounter.battle.units) {
      expect(tacticalCampContains(plan, tacticalToWorld(position, encounter.field), 4.1)).toBe(false);
    }

    const toTactics = (point: Point) => worldToTactical(point, encounter.field);
    const infantry = encounter.battle.units.find(({ side, kind }) => side === 'attacker' && kind === 'L')!;
    const observer = encounter.battle.units.filter(({ side, kind }) => side === 'defender' && kind === 'L').at(-1)!;
    const yard = toTactics(plan.center);
    const exit = toTactics(plan.gates[1].outside);
    const terrain = realmBattleTerrain(encounter);
    const battle = createBattle({
      ...encounter.battle,
      units: [{ ...infantry, position: toTactics(plan.gates[0].outside) }, observer],
    });
    for (const target of [yard, exit]) {
      expect(issueBattleOrder(battle, infantry.id, { type: 'move', to: target }, terrain)).toBe(true);
      for (let tick = 0; tick < 500; tick++) {
        stepBattle(battle, terrain, []);
        if (battle.units[0].position === target && battle.units[0].order.type === 'hold') break;
      }
      expect(battle.units[0].position).toEqual(target);
      expect(battle.units[0].order.type).toBe('hold');
    }
  });
});
