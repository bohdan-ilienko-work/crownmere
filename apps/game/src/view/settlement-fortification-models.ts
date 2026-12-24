import type { Material } from '@babylonjs/core/Materials/material';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import type { Point, SettlementPlan, SettlementWallMaterial, SettlementWallSegment } from '@crownmere/simulation';
import { Surface, distance, offset, tint, type BoardBounds } from './geometry';
import { palisadeFinish, pointedPalisade, timberCurtain, timberFinish, timberRoof, type WallFinish, type WallWalk } from './wooden-fortifications';

export interface GateVisual {
  id?: string;
  point: Point;
  closed: Mesh;
  opened: Mesh;
}

export interface FortificationVisual {
  id: string;
  intactMesh: Mesh;
  setStrength: (strength: number | undefined) => void;
}

export const wallSides = ['front', 'right', 'back', 'left'] as const;
export type WallSide = typeof wallSides[number];
export type GateSite = { id?: string; wall: WallSide; wallId?: string; position: Point; openingWidth: number };

export const imperialFortification = {
  wall: '#CFB88F', course: '#977755', crown: '#F0D8A5', post: '#C0A480', finial: '#B36044',
  gate: '#684634', strap: '#C1794E', stile: '#9B5E43',
};

const outerMasonry = {
  wall: '#AA9A7F', course: '#7B6D59', crown: '#C5B293', post: '#B6A387', finial: '#856A50',
  gate: '#594336', strap: '#AA8860', stile: '#7E6049',
};

const citadelMasonry = {
  wall: '#D5BE98', course: '#907355', crown: '#E8C994', post: '#B49A75', finial: '#A3583E',
  gate: '#674231', strap: '#C5955E', stile: '#976448',
};

export function wallFinish(material: SettlementWallMaterial, layer: 'outer' | 'inner', imperial = false): WallFinish {
  if (material === 'palisade') return palisadeFinish;
  if (material === 'timber') return timberFinish;
  return layer === 'inner' ? citadelMasonry : imperial ? imperialFortification : outerMasonry;
}

function curtainWall(surface: Surface, start: Point, end: Point, finish: WallFinish, height: number, rank: number,
  walk?: WallWalk, layer?: SettlementWallSegment['layer']) {
  const length = distance(start, end);
  if (!length) return;
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const thickness = layer ? 0.60 + rank * 0.035 : 0.49 + rank * 0.07;
  const spans = Math.ceil(length / 1.65);
  const span = length / spans;
  for (let index = 0; index < spans; index += 1) {
    const center = offset(start, (index + 0.5) * span, 0, angle);
    const stone = layer ? tint(finish.wall, 0.95 + (index * 7 % 5) * 0.023) : finish.wall;
    surface.box(center, span, thickness, 0.055, height, stone, angle);
    surface.box(center, span, thickness + 0.12, 0.055, Math.min(0.39, height * 0.17), finish.course, angle);
    if (layer) {
      surface.box(center, span, thickness + 0.055, height * 0.25, height * 0.285, finish.post, angle);
      surface.box(center, span, thickness + 0.08, height * 0.48, height * 0.515, finish.course, angle);
    }
    surface.box(center, span, thickness + 0.095, height * 0.69, height * 0.75, finish.post, angle);
    if (walk) {
      const ledge = offset(center, 0, walk.inside * (walk.depth / 2 - 0.08), angle);
      surface.box(ledge, span, walk.depth, height - 0.30, height, finish.crown, angle);
      surface.box(offset(center, 0, walk.inside * walk.depth * 0.18, angle), span, walk.depth * 0.41,
        height - 0.68, height - 0.27, finish.post, angle);
    } else {
      surface.box(center, span, thickness + 0.115, height - 0.12, height + 0.095, finish.crown, angle);
    }
    if (rank >= 2 && span >= 0.72) {
      for (const direction of [-1, 1]) {
        const slit = offset(center, 0, direction * thickness * 0.502, angle);
        surface.box(slit, 0.10, 0.025, height * 0.46, height * 0.66, '#665346', angle);
      }
    }
  }
  const crenels = Math.max(1, Math.floor(length / 0.77));
  for (let index = 0; index < crenels; index += 1) {
    const point = offset(start, length * (index + 0.5) / crenels, walk ? -walk.inside * thickness * 0.36 : 0, angle);
    surface.box(point, Math.min(length * 0.60, 0.38 + rank * 0.02), thickness * 0.82,
      height - (walk ? 0.04 : -0.08), height + 0.42 + rank * 0.07, finish.crown, angle);
  }
}

export function bastion(surface: Surface, point: Point, radius: number, height: number, finish: WallFinish) {
  const edges = 8;
  surface.tower(point, 0.048, 0.46, radius, radius * 0.96, finish.course, edges);
  surface.tower(point, 0.44, height * 0.79, radius * 0.91, radius * 0.87, finish.wall, edges);
  surface.tower(point, height * 0.78, height * 0.89, radius * 0.88, radius, finish.post, edges);
  surface.tower(point, height * 0.89, height * 0.92, radius, radius, finish.crown, edges);
  surface.disc(point, radius * 0.71, height * 0.925, '#A89677', edges);
  for (let index = 0; index < edges; index += 1) {
    const angle = index * Math.PI * 2 / edges;
    const crenel = offset(point, Math.cos(angle) * radius * 0.77, Math.sin(angle) * radius * 0.77);
    surface.box(crenel, radius * 0.34, radius * 0.23, height * 0.92, height, finish.crown, angle);
  }
}

export function drawWallRun(surface: Surface, start: Point, end: Point, material: SettlementWallMaterial, finish: WallFinish,
  height: number, rank: number, walk?: WallWalk, layer?: SettlementWallSegment['layer']) {
  if (material === 'palisade') pointedPalisade(surface, start, end, height, walk, layer === undefined);
  else if (material === 'timber') timberCurtain(surface, start, end, height, walk, layer === undefined);
  else curtainWall(surface, start, end, finish, height, rank, walk, layer);
}

export function gateLeaf(surface: Surface, pivot: Point, angle: number, width: number, direction: number,
  finish: WallFinish, material: SettlementWallMaterial, scale = 1) {
  const center = offset(pivot, width * direction / 2, 0, angle);
  const top = material === 'palisade' ? 1.72 : 1.88;
  surface.box(center, width, 0.27, 0.07, top * scale, finish.gate, angle);
  for (const height of [0.55, 1.31]) {
    surface.box(center, width, 0.33, height * scale, (height + 0.14) * scale, finish.strap, angle);
  }
  const count = Math.max(2, Math.ceil(width / (material === 'palisade' ? 0.21 : 0.32)));
  for (let index = 0; index < count; index += 1) {
    const plank = offset(pivot, width * direction * ((index + 0.5) / count), 0, angle);
    if (material === 'palisade') surface.tower(plank, top * scale, (top + 0.19 + index % 2 * 0.06) * scale, width / count * 0.62, 0,
      index % 2 ? finish.crown : finish.stile, 4);
    surface.box(plank, material === 'palisade' ? width / count * 0.51 : 0.036, 0.285, 0.075, top * scale, finish.stile, angle);
  }
}

export function wallSteps(surface: Surface, foot: Point, crest: Point, height: number, finish: WallFinish, stone: boolean) {
  const length = distance(foot, crest);
  if (!length || !height) return;
  const angle = Math.atan2(crest[1] - foot[1], crest[0] - foot[0]);
  const stairs = Math.max(3, Math.ceil(height / 0.26));
  const stride = length / stairs;
  const rise = height / stairs;
  for (let index = 0; index < stairs; index += 1) {
    const center = offset(foot, stride * (index + 0.5), 0, angle);
    const level = rise * (index + 1);
    surface.box(center, stride + 0.018, 0.96, Math.max(0.03, level - (stone ? 0.38 : 0.14)), level,
      index % 2 ? finish.crown : finish.wall, angle);
    if (!stone && index % 4 === 1) for (const side of [-1, 1]) {
      surface.box(offset(center, 0, side * 0.41, angle), 0.12, 0.12, 0.04, level - 0.03, finish.post, angle);
    }
  }
}

export function drawGate(foundations: Surface, scene: Scene, material: Material, bounds: BoardBounds, cityId: string,
  gate: GateSite, angle: number, inside: number, scale: number, finish: WallFinish, wallMaterial: SettlementWallMaterial, plan?: SettlementPlan,
  elevation?: (point: Point) => number): GateVisual {
  const { position, openingWidth } = gate;
  const halfGap = openingWidth / 2;
  const hingeSpan = halfGap + 0.21;
  const leftHinge = offset(position, -hingeSpan, 0, angle);
  const rightHinge = offset(position, hingeSpan, 0, angle);
  if (plan?.siege) foundations.box(position, openingWidth, gate.wall === 'front' ? 0.90 : 0.66, 0.045, 0.136, finish.crown, angle);
  const timberGate = wallMaterial === 'timber';
  const masonry = wallMaterial === 'stone';
  const postTop = (masonry ? 2.69 : timberGate ? 2.47 : 2.21) * scale;
  for (const side of [-1, 1]) {
    const post = offset(position, side * (halfGap + 0.29), 0, angle);
    const width = masonry ? 0.62 : timberGate ? 0.38 : 0.43;
    foundations.box(post, width, masonry ? 1.02 : 0.52, 0.09, postTop, finish.post, angle);
    if (masonry) {
      for (const joint of [0.48, 1.23, 1.91]) {
        foundations.box(post, width + 0.026, 1.04, joint * scale, (joint + 0.05) * scale, finish.course, angle);
      }
      foundations.box(post, width + 0.15, 1.15, postTop - 0.15, postTop + 0.10, finish.crown, angle);
    } else if (!timberGate) {
      foundations.tower(post, postTop, postTop + 0.34 * scale, 0.31, 0.014, finish.finial, 4);
    }
    if (!plan || plan.level < 3 || (side === -1 && gate.wall !== 'front')) continue;
    const finial = postTop + (timberGate ? 0.19 : 0.25);
    const pole = offset(post, 0, 0.10 * inside, angle);
    const flag = gate.wall === 'front' ? 1 : 0.70;
    const cloth = gate.wall === 'front' ? (plan.profile === 'coast' ? '#628384' : '#A8614A')
      : gate.wall === 'back' ? '#A38850' : '#617C78';
    const corner = (x: number, height: number) => [...offset(pole, side * x * flag, 0, angle), finial + height * flag] as const;
    foundations.tower(pole, finial - 0.10, finial + 1.29 * flag, 0.069, 0.041, '#816044', 5);
    foundations.quad(corner(0.06, 1.11), corner(0.87, 0.99), corner(0.72, 0.55), corner(0.06, 0.50), cloth);
    foundations.triangle(corner(0.87, 0.99), corner(1.05, 0.75), corner(0.72, 0.55), tint(cloth, 0.87));
  }
  if (timberGate) {
    const spanning = openingWidth + 1.16;
    foundations.box(position, spanning, 0.54, postTop - 0.22, postTop + 0.04, finish.course, angle);
    timberRoof(foundations, position, spanning + 0.14, 1.33, postTop + 0.08, postTop + 0.58, '#684B43', angle);
  }
  const closed = new Surface(bounds, plan ? elevation : undefined);
  const opened = new Surface(bounds, plan ? elevation : undefined);
  const turn = inside * Math.PI / 2;
  gateLeaf(closed, leftHinge, angle, hingeSpan, 1, finish, wallMaterial, scale);
  gateLeaf(closed, rightHinge, angle, hingeSpan, -1, finish, wallMaterial, scale);
  gateLeaf(opened, leftHinge, angle + turn, hingeSpan, 1, finish, wallMaterial, scale);
  gateLeaf(opened, rightHinge, angle - turn, hingeSpan, -1, finish, wallMaterial, scale);
  const name = `${cityId} ${gate.id ?? 'gate'}`;
  const closedMesh = closed.mesh(`${name} closed`, scene, material);
  const openMesh = opened.mesh(`${name} open`, scene, material);
  openMesh.setEnabled(false);
  return { id: gate.id, point: position, closed: closedMesh, opened: openMesh };
}

export function damageableFortification(scene: Scene, material: Material, bounds: BoardBounds, elevation: ((point: Point) => number) | undefined,
  { id, name, strength }: { id: string; name: string; strength: number }, intact: Surface,
  drawCracks: (surface: Surface) => void, drawDebris: (surface: Surface) => void): FortificationVisual {
  const intactMesh = intact.mesh(name, scene, material);
  intactMesh.freezeWorldMatrix();
  const build = (damaged: boolean) => {
    const model = new Surface(bounds, elevation);
    if (damaged) drawCracks(model);
    else drawDebris(model);
    const mesh = model.mesh(`${name} ${damaged ? 'cracks' : 'rubble'}`, scene, material);
    mesh.freezeWorldMatrix();
    return mesh;
  };
  let cracks: Mesh | undefined;
  let rubble: Mesh | undefined;
  let visible = 'intact';
  return { id, intactMesh, setStrength(remaining = strength) {
    const next = remaining <= 0 ? 'breached' : remaining <= strength * 0.65 ? 'damaged' : 'intact';
    if (next === visible) return;
    visible = next;
    if (next === 'damaged') cracks ??= build(true);
    if (next === 'breached') rubble ??= build(false);
    intactMesh.setEnabled(next !== 'breached');
    cracks?.setEnabled(next === 'damaged');
    rubble?.setEnabled(next === 'breached');
  } };
}
