import { expect, it } from 'vitest';
import type { Point } from './atlas';
import { windRoadCenterline } from './road-centerline';

function sampleRoad(path: readonly Point[], observe: (point: Point) => void) {
  for (let index = 1; index < path.length; index++) {
    const [x0, z0] = path[index - 1];
    const [x1, z1] = path[index];
    const slices = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.4));
    for (let sample = 0; sample <= slices; sample++) {
      const progress = sample / slices;
      observe([x0 + (x1 - x0) * progress, z0 + (z1 - z0) * progress]);
    }
  }
}

it('builds reproducible curves without moving authored gates and waypoints', () => {
  const anchors = [[0, 0], [65, 0], [140, 0]] as const;
  const options = { id: 'regional-trade-road', costAt: () => 1, width: 3 };
  const road = windRoadCenterline(anchors, options)!;
  expect(windRoadCenterline(anchors, options)).toEqual(road);
  expect(windRoadCenterline(anchors, { ...options, id: 'coastal-road' })).not.toEqual(road);
  expect(road[0]).toBe(anchors[0]);
  expect(road).toContain(anchors[1]);
  expect(road.at(-1)).toBe(anchors[2]);
  expect(Math.max(...road.map(([, z]) => Math.abs(z)))).toBeGreaterThan(3);
});

it('keeps the fixed river crossing aligned while bending the surrounding dry route toward a valley', () => {
  const anchors = [[0, 0], [79, 0], [95, 0], [138, 0]] as const;
  const costAt = ([x, z]: Point) => {
    if (x >= 32 && x <= 52) return z >= 9 && z <= 22 ? 1.2 : Infinity;
    if (x > 81 && x < 93) return Math.abs(z) <= 1 ? 1 : Infinity;
    return 1;
  };
  const road = windRoadCenterline(anchors, { id: 'gorge-bridge', costAt, lockedSegments: [1], width: 2.5 })!;
  expect(road[road.indexOf(anchors[1]) + 1]).toBe(anchors[2]);
  sampleRoad(road, (point) => expect(Number.isFinite(costAt(point))).toBe(true));
});

it('keeps the centerline dry in narrow terrain and declines to connect across water', () => {
  const anchors = [[0, 0], [80, 0]] as const;
  const road = windRoadCenterline(anchors, { id: 'narrow-path', width: 3, costAt: ([, z]) => Math.abs(z) < 0.5 ? 1 : Infinity });
  expect(road?.every(([, z]) => z === 0)).toBe(true);
  expect(windRoadCenterline(anchors, { id: 'island-channel', costAt: ([x]) => x >= 30 && x <= 50 ? Infinity : 1 })).toBeNull();
});
