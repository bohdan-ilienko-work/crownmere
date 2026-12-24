import type { SettlementBuilding } from '@crownmere/simulation';
import { Surface, offset, tint } from './geometry';
import type { WardPlot } from './settlement-wards';

type Palette = { wall: string; keep: string; stone: string; roof: string };
const beam = '#754931';
const shadow = '#443933';
const limestone = '#E5C696';

function section(plot: WardPlot, x: number, y: number, w: number, d: number, turn = false): WardPlot {
  const center = plot.at(x, y);
  const angle = plot.angle + (turn ? Math.PI / 2 : 0);
  const width = turn ? d * plot.depth : w * plot.width;
  const depth = turn ? w * plot.width : d * plot.depth;
  const at = (u: number, v: number) => offset(center, u * width, v * depth, angle);
  return { center, angle, width, depth, at, vertex: (u, v, h) => [...at(u, v), h] };
}

// Split the slopes themselves into courses. Nothing is stacked on the tiles,
// so even shallow slopes keep the same pattern while zooming.
export function tileRoof(surface: Surface, { vertex, width, depth }: WardPlot, eaves: number, peak: number,
  paint: string, hip = false, palace = false) {
  const span = hip ? 0.235 : 0.54;
  const lip = Math.min(0.13, depth * 0.035);
  const courses = palace ? 6 : 3;
  const course = (side: number, t: number, end: number) =>
    vertex(end * (span + (0.54 - span) * t), side * t * 0.54, peak - (peak - eaves) * t);
  for (const sign of [-1, 1]) {
    const facing = sign < 0 ? 1 : 1.09;
    for (let i = 0; i < courses; i++) {
      const t = i / courses, next = (i + 1) / courses;
      surface.quad(course(sign, t, -1), course(sign, t, 1), course(sign, next, 1), course(sign, next, -1),
        tint(paint, facing - i % 2 * 0.065 - t * 0.09));
    }
    const a = vertex(-0.54, sign * 0.54, eaves - lip), b = vertex(0.54, sign * 0.54, eaves - lip);
    surface.quad(a, b, course(sign, 1, 1), course(sign, 1, -1), beam);
    surface.triangle(course(-1, 1, sign), course(1, 1, sign), course(1, 0, sign),
      hip ? tint(paint, sign < 0 ? 0.75 : 0.91) : '#B08056');
    if (!hip) {
      const end = (x: number, z: number) => vertex(sign * (0.54 + 0.015 / width), x, z);
      surface.quad(end(-0.54, eaves - lip), end(0.54, eaves - lip), end(0.54, eaves), end(-0.54, eaves), beam);
      for (const s of [-1, 1]) surface.quad(end(0, peak), end(s * 0.54, eaves),
        end(s * 0.47, eaves), end(0, peak - (peak - eaves) * 0.14), beam);
      surface.triangle(end(-0.115, eaves + lip * 0.4), end(0.115, eaves + lip * 0.4), end(0, (eaves + peak) / 2), shadow);
    }
    surface.quad(vertex(-span, 0, peak + lip * 0.62), vertex(span, 0, peak + lip * 0.62),
      vertex(span, sign * 0.04, peak - lip * 0.26), vertex(-span, sign * 0.04, peak - lip * 0.26),
      palace ? '#E6AE59' : tint(paint, 1.32));
  }
}

function dormer(surface: Surface, plot: WardPlot, eaves: number, peak: number, x: number, direction: number,
  roof: string, size = 0.13) {
  const v = (u: number, y: number, z: number) => plot.vertex(x + u * size, direction * y, eaves + (peak - eaves) * z);
  surface.quad(v(-1, 0.414, 0.17), v(1, 0.414, 0.17), v(1, 0.414, 0.58), v(-1, 0.414, 0.58), limestone);
  surface.triangle(v(-1, 0.414, 0.58), v(1, 0.414, 0.58), v(0, 0.414, 0.81), limestone);
  surface.quad(v(-0.55, 0.427, 0.28), v(0.55, 0.427, 0.28), v(0.55, 0.427, 0.54), v(-0.55, 0.427, 0.54), shadow);
  for (const side of [-1, 1]) {
    surface.triangle(v(side, 0.414, 0.17), v(side, 0.414, 0.58), v(side, 0.20, 0.58), '#A6815A');
    surface.quad(v(side * 1.18, 0.45, 0.55), v(0, 0.45, 0.83), v(0, 0.07, 0.83),
      v(side * 1.18, 0.07, 0.55), tint(roof, side > 0 ? 1.04 : 0.82));
  }
}

// Decoration uses two-sided facets in the actual wall plane rather than
// dozens of tiny prisms per house. Works for annexes, short wings and shops.
function facade(surface: Surface, plot: WardPlot, base: number, height: number, side: number, lateral = false) {
  const v = (x: number, z: number, out = 0.014) => {
    const edge = side * (0.5 + out / (lateral ? plot.width : plot.depth));
    return plot.vertex(lateral ? edge : x, lateral ? x : edge, base + z * height);
  };
  const rect = (x: number, w: number, low: number, high: number, color: string, out?: number) =>
    surface.quad(v(x - w / 2, low, out), v(x + w / 2, low, out), v(x + w / 2, high, out), v(x - w / 2, high, out), color);
  const window = (x: number, low: number, w: number, h: number, shutters?: string) => {
    rect(x, w, low, low + h, shadow);
    if (shutters) for (const s of [-1, 1]) rect(x + s * w * 0.69, w * 0.36, low, low + h, shutters);
    surface.quad(v(x - w * 0.77, low, 0), v(x + w * 0.77, low, 0),
      v(x + w * 0.77, low - 0.024, 0.09), v(x - w * 0.77, low - 0.024, 0.09), limestone);
  };
  return { v, rect, window };
}

export function townhouse(surface: Surface, plot: WardPlot, building: SettlementBuilding,
  palette: Palette, base: number, index: number) {
  const { trim, role, height } = building;
  const shop = role === 'street-shop';
  const terrace = role === 'court-house';
  const long = role === 'longhouse';
  const form = (trim + index * 2) % 6;
  const hip = !shop && (terrace && form % 3 !== 2 || form === 3);
  const wing = !shop && !long && (role === 'annex' || form % 3 === 2);
  const eaves = hip ? 0.75 : terrace ? 0.63 : 0.66 + form % 3 * 0.035;
  const roof = [palette.roof, '#964F3B', '#B57541', '#58636B', palette.roof, '#AB5039'][form];
  const stucco = [palette.wall, palette.keep, '#C0A487', '#D6B782', '#E0C298', '#BB9A76'][form];
  const shutters = ['#49746E', '#925539', '#607754', '#916431', '#577875', '#7C4941'][form];
  const x = wing ? 0.12 : 0, y = shop ? 0.135 : 0;
  const w = wing ? 0.73 : 0.94, d = shop ? 0.70 : 0.92;
  const walls = section(plot, x, y, w, d);
  const top = base + eaves * height, peak = base + height;
  surface.prism(building.footprint, base, base + height * 0.12, palette.stone);
  surface.box(walls.center, walls.width, walls.depth, base + height * 0.12, top, stucco, walls.angle);
  const roofPlot = !shop && !wing && !terrace && !(trim % 2) && walls.depth > walls.width
    ? section(plot, x, y, w, d, true) : walls;
  tileRoof(surface, roofPlot, top, peak, roof, hip);
  if (!hip && roofPlot.width > 1.65 && form % 3 !== 0) dormer(surface, roofPlot, top, peak, -0.14, -1, roof);
  if (wing) {
    const shed = section(plot, -0.35, 0.17, 0.28, 0.61);
    surface.box(shed.center, shed.width, shed.depth, base + height * 0.12, base + height * 0.49, tint(stucco, 0.89), shed.angle);
    tileRoof(surface, shed, base + height * 0.49, base + height * 0.65, '#7F6147');
    facade(surface, shed, base, height, -1, true).window(0, 0.22, 0.30, 0.15);
  }

  for (const sign of [-1, 1]) {
    const side = facade(surface, walls, base, height, sign, true);
    const front = facade(surface, walls, base, height, sign);
    for (const wall of [side, front]) {
      wall.rect(0, 1, eaves - 0.08, eaves - 0.04, beam);
      for (const u of [-0.455, 0.455]) wall.rect(u, 0.055, 0.12, eaves - 0.08, beam);
    }
    side.window(wing && sign === -1 ? -0.29 : 0, 0.31, 0.17, 0.20, shutters);
    if (sign > 0) {
      for (const u of [-0.21, 0.21]) front.window(u, 0.30, 0.14, 0.18, shutters);
    } else {
      const door = long || shop ? 0 : trim % 2 ? -0.19 : 0.19;
      front.rect(door, shop ? 0.50 : 0.235, 0.12, 0.50, shadow);
      front.rect(door, shop ? 0.60 : 0.315, 0.50, 0.55, beam);
      if (long) for (const u of [-0.29, 0.29]) front.window(u, 0.32, 0.13, 0.18);
      else if (!shop) front.window(-door, 0.30, 0.155, 0.20, shutters);
    }
  }

  if (shop) {
    const v = (u: number, y: number, h: number) => plot.vertex(u, y, base + height * h);
    for (let part = 0; part < 6; part++) {
      const left = -0.46 + part * 0.153, right = left + 0.153;
      const paint = part % 2 ? '#F3D299' : shutters;
      surface.quad(v(left, -0.49, 0.45), v(right, -0.49, 0.45), v(right, -0.205, 0.59), v(left, -0.205, 0.59), paint);
      surface.triangle(v(left, -0.49, 0.45), v(right, -0.49, 0.45), v(left + 0.0765, -0.49, 0.38), tint(paint, 0.8));
    }
    surface.box(plot.at(0, -0.36), plot.width * 0.85, plot.depth * 0.20, base + height * 0.12, base + height * 0.26, '#956D49', plot.angle);
    for (const u of [-0.25, 0, 0.25]) surface.tower(plot.at(u, -0.36), base + height * 0.26, base + height * 0.33,
      Math.min(plot.width, plot.depth) * 0.09, 0.04, u < 0 ? '#C05C32' : u > 0 ? '#85A052' : '#E5A337', 5);
  } else if (form === 1 || form === 5) {
    const rear = facade(surface, walls, base, height, 1);
    const v = rear.v;
    surface.quad(v(-0.39, 0.29), v(0.39, 0.29), v(0.39, 0.26, 0.20), v(-0.39, 0.26, 0.20), '#A77C4C');
    rear.rect(0, 0.80, 0.36, 0.39, '#865335', 0.20);
    for (const x of [-0.37, -0.12, 0.12, 0.37]) rear.rect(x, 0.04, 0.25, 0.36, beam, 0.20);
    surface.quad(v(-0.41, eaves - 0.08), v(0.41, eaves - 0.08),
      v(0.41, eaves - 0.16, 0.28), v(-0.41, eaves - 0.16, 0.28), tint(roof, 0.89));
  }
  if (trim % 3 !== 0 && roofPlot.width > 1.05) {
    const pos = roofPlot.at(trim % 2 ? 0.27 : -0.25, 0.20);
    const radius = Math.min(0.16, roofPlot.width * 0.091, roofPlot.depth * 0.105);
    surface.tower(pos, top - 0.02, peak + 0.035, radius, radius * 0.81, '#AC7655', 5);
    surface.tower(pos, peak + 0.03, peak + 0.12, radius * 1.08, radius * 1.08, '#D3A06E', 5);
    surface.disc(pos, radius * 0.72, peak + 0.135, '#443831', 5);
  }
}

export function greatHall(surface: Surface, plot: WardPlot, building: SettlementBuilding,
  palette: Palette, base: number, capital: boolean, tier: number) {
  const high = capital || tier >= 3;
  const { keep, stone } = palette;
  const { height, footprint } = building;
  const { width, depth, angle, at } = plot;
  const span = Math.min(width, depth);
  const gold = '#E8B653';
  const tile = '#A44932';
  const fabric = capital ? '#872E33' : '#2A6768';
  const z = (h: number) => base + height * h;
  const box = (u: number, v: number, w: number, d: number, bottom: number, top: number, paint: string) =>
    surface.box(at(u, v), width * w, depth * d, z(bottom), z(top), paint, angle);

  surface.prism(footprint, base, z(0.13), stone);
  box(0, 0, 0.92, 0.92, 0.12, 0.55, keep);
  box(0, 0, 0.95, 0.95, 0.49, 0.54, '#A1845D');
  box(0, 0, 0.98, 0.98, 0.53, 0.61, '#DDC198');
  const upperWidth = high ? 0.63 : 0.71;
  const lower = section(plot, 0, 0, 0.92, 0.92);
  const upper = section(plot, 0, 0.04, upperWidth, 0.75);
  box(0, 0.04, upperWidth, 0.75, 0.58, 0.79, keep);
  box(0, 0.04, upperWidth + 0.022, 0.786, 0.75, 0.785, '#93613D');

  for (const sign of [-1, 1]) for (const lateral of [false, true]) {
    const wall = facade(surface, lower, base, height, sign, lateral);
    const gallery = facade(surface, upper, base, height, sign, lateral);
    const arch = (x: number, w: number, low: number, high: number, paint: string, out: number) => {
      wall.rect(x, w, low, high, paint, out);
      surface.triangle(wall.v(x - w / 2, high, out), wall.v(x + w / 2, high, out), wall.v(x, high + w * 0.31, out), paint);
    };
    for (const x of [-0.31, -0.155, 0, 0.155, 0.31]) gallery.window(x, 0.65, 0.075, 0.085);
    for (const x of [-0.28, 0.28]) {
      arch(x, 0.121, 0.25, 0.395, limestone, 0.026);
      arch(x, 0.075, 0.26, 0.38, shadow, 0.05);
    }
    if (!lateral && sign < 0) {
      arch(0, 0.26, 0.12, 0.36, limestone, 0.026);
      arch(0, 0.19, 0.12, 0.343, '#5F4030', 0.05);
      wall.rect(0, 0.013, 0.13, 0.39, shadow, 0.072);
      for (const h of [0.18, 0.30]) wall.rect(0, 0.19, h, h + 0.014, '#393135', 0.092);
    } else {
      const drop = (lateral ? width : depth) * 0.019;
      wall.rect(0, 0.17, 0.26, 0.51, fabric, drop);
      surface.triangle(wall.v(-0.085, 0.26, drop), wall.v(0.085, 0.26, drop), wall.v(0, 0.195, drop), fabric);
      wall.rect(0, 0.205, 0.50, 0.52, gold, drop + 0.03);
      surface.quad(wall.v(-0.049, 0.37, drop + 0.03), wall.v(0, 0.295, drop + 0.03),
        wall.v(0.049, 0.37, drop + 0.03), wall.v(0, 0.445, drop + 0.03), gold);
    }
    if (lateral && high) for (const v of [-0.25, 0, 0.25]) box(sign * 0.431, v, 0.125, 0.12, 0.60, 0.69, keep);
    if (!lateral) for (const x of [-0.155, 0.155]) box(x, sign * 0.462, 0.052, 0.038, 0.12, 0.54, limestone);
  }
  const cover = section(plot, 0, 0.04, upperWidth + 0.015, 0.765);
  tileRoof(surface, cover, z(0.79), z(1), tile, false, true);
  for (const side of [-1, 1]) {
    for (const x of high ? [-0.295, 0, 0.295] : [-0.18, 0.18]) dormer(surface, cover, z(0.79), z(1), x, side, '#784239', high ? 0.107 : 0.135);
  }
  for (const u of [-0.429, 0.429]) for (const v of [-0.42, 0.42]) {
    const top = high ? 0.92 : 0.82;
    const turret = section(plot, u, v, 0.13, 0.15);
    box(u, v, 0.13, 0.15, 0.14, top - 0.05, keep);
    box(u, v, 0.148, 0.166, 0.12, 0.25, '#B89A75');
    box(u, v, 0.143, 0.154, top - 0.115, top - 0.06, '#926644');
    box(u, v, 0.162, 0.18, top - 0.065, top, limestone);
    for (const side of [-1, 1]) {
      for (const lateral of [false, true]) {
        const face = facade(surface, turret, base, height, side, lateral);
        face.window(0, top - 0.255, 0.22, 0.11);
        face.rect(0, 0.16, 0.32, 0.415, shadow);
      }
      if (high) {
        const apex = turret.vertex(0, 0, z(top + 0.127));
        surface.triangle(turret.vertex(-0.69, side * 0.69, z(top)), turret.vertex(0.69, side * 0.69, z(top)),
          apex, tint(tile, side < 0 ? 0.92 : 1.08));
        surface.triangle(turret.vertex(side * 0.69, -0.69, z(top)), turret.vertex(side * 0.69, 0.69, z(top)),
          apex, tint(tile, side < 0 ? 0.69 : 0.79));
      }
    }
    if (high) surface.tower(turret.center, z(top + 0.109), z(top + 0.155), span * 0.017, 0, gold, 5);
  }
  if (high) {
    // A vented lantern and a short forked pennant make the keep legible above the curtain.
    const lantern = at(0, 0.04);
    surface.tower(lantern, z(0.938), z(1.067), span * 0.092, span * 0.092, beam, 8);
    surface.tower(lantern, z(1.015), z(1.073), span * 0.097, span * 0.097, shadow, 8);
    for (const sign of [-1, 1]) for (const y of [-0.063, 0.063]) {
      surface.tower(offset(lantern, sign * 0.069 * span, y * span, angle), z(1.002), z(1.071),
        span * 0.012, span * 0.012, limestone, 4);
    }
    surface.tower(lantern, z(1.07), z(1.16), span * 0.114, span * 0.019, capital ? gold : tile, 8);
    surface.tower(lantern, z(1.15), z(1.33), span * 0.009, span * 0.006, gold, 6);
    const flag = (x: number, h: number) => [...offset(lantern, x * span, 0.023 * Math.sin(x * 18) * span), z(h)] as const;
    surface.quad(flag(0, 1.31), flag(0.14, 1.285), flag(0.14, 1.192), flag(0, 1.22), fabric);
    surface.triangle(flag(0.14, 1.285), flag(0.30, 1.29), flag(0.14, 1.238), tint(fabric, 1.2));
    surface.triangle(flag(0.14, 1.238), flag(0.30, 1.195), flag(0.14, 1.192), tint(fabric, 1.2));
  }
}
