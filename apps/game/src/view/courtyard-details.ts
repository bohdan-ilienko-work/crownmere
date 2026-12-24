import type { Point, Province, SettlementBuilding, TacticalCampPropKind } from '@crownmere/simulation';
import { offset, rectangle, tint, type Surface } from './geometry';
import { greatHall, townhouse } from './settlement-architecture';
import { crate, orchardEdge } from './settlement-courtyards';
import type { WardPlot } from './settlement-wards';
import { drawCampProp } from './tactical-camp-props';

type Court = { id: string; kind: Province['type']; gate: Point; angle: number; inward: number; imperial: boolean };
type Farmhouse = (surface: Surface, center: Point, width: number, depth: number, height: number, angle: number,
  roof: string, bottom?: number, shadow?: boolean) => void;

const masonry = { wall: '#D5B585', keep: '#E1C597', stone: '#99846A', roof: '#536E73' };

function gardenTree(surface: Surface, center: Point, angle: number) {
  surface.tower(center, 0.08, 0.33, 0.85, 0.89, '#B89B70', 8);
  surface.disc(center, 0.35, 0.76, '#807A4B', 8);
  surface.tower(center, 0.31, 1.94, 0.16, 0.09, '#815637', 5);
  for (const [x, y, z, radius, paint] of [
    [-0.40, 0.19, 1.58, 0.73, '#65833E'], [0.46, 0.14, 1.73, 0.66, '#799341'],
    [0.06, -0.46, 1.42, 0.69, '#5F793D'], [-0.07, 0.02, 2.10, 0.82, '#90A343'],
  ] as const) {
    const branch = offset(center, x, y, angle);
    surface.tower(branch, z, z + radius, radius * 0.52, radius, paint, 6);
    surface.tower(branch, z + radius, z + radius * 1.73, radius, radius * 0.43, tint(paint, 1.11), 6);
  }
}

function well(surface: Surface, center: Point, angle: number) {
  surface.tower(center, 0.08, 0.58, 0.68, 0.61, '#9E896E', 10);
  surface.tower(center, 0.56, 0.69, 0.67, 0.67, '#D7C098', 10);
  surface.disc(center, 0.71, 0.45, '#365755', 10);
  for (const side of [-1, 1]) surface.box(offset(center, side * 0.54, 0, angle), 0.10, 0.15, 0.67, 1.75, '#815033', angle);
  surface.box(center, 1.41, 0.12, 1.48, 1.62, '#9E7143', angle);
  surface.tower(center, 0.72, 1.51, 0.025, 0.026, '#C19562', 4);
}

// Field battles use the atlas court (11 by 9). The active siege has its own
// district plan. Keep these details on the existing terrain batch and leave
// the gate axis open between the service wings.
export function drawTacticalCourtyard(surface: Surface, { id, kind, gate, angle, inward, imperial }: Court, farmhouse: Farmhouse) {
  const seed = Number(id.slice(1)) || 1;
  const hand = seed % 2 ? 1 : -1;
  const official = imperial || kind === 'capital';
  const at = (x: number, depth: number) => offset(gate, x, depth * inward, angle);
  const facing = angle + (inward < 0 ? Math.PI : 0);
  const towardLane = (side: number) => angle - side * Math.PI / 2;
  const prop = (kind: TacticalCampPropKind, x: number, z: number, scale: number, turn = facing) =>
    drawCampProp(surface, { kind, center: at(x, z), scale, angle: turn, seed, accent: imperial ? 'rust' : seed % 3 ? 'navy' : 'olive' });
  const building = (x: number, z: number, width: number, depth: number, height: number, turn: number,
    role?: SettlementBuilding['role']) => {
    const center = at(x, z);
    const local = (u: number, v: number) => offset(center, u * width, v * depth, turn);
    const plot: WardPlot = { center, angle: turn, width, depth, at: local, vertex: (u, v, h) => [...local(u, v), h] };
    const footprint = rectangle(center, width, depth, turn);
    const trim = seed + Math.round(z * 3);
    if (role) townhouse(surface, plot, { id, kind: 'house', role, footprint, height, trim }, masonry, 0.09, x > 0 ? 1 : 0);
    else greatHall(surface, plot, { id, kind: 'hall', footprint, height, trim }, masonry, 0.09, imperial, imperial ? 4 : 2);
  };

  const farm = kind === 'hamlet';
  const ground = farm ? '#B5A068' : official ? '#B9A17D' : '#AD936C';
  const path = farm ? '#C6AF79' : official ? '#E1CB9E' : '#C8B48F';
  surface.polygon([at(-5.27, 0.24), at(5.27, 0.24), at(5.27, 8.76), at(-5.27, 8.76)], 0.078, ground);
  for (let row = 0; row < 10; row++) {
    const z = 0.16 + row * 0.55;
    const span = (official ? 1.14 : 0.91) + (row > 2 ? 0.18 : 0);
    const seam = (row % 2 ? 1 : -1) * (farm ? 0.52 : 0.23);
    for (const [a, b] of [[-span, seam], [seam, span]]) {
      surface.polygon([at(a, z), at(b, z), at(b, z + 0.55), at(a, z + 0.55)], 0.091, tint(path, 0.96 + (row + (a < -0.8 ? 2 : 0)) % 4 * 0.023));
    }
  }

  if (official) {
    const x = imperial ? 0 : hand * 0.42;
    const height = imperial ? 4.65 : 3.74;
    building(x, 6.57, imperial ? 5.58 : 4.82, 3.36, height, facing);
    for (let step = 0; step < 4; step++) {
      surface.box(at(x, 4.04 + step * 0.25), 2.41 - step * 0.21, 0.255, 0.075,
        0.09 + height * 0.13 * (step + 1) / 4, step % 2 ? '#E2CC9F' : '#CBB189', angle);
    }
    for (const side of [-1, 1]) prop('banner', side * 1.79, 3.94, imperial ? 1.14 : 0.94);
    // Both rear corners hold turrets in the capital. The other courts have a watchtower by the gate.
    building(-hand * 3.94, imperial ? 5.87 : 6.35, imperial ? 2.24 : 3.04, 1.77, 2.51, towardLane(-hand), 'longhouse');
    prop('rack', hand * 4.12, imperial ? 6.34 : 6.95, imperial ? 0.76 : 1.03, towardLane(hand));
    prop('supplies', hand * 3.95, 4.84, 0.68);
    prop('canopy', hand * 3.54, 2.56, 0.81, towardLane(hand));
    gardenTree(surface, at(-hand * 3.65, imperial ? 2.55 : 3.31), facing);
    prop('bench', -hand * 2.48, imperial ? 2.49 : 3.15, 0.91, towardLane(-hand));
    if (imperial) {
      const seal = at(0, 2.58);
      surface.disc(seal, 1.05, 0.107, '#936548', 12);
      surface.disc(seal, 0.89, 0.119, '#C39D63', 12);
      for (const turn of [0, Math.PI / 4]) surface.polygon(rectangle(seal, 1.02, 1.02, angle + turn),
        turn ? 0.142 : 0.13, turn ? '#ECD092' : '#E5B767');
    }
  } else if (kind === 'marketTown') {
    // Two shaded shopfronts facing the gate, with a different-sized stall on each flank.
    for (const side of [-1, 1]) {
      building(side * 2.37, 6.83, 4.18, 2.56, side === hand ? 3.48 : 2.72, facing, 'street-shop');
      prop('canopy', side * 3.59, side === hand ? 3.24 : 3.89, side === hand ? 0.94 : 0.71, towardLane(side));
      crate(surface, at(side * 2.0, 4.65), facing + side * 0.11, 0.087, 0.63);
    }
    prop('supplies', -hand * 2.39, 1.5, 0.72);
    prop('cart', hand * 2.39, 1.56, 0.56, facing + hand * 0.23);
  } else if (farm) {
    farmhouse(surface, at(-hand * 1.83, 6.54), 4.97, 2.61, 2.06, facing + Math.PI, '#BD8949', 0.09, false);
    farmhouse(surface, at(hand * 3.09, 6.95), 3.02, 2.13, 1.57, facing + Math.PI, '#965238', 0.09, false);
    for (let bed = 0; bed < 2; bed++) {
      const center = at(-hand * 3.26, 3.05 + bed * 1.1);
      surface.box(center, 2.92, 0.83, 0.082, 0.14, '#876B45', angle);
      for (const end of [-1, 1]) orchardEdge(surface, offset(center, end * 0.72, 0, angle), angle, inward, bed % 2 === 0);
    }
    prop('cart', hand * 3.41, 3.57, 0.91, facing + hand * 0.18);
    for (const x of [2.26, 3.09, 3.92]) crate(surface, at(hand * x, 1.38), facing, 0.085, 0.78, true);
  } else {
    building(hand * 2.36, 6.59, 4.3, 2.83, 3.29, facing, 'court-house');
    building(-hand * 2.52, 6.98, 3.57, 2.02, 2.83, facing, 'annex');
    building(-hand * 3.68, 4.01, 2.78, 2.11, 2.58, towardLane(-hand), 'rowhouse');
    prop('workbench', -hand * 1.94, 3.86, 0.73, towardLane(-hand));
    gardenTree(surface, at(hand * 3.77, 3.74), facing);
    well(surface, at(hand * 2.52, 1.85), facing);
  }
}
