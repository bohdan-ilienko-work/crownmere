import { describe, expect, it } from 'vitest';
import { atlas, battleWindow, cityCourtyard, findLandRoute, landCost, portLandingPoint, waterCost, worldContinentAt } from './atlas';
import type { Point } from './atlas';
import type { CityDevelopment } from './realm-development';
import { ringContains, ringDistance } from './settlement-fortifications';
import { planSettlementPort } from './settlement-port';

const coastal = atlas.provinces.filter(({ dock }) => dock !== null);
const levels = [1, 2, 3];
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function samples(from: Point, to: Point, gap = 0.26): Point[] {
  const steps = Math.max(1, Math.ceil(distance(from, to) / gap));
  return Array.from({ length: steps + 1 }, (_, step) => {
    const fraction = step / steps;
    return [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction];
  });
}

function development(portLevel: number): CityDevelopment {
  return { level: 6, districts: {}, project: null, portLevel };
}

describe('tactical port plans', () => {
  it('covers the 28 atlas ports and leaves inland cities without port structures', () => {
    expect(coastal).toHaveLength(28);
    for (const inland of atlas.provinces.filter(({ dock }) => !dock)) {
      expect(planSettlementPort(inland, { id: inland.id, development: development(3) }, cityCourtyard(inland))).toBeUndefined();
    }
  });

  it.each(coastal)('$id keeps its landing, anchorage, sheds and berths legal at each level', (place) => {
    const court = cityCourtyard(place);
    const window = battleWindow(place.gate);
    const land = { window, cityId: place.id, gateOpen: true };
    const shore = portLandingPoint(place);
    expect(shore).toBeDefined();
    expect(Number.isFinite(landCost(shore!, land))).toBe(true);
    expect(Number.isFinite(waterCost(place.dock!))).toBe(true);
    expect(findLandRoute(shore!, place.gate, land)).not.toBeNull();
    expect(worldContinentAt(shore!)?.id).toBe(place.landmassId);
    const pier = samples(shore!, place.dock!).map((point) => Number.isFinite(waterCost(point)));
    const shoreEdge = pier.indexOf(true);
    expect(shoreEdge, `${place.id} pier starts on land and reaches open water`).toBeGreaterThan(0);
    expect(pier.slice(shoreEdge).every(Boolean), `${place.id} pier leaves the shoreline once`).toBe(true);
    const plans = levels.map((portLevel) => planSettlementPort(place, { id: place.id, development: development(portLevel) }, court));
    for (const [index, port] of plans.entries()) {
      const label = `${place.id} level ${levels[index]}`;
      expect(port, label).toBeDefined();
      if (!port) continue;
      const { dock, angle, center, lane, obstacles, boats } = port;
      expect(port).toMatchObject({ dock: place.dock, shore, level: levels[index], condition: 100 });
      expect(distance(center, shore!)).toBeCloseTo(distance(dock, shore!) * 0.51, 6);
      expect(distance(center, dock)).toBeCloseTo(distance(dock, shore!) * 0.49, 6);
      expect(angle).toBeCloseTo(Math.atan2(dock[1] - shore![1], dock[0] - shore![0]), 8);
      expect(boats.length, label).toBeLessThanOrEqual(port.level);
      expect(obstacles.length, label).toBeLessThanOrEqual(port.level + Number(port.level === 3));
      if (index) {
        const prior = plans[index - 1]!;
        expect(obstacles.slice(0, prior.obstacles.length)).toEqual(prior.obstacles);
        expect(boats.slice(0, prior.boats.length)).toEqual(prior.boats);
      }

      for (const ring of obstacles) {
        const [a, b, c, d] = ring;
        const boundary = [...samples(a, b), ...samples(b, c), ...samples(c, d), ...samples(d, a), ...samples(a, c), ...samples(b, d)];
        for (const point of boundary) {
          expect(Number.isFinite(landCost(point, { window })), `${label} dry shed at ${point}`).toBe(true);
          expect(ringContains(point, court), `${label} shed inside fort`).toBe(false);
        }
        expect(ringDistance(shore!, ring), `${label} clear landing`).toBeGreaterThanOrEqual(1);
        expect(ring.some((point) => ringDistance(point, court) <= 2.6), `${label} mound clearance`).toBe(false);
      }
      for (const berth of boats) {
        const lateral: Point = [-Math.sin(angle), Math.cos(angle)];
        const along: Point = [Math.cos(angle), Math.sin(angle)];
        for (const bow of [-2.2, 0, 2.2]) for (const side of [-0.85, 0.85]) {
          const point: Point = [berth[0] + along[0] * bow + lateral[0] * side, berth[1] + along[1] * bow + lateral[1] * side];
          expect(Number.isFinite(waterCost(point)), `${label} berth at ${point}`).toBe(true);
        }
        expect(distance(berth, dock), `${label} clear anchorage`).toBeGreaterThan(3.5);
      }

      expect(lane, `${label} landing street`).toBeDefined();
      if (!lane) continue;
      expect(lane.centerline[0]).toEqual(shore);
      expect(lane.centerline.at(-1)).toEqual(place.gate);
      expect(lane.width).toBeGreaterThan(1);
      for (let step = 1; step < lane.centerline.length; step++) {
        for (const point of samples(lane.centerline[step - 1], lane.centerline[step])) {
          expect(Number.isFinite(landCost(point, land)), `${label} dry street at ${point}`).toBe(true);
          expect(obstacles.every((ring) => ringDistance(point, ring) >= 1 && !ringContains(point, ring)), `${label} unblocked street`).toBe(true);
        }
      }
    }
  });
});
