import type { Point, ProvinceCommodity } from '@crownmere/simulation';
import { Surface, offset, tint } from './geometry';

export interface WardPlot {
  width: number;
  depth: number;
  center: Point;
  angle: number;
  at(x: number, y: number): Point;
  vertex(x: number, y: number, height: number): readonly [number, number, number];
}

export const trainingWardColors = {
  barracks: { roof: '#748C70', yard: '#A8A17B', trim: '#E4CC9A' },
  'sword-school': { roof: '#A45D46', yard: '#B69D80', trim: '#E3B37F' },
  'spear-school': { roof: '#5E787C', yard: '#A2A297', trim: '#C6D0BA' },
} as const;

export type TrainingWard = keyof typeof trainingWardColors;
export type WardIndustry = ProvinceCommodity | 'forge' | 'workshop' | TrainingWard | 'shipyard' | 'saltworks';

export function isTrainingWard(kind: string): kind is TrainingWard {
  return kind === 'barracks' || kind === 'sword-school' || kind === 'spear-school';
}

const timber = '#806049';
const clay = '#B79260';
const brass = '#D5A76A';
const soot = '#554D44';

function workshop(surface: Surface, plot: WardPlot, base: number, height: number) {
  const { at, width, depth, angle } = plot;
  const box = (u: number, v: number, w: number, d: number, floor: number, top: number, shade: string) => {
    surface.box(at(u, v), width * w, depth * d, base + floor * height, base + top * height, shade, angle);
  };
  const vertex = (u: number, v: number, h: number) => plot.vertex(u, v, base + h * height);
  const tube = (u: number, v: number, bottom: number, top: number, radius: number, rim: number, color: string) => {
    const span = Math.min(width, depth);
    surface.tower(at(u, v), base + bottom * height, base + top * height, radius * span, rim * span, color, 7);
  };
  const roof = (x: number, y: number, halfX: number, halfY: number, eaves: number, peak: number, cover: string) => {
    const left = x - halfX;
    const right = x + halfX;
    const fore = y - halfY;
    const rear = y + halfY;
    surface.quad(vertex(left, fore, eaves), vertex(right, fore, eaves), vertex(right, y, peak), vertex(left, y, peak), cover);
    surface.quad(vertex(left, rear, eaves), vertex(right, rear, eaves), vertex(right, y, peak), vertex(left, y, peak), tint(cover, 1.14));
    surface.triangle(vertex(left, fore, eaves), vertex(left, rear, eaves), vertex(left, y, peak), tint(cover, 0.75));
    surface.triangle(vertex(right, fore, eaves), vertex(right, rear, eaves), vertex(right, y, peak), tint(cover, 0.86));
  };
  const shelter = (x: number, y: number, w: number, d: number, eaves: number, shade: string) => {
    const halfX = w / 2;
    const halfY = d / 2;
    for (const side of [-1, 1]) for (const front of [-1, 1]) {
      box(x + side * halfX * 0.86, y + front * halfY * 0.84, 0.06, 0.08, 0.04, eaves, timber);
    }
    roof(x, y, halfX, halfY, eaves, eaves + 0.23, shade);
  };
  const pennant = (x: number, y: number, height: number, shade: string) => {
    tube(x, y, height - 0.2, height + 0.28, 0.019, 0.014, '#957355');
    surface.quad(vertex(x, y, height + 0.24), vertex(x + 0.25, y, height + 0.21),
      vertex(x + 0.18, y, height + 0.08), vertex(x, y, height + 0.07), shade);
  };
  return { box, vertex, tube, roof, shelter, pennant };
}

export function drawIndustry(surface: Surface, plot: WardPlot, base: number, height: number, industry: WardIndustry, index: number, rank: number) {
  const { box, vertex, tube, roof, shelter, pennant } = workshop(surface, plot, base, height);
  const anchor = index === 0;
  const open = index % 3 === 1;
  box(0, 0, 0.99, 0.99, 0, 0.065, industry === 'stone' ? '#9D9584' : '#9A7956');

  if (isTrainingWard(industry)) {
    drawTrainingWard(surface, plot, base, height, industry, index, rank);
    return;
  }

  if (industry === 'saltworks') {
    if (anchor) {
      shelter(-0.02, 0.23, 0.94, 0.54, 0.75, '#76959A');
      box(0.01, 0.40, 0.78, 0.087, 0.11, 0.68, '#BAC4B1');
      for (const x of [-0.29, -0.02, 0.26]) tube(x, -0.3, 0.07, 0.24, 0.128, 0.031, '#D7D0AD');
    } else for (const v of [-0.26, 0.25]) {
      box(0, v, 0.87, 0.43, 0.07, 0.16, '#A9A28C');
      box(0, v, 0.76, 0.33, 0.153, 0.174, rank >= 2 ? '#CDD3B8' : '#98B5AB');
      box(v * 0.44, v - 0.07, 0.26, 0.10, 0.174, 0.194, '#E2D9B6');
    }
    return;
  }

  if (industry === 'shipyard') {
    if (open || anchor) {
      for (const y of [-0.26, 0.14]) box(0, y, 0.80, 0.11, 0.06, 0.30, '#75583D');
      box(0, 0, 0.10, 0.84, 0.29, 0.35, '#9C7047');
      for (const y of [-0.28, -0.10, 0.10, 0.28]) {
        const w = 0.42 - Math.abs(y) * 0.8;
        for (const side of [-1, 1]) surface.quad(vertex(0, y, 0.34), vertex(side * w, y, 0.63),
          vertex(side * w, y - 0.057, 0.66), vertex(0, y - 0.055, 0.35), '#C69761');
      }
      for (const side of [-1, 1]) surface.quad(vertex(0, -0.47, 0.57), vertex(side * 0.36, -0.21, 0.68),
        vertex(side * 0.34, 0.24, 0.67), vertex(0, 0.43, 0.54), tint('#A97C52', side < 0 ? 0.87 : 1.07));
      if (anchor && rank > 1) pennant(-0.22, 0.30, 0.73, '#688D8D');
    } else {
      shelter(0, 0.19, 0.93, 0.63, 0.78, '#728984');
      for (const x of [-0.27, 0.08, 0.28]) box(x, -0.21, 0.17, 0.44, 0.07, 0.21, '#A6774C');
    }
    return;
  }

  if (industry === 'food') {
    if (anchor) {
      tube(0, 0.12, 0.06, 0.90, 0.35, 0.252, '#D7C39B');
      tube(0, 0.12, 0.84, 0.99, 0.31, 0.31, '#B89A69');
      tube(0, 0.12, 0.98, 1.33, 0.34, 0.06, '#88724D');
      box(0, -0.173, 0.16, 0.032, 0.065, 0.49, '#685241');
      box(0, -0.27, 0.17, 0.20, 0.84, 0.99, clay);
      const span = Math.min(plot.width, plot.depth, height * 1.12);
      const x = span * (rank === 1 ? 0.73 : 0.88) / plot.width;
      const z = span * (rank === 1 ? 0.70 : 0.85) / height;
      const rotor = (along: number, side: number, a: number) => vertex(
        (along * Math.cos(a) + side * Math.sin(a)) * x, -0.38, 0.91 + (along * Math.sin(a) - side * Math.cos(a)) * z,
      );
      for (let arm = 0; arm < 4; arm++) {
        const theta = Math.PI * (arm / 2 + 0.17);
        surface.quad(rotor(0, -0.035, theta), rotor(0.98, -0.035, theta), rotor(0.98, 0.03, theta), rotor(0, 0.03, theta), timber);
        surface.quad(rotor(0.35, 0.03, theta), rotor(0.94, 0.03, theta), rotor(0.89, 0.25, theta), rotor(0.53, 0.21, theta), '#ECDDAD');
      }
      return;
    }
    if (open) {
      for (const u of [-0.225, 0.22]) {
        tube(u, 0.09, 0.06, 0.59, 0.22, 0.18, '#C1A16B');
        tube(u, 0.09, 0.59, 0.88, 0.215, 0.019, '#7F794F');
        box(u, -0.28, 0.24, 0.16, 0.06, 0.22, '#D9B877');
      }
      return;
    }
    box(0, 0.08, 0.82, 0.64, 0.19, 0.77, '#BEA16F');
    for (const u of [-0.34, 0.0, 0.34]) box(u, -0.23, 0.059, 0.086, 0.06, 0.77, timber);
    box(0, -0.25, 0.77, 0.09, 0.20, 0.26, '#9A784F');
    box(0.04, -0.252, 0.22, 0.020, 0.35, 0.65, '#69533D');
    roof(0, 0.08, 0.48, 0.39, 0.75, 1.01, '#858555');
    return;
  }

  if (industry === 'timber' || industry === 'workshop') {
    const mill = industry === 'timber';
    const shade = mill ? '#8E784F' : '#658382';
    if (!open || anchor) {
      shelter(-0.02, 0.17, 0.94, 0.65, anchor ? 0.83 : 0.68, shade);
      box(0, 0.421, 0.79, 0.095, 0.10, 0.65, '#AF8A59');
      box(-0.12, 0.11, 0.55, 0.23, 0.18, 0.31, '#76593E');
    }
    const y = open ? 0.19 : -0.21;
    if (mill) {
      for (const u of [-0.31, -0.112, 0.084, 0.29]) {
        box(u, y, 0.14, 0.55, 0.08, 0.21, '#8B643C');
        box(u, y - 0.273, 0.12, 0.014, 0.10, 0.198, '#CCA774');
      }
      if (anchor) {
        box(0.13, -0.16, 0.30, 0.48, 0.11, 0.32, '#6F573E');
        surface.triangle(vertex(0.13, -0.35, 0.31), vertex(0.13, 0.24, 0.31), vertex(0.13, -0.05, 0.54), '#B9B5A3');
      }
    } else if (anchor || open) {
      box(0, y, 0.69, 0.18, 0.17, 0.30, '#926B44');
      box(0.04, y + 0.078, 0.11, 0.56, 0.26, 0.40, '#B9976B');
      surface.triangle(vertex(-0.36, y, 0.44), vertex(0.36, y, 0.44), vertex(0.04, y - 0.26, 0.47), brass);
      for (const side of [-1, 1]) tube(side * 0.27, y + 0.23, 0.06, 0.22, 0.114, 0.098, '#71624B');
    } else {
      for (const u of [-0.28, 0.045, 0.28]) box(u, y, 0.17, 0.42, 0.07, 0.17, '#927052');
    }
    if (rank > 1 && anchor) pennant(-0.26, 0.29, 0.86, mill ? '#6A784B' : '#5D8F87');
    return;
  }

  if (industry === 'stone') {
    if (anchor) {
      shelter(0, 0.21, 0.9, 0.56, 0.77, '#86867D');
      box(-0.16, 0.31, 0.50, 0.23, 0.09, 0.42, '#AFA58E');
      box(0.25, -0.21, 0.076, 0.080, 0.06, 0.98, timber);
      box(-0.058, -0.21, 0.68, 0.09, 0.88, 0.97, '#99704C');
      box(-0.31, -0.22, 0.024, 0.026, 0.38, 0.88, '#6F6152');
      box(-0.31, -0.22, 0.26, 0.26, 0.20, 0.39, '#D4C5A7');
    } else {
      for (const u of [-0.28, 0.07, 0.30]) for (const v of [-0.27, 0.05, 0.36]) {
        box(u, v, u > 0.2 ? 0.17 : 0.28, 0.25, 0.08, 0.20 + (rank + (v > 0 ? 1 : 0)) * 0.047, '#B9B19F');
      }
      box(-0.27, 0.30, 0.24, 0.20, 0.30, 0.40, '#D0C6AF');
    }
    return;
  }

  if (industry === 'iron' || industry === 'forge') {
    const metal = industry === 'iron';
    if (anchor || open) {
      const u = anchor && metal ? 0.10 : -0.25;
      const v = 0.21;
      const top = anchor ? 1.29 : 0.75;
      tube(u, v, 0.05, 0.52, anchor ? 0.34 : 0.19, 0.22, '#897164');
      tube(u, v, 0.48, top, 0.19, 0.13, '#755549');
      tube(u, v, top - 0.06, top + 0.04, 0.15, 0.15, '#564438');
      tube(u, v, top + 0.041, top + 0.046, 0.082, 0.082, '#342B27');
      box(u, v - 0.258, 0.225, 0.105, 0.08, 0.35, '#504038');
      box(u, v - 0.321, 0.15, 0.02, 0.13, 0.26, '#D37141');
      box(u, v - 0.336, 0.075, 0.026, 0.15, 0.245, '#F1B95D');
      if (rank >= 2 && anchor) {
        tube(u - 0.05, v + 0.035, top + 0.13, top + 0.38, 0.12, 0.05, '#8D7766');
        tube(u - 0.10, v + 0.05, top + 0.36, top + 0.60, 0.15, 0.07, '#A38B72');
      }
    }
    if (anchor && !metal || !anchor && !open) {
      shelter(0.11, 0.20, 0.76, 0.58, anchor ? 0.81 : 0.69, '#625957');
      box(0.16, 0.392, 0.67, 0.10, 0.11, 0.64, '#816B57');
    }
    if (metal) for (const u of [-0.32, 0.01, 0.30]) box(u, -0.35, 0.19, 0.16, 0.073, 0.21, soot);
    else {
      box(0.215, -0.27, 0.33, 0.18, 0.06, 0.19, timber);
      box(0.215, -0.27, 0.23, 0.11, 0.19, 0.38, '#675B52');
      box(0.215, -0.27, 0.37, 0.14, 0.35, 0.42, '#9B9182');
      box(-0.24, -0.32, 0.17, 0.20, 0.08, 0.17, '#4D453E');
    }
    return;
  }

}

function drawTrainingWard(surface: Surface, plot: WardPlot, base: number, height: number, kind: TrainingWard, index: number, rank: number) {
  const { box, vertex, tube, roof, shelter, pennant } = workshop(surface, plot, base, height);
  const { roof: shade, yard, trim } = trainingWardColors[kind];
  const hall = index % 3 === 0;
  if (kind === 'barracks') {
    if (hall) {
      shelter(0, 0.24, 0.94, 0.48, 0.78, shade);
      box(0, 0.39, 0.83, 0.12, 0.07, 0.65, '#AA9B76');
    } else box(0, 0.42, 0.85, 0.104, 0.07, 0.44, '#827456');
    const targets = rank >= 2 ? [-0.31, 0, 0.31] : [-0.23, 0.23];
    for (const u of targets) {
      const y = hall ? -0.07 : 0.21;
      const front = (a: number, z: number) => vertex(u + a, y - 0.03, z);
      box(u, y, 0.04, 0.06, 0.08, 0.48, timber);
      surface.quad(front(-0.064, 0.29), front(0.064, 0.29), front(0.088, 0.47), front(-0.09, 0.47), '#D9B87F');
      surface.triangle(front(-0.09, 0.47), front(0.088, 0.47), front(0, 0.55), '#E7CA93');
      box(u, y - 0.042, 0.047, 0.018, 0.377, 0.456, '#AD6141');
      box(u, -0.36, 0.12, 0.04, 0.065, 0.078, trim);
    }
  } else if (kind === 'sword-school') {
    box(0, 0.04, 0.84, 0.83, 0.07, 0.17, '#B39970');
    if (hall) {
      shelter(0, 0.15, 0.96, 0.66, rank >= 2 ? 0.86 : 0.72, shade);
      box(0, 0.42, 0.77, 0.09, 0.19, 0.70, '#BB8F72');
      box(0, -0.21, 0.52, 0.12, 0.13, 0.22, '#D4B385');
    } else {
      box(0, 0.02, 0.76, 0.66, 0.17, 0.195, yard);
      for (const side of [-1, 1]) box(side * 0.35, 0.02, 0.056, 0.66, 0.18, 0.225, trim);
      for (const [u, y] of [[-0.18, -0.16], [0.20, 0.19]]) {
        tube(u, y, 0.195, 0.53, 0.027, 0.025, timber);
        tube(u, y, 0.51, 0.71, 0.11, 0.096, '#BD985A');
        box(u, y, 0.29, 0.045, 0.55, 0.60, '#8D6647');
      }
    }
  } else {
    if (hall) {
      roof(0, 0.27, 0.49, 0.21, 0.71, 0.95, shade);
      for (const u of [-0.41, -0.14, 0.14, 0.41]) box(u, 0.13, 0.055, 0.065, 0.07, 0.72, timber);
      box(0, 0.43, 0.88, 0.10, 0.08, 0.68, '#9C9584');
    }
    const poles = rank >= 2 ? [-0.29, -0.10, 0.10, 0.29] : [-0.24, 0, 0.24];
    box(0, -0.21, 0.81, 0.17, 0.072, 0.18, timber);
    box(0, -0.19, 0.82, 0.09, 0.37, 0.44, '#7F6951');
    for (const u of poles) {
      box(u, -0.235, 0.033, 0.041, 0.115, 0.66, '#AE8153');
      surface.triangle(vertex(u - 0.034, -0.252, 0.63), vertex(u + 0.034, -0.252, 0.63), vertex(u + 0.015, -0.268, 0.79), trim);
    }
  }
  if (hall && rank >= 2) pennant(-0.29, 0.26, 0.95, shade);
}

export function drawBeetle(surface: Surface, point: Point, size: number, angle: number, shell: string) {
  const at = (x: number, y: number) => offset(point, x * size, y * size, angle);
  const vertex = (x: number, y: number, high: number) => [...at(x, y), 0.10 + high * size] as const;
  const crest = vertex(0, 0.09, 0.63);
  for (const side of [-1, 1]) {
    surface.quad(vertex(0, -0.53, 0.37), vertex(side * 0.41, -0.36, 0.28), vertex(side * 0.52, 0.34, 0.3), crest, tint(shell, side > 0 ? 1.15 : 0.87));
    surface.quad(crest, vertex(side * 0.52, 0.34, 0.30), vertex(side * 0.25, 0.56, 0.25), vertex(0, 0.62, 0.45), shell);
    for (const y of [-0.28, 0.05, 0.39]) surface.triangle(vertex(side * 0.33, y, 0.34), vertex(side * 0.60, y - 0.05, 0.21), vertex(side * 0.54, y + 0.17, 0.02), '#64553D');
  }
  surface.tower(at(0, -0.46), 0.10 + size * 0.19, 0.10 + size * 0.45, size * 0.25, size * 0.17, '#494638', 5);
}
