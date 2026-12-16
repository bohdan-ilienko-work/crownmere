import { describe, expect, it } from 'vitest';
import {
  atlas, battleWindow, cityCourtyard, clipLineToWindow, clipPolygonToWindow, crossingOutline, crossings,
  findLandRoute, imperialCapitalId, landCost, limitRoute, nearestWorldPosition, portLandingPoint, provinceAt,
  startingRealmProvinces, tacticalToWorld, waterCost, willowBridge, willowFord, worldContinentAt, worldContinents, worldToTactical,
} from './atlas';
import type { Point } from './atlas';
import { findWaterRoute } from './naval-navigation';

describe('campaign atlas', () => {
  it('retains the authored gates, ports, factions and roads', () => {
    expect(atlas.provinces).toHaveLength(24);
    expect(atlas.provinces.filter(({ dock }) => dock)).toHaveLength(6);
    expect(atlas.factions).toHaveLength(6);
    expect(atlas.roads).toHaveLength(28);
    expect(atlas.provinces.every((city) => provinceAt(city.gate)?.id === city.id)).toBe(true);
    expect(provinceAt([360, 270])).toBeUndefined();
    expect(provinceAt([326, 102])?.id).toBe('P01'); // Exactly between P01 and P02.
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
    for (const city of atlas.provinces) {
      expect(worldContinentAt(city.gate)?.factionIds).toContain(city.sector);
      expect(provinceAt(city.gate)?.id).toBe(city.id);
      expect(cityCourtyard(city).every((point) => worldContinentAt(point) === worldContinentAt(city.gate))).toBe(true);
      if (city.dock) {
        expect(waterCost(city.dock)).toBeLessThan(Infinity);
        const landing = portLandingPoint(city);
        expect(landing).toBeDefined();
        expect(provinceAt(landing!)?.id).toBe(city.id);
        expect(landCost(landing!)).toBeLessThan(Infinity);
        expect(waterCost(landing!)).toBe(Infinity);
        expect(findLandRoute(landing!, city.gate)).not.toBeNull();
        expect(atlas.water.tradeEntrances.some(({ point }) => findWaterRoute(city.dock!, point) !== null)).toBe(true);
      } else {
        const capital = atlas.provinces.find(({ sector, dock }) => sector === city.sector && dock)!;
        expect(findLandRoute(capital.gate, city.gate)).not.toBeNull();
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
    expect(findWaterRoute([479, 4], [219, 596])).not.toBeNull();
    for (const [mouth, depth] of [[450, 100], [181, 400]]) {
      for (let x = mouth; x <= mouth + 100; x += 2) expect(waterCost([x, depth])).toBeLessThan(Infinity);
    }
    expect(waterCost([360, 270])).toBe(1);
    expect(landCost([479, 4])).toBe(Infinity);
    const moved = nearestWorldPosition([479, 4], (point) => worldContinentAt(point) !== undefined && Number.isFinite(landCost(point)));
    expect(moved).toBeDefined();
    expect(landCost(moved!)).toBeLessThan(Infinity);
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
    expect(battleWindow([839, 599], 2)).toEqual({ origin: [660, 465], size: [180, 135] });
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
