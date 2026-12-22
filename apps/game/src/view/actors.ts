import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { Scene } from '@babylonjs/core/scene';
import { BATTLE_COMMANDER_GUARD, LAND_UNITS, battleUnitCombatKind, settlementElevation, tacticalCampContains, tacticalCampObstructs,
  type LandUnitKind, type Point, type SettlementPlan, type TacticalCampPlan } from '@crownmere/simulation';
import { Surface, distance, joinRing, offset, tint } from './geometry';
import { boardSurfaceHeight } from './terrain';
import { drawMountedTrooper, drawTrooper, type TrooperStyle } from './figurines';
import { climbFooting, unitInterval, wallFootings, type ClimbPath, type WallFooting } from './wall-troops';

export interface BoardMarker {
  id: string;
  point: Point;
  label?: string;
  /** A displaced tactical label could point to a different side of a wall. */
  labelAnchor?: 'above' | 'center';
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
  selectionEligible?: boolean;
  strength?: number;
  count?: number;
  previousPoint?: Point;
  movementPath?: readonly Point[];
  observedMarchMs?: number;
  unitType?: string;
  formation?: 'line' | 'column';
  pace?: 'walk' | 'run';
  dismounted?: boolean;
  closeCombat?: boolean;
  figures?: number;
  commander?: boolean;
  routed?: boolean;
  heading?: number;
  moving?: boolean;
  gateId?: string;
  elevation?: number;
  wallHeading?: number;
  wallStationId?: string;
  climbing?: boolean;
  climbingProgress?: number;
  climbingDirection?: 'up' | 'down' | 'assault';
  climbingEntryId?: string;
  climbingContested?: boolean;
  climbingContestedBy?: string;
  climbingRepelled?: boolean;
  structure?: 'stakes' | 'earthwork' | 'ladder';
  ladder?: { top: Point; height: number; progress: number };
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

type Vertex = readonly [x: number, y: number, height: number];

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
    surface.ribbon(joinRing(ring(2.75, side === 'enemy' ? 4 : 16)), 0.22, 0.23, selected ? ivory : color);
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
    const perimeter = ring(0.94, sides);
    if (!atWall(marker)) {
      surface.polygon(perimeter, 0.14, tint(color, 0.51));
      surface.ribbon(joinRing(perimeter), selected ? 0.115 : 0.096, 0.18,
        selected ? ivory : marker.routed ? '#AB806E' : color);
    } else if (selected && !marker.climbing) {
      surface.ribbon(joinRing(perimeter), 0.095, 0.06, ivory);
    }
    if (marker.commander && !marker.routed) standard(surface, ivory, 0.37, marker.faction);
  }
  return surface.mesh(`${kind} ${marker.id}`, scene, material);
}

function mounted(kind: string | undefined): kind is 'R' | 'RS' | 'RB' | 'RW' {
  return kind === 'R' || kind === 'RS' || kind === 'RB' || kind === 'RW';
}

function figureKind({ unitType, dismounted }: BoardMarker): string | undefined {
  return dismounted && mounted(unitType) ? battleUnitCombatKind({ kind: unitType, dismounted }) : unitType;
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

function model(marker: BoardMarker, scene: Scene, material: StandardMaterial, detailed: boolean) {
  const surface = new Surface();
  const kind = figureKind(marker);
  const style: TrooperStyle = {
    faction: marker.faction === undefined ? marker.side === 'friendly' ? 1 : 0 : marker.faction ?? 0,
    kind, detailed, commander: marker.commander, climbing: climbsLadder(marker), closeCombat: hasDagger(marker),
  };
  const crew = { ...style, kind: 'ENG', commander: false };
  if (marker.unitType === 'RAM' || marker.unitType === 'BAL') {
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

interface Actor {
  marker: BoardMarker;
  point: Point;
  displayPoint?: Point;
  displayElevation?: number;
  badge: Mesh;
  model?: Mesh;
  distantModel?: Mesh;
  nearModel?: Mesh;
  wake?: Mesh;
  wakeStrength?: number;
  matrices?: Float32Array;
  lastPose?: readonly (number | boolean)[];
  travel?: { points: readonly Point[]; offset: readonly number[]; total: number; elapsed: number; duration: number; startedAt?: number };
  capacity: number;
  groundRanks?: FormationRanks;
  passageRanks?: Map<number, FormationRanks>;
  passageId?: string;
  wallRanks?: FormationRanks;
  post?: WallFooting;
  climb?: ClimbPath;
  visualClimb?: number;
  heading: number;
  phase: number;
  spacing: number;
  visualKey: string;
}

interface FormationRanks {
  offsets: readonly Point[];
  extents: readonly Point[];
  scale: number;
}

interface VisibleFormation {
  ranks: FormationRanks;
  count: number;
  width: number;
  depth: number;
  figureWidth: number;
  figureDepth: number;
  compression: number;
  point: Point;
  elevation: number;
  cos: number;
  sin: number;
  passage?: { ranks: FormationRanks; amount: number; heading: number; shift: Point };
}

interface WallPassage {
  id: string;
  center: Point;
  tangent: Point;
  normal: Point;
  halfWidth: number;
  strength: number;
}

function figureCapacity(marker: BoardMarker) {
  if (marker.kind !== 'unit') return 0;
  return marker.figures ?? (marker.commander ? BATTLE_COMMANDER_GUARD.figures : LAND_UNITS[marker.unitType as LandUnitKind]?.figures ?? 20);
}

function rankSpacing(marker: BoardMarker, capacity: number) {
  const expanded = capacity >= 40;
  const kind = figureKind(marker);
  if (marker.commander) return { files: 3, gap: 0.94, rankGap: 0.95, scale: 1 };
  if (mounted(kind)) return expanded ? { files: 8, gap: 0.93, rankGap: 1.03, scale: 0.62 }
    : { files: 4, gap: 1.53, rankGap: 1.62, scale: 1 };
  if (kind === 'P') return expanded ? { files: 10, gap: 0.55, rankGap: 0.70, scale: 0.85 }
    : { files: 6, gap: 0.87, rankGap: 0.79, scale: 1 };
  if (expanded) return { files: kind === 'B' ? 9 : 8, gap: 0.65, rankGap: 0.59, scale: 0.85 };
  return { files: 5, gap: 0.94, rankGap: 0.79, scale: 1 };
}

function formationRanks(marker: BoardMarker, capacity: number, maxFiles = Infinity): FormationRanks {
  const { files: preferredFiles, gap, rankGap, scale } = rankSpacing(marker, capacity);
  const files = Math.min(preferredFiles, marker.formation === 'column' ? Math.min(4, Math.ceil(preferredFiles / 2)) : Infinity, maxFiles);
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
  return { offsets, extents: rankExtents(offsets), scale };
}

function rankExtents(offsets: readonly Point[]): Point[] {
  let across = 0;
  let depth = 0;
  return offsets.map(([x, y]): Point => {
    across = Math.max(across, Math.abs(x));
    depth = Math.max(depth, Math.abs(y));
    return [across, depth];
  });
}

function wallRanks(marker: BoardMarker, capacity: number, post?: WallFooting): FormationRanks {
  const { scale } = rankSpacing(marker, capacity);
  const gap = modelsExtent(figureKind(marker))[0] * scale;
  const bound = post?.tangentLimit ?? 1.16;
  const columns = Math.min(7, Math.floor(bound / gap) * 2 + 1);
  const closest = post?.closestRow ?? -0.07;
  const farthest = post?.farthestRow ?? 0.16;
  const secondRow = farthest - closest >= 0.20;
  const offsets = Array.from({ length: Math.min(capacity, columns * (secondRow ? 2 : 1)) }, (_, index): Point => {
    const file = index % columns;
    return [Math.ceil(file / 2) * (file % 2 ? -gap : gap), index < columns ? closest : farthest];
  });
  return { offsets, extents: rankExtents(offsets), scale };
}

function modelsExtent(kind?: string): Point {
  if (kind === 'RAM' || kind === 'BAL') return [1.50, kind === 'RAM' ? 1.94 : 1.80];
  if (kind === 'S') return [0.83, 1.28];
  if (kind === 'RS') return [0.86, 1.53];
  if (mounted(kind)) return [0.86, 1.31];
  return [kind === 'L' || kind === 'H' ? 0.79 : 0.67, 0.55];
}

function formationPassage(actor: Actor, passages: readonly WallPassage[], ranks: FormationRanks, count: number,
  figureAcross: number, figureInward: number): VisibleFormation['passage'] {
  if (count < 2 || !actor.marker.moving && !actor.passageId) return undefined;
  const { marker, point, heading, capacity } = actor;
  const [across] = ranks.extents[count - 1];
  const [x, y] = point;
  const forward = marker.heading ?? heading;
  const forwardX = Math.sin(forward);
  const forwardY = -Math.cos(forward);
  const { gap } = rankSpacing(marker, capacity);
  let best: VisibleFormation['passage'];
  let current: string | undefined;
  for (const { id, center: [cx, cy], tangent: [tx, ty], normal: [nx, ny], halfWidth } of passages) {
    const dx = x - cx;
    const dy = y - cy;
    if (Math.abs(dx) > 13 || Math.abs(dy) > 13) continue;
    const direction = nx * forwardX + ny * forwardY;
    const along = dx * tx + dy * ty;
    const depth = dx * nx + dy * ny;
    const aperture = halfWidth - 0.18 - figureAcross * ranks.scale;
    if (aperture >= across || Math.abs(along) > halfWidth + 1.15) continue;
    if (actor.passageId !== id) {
      if (Math.abs(direction) < 0.42) continue;
      const crossing = along - depth * (tx * forwardX + ty * forwardY) / direction;
      if (Math.abs(crossing) > halfWidth + 0.05) continue;
    }
    const files = Math.max(1, Math.floor(aperture * 2 / gap) + 1);
    actor.passageRanks ??= new Map();
    let narrowed = actor.passageRanks.get(files);
    if (!narrowed) {
      narrowed = formationRanks(marker, capacity, files);
      actor.passageRanks.set(files, narrowed);
    }
    const [narrowWidth, narrowDepth] = narrowed.extents[count - 1];
    const clearDepth = narrowDepth + figureInward * ranks.scale + 0.35;
    const blend = Math.max(0, Math.min(1, (clearDepth + 2.4 - Math.abs(depth)) / 2.4));
    const amount = blend * blend * (3 - 2 * blend);
    if (amount <= (best?.amount ?? 0)) continue;
    const sign = direction < 0 ? -1 : 1;
    const targetHeading = Math.atan2(nx * sign, -ny * sign);
    const turn = Math.atan2(Math.sin(targetHeading - heading), Math.cos(targetHeading - heading));
    const remaining = Math.max(0, aperture - narrowWidth);
    const shift = (Math.max(-remaining, Math.min(remaining, along)) - along) * amount;
    best = { ranks: narrowed, amount, heading: heading + turn * amount, shift: [tx * shift, ty * shift] };
    current = id;
  }
  actor.passageId = current;
  return best;
}

function formationFor(actor: Actor, elevation: number, passages: readonly WallPassage[]): VisibleFormation | undefined {
  const { marker, point, heading, capacity } = actor;
  const wall = atWall(marker);
  const ranks = wall ? actor.wallRanks : actor.groundRanks;
  if (!ranks || !(capacity && (marker.strength ?? 100) > 0)) return undefined;
  const shown = marker.climbing ? 4 : ranks.offsets.length;
  const count = Math.max(1, Math.ceil((marker.strength ?? 100) * Math.min(shown, capacity) / 100));
  const [figureAcross, figureInward] = modelsExtent(figureKind(marker));
  const figureWidth = figureAcross * ranks.scale;
  const figureDepth = figureInward * ranks.scale;
  const passage = !wall && passages.length ? formationPassage(actor, passages, ranks, count, figureAcross, figureInward) : undefined;
  const axis = wall ? actor.climb?.heading ?? actor.post?.heading ?? marker.wallHeading ?? heading : passage?.heading ?? heading;
  let [across, inward] = marker.climbing ? [0, (count - 1) * 0.115] : ranks.extents[count - 1];
  if (passage) {
    const [width, depth] = passage.ranks.extents[count - 1];
    across += (width - across) * passage.amount;
    inward += (depth - inward) * passage.amount;
  }
  return { ranks, count, width: across + figureWidth, depth: inward + figureDepth, figureWidth, figureDepth,
    compression: 1, point, elevation, cos: Math.cos(axis), sin: Math.sin(axis), passage };
}

function compressionAt(left: VisibleFormation, right: VisibleFormation) {
  const x = right.point[0] - left.point[0];
  const y = right.point[1] - left.point[1];
  if (Math.abs(x) > 12 || Math.abs(y) > 12 || Math.abs(left.elevation - right.elevation) > 1.7) return 1;
  const separation = Math.hypot(x, y);
  if (separation < 0.03) return 0.72;
  const projection = ({ width, depth, figureWidth, figureDepth, cos, sin }: VisibleFormation) => {
    const across = Math.abs(x * cos + y * sin) / separation;
    const inward = Math.abs(y * cos - x * sin) / separation;
    return { full: width * across + depth * inward, figure: figureWidth * across + figureDepth * inward };
  };
  const a = projection(left);
  const b = projection(right);
  const room = separation - 0.08 - a.figure - b.figure;
  const span = a.full + b.full - a.figure - b.figure;
  return Math.max(0.72, Math.min(1, room / Math.max(0.01, span)));
}

function campCompression(camp: TacticalCampPlan, { point, width, depth, cos, sin, compression }: VisibleFormation) {
  if (!tacticalCampContains(camp, point, Math.hypot(width, depth))) return compression;
  for (const factor of [compression, compression * .83, compression * .66, compression * .49]) {
    let clear = true;
    for (const across of [-1, -.5, 0, .5, 1]) {
      for (const along of [-1, -.5, 0, .5, 1]) {
        const x = width * across * factor;
        const y = depth * along * factor;
        if (tacticalCampObstructs(camp, [point[0] + x * cos - y * sin, point[1] + x * sin + y * cos])) clear = false;
      }
      if (!clear) break;
    }
    if (clear) return factor;
  }
  return Math.min(compression, .34);
}

function glyphKey(marker: BoardMarker) {
  if (marker.kind === 'structure') return `${marker.kind}/${marker.structure}/${marker.structureWidth}/${marker.structureDepth}`;
  return `${marker.kind}/${marker.color}/${marker.side}/${marker.selected}/${marker.count === 1}/${marker.commander}/${marker.routed}/${atWall(marker)}/${!!marker.climbing}`;
}

function atWall(marker: BoardMarker) {
  return marker.kind === 'unit' && (!!marker.climbing || !!marker.wallStationId || (marker.elevation ?? 0) > 0.05);
}

function climbsLadder(marker: BoardMarker) {
  return !!marker.climbing && (!marker.climbingDirection || marker.climbingDirection === 'assault');
}

function hasDagger(marker: BoardMarker) {
  return marker.closeCombat === true && (marker.unitType === 'B' || marker.unitType === 'RB');
}

export function markerPoint(marker: BoardMarker): Point {
  if (marker.kind === 'city') return offset(marker.point, -1.65, -1.3);
  if (marker.kind === 'army') return offset(marker.point, 2.25, 1.5);
  return marker.point;
}

function makeActor(marker: BoardMarker, scene: Scene, material: StandardMaterial): Actor {
  const actor: Actor = {
    marker, point: markerPoint(marker), badge: badge(marker, scene, material),
    heading: marker.heading ?? 0, phase: 0, spacing: 1, capacity: 0, visualKey: glyphKey(marker),
  };
  if (marker.kind === 'unit') {
    actor.capacity = figureCapacity(marker);
    actor.groundRanks = formationRanks(marker, actor.capacity);
    actor.model = actor.distantModel = model(marker, scene, material, false);
    actor.matrices = new Float32Array(actor.capacity * 16);
    actor.model.thinInstanceSetBuffer('matrix', actor.matrices, 16, false);
  } else if (marker.kind === 'fleet' && marker.unitType) {
    const surface = new Surface();
    for (const sign of [-1, 1]) {
      surface.ribbon([[sign * 0.26, 1.53], [sign * 0.77, 2.93], [sign * 1.35, 3.78]], 0.18, 0.19, '#A6C6AD');
      surface.ribbon([[sign * 0.28, 2.10], [sign * 0.47, 2.76]], 0.11, 0.23, '#C1D0B8');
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
  if (total) actor.travel = { points, offset, total, elapsed: 0,
    duration: marker.observedMarchMs ? marker.observedMarchMs / 1000 : Math.min(0.90, 0.30 + total * 0.0045) };
}

function travelPoint(actor: Actor, delta: number, paused: boolean, otherwise: Point): Point | undefined {
  const travel = actor.travel;
  if (!travel) return undefined;
  if (actor.marker.observedMarchMs) {
    const now = performance.now();
    travel.startedAt ??= now;
    travel.elapsed = (now - travel.startedAt) / 1000;
  } else travel.elapsed += delta;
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
  private readonly posts: ReadonlyMap<string, WallFooting>;
  private readonly standingGround: (point: Point) => number;
  private readonly wallPassages: readonly WallPassage[];
  private openPassages: readonly WallPassage[] = [];
  private inFight = new Map<string, string>();
  private route?: Mesh;
  private routeKey?: string;
  private deploymentGhost?: { preview: Mesh; blocked: Mesh };
  private readonly matrix = new Matrix();
  private readonly rotation = new Quaternion();
  private readonly position = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);

  constructor(private readonly scene: Scene, private readonly material: StandardMaterial,
    private readonly heightAt: (point: Point) => number = boardSurfaceHeight, private readonly settlement?: SettlementPlan,
    private readonly camp?: TacticalCampPlan) {
    this.posts = wallFootings(settlement);
    this.standingGround = settlement ? (point) => settlementElevation(settlement, point) : heightAt;
    this.wallPassages = settlement?.siege?.sections?.flatMap(({ id, from, to, strength }): WallPassage[] => {
      const dx = to[0] - from[0];
      const dy = to[1] - from[1];
      const length = Math.hypot(dx, dy);
      return length > 0 ? [{
        id, strength, center: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2],
        tangent: [dx / length, dy / length], normal: [-dy / length, dx / length], halfWidth: length / 2,
      }] : [];
    }) ?? [];
  }

  setWallSectionStrengths(strengths?: Readonly<Record<string, number>>) {
    if (this.wallPassages.length) this.openPassages = this.wallPassages.filter(({ id, strength }) => (strengths?.[id] ?? strength) <= 0);
  }

  positionOf(marker: BoardMarker) {
    const actor = this.items.get(marker.id);
    return actor?.displayPoint ?? actor?.point ?? markerPoint(marker);
  }

  elevationOf(marker: BoardMarker) {
    return this.items.get(marker.id)?.displayElevation ?? (marker.kind === 'fleet' ? 0
      : this.heightAt(this.positionOf(marker)) + (marker.elevation ?? 0));
  }

  visibleFigureAnchors(id: string): Vertex[] {
    const actor = this.items.get(id);
    if (!actor?.matrices || !actor.lastPose || !actor.model?.isEnabled()) return [];
    const { matrices, model } = actor;
    const lift = (actor.groundRanks?.scale ?? 1) * 0.75;
    return Array.from({ length: model.thinInstanceCount }, (_, figure) => {
      const position = figure * 16 + 12;
      return [matrices[position], -matrices[position + 2], matrices[position + 1] + lift];
    });
  }

  setMarkers(markers: readonly BoardMarker[]) {
    const liveIds = new Set(markers.map(({ id }) => id));
    const ladders = new Map(markers.flatMap((marker) => marker.ladder ? [[marker.id, marker] as const] : []));
    this.inFight = new Map(markers.flatMap(({ id, climbingContestedBy }) =>
      climbingContestedBy ? [[climbingContestedBy, id] as const] : []));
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
        const opening = marker.observedMarchMs && marker.previousPoint ? { ...marker, point: marker.previousPoint } : marker;
        const next = makeActor(opening, this.scene, this.material);
        if (opening !== marker) beginTravel(next, marker);
        next.marker = marker;
        this.setWallPose(next, marker, ladders);
        this.items.set(marker.id, next);
        continue;
      }
      if (glyphKey(marker) !== actor.visualKey) {
        actor.badge.dispose();
        actor.badge = badge(marker, this.scene, this.material);
        actor.visualKey = glyphKey(marker);
      }
      const mountChanged = !!actor.marker.dismounted !== !!marker.dismounted;
      if (actor.model && actor.matrices && (mountChanged || climbsLadder(actor.marker) !== climbsLadder(marker)
        || hasDagger(actor.marker) !== hasDagger(marker))) {
        actor.distantModel?.dispose();
        actor.nearModel?.dispose();
        actor.nearModel = undefined;
        actor.model = actor.distantModel = model(marker, this.scene, this.material, false);
        actor.model.thinInstanceSetBuffer('matrix', actor.matrices, 16, false);
        actor.lastPose = undefined;
      }
      if (actor.model && (mountChanged || actor.marker.formation !== marker.formation)) {
        actor.groundRanks = formationRanks(marker, actor.capacity);
        actor.passageRanks = undefined;
        actor.lastPose = undefined;
      }
      if (mountChanged) actor.wallRanks = undefined;
      beginTravel(actor, marker);
      this.setWallPose(actor, marker, ladders);
      actor.marker = marker;
    }
  }

  private setWallPose(actor: Actor, marker: BoardMarker, ladders: ReadonlyMap<string, BoardMarker>) {
    if (!actor.model) return;
    const entryId = marker.climbingEntryId;
    const stationId = marker.wallStationId ?? (marker.climbingDirection !== 'assault' ? entryId : undefined);
    const post = stationId ? this.posts.get(stationId) : atWall(marker) && !marker.climbing
      ? [...this.posts.values()].find(({ station }) => distance(station.position, marker.point) < 0.13) : undefined;
    if (actor.post !== post || !actor.wallRanks) actor.wallRanks = wallRanks(marker, actor.capacity, post);
    actor.post = post;
    if (!marker.climbing || entryId !== actor.marker.climbingEntryId) actor.visualClimb = undefined;
    if (!marker.climbing) {
      actor.climb = undefined;
      return;
    }
    if (!climbsLadder(marker) && post) {
      const { access: foot, position: crest, elevation: height } = post.station;
      actor.climb = { foot, crest, exit: crest, height, heading: post.heading, ladder: false };
      return;
    }
    const live = ladders.get(`timber/${entryId}`);
    const known = this.settlement?.siege?.entries.find(({ id, kind }) => kind === 'ladder' && id === entryId);
    const foot = live?.point ?? known?.outside;
    const crest = live?.ladder?.top ?? known?.position;
    if (!foot || !crest) {
      actor.climb = undefined;
      return;
    }
    const heading = Math.atan2(crest[0] - foot[0], foot[1] - crest[1]);
    const exit: Point = known?.inside ?? [crest[0] + Math.sin(heading) * 1.7, crest[1] - Math.cos(heading) * 1.7];
    actor.climb = { foot, crest, exit, height: live?.ladder ? live.ladder.height - 0.22 : known?.elevation ?? 2.4, heading, ladder: true };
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
    let lastDot: Point | undefined;
    for (let index = 1; index < points.length; index += 1) {
      const from = points[index - 1];
      const to = points[index];
      const length = distance(from, to);
      const skips = Math.max(1, Math.ceil(length / (campaign ? 2.7 : 1.55)));
      for (let dot = 0; dot < skips; dot += 1) {
        const fraction = dot / skips;
        const point: Point = [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction];
        if (lastDot && distance(lastDot, point) < radius * 2.56) continue;
        const elevation = this.heightAt(point);
        surface.disc(point, radius * 1.28, elevation + 0.48, '#665436', 6);
        surface.disc(point, radius, elevation + 0.515, ivory, 6);
        lastDot = point;
      }
    }
    const target = points[points.length - 1];
    const height = this.heightAt(target) + 0.51;
    const marker = ring(radius * 3.5, 4).map(([x, y]) => offset(target, x, y));
    surface.ribbon(joinRing(marker), radius * 0.46, height, ivory);
    surface.disc(target, radius, height, '#E2B161', 6);
    this.route = surface.mesh('planned path', this.scene, this.material);
  }

  private updateDetail(actor: Actor, pixels: number) {
    if (!actor.model || !actor.matrices) return;
    const isNear = actor.model === actor.nearModel;
    const dense = actor.capacity >= 40;
    const near = isNear ? pixels >= (dense ? 25 : 21) : pixels > (dense ? 33 : 27);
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
    const formations = new Map<Actor, VisibleFormation>();
    for (const actor of this.items.values()) {
      if (!actor.model) continue;
      const formation = formationFor(actor, this.heightAt(actor.point) + (actor.marker.elevation ?? 0), this.openPassages);
      if (formation) formations.set(actor, formation);
    }
    const deployed = [...formations.values()];
    for (let index = 0; index < deployed.length; index += 1) {
      const left = deployed[index];
      for (let other = index + 1; other < deployed.length; other += 1) {
        const right = deployed[other];
        const compression = compressionAt(left, right);
        left.compression = Math.min(left.compression, compression);
        right.compression = Math.min(right.compression, compression);
      }
    }
    for (const actor of this.items.values()) {
      const { marker, badge, matrices, wake } = actor;
      const layout = formations.get(actor);
      const passage = layout?.passage;
      const point = markerPoint(marker);
      const opponent = this.inFight.get(marker.id);
      const opponentCrest = opponent ? this.items.get(opponent)?.climb?.crest : undefined;
      const engaged = !!opponent || !!marker.climbingContested || !!marker.climbingContestedBy;
      const moving = !!((actor.model || wake) && (marker.moving || marker.climbing || engaged) && !paused);
      const dagger = hasDagger(marker);
      const fighting = dagger && !paused;
      const blend = moving ? Math.min(1, delta * 28) : 1;
      actor.point = travelPoint(actor, delta, paused, point) ??
        [actor.point[0] + (point[0] - actor.point[0]) * blend, actor.point[1] + (point[1] - actor.point[1]) * blend];
      const heading = marker.heading ?? actor.heading;
      const turn = Math.atan2(Math.sin(heading - actor.heading), Math.cos(heading - actor.heading));
      actor.heading += turn * blend;
      const elevated = atWall(marker);
      const supportingHeight = elevated && !marker.climbing ? this.standingGround : this.heightAt;
      const crest = marker.elevation ?? actor.post?.station.elevation ?? 0;
      const elevation = marker.kind === 'fleet' ? 0 : supportingHeight(actor.point) + crest;
      let settling = false;
      let spacing = 1;
      const formationHeading = elevated ? actor.climb?.heading ?? actor.post?.heading ?? marker.wallHeading ?? actor.heading
        : passage?.heading ?? actor.heading;
      const path = actor.climb;
      if (path) {
        const progress = unitInterval(marker.climbingProgress ?? (path.height ? crest / path.height : 0));
        const inward = (point[0] - path.crest[0]) * Math.sin(path.heading) - (point[1] - path.crest[1]) * Math.cos(path.heading);
        const target = path.ladder && inward > 0.035 && !marker.climbingRepelled ? 2 - progress : progress;
        const previous = actor.visualClimb ?? target;
        actor.visualClimb = previous + (target - previous) * blend;
        const lead = climbFooting(path, actor.visualClimb, 0, this.heightAt);
        actor.displayPoint = lead.point;
        actor.displayElevation = this.heightAt(lead.point) + lead.height;
      } else {
        actor.displayPoint = undefined;
        actor.displayElevation = elevation;
      }
      const displayPoint = actor.displayPoint ?? actor.point;
      badge.position.set(displayPoint[0], actor.displayElevation, -displayPoint[1]);
      if ((marker.kind === 'fleet' || marker.kind === 'structure') && marker.heading !== undefined) badge.rotation.y = actor.heading;
      if (marker.ladder) {
        const { top, height, progress } = marker.ladder;
        const rise = this.heightAt(top) - elevation + height;
        const run = distance(actor.point, top);
        badge.scaling.z = Math.hypot(run, rise) / (marker.structureDepth ?? 4);
        const incline = Math.atan2(rise, run);
        // Swing from the ground on the attacking side towards the parapet.
        badge.rotation.x = -(Math.PI - 0.08 + (incline - Math.PI + 0.08) * progress);
      }
      if (layout) {
        if (this.camp && !elevated) layout.compression = campCompression(this.camp, layout);
        const target = elevated ? 1 : layout.compression;
        const change = target - actor.spacing;
        actor.spacing = paused || !delta || Math.abs(change) < 0.008 ? target : actor.spacing + change * Math.min(1, delta * 9);
        spacing = elevated ? 1 : actor.spacing;
        settling = !paused && !elevated && Math.abs(spacing - target) >= 0.008;
        if (passage) {
          badge.position.x += passage.shift[0];
          badge.position.z -= passage.shift[1];
        }
        badge.rotation.y = formationHeading;
        badge.scaling.x = elevated ? Math.min(layout.width, (actor.post?.tangentLimit ?? 1.16) + 0.14)
          : layout.figureWidth + (layout.width - layout.figureWidth) * spacing;
        badge.scaling.z = elevated ? 0.26 : layout.figureDepth + (layout.depth - layout.figureDepth) * spacing;
      }
      const alive = (marker.strength ?? 100) > 0 || (!actor.model && !wake);
      const visible = alive && ((!actor.model && !wake) || inView(actor.point));
      badge.setEnabled(visible);
      needsAnimation ||= ((moving || fighting || settling) && visible) || !!actor.travel;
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
      if (!model || !matrices) continue;
      const walking = marker.pace === 'walk';
      if (moving || fighting) actor.phase += delta * (walking && !engaged ? 8 : 12);
      model.setEnabled(visible);
      if (!visible || !layout) continue;
      const { ranks, count } = layout;
      const pose = [actor.point[0], actor.point[1], actor.heading, actor.phase, count, moving, elevation, formationHeading, elevated,
        !!marker.climbing, actor.visualClimb ?? -1, engaged, !!marker.climbingRepelled, spacing, !!opponent, dagger, walking,
        passage?.amount ?? 0, passage?.shift[0] ?? 0, passage?.shift[1] ?? 0, layout.width, layout.depth];
      if (actor.lastPose?.every((value, index) => value === pose[index])) continue;
      actor.lastPose = pose;
      const heavyEngine = marker.unitType === 'RAM' || marker.unitType === 'BAL';
      const cos = Math.cos(formationHeading);
      const sin = Math.sin(formationHeading);
      // Formations close their ranks in a crowd, but the figures themselves keep their size.
      const modelScale = ranks.scale;
      this.scale.setAll(modelScale);
      const x = actor.point[0] + (passage?.shift[0] ?? 0);
      const y = actor.point[1] + (passage?.shift[1] ?? 0);
      const fightColumn = opponentCrest ? (opponentCrest[0] - x) * cos + (opponentCrest[1] - y) * sin : 0;
      for (let index = 0; index < count; index += 1) {
        let [column, row] = marker.climbing ? [0, (index - (count - 1) / 2) * 0.23] : ranks.offsets[index];
        if (passage) {
          const [nextColumn, nextRow] = passage.ranks.offsets[index];
          column += (nextColumn - column) * passage.amount;
          row += (nextRow - row) * passage.amount;
        }
        const wave = Math.sin(actor.phase + index * 2.39);
        let figure: Point = [x + (column * cos - row * sin) * spacing, y + (column * sin + row * cos) * spacing];
        let yaw = elevated ? formationHeading : actor.heading;
        let pitch = moving ? wave * (heavyEngine ? 0.035 : 0.09) : 0.02;
        let roll = 0;
        let base = this.heightAt === boardSurfaceHeight ? elevation : this.heightAt(figure);
        let lift = 0.18 + (moving ? Math.abs(wave) * (heavyEngine ? 0.035 : walking ? 0.08 : 0.14) : 0);
        if (elevated) {
          // The figure origin is just below its boots. The boots rest on the real deck.
          lift = 0.01 - 0.055 * modelScale;
          base = supportingHeight(figure) + crest;
          pitch = 0;
          if (path && actor.visualClimb !== undefined) {
            const step = climbFooting(path, actor.visualClimb, index, this.heightAt);
            figure = step.point;
            base = this.heightAt(figure) + step.height;
            if (path.ladder) {
              const afoot = step.height < 0.12;
              if (!afoot) {
                const sway = moving ? wave * 0.041 : 0;
                yaw += engaged ? Math.sin(actor.phase * 0.73) * 0.11 : 0;
                pitch = marker.climbingRepelled ? -0.08 : (engaged ? 0.32 : 0.20) + sway;
                roll = moving ? wave * (engaged ? 0.17 : 0.067) : 0;
                lift += 0.03;
              }
            } else if (marker.climbingDirection === 'down') yaw += Math.PI;
          } else if (marker.climbing) {
            pitch = climbsLadder(marker) ? 0.15 : 0;
          } else if (opponent && Math.abs(column - fightColumn) < 0.72) {
            // Fighters lean into the contest from the gallery, keeping their footing behind its edge.
            const strike = paused ? 0.38 : (Math.sin(actor.phase * 1.24 + index * 0.68) + 1) / 2;
            if (opponentCrest) yaw = Math.atan2(opponentCrest[0] - figure[0], figure[1] - opponentCrest[1]);
            pitch = strike * 0.31;
            roll = (strike - 0.5) * 0.18;
            lift += strike * 0.035;
          } else if (dagger) {
            pitch = 0.09 + (fighting ? wave * 0.055 : 0);
          }
        } else if (dagger) {
          pitch += 0.09 + (fighting ? wave * 0.065 : 0);
          roll = fighting ? wave * 0.07 : 0;
        }
        this.position.set(figure[0], lift + base, -figure[1]);
        Quaternion.RotationYawPitchRollToRef(yaw, pitch, roll, this.rotation);
        Matrix.ComposeToRef(this.scale, this.rotation, this.position, this.matrix);
        this.matrix.copyToArray(matrices, index * 16);
      }
      model.thinInstanceCount = count;
      model.thinInstanceBufferUpdated('matrix');
    }
    return needsAnimation;
  }
}
