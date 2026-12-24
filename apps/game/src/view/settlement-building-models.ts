import type { atlas, DistrictType, Point } from '@crownmere/simulation';
import { distance, offset, tint, type Surface } from './geometry';
import { imperialFortification } from './settlement-fortification-models';
import { isTrainingWard, trainingWardColors } from './settlement-wards';

export function farmhouse(surface: Surface, center: Point, width: number, depth: number, height: number, angle: number, roof: string, bottom = 0.10, shadow = true) {
  if (shadow) surface.disc(offset(center, 0.45, 0.35, angle), width * 0.82, bottom - 0.025, '#727C4F', 7, 0.69);
  surface.box(center, width, depth, bottom, height, '#D8C197', angle);
  const a = offset(center, -width * 0.55, -depth * 0.57, angle);
  const b = offset(center, width * 0.55, -depth * 0.57, angle);
  const c = offset(center, width * 0.55, depth * 0.57, angle);
  const d = offset(center, -width * 0.55, depth * 0.57, angle);
  const tipA = offset(center, -width * 0.55, 0, angle);
  const tipB = offset(center, width * 0.55, 0.04, angle);
  const tip = height + depth * 0.37;
  surface.quad([a[0], a[1], height], [b[0], b[1], height], [tipB[0], tipB[1], tip], [tipA[0], tipA[1], tip], tint(roof, 1.08));
  surface.quad([d[0], d[1], height], [c[0], c[1], height], [tipB[0], tipB[1], tip], [tipA[0], tipA[1], tip], roof);
  surface.triangle([b[0], b[1], height], [c[0], c[1], height], [tipB[0], tipB[1], tip], tint(roof, 0.76));
  surface.triangle([a[0], a[1], height], [d[0], d[1], height], [tipA[0], tipA[1], tip], tint(roof, 0.88));
  if (width > 1.8) {
    const flue = offset(center, width * 0.3, depth * 0.19, angle);
    surface.box(flue, 0.32, 0.32, height, tip + 0.26, '#9E7C64', angle);
    surface.box(flue, 0.4, 0.4, tip + 0.26, tip + 0.39, '#745748', angle);
    for (const sign of [-1, 1]) {
      const window = offset(center, width * 0.27, sign * depth * 0.504, angle);
      surface.box(window, width * 0.14, 0.06, height * 0.41, height * 0.72, '#50412F', angle);
    }
  }
  surface.box(offset(center, -width * 0.16, depth * 0.501, angle), width * 0.26, 0.13, bottom, height * 0.71, '#64523E', angle);
}

function stripedTent(surface: Surface, center: Point, width: number, depth: number, angle: number, roof: string, fabric: string) {
  const eaves = 1.48;
  const ridge = 2.45;
  const point = (x: number, y: number, height: number) => {
    const [px, py] = offset(center, x, y, angle);
    return [px, py, height] as const;
  };
  for (const x of [-width * 0.43, width * 0.43]) for (const y of [-depth * 0.42, depth * 0.42]) {
    surface.box(offset(center, x, y, angle), 0.16, 0.16, 0.08, eaves, '#805F42', angle);
  }
  surface.box(center, width * 0.75, depth * 0.44, 0.08, 0.65, '#A97E54', angle);
  for (let stripe = 0; stripe < 7; stripe++) {
    const left = width * (stripe / 7 - 0.5);
    const right = left + width / 7;
    const shade = stripe % 2 ? fabric : roof;
    surface.quad(point(left, -depth / 2, eaves), point(right, -depth / 2, eaves), point(right, 0, ridge), point(left, 0, ridge), tint(shade, 1.06));
    surface.quad(point(left, depth / 2, eaves), point(right, depth / 2, eaves), point(right, 0, ridge), point(left, 0, ridge), shade);
  }
  for (const side of [-1, 1]) {
    const edge = side * width / 2;
    surface.triangle(point(edge, -depth / 2, eaves), point(edge, depth / 2, eaves), point(edge, 0, ridge), tint(roof, 0.83));
  }
}

export function settlementScene(surface: Surface, kind: (typeof atlas.provinces)[number]['type'], gate: Point, angle: number, inside: number) {
  const at = (x: number, depth: number) => offset(gate, x, depth * inside, angle);
  if (kind === 'capital') {
    farmhouse(surface, at(-1.35, 6.45), 5.7, 3.25, 3.85, angle, '#984F37');
    farmhouse(surface, at(3.35, 6.8), 2.35, 2.65, 1.85, angle, '#6F6860');
    surface.box(at(0, 3.95), 3.8, 1.4, 0.075, 0.12, '#AF8A5E', angle);
  } else if (kind === 'marketTown') {
    surface.disc(at(0, 4.85), 2.66, 0.091, '#D7C197', 12);
    stripedTent(surface, at(-2.95, 6.35), 3.7, 3.3, angle, '#9E503D', '#F3D9AB');
    stripedTent(surface, at(2.85, 6.65), 2.8, 2.65, angle, '#4D7976', '#EBD19D');
    for (const x of [3.65, 4.24]) surface.box(at(x, 4.7), 0.43, 0.45, 0.08, 0.52, '#946D45', angle);
  } else if (kind === 'hamlet') {
    farmhouse(surface, at(-2.28, 6.65), 4.8, 2.6, 1.45, angle, '#A27C43');
    surface.tower(at(2.45, 6.15), 0.08, 1.72, 1.06, 0.18, '#C7A457', 7);
    surface.tower(at(4.05, 7.47), 0.08, 1.43, 0.85, 0.15, '#E0B967', 7);
    surface.box(at(3.42, 4.75), 1.47, 0.65, 0.07, 0.12, '#D6B887', angle);
  } else {
    surface.box(at(0.25, 5.25), 3.65, 1.5, 0.07, 0.13, '#B79767', angle);
    farmhouse(surface, at(-3.2, 6.15), 2.53, 2.5, 1.95, angle, '#A86847');
    farmhouse(surface, at(3.25, 6.45), 2.4, 2.35, 1.95, angle, '#B37650');
    farmhouse(surface, at(0.3, 7.6), 2.45, 1.9, 1.8, angle, '#AF7049');
  }
}

export function dockScene(surface: Surface, gate: Point, dock: Point, detailed = false, level = 1, landing?: Point) {
  const angle = Math.atan2(dock[1] - gate[1], dock[0] - gate[0]);
  const length = distance(gate, dock);
  // Follow the same beachhead as disembarking armies, even on a shallow coastline.
  const deck = landing ? distance(landing, dock) + 0.48 : length * 0.63;
  const approach = offset(dock, landing ? 0.48 - deck / 2 : -length * 0.27, 0, angle);
  const berth = offset(dock, -0.5, 1.5, angle);
  if (landing && distance(gate, landing) > 0.01) {
    surface.ribbon([gate, landing], 1.82, 0.060, '#A78A60');
    surface.ribbon([gate, landing], 1.38, 0.064, '#B89D70');
    for (let run = 3.2; run < deck - 0.65; run += 3.6) {
      for (const side of [-0.88, 0.88]) {
        surface.tower(offset(dock, -run, side, angle), 0.02, 0.58, 0.17, 0.14, '#73543A', 5);
      }
    }
  }
  surface.box(approach, deck, 1.9, 0.11, 0.21, '#9B6F48', angle);
  if (detailed) {
    const boards = Math.ceil(deck / 0.64);
    for (let index = 0; index < boards; index += 1) {
      const step = deck * ((index + 0.5) / boards - 0.5);
      surface.box(offset(approach, step, 0, angle), deck / boards - 0.023, 1.78, 0.208, 0.225,
        index % 3 ? '#B08758' : '#BB9061', angle);
    }
    surface.box(offset(berth, 0.38, 1.64, angle), 0.74, 0.72, 0.28, 1.02, '#96603C', angle);
    surface.tower(offset(berth, 0.47, 0.83, angle), 0.28, 0.84, 0.31, 0.29, '#775335', 7);
  }
  surface.box(berth, 2.3, 5.2, 0.13, 0.28, '#BE9260', angle);
  for (const step of [-2, -1, 0, 1, 2]) {
    surface.box(offset(berth, 0, step * 0.88, angle), 2.20, 0.07, 0.27, 0.295, '#9C744E', angle);
  }
  for (const index of [-2, 0, 2]) {
    const post = offset(dock, -1.0, index + 1.5, angle);
    surface.tower(post, 0.11, 1.02, 0.23, 0.21, '#795B40', 5);
  }
  for (let tier = 2; tier <= level; tier++) {
    const sign = tier === 2 ? -1 : 1;
    surface.box(offset(dock, -4.5, sign * 2.4, angle), 1.94, 5.3, 0.1, 0.3, '#A2734C', angle);
    surface.box(offset(dock, -2.7, sign * 5, angle), 5.4, 1.45, 0.1, 0.35, '#CB9F6A', angle);
    farmhouse(surface, offset(dock, -4.5, sign * 3.3, angle), 1.96, 2.34, 1.76, angle, '#406764');
  }
  const post = offset(dock, -0.85, 3.74, angle);
  surface.tower(post, 0.18, 1.92, 0.21, 0.14, '#6A4D36', 5);
  surface.tower(offset(post, 0.38, 0, angle), 1.26, 1.78, 0.29, 0.10, '#D7AC60', 6);
}

export function palaceScene(surface: Surface, gate: Point, angle: number, inside: number) {
  const at = (x: number, depth: number) => offset(gate, x, depth * inside, angle);
  const sandstone = imperialFortification.wall;
  const dressedStone = imperialFortification.crown;
  const granite = '#8C8274';
  const aperture = '#414140';
  const gilding = '#E9B763';
  const box = (x: number, depth: number, width: number, length: number, base: number, top: number, shade: string) => {
    surface.box(at(x, depth), width, length, base, top, shade, angle);
  };
  const terrace = (width: number, front: number, back: number, base: number, top: number, shade: string) => {
    const r = width / 2;
    const bevel = 1.85;
    const ring = [at(-r + bevel, front), at(r - bevel, front), at(r, front + bevel), at(r, back - bevel),
      at(r - bevel, back), at(-r + bevel, back), at(-r, back - bevel), at(-r, front + bevel)];
    surface.prism(ring, base, top, shade);
  };
  const roof = (x: number, depth: number, width: number, length: number, eaves: number, ridge: number) => {
    const corners = (w: number, d: number, height: number) => ([[-w, -d], [w, -d], [w, d], [-w, d]] as const)
      .map(([dx, dz]) => [...at(x + dx, depth + dz), height] as const);
    const lower = corners(width / 2, length / 2, eaves);
    const upper = corners(width * 0.31, length * 0.20, ridge);
    const copper = ['#BE573D', '#98462E', '#833F33', '#C86F47'];
    for (let side = 0; side < 4; side += 1) {
      const next = (side + 1) % 4;
      surface.quad(lower[side], lower[next], upper[next], upper[side], copper[side]);
    }
    box(x, depth, width * 0.63, length * 0.41, ridge - 0.07, ridge + 0.13, '#A65B39');
    box(x, depth, width * 0.63, 0.19, ridge + 0.13, ridge + 0.26, gilding);
    box(x, depth, width, length, eaves - 0.16, eaves + 0.02, gilding);
  };

  // The strategic model starts behind the rear wall of the nine-step battlefield court.
  terrace(28.3, 10.1, 34.8, 0.075, 1.65, granite);
  terrace(28.8, 10.2, 34.9, 1.52, 1.88, sandstone);
  terrace(22.0, 14.2, 33.25, 1.88, 3.22, '#B9A17F');
  terrace(22.35, 14.05, 33.42, 3.08, 3.40, dressedStone);
  for (let step = 0; step < 5; step += 1) {
    box(0, 9.35 + step * 0.56, 6.5 - step * 0.35, 0.6, 0.07, 0.36 + step * 0.39, sandstone);
  }
  box(0, 14.15, 3.25, 5.0, 1.88, 1.96, '#DBC698');

  for (const side of [-1, 1]) {
    box(side * 7.1, 11.55, 10.3, 1.35, 1.88, 5.05, sandstone);
    box(side * 7.1, 11.55, 10.45, 1.55, 4.74, 5.18, dressedStone);
    box(side * 12.2, 21.75, 1.45, 20.25, 1.88, 5.45, sandstone);
    box(side * 12.2, 21.75, 1.63, 20.4, 5.17, 5.59, dressedStone);
    for (const x of [3.2, 5.0, 6.8, 8.6, 10.4]) {
      box(side * x, 11.55, 0.84, 1.2, 5.16, 5.91, dressedStone);
      box(side * x, 10.85, 0.25, 0.12, 3.38, 4.20, aperture);
    }
    for (const depth of [15.3, 17.65, 20.0, 22.35, 24.7, 27.05, 29.4]) {
      box(side * 12.2, depth, 1.3, 1.05, 5.58, 6.32, dressedStone);
    }
    for (const depth of [11.85, 32.0]) {
      const center = at(side * 11.9, depth);
      const crown = depth < 20 ? 8.0 : 9.25;
      surface.tower(center, 0.095, 2.25, 2.76, 2.34, granite, 8);
      surface.tower(center, 2.25, crown, 2.24, 1.94, sandstone, 8);
      surface.tower(center, crown - 0.32, crown, 2.27, 2.49, dressedStone, 8);
      surface.tower(center, crown, crown + 0.48, 2.49, 2.49, '#A09177', 8);
      for (let tooth = 0; tooth < 8; tooth += 1) {
        const bearing = tooth * Math.PI / 4;
        const crenel = offset(center, Math.cos(bearing) * 2.12, Math.sin(bearing) * 2.12);
        surface.box(crenel, 0.74, 0.86, crown + 0.47, crown + 1.35, dressedStone, bearing);
      }
      box(side * 11.9, depth - 1.96, 0.32, 0.18, crown - 2.15, crown - 0.9, aperture);
    }
    box(side * 6.4, 24.4, 5.1, 12.0, 3.4, 7.8, sandstone);
    box(side * 6.4, 18.39, 3.75, 0.22, 6.65, 6.92, dressedStone);
    roof(side * 6.4, 24.4, 5.85, 12.8, 7.8, 9.95);
    for (const x of [5.1, 6.4, 7.7]) {
      for (const depth of [18.41, 30.39]) box(side * x, depth, 0.42, 0.14, 5.21, 6.48, aperture);
    }
    box(side * 3.75, 14.4, 0.26, 0.26, 1.92, 7.1, '#7F694B');
    box(side * 4.48, 14.4, 1.58, 0.16, 5.12, 6.78, '#A44439');
    box(side * 4.48, 14.29, 0.2, 0.12, 5.12, 6.78, gilding);
  }
  box(0, 33.0, 23.8, 1.43, 1.85, 6.08, sandstone);
  box(0, 33.0, 24.2, 1.66, 5.72, 6.23, dressedStone);
  for (const x of [-9, -6.75, -4.5, -2.25, 0, 2.25, 4.5, 6.75, 9]) {
    box(x, 33.0, 1.05, 1.29, 6.22, 7.05, dressedStone);
    box(x, 33.73, 0.38, 0.13, 4.06, 5.20, aperture);
  }

  box(0, 23.9, 12.35, 11.4, 3.40, 9.14, dressedStone);
  box(0, 23.9, 12.5, 11.56, 8.36, 8.67, '#C58D5B');
  box(0, 18.11, 3.3, 0.36, 3.4, 7.22, '#AB8C6C');
  box(0, 17.88, 2.25, 0.24, 3.43, 6.78, aperture);
  surface.tower(at(0, 17.73), 6.37, 7.24, 1.08, 0.15, '#CCAA71', 6);
  for (const x of [-4.6, -2.95, 2.95, 4.6]) {
    for (const depth of [18.07, 29.63]) box(x, depth, 0.53, 0.17, 5.55, 7.72, aperture);
    for (const depth of [17.97, 29.69]) box(x, depth, 0.7, 0.25, 5.45, 5.71, sandstone);
  }
  roof(0, 23.9, 13.42, 12.4, 9.14, 12.38);
  box(0, 24.5, 7.0, 5.25, 11.95, 15.13, dressedStone);
  for (const x of [-2.26, 0, 2.26]) {
    for (const depth of [21.86, 27.14]) box(x, depth, 0.62, 0.16, 12.76, 14.63, aperture);
  }
  roof(0, 24.5, 8.0, 6.13, 15.13, 17.44);
  surface.tower(at(0, 24.5), 17.62, 18.61, 0.48, 0.20, gilding, 6);
  surface.tower(at(0, 24.5), 18.61, 20.38, 0.32, 0, gilding, 6);
}

export function campaignKeep(surface: Surface, center: Point, angle: number, level: number) {
  const width = 2.92 + level * 0.41;
  const depth = 1.77 + level * 0.29;
  const top = 1.51 + level * 0.59;
  const base = level >= 4 ? 0.39 : 0.14;
  surface.box(center, width, depth, 0.067, base, '#918165', angle);
  farmhouse(surface, center, width * 0.86, depth * 0.85, top, angle, '#97553C', base, false);
  if (level < 3) return;
  surface.box(center, width * 0.89, depth * 0.87, top * 0.64, top * 0.69, '#C1A787', angle);
  for (const side of [-1, 1]) {
    const tower = offset(center, side * width * 0.36, depth * 0.34, angle);
    const radius = 0.30 + level * 0.064;
    surface.tower(tower, base, top * 0.98, radius, radius * 0.93, '#C1AA83', 6);
    surface.tower(tower, top * 0.98, top + 0.45 + level * 0.13, radius * 1.14, 0.025, '#A45D3D', 6);
  }
  for (const u of [-0.28, 0, 0.28]) {
    const window = offset(center, u * width, depth * 0.431, angle);
    surface.box(window, 0.23 + level * 0.031, 0.030, top * 0.73, top * 0.88, '#604D3C', angle);
  }
  if (level >= 5) {
    const ridge = top + depth * 0.85 * 0.37;
    const lantern = offset(center, -width * 0.16, 0.07, angle);
    const radius = 0.32 + level * 0.035;
    surface.tower(lantern, ridge - 0.49, ridge + 0.34, radius, radius * 0.86, '#C7AD85', 6);
    surface.tower(lantern, ridge + 0.32, ridge + 0.75, radius * 1.17, 0.034, '#AD673D', 6);
    surface.tower(lantern, ridge + 0.73, ridge + 0.90, 0.084, 0.025, '#E2B873', 5);
  }
}

export function campaignDistrict(surface: Surface, center: Point, angle: number, district: Exclude<DistrictType, 'walls'> | 'market' | 'unique',
  rank: number, available = 1) {
  const size = (0.88 + rank * 0.11) * available;
  const at = (x: number, depth: number) => offset(center, x * size, depth * size, angle);
  const training = isTrainingWard(district) ? trainingWardColors[district] : undefined;
  surface.box(center, 3.9 * size, 2.70 * size, 0.061, 0.096, training?.yard ?? (district === 'stables' ? '#AE975F' : '#B5A384'), angle);
  if (district === 'market') {
    stripedTent(surface, at(-0.88, 0.18), 1.64 * size, 1.48 * size, angle, '#AE6247', '#EDC79A');
    stripedTent(surface, at(0.94, 0.17), 1.59 * size, 1.46 * size, angle, '#578785', '#EBD19D');
  } else if (district === 'unique') {
    farmhouse(surface, at(-0.15, 0.0), 2.45 * size, 1.64 * size, 1.55 + rank * 0.23, angle, '#95563F');
    for (let i = 0; i < rank; i++) surface.tower(at(1.34, (i - 1) * 0.76), 0.10, 1.87 + rank * 0.19, 0.38 * size, 0.29, '#CA9D53', 6);
    surface.tower(at(-0.15, 0), 1.34, 2.9 + rank * 0.25, 0.43 * size, 0.02, '#E7B655', 5);
  } else if (district === 'works') {
    farmhouse(surface, at(-0.62, 0.10), 1.82 * size, 1.56 * size, 1.47, angle, '#98713F');
    for (const y of [-0.56, 0.60]) surface.tower(at(1.02, y), 0.11, 1.56 + rank * 0.18, 0.43 * size, 0.14, '#C7A064', 6);
  } else if (training) {
    farmhouse(surface, at(-0.83, 0.18), 1.59 * size, 1.75 * size, 1.43 + rank * 0.19, angle, training.roof);
    if (district === 'barracks') {
      surface.box(at(0.84, 0.67), 1.38 * size, 0.21 * size, 0.10, 0.43, '#7F694C', angle);
      for (const x of rank > 1 ? [0.33, 0.84, 1.35] : [0.52, 1.16]) {
        surface.box(at(x, 0.57), 0.38 * size, 0.14 * size, 0.32, 0.89, training.trim, angle);
        surface.box(at(x, 0.48), 0.14 * size, 0.08 * size, 0.51, 0.70, '#9C533E', angle);
      }
    } else if (district === 'sword-school') {
      surface.box(at(0.87, 0.02), 1.61 * size, 1.57 * size, 0.10, 0.26, '#8D694D', angle);
      surface.box(at(0.87, 0.02), 1.40 * size, 1.36 * size, 0.26, 0.275, training.trim, angle);
      for (const x of [0.53, 1.21]) {
        surface.tower(at(x, 0.11), 0.27, 0.77, 0.10 * size, 0.09 * size, '#8D694D', 4);
        surface.tower(at(x, 0.11), 0.71, 0.98, 0.23 * size, 0.19 * size, '#BA8B54', 5);
      }
    } else {
      surface.box(at(0.86, 0.54), 1.40 * size, 0.25 * size, 0.10, 0.53, '#82684E', angle);
      for (const x of rank > 1 ? [0.34, 0.68, 1.02, 1.36] : [0.44, 0.85, 1.26]) {
        surface.tower(at(x, 0.44), 0.11, 0.97, 0.043 * size, 0.031 * size, '#977854', 4);
        surface.tower(at(x, 0.44), 0.97, 1.20, 0.09 * size, 0.008, training.trim, 4);
      }
    }
  } else if (district === 'forge') {
    farmhouse(surface, at(-0.37, 0.05), 2.45 * size, 1.76 * size, 1.65 + rank * 0.15, angle, '#615B61');
    surface.tower(at(0.52, -0.36), 0.12, 2.56 + rank * 0.23, 0.29 * size, 0.21, '#76695D', 5);
    surface.disc(at(0.52, -0.36), 0.13, 2.566 + rank * 0.23, '#453B34', 5);
  } else if (district === 'stables') {
    farmhouse(surface, at(-0.84, 0.18), 1.88 * size, 2.14 * size, 1.56 + rank * 0.16, angle, '#AA844E');
    const pen = at(0.99, 0.26);
    surface.box(pen, 1.48 * size, 1.59 * size, 0.10, 0.13, '#927C4F', angle);
    for (const y of [-0.43, 0.93]) surface.box(at(0.99, y), 1.45 * size, 0.14, 0.20, 0.55, '#876346', angle);
    surface.box(at(1.59, 0.25), 0.13, 1.43 * size, 0.22, 0.55, '#866347', angle);
  } else {
    farmhouse(surface, at(-0.65, 0.08), 2.15 * size, 1.86 * size, 1.68 + rank * 0.18, angle, '#56817E');
    for (const y of [-0.52, 0.13, 0.71]) surface.box(at(1.14, y), 0.80 * size, 0.41, 0.10, 0.57, '#8C633B', angle);
  }
}
