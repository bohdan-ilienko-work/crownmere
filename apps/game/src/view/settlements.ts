import { imperialCapitalId, type Point, type SettlementPlan } from '@crownmere/simulation';
import { Surface, distance, offset, tint } from './geometry';

type Building = SettlementPlan['buildings'][number];
type Plot = ReturnType<typeof plotFor>;

const masonry = {
  coast: { wall: '#C4B79B', roof: '#587577', floor: '#B3A58A', keep: '#D5C6A7', stone: '#8E9189' },
  river: { wall: '#C49F79', roof: '#9B5441', floor: '#C1AB83', keep: '#D4BA96', stone: '#987E65' },
  ridge: { wall: '#ADAB9B', roof: '#696575', floor: '#A8A392', keep: '#CBC5AE', stone: '#7D817C' },
  vale: { wall: '#D3B68C', roof: '#A7793D', floor: '#C4AE86', keep: '#DAC39B', stone: '#948264' },
};

function plotFor(ring: readonly Point[], facing: Point) {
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

function architecture(surface: Surface, building: Building, plan: SettlementPlan, heightAt: (point: Point) => number,
  positionInQuarter = 0) {
  const { footprint, height, kind, role, trim } = building;
  const { roof, wall, keep, stone } = masonry[plan.profile];
  const plot = plotFor(footprint, plan.facing);
  const { at, width, depth, angle, center } = plot;
  const base = 0.125 + Math.min(heightAt(center), ...footprint.map(heightAt));
  const low = Math.min(width, depth);
  const box = (u: number, v: number, w: number, d: number, floor: number, top: number, shade: string) => {
    surface.box(at(u, v), width * w, depth * d, base + height * floor, base + height * top, shade, angle);
  };
  const chimney = (u: number, v: number, start: number, top: number, color: string) => {
    const point = at(u, v);
    surface.tower(point, base + height * start, base + height * top, low * 0.12, low * 0.096, color, 5);
    surface.disc(point, low * 0.061, base + height * top + 0.006, '#443831', 5);
  };

  const longRoof = depth > width ? plotFor(footprint, [plan.facing[1], -plan.facing[0]]) : plot;

  if (kind === 'house') {
    const shop = role === 'street-shop';
    const terraceHouse = role === 'court-house';
    const roofTones = [roof, '#8C644F', '#A27449', '#6E7170', roof, '#995D4D'];
    const roofTone = roofTones[trim % roofTones.length];
    const eaves = terraceHouse ? 0.63 : 0.67 + trim % 3 * 0.023;
    surface.prism(footprint, base, base + height * 0.12, stone);
    box(0, shop ? 0.135 : 0.0, 0.97, shop ? 0.73 : 0.97, 0.12, eaves, trim % 2 ? wall : keep);
    box(0, shop ? 0.135 : 0.0, 0.99, shop ? 0.73 : 0.99, eaves - 0.10, eaves - 0.05, '#A78C65');
    const roofPlot = shop ? plotFor([at(-0.49, -0.22), at(0.49, -0.22), at(0.49, 0.49), at(-0.49, 0.49)], plan.facing)
      : terraceHouse || trim % 2 ? plot : longRoof;
    gable(surface, roofPlot, base + height * eaves, base + height, roofTone);
    const facade = shop ? -0.236 : -0.481;
    const frontage = terraceHouse ? '#AD9169' : '#73553B';
    box(trim % 2 ? -0.18 : 0.18, facade, shop ? 0.38 : 0.21, 0.028, 0.09, 0.51, '#5C4938');
    for (const u of [-0.36, 0.36]) {
      box(u, facade, 0.064, 0.027, 0.12, eaves - 0.06, frontage);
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
    }
    if (trim % 3 !== 0) chimney(trim % 2 ? 0.27 : -0.25, 0.20, eaves + 0.02, 0.99, '#AB8665');
    return;
  }

  if (role === 'market-hall') {
    surface.prism(footprint, base, base + height * 0.17, '#A28260');
    box(0, 0.063, 0.91, 0.85, 0.16, 0.69, keep);
    box(0, 0.07, 0.95, 0.85, 0.65, 0.72, '#9F7750');
    gable(surface, longRoof, base + height * 0.70, base + height, '#557D77');
    for (const u of [-0.38, -0.13, 0.13, 0.38]) box(u, -0.43, 0.078, 0.10, 0.16, 0.68, '#DAB989');
    for (const u of [-0.25, 0, 0.25]) box(u, -0.367, 0.16, 0.035, 0.19, 0.56, '#5F5144');
    box(0, -0.477, 0.84, 0.045, 0.07, 0.16, '#BD9B6F');
    return;
  }

  if (role === 'market-storage' || role === 'stable-storage') {
    surface.prism(footprint, base, base + height * 0.14, '#A3855D');
    box(0, 0.19, 0.89, 0.58, 0.14, 0.63, '#A07C54');
    const storeOutline = [at(-0.49, -0.13), at(0.49, -0.13), at(0.49, 0.49), at(-0.49, 0.49)];
    gable(surface, plotFor(storeOutline, plan.facing), base + height * 0.63, base + height * 0.93, '#8B6B50');
    for (const u of [-0.28, 0.0, 0.28]) {
      box(u, -0.30, 0.21, 0.28, 0.14, u ? 0.32 : 0.43, role === 'stable-storage' ? '#D1AD64' : '#9B6A43');
      box(u, -0.30, 0.23, 0.07, 0.14, u ? 0.33 : 0.44, '#6C5038');
    }
    return;
  }

  if (kind === 'market') {
    const eaves = base + height * 0.62;
    surface.prism(footprint, base, base + 0.13, '#AD8F61');
    for (const u of [-0.44, 0.44]) for (const v of [-0.40, 0.40]) box(u, v, 0.064, 0.071, 0.02, 0.64, '#6F4A35');
    for (const u of [-0.32, 0, 0.32]) {
      box(u, 0.16, 0.26, 0.41, 0.05, 0.32, '#896648');
      box(u, 0.16, 0.22, 0.34, 0.31, 0.38, u ? '#D0A467' : '#829064');
    }
    const awnings = ['#9C5340', '#447C79', '#A58343', '#785B6D'];
    const awning = awnings[(trim + positionInQuarter) % awnings.length];
    gable(surface, plot, eaves, base + height, awning, '#EDCEA2');
    return;
  }

  if (positionInQuarter % 3 === 1 && (kind === 'works' || kind === 'forge' || kind === 'workshop')) {
    surface.prism(footprint, base, base + height * 0.14, '#907452');
    const storeOutline = [at(-0.49, 0.01), at(0.49, 0.01), at(0.49, 0.49), at(-0.49, 0.49)];
    const store = plotFor(storeOutline, plan.facing);
    box(0.0, 0.39, 0.96, 0.20, 0.08, 0.65, '#916F48');
    for (const u of [-0.42, 0.42]) box(u, 0.03, 0.11, 0.09, 0.08, 0.66, '#73543D');
    gable(surface, store, base + height * 0.65, base + height * 0.91, kind === 'forge' ? '#665D57' : '#887249');
    for (const u of [-0.33, 0, 0.33]) {
      box(u, -0.22, 0.20, 0.38, 0.14, 0.34 + (u === 0 ? 0.12 : 0), kind === 'forge' ? '#65574B' : '#B68E5A');
      box(u, -0.22, 0.21, 0.11, 0.20, 0.37 + (u === 0 ? 0.12 : 0), '#604A34');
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
    gable(surface, plotFor(shelter, plan.facing), base + height * 0.65, base + height * 0.97, '#AC8452');
    return;
  }

  if (role === 'stable-barn') {
    surface.prism(footprint, base, base + height * 0.68, '#B5966B');
    gable(surface, longRoof, base + height * 0.68, base + height, '#8E6B44');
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
    gable(surface, plotFor(upperRoof, plan.facing), base + height * 0.79, base + height, '#99513E');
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

  const eaves = kind === 'forge' ? 0.57 : kind === 'stables' ? 0.57 : 0.71;
  const shade = kind === 'forge' ? stone : wall;
  surface.prism(footprint, base, base + height * eaves, tint(shade, 0.90 + trim % 3 * 0.05));
  const roofShade = kind === 'stables' ? '#9B7949' : kind === 'barracks' ? '#89594F'
    : kind === 'workshop' ? '#5D756F' : kind === 'forge' ? '#5C5452' : roof;
  const peak = kind === 'forge' ? 0.85 : kind === 'stables' ? 0.83 : 1;
  gable(surface, plot, base + height * eaves, base + height * peak, roofShade);
  if (kind === 'stables' || kind === 'barracks') {
    for (const u of [-0.31, 0, 0.31]) {
      box(u, -0.494, kind === 'stables' ? 0.19 : 0.14, 0.014, 0.02, eaves * 0.73, '#69543F');
      box(u, -0.486, 0.24, 0.027, eaves * 0.78, eaves * 0.89, '#BEA173');
    }
    if (kind === 'stables') {
      surface.ribbon([at(-0.47, 0), at(0.47, 0)], low * 0.075, base + height * 0.84, '#CEAA69');
      for (const u of [-0.45, -0.16, 0.16, 0.45]) box(u, -0.487, 0.048, 0.026, 0.04, 0.56, '#805A35');
    } else {
      for (const u of [-0.43, 0.43]) {
        box(u, -0.489, 0.105, 0.016, 0.39, 0.71, '#A46745');
        box(u, -0.483, 0.11, 0.018, 0.37, 0.41, '#DFC099');
      }
    }
  } else if (kind === 'workshop') {
    box(0, -0.494, 0.45, 0.015, 0.02, 0.54, '#4A4033');
    for (const u of [-0.26, 0, 0.26]) box(u, -0.488, 0.04, 0.022, 0.02, 0.56, '#986E42');
    surface.ribbon([at(-0.48, 0.17), at(0.48, 0.17)], low * 0.055, base + height * 0.91, '#D7BC89');
  } else {
    box(0.12, -0.494, kind === 'works' ? 0.31 : 0.17, 0.014, 0.015, eaves * 0.64, '#624D3D');
    if (kind === 'forge') {
      chimney(-0.27, 0.18, 0.65, 1, '#9C7762');
      box(-0.27, 0.18, 0.22, 0.22, 0.90, 0.94, '#AB8870');
    }
    if (kind === 'works') {
      chimney(0.30, 0.15, 0.57, 0.99, '#BB9759');
      for (const u of [-0.33, -0.18, 0.40]) box(u, -0.485, 0.11, 0.026, 0.04, 0.23, '#97724E');
    }
  }
}

function pavedYard(terrain: Surface, ring: readonly Point[], facing: Point, height: number, shade: string) {
  const plot = plotFor(ring, facing);
  const columns = Math.max(1, Math.ceil(plot.width / 0.92));
  const rows = Math.max(1, Math.ceil(plot.depth / 0.88));
  for (let column = 0; column < columns; column += 1) {
    for (let row = 0; row < rows; row += 1) {
      const x = column / columns - 0.5;
      const y = row / rows - 0.5;
      const endX = (column + 1) / columns - 0.5;
      const endY = (row + 1) / rows - 0.5;
      const tone = 0.98 + (row * 3 + column * 7) % 5 * 0.009;
      terrain.quad(plot.vertex(x, y, height), plot.vertex(endX, y, height),
        plot.vertex(endX, endY, height), plot.vertex(x, endY, height), tint(shade, tone));
    }
  }
}

export function drawSettlement(surface: Surface, terrain: Surface, plan: SettlementPlan, heightAt: (point: Point) => number) {
  const { citadel, buildings, districts, lanes, court, profile } = plan;
  const { floor, stone, keep } = masonry[profile];
  pavedYard(terrain, court, plan.facing, 0.073, floor);
  terrain.ribbon([...court, court[0]], 0.28, 0.076, floor, true);
  const positionInQuarter = new Map<string, number>();
  const wardPaving = { works: '#A38E73', forge: '#9B8B77', barracks: '#A9987A', stables: '#B3A176',
    workshop: '#A29B82', walls: '#AB9978' };
  for (const neighborhood of plan.neighborhoods ?? []) {
    const plaza = neighborhood.style === 'shops' ? '#BD9E7A' : neighborhood.style === 'terraces' ? '#A79C83' : '#AF9B7B';
    pavedYard(terrain, neighborhood.outline, plan.facing, 0.0735, plaza);
    pavedYard(terrain, neighborhood.yard, plan.facing, 0.077, floor);
    terrain.ribbon([...neighborhood.yard, neighborhood.yard[0]], 0.11, 0.080, '#9C8467');
    neighborhood.buildingIds.forEach((id, index) => positionInQuarter.set(id, index));
  }
  for (const district of districts) {
    pavedYard(terrain, district.outline, plan.facing, 0.075, wardPaving[district.kind]);
    if (district.yard?.length) {
      pavedYard(terrain, district.yard, plan.facing, 0.080, floor);
      terrain.ribbon([...district.yard, district.yard[0]], 0.12, 0.084, '#AA9776');
    }
    for (const paddock of district.paddocks ?? []) {
      pavedYard(terrain, paddock, plan.facing, 0.084, '#9A8C60');
      const pen = plotFor(paddock, plan.facing);
      for (const side of [-0.20, 0.20]) {
        terrain.ribbon([pen.at(side, -0.38), pen.at(side, 0.38)], Math.min(0.30, pen.width * 0.16), 0.087, '#B2A072');
      }
    }
    district.buildingIds?.forEach((id, index) => positionInQuarter.set(id, index));
  }
  for (const market of plan.markets ?? []) {
    pavedYard(terrain, market.outline, plan.facing, 0.076, '#B89F75');
    if (market.yard?.length) {
      pavedYard(terrain, market.yard, plan.facing, 0.080, '#C7AB80');
      terrain.ribbon([...market.yard, market.yard[0]], 0.11, 0.084, '#9E805F');
    }
    for (const section of market.sections ?? []) {
      terrain.ribbon([...section, section[0]], 0.10, 0.083, '#8D775C');
    }
    market.buildingIds?.forEach((id, index) => positionInQuarter.set(id, index));
  }
  const entrances = plan.siege?.entries.filter(({ kind }) => kind === 'gate').map((entry) => ({
    centerline: [...entry.approach, entry.outside, entry.position, entry.inside], width: entry.openingWidth * 0.79,
  })) ?? [];
  for (const lane of [...lanes, ...entrances]) {
    for (let index = 1; index < lane.centerline.length; index += 1) {
      const start = lane.centerline[index - 1];
      const end = lane.centerline[index];
      const length = distance(start, end);
      const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
      const portions = Math.max(1, Math.ceil(length / 0.7));
      const tiles = Array.from({ length: portions + 1 }, (_, step) => offset(start, length * (step / portions), 0, angle));
      terrain.ribbon(tiles, lane.width, 0.081, '#A78F6A');
      terrain.ribbon(tiles, lane.width * 0.89, 0.089, '#C7B38F');
      for (const point of [start, end]) terrain.disc(point, lane.width * 0.445, 0.089, '#C7B38F', 8);
      for (let d = 0.44; d < length - 0.24; d += 0.76) {
        const stoneCenter = offset(start, d, (Math.floor(d / 0.76) % 2 ? 1 : -1) * lane.width * 0.22, angle);
        terrain.box(stoneCenter, 0.58, lane.width * 0.44, 0.090, 0.096, '#BDAB8C', angle);
      }
    }
  }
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
  for (const building of buildings) architecture(surface, building, plan, heightAt, positionInQuarter.get(building.id));
}
