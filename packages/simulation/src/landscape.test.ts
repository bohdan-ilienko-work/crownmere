import { describe, expect, it } from "vitest";
import { atlas, battleWindow, crossings, landCost, landscape, terrainBlocksSight, tacticalToWorld,
  worldContinentAt, worldForestAt, worldToTactical } from "./atlas";
import type { Point } from "./atlas";
import { generateLandscape } from "./landscape";

describe("deterministic Crownmere terrain", () => {
  it("generates valleys, rivers and forests reproducibly from world inputs", () => {
    const input = {
      width: 120, height: 100, lake: [[51, 91], [90, 91], [90, 99]] as Point[],
      roads: [[[26, 9], [28, 91]]] as Point[][],
      waterways: [{ id: 'toy', centerline: [[49, 16], [53, 39], [62, 63], [73, 91]] as Point[] }],
      settlements: [[28, 91]] as Point[], shores: [[73, 91]] as Point[],
      land: ([, z]: Point) => z < 94,
    };
    expect(generateLandscape(input, 15)).toEqual(generateLandscape(input, 15));
    expect(generateLandscape(input, 15)).not.toEqual(generateLandscape(input, 17));
    expect(landscape.streams.length).toBeGreaterThanOrEqual(6);
  });

  it("joins multiple peaks into long impassable ridges and keeps roads open through forests", () => {
    expect(landscape.crags.filter(({ ridgeline }) => ridgeline.length > 35)).toHaveLength(5);
    const high = landscape.crags.reduce((tallest, range) => range.height > tallest.height ? range : tallest);
    expect(high.height).toBeGreaterThan(40);
    for (const { point } of high.ridgeline) expect(landCost(point)).toBe(Infinity);
    expect(landscape.forests.filter(({ ring }) => ring.length > 85)).toHaveLength(4);
    expect(worldForestAt([116, 100])).toBe(true);
    for (const road of atlas.roads) expect(worldForestAt(road.centerline[0])).toBe(false);
  });

  it("keeps all authored gates and crossings open and applies one terrain in both scales", () => {
    for (const { gate } of atlas.provinces) expect(Number.isFinite(landCost(gate))).toBe(true);
    for (const crossing of crossings) expect(landCost(crossing.center)).toBe(crossing.costPerStep);
    for (const crag of landscape.crags) {
      const field = battleWindow(crag.center);
      const mapped = tacticalToWorld(worldToTactical(crag.center, field), field);
      expect(landCost(mapped, { window: field })).toBe(Infinity);
      const [x, z] = crag.center;
      expect(terrainBlocksSight([x - 3, z], [x + 3, z])).toBe(true);
    }
    for (const stream of landscape.streams) {
      expect(landCost(stream.centerline[0])).toBe(Infinity);
    }
  });

  it("routes every generated headwater into a named tributary on the same mainland", () => {
    for (const stream of landscape.streams) {
      const tributary = atlas.water.tributaries.find(({ id }) => id === stream.drainsInto)!;
      const outlet = stream.centerline.at(-1);
      expect(tributary.centerline).toContain(outlet);
      expect(stream.centerline[0]).not.toEqual(outlet);
      expect(tributary.centerline).not.toContainEqual(stream.centerline[0]);
      expect(stream.centerline.every((point) => worldContinentAt(point) === worldContinentAt(outlet!))).toBe(true);
    }
  });
});
