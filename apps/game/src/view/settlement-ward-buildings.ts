import { imperialCapitalId, provinceSpecialty, type Point, type SettlementPlan } from '@crownmere/simulation';
import { distance, offset, tint, type Surface } from './geometry';
import { greatHall, tileRoof, townhouse } from './settlement-architecture';
import { drawIndustry, isTrainingWard, type WardIndustry, type WardPlot } from './settlement-wards';

type Building = SettlementPlan['buildings'][number];
type Plot = WardPlot;
export type WardStyle = { index: number; rank: number; facingAnchor?: Point };

export const uniqueIndustries: Record<string, WardIndustry> = {
  shipyard: 'shipyard', saltworks: 'saltworks', granary: 'food', foundry: 'iron', stoneworks: 'stone', forestry: 'timber',
};

export const masonry = {
  coast: { wall: '#C4B79B', roof: '#587577', floor: '#B3A58A', keep: '#D5C6A7', stone: '#8E9189' },
  river: { wall: '#C49F79', roof: '#9B5441', floor: '#C1AB83', keep: '#D4BA96', stone: '#987E65' },
  ridge: { wall: '#ADAB9B', roof: '#696575', floor: '#A8A392', keep: '#CBC5AE', stone: '#7D817C' },
  vale: { wall: '#D3B68C', roof: '#A7793D', floor: '#C4AE86', keep: '#DAC39B', stone: '#948264' },
};

export function plotFor(ring: readonly Point[], facing: Point): Plot {
  const axis: Point = [facing[1], -facing[0]];
  const along = ring.map(([x, y]) => x * axis[0] + y * axis[1]);
  const inward = ring.map(([x, y]) => x * facing[0] + y * facing[1]);
  const minX = Math.min(...along);
  const maxX = Math.max(...along);
  const minY = Math.min(...inward);
  const maxY = Math.max(...inward);
  const width = maxX - minX;
  const depth = maxY - minY;
  const x = (minX + maxX) / 2;
  const y = (minY + maxY) / 2;
  const center: Point = [axis[0] * x + facing[0] * y, axis[1] * x + facing[1] * y];
  const angle = Math.atan2(axis[1], axis[0]);
  const at = (u: number, v: number) => offset(center, u * width, v * depth, angle);
  const vertex = (u: number, v: number, height: number) => [...at(u, v), height] as const;
  return { width, depth, center, angle, at, vertex };
}

export function frontage(ring: readonly Point[], fallback: Point): Point {
  if (ring.length !== 4) return fallback;
  const [a, b] = ring;
  const length = distance(a, b);
  return length ? [(b[1] - a[1]) / length, (a[0] - b[0]) / length] : fallback;
}

function faceYard(footprint: readonly Point[], facing: Point, yard?: Point): Point {
  if (!yard) return facing;
  const [x, y] = plotFor(footprint, facing).center;
  const across: Point = [facing[1], -facing[0]];
  const dx = yard[0] - x;
  const dy = yard[1] - y;
  const straight = dx * facing[0] + dy * facing[1];
  const lateral = dx * across[0] + dy * across[1];
  const direction = Math.abs(straight) > Math.abs(lateral) ? facing : across;
  return dx * direction[0] + dy * direction[1] < 0 ? direction : [-direction[0], -direction[1]];
}

function gable(surface: Surface, plot: Plot, eaves: number, peak: number, shade: string, stripes?: string) {
  const { vertex } = plot;
  const panels = stripes ? 7 : 1;
  for (let index = 0; index < panels; index += 1) {
    const left = index / panels - 0.5;
    const right = left + 1 / panels;
    const material = stripes && index % 2 ? stripes : shade;
    surface.quad(vertex(left, -0.5, eaves), vertex(right, -0.5, eaves), vertex(right, 0, peak), vertex(left, 0, peak), tint(material, 1.03));
    surface.quad(vertex(left, 0.5, eaves), vertex(right, 0.5, eaves), vertex(right, 0, peak), vertex(left, 0, peak), material);
  }
  for (const edge of [-0.5, 0.5]) {
    surface.triangle(vertex(edge, -0.5, eaves), vertex(edge, 0.5, eaves), vertex(edge, 0, peak), tint(shade, 0.75));
  }
}

export function drawWardBuilding(surface: Surface, building: Building, plan: SettlementPlan, heightAt: (point: Point) => number,
  ward: WardStyle = { index: 0, rank: 1 }) {
  const { footprint, height, kind, role, trim } = building;
  const { index: positionInQuarter, rank } = ward;
  const { roof, wall, keep, stone } = masonry[plan.profile];
  const facing = faceYard(footprint, frontage(footprint, plan.facing), ward.facingAnchor);
  const plot = plotFor(footprint, facing);
  const { at, width, depth, angle, center } = plot;
  const base = 0.125 + Math.min(heightAt(center), ...footprint.map(heightAt));
  const low = Math.min(width, depth);
  const box = (u: number, v: number, w: number, d: number, floor: number, top: number, shade: Parameters<Surface['box']>[5]) => {
    surface.box(at(u, v), width * w, depth * d, base + height * floor, base + height * top, shade, angle);
  };
  const longRoof = depth > width ? plotFor(footprint, [facing[1], -facing[0]]) : plot;

  const craft = kind === 'industry' ? uniqueIndustries[plan.unique?.kind ?? role ?? '']
    : kind === 'works' ? provinceSpecialty(plan.cityId).commodity
      : kind === 'forge' || kind === 'workshop' || isTrainingWard(kind) ? kind : undefined;
  if (craft) {
    drawIndustry(surface, plot, base, height, craft, positionInQuarter, rank);
    return;
  }

  if (kind === 'house') {
    townhouse(surface, plot, building, masonry[plan.profile], base, positionInQuarter);
    return;
  }

  if (role === 'market-hall' || role === 'market-frontage') {
    surface.prism(footprint, base, base + height * 0.17, '#A28260');
    box(0, 0.176, 0.91, 0.62, 0.16, 0.69, keep);
    box(0, 0.07, 0.95, 0.85, 0.65, 0.72, '#9F7750');
    tileRoof(surface, plot, base + height * 0.70, base + height, '#557D77');
    for (const u of [-0.38, -0.13, 0.13, 0.38]) box(u, -0.43, 0.078, 0.10, 0.16, 0.68, '#DAB989');
    for (const u of [-0.25, 0, 0.25]) {
      box(u, -0.14, 0.16, 0.035, 0.19, 0.56, '#5F5144');
      box(u, -0.31, 0.16, 0.22, 0.17, 0.34, '#A77C52');
      surface.tower(at(u, -0.31), base + height * 0.34, base + height * 0.43, low * 0.074, low * 0.047,
        u < 0 ? '#BB4F36' : u > 0 ? '#819342' : '#E5B752', 5);
    }
    for (const u of [-0.30, 0, 0.30]) {
      box(u, 0.49, 0.13, 0.023, 0.34, 0.56, '#5D5242');
      box(u, 0.495, 0.17, 0.034, 0.30, 0.34, '#B87945');
    }
    box(0, -0.477, 0.84, 0.045, 0.07, 0.16, '#BD9B6F');
    if (rank >= 2) for (const sign of [-1, 1]) {
      box(sign * 0.35, -0.47, 0.09, 0.027, 0.25, 0.60, '#90604A');
      surface.triangle(plot.vertex(sign * 0.305, -0.49, base + height * 0.31),
        plot.vertex(sign * 0.395, -0.49, base + height * 0.31), plot.vertex(sign * 0.35, -0.49, base + height * 0.20), '#90604A');
    }
    return;
  }

  if (role === 'market-storage' || role === 'stable-storage') {
    surface.prism(footprint, base, base + height * 0.14, '#A3855D');
    box(0, 0.19, 0.89, 0.58, 0.14, 0.63, '#A07C54');
    const storeOutline = [at(-0.49, -0.13), at(0.49, -0.13), at(0.49, 0.49), at(-0.49, 0.49)];
    tileRoof(surface, plotFor(storeOutline, facing), base + height * 0.63, base + height * 0.93, '#8B6B50');
    for (const u of [-0.28, 0.0, 0.28]) {
      box(u, -0.30, 0.21, 0.28, 0.14, u ? 0.32 : 0.43, role === 'stable-storage' ? '#D1AD64' : '#9B6A43');
      box(u, -0.30, 0.23, 0.07, 0.14, u ? 0.33 : 0.44, '#6C5038');
    }
    return;
  }

  if (kind === 'market') {
    const form = (trim + positionInQuarter * 3) % 4;
    const eaves = base + height * (form === 0 ? 0.70 : 0.61);
    surface.prism(footprint, base, base + 0.13, '#AD8F61');
    const canopy = form === 1 || role === 'market-canopy';
    for (const u of [-0.44, 0.44]) for (const v of [-0.40, 0.40]) {
      const top = canopy ? (v > 0 ? 0.9 : 0.66) : form === 0 ? 0.74 : 0.65;
      box(u, v, 0.064, 0.071, 0.02, top, '#6F4A35');
    }
    const display = role === 'market-canopy' ? [-0.30, 0, 0.30] : [-0.26, 0.27];
    const goods = [['#74895A', '#A47747'], ['#B85E45', '#D6B678'], ['#92A5A3', '#B08E71'], ['#855E74', '#BE9D54']][form];
    for (const [index, u] of display.entries()) {
      box(u, -0.29, role === 'market-canopy' ? 0.27 : 0.38, 0.33, 0.04, 0.32, '#896648');
      if (form === 2) {
        for (const x of [u - 0.079, u + 0.069]) surface.tower(at(x, -0.3), base + height * 0.32, base + height * 0.48,
          low * 0.054, low * 0.042, goods[index % 2], 5);
      } else {
        box(u, -0.31, 0.23, 0.22, 0.31, 0.43, goods[index % 2]);
        box(u + 0.054, -0.33, 0.086, 0.104, 0.40, 0.47, goods[(index + 1) % 2]);
      }
    }
    const awning = ['#AF6149', '#568989', '#BA913F', '#916980'][form];
    const linen = ['#EAD0A0', '#DDE0B6', '#EBD8A3', '#DEBA9C'][form];
    if (canopy) {
      for (let stripe = 0; stripe < 7; stripe++) {
        const x = stripe / 7 - 0.5;
        const right = x + 1 / 7;
        surface.quad(plot.vertex(x, -0.50, eaves), plot.vertex(right, -0.5, eaves),
          plot.vertex(right, 0.50, base + height * 0.92), plot.vertex(x, 0.50, base + height * 0.92), stripe % 2 ? linen : awning);
      }
    } else gable(surface, plot, eaves, base + height, awning, linen);
    if (rank >= 2) for (let stripe = 0; stripe < 5; stripe++) {
      const x = stripe * 0.196 - 0.49;
      surface.triangle(plot.vertex(x, -0.501, eaves), plot.vertex(x + 0.195, -0.501, eaves),
        plot.vertex(x + 0.095, -0.501, eaves - height * 0.11), stripe % 2 ? linen : awning);
    }
    return;
  }

  if (role === 'stable-stalls') {
    surface.prism(footprint, base, base + height * 0.15, '#A4875D');
    const shelter = [at(-0.49, -0.29), at(0.49, -0.29), at(0.49, 0.49), at(-0.49, 0.49)];
    box(0, 0.44, 0.93, 0.07, 0.13, 0.69, '#916D49');
    for (const u of [-0.43, 0.0, 0.43]) {
      box(u, -0.27, 0.085, 0.11, 0.13, 0.68, '#6F4A33');
      box(u, 0.028, 0.075, 0.53, 0.13, 0.41, '#B18A53');
    }
    for (const side of [-1, 1]) {
      box(side * 0.21, -0.24, 0.32, 0.045, 0.26, 0.33, '#995B35');
      box(side * 0.21, -0.36, 0.28, 0.18, 0.15, 0.29, '#9F764A');
      box(side * 0.21, -0.36, 0.22, 0.14, 0.29, 0.35, side < 0 ? '#D0AD4C' : '#73A397');
    }
    tileRoof(surface, plotFor(shelter, facing), base + height * 0.65, base + height * 0.97, '#AC8452');
    return;
  }

  if (role === 'stable-barn') {
    surface.prism(footprint, base, base + height * 0.66, '#B5966B');
    const { vertex } = longRoof;
    const atHeight = (x: number, y: number, h: number) => vertex(x, y, base + height * h);
    for (const side of [-1, 1]) {
      const eave = side * 0.50;
      const joint = side * 0.32;
      surface.quad(atHeight(-0.5, eave, 0.64), atHeight(0.5, eave, 0.64), atHeight(0.5, joint, 0.91), atHeight(-0.5, joint, 0.91), '#9D7649');
      surface.quad(atHeight(-0.5, joint, 0.91), atHeight(0.5, joint, 0.91), atHeight(0.5, 0, 1.05), atHeight(-0.5, 0, 1.05), '#816446');
    }
    for (const edge of [-0.5, 0.5]) {
      surface.quad(atHeight(edge, -0.5, 0.64), atHeight(edge, 0.5, 0.64), atHeight(edge, 0.32, 0.91), atHeight(edge, -0.32, 0.91), '#AC865A');
      surface.triangle(atHeight(edge, -0.32, 0.91), atHeight(edge, 0.32, 0.91), atHeight(edge, 0, 1.05), '#AC865A');
    }
    box(0, -0.494, 0.37, 0.018, 0.02, 0.59, '#5E4631');
    box(0, -0.491, 0.52, 0.018, 0.50, 0.64, '#C7A573');
    for (const u of [-0.3, 0.3]) box(u, -0.493, 0.105, 0.02, 0.25, 0.44, '#715538');
    for (const v of [-0.28, 0.0, 0.28]) for (const side of [-1, 1]) {
      box(side * 0.492, v, 0.019, 0.075, 0.09, 0.65, '#92704A');
      box(side * 0.491, v + 0.11, 0.018, 0.09, 0.41, 0.55, '#70553C');
    }
    return;
  }

  if (kind === 'tower' || kind === 'walls') {
    surface.prism(footprint, base, base + height * 0.79, stone);
    box(0, 0, 0.88, 0.88, 0.72, 0.86, keep);
    for (const u of [-0.36, 0.0, 0.36]) for (const v of [-0.36, 0.36]) {
      box(u, v, 0.19, 0.22, 0.85, 1, keep);
    }
    for (const u of [-0.30, 0.30]) box(u, -0.494, 0.065, 0.014, 0.45, 0.66, '#4D453B');
    return;
  }

  if (kind === 'hall') {
    greatHall(surface, plot, building, masonry[plan.profile], base, plan.cityId === imperialCapitalId, plan.citadel.tier);
    return;
  }

  surface.prism(footprint, base, base + height * 0.62, tint(wall, 0.93));
  tileRoof(surface, plot, base + height * 0.62, base + height * 0.91, kind === 'stables' ? '#9B7949' : roof);
  for (const u of [-0.31, 0.0, 0.31]) box(u, -0.494, 0.19, 0.014, 0.02, 0.43, '#69543F');
}
