import { describe, expect, it } from 'vitest';
import {
  atlas, battleWindow, cityCourtyard, clipLineToWindow, clipPolygonToWindow, crossingOutline, crossings,
  findLandRoute, imperialCapitalId, landCost, limitRoute, nearestWorldPosition, portLandingPoint, provinceAt,
  previousDockForProvince, previousEasternLandAt, relocateEasternPoint, startingRealmProvinces, tacticalToWorld, waterCost,
  willowBridge, willowFord, worldContinentAt, worldContinents, worldIslands, worldToTactical,
} from './atlas';
import type { Point } from './atlas';
import { findWaterRoute } from './naval-navigation';

describe('campaign atlas', () => {
  it('populates both mainlands and retains the three settlements on offshore islands', () => {
    expect(atlas.provinces).toHaveLength(47);
    expect(atlas.provinces.filter(({ dock }) => dock)).toHaveLength(17);
    expect(atlas.factions).toHaveLength(6);
    expect(atlas.roads).toHaveLength(61);
    expect(worldIslands).toHaveLength(3);
    expect(['west', 'east', 'cedar', 'amber'].map((landmass) =>
      atlas.provinces.filter(({ landmassId }) => landmassId === landmass).length)).toEqual([20, 24, 2, 1]);
    expect(atlas.provinces.every((city) => provinceAt(city.gate)?.id === city.id)).toBe(true);
    expect(provinceAt([360, 270])).toBeUndefined();
    expect(provinceAt([179.5, 375.5])?.id).toBe('P17'); // Exactly between P17 and P18.
  });

  it('winds roads through the terrain while keeping every centerline traversable', () => {
    expect(atlas.roads.filter(({ centerline }) => centerline.length > 5).length).toBeGreaterThan(50);
    for (const { id, centerline } of atlas.roads) {
      for (let index = 1; index < centerline.length; index += 1) {
        const [x, z] = centerline[index - 1];
        const [endX, endZ] = centerline[index];
        const steps = Math.ceil(Math.hypot(endX - x, endZ - z) / 0.5);
        for (let step = 0; step < steps; step += 1) {
          const t = (step + 0.5) / steps;
          expect(landCost([x + (endX - x) * t, z + (endZ - z) * t]), id).toBeLessThan(Infinity);
        }
      }
    }
  });

  it('gives bridge and ford priority over water and the road surface', () => {
    expect(landCost(willowBridge)).toBe(0.7);
    expect(landCost(willowFord)).toBe(2);
    expect(landCost([400, 77])).toBe(Infinity);
    expect(waterCost(willowBridge)).toBe(Infinity);
    expect(waterCost([360, 152])).toBe(2);
    expect(waterCost([360, 220])).toBe(1);
    expect(landCost([374, 85])).toBe(1.5);
    const bridge = crossings.find(({ center }) => center === willowBridge)!;
    const [left, right] = crossingOutline(bridge).map((point) => worldToTactical(point, battleWindow(willowBridge)));
    expect(Math.hypot(right[0] - left[0], right[1] - left[1])).toBeCloseTo(16);
  });

  it('routes along the authored road and preserves fractional movement at a stop', () => {
    const point = atlas.provinces[0].gate;
    const route = findLandRoute(point, willowBridge)!;
    const roadLength = Math.hypot(41, 37);
    expect(route.points).toEqual([point, willowBridge]);
    expect(route.cost).toBeCloseTo(roadLength * 0.7);
    const march = limitRoute(route, route.cost / 4);
    expect(march.cost).toBeCloseTo(roadLength * 0.7 / 4);
    expect(march.points[1][0]).toBeCloseTo(point[0] + 41 / 4);
    expect(march.points[1][1]).toBeCloseTo(point[1] - 37 / 4);
    expect(limitRoute(route, 0).points).toEqual([point]);
  });

  it('routes around an impassable river segment and rejects destinations in the open sea', () => {
    const start: Point = [389, 80];
    const end: Point = [407, 80];
    const route = findLandRoute(start, end)!;
    expect(route.points.length).toBeGreaterThan(2);
    expect(route.points.at(-1)).toEqual(end);
    for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1];
      const b = route.points[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25));
      for (let step = 0; step < steps; step++) {
        const t = (step + 0.5) / steps;
        expect(landCost([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])).toBeLessThan(Infinity);
      }
    }
    expect(findLandRoute(start, [360, 270])).toBeNull();
  });

  it('places the six states on two continents and keeps every authored capital connected to its towns', () => {
    expect(worldContinents.map(({ factionIds }) => factionIds)).toEqual([[1, 5, 6], [2, 3, 4]]);
    expect(atlas.factions.map(({ id }) => startingRealmProvinces(id).length)).toEqual([3, 4, 3, 3, 4, 4]);
    const holdings = atlas.factions.flatMap(({ id }) => startingRealmProvinces(id));
    expect(holdings).not.toContain(imperialCapitalId);
    expect(holdings).not.toContain('P03');
    expect(holdings.every((id) => Number(id.slice(1)) < 25)).toBe(true);
    const linkedTo = (start: string) => {
      const visited = new Set([start]);
      for (const id of visited) {
        for (const { from, to } of atlas.roads) {
          if (id === from) visited.add(to);
          if (id === to) visited.add(from);
        }
      }
      return visited;
    };
    const capitalNetworks = new Map(atlas.factions.map(({ id, capital }) => [id, linkedTo(capital)]));
    for (const city of atlas.provinces) {
      expect(worldContinentAt(city.gate)?.id).toBe(city.landmassId);
      expect(provinceAt(city.gate)?.id).toBe(city.id);
      expect(cityCourtyard(city).every((point) => worldContinentAt(point) === worldContinentAt(city.gate))).toBe(true);
      const dock = city.dock;
      if (dock) {
        expect(waterCost(dock)).toBeLessThan(Infinity);
        const landing = portLandingPoint(city);
        expect(landing).toBeDefined();
        expect(provinceAt(landing!)?.id).toBe(city.id);
        expect(landCost(landing!)).toBeLessThan(Infinity);
        expect(waterCost(landing!)).toBe(Infinity);
        expect(findLandRoute(landing!, city.gate)).not.toBeNull();
        const distanceToDock = ([x, z]: Point) => Math.hypot(x - dock[0], z - dock[1]);
        const shipping = [...atlas.water.tradeEntrances].sort((a, b) => distanceToDock(a.point) - distanceToDock(b.point));
        expect(shipping.some(({ point }) => findWaterRoute(dock, point) !== null)).toBe(true);
      } else {
        expect(capitalNetworks.get(city.sector)?.has(city.id)).toBe(true);
      }
    }
  });

  it('keeps the continents disconnected on foot and the full strait navigable', () => {
    const gate = (id: string) => atlas.provinces.find((province) => province.id === id)!.gate;
    for (const { from, to } of atlas.roads) expect(worldContinentAt(gate(from))).toBe(worldContinentAt(gate(to)));
    expect(findLandRoute(gate('P03'), gate('P06'))).toBeNull();
    expect(findLandRoute(gate('P18'), gate('P15'))).toBeNull();
    const westPort = atlas.provinces.find(({ id }) => id === 'P21')!.dock!;
    const eastPort = atlas.provinces.find(({ id }) => id === 'P05')!.dock!;
    expect(findWaterRoute(westPort, eastPort)).not.toBeNull();
    expect(findWaterRoute([650, 0], [650, 780])?.cost).toBeCloseTo(780);
    expect(findWaterRoute([0, 620], [665, 620])?.cost).toBeCloseTo(665);
    expect(waterCost([360, 270])).toBe(1);
    expect(landCost([479, 4])).toBe(Infinity);
    const moved = nearestWorldPosition([479, 4], (point) => worldContinentAt(point) !== undefined && Number.isFinite(landCost(point)));
    expect(moved).toBeDefined();
    expect(landCost(moved!)).toBeLessThan(Infinity);
  });

  it('sails to settled islands and follows the road between the two towns on Cedar Island', () => {
    const city = (id: string) => atlas.provinces.find((province) => province.id === id)!;
    const cedar = city('P25');
    const salt = city('P26');
    const amber = city('P27');
    expect(worldContinentAt(cedar.gate)).toBe(worldContinentAt(salt.gate));
    expect(worldContinentAt(cedar.gate)).not.toBe(worldContinentAt(amber.gate));
    const road = findLandRoute(cedar.gate, salt.gate)!;
    expect(road.cost).toBeLessThan(40);
    expect(findLandRoute(cedar.gate, amber.gate)).toBeNull();
    expect(findLandRoute(amber.gate, city('P15').gate)).toBeNull();
    expect(findWaterRoute(city('P01').dock!, cedar.dock!)).not.toBeNull();
    expect(findWaterRoute(salt.dock!, amber.dock!)).not.toBeNull();
    expect(findWaterRoute(city('P05').dock!, [399, 580])).not.toBeNull();
    expect(provinceAt([360, 560])).toBeUndefined();
    expect(worldContinentAt([360, 560])?.id).toBe('crags');
  });

  it('maps old eastern gates and ports to the new continent without shifting Willow', () => {
    const easternGate: Point = [515, 204];
    expect(previousEasternLandAt(easternGate)).toBe(true);
    expect(previousEasternLandAt(willowBridge)).toBe(false);
    expect(provinceAt(relocateEasternPoint(easternGate))?.id).toBe('P05');
    expect(relocateEasternPoint(previousDockForProvince('P05')!)).toEqual(atlas.provinces.find(({ id }) => id === 'P05')?.dock);
    expect(previousDockForProvince('P25')).toBeUndefined();
  });
});

describe('battle terrain', () => {
  it('round-trips the bridge example at all authored landmarks', () => {
    const field = battleWindow(willowBridge);
    expect(field).toEqual({ origin: atlas.example.origin, size: atlas.example.window });
    for (const landmark of atlas.example.landmarks) {
      expect(worldToTactical(landmark.world, field)).toEqual(landmark.tactical);
      expect(tacticalToWorld(landmark.tactical, field)).toEqual(landmark.world);
    }
  });

  it('moves an edge encounter window inside the world without mirroring it', () => {
    const center = [18, 30] as const;
    const field = battleWindow(center);
    expect(field).toEqual({ origin: [0, 0], size: [120, 90] });
    expect(worldToTactical(center, field)).toEqual([72, 120]);
    expect(battleWindow([1269, 779], 2)).toEqual({ origin: [1090, 645], size: [180, 135] });
    expect(battleWindow(willowBridge, 1).size).toEqual([150, 112.5]);
  });

  it('clips geometry at the window boundary and keeps unrelated courtyards closed', () => {
    const field = battleWindow(willowBridge);
    expect(clipLineToWindow([321, 80], [381, 80], field)).toEqual([[341, 80], [381, 80]]);
    expect(clipLineToWindow([335, 60], [335, 100], field)).toBeNull();
    expect(clipPolygonToWindow([[330, 60], [350, 60], [350, 70], [330, 70]], field)).toEqual([
      [341, 60], [350, 60], [350, 70], [341, 70],
    ]);
    const willow = atlas.provinces.find(({ id }) => id === 'P03')!;
    const [a, b] = cityCourtyard(willow);
    expect([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]).toEqual(willow.gate);
    expect(landCost(willow.gate, { window: field })).toBe(Infinity);
    expect(landCost(willow.gate, { window: field, cityId: 'P03', gateOpen: true })).toBeLessThan(Infinity);
    expect(landCost(atlas.provinces[0].gate, { window: field, cityId: 'P03', gateOpen: true })).toBe(Infinity);
  });
});
