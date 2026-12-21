import { atlas, imperialCapitalId, landCost, provinceSpecialty, settlementLaneAt, settlementObstructs, type Point, type SettlementPlan } from '@crownmere/simulation';
import { Surface, distance, offset, rng, tint } from './geometry';
import { drawBeetle, drawIndustry, isTrainingWard, trainingWardColors, type WardIndustry, type WardPlot } from './settlement-wards';
import { settlementPaving } from './settlement-paving';

type Building = SettlementPlan['buildings'][number];
type Plot = WardPlot;
type WardStyle = { index: number; rank: number; facingAnchor?: Point };

const uniqueIndustries: Record<string, WardIndustry> = {
  shipyard: 'shipyard', saltworks: 'saltworks', granary: 'food', foundry: 'iron', stoneworks: 'stone', forestry: 'timber',
};

const masonry = {
  coast: { wall: '#C4B79B', roof: '#587577', floor: '#B3A58A', keep: '#D5C6A7', stone: '#8E9189' },
  river: { wall: '#C49F79', roof: '#9B5441', floor: '#C1AB83', keep: '#D4BA96', stone: '#987E65' },
  ridge: { wall: '#ADAB9B', roof: '#696575', floor: '#A8A392', keep: '#CBC5AE', stone: '#7D817C' },
  vale: { wall: '#D3B68C', roof: '#A7793D', floor: '#C4AE86', keep: '#DAC39B', stone: '#948264' },
};

function plotFor(ring: readonly Point[], facing: Point): Plot {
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

function frontage(ring: readonly Point[], fallback: Point): Point {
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

function hippedRoof(surface: Surface, { vertex }: Plot, eaves: number, peak: number, shade: string) {
  const a = vertex(-0.49, -0.5, eaves);
  const b = vertex(0.49, -0.5, eaves);
  const c = vertex(0.49, 0.5, eaves);
  const d = vertex(-0.49, 0.5, eaves);
  const west = vertex(-0.23, -0.03, peak);
  const east = vertex(0.23, -0.03, peak);
  surface.quad(a, b, east, west, shade);
  surface.quad(d, c, east, west, tint(shade, 1.08));
  surface.triangle(a, d, west, tint(shade, 0.81));
  surface.triangle(b, c, east, tint(shade, 0.89));
}

function architecture(surface: Surface, building: Building, plan: SettlementPlan, heightAt: (point: Point) => number,
  ward: WardStyle = { index: 0, rank: 1 }) {
  const { footprint, height, kind, role, trim } = building;
  const { index: positionInQuarter, rank } = ward;
  const { roof, wall, keep, stone } = masonry[plan.profile];
  const facing = faceYard(footprint, frontage(footprint, plan.facing), ward.facingAnchor);
  const plot = plotFor(footprint, facing);
  const { at, width, depth, angle, center } = plot;
  const base = 0.125 + Math.min(heightAt(center), ...footprint.map(heightAt));
  const low = Math.min(width, depth);
  const parcel = (x: number, y: number, w: number, d: number) => [at(x - w / 2, y - d / 2), at(x + w / 2, y - d / 2),
    at(x + w / 2, y + d / 2), at(x - w / 2, y + d / 2)];
  const box = (u: number, v: number, w: number, d: number, floor: number, top: number, shade: Parameters<Surface['box']>[5]) => {
    surface.box(at(u, v), width * w, depth * d, base + height * floor, base + height * top, shade, angle);
  };
  const chimney = (u: number, v: number, start: number, top: number, color: string) => {
    const point = at(u, v);
    surface.tower(point, base + height * start, base + height * top, low * 0.12, low * 0.096, color, 5);
    surface.disc(point, low * 0.061, base + height * top + 0.006, '#443831', 5);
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
    const shop = role === 'street-shop';
    const terraceHouse = role === 'court-house';
    const longhouse = role === 'longhouse';
    const roofTones = [roof, '#8C644F', '#A27449', '#6E7170', roof, '#995D4D'];
    const form = (trim + positionInQuarter * 2) % roofTones.length;
    const roofTone = roofTones[form];
    const hip = !shop && (terraceHouse && form % 3 !== 2 || form === 3);
    const eaves = hip ? 0.75 : terraceHouse ? 0.63 : 0.66 + form % 3 * 0.035;
    const stucco = [wall, keep, '#B89F81', '#CFAD84', '#D6BA99', '#AB8C6F'][form];
    const wing = !shop && !longhouse && (role === 'annex' || form % 3 === 2);
    const upperX = wing ? 0.12 : 0;
    const upperWidth = wing ? 0.73 : 0.97;
    const upperDepth = shop ? 0.73 : wing ? 0.92 : 0.97;
    surface.prism(footprint, base, base + height * 0.12, stone);
    box(upperX, shop ? 0.135 : 0, upperWidth, upperDepth, 0.12, eaves, stucco);
    box(upperX, shop ? 0.135 : 0, upperWidth + 0.02, upperDepth, eaves - 0.10, eaves - 0.05, '#A78C65');
    const roofPlot = wing || shop ? plotFor(parcel(upperX, shop ? 0.135 : 0, upperWidth + 0.024, upperDepth + 0.016), facing)
      : terraceHouse || trim % 2 ? plot : longRoof;
    if (hip) hippedRoof(surface, roofPlot, base + height * eaves, base + height, roofTone);
    else gable(surface, roofPlot, base + height * eaves, base + height, roofTone);
    if (wing) {
      box(-0.35, 0.17, 0.28, 0.61, 0.12, 0.51, tint(stucco, 0.89));
      gable(surface, plotFor(parcel(-0.344, 0.17, 0.30, 0.66), facing), base + height * 0.49, base + height * 0.65, '#7C6A53');
    }
    const facade = shop ? -0.236 : wing ? -0.459 : -0.481;
    const trimColor = terraceHouse ? '#AD9169' : '#73553B';
    box(trim % 2 ? -0.18 : 0.18, facade, shop ? 0.38 : 0.21, 0.028, 0.09, 0.51, '#5C4938');
    for (const u of [upperX - upperWidth * 0.37, upperX + upperWidth * 0.37]) {
      box(u, facade, 0.064, 0.027, 0.12, eaves - 0.06, trimColor);
      box(u * 0.63, facade, 0.108, 0.027, 0.49, eaves - 0.063, '#625045');
    }
    if (shop) {
      const { vertex } = plot;
      const lower = base + height * 0.42;
      const upper = base + height * 0.59;
      for (let part = 0; part < 6; part += 1) {
        const x = -0.46 + part * 0.154;
        const next = x + 0.154;
        surface.quad(vertex(x, -0.49, lower), vertex(next, -0.49, lower), vertex(next, -0.192, upper),
          vertex(x, -0.192, upper), part % 2 ? '#E6C59D' : roofTone);
      }
      box(-0.23, -0.378, 0.30, 0.18, 0.12, 0.32, '#956D49');
      box(0.24, -0.378, 0.26, 0.17, 0.12, 0.27, '#AC9263');
    } else if (terraceHouse) {
      box(0, facade, 0.82, 0.040, 0.29, 0.35, '#8B6B4E');
      box(0, -0.497, 0.59, 0.020, 0.34, 0.37, '#C1A071');
      for (const side of [-1, 1]) box(side * 0.29, -0.49, 0.14, 0.018, 0.35, 0.43, '#7F8B5C');
    } else if (form === 0 || form === 4) {
      box(0, -0.49, 0.78, 0.02, 0.39, 0.43, '#7D5B42');
      for (const side of [-1, 1]) {
        surface.quad(plot.vertex(side * 0.28, -0.496, base + height * 0.42),
          plot.vertex(side * 0.33, -0.496, base + height * 0.43),
          plot.vertex(side * 0.12, -0.496, base + height * 0.65),
          plot.vertex(side * 0.07, -0.496, base + height * 0.64), '#806047');
      }
    }
    if (longhouse) {
      box(0, -0.49, 0.94, 0.033, 0.39, 0.45, '#76523C');
      for (const u of [-0.36, -0.12, 0.12, 0.36]) box(u, -0.494, 0.09, 0.024, 0.48, 0.60, '#74604A');
    }
    // The isometric camera sees the sides and backs as often as the shopfronts.
    for (const side of [-1, 1]) {
      const along = (side * Math.cos(angle) > 0) ? 0.19 : -0.07;
      box(side * 0.49, along, 0.024, 0.17, 0.32, 0.52, '#645143');
      box(side * 0.50, along, 0.044, 0.24, 0.30, 0.33, '#E0C18C');
      box(side * 0.20, 0.49, 0.14, 0.028, 0.32, 0.51, '#675140');
    }
    if (form === 1 || form === 5) {
      // Timber loft cantilevered above a shop or a rear courtyard.
      box(0.06, 0.51, 0.72, 0.16, 0.38, 0.44, '#714B33');
      for (const u of [-0.27, -0.05, 0.17, 0.39]) box(u, 0.57, 0.04, 0.04, 0.42, 0.57, '#8C6448');
      box(0.06, 0.57, 0.74, 0.044, 0.55, 0.58, '#A8764D');
      surface.quad(plot.vertex(-0.33, 0.62, base + height * 0.57), plot.vertex(0.45, 0.62, base + height * 0.57),
        plot.vertex(0.45, 0.47, base + height * 0.66), plot.vertex(-0.33, 0.47, base + height * 0.66), tint(roofTone, 0.9));
    }
    if (trim % 3 !== 0) chimney(trim % 2 ? 0.27 : -0.25, 0.20, eaves + 0.02, 0.99, '#AB8665');
    return;
  }

  if (role === 'market-hall' || role === 'market-frontage') {
    surface.prism(footprint, base, base + height * 0.17, '#A28260');
    box(0, 0.176, 0.91, 0.62, 0.16, 0.69, keep);
    box(0, 0.07, 0.95, 0.85, 0.65, 0.72, '#9F7750');
    gable(surface, plot, base + height * 0.70, base + height, '#557D77');
    for (const u of [-0.38, -0.13, 0.13, 0.38]) box(u, -0.43, 0.078, 0.10, 0.16, 0.68, '#DAB989');
    for (const u of [-0.25, 0, 0.25]) {
      box(u, -0.14, 0.16, 0.035, 0.19, 0.56, '#5F5144');
      box(u, -0.31, 0.16, 0.22, 0.17, 0.34, '#A77C52');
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
    gable(surface, plotFor(storeOutline, facing), base + height * 0.63, base + height * 0.93, '#8B6B50');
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
    for (const u of [-0.44, 0.44]) for (const v of [-0.40, 0.40]) box(u, v, 0.064, 0.071, 0.02, form === 0 ? 0.74 : 0.65, '#6F4A35');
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
    if (form === 1 || role === 'market-canopy') {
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
    gable(surface, plotFor(shelter, facing), base + height * 0.65, base + height * 0.97, '#AC8452');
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
    const capital = plan.cityId === imperialCapitalId;
    const highKeep = capital || plan.citadel.tier >= 3;
    surface.prism(footprint, base, base + height * 0.13, stone);
    box(0, 0, 0.92, 0.92, 0.12, 0.55, keep);
    box(0, 0, 0.98, 0.98, 0.53, 0.61, '#DDC198');
    const widthOfKeep = highKeep ? 0.63 : 0.73;
    const roofHalf = widthOfKeep / 2 + 0.02;
    box(0, 0.046, widthOfKeep, 0.75, 0.58, 0.79, keep);
    const upperRoof = [at(-roofHalf, -0.362), at(roofHalf, -0.362), at(roofHalf, 0.448), at(-roofHalf, 0.448)];
    gable(surface, plotFor(upperRoof, facing), base + height * 0.79, base + height, '#99513E');
    box(0, -0.468, 0.19, 0.018, 0.12, 0.42, '#574539');
    for (const u of [-0.40, -0.25, 0.25, 0.40]) {
      box(u, -0.462, 0.062, 0.032, 0.12, 0.54, '#ECDAAF');
      box(u, 0.462, 0.063, 0.016, 0.34, 0.51, '#645847');
    }
    for (const u of [-0.429, 0.429]) for (const v of [-0.42, 0.42]) {
      const top = highKeep ? 0.92 : 0.82;
      box(u, v, 0.13, 0.15, 0.20, top - 0.05, keep);
      box(u, v, 0.125, 0.142, top - 0.08, top, '#A98662');
      if (highKeep) {
        surface.tower(at(u, v), base + height * (top - 0.012), base + height * (top + 0.10),
          low * 0.065, low * 0.005, '#A4593D', 4);
      }
    }
    for (const u of [-0.16, 0, 0.16]) box(u, -0.333, 0.055, 0.014, 0.65, 0.755, '#645141');
    if (highKeep) {
      for (const side of [-1, 1]) for (const v of [-0.25, 0, 0.25]) {
        box(side * 0.431, v, 0.125, 0.12, 0.60, 0.69, keep);
      }
      for (const u of [-0.30, -0.20, 0.20, 0.30]) box(u, -0.465, 0.05, 0.020, 0.33, 0.47, '#645141');
    }
    surface.ribbon([at(-roofHalf * 0.96, 0.043), at(roofHalf * 0.96, 0.043)], Math.min(0.20, low * 0.08),
      base + height + 0.018, '#E2B268');
    if (capital) {
      surface.tower(at(0, 0.043), base + height, base + height * 1.15, low * 0.05, low * 0.018, '#BB874F', 5);
      surface.tower(at(0, 0.043), base + height * 1.15, base + height * 1.19, low * 0.026, 0.005, '#F0CC86', 5);
    }
    return;
  }

  surface.prism(footprint, base, base + height * 0.62, tint(wall, 0.93));
  gable(surface, plot, base + height * 0.62, base + height * 0.91, kind === 'stables' ? '#9B7949' : roof);
  for (const u of [-0.31, 0.0, 0.31]) box(u, -0.494, 0.19, 0.014, 0.02, 0.43, '#69543F');
}

function pavedYard(terrain: Surface, ring: readonly Point[], facing: Point, height: number, shade: Parameters<Surface['polygon']>[2], stride = 0.91) {
  if (ring.length !== 4) {
    terrain.polygon(ring, height, shade);
    return;
  }
  const plot = plotFor(ring, frontage(ring, facing));
  const columns = Math.max(1, Math.ceil(plot.width / stride));
  const rows = Math.max(1, Math.ceil(plot.depth / stride));
  for (let row = 0; row < rows; row += 1) {
    const shift = row % 2 * 0.45;
    for (let column = 0; column < columns + Number(shift > 0); column += 1) {
      const x = Math.max(0, column - shift) / columns - 0.5;
      const y = row / rows - 0.5;
      const endX = Math.min(columns, column + 1 - shift) / columns - 0.5;
      const endY = (row + 1) / rows - 0.5;
      const tone = 0.95 + (row * 3 + column * 7) % 5 * 0.02;
      terrain.quad(plot.vertex(x, y, height), plot.vertex(endX, y, height),
        plot.vertex(endX, endY, height), plot.vertex(x, endY, height), tint(shade, tone));
    }
  }
}

function drawMusterGrounds(terrain: Surface, plan: SettlementPlan) {
  const { floor, stone } = masonry[plan.profile];
  for (const [index, ground] of (plan.musterGrounds ?? []).entries()) {
    const { at } = plotFor(ground, plan.facing);
    const side = index % 2 ? -1 : 1;
    terrain.polygon([at(-0.49, -0.37), at(-0.27, -0.45), at(0.35, -0.47), at(0.49, -0.22), at(0.44, 0.37),
      at(0.23, 0.45), at(-0.35, 0.43), at(-0.47, 0.17)], 0.077, tint(floor, 1.045));
    terrain.ribbon([at(-0.42, side * 0.23), at(-0.21, side * 0.39), at(0.17, side * 0.40)], 0.11, 0.082, tint(stone, 1.13));
    terrain.ribbon([at(-0.31, side * 0.10), at(0.13, side * 0.12), at(0.31, side * 0.08)], 0.15, 0.079, tint(floor, 0.99));
  }
}

const courtWardPaving = {
  stores: '#B09B79', workyard: '#A68970', homes: '#B0A086', garden: '#9E9B70', guard: '#B3A58A',
};

function drawCourtWard(terrain: Surface, plan: SettlementPlan, ward: NonNullable<SettlementPlan['wards']>[number]) {
  const { purpose, outline, yard } = ward;
  const paving = courtWardPaving[purpose];
  const { at, width, depth, angle } = plotFor(yard, frontage(yard, plan.facing));
  pavedYard(terrain, outline, plan.facing, 0.078, tint(paving, 0.96), 1.35);
  terrain.polygon(yard, 0.083, paving);
  terrain.ribbon([at(-0.43, -0.46), at(-0.43, 0.33), at(0.41, 0.33), at(0.41, -0.39)], 0.095, 0.088, tint(paving, 0.83));

  if (purpose === 'garden' || purpose === 'homes') {
    const bedWidth = Math.min(0.75, width * 0.22);
    const bedDepth = Math.min(1.23, depth * 0.28);
    for (const side of [-1, 1]) for (const row of purpose === 'garden' ? [-0.19, 0.17] : [0.10]) {
      const bed = at(side * 0.30, row);
      terrain.box(bed, bedWidth, bedDepth, 0.084, 0.16, '#9A8260', angle);
      terrain.box(bed, bedWidth * 0.84, bedDepth * 0.88, 0.15, 0.176, '#6F6950', angle);
      for (const step of [-0.27, 0.22]) {
        terrain.tower(offset(bed, side * step * bedWidth, step * bedDepth, angle), 0.17, 0.29,
          bedWidth * 0.22, bedWidth * 0.16, step < 0 ? '#758248' : '#89934F', 5);
      }
    }
    return;
  }

  for (const side of [-1, 1]) {
    const point = at(side * 0.31, 0.10);
    const rackWidth = Math.min(width * 0.22, 0.84);
    const rackDepth = Math.min(depth * 0.22, 0.51);
    if (purpose === 'stores') {
      terrain.box(point, rackWidth, rackDepth, 0.088, 0.31, '#98734E', angle);
      terrain.ribbon([offset(point, -rackWidth * 0.46, 0, angle), offset(point, rackWidth * 0.46, 0, angle)], 0.045, 0.314, '#BA8B58');
      if (width > 3) terrain.tower(at(side * 0.35, -0.13), 0.09, 0.34, 0.115, 0.105, '#A97E52', 6);
    } else {
      terrain.ribbon([at(side * 0.31, -0.25), at(side * 0.31, 0.25)], 0.06, 0.089, tint(paving, 0.80));
      terrain.box(point, rackWidth, rackDepth, 0.085, 0.19, purpose === 'guard' ? '#9D805C' : '#82644D', angle);
      terrain.box(offset(point, rackWidth * -0.15, 0, angle), rackWidth * 0.58, rackDepth * 0.69, 0.19, 0.216,
        purpose === 'guard' ? '#AC9271' : '#908780', angle);
    }
  }
}

function drawNeighborhood(terrain: Surface, plan: SettlementPlan, neighborhood: NonNullable<SettlementPlan['neighborhoods']>[number]) {
  const { outline, yard, style } = neighborhood;
  const stone = masonry[plan.profile];
  const common = style === 'rowhouses';
  const shops = style === 'shops';
  const plaza = shops ? '#BC9D7A' : common ? '#AA9273' : '#9C9580';
  pavedYard(terrain, outline, plan.facing, 0.0735, plaza, 1.32);
  pavedYard(terrain, yard, plan.facing, 0.077, shops ? '#C4A384' : common ? '#B19B79' : stone.stone, shops ? 0.60 : 1.14);
  terrain.ribbon([...yard, yard[0]], 0.11, 0.080, common ? '#867956' : '#A18868');

  const { at, width, depth, angle, vertex } = plotFor(yard, frontage(yard, plan.facing));
  const radius = Math.min(width * 0.16, 0.42);
  if (shops) {
    for (const side of [-1, 1]) {
      terrain.ribbon([at(side * 0.29, -0.39), at(side * 0.29, 0.43)], Math.min(width * 0.09, 0.18), 0.088, '#A98259');
      terrain.disc(at(side * 0.35, 0.32), radius, 0.092, '#8D8761', 6);
      if (width > 1.65) for (const y of [-0.29, 0.17]) {
        const high = Math.min(1.48, width * 0.64);
        const silk = y < 0 ? '#AD6851' : '#64948A';
        terrain.tower(at(side * 0.42, y - 0.11), 0.092, high, 0.044, 0.041, '#86664A', 4);
        terrain.tower(at(side * 0.42, y + 0.11), 0.092, high, 0.044, 0.041, '#86664A', 4);
        terrain.quad(vertex(side * 0.44, y - 0.11, high), vertex(side * 0.44, y + 0.11, high),
          vertex(side * 0.24, y + 0.11, high - 0.19), vertex(side * 0.24, y - 0.11, high - 0.19), silk);
        terrain.box(at(side * 0.403, y), width * 0.13, depth * 0.11, 0.10, 0.32, '#9A7350', angle);
      }
    }
  } else {
    for (const side of [-1, 1]) for (const row of common ? [0.20, 0.39] : [-0.24, 0.10, 0.39]) {
      const bed = at(side * 0.35, row);
      const hue = row > 0.3 ? '#788753' : '#6D815B';
      terrain.disc(bed, radius * 1.2, 0.088, '#8A7657', 7, Math.min(1.7, depth * 0.26));
      terrain.tower(bed, 0.085, 0.18 + (common ? 0.04 : 0.10), radius * 0.9, radius * 0.45, hue, 6);
    }
    if (!common) terrain.ribbon([at(0.10, -0.25), at(-0.09, 0.07), at(0.08, 0.40)], width * 0.19, 0.088, '#C0AC8D');
    if (depth > 4.0 && width > 1.55) {
      for (const side of [-1, 1]) {
        const trough = at(side * 0.36, common ? -0.29 : 0.30);
        terrain.box(trough, width * 0.18, depth * 0.14, 0.092, 0.30, common ? '#A18360' : '#958F79', angle);
        terrain.box(trough, width * 0.12, depth * 0.10, 0.30, 0.314, common ? '#707E54' : '#799F91', angle);
      }
    }
  }
}

function drawPaddock(terrain: Surface, plot: Plot, rank: number, pen: number) {
  const { at, width, depth } = plot;
  const rails = [[at(-0.45, -0.42), at(-0.45, 0.43)], [at(0.45, -0.42), at(0.45, 0.43)],
    [at(-0.45, 0.43), at(0.45, 0.43)], [at(-0.45, -0.42), at(-0.27, -0.42)], [at(0.27, -0.42), at(0.45, -0.42)]];
  for (const [a, b] of rails) {
    const along = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const length = distance(a, b);
    terrain.box(offset(a, length * 0.5, 0, along), length, 0.075, 0.22, 0.32, '#96704B', along);
    if (rank > 1) terrain.box(offset(a, length * 0.5, 0, along), length, 0.063, 0.13, 0.20, '#745A41', along);
  }
  for (const x of [-0.45, 0.45]) for (const y of [-0.43, -0.015, 0.43]) {
    terrain.tower(at(x, y), 0.09, 0.44, 0.064, 0.064, '#7F5E41', 4);
  }
  terrain.ribbon([at(0, -0.35), at(0.09, -0.03), at(-0.05, 0.33)], Math.min(0.40, width * 0.20), 0.094, '#B3A178');
  const size = Math.min(0.75, width * 0.29, depth * 0.36);
  drawBeetle(terrain, at(rank === 1 ? 0 : -0.14, 0.08), size, plot.angle + pen * 0.46 + 0.4, pen % 2 ? '#716047' : '#69634A');
  if (rank > 1 && width > 1.8) drawBeetle(terrain, at(0.18, -0.15), size * 0.84, plot.angle - 0.93, '#786147');
  if (rank > 1) terrain.box(at(0, 0.35), width * 0.28, depth * 0.10, 0.10, 0.28, '#A17C56', plot.angle);
}

function markQuarter(terrain: Surface, plot: Plot, paint: string, rank: number) {
  if (rank <= 1 || plot.width < 1.4) return;
  const h = Math.min(1.48, plot.width * 0.64);
  for (const side of [-1, 1]) {
    const x = side * 0.39;
    terrain.tower(plot.at(x, -0.40), 0.095, h, 0.055, 0.038, '#917350', 5);
    terrain.quad(plot.vertex(x, -0.40, h - 0.38), plot.vertex(x + side * 0.18, -0.40, h - 0.31),
      plot.vertex(x + side * 0.18, -0.40, h - 0.03), plot.vertex(x, -0.4, h - 0.015), paint);
  }
}

// Break up the spaces between wards with garden plots. Keep all props off roads,
// gate approaches, intervening siege corridors and the playable courtyards.
function drawGardens(terrain: Surface, plan: SettlementPlan) {
  const localRoads = atlas.roads.filter((road) => road.centerline.some((p) => distance(p, plan.gate) < 70));
  const plots = [...(plan.neighborhoods ?? []), ...plan.districts, ...(plan.markets ?? [])];
  const unique = plan.unique;
  const uniqueGarden = unique?.outline && unique.center ? [{ outline: unique.outline, center: unique.center }] : [];
  const occupied: Point[] = [];
  const clear = (point: Point) => {
    if (!Number.isFinite(landCost(point)) || settlementLaneAt(plan, point) || settlementObstructs(plan, point)) return false;
    if (occupied.some((tree) => distance(tree, point) < 1.55)) return false;
    if (plan.siege?.entries.some((entry) => distance(entry.position, point) < 4.5)) return false;
    return !localRoads.some(({ centerline, width }) => centerline.some((b, i) => {
      if (!i) return false;
      const a = centerline[i - 1];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      return distance(point, [a[0] + t * dx, a[1] + t * dy]) < width * 0.5 + 0.75;
    }));
  };
  const canopy = ['#647636', '#72833C', '#415E3B', '#586E38', '#858E44'];
  for (const { outline, center } of [...plots, ...uniqueGarden]) {
    const random = rng(Math.round(center[0] * 15707 + center[1] * 751));
    let count = 0;
    for (let i = 0; i < outline.length && count < 3; i++) {
      const a = outline[i], b = outline[(i + 1) % outline.length];
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const dir = (b[0] - a[0]) * (center[1] - a[1]) - (b[1] - a[1]) * (center[0] - a[0]) > 0 ? -1 : 1;
      const length = distance(a, b);
      if (length < 2.7) continue;
      const trunk = offset(a, length * (0.25 + 0.5 * random()), dir * (0.86 + random() * 0.68), angle);
      if (![trunk, offset(trunk, 0.68, 0, angle), offset(trunk, -0.68, 0, angle),
        offset(trunk, 0, dir * 0.65, angle)].every(clear)) continue;
      occupied.push(trunk);
      count++;
      const h = 1.6 + random() * 1.2;
      const c = canopy[Math.floor(canopy.length * random())];
      const r = 0.54 + random() * 0.49;
      terrain.disc(trunk, r * 1.55, 0.064, '#92905A', 7, 0.85);
      terrain.disc(offset(trunk, 0.22, 0.3), r * 1.18, 0.075, '#706D40', 7, 0.71);
      terrain.tower(trunk, 0.062, h * 0.68, 0.145, 0.08, '#6F4A35', 5);
      terrain.tower(trunk, h * 0.35, h * 0.69, r * 0.48, r, tint(c, 0.8), 6);
      terrain.tower(trunk, h * 0.69, h, r, r * 0.47, c, 6);
      terrain.tower(offset(trunk, -0.42, 0.24, angle), h * 0.63, h * 0.9, r * 0.7, r * 0.35, tint(c, 1.13), 5);
      const bush = offset(trunk, 0.7, 0.23, angle);
      terrain.tower(bush, 0.081, 0.55, 0.52, 0.27, tint(c, 1.07), 6);
    }
  }
}

export function drawSettlement(surface: Surface, terrain: Surface, plan: SettlementPlan, heightAt: (point: Point) => number) {
  const { citadel, buildings, districts, court, profile } = plan;
  const { floor, stone, keep } = masonry[profile];
  if (!plan.siege?.walls?.length) {
    pavedYard(terrain, court, plan.facing, 0.073, floor);
    terrain.ribbon([...court, court[0]], 0.28, 0.076, floor, true);
  }
  const quarter = new Map<string, WardStyle>();
  const wardPlot = (yard: readonly Point[]) => plotFor(yard, frontage(yard, plan.facing));
  drawMusterGrounds(terrain, plan);
  for (const ward of plan.wards ?? []) {
    drawCourtWard(terrain, plan, ward);
    const facingAnchor = wardPlot(ward.yard).center;
    ward.buildingIds.forEach((id, index) => quarter.set(id, { index, rank: ward.tier, facingAnchor }));
  }
  const resource = provinceSpecialty(plan.cityId).commodity;
  const industryPaving: Record<WardIndustry, string> = {
    food: '#B7A37B', timber: '#A78A63', stone: '#ACAA94', iron: '#A38974', forge: '#A59281', workshop: '#AA987B',
    barracks: trainingWardColors.barracks.yard, 'sword-school': trainingWardColors['sword-school'].yard,
    'spear-school': trainingWardColors['spear-school'].yard, shipyard: '#9C9781', saltworks: '#ACB4A4',
  };
  const wardPaving = { works: industryPaving[resource], forge: industryPaving.forge, barracks: industryPaving.barracks, stables: '#B6A478',
    'sword-school': industryPaving['sword-school'], 'spear-school': industryPaving['spear-school'],
    workshop: industryPaving.workshop, walls: '#AB9978' };
  for (const neighborhood of plan.neighborhoods ?? []) {
    drawNeighborhood(terrain, plan, neighborhood);
    const facingAnchor = wardPlot(neighborhood.yard).center;
    neighborhood.buildingIds.forEach((id, index) => quarter.set(id, { index, rank: plan.citadel.tier, facingAnchor }));
  }
  for (const district of districts) {
    const paving = wardPaving[district.kind];
    pavedYard(terrain, district.outline, plan.facing, 0.075, paving, district.rank >= 2 ? 0.82 : 1.21);
    const yard = district.yard?.length ? wardPlot(district.yard) : undefined;
    if (district.yard?.length) {
      pavedYard(terrain, district.yard, plan.facing, 0.080, tint(paving, 1.06));
      terrain.ribbon([...district.yard, district.yard[0]], 0.12, 0.084, '#948060');
    }
    const training = isTrainingWard(district.kind) ? trainingWardColors[district.kind] : undefined;
    if (yard) {
      markQuarter(terrain, yard, training?.roof ?? (district.kind === 'forge' ? '#9D624B' : '#987F50'), district.rank);
      if (training && yard.width >= 1.4 && yard.depth >= 1.6) {
        const offsets = district.rank > 1 ? [-0.29, 0, 0.29] : [-0.20, 0.20];
        for (const x of offsets) terrain.ribbon([yard.at(x, -0.29), yard.at(x, 0.29)], 0.048, 0.089, training.trim);
      }
    }
    for (const [index, paddock] of (district.paddocks ?? []).entries()) {
      pavedYard(terrain, paddock, plan.facing, 0.086, '#9C995F', 1.1);
      drawPaddock(terrain, wardPlot(paddock), district.rank, index);
    }
    district.buildingIds?.forEach((id, index) => quarter.set(id, { index, rank: district.rank, facingAnchor: yard?.center }));
  }
  const unique = plan.unique;
  if (unique?.outline && unique.level > 0) {
    const industry = uniqueIndustries[unique.kind];
    const paving = industry ? industryPaving[industry] : '#AD9B78';
    pavedYard(terrain, unique.outline, plan.facing, 0.075, paving, 1.10);
    const yard = unique.yard?.length ? wardPlot(unique.yard) : undefined;
    if (unique.yard?.length && yard) {
      pavedYard(terrain, unique.yard, plan.facing, 0.083, tint(paving, 1.09));
      terrain.ribbon([...unique.yard, unique.yard[0]], 0.13, 0.086, '#947857');
      markQuarter(terrain, yard, '#659288', unique.level + 1);
    }
    unique.buildingIds?.forEach((id, index) => quarter.set(id, { index, rank: unique.level, facingAnchor: yard?.center }));
  }
  const marketRank = plan.marketLevel ?? 1;
  for (const market of plan.markets ?? []) {
    const yard = market.yard?.length ? wardPlot(market.yard) : undefined;
    pavedYard(terrain, market.outline, plan.facing, 0.076, marketRank > 1 ? '#BAA78B' : '#B89F75');
    if (market.yard?.length) {
      pavedYard(terrain, market.yard, plan.facing, 0.080, '#C7AB80');
      terrain.ribbon([...market.yard, market.yard[0]], 0.11, 0.084, '#9E805F');
    }
    if (yard) markQuarter(terrain, yard, '#5F8E83', marketRank);
    for (const [index, section] of (market.sections ?? []).entries()) {
      pavedYard(terrain, section, plan.facing, 0.085, index % 2 ? '#AD987D' : '#BA9977', 0.74);
      terrain.ribbon([...section, section[0]], 0.10, 0.087, '#8D775C');
    }
    market.buildingIds?.forEach((id, index) => quarter.set(id, { index, rank: marketRank, facingAnchor: yard?.center }));
  }
  settlementPaving(plan).draw(terrain);
  for (const terrace of citadel.terraces) {
    terrain.ribbon([...terrace, terrace[0]], 0.28, 0.12, stone, true);
    terrain.ribbon([...terrace, terrace[0]], 0.14, 0.126, keep, true);
  }
  const square = plotFor(court, plan.facing);
  const bearing = square.angle;
  terrain.box(plan.objective, 2.38, 1.78, 0.094, 0.108, '#A79069', bearing);
  for (const x of [-0.75, 0, 0.75]) for (const y of [-0.55, 0, 0.55]) {
    terrain.box(offset(plan.objective, x, y, bearing), 0.71, 0.51, 0.107, 0.118, '#CDBD98', bearing);
  }
  drawGardens(terrain, plan);
  for (const building of buildings) {
    // Short, directional ground shade follows the same slope as the paving.
    const shade = building.footprint.map((p) => offset(p, building.height * 0.10, building.height * 0.13));
    terrain.polygon(shade, 0.098, '#907B5B');
    architecture(surface, building, plan, heightAt, quarter.get(building.id));
  }
}
