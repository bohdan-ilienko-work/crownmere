import { createTacticalRelief, settlementElevationBounds, worldContinentAt } from '@crownmere/simulation';
import type { Point, SettlementPlan, TacticalRelief } from '@crownmere/simulation';
import { Surface, color, tint, type BoardBounds } from './geometry';
import { tacticalTerrainEdges } from './tactical-plant-placement';

const coast = { base: '#7E8C63', light: '#A8AE79', low: '#667756', stone: '#8E8973' };
const upland = { base: '#9B9266', light: '#C4B482', low: '#827A53', stone: '#999383' };
const unit = (value: number) => Math.max(0, Math.min(1, value));
const ease = (value: number) => {
  const t = unit(value);
  return t * t * (3 - 2 * t);
};
function hash(x: number, y: number, salt: number) {
  let value = Math.imul(x + salt, 374761393) + Math.imul(y - salt, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function noise(x: number, y: number, span: number, salt: number) {
  const cellX = Math.floor(x / span);
  const cellY = Math.floor(y / span);
  const east = ease(x / span - cellX);
  const south = ease(y / span - cellY);
  const northEdge = hash(cellX, cellY, salt) * (1 - east) + hash(cellX + 1, cellY, salt) * east;
  const southEdge = hash(cellX, cellY + 1, salt) * (1 - east) + hash(cellX + 1, cellY + 1, salt) * east;
  return northEdge * (1 - south) + southEdge * south;
}

export function tacticalRelief(arena: BoardBounds, settlement?: SettlementPlan, varied = false) {
  return createTacticalRelief(arena, settlement && settlementElevationBounds(settlement), varied);
}

export function drawTacticalLand(surface: Surface, relief: TacticalRelief) {
  const { bounds, height } = relief;
  const edgeAt = tacticalTerrainEdges(bounds);
  const step = Math.max(2.6, Math.sqrt((bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY) / 4900));
  const samples = new Map<number, { point: Point; land: ReturnType<typeof worldContinentAt>; height: number }>();
  function sample(x: number, y: number) {
    const key = x + 4096 * y;
    const found = samples.get(key);
    if (found) return found;
    const point: Point = [x * step + (hash(x, y, 23) - .5) * step * .50,
      y * step + (hash(x, y, 47) - .5) * step * .50];
    const value = { point, land: worldContinentAt(point), height: height(point) };
    samples.set(key, value);
    return value;
  }
  for (let x = Math.floor(bounds.minX / step); x * step < bounds.maxX; x++) {
    for (let y = Math.floor(bounds.minY / step); y * step < bounds.maxY; y++) {
      const points = [sample(x, y), sample(x + 1, y), sample(x + 1, y + 1), sample(x, y + 1)];
      const patches = hash(x, y, 78) > .5 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 3], [1, 2, 3]];
      for (const [ia, ib, ic] of patches) {
        const a = points[ia];
        const b = points[ib];
        const c = points[ic];
        if (!a.land || a.land !== b.land || a.land !== c.land) continue;
        const px = (a.point[0] + b.point[0] + c.point[0]) / 3;
        const py = (a.point[1] + b.point[1] + c.point[1]) / 3;
        const themes = a.land.id === 'east' || a.land.id === 'amber' ? upland : coast;
        const average = (a.height + b.height + c.height) / 3;
        const dx = b.point[0] - a.point[0];
        const dy = b.point[1] - a.point[1];
        const ex = c.point[0] - a.point[0];
        const ey = c.point[1] - a.point[1];
        const determinant = dx * ey - dy * ex;
        const slopeX = ((b.height - a.height) * ey - (c.height - a.height) * dy) / determinant;
        const slopeY = ((c.height - a.height) * dx - (b.height - a.height) * ex) / determinant;
        const grade = Math.hypot(slopeX, slopeY);
        // Broad changes in soil colour read at camera fit. Closely related facet shades read on zoom.
        const meadow = ease(noise(px, py, 19, 201));
        const light = (.13 + meadow * .49) * (.66 + unit(average / 4) * .34);
        const cool = .33 * (1 - ease(average / 2.8)) * (1 - meadow);
        const stone = Math.min(.38, Math.max(0, (grade - .16) * 1.4));
        const shaded = color(themes.base).scale(1 - light - cool)
          .add(color(themes.light).scale(light)).add(color(themes.low).scale(cool));
        // Tie soil to the same margins used to place rushes, saplings and flowers.
        // This keeps the river in a green floodplain even on the dry eastern plateau.
        const edge = edgeAt([px, py]);
        const moisture = .55 * ease(1 - Math.max(0, edge.water) / 7);
        const humus = .33 * ease(1 - edge.forest / 6) * (1 - moisture);
        const trail = .21 * ease(1 - Math.max(0, edge.road) / 2.4);
        const soil = shaded.scale(1 - moisture - humus - trail)
          .add(color('#739461').scale(moisture)).add(color('#6D8056').scale(humus))
          .add(color('#AD915E').scale(trail));
        const pigment = soil.scale(1 - stone).add(color(themes.stone).scale(stone));
        const sun = Math.max(-.17, Math.min(.16, slopeX * .36 + slopeY * .48));
        const variation = (hash(x, y, 12 + ia + ib) - .5) * .034;
        const vertex = ({ point }: typeof a) => [point[0], point[1], .026] as const;
        surface.triangle(vertex(a), vertex(b), vertex(c), tint(pigment, 1 + sun + variation));
      }
    }
  }
}
