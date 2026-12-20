import { expect, it } from 'vitest';
import { atlas, battleWindow, landCost, worldToTactical } from './atlas';
import type { Point } from './atlas';
import { createBattle } from './battle';
import { crossesWall, findBattleRoute } from './battle-navigation';
import { actRealm, createRealm, realmBattleTerrain } from './realm';
import { districtTypes, initialCityDevelopment } from './realm-development';
import type { CityDevelopment, DistrictType } from './realm-development';
import { prepareRealmLandBattle } from './realm-land';
import { planSettlement, settlementBlocksSight, settlementElevation, settlementElevationBounds, settlementLaneAt,
  settlementObstructs, tacticalSettlementTerrain } from './settlement-plan';

const mature: CityDevelopment = {
  level: 6, districts: Object.fromEntries(districtTypes.map((district) => [district, 3])) as Record<DistrictType, number>, project: null,
};

function middle(a: Point, b: Point, fraction = 0.5): Point {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

function contains(point: Point, ring: readonly Point[]): boolean {
  return ring.every(([x, y], index) => {
    const [nextX, nextY] = ring[(index + 1) % ring.length];
    return (nextX - x) * (point[1] - y) - (nextY - y) * (point[0] - x) <= 1e-8;
  });
}

function rectangleArea(ring: readonly Point[]): number {
  const [a, b, c] = ring;
  return Math.hypot(a[0] - b[0], a[1] - b[1]) * Math.hypot(b[0] - c[0], b[1] - c[1]);
}

it('fits every fully developed settlement inside its local battlefield, with dry districts and open streets', () => {
  const profiles = new Set<string>();
  for (const city of atlas.provinces) {
    const plan = planSettlement({ id: city.id, development: mature });
    const window = battleWindow(city.gate);
    profiles.add(plan.profile);
    expect(plan.districts.map(({ kind }) => kind), city.id).toEqual(districtTypes.filter((kind) => kind !== 'walls'));
    expect(plan.districts.every(({ rank }) => rank === 3), city.id).toBe(true);
    expect(plan.buildings.some(({ kind }) => kind === 'hall'), city.id).toBe(true);
    expect(plan.buildings.some(({ kind }) => kind === 'walls'), city.id).toBe(false);
    expect(plan.markets, city.id).toHaveLength(1);
    expect(plan.markets[0].buildingIds.length, city.id).toBeGreaterThanOrEqual(5);
    expect(plan.fortifications, city.id).toMatchObject({ rank: 3, perimeter: plan.court });
    expect(plan.fortifications!.bastions.length, city.id).toBeGreaterThan(0);
    for (const district of [...plan.districts, ...plan.markets, ...(plan.neighborhoods ?? [])]) {
      const { outline, yard, buildingIds } = district;
      if ('rank' in district) expect(buildingIds, city.id).toHaveLength(6);
      expect(contains(district.entrance, outline), city.id).toBe(true);
      expect(settlementObstructs(plan, district.entrance), city.id).toBe(false);
      expect(settlementObstructs(plan, middle(yard[0], yard[2])), city.id).toBe(false);
      for (const id of buildingIds) {
        const building = plan.buildings.find((item) => item.id === id);
        expect(building?.footprint.every((point) => contains(point, outline)), id).toBe(true);
      }
    }
    for (const { footprint, id } of plan.buildings) {
      expect(footprint.every((point) => Number.isFinite(landCost(point, { window, ignoreCourtyards: true }))), id).toBe(true);
      expect(settlementObstructs(plan, middle(footprint[0], footprint[2])), id).toBe(true);
    }
    for (const { centerline } of plan.lanes) {
      for (let segment = 1; segment < centerline.length; segment++) {
        for (let position = 0; position <= 1; position += 0.125) {
          const point = middle(centerline[segment - 1], centerline[segment], position);
          expect(Number.isFinite(landCost(point)) && !settlementObstructs(plan, point), city.id).toBe(true);
        }
      }
    }
    expect(settlementLaneAt(plan, plan.objective), city.id).toBe(true);
    const siege = plan.siege!;
    const front = siege.entries[0];
    expect(front.position, city.id).toEqual(city.gate);
    expect(front.id, city.id).toBe('gate-front');
    for (const entry of siege.entries) {
      expect(contains(entry.outside, plan.court), `${city.id} ${entry.id}`).toBe(false);
      expect(contains(entry.inside, plan.court), `${city.id} ${entry.id}`).toBe(true);
      expect(entry.approach.at(-1), `${city.id} ${entry.id}`).toEqual(entry.outside);
      for (const point of [entry.inside, entry.outside]) {
        expect(Number.isFinite(landCost(point)) && !settlementObstructs(plan, point), `${city.id} ${entry.id}`).toBe(true);
      }
      if (entry.kind === 'ladder') {
        expect(entry.openingWidth).toBe(0);
        expect(siege.wallPositions.find(({ id }) => id === entry.stationId)?.wall).toBe(entry.wall);
      }
    }
  }
  expect([...profiles].sort()).toEqual(['coast', 'ridge', 'river', 'vale']);
}, 35_000);

it('encloses a large keep, market and stable ward inside the fortified Palace perimeter', () => {
  const place = atlas.provinces.find(({ id }) => id === 'P11')!;
  const low = planSettlement({ id: place.id, development: { level: 2, districts: {}, project: null } });
  const high = planSettlement({ id: place.id, development: mature });
  const span = ([a, b]: readonly Point[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  expect(span(high.court)).toBeGreaterThan(span(low.court) * 1.65);
  expect(span(high.court.slice(1, 3))).toBeGreaterThan(span(low.court.slice(1, 3)) * 1.65);
  expect(high.gate).toEqual(place.gate);
  expect(high.fortifications?.bastions.length).toBeGreaterThanOrEqual(8);
  const hall = high.buildings.find(({ kind }) => kind === 'hall')!;
  const stable = high.districts.find(({ kind }) => kind === 'stables')!;
  const market = high.markets[0];
  const firstRank = planSettlement({ id: place.id, development: { ...mature, districts: { ...mature.districts, stables: 1 } } })
    .districts.find(({ kind }) => kind === 'stables')!;
  for (const outline of [hall.footprint, stable.outline, market.outline]) {
    expect(outline.every((point) => contains(point, high.court))).toBe(true);
  }
  expect(stable.paddocks?.length).toBe(2);
  expect(rectangleArea(stable.outline)).toBeGreaterThan(64);
  expect(rectangleArea(stable.outline)).toBeGreaterThan(rectangleArea(firstRank.outline));
  expect(stable.buildingIds.some((id) => high.buildings.find((building) => building.id === id)?.role === 'stable-barn')).toBe(true);
  expect(market.sections?.length).toBe(2);
  expect(rectangleArea(market.outline)).toBeGreaterThan(35);
  const marketRoles = market.buildingIds.map((id) => high.buildings.find((building) => building.id === id)?.role);
  expect(marketRoles).toEqual(expect.arrayContaining([
    'market-hall', 'market-storage', 'market-stall',
  ]));
  expect(marketRoles.filter((role) => role === 'market-stall').length).toBeGreaterThanOrEqual(5);
  expect(high.neighborhoods?.length).toBeGreaterThanOrEqual(7);
  expect(high.neighborhoods?.flatMap(({ buildingIds }) => buildingIds).length).toBeGreaterThanOrEqual(48);
  expect(new Set(high.neighborhoods?.map(({ style }) => style)).size).toBeGreaterThanOrEqual(3);
  expect(high.lanes.length).toBeGreaterThanOrEqual(20);
  expect(high.siege?.entries.filter(({ kind }) => kind === 'gate')).toHaveLength(3);
  expect(high.siege?.entries.filter(({ kind }) => kind === 'ladder').map(({ wall }) => wall).sort()).toEqual(['left', 'right']);
});

it('preserves independent real-wall passages and dry approach routes in the developed Palace battle', () => {
  const state = createRealm({ player: 1, opponents: [4] });
  const city = { ...state.cities.find(({ id }) => id === 'P11')!, development: mature };
  const road = atlas.roads.find(({ to }) => to === city.id)!;
  const attacker = { ...state.armies[0], position: road.centerline.at(-2)!, cityId: null };
  const encounter = prepareRealmLandBattle(state, 'palace-siege-approaches', attacker, 'assault', undefined, city)!;
  const terrain = realmBattleTerrain(encounter);
  const battle = createBattle(encounter.battle);
  const primary = battle.spec.siege!.entries[0];
  const secondaries = battle.spec.siege!.entries.filter(({ kind, id }) => kind === 'gate' && id !== primary.id);
  const ladders = battle.spec.siege!.entries.filter(({ kind }) => kind === 'ladder');
  for (const entry of [...secondaries, ...ladders]) {
    expect(crossesWall(battle, entry.outside, entry.inside), entry.id).toBe(true);
    expect(battle.units.some(({ side, position }) => side === 'attacker' && findBattleRoute(battle, position, entry.outside, terrain)), entry.id).toBe(true);
  }
  const [breached, closed] = secondaries;
  battle.gateStrengths![breached.id] = 0;
  expect(crossesWall(battle, breached.outside, breached.inside)).toBe(false);
  expect(findBattleRoute(battle, breached.outside, breached.inside, terrain)).not.toBeNull();
  expect(crossesWall(battle, primary.outside, primary.inside)).toBe(true);
  expect(crossesWall(battle, closed.outside, closed.inside)).toBe(true);
  expect(ladders.every((entry) => crossesWall(battle, entry.outside, entry.inside))).toBe(true);
});

it('grows the keep at each city level and depicts only completed districts and their actual ranks', () => {
  const levels = Array.from({ length: 6 }, (_, index) => {
    const level = index + 1;
    return planSettlement({ id: 'P01', development: {
      level, districts: { barracks: 1 + Number(level > 3) }, project: { request: { kind: 'district', district: 'stables' }, target: 1, remainingTurns: 1 },
    } });
  });
  expect(levels.map(({ citadel }) => citadel.tier)).toEqual([1, 1, 2, 2, 3, 3]);
  const halls = levels.map(({ buildings }) => buildings.find(({ kind }) => kind === 'hall')!);
  expect(halls.every(({ height }, index) => index === 0 || height > halls[index - 1].height)).toBe(true);
  expect(levels[2].districts.map(({ kind, rank }) => [kind, rank])).toEqual([['barracks', 1]]);
  expect(levels[3].districts.map(({ kind, rank }) => [kind, rank])).toEqual([['barracks', 2]]);
  expect(levels[2].districts[0].buildingIds).toHaveLength(3);
  expect(levels[3].districts[0].buildingIds).toHaveLength(5);
  const palace = planSettlement({ id: 'P11' });
  expect(palace).toEqual(planSettlement({ id: 'P11', development: initialCityDevelopment('P11') }));
  const [dx, dy] = palace.facing;
  const urbanPoints = palace.buildings.flatMap(({ footprint }) => footprint);
  const width = urbanPoints.map(([x, y]) => y * dx - x * dy);
  const depth = urbanPoints.map(([x, y]) => x * dx + y * dy);
  expect(Math.max(...width) - Math.min(...width)).toBeGreaterThan(80);
  expect(Math.max(...depth) - Math.min(...depth)).toBeGreaterThan(85);
  expect(palace.neighborhoods!.filter(({ center }) => !contains(center, palace.court)).length).toBeGreaterThanOrEqual(7);
});

it('uses the same saved settlement footprints, elevations and open gate clearance in live and replay terrain', () => {
  const initial = createRealm({ player: 1, opponents: [4] });
  const armyId = initial.armies[0].id;
  const target = atlas.provinces.find(({ id }) => id === 'P03')!;
  const approach = actRealm(initial, { type: 'march', armyId, target: target.gate }).state;
  const assault = actRealm(approach, { type: 'assault', armyId, cityId: target.id });
  expect(assault.error).toBeUndefined();
  const encounter = assault.state.pending;
  if (encounter?.kind !== 'land') throw new Error('Expected a settlement assault');
  const plan = encounter.battle.settlement!;
  const saved = structuredClone(plan);
  const field = encounter.field;
  const live = realmBattleTerrain(encounter);
  const replay = tacticalSettlementTerrain(field, { cityId: target.id, gateOpen: true, settlement: saved });
  const gate = worldToTactical(saved.gate, field);
  const objective = worldToTactical(saved.objective, field);
  expect(encounter.battle.gate).toMatchObject({ position: gate, courtyard: objective });
  for (const lane of [live, replay]) {
    expect(Number.isFinite(lane.costAt(gate))).toBe(true);
    expect(Number.isFinite(lane.costAt(objective))).toBe(true);
    expect(lane.forestAt!(objective)).toBe(false);
    expect(lane.elevationAt!(objective)).toBe(settlementElevation(plan, plan.objective));
  }
  const house = saved.buildings.find(({ kind }) => kind === 'hall')!;
  const [a, , b] = house.footprint;
  const from = middle(a, b, -0.5);
  const to = middle(a, b, 1.5);
  expect(settlementBlocksSight(saved, from, to)).toBe(true);
  expect(live.blocksSight!(worldToTactical(from, field), worldToTactical(to, field))).toBe(true);
  expect(replay.costAt(worldToTactical(middle(a, b), field))).toBe(Infinity);
  const { maxX, maxY } = settlementElevationBounds(saved);
  expect(settlementElevation(saved, [maxX + 1, maxY + 1])).toBe(0);
});

it('deploys every squad with an approach to a breach on the narrow Northern Mole', () => {
  const state = createRealm({ player: 1, opponents: [4] });
  const city = { ...state.cities.find(({ id }) => id === 'P48')!, development: mature };
  const road = atlas.roads.find(({ from }) => from === city.id)!;
  const attacker = { ...state.armies[0], position: road.centerline[1], cityId: null };
  const encounter = prepareRealmLandBattle(state, 'mole-assault', attacker, 'assault', undefined, city)!;
  const battle = createBattle(encounter.battle);
  battle.gateStrength = 0;
  const terrain = realmBattleTerrain(encounter);
  const attackers = battle.units.filter(({ side }) => side === 'attacker');
  expect(attackers.length).toBeGreaterThan(attacker.units.length);
  for (const { id, position } of attackers) {
    expect(findBattleRoute(battle, position, battle.spec.gate!.courtyard, terrain), id).not.toBeNull();
  }
});
