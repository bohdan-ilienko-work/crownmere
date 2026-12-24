import { color, distance, isWithin, rng, Surface, tint } from './geometry';
import type { BoardBounds } from './geometry';
import { areaOf, landPieces, limitPolygon } from './terrain-ownership';
import { contains, extents, forestAreas, forestAt, intersects, landAreas } from './terrain-spatial';
import { lakeShoalWidth, willowThickets } from '@crownmere/simulation';
import type { Point } from '@crownmere/simulation';

export const palette = {
  shoal: '#60958C',
  water: '#204B61',
};

export const continentalGround = {
  west: { base: '#768C68', moist: '#9CA97C' },
  east: { base: '#A09369', moist: '#B9AD7A' },
  cedar: { base: '#778A64', moist: '#A4A877' },
  amber: { base: '#9C8D65', moist: '#B4A778' },
  crags: { base: '#857E68', moist: '#8E9180' },
};

export const woodlandGround = { pine: '#506650', mixed: '#64754F', wetland: '#637E5D' };

export function oceanTiles(surface: Surface, bounds: BoardBounds) {
  const { minX, minY, maxX, maxY } = bounds;
  const swell = 65;
  // At atlas zoom one depth-buffer step can exceed the old 0.012
  // clearance below the land. Lower only the continuous sea bed.
  const seaLevel = -0.084;
  const anchor = (x: number, y: number) => {
    const random = rng(x * 887 + y * 179 + 43);
    return [x + swell * (random() - 0.5) * 0.48, y + swell * (random() - 0.5) * 0.48, seaLevel] as const;
  };
  for (let x = Math.floor(minX / swell) * swell - swell; x <= maxX + swell; x += swell) {
    for (let y = Math.floor(minY / swell) * swell - swell; y <= maxY + swell; y += swell) {
      const random = rng(x * 731 + y * 1531 + 41);
      const light = 0.942 + 0.056 * Math.sin(x * 0.007 + y * 0.012)
        + 0.038 * Math.cos(x * 0.018 - y * 0.015) + random() * 0.078;
      const a = anchor(x, y);
      const b = anchor(x + swell, y);
      const c = anchor(x + swell, y + swell);
      const d = anchor(x, y + swell);
      surface.triangle(a, b, d, tint(palette.water, light));
      surface.triangle(b, c, d, tint(palette.water, light + random() * 0.055));
    }
  }
}

export function drawGroundBands(surface: Surface, source: readonly Point[], offsets: readonly number[],
  shades: readonly (string | ReturnType<typeof tint>)[], height: number, closed = false) {
  const points = source.filter((point, index) => !index || distance(point, source[index - 1]) > 1e-8);
  if (points.length < 2) return;
  const normal = (from: Point, to: Point): Point => {
    const length = distance(from, to);
    return length ? [(from[1] - to[1]) / length, (to[0] - from[0]) / length] : [0, 0];
  };
  const stations = points.map((point, index) => {
    const previous = points[index - 1] ?? (closed ? points.at(-1)! : point);
    const next = points[index + 1] ?? (closed ? points[0] : point);
    const left = normal(previous, point);
    const right = normal(point, next);
    const [x, y] = [left[0] + right[0], left[1] + right[1]];
    const length = Math.hypot(x, y);
    const along = next === point ? left : right;
    const projection = (x * along[0] + y * along[1]) / (length || 1);
    const scale = length ? 1 / (length * Math.max(0.57, projection)) : 0;
    return offsets.map((offset) => [point[0] + x * scale * offset, point[1] + y * scale * offset, height] as const);
  });
  const segments = closed ? stations.length : stations.length - 1;
  for (let index = 0; index < segments; index++) {
    const start = stations[index];
    const end = stations[(index + 1) % stations.length];
    for (let band = 0; band < shades.length; band++) {
      surface.quad(start[band], end[band], end[band + 1], start[band + 1], shades[band]);
    }
  }
}

export function groundTiles(surface: Surface, bounds: BoardBounds, campaign: boolean) {
  const { minX, minY, maxX, maxY } = bounds;
  for (const { id, ring, bounds: area } of landAreas) {
    if (!intersects({ minX: minX - 18, minY: minY - 18, maxX: maxX + 18, maxY: maxY + 18 }, area)) continue;
    const outside = -Math.sign(areaOf(ring));
    drawGroundBands(surface, ring, [0, 1.2, lakeShoalWidth, lakeShoalWidth * 2.05].map((width) => width * outside),
      ['#B1A276', tint(palette.shoal, 0.91), '#2D6271'], 0.009, true);
    surface.polygon(ring, 0.012, campaign
      ? tint(continentalGround[id].base, 0.75).add(tint(continentalGround[id].moist, 0.25))
      : continentalGround[id].base);
  }
  const step = 12;
  const lattice = (x: number, y: number) => {
    const random = rng(x * 9277 + y * 6803 + 81);
    return [x + step * (random() * 0.49 - 0.245), y + step * (random() * 0.49 - 0.245), 0.020] as const;
  };
  for (let x = Math.floor(bounds.minX / step) * step - step; x < bounds.maxX + step; x += step) {
    for (let y = Math.floor(bounds.minY / step) * step - step; y < bounds.maxY + step; y += step) {
      const random = rng(x * 9277 + y * 6803 + 41);
      const humidity = 0.5 + 0.21 * Math.sin(x * 0.018 + y * 0.011) + 0.18 * Math.cos(y * 0.019 - x * 0.009);
      const broad = 0.06 * (Math.cos(x * 0.037 + y * 0.029) + Math.sin(y * 0.043 - x * 0.012));
      const shade = 1.00 + broad + random() * 0.06;
      const tiling = [x + step * (0.32 + random() * 0.35), y + step * (0.32 + random() * 0.35), 0.020] as const;
      const sample: Point = [tiling[0], tiling[1]];
      const land = landAreas.find(({ ring, bounds: area }) => isWithin(sample, area) && contains(sample, ring));
      if (!land) continue;
      const { base, moist } = continentalGround[land.id];
      const earth = color(base).scale(1 - humidity * 0.39).add(color(moist).scale(humidity * 0.39));
      const biome = campaign && (forestAt(sample, forestAreas)?.palette
        ?? (willowThickets.some(ring => contains(sample, ring)) ? 'wetland' : undefined));
      const terrainColor = biome ? earth.scale(0.39).add(tint(woodlandGround[biome], 0.61)) : earth;
      const corners = [lattice(x, y), lattice(x + step, y), lattice(x + step, y + step), lattice(x, y + step)];
      const inside = corners.map(([u, v]) => contains([u, v], land.ring));
      for (let index = 0; index < corners.length; index += 1) {
        const a = corners[index];
        const b = corners[(index + 1) % corners.length];
        if (inside[index] && inside[(index + 1) % corners.length]) {
          surface.triangle(a, b, tiling, tint(terrainColor, shade + random() * 0.04));
        } else if (campaign) {
          // Follow the coastline instead of ending in a stepped band of
          // dark triangles where a lattice vertex falls over the sea.
          const cell: Point[] = [[a[0], a[1]], [b[0], b[1]], sample];
          const bounds = extents(cell);
          const paint = tint(terrainColor, shade + random() * 0.04);
          for (const piece of landPieces) {
            if (piece.id !== land.id || !intersects(piece.bounds, bounds)) continue;
            const face = limitPolygon(cell, piece.triangle);
            if (face.length >= 3) surface.polygon(face, tiling[2], paint);
          }
        }
      }
    }
  }
}
