import { setImmediate } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { atlas, battleWindow, landCost, worldToTactical } from './atlas';
import type { Point } from './atlas';
import { createBattle } from './battle';
import { crossesWall, findBattleRoute } from './battle-navigation';
import { actRealm, createRealm, realmBattleTerrain } from './realm';
import { districtTypes, initialCityDevelopment } from './realm-development';
import type { CityDevelopment, DistrictType } from './realm-development';
import { prepareRealmLandBattle } from './realm-land';
import { ringContains, ringDistance, wallSectionSpans, wallSegmentDistance } from './settlement-fortifications';
import { planSettlement, settlementBlocksSight, settlementElevation, settlementElevationBounds, settlementHasInnerWall,
  settlementLaneAt, settlementObstructs, settlementWallHeight, settlementWallMaterial, tacticalSettlementTerrain } from './settlement-plan';
import type { SettlementPlan } from './settlement-plan';

const mature: CityDevelopment = {
  level: 6, marketLevel: 2, districts: Object.fromEntries(districtTypes.map((district) => [district, 3])) as Record<DistrictType, number>, project: null,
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

function perimeterArea(ring: readonly Point[]): number {
  return Math.abs(ring.reduce((area, [x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % ring.length];
    return area + x * nextY - y * nextX;
  }, 0)) / 2;
}

it('fits independent breaches along long curtains without using the gate or bastions', () => {
  const spans = wallSectionSpans(42, [[0, 1.6], [18, 22], [40.4, 42]]);
  expect(spans.length).toBeGreaterThanOrEqual(10);
  expect(spans.every(([start, end]) => end - start >= 2.45
    && start >= 1.6 && end <= 40.4 && (end <= 18 || start >= 22))).toBe(true);

  for (const [id, development] of [['P03', { level: 1, districts: {}, project: null }], ['P11', mature]] as const) {
    const { siege, fortifications } = planSettlement({ id, development });
    const sections = siege!.sections!;
    expect(sections.length, id).toBeGreaterThan(5);
    expect(new Set(sections.map(({ id }) => id)).size).toBe(sections.length);
    for (const section of sections) {
      const wall = siege!.walls!.find(({ id }) => id === section.wallId)!;
      for (const point of [section.from, middle(section.from, section.to), section.to]) {
        expect(wallSegmentDistance(point, wall.from, wall.to)).toBeLessThan(1e-8);
        for (const bastion of fortifications!.bastions) {
          expect(Math.hypot(point[0] - bastion.position[0], point[1] - bastion.position[1])).toBeGreaterThanOrEqual(bastion.radius);
        }
        for (const gate of siege!.entries.filter(({ kind, wallId }) => kind === 'gate' && wallId === wall.id)) {
          expect(Math.hypot(point[0] - gate.position[0], point[1] - gate.position[1])).toBeGreaterThan(gate.openingWidth / 2);
        }
      }
    }
  }
});

it('gives maximum double-wall cities nearly triple the space of a single wall at the same city level', () => {
  for (const id of ['P01', 'P11']) {
    const single = planSettlement({ id, development: { ...mature, districts: { ...mature.districts, walls: 1 } } });
    const double = planSettlement({ id, development: mature });
    expect(single.fortifications!.layers).toHaveLength(1);
    expect(double.fortifications!.layers).toHaveLength(2);
    const ratio = perimeterArea(double.fortifications!.perimeter) / perimeterArea(single.fortifications!.perimeter);
    expect(ratio, id).toBeGreaterThan(2.8);
    expect(ratio, id).toBeLessThan(3.5);
    expect(double.musterGrounds!.length, id).toBeGreaterThan(single.musterGrounds!.length);
  }
}, 25_000);

function checkKeep(plan: SettlementPlan) {
  const { cityId, fortifications, buildings, citadel, objective } = plan;
  const halls = buildings.filter(({ kind }) => kind === 'hall');
  expect(halls, cityId).toHaveLength(1);
  const corners = halls[0].footprint;
  const posts = plan.siege!.wallPositions;
  expect(new Set(posts.map(({ id }) => id)).size, cityId).toBe(posts.length);
  expect(contains(citadel.origin, corners), cityId).toBe(true);
  expect(settlementObstructs(plan, objective), cityId).toBe(false);
  for (const { perimeter, height, id, material } of fortifications!.layers!) {
    expect(material, cityId).toBe(settlementWallMaterial(cityId, plan.level, fortifications!.rank, id));
    expect(ringContains(objective, perimeter), cityId).toBe(true);
    expect(citadel.terraces.flat().every((p) => ringContains(p, perimeter)), cityId).toBe(true);
    for (const [i, start] of corners.entries()) {
      for (const t of [0, 0.25, 0.5, 0.75]) {
        const point = middle(start, corners[(i + 1) % corners.length], t);
        expect(ringContains(point, perimeter) && ringDistance(point, perimeter) > 0.65, cityId).toBe(true);
      }
    }
    const edges = plan.siege!.walls!.filter((wall) => wall.layer === id);
    expect(edges.every((edge) => edge.height === height), cityId).toBe(true);
    expect(plan.siege!.wallPositions.some((station) => edges.some((edge) => edge.id === station.wallId)),
      `${cityId} ${id} wall post`).toBe(true);
    for (const station of plan.siege!.wallPositions) {
      if (edges.some((edge) => edge.id === station.wallId)) expect(station.elevation, cityId).toBe(height);
    }
  }
}

it('keeps the willow port citadel behind the palisade as the court grows and the walls change material', () => {
  for (let level = 1; level <= 6; level++) {
    for (const walls of [0, 1, 2, 3]) {
      const plan = planSettlement({ id: 'P03', development: { level, districts: { walls }, project: null } });
      checkKeep(plan);
      expect(plan.port).toBeDefined();
      if (level <= 2 && !walls) expect(plan.fortifications!.layers![0].material).toBe('palisade');
    }
  }
}, 15_000);

it('fits a compact fighting platform alongside the gate in a tight three-gate court', () => {
  const plan = planSettlement({ id: 'P35', development: {
    level: 6, portLevel: 3, uniqueLevel: 3, marketLevel: 3, project: null,
    districts: { works: 3, barracks: 3, walls: 3, forge: 2, stables: 2, workshop: 2 },
  } });
  checkKeep(plan);
  for (const post of plan.siege!.wallPositions) {
    expect(settlementObstructs(plan, post.access)).toBe(false);
  }
});

it('keeps an enlarged coastal ward and its angled walls on dry ground', () => {
  const plan = planSettlement({ id: 'P17', development: { level: 4, districts: { walls: 1 }, project: null } });
  checkKeep(plan);
  expect(plan.siege?.walls?.length).toBeGreaterThan(4);
  for (const { from, to } of plan.siege!.walls!) {
    const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 3);
    for (let i = 0; i <= steps; i++) {
      expect(Number.isFinite(landCost(middle(from, to, i / steps), { ignoreCourtyards: true }))).toBe(true);
    }
  }
});

it('varies the rings independently of one another and respects the actual coastal footprint', () => {
  const rings = (id: string, walls: number) => {
    const city = { id, development: { ...mature, districts: { walls } } };
    const plan = planSettlement(city);
    checkKeep(plan);
    expect(settlementHasInnerWall(city)).toBe(plan.fortifications!.layers!.length > 1);
    return plan.fortifications!.layers!.map(({ material }) => material);
  };
  expect(rings('P10', 2)).toEqual(['timber', 'timber']);
  expect(rings('P10', 3)).toEqual(['timber', 'stone']);
  expect(rings('P11', 3)).toEqual(['stone', 'stone']);
  expect(rings('P05', 2)).toEqual(['timber', 'stone']);
  expect(settlementWallHeight(2, 0, 'palisade')).toBeLessThan(settlementWallHeight(2, 0, 'timber'));
  expect(settlementWallHeight(2, 0, 'timber')).toBeLessThan(settlementWallHeight(2, 0, 'stone'));
});

const settlementBatches = Array.from({ length: Math.ceil(atlas.provinces.length / 10) }, (_, index) => {
  const provinces = atlas.provinces.slice(index * 10, (index + 1) * 10);
  return { first: provinces[0].id, last: provinces.at(-1)!.id, provinces };
});

it.each(settlementBatches)('keeps fully developed settlements $first–$last within the battlefield with dry districts and open streets', async ({ provinces }) => {
  for (const city of provinces) {
    // Let Vitest receive worker progress between expensive procedural plans.
    await setImmediate();
    const plan = planSettlement({ id: city.id, development: mature });
    const window = battleWindow(city.gate, 2);
    expect(plan.districts.map(({ kind }) => kind), city.id).toEqual(districtTypes.filter((kind) => kind !== 'walls'));
    expect(plan.districts.every(({ rank }) => rank === 3), city.id).toBe(true);
    checkKeep(plan);
    expect(settlementHasInnerWall({ id: city.id, development: mature }), city.id).toBe(plan.fortifications!.layers!.length > 1);
    expect(plan.buildings.some(({ kind }) => kind === 'walls'), city.id).toBe(false);
    expect(plan.markets, city.id).toHaveLength(1);
    expect(plan.markets[0].buildingIds.length, city.id).toBeGreaterThanOrEqual(5);
    expect(plan.fortifications, city.id).toMatchObject({ rank: 3, perimeter: plan.fortifications?.layers?.[0]?.perimeter });
    expect(plan.fortifications!.perimeter.length, city.id).toBeGreaterThan(4);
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
    expect(front.position, city.id).toEqual(plan.gate);
    if (plan.gate !== city.gate) {
      expect(Number.isFinite(landCost(plan.gate, { window, cityId: city.id, gateOpen: true })), city.id).toBe(true);
    }
    expect(front.id, city.id).toBe('gate-front');
    for (const edge of siege.walls ?? []) {
      for (let fraction = 0; fraction <= 1; fraction += 0.125) {
        expect(Number.isFinite(landCost(middle(edge.from, edge.to, fraction))), `${city.id} ${edge.id}`).toBe(true);
        expect(plan.buildings.some(({ footprint }) => contains(middle(edge.from, edge.to, fraction), footprint)),
          `${city.id} ${edge.id}`).toBe(false);
      }
    }
    for (const entry of siege.entries) {
      const actualWall = siege.walls?.find(({ id }) => id === entry.wallId);
      expect(actualWall, `${city.id} ${entry.id}`).toBeDefined();
      const ring = plan.fortifications!.layers!.find(({ id }) => id === actualWall!.layer)!.perimeter;
      expect(wallSegmentDistance(entry.position, actualWall!.from, actualWall!.to)).toBeLessThan(1e-8);
      expect(ringContains(entry.outside, ring), `${city.id} ${entry.id}`).toBe(false);
      expect(ringContains(entry.inside, ring), `${city.id} ${entry.id}`).toBe(true);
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
}, 60_000);

it('gives each initial settlement a usable ladder site on its actual wall', () => {
  for (const city of atlas.provinces) {
    const plan = planSettlement(city);
    checkKeep(plan);
    const { siege } = plan;
    const ladder = siege?.entries.find(({ kind }) => kind === 'ladder');
    expect(ladder, city.id).toBeDefined();
    const wall = siege!.walls!.find(({ id }) => id === ladder!.wallId)!;
    const station = siege!.wallPositions.find(({ id }) => id === ladder!.stationId)!;
    expect(wall.layer, city.id).toBe('outer');
    expect(wallSegmentDistance(ladder!.position, wall.from, wall.to), city.id).toBeLessThan(1e-8);
    expect(station.wallId, city.id).toBe(wall.id);
    expect(station.elevation, city.id).toBe(wall.height);
    expect(ladder!.approach.at(-1), city.id).toEqual(ladder!.outside);
  }
}, 15_000);

it('encloses a large keep, market and stable ward inside the fortified Palace perimeter', () => {
  const place = atlas.provinces.find(({ id }) => id === 'P11')!;
  const low = planSettlement({ id: place.id, development: { level: 2, districts: {}, project: null } });
  const high = planSettlement({ id: place.id, development: mature });
  const span = ([a, b]: readonly Point[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  expect(perimeterArea(high.fortifications!.perimeter)).toBeGreaterThan(perimeterArea(low.fortifications!.perimeter) * 2.4);
  expect(span(high.court.slice(1, 3))).toBeGreaterThan(span(low.court.slice(1, 3)));
  expect(high.siege!.entries.find(({ id }) => id === 'gate-front')?.position).toEqual(high.gate);
  expect(high.lanes.some(({ centerline }) => centerline.includes(place.gate) && centerline.includes(high.gate))).toBe(true);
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
  const { entries, walls } = high.siege!;
  expect(entries.filter(({ kind, wallId }) => kind === 'gate' && walls!.find(({ id }) => id === wallId)?.layer === 'outer')).toHaveLength(3);
  expect(entries.filter(({ kind }) => kind === 'ladder').length).toBeGreaterThanOrEqual(2);
  const [outer, inner] = high.fortifications!.layers!;
  expect(inner.perimeter.every((point) => ringContains(point, outer.perimeter) && ringDistance(point, outer.perimeter) >= 2.65)).toBe(true);
  expect(inner.height).toBeGreaterThan(outer.height);
  expect(hall.footprint.every((point) => ringContains(point, inner.perimeter))).toBe(true);
  expect(ringContains(high.objective, inner.perimeter)).toBe(true);
  expect(settlementObstructs(high, high.objective)).toBe(false);
  expect(settlementElevation(high, high.citadel.origin) - settlementElevation(high, high.gate)).toBeGreaterThan(3);
  const [east, north] = high.facing;
  expect(high.neighborhoods!.filter(({ outline: [a, b] }) =>
    Math.abs((b[0] - a[0]) * east + (b[1] - a[1]) * north) > 0.5).length).toBeGreaterThanOrEqual(3);
  for (const { entrance, buildingIds } of high.neighborhoods!) {
    const streets = high.lanes.filter(({ centerline: [start] }) => start[0] === entrance[0] && start[1] === entrance[1]);
    expect(streets).toHaveLength(2);
    expect(streets.some(({ centerline }) => centerline.length >= 5)).toBe(true);
    const homes = high.buildings.filter(({ id }) => buildingIds.includes(id));
    const widths = homes.map(({ footprint: [a, b] }) => Math.round(span([a, b]) * 100));
    expect(new Set(widths).size).toBeGreaterThanOrEqual(5);
  }
  expect(high.buildings.filter(({ role }) => role === 'annex' || role === 'longhouse').length).toBeGreaterThanOrEqual(10);
});

it('gives completed markets, unique quarters and coastal ports separate physical growth', () => {
  const place = atlas.provinces.find(({ id }) => id === 'P42')!;
  const bare = planSettlement({ id: place.id, development: { level: 4, districts: {}, project: null } });
  const full = planSettlement({ id: place.id, development: { ...mature, marketLevel: 3, uniqueLevel: 3, portLevel: 3 } });
  expect(bare.marketLevel).toBe(1);
  expect(full.marketLevel).toBe(3);
  expect(full.markets[0].buildingIds.length).toBeGreaterThan(bare.markets[0].buildingIds.length);
  expect(bare.unique).toMatchObject({ level: 0 });
  expect(bare.unique?.buildingIds).toBeUndefined();
  expect(full.unique?.level).toBe(3);
  expect(full.unique?.buildingIds?.length).toBeGreaterThanOrEqual(6);
  expect(full.unique?.buildingIds?.map((id) => full.buildings.find((building) => building.id === id)?.role))
    .toContain(full.unique?.kind);
  expect(bare.port?.level).toBe(1);
  expect(full.port?.level).toBe(3);
  expect(full.port?.dock).toEqual(place.dock);
  for (const obstacle of full.port?.obstacles ?? []) {
    expect(settlementObstructs(full, middle(obstacle[0], obstacle[2]))).toBe(true);
    for (const { footprint } of full.buildings) {
      expect(footprint.some((point) => ringContains(point, obstacle))).toBe(false);
    }
  }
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
  const secondaries = battle.spec.siege!.entries.filter(({ kind, id }) => kind === 'gate' && id !== primary.id && !id.includes('-inner-'));
  const ladders = battle.spec.siege!.entries.filter(({ kind, id }) => kind === 'ladder' && !id.includes('-inner-'));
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
  const inner = battle.spec.siege!.entries.find(({ id }) => id === 'gate-inner-front')!;
  expect(crossesWall(battle, inner.outside, inner.inside)).toBe(true);
  expect(findBattleRoute(battle, breached.inside, inner.outside, terrain)).not.toBeNull();
  expect(findBattleRoute(battle, breached.inside, battle.spec.gate!.courtyard, terrain)).toBeNull();
  battle.gateStrengths![inner.id] = 0;
  expect(findBattleRoute(battle, breached.inside, battle.spec.gate!.courtyard, terrain)).not.toBeNull();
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
  const areas = levels.map(({ fortifications }) => perimeterArea(fortifications!.perimeter));
  expect(areas[0]).toBeGreaterThan(300);
  expect(areas.at(-1)).toBeGreaterThan(700);
  expect(areas.every((area, index) => index === 0 || area > areas[index - 1])).toBe(true);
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
  expect(palace.neighborhoods!.length).toBeGreaterThanOrEqual(7);
  expect(palace.neighborhoods!.filter(({ center }) => !ringContains(center, palace.fortifications!.perimeter)).length).toBeGreaterThanOrEqual(3);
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

it('keeps clear mustering space alongside inhabited wards in coastal forts and the Palace', () => {
  const coastal = { level: 1, districts: {}, project: null };
  for (const [id, development, minimum] of [
    ['P01', coastal, 4], ['P03', coastal, 4], ['P11', mature, 7],
  ] as const) {
    const plan = planSettlement({ id, development });
    const perimeter = plan.fortifications!.perimeter;
    const window = battleWindow(plan.gate);
    expect(plan.musterGrounds!.length, id).toBeGreaterThanOrEqual(minimum);
    for (const ground of plan.musterGrounds!) {
      expect(rectangleArea(ground), id).toBeCloseTo(5.2 * 5.2);
      for (const x of [0, 0.25, 0.5, 0.75, 1]) for (const y of [0, 0.25, 0.5, 0.75, 1]) {
        const point = middle(middle(ground[0], ground[1], x), middle(ground[3], ground[2], x), y);
        expect(ringContains(point, perimeter), id).toBe(true);
        expect(Number.isFinite(landCost(point, { window, cityId: id, gateOpen: true })), id).toBe(true);
        expect(settlementObstructs(plan, point), id).toBe(false);
      }
    }
    expect(plan.wards!.length, id).toBeGreaterThan(0);
    for (const ward of plan.wards!) {
      expect(ward.outline.every((point) => ringContains(point, perimeter)), id).toBe(true);
      expect(plan.lanes.some(({ centerline: [start] }) => start[0] === ward.entrance[0] && start[1] === ward.entrance[1]), id).toBe(true);
    }
  }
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
  const inner = battle.spec.siege?.entries.find(({ id }) => id === 'gate-inner-front');
  const firstCourt = inner?.outside ?? battle.spec.gate!.courtyard;
  for (const { id, position } of attackers) {
    expect(findBattleRoute(battle, position, firstCourt, terrain), id).not.toBeNull();
  }
  if (inner) battle.gateStrengths![inner.id] = 0;
  for (const { id, position } of attackers) {
    expect(findBattleRoute(battle, position, battle.spec.gate!.courtyard, terrain), id).not.toBeNull();
  }
});
