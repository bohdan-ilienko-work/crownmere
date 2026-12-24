import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';
import type { Point } from '@crownmere/simulation';
import { atWall, figureKind, hasDagger, mounted, type BoardMarker } from './actor-markers';
import { Surface, joinRing, offset, tint } from './geometry';
import { drawBattleMonument } from './battle-monuments';
import { drawMountedTrooper, drawTrooper, type TrooperStyle } from './figurines';
import { drawLobArtillery } from './siege-artillery';
import { tacticalShip } from './tactical-ships';

const origin = [0, 0] as const;
export const ivory = '#F5DE9C';
const dark = '#344236';
export const shipScale = .79;

export function ring(radius: number, sides: number, startAngle = 0): Point[] {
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
  [[[-0.65, -0.5], [0, 0.46], [0.65, -0.5]], [[0, 0.46], [0, 0.69]]],
  [[[-0.65, -0.4], [0, 0.5], [0.65, -0.4]], [[-0.4, -0.55], [0, 0.03], [0.4, -0.55]]],
  [[[-0.72, 0.25], [-0.36, 0.48], [0, 0.25], [0.36, 0.48], [0.72, 0.25]],
    [[-0.72, -0.11], [-0.36, 0.12], [0, -0.11], [0.36, 0.12], [0.72, -0.11]],
    [[-0.72, -0.47], [-0.36, -0.24], [0, -0.47], [0.36, -0.24], [0.72, -0.47]]],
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

export type Vertex = readonly [x: number, y: number, height: number];

function timber(surface: Surface, from: Vertex, to: Vertex, width: number, shade: Parameters<Surface['triangle']>[3]) {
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
  if (marker.structure === 'ladder') {
    // One rigid mesh, hinged at its foot. No geometry rebuilds as the crew raises it.
    const length = marker.structureDepth ?? 4;
    for (const x of [-0.45, 0.45]) {
      surface.box([x, -length / 2], 0.14, length, 0, 0.15, '#90552C');
      for (const end of [0.18, length - 0.24]) surface.box([x, -end], 0.17, 0.14, -0.02, 0.17, '#453932');
    }
    const count = Math.ceil(length / 0.38);
    for (let i = 1; i < count; i++) surface.box([0, -length * i / count], 1.08, 0.12, 0.08, 0.2, '#DBAC69');
    return;
  }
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

export function createActorBadge(marker: BoardMarker, scene: Scene, material: Material) {
  const surface = new Surface();
  const { kind, color, side, selected } = marker;
  if (kind === 'structure') {
    fieldwork(surface, marker);
  } else if (kind === 'battle-monument') {
    drawBattleMonument(surface, color, selected, marker.monumentAtSea);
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
    // At deployment ships are close enough for full rings to overlap.
    // Keep a small heading mark on the bow, and outline only the selection.
    if (selected) {
      surface.ribbon(joinRing(ring(2.75, 24)), .19, .23, ivory);
    } else {
      const bow = marker.unitType === 'swift' ? -2.91 : -2.48;
      const tip: Point[] = side === 'enemy' ? [[-.64, bow+.53], [0, bow], [.64, bow+.53]]
        : [[-.64, bow+.29], [-.31, bow+.08], [0, bow], [.31, bow+.08], [.64, bow+.29]];
      surface.ribbon(tip, .22, .23, tint(color, 1.3));
    }
    tacticalShip(surface, marker.unitType, color);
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
    if (!atWall(marker)) {
      if (selected) {
        const perimeter = joinRing(ring(1.04, 20));
        surface.ribbon(perimeter, 0.072, 0.16, '#4D4634');
        surface.ribbon(perimeter, 0.044, 0.19, ivory);
      } else {
        const shade = marker.routed ? '#AB806E' : tint(color, 0.84);
        for (let side = 0; side < 4; side += 1) {
          const arc = ring(1.04, 24, (side * 6 + 2) * Math.PI / 12).slice(0, 3);
          surface.ribbon(arc, 0.058, 0.18, shade);
        }
      }
    } else if (selected && !marker.climbing) {
      surface.ribbon(joinRing(ring(0.94, 16)), 0.095, 0.06, ivory);
    }
    if (marker.commander && !marker.routed) standard(surface, ivory, 0.37, marker.faction);
  }
  const mesh = surface.mesh(`${kind} ${marker.id}`, scene, material);
  if (kind === 'fleet' && marker.unitType) mesh.scaling.setAll(shipScale);
  return mesh;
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

function siegeEngine(surface: Surface, kind: 'RAM' | 'BAL', cloak: string, detailed: boolean) {
  const ram = kind === 'RAM';
  const ends = ram ? 0.81 : 0.64;
  surface.box(origin, ram ? 1.48 : 1.25, ram ? 2.45 : 1.74, 0.34, 0.64, '#775438');
  for (const x of [-0.77, 0.77]) for (const y of [-ends, ends]) siegeWheel(surface, x, y);
  if (ram) {
    for (const x of [-0.61, 0.61]) for (const y of [-0.88, 0.88]) {
      surface.box([x, y], 0.18, 0.18, 0.48, 1.49, '#684931');
    }
    surface.box([0, -0.25], 0.51, 2.75, 0.70, 1.11, '#AD8558');
    surface.box([0, -1.63], 0.60, 0.43, 0.68, 1.14, '#8F7350');
    surface.box([0, -1.86], 0.35, 0.15, 0.77, 1.05, '#C59951');
    for (const x of [-0.27, 0.27]) {
      surface.box([x, -1.68], 0.16, 0.19, 0.84, 1.24, '#BE9355');
      surface.box([x, -1.78], 0.13, 0.07, 0.80, 1.03, '#D4AA62');
    }
    const left: Vertex = [-0.91, -1.15, 1.38];
    const right: Vertex = [0.91, -1.15, 1.38];
    const ridge: Vertex = [0, -1.15, 1.89];
    surface.quad(left, ridge, [0, 1.16, 1.89], [-0.91, 1.16, 1.38], tint(cloak, 0.68));
    surface.quad(ridge, right, [0.91, 1.16, 1.38], [0, 1.16, 1.89], tint(cloak, 0.90));
    surface.triangle(left, right, ridge, cloak);
    surface.triangle([-0.91, 1.16, 1.38], [0.91, 1.16, 1.38], [0, 1.16, 1.89], tint(cloak, 0.83));
    surface.ribbon([[0, -1.17], [0, 1.18]], 0.15, 1.915, '#DFB987');
    for (const x of [-0.9, 0.9]) surface.box([x, 0], 0.12, 2.35, 1.345, 1.455, '#A98656');
    if (detailed) for (const y of [-0.8, -0.37, 0.06, 0.49, 0.92]) {
      timber(surface, [-0.885, y, 1.415], [0, y, 1.928], 0.040, tint(cloak, 1.10));
      timber(surface, [0, y, 1.928], [0.885, y, 1.415], 0.040, tint(cloak, 1.20));
    }
  } else {
    surface.box(origin, 0.65, 1.18, 0.58, 0.85, cloak);
    surface.box([0, -0.07], 0.36, 2.35, 0.76, 1.12, '#AF8050');
    surface.ribbon([[-1.43, -0.01], [-0.85, -0.69], [0, -0.96], [0.85, -0.69], [1.43, -0.01]], 0.24, 1.17, '#C3945D');
    surface.ribbon([[-1.43, -0.01], [0, 0.60], [1.43, -0.01]], 0.095, 1.18, '#E1C796');
    surface.ribbon([[0, 0.60], [0, -1.44]], 0.10, 1.20, '#DFD9BE');
    surface.triangle([-0.14, -1.31, 1.20], [0.14, -1.31, 1.20], [0, -1.57, 1.20], '#E5DFCB');
  }
}

export function createUnitModel(marker: BoardMarker, scene: Scene, material: Material, detailed: boolean, shooting = false, climbing = false) {
  const surface = new Surface();
  const kind = figureKind(marker);
  const style: TrooperStyle = {
    faction: marker.faction === undefined ? marker.side === 'friendly' ? 1 : 0 : marker.faction ?? 0,
    kind, detailed, commander: marker.commander, climbing, closeCombat: hasDagger(marker), shooting,
  };
  const crew = { ...style, kind: 'ENG', commander: false };
  if (marker.unitType === 'CAT' || marker.unitType === 'TREB') {
    const trebuchet = marker.unitType === 'TREB';
    drawLobArtillery(surface, marker.unitType, marker.color, detailed);
    drawTrooper(surface, crew, [trebuchet ? 1.78 : 1.40, .46], .78);
    if (detailed) drawTrooper(surface, crew, [trebuchet ? -1.84 : -1.43, .83], .72);
  } else if (marker.unitType === 'RAM' || marker.unitType === 'BAL') {
    siegeEngine(surface, marker.unitType, marker.color, detailed);
    if (marker.unitType === 'RAM') drawTrooper(surface, crew, [0.69, 0.21], 0.70);
    else drawTrooper(surface, crew, [0.46, 0.63], 0.72, 0.12);
  } else if (marker.unitType === 'S') {
    surface.box(origin, 1.18, 1.37, 0.34, 0.86, '#89694E');
    surface.box([0, 0.19], 1.09, 0.93, 0.88, 1.39, marker.color);
    for (const x of [-0.69, 0.69]) for (const z of [-0.46, 0.49]) {
      surface.tower([x, z], 0.1, 0.37, 0.31, 0.29, '#59493A', 8);
    }
    drawTrooper(surface, crew, [0.38, -0.78], 0.68);
  } else if (mounted(kind)) {
    drawMountedTrooper(surface, style);
  } else {
    drawTrooper(surface, style);
  }
  const mesh = surface.mesh(`figurines ${marker.id}`, scene, material);
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.doNotSyncBoundingInfo = true;
  return mesh;
}
