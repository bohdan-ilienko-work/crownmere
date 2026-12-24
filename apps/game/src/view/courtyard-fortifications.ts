import type { Point, SettlementWallMaterial } from '@crownmere/simulation';
import { offset, Surface, tint } from './geometry';
import { woodenWatchtower } from './wooden-fortifications';

interface CourtyardFortifications {
  id: string;
  gate: Point;
  angle: number;
  inward: number;
  imperial: boolean;
  material: SettlementWallMaterial;
  openingWidth: number;
}

const sandstone = { wall: '#C4B291', base: '#938678', trim: '#E8D4AE', shadow: '#675948', ledge: '#AD9675' };
const fieldstone = { wall: '#A49479', base: '#756D5E', trim: '#BEB091', shadow: '#595141', ledge: '#908169' };
const crenels = [0, 1, 2, 3, 4, 5, 6, 7];

function stoneTurret(surface: Surface, center: Point, angle: number, imperial: boolean) {
  const { wall, base, trim, shadow, ledge } = imperial ? sandstone : fieldstone;
  const height = imperial ? 2.86 : 2.53;
  surface.tower(center, 0.045, 0.32, 0.80, 0.73, base, 8);
  surface.tower(center, 0.32, height - 0.38, 0.68, 0.58, wall, 8);
  for (const [level, radius] of [[0.56, 0.70], [1.32, 0.65], [2.01, 0.62]]) {
    surface.tower(center, level, level + 0.07, radius, radius - 0.01, tint(ledge, level < 1 ? 0.91 : 1.06), 8);
  }
  surface.tower(center, height - 0.38, height - 0.23, 0.62, 0.75, ledge, 8);
  surface.tower(center, height - 0.23, height - 0.10, 0.75, 0.75, trim, 8);
  surface.disc(center, 0.62, height - 0.095, base, 8);
  for (const tooth of crenels) {
    const bearing = tooth * Math.PI / 4;
    const stone = offset(center, Math.cos(bearing) * 0.63, Math.sin(bearing) * 0.63);
    surface.box(stone, 0.24, 0.24, height - 0.11, height + 0.20, tint(trim, tooth % 2 ? 0.98 : 1.04), bearing);
  }
  for (const step of [0, 1, 2, 3]) {
    const face = angle + (step + 0.5) * Math.PI / 2;
    const slit = offset(center, Math.cos(face) * 0.59, Math.sin(face) * 0.59);
    surface.box(slit, 0.05, 0.11, 1.41, 1.94, shadow, face);
    const sill = offset(center, Math.cos(face) * 0.60, Math.sin(face) * 0.60);
    surface.box(sill, 0.10, 0.23, 1.35, 1.43, trim, face);
  }
}

export function drawCourtyardFortifications(surface: Surface,
  { id, gate, angle, inward, imperial, material, openingWidth }: CourtyardFortifications) {
  const at = (side: number, depth: number) => offset(gate, side, depth * inward, angle);
  const point = (side: number, depth: number, height: number) => [...at(side, depth), height] as const;
  const side = Number.parseInt(id.slice(1), 10) % 2 ? -1 : 1;

  if (imperial) {
    stoneTurret(surface, at(-4.55, 8.02), angle, true);
    stoneTurret(surface, at(4.55, 8.02), angle, true);
  } else if (material === 'stone') {
    stoneTurret(surface, at(side * 4.50, 1.35), angle, false);
  } else {
    woodenWatchtower(surface, at(side * 4.37, 1.35), 0.79, material === 'timber' ? 2.60 : 2.36, material === 'timber', angle);
  }

  if (material !== 'stone') return;
  const { wall, base, trim, ledge } = imperial ? sandstone : fieldstone;
  const jamb = Math.min(4.03, openingWidth / 2 + 0.67);
  for (const direction of [-1, 1]) {
    const pier = at(direction * jamb, 0.54);
    surface.box(pier, 0.80, 0.85, 0.055, 0.24, base, angle);
    surface.box(pier, 0.58, 0.68, 0.24, 1.40, wall, angle);
    surface.box(pier, 0.65, 0.73, 0.44, 0.51, ledge, angle);
    surface.box(pier, 0.69, 0.77, 1.31, 1.47, trim, angle);
  }
  if (!imperial) return;

  const pole = at(jamb, 0.69);
  surface.tower(pole, 1.45, 3.60, 0.060, 0.045, '#81694A', 5);
  surface.tower(pole, 3.55, 3.75, 0.10, 0.016, '#DEB267', 6);
  const mast = jamb + 0.04;
  const billow = jamb + 0.61;
  const tip = jamb + 1.21;
  surface.quad(point(mast, 0.69, 3.47), point(billow, 0.48, 3.43), point(billow, 0.48, 2.87), point(mast, 0.69, 2.90), '#A74334');
  surface.triangle(point(billow, 0.48, 3.43), point(tip, 0.90, 3.09), point(billow, 0.48, 2.87), '#89382C');
  surface.quad(point(jamb + 0.17, 0.632, 3.18), point(jamb + 0.31, 0.581, 3.34),
    point(jamb + 0.46, 0.526, 3.17), point(jamb + 0.31, 0.581, 3.00), '#E6B967');
}
