import { expect, it } from 'vitest';
import { atlas, crossings, tacticalToWorld, worldToTactical } from './atlas';
import type { Point } from './atlas';
import { createBattle, deployBattleUnit, issueGroupBattleMove, stepBattle, withdrawBattleSide } from './battle';
import type { LandUnitKind } from './battle';
import { add, direction, dot, scale, subtract, tangent } from './battle-navigation';
import { createBattleReplay, stepBattleReplay } from './battle-replay';
import { createRealm } from './realm';
import { prepareRealmLandBattle, realmBattleTerrain } from './realm-land';

const crossing = atlas.water.tributaries.find(({ bridge }) => bridge.onRoad === 'R12')!.bridge;
const { center, centerline: [north, south] } = crossings.find((site) => site.center === crossing.center)!;
const southbound = direction(north, south);
const across = tangent(southbound);
const location = (along: number, lateral = 0) => add(add(center, scale(southbound, along)), scale(across, lateral));
const depth = (point: Point) => dot(subtract(point, center), southbound);
const kinds: LandUnitKind[] = ['L', 'P', 'H', 'B', 'R', 'S', 'L', 'P'];

function playCrossing(heading: number, count: number, staged: boolean, toBank = 19) {
  const realm = createRealm({ player: 3, opponents: [4] });
  const [attacker, defender] = realm.armies;
  attacker.position = location(-heading * 3.75);
  defender.position = location(heading * 3.75);
  attacker.units = kinds.slice(0, count).map((kind, index) => ({ id: `squad-${index + 1}`, kind, strength: 100 }));
  defender.units = defender.units.slice(0, 1);
  const encounter = prepareRealmLandBattle(realm, 'plotinsk-crossing', attacker, 'field', defender)!;
  expect(encounter.point).toEqual(center);
  const terrain = realmBattleTerrain(encounter);
  const tactical = (point: Point) => worldToTactical(point, encounter.field);
  const world = (point: Point) => tacticalToWorld(point, encounter.field);
  const attackers = encounter.battle.units.filter(({ side, commander }) => side === 'attacker' && !commander);
  const opponent = encounter.battle.units.find(({ side, commander }) => side === 'defender' && !commander)!;
  const flank = tactical(location(45, 38));
  expect(terrain.costAt(flank)).toBeLessThan(Infinity);
  const battle = createBattle({ ...encounter.battle, units: [...attackers, { ...opponent, position: flank }] });
  if (staged) {
    for (const [index, unit] of attackers.entries()) {
      const along = -heading * (8.5 + Math.floor(index / 4) * 2.8);
      const lateral = (index % 4 - 1.5) * 2.6;
      expect(deployBattleUnit(battle, unit.id, tactical(location(along, lateral)), terrain)).toBe(true);
    }
  }
  const opening = JSON.parse(JSON.stringify(battle)) as typeof battle;
  const formations = battle.units.filter(({ side }) => side === 'attacker');
  const crossed = new Set<string>();
  const target = tactical(location(heading * toBank));
  const destinationIds = attackers.map(({ id }) => id);
  expect(issueGroupBattleMove(battle, destinationIds, target, terrain)).toBe(count);
  const before = formations.map(({ position }) => world(position));
  for (let tick = 0; tick < 900; tick += 1) {
    stepBattle(battle, terrain, []);
    for (const [index, unit] of formations.entries()) {
      const now = world(unit.position);
      const a = depth(before[index]) * heading;
      const b = depth(now) * heading;
      if (a < 0 && b >= 0) {
        const seam = add(before[index], scale(subtract(now, before[index]), -a / (b - a)));
        if (Math.abs(dot(subtract(seam, center), across)) < crossing.width / 2) crossed.add(unit.id);
      }
      before[index] = now;
    }
    if (formations.every(({ order }) => order.type === 'hold')) break;
  }
  expect(crossed.size).toBe(count);
  expect(formations.every(({ position, path, order }) => depth(world(position)) * heading > 5
    && path.length === 0 && order.type === 'hold')).toBe(true);
  return { opening, battle, terrain };
}

it.each([
  { route: 'toward the palace', heading: 1, count: 4, staged: false, toBank: 19 },
  { route: 'toward Plotinsk', heading: -1, count: 4, staged: false, toBank: 19 },
  { route: 'toward the palace', heading: 1, count: 8, staged: false, toBank: 19 },
  { route: 'toward Plotinsk', heading: -1, count: 8, staged: false, toBank: 19 },
  { route: 'from a crowded deployment toward Plotinsk', heading: -1, count: 8, staged: true, toBank: 19 },
  { route: 'to the first dry bank toward the palace', heading: 1, count: 8, staged: false, toBank: 8.5 },
  { route: 'to the first dry bank toward Plotinsk', heading: -1, count: 8, staged: false, toBank: 8.5 },
])('moves $count squads across the Plotinsk bridge $route', ({ heading, count, staged, toBank }) => {
  playCrossing(heading, count, staged, toBank);
});

it('replays an eight-squad crossing after crowded deployment on the Plotinsk approach', () => {
  const { opening, battle, terrain } = playCrossing(1, 8, true);
  withdrawBattleSide(battle, 'defender');
  const replay = createBattleReplay({ kind: 'land', state: opening }, { kind: 'land', state: battle }, terrain)!;
  while (replay.status === 'running') stepBattleReplay(replay);
  expect(replay.status).toBe('complete');
  expect(replay.state).toEqual(battle);
});
