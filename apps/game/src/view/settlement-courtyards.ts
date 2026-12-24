import type { Point, SettlementCourtWard, SettlementDistrict, SettlementNeighborhood } from '@crownmere/simulation';
import { Surface, distance, offset, tint } from './geometry';
import type { WardPlot } from './settlement-wards';

export function crate(surface: Surface, center: Point, angle: number, base: number, size: number, hay = false) {
  const high = base + size * 0.83;
  const at = (u: number, v: number) => offset(center, u * size, v * size, angle);
  surface.box(center, size, size * 0.82, base, high, hay ? '#E1B455' : '#BB824D', angle);
  for (const x of [-0.29, 0.29]) {
    const v = (u: number, y: number, h: number) => [...at(u, y), h] as const;
    const dark = hay ? '#AD7735' : '#604635';
    surface.ribbon([at(x, -0.43), at(x, 0.43)], size * 0.085, high + 0.012, dark);
    for (const sign of [-1, 1]) {
      const y = sign * 0.43;
      surface.quad(v(x - 0.043, y, base), v(x + 0.043, y, base), v(x + 0.043, y, high + 0.012),
        v(x - 0.043, y, high + 0.012), dark);
    }
  }
}

function rail(surface: Surface, from: Point, to: Point, height: number) {
  const length = distance(from, to);
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const count = Math.ceil(length / 1.24);
  for (let post = 0; post <= count; post++) {
    const pin = offset(from, length * post / count, 0, angle);
    surface.box(pin, 0.09, 0.09, 0.06, height, '#885B39', angle);
  }
  for (const h of [height * 0.51, height * 0.82]) {
    surface.quad([...from, h], [...to, h], [...to, h + 0.06], [...from, h + 0.06], '#926641');
    surface.ribbon([from, to], 0.064, h + 0.06, '#B68A55');
  }
}

export function orchardEdge(surface: Surface, trunk: Point, angle: number, dir: number, fruit: boolean) {
  const at = (x: number, y: number) => offset(trunk, x, dir * y, angle);
  rail(surface, at(-0.67, -0.50), at(0.66, -0.50), 0.56);
  for (const x of [-0.48, 0.38]) {
    const shrub = at(x, -0.19);
    surface.tower(shrub, 0.074, 0.36, 0.35, 0.205, fruit ? '#6A863B' : '#536C39', 5);
    if (fruit) for (const dx of [-0.10, 0.07]) surface.tower(offset(shrub, dx, dx / 3), 0.35, 0.44, 0.078, 0.046,
      dx > 0 ? '#D4613F' : '#F4AC3B', 4);
  }
}

// Props are confined to the strips beside the yard, clear of the main alley.
// Shorter lots get a single low rail, never a miniature version across the path.
type YardUse = SettlementCourtWard['purpose'] | SettlementNeighborhood['style'] | SettlementDistrict['kind'] | 'market';
export function yardDetails(surface: Surface, { at, width, depth, angle, vertex }: WardPlot, use: YardUse) {
  if (width < 1.75 || depth < 1.4) return;
  const garden = use === 'garden' || use === 'terraces';
  const homes = use === 'homes' || use === 'rowhouses';
  const trade = use === 'shops' || use === 'market';
  if (garden || homes) {
    for (const side of [-1, 1]) {
      const outer = side * 0.44;
      const along = Math.min(0.38, 1.65 / depth);
      rail(surface, at(outer, -along), at(outer, along), garden ? 0.58 : 0.48);
      if (garden) {
        for (const y of [-0.24, 0.14]) {
          const shrub = at(side * 0.33, y);
          const radius = Math.min(0.28, width * 0.10);
          surface.tower(shrub, 0.14, 0.46, radius, radius * 0.74, '#708538', 6);
          for (const dx of [-0.08, 0.086]) surface.tower(offset(shrub, dx, 0.02), 0.44, 0.55,
            0.075, 0.043, side > 0 ? '#ECA752' : '#F1DBA4', 4);
        }
      }
    }
    if (homes && width > 2.0) {
      // A washing line behind the houses, with three differently draped linens.
      const u = -0.395;
      for (const y of [-0.35, 0.35]) surface.tower(at(u, y), 0.08, 1.26, 0.045, 0.034, '#735035', 4);
      const cord = (y: number) => 1.06 + Math.abs(y) * 0.435;
      for (const y of [-0.35, 0]) surface.quad(vertex(u, y, cord(y)), vertex(u, y + 0.35, cord(y + 0.35)),
        vertex(u, y + 0.35, cord(y + 0.35) + 0.026), vertex(u, y, cord(y) + 0.026), '#856044');
      for (const [i, color] of ['#E6C894', '#BA674C', '#659B96'].entries()) {
        const y = -0.30 + i * 0.22, drop = i === 1 ? 0.33 : 0.42;
        surface.quad(vertex(u, y, cord(y)), vertex(u, y + 0.16, cord(y + 0.16)),
          vertex(u + 0.07, y + 0.14, cord(y + 0.16) - drop), vertex(u + 0.05, y, cord(y) - drop), color);
      }
    }
    return;
  }
  if (trade) {
    for (const side of [-1, 1]) {
      if (use === 'market') {
        // Cords along each row of stalls stop short of the cross street.
        const u = side * 0.41;
        const h = Math.min(1.86, 0.74 * width);
        for (const y of [-0.20, 0.27]) surface.tower(at(u, y), 0.09, h + 0.08, 0.054, 0.037, '#765039', 4);
        surface.quad(vertex(u, -0.20, h), vertex(u, 0.27, h), vertex(u, 0.27, h + 0.03), vertex(u, -0.20, h + 0.03), '#75583D');
        const n = Math.max(2, Math.floor(depth * 0.71));
        for (let i = 0; i < n; i++) {
          const y = -0.195 + i * 0.46 / n;
          surface.triangle(vertex(u, y, h), vertex(u, y + 0.39 / n, h), vertex(u - 0.055, y + 0.17 / n, h - 0.33),
            ['#D6683A', '#2C897F', '#F3BE49'][i % 3]);
        }
      }
      const size = Math.min(0.48, width * 0.14);
      const point = at(side * 0.37, use === 'market' ? -0.32 : -0.03);
      crate(surface, point, angle - 0.16, 0.106, size);
      surface.tower(point, 0.114 + size * 0.83, 0.14 + size * 1.08, size * 0.32, size * 0.18,
        side < 0 ? '#C94D31' : '#E5B743', 5);
    }
    return;
  }
  const size = Math.min(0.51, width * 0.16);
  if (use === 'guard' || use === 'barracks' || use === 'sword-school' || use === 'spear-school') {
    for (const side of [-1, 1]) {
      const u = side * 0.39;
      const color = side < 0 ? '#357575' : '#A75037';
      for (const y of [-0.14, -0.01, 0.12]) {
        const low = vertex(u, y, 0.22);
        surface.tower(at(u, y), 0.10, 1.09, 0.025, 0.025, '#654B35', 4);
        surface.tower(at(u, y), 1.09, 1.31, 0.071, 0, '#B9BBAD', 4);
        const point = (dy: number, h: number) => vertex(u - side * 0.035, y + dy, h);
        surface.quad(point(-0.055, 0.76), point(0.055, 0.76), point(0.055, 0.46), point(-0.055, 0.46), color);
        surface.triangle(point(-0.055, 0.46), point(0.055, 0.46), low, tint(color, 0.82));
      }
    }
  } else if (use === 'stores' || use === 'stables') {
    const base = at(0.375, -0.23);
    crate(surface, base, angle + 0.08, 0.095, size, use === 'stables');
    crate(surface, base, angle - 0.17, 0.095 + 0.83 * size, size * 0.82, use === 'stables');
    crate(surface, at(-0.36, 0.22), angle, 0.095, size * 0.94);
  } else {
    for (const y of [-0.16, 0.13]) {
      const p = at(-0.39, y);
      for (let i = 0; i < 3; i++) surface.box(p, size * 0.84, size * 1.3, 0.095 + i * 0.105, 0.19 + i * 0.105,
        i % 2 ? '#855436' : '#B38551', angle + 0.09 * i);
    }
  }
}
