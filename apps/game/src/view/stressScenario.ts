import {
  atlas, battleWindow, cityCourtyard, createBattle, landCost, stepBattle, tacticalToWorld, worldToTactical,
  type BattleSide, type BattleSpec, type BattleState, type BattleTerrain, type Point,
} from '@crownmere/simulation';
import type { BoardMarker } from './actors';
import { rng, type BoardBounds } from './geometry';

export type StressPopulation = 120 | 240 | 480;
export const STRESS_TICKS = 500;

const city = atlas.provinces.find(({ id }) => id === 'P03')!;
const field = battleWindow(city.gate);
const gate = worldToTactical(city.gate, field);
const [, , rearRight, rearLeft] = cityCourtyard(city);
const dx = (rearLeft[0] + rearRight[0]) / 2 - city.gate[0];
const dy = (rearLeft[1] + rearRight[1]) / 2 - city.gate[1];
const length = Math.hypot(dx, dy);
const approach: Point = [dx / length, dy / length];
const across: Point = [-approach[1], approach[0]];
const sides: readonly BattleSide[] = ['attacker', 'defender'];
const terrain: BattleTerrain = { costAt: (point) => landCost(tacticalToWorld(point, field), { window: field, cityId: city.id, gateOpen: true }) };

export const STRESS_BOUNDS: BoardBounds = {
  minX: field.origin[0], minY: field.origin[1], maxX: field.origin[0] + field.size[0], maxY: field.origin[1] + field.size[1],
};

function nearGate(along: number, flank: number): Point {
  return [gate[0] + approach[0] * along + across[0] * flank, gate[1] + approach[1] * along + across[1] * flank];
}

export function stressBattle(population: StressPopulation, seed: number): BattleState {
  const random = rng(seed >>> 0);
  const columns = population === 120 ? 2 : 4;
  const units: BattleSpec['units'] = [];
  for (const side of sides) {
    for (let index = 0; index < population / 60; index += 1) {
      const rank = Math.floor(index / columns);
      const column = index % columns - (columns - 1) / 2;
      const attacking = side === 'attacker';
      const jitter = random() * 1.8 - 0.9;
      const position = nearGate(attacking ? -46 - rank * 16 + jitter : 12 + rank * 15 + jitter,
        column * (attacking ? 14 : 9) + random() * 1.6 - 0.8);
      units.push({ id: `${side}-${index + 1}`, side, kind: 'L', strength: 100, position });
    }
  }
  return createBattle({
    id: `willow-stress/${population}/${seed >>> 0}`,
    kind: 'assault', size: [field.size[0] * 4, field.size[1] * 4], units, approach, meeting: gate,
    gate: { position: gate, courtyard: nearGate(25, 0), strength: 100, openingWidth: 8, wallWidth: 44, depth: 36 },
  });
}

export function stressStep(battle: BattleState) {
  return stepBattle(battle, terrain, sides);
}

export interface StressFrame {
  tick: number;
  markers: BoardMarker[];
  figures: number;
  signature: string;
}

export function stressFrame(battle: BattleState): StressFrame {
  let figures = 0;
  let hash = 2166136261;
  const mix = (value: number) => { hash = Math.imul(hash ^ value, 16777619) >>> 0; };
  mix(battle.tick);
  mix(battle.gateStrength);
  for (const unit of battle.units) {
    mix(Math.round(unit.position[0] * 1000));
    mix(Math.round(unit.position[1] * 1000));
    mix(unit.strength); mix(unit.morale);
  }
  const markers: BoardMarker[] = [{ id: 'stress-gate', point: city.gate, label: 'Ворота Ивового брода',
    kind: 'gate', color: '#EDD3A3', strength: battle.gateStrength }];
  for (const unit of battle.units) {
    if (!unit.strength) continue;
    figures += Math.ceil(30 * unit.strength / 100);
    const friendly = unit.side === 'attacker';
    markers.push({ id: unit.id, point: tacticalToWorld(unit.position, field), kind: 'unit', side: friendly ? 'friendly' : 'enemy',
      faction: friendly ? 1 : 2, color: friendly ? '#A4C94C' : '#ED6544', strength: unit.strength, unitType: unit.kind,
      heading: Math.atan2(unit.facing[0], -unit.facing[1]), moving: unit.destination !== null });
  }
  return { tick: battle.tick, markers, figures, signature: hash.toString(16).padStart(8, '0') };
}
