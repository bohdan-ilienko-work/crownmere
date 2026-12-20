import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { Scene } from '@babylonjs/core/scene';
import { BATTLE_COMMANDER_GUARD, LAND_UNITS, type LandUnitKind, type Point } from '@crownmere/simulation';
import { Surface, distance, joinRing, offset, tint } from './geometry';
import { boardSurfaceHeight } from './terrain';

export interface BoardMarker {
  id: string;
  point: Point;
  label?: string;
  color: string;
  kind: 'city' | 'army' | 'unit' | 'gate' | 'fleet' | 'landmark' | 'agent' | 'structure';
  faction?: number | null;
  imperial?: boolean;
  intel?: 'unknown' | 'remembered';
  prominent?: boolean;
  annotation?: true;
  sign?: string;
  radius?: number;
  side?: 'friendly' | 'enemy';
  selected?: boolean;
  strength?: number;
  count?: number;
  previousPoint?: Point;
  movementPath?: readonly Point[];
  unitType?: string;
  figures?: number;
  commander?: boolean;
  routed?: boolean;
  heading?: number;
  moving?: boolean;
  gateId?: string;
  elevation?: number;
  wallHeading?: number;
  climbing?: boolean;
  structure?: 'stakes' | 'earthwork';
  structureWidth?: number;
  structureDepth?: number;
}

const origin = [0, 0] as const;
const ivory = '#F5DE9C';
const dark = '#344236';

function ring(radius: number, sides: number, startAngle = 0): Point[] {
  return Array.from({ length: sides }, (_, index): Point => {
    const angle = 2 * Math.PI * index / sides + startAngle;
    return [Math.sin(angle) * radius, -Math.cos(angle) * radius];
  });
}

const emblems: readonly (readonly (readonly Point[])[])[] = [
  [joinRing(ring(0.65, 12))],
  [[[0.7, 0.38], [0.26, 0.66], [-0.33, 0.51], [-0.64, 0.08], [-0.41, -0.51], [0.04, -0.66], [0.57, -0.46], [0.74, 0.01], [0.02, -0.12], [0.7, 0.38]]],
  [[[-0.74, -0.44], [-0.56, -0.01], [-0.22, -0.25]], [[-0.32, -0.32], [0.0, 0.54], [0.32, -0.32]], [[0.22, -0.25], [0.56, -0.01], [0.74, -0.44]]],
  [[[-0.62, 0.39], [0.62, 0.39]], [[0, 0.47], [0, -0.58]]],
  [[[-0.5, -0.63], [0.47, 0.56], [0.05, 0.46], [-0.23, 0.09], [-0.25, -0.32], [0.28, 0.09], [0.47, 0.56]]],
  [[[0.29, -0.58], [-0.26, -0.56], [-0.56, -0.17], [-0.53, 0.29], [-0.18, 0.58], [0.32, 0.56], [0.61, 0.2], [0.49, -0.17], [0.15, -0.26], [-0.12, -0.08], [-0.05, 0.2], [0.21, 0.19]]],
  [[[-0.75, 0.20], [-0.40, 0.40], [0.04, 0.17], [0.38, 0.0], [0.75, 0.18]], [[-0.75, -0.23], [-0.40, -0.03], [0.04, -0.26], [0.38, -0.43], [0.75, -0.25]]],
];

function standard(surface: Surface, shade: string, scale: number, faction?: number | null) {
  const height = 4.7 * scale;
  surface.tower(origin, 0.15, height + 0.3 * scale, 0.14 * scale, 0.11 * scale, '#6F5437', 5);
  surface.tower(origin, height + 0.3 * scale, height + 0.63 * scale, 0.2 * scale, 0.04 * scale, ivory, 5);
  const corners = [[0.08 * scale, 0, height], [2.4 * scale, 0.19 * scale, height - 0.25 * scale],
    [1.73 * scale, 0.26 * scale, height - 0.82 * scale], [2.27 * scale, 0.22 * scale, height - 1.43 * scale],
    [0.08 * scale, 0, height - 1.6 * scale]] as const;
  surface.triangle(corners[0], corners[1], corners[2], shade);
  surface.quad(corners[0], corners[2], corners[3], corners[4], tint(shade, 0.87));
  const flagPoint = (x: number, h: number) => [(0.92 + x * 0.55) * scale, 0.28 * scale, height + (h * 0.55 - 0.74) * scale] as const;
  for (const stroke of emblems[faction ?? 0] ?? emblems[0]) {
    for (let index = 1; index < stroke.length; index += 1) {
      const [[a, b], [c, d]] = [stroke[index - 1], stroke[index]];
      const length = Math.hypot(c - a, d - b);
      const x = (b - d) / length * 0.102;
      const h = (c - a) / length * 0.102;
      surface.quad(flagPoint(a + x, b + h), flagPoint(c + x, d + h), flagPoint(c - x, d - h), flagPoint(a - x, b - h), dark);
    }
  }
}

type Vertex = readonly [x: number, y: number, height: number];

function timber(surface: Surface, from: Vertex, to: Vertex, width: number, shade: string) {
  const [x, y, h] = from;
  const [tx, ty, th] = to;
  const length = Math.hypot(tx - x, ty - y);
  if (!length) return;
  const nx = (y - ty) * width / (2 * length);
  const ny = (tx - x) * width / (2 * length);
  surface.quad([x + nx, y + ny, h], [tx + nx, ty + ny, th], [tx - nx, ty - ny, th], [x - nx, y - ny, h], shade);
  surface.quad([x - nx, y - ny, h - width], [tx - nx, ty - ny, th - width], [tx - nx, ty - ny, th], [x - nx, y - ny, h], tint(shade, 0.73));
}

function fieldwork(surface: Surface, marker: BoardMarker) {
  const earthwork = marker.structure === 'earthwork';
  const width = marker.structureWidth ?? (earthwork ? 3.5 : 3);
  const depth = marker.structureDepth ?? width;
  const footprint = ring(1, 12).map(([x, y]): Point => [x * width / 2, y * depth / 2]);
  surface.polygon(footprint, 0.045, earthwork ? '#785838' : '#746849');
  if (earthwork) {
    const crest = [[-0.44, 0.15], [-0.31, -0.17], [-0.12, -0.26], [0.12, -0.26], [0.31, -0.17], [0.44, 0.15]] as const;
    for (let index = 1; index < crest.length; index += 1) {
      const [[x, y], [tx, ty]] = [crest[index - 1], crest[index]];
      const point = (side: number, height: number): Vertex => [x * width, (y + side) * depth, height];
      const next = (side: number, height: number): Vertex => [tx * width, (ty + side) * depth, height];
      surface.quad(point(-0.15, 0.045), next(-0.15, 0.045), next(-0.035, 0.67), point(-0.035, 0.67), '#927048');
      surface.quad(point(-0.035, 0.67), next(-0.035, 0.67), next(0.06, 0.62), point(0.06, 0.62), '#B8925D');
      surface.quad(point(0.06, 0.62), next(0.06, 0.62), next(0.22, 0.056), point(0.22, 0.056), '#634731');
      const cap: Point = [((x + tx) / 2) * width, ((y + ty) / 2) * depth];
      surface.tower(cap, 0.59, 0.81, 0.15, 0.09, '#D0AB72', 4);
    }
    return;
  }
  const spacing = width / 6;
  const stakeWidth = Math.min(0.16, spacing * 0.34);
  for (const row of [-1, 1]) for (let index = -2; index <= 2; index += 1) {
    const x = (index + row * 0.24) * spacing;
    const y = row * depth * 0.17;
    const tip: Vertex = [x, y - depth * 0.18, 0.94 + Math.abs(index % 2) * 0.18];
    timber(surface, [x, y, 0.09], tip, stakeWidth, '#8D6140');
    surface.triangle([x - stakeWidth / 2, tip[1], tip[2]], [x + stakeWidth / 2, tip[1], tip[2]],
      [x, tip[1] - depth * 0.05, tip[2] + 0.20], '#E7CA90');
  }
  surface.box([0, depth * 0.12], width * 0.74, depth * 0.10, 0.12, 0.27, '#5F4630');
}

function badge(marker: BoardMarker, scene: Scene, material: StandardMaterial) {
  const surface = new Surface();
  const { kind, color, side, selected } = marker;
  if (kind === 'structure') {
    fieldwork(surface, marker);
  } else if (kind === 'city') {
    surface.disc(origin, 1.34, 0.26, '#5D6148', 8);
    surface.disc(origin, 1.09, 0.3, color, 8);
    if (selected) surface.ribbon(joinRing(ring(2.6, 14)), 0.2, 0.32, ivory);
    standard(surface, color, 0.92, marker.faction);
  } else if (marker.radius) {
    surface.ribbon(joinRing(ring(marker.radius, 36)), 0.24, 0.39, color);
    for (let index = 0; index < 12; index += 1) {
      const angle = index * Math.PI / 6;
      surface.disc([Math.cos(angle) * marker.radius, Math.sin(angle) * marker.radius], 0.4, 0.41, '#9CB06E', 6);
    }
  } else if (kind === 'agent') {
    surface.disc(origin, 1.55, 0.22, dark, 6);
    surface.prism(ring(1.05, 4), 0.32, 0.86, color);
    if (selected) surface.ribbon(joinRing(ring(2.03, 12)), 0.23, 0.22, ivory);
  } else if (kind === 'landmark') {
    surface.disc(origin, selected ? 1.17 : 0.79, 0.41, ivory, 4);
    surface.disc(origin, selected ? 0.67 : 0.39, 0.43, color, 4);
  } else if (kind === 'gate') {
    const indicator = ring(1.7, 4);
    surface.ribbon(joinRing(indicator), 0.22, 3.3, selected ? ivory : color);
  } else if (kind === 'fleet' && marker.unitType) {
    const isBarge = marker.unitType === 'barge';
    const isSwift = marker.unitType === 'swift';
    const width = isBarge ? 1.6 : 1.0;
    const length = isSwift ? 2.45 : 1.85;
    surface.ribbon(joinRing(ring(2.75, side === 'enemy' ? 4 : 16)), 0.18, 0.18, selected ? ivory : color);
    surface.prism([[0, -length], [-width, -length * 0.48], [-width, length * 0.68],
      [0, length], [width, length * 0.68], [width, -length * 0.48]], 0.18, 0.67, '#826147');
    surface.box([0, -length * 0.68], 0.23, 0.26, 0.71, 0.83, ivory);
    if (isBarge) {
      surface.box([-0.64, 0.15], 0.96, 1.5, 0.65, 1.26, color);
      surface.box([0.64, 0.15], 0.96, 1.5, 0.65, 1.26, color);
    } else if (isSwift) {
      surface.tower([0, 0.12], 0.55, 2.96, 0.1, 0.07, '#73543A', 5);
      surface.triangle([0, 0.12, 2.88], [-0.95, 0.12, 1.03], [0.48, 0.10, 1.03], color);
    } else {
      surface.tower([0, 0.31], 0.62, 1.21, 0.63, 0.48, color, 8);
    }
  } else if (kind === 'army' || kind === 'fleet') {
    const solo = kind === 'army' && marker.count === 1;
    const radius = solo ? 1.7 : 2.06;
    surface.disc(origin, radius + 0.39, 0.13, dark, 12);
    surface.prism(ring(radius, kind === 'army' ? 12 : 4), 0.21, 0.7, color);
    surface.disc(origin, radius - 0.5, 0.73, tint(color, 0.8), 12);
    if (selected) surface.ribbon(joinRing(ring(radius + 0.66, 16)), 0.25, 0.24, ivory);
    if (solo) {
      surface.tower([-0.64, -0.27], 0.73, 1.46, 0.35, 0.25, tint(color, 0.82), 5);
      surface.tower([-0.64, -0.32], 1.40, 1.87, 0.28, 0.22, '#E7CA99', 6);
    }
    if (kind === 'army') standard(surface, color, 1.36, marker.faction);
    else {
      surface.prism([[-1.85, 0], [-1.04, -0.62], [1.04, -0.62], [1.85, 0], [1.04, 0.62], [-1.04, 0.62]], 0.65, 1.15, '#A7793D');
      surface.box(origin, 1.3, 0.39, 1.13, 1.61, color);
      standard(surface, color, 0.7, marker.faction);
    }
  } else {
    const expanded = figureCapacity(marker) >= 40;
    const sides = side === 'enemy' ? expanded ? 8 : 4 : 16;
    const outline = (width: number, depth: number) => ring(1, sides).map(([x, y]): Point => [x * width, y * depth]);
    if (atWall(marker)) {
      const width = marker.climbing ? 0.48 : expanded ? 2.43 : 1.65;
      const depth = marker.climbing ? 0.64 : expanded ? 0.69 : 0.51;
      surface.polygon(outline(width, depth), 0.14, tint(color, 0.57));
      surface.ribbon(joinRing(outline(width, depth)), 0.13, 0.16, marker.routed ? '#AB806E' : color);
      if (selected) surface.ribbon(joinRing(outline(width + 0.16, depth + 0.16)), 0.18, 0.19, ivory);
    } else if (expanded) {
      const cavalry = mounted(marker.unitType);
      const width = cavalry ? 3.5 : 3.10;
      const depth = cavalry ? 2.82 : 2.53;
      surface.polygon(outline(width, depth), 0.14, tint(color, 0.50));
      surface.ribbon(joinRing(outline(width, depth)), 0.17, 0.17, marker.routed ? '#AB806E' : color);
      if (selected) surface.ribbon(joinRing(outline(width + 0.19, depth + 0.19)), 0.24, 0.20, ivory);
    } else {
      const perimeter = ring(side === 'enemy' ? 3.35 : 3.12, sides);
      surface.disc(origin, 2.83, 0.16, tint(color, 0.56), sides);
      surface.ribbon(joinRing(perimeter), 0.18, 0.18, marker.routed ? '#AB806E' : color);
      if (selected) surface.ribbon(joinRing(ring(side === 'enemy' ? 3.78 : 3.55, sides)), 0.27, 0.22, ivory);
    }
    if (marker.commander && !marker.routed) standard(surface, ivory, 0.55, marker.faction);
  }
  return surface.mesh(`${kind} ${marker.id}`, scene, material);
}

function mounted(kind: string | undefined) {
  return kind === 'R' || kind === 'RS' || kind === 'RB' || kind === 'RW';
}

function mountedFigure(surface: Surface, kind: string | undefined, cloak: string, skin: string, detailed: boolean) {
  const shell: Point[] = [[0, -0.68], [-0.47, -0.38], [-0.54, 0.35], [-0.31, 0.78], [0.31, 0.78], [0.54, 0.35], [0.47, -0.38]];
  surface.prism(shell, 0.30, 0.79, '#3F4532');
  surface.prism(shell.map(([x, y]) => [x * 0.90, y * 0.83]), 0.78, 0.87, cloak);
  surface.tower([0, -0.63], 0.34, 0.67, 0.31, 0.26, '#54583B', detailed ? 5 : 4);
  surface.ribbon([[0, -0.45], [0, 0.64]], 0.08, 0.875, '#C7B178');
  for (const side of [-1, 1]) {
    for (const z of [-0.38, 0.08, 0.53]) {
      const knee: Vertex = [side * 0.64, z - 0.08, 0.36];
      timber(surface, [side * 0.29, z, 0.55], knee, 0.11, '#6F6747');
      if (detailed) timber(surface, knee, [side * 0.73, z + 0.12, 0.12], 0.10, '#414135');
    }
    surface.ribbon([[side * 0.15, -0.69], [side * 0.20, -0.89], [side * 0.10, -1.02]], 0.065, 0.64, ivory);
  }
  surface.tower([0, 0.14], 0.83, 1.31, 0.27, 0.20, tint(cloak, 0.83), detailed ? 5 : 4);
  surface.tower([0, 0.08], 1.29, 1.67, 0.22, 0.18, skin, detailed ? 6 : 4);
  surface.tower([0, 0.12], 1.58, 1.76, 0.23, 0.11, cloak, detailed ? 5 : 4);

  if (kind === 'RS') {
    timber(surface, [0.35, 0.62, 1.29], [0.35, -1.25, 1.41], 0.095, '#B18956');
    surface.triangle([0.24, -1.21, 1.40], [0.46, -1.21, 1.40], [0.35, -1.58, 1.49], '#E5DEC8');
  } else if (kind === 'RB') {
    surface.ribbon([[-0.51, -0.25], [-0.26, -0.56], [0, -0.75], [0.26, -0.56], [0.49, -0.25]], 0.11, 1.35, ivory);
    surface.ribbon([[-0.51, -0.25], [0.49, -0.25]], 0.04, 1.36, '#E2D6AF');
    surface.box([0.27, 0.35], 0.17, 0.56, 1.02, 1.19, '#825839', -0.19);
  } else {
    timber(surface, [0.31, -0.05, 1.23], [0.59, -0.77, 1.63], 0.15, '#E7DEC2');
    surface.tower([-0.38, -0.16], 1.02, 1.18, 0.26, 0.20, '#856548', 6);
    surface.disc([-0.38, -0.16], 0.14, 1.19, cloak, 6);
  }
}

function siegeWheel(surface: Surface, x: number, y: number) {
  const face = (width: number, radius: number): Vertex[] => ring(radius, 8)
    .map(([a, b]) => [x + width, y + a, 0.48 + b]);
  const inside = face(-0.13, 0.43);
  const outside = face(0.13, 0.43);
  const center: Vertex = [x + 0.13, y, 0.48];
  for (let index = 0; index < outside.length; index += 1) {
    const next = (index + 1) % outside.length;
    surface.quad(inside[index], outside[index], outside[next], inside[next], index < 3 ? '#605140' : '#42392F');
    surface.triangle(center, outside[index], outside[next], index % 2 === 0 ? '#946F4F' : '#75553B');
    surface.triangle([x - 0.13, y, 0.48], inside[index], inside[next], '#795B40');
  }
}

function siegeEngine(surface: Surface, kind: 'RAM' | 'BAL', cloak: string) {
  const ram = kind === 'RAM';
  const ends = ram ? 0.81 : 0.64;
  surface.box(origin, ram ? 1.48 : 1.25, ram ? 2.45 : 1.74, 0.34, 0.64, '#775438');
  for (const x of [-0.77, 0.77]) for (const y of [-ends, ends]) siegeWheel(surface, x, y);
  if (ram) {
    for (const x of [-0.61, 0.61]) for (const y of [-0.88, 0.88]) {
      surface.box([x, y], 0.18, 0.18, 0.48, 1.49, '#684931');
    }
    surface.box([0, -0.25], 0.51, 2.75, 0.70, 1.11, '#AD8558');
    surface.box([0, -1.63], 0.60, 0.43, 0.68, 1.14, '#756D5D');
    const left: Vertex = [-0.91, -1.15, 1.38];
    const right: Vertex = [0.91, -1.15, 1.38];
    const ridge: Vertex = [0, -1.15, 1.89];
    surface.quad(left, ridge, [0, 1.16, 1.89], [-0.91, 1.16, 1.38], '#9D734B');
    surface.quad(ridge, right, [0.91, 1.16, 1.38], [0, 1.16, 1.89], '#B08754');
    surface.triangle(left, right, ridge, cloak);
    surface.triangle([-0.91, 1.16, 1.38], [0.91, 1.16, 1.38], [0, 1.16, 1.89], tint(cloak, 0.83));
    surface.ribbon([[0, -1.17], [0, 1.18]], 0.15, 1.915, '#DFB987');
  } else {
    surface.box(origin, 0.65, 1.18, 0.58, 0.85, cloak);
    surface.box([0, -0.07], 0.36, 2.35, 0.76, 1.12, '#AF8050');
    surface.ribbon([[-1.43, -0.01], [-0.85, -0.69], [0, -0.96], [0.85, -0.69], [1.43, -0.01]], 0.24, 1.17, '#C3945D');
    surface.ribbon([[-1.43, -0.01], [0, 0.60], [1.43, -0.01]], 0.095, 1.18, '#E1C796');
    surface.ribbon([[0, 0.60], [0, -1.44]], 0.10, 1.20, '#DFD9BE');
    surface.triangle([-0.14, -1.31, 1.20], [0.14, -1.31, 1.20], [0, -1.57, 1.20], '#E5DFCB');
  }
}

function model(marker: BoardMarker, scene: Scene, material: StandardMaterial, detailed: boolean) {
  const surface = new Surface();
  const species = marker.faction ?? (marker.side === 'enemy' ? 2 : 1);
  const skin = ['#C6B392', '#A9BE67', '#EFAB7A', '#B68560', '#E3E4CD', '#AD9BC8', '#AE805E'][species] ?? '#C6B392';
  const cloak = marker.color;
  const isSpear = marker.unitType === 'P';
  const isArcher = marker.unitType === 'B';
  const isEngineer = marker.unitType === 'ENG';
  if (marker.unitType === 'RAM' || marker.unitType === 'BAL') {
    siegeEngine(surface, marker.unitType, cloak);
  } else if (marker.unitType === 'S') {
    surface.box(origin, 1.18, 1.37, 0.34, 0.86, '#89694E');
    surface.box([0, 0.19], 1.09, 0.93, 0.88, 1.39, cloak);
    for (const x of [-0.69, 0.69]) for (const z of [-0.46, 0.49]) {
      surface.tower([x, z], 0.1, 0.37, 0.31, 0.29, '#59493A', 8);
    }
  } else if (mounted(marker.unitType)) {
    mountedFigure(surface, marker.unitType, cloak, skin, detailed);
  } else {
    if (detailed) {
      surface.box([-0.16, 0], 0.14, 0.28, 0.03, 0.43, '#574632');
      surface.box([0.16, 0], 0.14, 0.28, 0.03, 0.43, '#574632');
    } else surface.box(origin, 0.42, 0.27, 0.03, 0.43, '#574632');
    surface.tower(origin, 0.35, 0.89, 0.34, 0.28, cloak, detailed ? 6 : 4);
    surface.tower([0, -0.07], 0.85, 1.27, 0.29, 0.25, skin, detailed ? 7 : 5);
    if (marker.unitType === 'H') surface.box(origin, 0.91, 0.43, 0.68, 0.9, tint(cloak, 0.76));
    if (species === 4) {
      surface.tower([0, -0.08], 1.09, 1.56, 0.13, 0.10, skin, detailed ? 6 : 4);
      surface.ribbon([[0, -0.09], [0, -0.44]], 0.10, 1.48, '#D3A14C');
    } else if (species === 5) {
      surface.ribbon([[0, -0.31], [0, 0.31]], 0.15, 1.35, cloak);
    } else if (species === 6 || species === 3) {
      for (const x of [-0.22, 0.22]) surface.tower([x, 0.10], 1.17, 1.38, 0.115, 0.09, skin, detailed ? 7 : 4);
    }
    if (isEngineer) {
      surface.tower([0, -0.07], 1.19, 1.43, 0.32, 0.20, '#BD985E', 6);
      surface.box([0, 0.31], 0.53, 0.31, 0.55, 1.09, '#8C6644');
      surface.ribbon([[-0.33, 0.28], [0.33, 0.28]], 0.15, 1.10, ivory);
      timber(surface, [0.38, 0.31, 0.63], [0.36, -0.38, 1.29], 0.09, '#BD985E');
      surface.box([0.37, -0.40], 0.40, 0.13, 1.23, 1.42, '#D3CEBA', 0.19);
    } else if (isArcher) {
      surface.tower([0, -0.05], 1.14, 1.40, 0.31, 0.11, tint(cloak, 0.78), detailed ? 6 : 4);
      surface.ribbon([[0.3, -0.42], [0.47, 0], [0.30, 0.33]], 0.038, 0.94, '#DEC08A');
    } else {
      for (const x of [-0.19, 0.19]) surface.tower([x, -0.102], 1.19, 1.35, 0.085, 0.055, skin, 4);
      const width = isSpear ? 0.047 : 0.086;
      const height = isSpear ? 1.78 : 1.05;
      surface.box([0.37, -0.12], width, 0.06, 0.42, height, isSpear ? '#795B40' : '#D9CA9D');
      if (isSpear) surface.tower([0.37, -0.12], 1.70, 1.99, 0.106, 0.009, '#D4CEB7', 4);
    }
    if (detailed && !isEngineer) surface.box([-0.30, -0.10], 0.18, isSpear ? 0.18 : 0.28, 0.53, 0.89, tint(cloak, 0.77));
  }
  const mesh = surface.mesh(`figurines ${marker.id}`, scene, material);
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.doNotSyncBoundingInfo = true;
  return mesh;
}

interface Actor {
  marker: BoardMarker;
  point: Point;
  badge: Mesh;
  model?: Mesh;
  distantModel?: Mesh;
  nearModel?: Mesh;
  wake?: Mesh;
  wakeStrength?: number;
  matrices?: Float32Array;
  lastPose?: readonly (number | boolean)[];
  travel?: { points: readonly Point[]; offset: readonly number[]; total: number; elapsed: number; duration: number };
  capacity: number;
  groundRanks?: FormationRanks;
  wallRanks?: FormationRanks;
  heading: number;
  phase: number;
  visualKey: string;
}

interface FormationRanks {
  offsets: readonly Point[];
  scale: number;
}

function figureCapacity(marker: BoardMarker) {
  if (marker.kind !== 'unit') return 0;
  return marker.figures ?? (marker.commander ? BATTLE_COMMANDER_GUARD.figures : LAND_UNITS[marker.unitType as LandUnitKind]?.figures ?? 20);
}

function rankSpacing(marker: BoardMarker, capacity: number, onWall: boolean) {
  const expanded = capacity >= 40;
  if (onWall) return expanded ? { files: 11, gap: 0.39, rankGap: 0.25, scale: 0.72 }
    : { files: 7, gap: 0.45, rankGap: 0.36, scale: 0.78 };
  if (marker.commander) return { files: 3, gap: 0.94, rankGap: 0.95, scale: 1 };
  if (mounted(marker.unitType)) return expanded ? { files: 8, gap: 0.93, rankGap: 1.03, scale: 0.62 }
    : { files: 4, gap: 1.53, rankGap: 1.62, scale: 1 };
  if (marker.unitType === 'P') return expanded ? { files: 10, gap: 0.55, rankGap: 0.70, scale: 0.85 }
    : { files: 6, gap: 0.87, rankGap: 0.79, scale: 1 };
  if (expanded) return { files: marker.unitType === 'B' ? 9 : 8, gap: 0.65, rankGap: 0.59, scale: 0.85 };
  return { files: 5, gap: 0.94, rankGap: 0.79, scale: 1 };
}

function formationRanks(marker: BoardMarker, capacity: number, onWall: boolean): FormationRanks {
  const { files, gap, rankGap, scale } = rankSpacing(marker, capacity, onWall);
  const rows = Math.max(1, Math.ceil(capacity / files));
  const width = Math.floor(capacity / rows);
  const remainder = capacity % rows;
  const offsets: Point[] = [];
  for (let row = 0; row < rows; row += 1) {
    const count = width + (row < remainder ? 1 : 0);
    const positionInRow = Array.from({ length: count }, (_, index) => (index - (count - 1) / 2) * gap);
    // Survivors in an incomplete rank remain centered as strength falls.
    positionInRow.sort((a, b) => Math.abs(a) - Math.abs(b));
    const depth = (row - (rows - 1) / 2) * rankGap;
    for (const column of positionInRow) offsets.push([column, depth]);
  }
  return { offsets, scale };
}

function glyphKey(marker: BoardMarker) {
  if (marker.kind === 'structure') return `${marker.kind}/${marker.structure}/${marker.structureWidth}/${marker.structureDepth}`;
  return `${marker.kind}/${marker.color}/${marker.side}/${marker.selected}/${marker.count === 1}/${marker.commander}/${marker.routed}/${atWall(marker)}/${!!marker.climbing}`;
}

function atWall(marker: BoardMarker) {
  return marker.kind === 'unit' && (!!marker.climbing || (marker.elevation ?? 0) > 0.05);
}

export function markerPoint(marker: BoardMarker): Point {
  if (marker.kind === 'city') return offset(marker.point, -1.65, -1.3);
  if (marker.kind === 'army') return offset(marker.point, 2.25, 1.5);
  return marker.point;
}

function makeActor(marker: BoardMarker, scene: Scene, material: StandardMaterial): Actor {
  const actor: Actor = {
    marker, point: markerPoint(marker), badge: badge(marker, scene, material),
    heading: marker.heading ?? 0, phase: 0, capacity: 0, visualKey: glyphKey(marker),
  };
  if (marker.kind === 'unit') {
    actor.capacity = figureCapacity(marker);
    actor.groundRanks = formationRanks(marker, actor.capacity, false);
    actor.wallRanks = formationRanks(marker, actor.capacity, true);
    actor.model = actor.distantModel = model(marker, scene, material, false);
    actor.matrices = new Float32Array(actor.capacity * 16);
    actor.model.thinInstanceSetBuffer('matrix', actor.matrices, 16, false);
  } else if (marker.kind === 'fleet' && marker.unitType) {
    const surface = new Surface();
    for (const sign of [-1, 1]) {
      surface.ribbon([[sign * 0.26, 1.53], [sign * 0.77, 2.93], [sign * 1.35, 3.78]], 0.14, 0.19, '#A6C6AD');
      surface.ribbon([[sign * 0.33, 2.05], [sign * 0.67, 2.67]], 0.075, 0.20, '#CBD7B3');
    }
    actor.wake = surface.mesh(`wake ${marker.id}`, scene, material);
    actor.wake.setEnabled(false);
  }
  return actor;
}

function beginTravel(actor: Actor, marker: BoardMarker) {
  if (distance(actor.marker.point, marker.point) < 0.02) return;
  if (!marker.previousPoint) { actor.travel = undefined; return; }
  const end = markerPoint(marker);
  const path = marker.movementPath?.slice(1).map((point) => markerPoint({ ...marker, point })) ?? [];
  if (path.length && distance(path[path.length - 1], end) > 0.05) {
    // Contact can stop the group on an intermediate leg of the confirmed route.
    const candidates = [actor.point, ...path];
    let nearest = Infinity;
    let endIndex = 0;
    for (let index = 1; index < candidates.length; index += 1) {
      const [a, b] = [candidates[index - 1], candidates[index]];
      const length = distance(a, b);
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const progress = length ? Math.max(0, Math.min(1, ((end[0] - a[0]) * dx + (end[1] - a[1]) * dy) / (length * length))) : 0;
      const dist = distance([a[0] + dx * progress, a[1] + dy * progress], end);
      if (dist < nearest) { nearest = dist; endIndex = index - 1; }
    }
    if (nearest < 1) path.splice(endIndex);
  }
  const points = [actor.point, ...path, end].filter((point, index, list) => index === 0 || distance(point, list[index - 1]) > 0.02);
  const offset = [0];
  for (let index = 1; index < points.length; index += 1) offset.push(offset[index - 1] + distance(points[index - 1], points[index]));
  const total = offset[offset.length - 1];
  if (total) actor.travel = { points, offset, total, elapsed: 0, duration: Math.min(0.90, 0.30 + total * 0.0045) };
}

function travelPoint(actor: Actor, delta: number, paused: boolean, otherwise: Point): Point | undefined {
  const travel = actor.travel;
  if (!travel) return undefined;
  travel.elapsed += delta;
  if (paused || travel.elapsed >= travel.duration) {
    actor.travel = undefined;
    return otherwise;
  }
  const fraction = Math.min(1, travel.elapsed / travel.duration);
  const traveled = (fraction * fraction * (3 - 2 * fraction)) * travel.total;
  const found = travel.offset.findIndex((length) => length > traveled);
  const index = found < 1 ? travel.points.length - 1 : found;
  const [a, b] = [travel.points[index - 1], travel.points[index]];
  const t = (traveled - travel.offset[index - 1]) / (travel.offset[index] - travel.offset[index - 1]);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export class Actors {
  private items = new Map<string, Actor>();
  private route?: Mesh;
  private routeKey?: string;
  private tradeRoute?: Mesh;
  private tradeRouteKey?: string;
  private deploymentGhost?: { preview: Mesh; blocked: Mesh };
  private readonly matrix = new Matrix();
  private readonly rotation = new Quaternion();
  private readonly position = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);

  constructor(private readonly scene: Scene, private readonly material: StandardMaterial,
    private readonly heightAt: (point: Point) => number = boardSurfaceHeight) {}

  positionOf(marker: BoardMarker) { return this.items.get(marker.id)?.point ?? markerPoint(marker); }

  setMarkers(markers: readonly BoardMarker[]) {
    const liveIds = new Set(markers.map(({ id }) => id));
    for (const [id, actor] of this.items) {
      if (liveIds.has(id)) continue;
      actor.badge.dispose();
      actor.distantModel?.dispose();
      actor.nearModel?.dispose();
      actor.wake?.dispose();
      this.items.delete(id);
    }
    for (const marker of markers) {
      const actor = this.items.get(marker.id);
      if (!actor || actor.marker.unitType !== marker.unitType || actor.marker.kind !== marker.kind ||
          actor.capacity !== figureCapacity(marker) || !!actor.marker.commander !== !!marker.commander ||
          actor.marker.color !== marker.color || actor.marker.side !== marker.side || actor.marker.faction !== marker.faction) {
        actor?.badge.dispose();
        actor?.distantModel?.dispose();
        actor?.nearModel?.dispose();
        actor?.wake?.dispose();
        this.items.set(marker.id, makeActor(marker, this.scene, this.material));
        continue;
      }
      if (glyphKey(marker) !== actor.visualKey) {
        actor.badge.dispose();
        actor.badge = badge(marker, this.scene, this.material);
        actor.visualKey = glyphKey(marker);
      }
      beginTravel(actor, marker);
      actor.marker = marker;
    }
  }

  setDeploymentGhost(point?: Point, allowed = true) {
    if (!this.deploymentGhost && point) {
      const preview = new Surface();
      const blocked = new Surface();
      preview.ribbon(joinRing(ring(2.9, 14)), 0.22, 0.46, ivory);
      preview.ribbon(joinRing(ring(1.95, 4)), 0.08, 0.46, '#E2B56D');
      blocked.ribbon(joinRing(ring(2.9, 14)), 0.22, 0.46, '#F2A18F');
      for (let index = -3; index <= 3; index += 1) {
        const x = index * 0.55;
        blocked.ribbon([[x - 1.09, -1.02], [x + 1.09, 1.02]], 0.13, 0.46, '#D88D72');
      }
      this.deploymentGhost = { preview: preview.mesh('Tentative deployment', this.scene, this.material),
        blocked: blocked.mesh('Deployment outside accessible terrain', this.scene, this.material) };
    }
    if (!this.deploymentGhost) return;
    const { preview, blocked } = this.deploymentGhost;
    preview.setEnabled(!!point && allowed);
    blocked.setEnabled(!!point && !allowed);
    if (point) (allowed ? preview : blocked).position.set(point[0], this.heightAt(point), -point[1]);
  }

  setRoute(points: readonly Point[] | undefined, campaign: boolean) {
    const key = points?.join('/');
    if (key === this.routeKey) return;
    this.routeKey = key;
    this.route?.dispose();
    if (!points?.length) return;
    const surface = new Surface();
    const radius = campaign ? 0.52 : 0.33;
    for (let index = 1; index < points.length; index += 1) {
      const from = points[index - 1];
      const to = points[index];
      const length = distance(from, to);
      const skips = Math.max(1, Math.ceil(length / (campaign ? 2.7 : 1.55)));
      for (let dot = 0; dot < skips; dot += 1) {
        const fraction = dot / skips;
        const point: Point = [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction];
        const elevation = this.heightAt(point);
        surface.disc(point, radius * 1.28, elevation + 0.48, '#665436', 6);
        surface.disc(point, radius, elevation + 0.49, ivory, 6);
      }
    }
    const target = points[points.length - 1];
    const height = this.heightAt(target) + 0.51;
    const marker = ring(radius * 3.5, 4).map(([x, y]) => offset(target, x, y));
    surface.ribbon(joinRing(marker), radius * 0.46, height, ivory);
    surface.disc(target, radius, height, '#E2B161', 6);
    this.route = surface.mesh('planned path', this.scene, this.material);
  }

  setTradeRoute(points: readonly Point[] | undefined, open: boolean) {
    const key = points?.length ? `${open}/${points.join('/')}` : undefined;
    if (key === this.tradeRouteKey) return;
    this.tradeRouteKey = key;
    this.tradeRoute?.dispose();
    if (!points?.length) return;
    const shade = open ? '#ABDFCD' : '#E5A282';
    const shadow = open ? '#285649' : '#754438';
    const surface = new Surface();
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1];
      const end = points[index];
      const length = distance(start, end);
      if (!length) continue;
      const pointAt = (progress: number): Point => [start[0] + (end[0] - start[0]) * progress / length,
        start[1] + (end[1] - start[1]) * progress / length];
      for (let walked = 0; walked < length; walked += 5.2) {
        const segment = [pointAt(walked), pointAt(Math.min(length, walked + 2.85))];
        surface.ribbon(segment, 0.96, 0.27, shadow, true);
        surface.ribbon(segment, 0.54, 0.29, shade, true);
      }
    }
    const target = points[points.length - 1];
    if (open) surface.ribbon(joinRing(ring(1.7, 10).map(([x, y]) => offset(target, x, y))), 0.39, 0.30, shade);
    else {
      surface.ribbon([offset(target, -1.6, -1.6), offset(target, 1.6, 1.6)], 0.53, 0.31, shade);
      surface.ribbon([offset(target, -1.6, 1.6), offset(target, 1.6, -1.6)], 0.53, 0.31, shade);
    }
    this.tradeRoute = surface.mesh('shipping lane', this.scene, this.material);
  }

  private updateDetail(actor: Actor, pixels: number) {
    const kind = actor.marker.unitType;
    if (!actor.model || !actor.matrices || kind === 'S' || kind === 'RAM' || kind === 'BAL') return;
    const isNear = actor.model === actor.nearModel;
    const dense = actor.capacity >= 40;
    const near = isNear ? pixels >= (dense ? 31 : 24) : pixels > (dense ? 40 : 32);
    if (isNear === near) return;
    if (near && !actor.nearModel) {
      actor.nearModel = model(actor.marker, this.scene, this.material, true);
      actor.nearModel.thinInstanceSetBuffer('matrix', actor.matrices, 16, false);
    }
    actor.model.setEnabled(false);
    actor.model = near ? actor.nearModel : actor.distantModel;
    actor.lastPose = undefined;
  }

  frame(delta: number, paused: boolean, inView: (point: Point) => boolean, pixels: number) {
    let needsAnimation = false;
    for (const actor of this.items.values()) {
      const { marker, badge, matrices, capacity, wake } = actor;
      const point = markerPoint(marker);
      const moving = !!((actor.model || wake) && (marker.moving || marker.climbing) && !paused);
      const blend = moving ? Math.min(1, delta * 28) : 1;
      actor.point = travelPoint(actor, delta, paused, point) ??
        [actor.point[0] + (point[0] - actor.point[0]) * blend, actor.point[1] + (point[1] - actor.point[1]) * blend];
      const heading = marker.heading ?? actor.heading;
      const turn = Math.atan2(Math.sin(heading - actor.heading), Math.cos(heading - actor.heading));
      actor.heading += turn * blend;
      const elevated = atWall(marker);
      const elevation = marker.kind === 'fleet' ? 0 : this.heightAt(actor.point) + (marker.elevation ?? 0);
      const formationHeading = elevated ? marker.wallHeading ?? actor.heading : actor.heading;
      badge.position.set(actor.point[0], elevation, -actor.point[1]);
      if ((marker.kind === 'fleet' || marker.kind === 'structure') && marker.heading !== undefined) badge.rotation.y = actor.heading;
      if (marker.kind === 'unit') badge.rotation.y = elevated || capacity >= 40 ? formationHeading : 0;
      const alive = (marker.strength ?? 100) > 0 || (!actor.model && !wake);
      const visible = alive && ((!actor.model && !wake) || inView(actor.point));
      badge.setEnabled(visible);
      needsAnimation ||= (moving && visible) || !!actor.travel;
      if (wake) {
        const strength = actor.wakeStrength ?? 0;
        actor.wakeStrength = paused ? strength : moving ? Math.min(0.82, strength + delta * 5) : Math.max(0, strength - delta * 2.9);
        wake.setEnabled(visible && actor.wakeStrength > 0);
        if (wake.isEnabled()) {
          wake.position.copyFrom(badge.position);
          wake.rotation.y = actor.heading;
          wake.visibility = actor.wakeStrength;
          needsAnimation ||= !paused;
        }
      }
      if (visible) this.updateDetail(actor, pixels);
      const model = actor.model;
      const ranks = elevated ? actor.wallRanks : actor.groundRanks;
      if (!model || !matrices || !ranks) continue;
      if (moving) actor.phase += delta * 12;
      model.setEnabled(visible);
      if (!visible) continue;
      const count = Math.min(marker.climbing ? 4 : capacity, Math.max(1, Math.ceil((marker.strength ?? 100) * capacity / 100)));
      const pose = [actor.point[0], actor.point[1], actor.heading, actor.phase, count, moving, elevation, formationHeading, elevated, !!marker.climbing];
      if (actor.lastPose?.every((value, index) => value === pose[index])) continue;
      actor.lastPose = pose;
      const heavyEngine = marker.unitType === 'RAM' || marker.unitType === 'BAL';
      const cos = Math.cos(formationHeading);
      const sin = Math.sin(formationHeading);
      this.scale.setAll(ranks.scale);
      const [x, y] = actor.point;
      for (let index = 0; index < count; index += 1) {
        const [column, row] = marker.climbing ? [0, (index - (count - 1) / 2) * 0.23] : ranks.offsets[index];
        const wave = Math.sin(actor.phase + index * 2.39);
        const pitch = marker.climbing ? -0.22 + wave * 0.04 : moving ? wave * (heavyEngine ? 0.035 : 0.09) : 0.02;
        const climbSpacing = marker.climbing ? (count - 1 - index) * 0.27 : 0;
        const height = 0.18 + climbSpacing + (moving ? Math.abs(wave) * (elevated || heavyEngine ? 0.035 : 0.14) : 0);
        const figure: Point = [x + column * cos - row * sin, y + column * sin + row * cos];
        const base = elevated || this.heightAt === boardSurfaceHeight ? elevation : this.heightAt(figure);
        this.position.set(figure[0], height + base, -figure[1]);
        Quaternion.RotationYawPitchRollToRef(actor.heading, pitch, 0, this.rotation);
        Matrix.ComposeToRef(this.scale, this.rotation, this.position, this.matrix);
        this.matrix.copyToArray(matrices, index * 16);
      }
      model.thinInstanceCount = count;
      model.thinInstanceBufferUpdated('matrix');
    }
    return needsAnimation;
  }
}
