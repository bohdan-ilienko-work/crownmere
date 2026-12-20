import type { Point } from './atlas';

type House = readonly [x: number, y: number, width: number, depth: number, rotation: number, connected?: 'annex'];

interface WardLayout {
  homes: readonly House[];
  alley: readonly Point[];
  yard: readonly Point[];
}

const bend: WardLayout = {
  homes: [
    [-2.48, -3.76, 2.0, 1.7, -0.22], [-3.05, -1.32, 2.45, 2.25, -0.29],
    [-3.43, 1.73, 2.62, 2.38, -0.08], [-3.18, 4.12, 1.58, 1.66, 0.21],
    [2.62, -3.3, 2.85, 2.0, 0.13], [2.42, -0.48, 1.62, 2.0, 0.36],
    [2.96, 2.45, 2.7, 1.72, 0.31], [-0.62, 4.55, 2.28, 1.23, -0.09],
  ],
  alley: [[0.66, -5.35], [0.25, -3.35], [-0.35, -1.1], [-0.24, 1.0], [0.42, 3.02]],
  yard: [[-1.42, 1.26], [0.98, 1.03], [1.32, 3.42], [-1.22, 3.4]],
};

const hook: WardLayout = {
  homes: [
    [-3.55, -3.7, 1.65, 1.73, 0.21], [-3.87, -1.18, 1.93, 2.27, 0.07],
    [-3.4, 1.62, 2.5, 2.18, -0.32], [-3.18, 4.25, 2.8, 1.82, 0.14],
    [2.45, -3.93, 3.05, 2.05, -0.19], [3.62, -0.97, 1.66, 2.08, 0.12],
    [-0.01, 4.5, 2.8, 1.62, -0.05], [3.15, 3.77, 2.76, 1.97, -0.22],
  ],
  alley: [[-0.8, -5.35], [-0.46, -3.78], [0.3, -2.02], [0.68, 0.01], [0.17, 1.67], [-0.74, 2.71]],
  yard: [[-1.55, -0.08], [1.83, -0.57], [1.7, 2.19], [-1.59, 2.88]],
};

const fan: WardLayout = {
  homes: [
    [-2.35, -3.85, 1.8, 1.65, -0.27], [-3.55, -1.45, 2.6, 2.0, -0.4],
    [-3.56, 1.55, 1.98, 2.46, -0.17], [-2.65, 4.08, 2.18, 1.73, 0.23],
    [2.83, -3.42, 2.48, 1.71, 0.2], [3.54, -0.92, 1.89, 2.31, 0.34],
    [3.47, 2.35, 2.32, 2.02, -0.21], [0.74, 4.41, 2.88, 1.55, 0.05],
  ],
  alley: [[0.31, -5.35], [0.52, -3.15], [0.32, -1.17], [-0.18, 0.38], [0.06, 2.1], [1.14, 2.71]],
  yard: [[-1.77, 0.69], [1.8, 0.99], [1.84, 3.05], [-1.4, 3.07]],
};

const wards = [bend, hook, fan];

export function neighborhoodLayout(seed: number, count: number): WardLayout {
  const layout = wards[seed % wards.length];
  const sign = seed % 2 ? -1 : 1;
  const mirror = ([x, y]: Point): Point => [x * sign, y];
  const priority = [0, 1, 2, 4, 5, 6, 3, 7];
  const homes: House[] = priority.slice(0, count).map((index) => {
    const [x, y, width, depth, angle] = layout.homes[index];
    return [x * sign, y, width, depth, angle * sign];
  });
  const attachments = [1, 2, 4, 5];
  for (const index of attachments.slice(0, Math.max(0, count - homes.length))) {
    const [x, y, width, depth, angle] = homes[index];
    const wing = 0.84 + (seed + index) % 3 * 0.12;
    const flank = Math.sign(x) * (width + wing) / 2;
    homes.push([x + Math.cos(angle) * flank, y + Math.sin(angle) * flank, wing, depth * 0.58, angle, 'annex']);
  }
  return {
    homes,
    alley: layout.alley.map(mirror),
    yard: sign > 0 ? layout.yard : [...layout.yard].reverse().map(mirror),
  };
}
