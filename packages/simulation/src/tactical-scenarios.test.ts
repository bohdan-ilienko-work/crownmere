import { describe, expect, it } from 'vitest';
import { crossings, worldToTactical, type Point } from './atlas';
import { createBattle, stepBattle } from './battle';
import { battleReachability, dot, subtract } from './battle-navigation';
import { findNavalBattlePath, navalTerrain } from './naval';
import { realmBattleTerrain } from './realm-land';
import { planTacticalCamp, whiteBraidCampCity } from './tactical-camp';
import { createTacticalScenario, tacticalScenarioRoster, tacticalScenarios } from './tactical-scenarios';
import type { BattleSide } from './battle';

const sides: readonly BattleSide[] = ['attacker', 'defender'];
const bridges = crossings.filter(({ kind }) => kind === 'bridge');

describe('standalone tactical scenarios', () => {
  it('covers the five battle types and the large land and naval encounters', () => {
    expect(tacticalScenarios).toHaveLength(24);
    expect(new Set(tacticalScenarios.map(({ id }) => id)).size).toBe(tacticalScenarios.length);
    expect(new Set(tacticalScenarios.map(({ category }) => category))).toEqual(new Set(['siege', 'bridge', 'ambush', 'field', 'naval']));
    expect(tacticalScenarios.find(({ id }) => id === 'white-braid')).toMatchObject({ attackerCount: 40, defenderCount: 40 });
    expect(tacticalScenarios.find(({ id }) => id === 'southern-convoy')).toMatchObject({ attackerCount: 20, defenderCount: 20 });
    expect(createTacticalScenario('unknown')).toBeUndefined();
  });

  it.each(tacticalScenarios)('launches $id with correct formations on both sides', (scenario) => {
    for (const side of sides) {
      const realm = createTacticalScenario(scenario.id, side)!;
      expect(realm.player).toBe(scenario[side]);
      expect(realm.phase).toBe('interruption');
      const encounter = realm.pending!;
      expect(encounter).toMatchObject({ id: scenario.id, phase: 'manual', attackerFaction: scenario.attacker, defenderFaction: scenario.defender });
      if (encounter.kind === 'naval') {
        expect(scenario.category).toBe('naval');
        const terrain = navalTerrain(encounter.spec);
        for (const ship of encounter.spec.ships) {
          expect(findNavalBattlePath(encounter.spec, ship.position, encounter.spec.meeting, terrain, ship.shoalSpeed), ship.id).not.toBeNull();
        }
        for (const role of sides) {
          expect(encounter.spec.ships.filter((ship) => ship.side === role)).toHaveLength(scenario[`${role}Count`]);
        }
        continue;
      }

      const initial = encounter.battle.units;
      const waves = encounter.battle.reinforcements ?? [];
      const units = [...initial, ...waves.flatMap((wave) => wave.units)];
      const terrain = realmBattleTerrain(encounter);
      for (const unit of units) expect(Number.isFinite(terrain.costAt(unit.position)), unit.id).toBe(true);
      const counts = (units: typeof initial, role: BattleSide) => {
        const result: Record<string, number> = {};
        for (const unit of units.filter(({ side }) => side === role)) {
          const kind = unit.commander ? 'guard' : unit.kind;
          result[kind] = (result[kind] ?? 0) + 1;
        }
        return result;
      };
      for (const role of sides) {
        expect(units.filter((unit) => unit.side === role)).toHaveLength(scenario[`${role}Count`]);
        expect(counts(units, role)).toEqual(Object.fromEntries(tacticalScenarioRoster(scenario, role).map(({ kind, count }) => [kind, count])));
      }
      if (scenario.id === 'white-braid') {
        const camp = planTacticalCamp(encounter.field, whiteBraidCampCity)!;
        const ahead = (point: Point) => dot(point, encounter.battle.approach);
        const rampart = Math.max(...camp.outline.map((point) => ahead(worldToTactical(point, encounter.field))));
        const attackerDepth = initial.filter(({ side }) => side === 'attacker').map(({ position }) => ahead(position));
        const defenderDepth = initial.filter(({ side }) => side === 'defender').map(({ position }) => ahead(position));
        expect(Math.min(...attackerDepth) - rampart).toBeGreaterThanOrEqual(16);
        expect(Math.min(...defenderDepth) - Math.max(...attackerDepth)).toBeGreaterThanOrEqual(48);
      }
      if (scenario.category === 'bridge') {
        expect(encounter.point).toEqual(bridges[scenario.crossing].center);
        const battle = createBattle(encounter.battle);
        const bridge = encounter.battle.meeting!;
        const reachesBridge = battleReachability(battle, bridge, terrain);
        for (const unit of initial) {
          expect(dot(subtract(unit.position, bridge), encounter.battle.approach) * (unit.side === 'attacker' ? -1 : 1)).toBeGreaterThan(0);
          expect(reachesBridge(unit.position), unit.id).toBe(true);
        }
      }
      if (scenario.category === 'ambush') {
        expect(initial.filter((unit) => unit.side === 'defender' && terrain.forestAt?.(unit.position)).length)
          .toBeGreaterThan(scenario.defenderCount / 2);
      }
      if (scenario.category === 'siege') {
        expect(encounter.cityId).toBe(scenario.cityId);
        expect(encounter.battle.siege?.walls?.length).toBeGreaterThan(0);
        if (scenario.reserve) {
          const reserve = waves.find((wave) => wave.side === 'defender')!;
          expect(reserve.units).toHaveLength(scenario.reserve);
          const battle = createBattle(encounter.battle);
          battle.tick = reserve.arrivalTick - 1;
          stepBattle(battle, terrain, []);
          expect(battle.units.filter(({ id }) => id.startsWith('scenario-reserve-'))).toHaveLength(scenario.reserve);
        }
      }
    }
  });

  it('provides a fresh isolated instance on repeat or faction change', () => {
    const first = createTacticalScenario('white-braid', 'attacker')!;
    if (first.pending?.kind !== 'land') throw new Error('Expected land battle.');
    first.pending.battle.units[0].strength = 0;
    const second = createTacticalScenario('white-braid', 'defender')!;
    if (second.pending?.kind !== 'land') throw new Error('Expected land battle.');
    expect(second.pending.battle.units[0].strength).toBe(100);
    const defaultDefender = tacticalScenarios.find(({ playerSide }) => playerSide === 'defender')!;
    expect(createTacticalScenario(defaultDefender.id)?.player).toBe(defaultDefender.defender);
  });
});
