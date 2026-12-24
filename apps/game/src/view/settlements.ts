import { atlas, landCost, provinceSpecialty, settlementLaneAt, settlementObstructs, type Point, type SettlementPlan } from '@crownmere/simulation';
import { Surface, distance, offset, rng, tint } from './geometry';
import { drawBeetle, isTrainingWard, trainingWardColors, type WardIndustry, type WardPlot } from './settlement-wards';
import { orchardEdge, yardDetails } from './settlement-courtyards';
import { settlementPaving } from './settlement-paving';
import { drawWardBuilding, frontage, masonry, plotFor, uniqueIndustries, type WardStyle } from './settlement-ward-buildings';

type Plot = WardPlot;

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
  const plot = plotFor(yard, frontage(yard, plan.facing));
  const { at, width, depth, angle } = plot;
  yardDetails(terrain, plot, purpose);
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

  const plot = plotFor(yard, frontage(yard, plan.facing));
  const { at, width, depth, angle, vertex } = plot;
  yardDetails(terrain, plot, style);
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
      if (count === 0 && [offset(trunk, -0.67, -dir * 0.50, angle), offset(trunk, 0.66, -dir * 0.50, angle),
        offset(trunk, 0, -dir * 0.50, angle)].every(clear)) {
        orchardEdge(terrain, trunk, angle, dir, i % 2 === 0);
      }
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
      yardDetails(terrain, yard, district.kind);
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
    if (yard) {
      markQuarter(terrain, yard, '#5F8E83', marketRank);
      yardDetails(terrain, yard, 'market');
    }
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
    drawWardBuilding(surface, building, plan, heightAt, quarter.get(building.id));
  }
}
