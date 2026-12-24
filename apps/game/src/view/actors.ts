import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { Scene } from '@babylonjs/core/scene';
import { atlas, BATTLE_COMMANDER_GUARD, BATTLE_TRAFFIC_PASS_DISTANCE, LAND_UNITS, battleUnitCombatKind, crossings,
  landCost, landUnitIsHeavyEngine, settlementElevation, tacticalCampContains, tacticalCampObstructs,
  type LandUnitKind, type Point, type SettlementPlan, type TacticalCampPlan } from '@crownmere/simulation';
import { Surface, distance, joinRing, offset, tint } from './geometry';
import { drawBattleMonument } from './battle-monuments';
import { bankFit } from './riverside-formation';
import { tacticalShip } from './tactical-ships';
import { drawLobArtillery } from './siege-artillery';
import { contactShadows } from './tactical-contact';
import { boardSurfaceHeight } from './terrain';
import { drawMountedTrooper, drawTrooper, type TrooperStyle } from './figurines';
import { FormationMotion, soldierPose, turnBetween } from './formation-motion';
import { FormationSlots } from './formation-slots';
import { infantryGaitAttribute, infantryLegAttribute } from './infantry-gait';
import { GroundWallCollision } from './wall-collision';
import { LooseMounts } from './loose-mounts';
import { climbFooting, ladderFooting, unitInterval, wallFootings, type ClimbPath, type WallFooting } from './wall-troops';

export interface BoardMarker {
  id: string;
  point: Point;
  label?: string;
  tooltip?: string;
  /** A displaced tactical label could point to a different side of a wall. */
  labelAnchor?: 'above' | 'center';
  color: string;
  kind: 'city' | 'army' | 'unit' | 'gate' | 'fleet' | 'landmark' | 'agent' | 'structure' | 'battle-monument' | 'mount';
  monumentAtSea?: boolean;
  parentUnitId?: string;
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
  formation?: 'line' | 'column' | 'wedge';
  spacing?: 'close' | 'loose';
  pace?: 'walk' | 'run';
  dismounted?: boolean;
  closeCombat?: boolean;
  meleeTargetId?: string;
  figures?: number;
  groupFigures?: number;
  fallenMounts?: number;
  commander?: boolean;
  routed?: boolean;
  heading?: number;
  moving?: boolean;
  battleTick?: number;
  snapMotion?: boolean;
  yieldingTo?: string;
  gateId?: string;
  elevation?: number;
  wallHeading?: number;
  wallStationId?: string;
  wallWalk?: { wallId: string; joiningWallId?: string };
  climbing?: boolean;
  climbingProgress?: number;
  climbingDirection?: 'up' | 'down' | 'assault';
  climbingEntryId?: string;
  climbingContested?: boolean;
  climbingContestedBy?: string;
  climbingRepelled?: boolean;
  structure?: 'stakes' | 'earthwork' | 'ladder';
  ladder?: { top: Point; exit: Point; height: number; progress: number };
  structureWidth?: number;
  structureDepth?: number;
}

const origin = [0, 0] as const;
const ivory = '#F5DE9C';
const dark = '#344236';
const shipScale = .79;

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

function badge(marker: BoardMarker, scene: Scene, material: Material) {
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

function model(marker: BoardMarker, scene: Scene, material: Material, detailed: boolean, shooting = false, climbing = false) {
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

interface Actor {
  marker: BoardMarker;
  point: Point;
  displayPoint?: Point;
  displayElevation?: number;
  badge: Mesh;
  model?: Mesh;
  distantModel?: Mesh;
  nearModel?: Mesh;
  shootingModel?: Mesh;
  ladderBatch?: { mesh: Mesh; groundMesh?: Mesh; climbers: Float32Array; ground: Float32Array;
    approach?: Float32Array; joining: number };
  rejoinAfterLadder?: boolean;
  visibleCount?: number;
  shot?: { target: Point; age: number };
  yieldLane?: { point: Point; across: Point; strength: number };
  wake?: Mesh;
  wakeStrength?: number;
  matrices?: Float32Array;
  gait?: Float32Array;
  motion?: FormationMotion;
  slots?: Uint16Array;
  assignedRanks?: FormationRanks;
  wasInPassage?: boolean;
  rankHeading?: number;
  reformNearWall?: boolean;
  wallShift?: Point;
  lastPose?: readonly (number | boolean)[];
  travel?: { points: readonly Point[]; offset: readonly number[]; total: number; elapsed: number; duration: number; startedAt?: number };
  capacity: number;
  soldiers?: readonly SoldierVariation[];
  groundRanks?: FormationRanks;
  previousRanks?: FormationRanks;
  rankBlend: number;
  passageRanks?: Map<number, FormationRanks>;
  passageId?: string;
  wallRanks?: FormationRanks;
  deckRanks?: FormationRanks;
  post?: WallFooting;
  climb?: ClimbPath;
  visualClimb?: number;
  heading: number;
  phase: number;
  spacing: number;
  contact?: GroundContact;
  visualKey: string;
}

interface SoldierVariation {
  lateral: number;
  inward: number;
  phase: number;
  cadence: number;
}

interface GroundContact {
  x: number;
  y: number;
  gap: number;
  blend: number;
}

interface ContactFront extends GroundContact {
  edge: number;
  shift: number;
  halfWidth: number;
  activeDepth: number;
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

interface FormationPassage {
  id: string;
  center: Point;
  tangent: Point;
  normal: Point;
  halfWidth: number;
  halfRun?: number;
  strength: number;
}

const bridgePassages = crossings.flatMap(({ kind, center, centerline: [from, to], width }, index): FormationPassage[] => {
  if (kind !== 'bridge') return [];
  const length = distance(from, to);
  if (!length) return [];
  const normal: Point = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  return [{ id: `bridge/${index}`, center, normal, tangent: [-normal[1], normal[0]], halfWidth: width / 2,
    halfRun: length / 2, strength: 0 }];
});
const yieldRadius = BATTLE_TRAFFIC_PASS_DISTANCE / atlas.coordinates.tacticalUnitsPerStep;

function updateYieldLane(actor: Actor, passer: Actor | undefined, delta: number, paused: boolean) {
  const previous = actor.yieldLane;
  const step = paused || !delta ? 1 : Math.min(1, delta * 6);
  if (passer) {
    actor.yieldLane = {
      point: passer.point,
      across: [Math.cos(passer.heading), Math.sin(passer.heading)],
      strength: (previous?.strength ?? 0) + (1 - (previous?.strength ?? 0)) * step,
    };
  } else if (previous) {
    previous.strength *= 1 - step;
    if (previous.strength < .02) actor.yieldLane = undefined;
  }
  return actor.yieldLane;
}

function yieldFigure(figure: Point, formationOrigin: Point, lane: NonNullable<Actor['yieldLane']>, inPassage: boolean): Point {
  const [nx, ny] = lane.across;
  const x = figure[0] - lane.point[0], y = figure[1] - lane.point[1];
  const side = x * nx + y * ny;
  const along = -x * ny + y * nx;
  const opening = inPassage ? .56 : .84;
  const taper = Math.max(0, 1 - Math.abs(along) / (yieldRadius * 1.65));
  const strength = Math.max(0, opening - Math.abs(side)) * taper * lane.strength;
  if (strength < .025) return figure;
  const preferred = (formationOrigin[0] - lane.point[0]) * nx + (formationOrigin[1] - lane.point[1]) * ny;
  const shift = (Math.abs(side) > .12 ? Math.sign(side) : Math.sign(preferred) || 1) * strength;
  const moved: Point = [figure[0] + nx * shift, figure[1] + ny * shift];
  return Number.isFinite(landCost(moved)) ? moved : figure;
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

function soldierVariations(id: string, count: number): SoldierVariation[] {
  let seed = 2166136261;
  for (let index = 0; index < id.length; index += 1) seed = Math.imul(seed ^ id.charCodeAt(index), 16777619);
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
  return Array.from({ length: count }, () => ({ lateral: next() - 0.5, inward: next() - 0.5,
    phase: next() * Math.PI * 2, cadence: 0.88 + next() * 0.25 }));
}

function mountedWedge(marker: BoardMarker) {
  return marker.formation === 'wedge' && mounted(figureKind(marker));
}

function mountedWedgeCount(marker: BoardMarker, capacity: number) {
  return Math.min(capacity, marker.groupFigures ?? Math.ceil((marker.strength ?? 100) * capacity / 100));
}

function formationRanks(marker: BoardMarker, capacity: number, soldiers: readonly SoldierVariation[], maxFiles = Infinity): FormationRanks {
  const { files: preferredFiles, gap, rankGap, scale } = rankSpacing(marker, capacity);
  const constrained = Number.isFinite(maxFiles);
  const cavalryWedge = mountedWedge(marker);
  const wedge = cavalryWedge && !constrained;
  const files = Math.min(preferredFiles, marker.formation === 'column' ? Math.min(4, Math.ceil(preferredFiles / 2)) : Infinity, maxFiles);
  const loose = !constrained && marker.spacing === 'loose';
  const equipment = landUnitIsHeavyEngine(marker.unitType);
  const openGround = !constrained && !equipment;
  const normalGap = gap * (openGround ? 1.68 : 1) * (loose ? 1.32 : 1);
  const depthGap = rankGap * (openGround ? 1.65 : 1) * (loose ? 1.34 : 1);
  const total = cavalryWedge ? mountedWedgeCount(marker, capacity) : Math.min(capacity, marker.groupFigures ?? capacity);
  const lineRows = Math.max(1, Math.ceil(total / files));
  const rows = wedge ? Math.max(1, Math.ceil(Math.sqrt(total))) : lineRows;
  const width = Math.floor(total / rows);
  const remainder = total % rows;
  const rearFiles = total - Math.round(total * ((rows - 1) / rows) ** 2);
  const lineSpan = normalGap * (Math.ceil(total / lineRows) - 1);
  // Match the ordinary line's frontage while leaving room for each mount.
  const lateralGap = wedge ? Math.min(normalGap * .83, Math.max(1.48 * scale, lineSpan / Math.max(1, rearFiles - 1))) : normalGap;
  const offsets: Point[] = [];
  for (let row = 0; row < rows; row += 1) {
    // Cumulative square numbers form 1, 3, 5… ranks. Scale them to the
    // surviving riders so a short last rank still forms a broad rear.
    const count = wedge ? Math.round(total * ((row + 1) / rows) ** 2) - offsets.length
      : width + (row < remainder ? 1 : 0);
    const positionInRow = Array.from({ length: count }, (_, index) => (index - (count - 1) / 2) * lateralGap);
    // Survivors in an incomplete rank remain centered as strength falls.
    positionInRow.sort((a, b) => Math.abs(a) - Math.abs(b));
    const depth = (row - (rows - 1) / 2) * depthGap;
    const drift = loose && !wedge ? Math.sin(row * 1.71 + (soldiers[0]?.phase ?? 0)) * lateralGap * 0.27 : 0;
    for (const column of positionInRow) {
      const { lateral, inward } = soldiers[offsets.length];
      const stagger = constrained || wedge ? 0 : loose ? 0.54 : 0.15;
      // Spread ranks follow a shallow, uneven arc instead of a scaled rectangle.
      const bow = loose && !wedge ? (column / Math.max(lateralGap, count * lateralGap * 0.5)) ** 2 * depthGap * 0.32 : 0;
      offsets.push([column + drift + lateral * lateralGap * stagger, depth + bow + inward * depthGap * stagger]);
    }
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

function rankPoint(x: number, y: number, column: number, row: number, cos: number, sin: number): Point {
  return [x + column * cos - row * sin, y + column * sin + row * cos];
}

function wallReformShift(clamp: (point: Point, radius: number) => Point, slotAt: (slot: number) => Point,
  count: number, radius: number): Point {
  let dx = 0;
  let dy = 0;
  for (let slot = 0; slot < count; slot += 1) {
    const [x, y] = slotAt(slot);
    const target = clamp([x + dx, y + dy], radius);
    dx = target[0] - x;
    dy = target[1] - y;
  }
  const limit = Math.min(1, 4.8 / Math.max(0.001, Math.hypot(dx, dy)));
  return [dx * limit, dy * limit];
}

function headingStep(turn: number, delta: number) {
  return Math.abs(turn) < 0.004 ? turn : Math.max(-3.75 * delta, Math.min(3.75 * delta, turn * (1 - Math.exp(-delta * 10))));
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

function deckRanks(marker: BoardMarker, capacity: number): FormationRanks {
  const { scale } = rankSpacing(marker, capacity);
  const count = Math.min(capacity, 10);
  const offsets = Array.from({ length: count }, (_, index): Point =>
    [index % 2 ? 0.21 : -0.21, (Math.floor(index / 2) - Math.floor((count - 1) / 2) / 2) * 0.49]);
  return { offsets, extents: rankExtents(offsets), scale };
}

type WalkableWall = NonNullable<NonNullable<SettlementPlan['siege']>['walls']>[number];

function wallDeckPoint(point: Point, wall: WalkableWall): Point {
  const [x, y] = wall.from;
  const length = distance(wall.from, wall.to);
  if (!length) return point;
  const dx = (wall.to[0] - x) / length;
  const dy = (wall.to[1] - y) / length;
  const [nx, ny] = wall.inward;
  const along = Math.max(0, Math.min(length, (point[0] - x) * dx + (point[1] - y) * dy));
  const depth = Math.max(0.74, Math.min(1.02, (point[0] - x) * nx + (point[1] - y) * ny));
  return [x + dx * along + nx * depth, y + dy * along + ny * depth];
}

function modelsExtent(kind?: string): Point {
  if (kind === 'TREB') return [2.28, 2.58];
  if (kind === 'CAT') return [1.84, 1.68];
  if (kind === 'RAM' || kind === 'BAL') return [1.50, kind === 'RAM' ? 1.94 : 1.80];
  if (kind === 'S') return [0.83, 1.28];
  if (kind === 'RS') return [0.86, 1.53];
  if (mounted(kind)) return [0.86, 1.31];
  return [kind === 'L' || kind === 'H' ? 0.79 : 0.67, 0.55];
}

function formationPassage(actor: Actor, passages: readonly FormationPassage[], ranks: FormationRanks, count: number,
  figureAcross: number, figureInward: number): VisibleFormation['passage'] {
  if (count < 2) return undefined;
  const { marker, point, heading, capacity } = actor;
  const [across] = ranks.extents[count - 1];
  const [x, y] = point;
  const forward = marker.heading ?? heading;
  const forwardX = Math.sin(forward);
  const forwardY = -Math.cos(forward);
  const { gap } = rankSpacing(marker, capacity);
  let best: VisibleFormation['passage'];
  let current: string | undefined;
  for (const { id, center: [cx, cy], tangent: [tx, ty], normal: [nx, ny], halfWidth, halfRun = 0 } of passages) {
    const dx = x - cx;
    const dy = y - cy;
    if (Math.abs(dx) > 13 + halfRun || Math.abs(dy) > 13 + halfRun) continue;
    const direction = nx * forwardX + ny * forwardY;
    const along = dx * tx + dy * ty;
    const depth = dx * nx + dy * ny;
    const onDeck = halfRun > 0 && Math.abs(depth) <= halfRun && Math.abs(along) <= halfWidth;
    if (!marker.moving && actor.passageId !== id && !onDeck) continue;
    const aperture = halfWidth - 0.18 - figureAcross * ranks.scale;
    if ((!onDeck && aperture >= across) || Math.abs(along) > halfWidth + 1.15) continue;
    if (!onDeck && actor.passageId !== id) {
      if (Math.abs(direction) < 0.42) continue;
      const crossing = along - depth * (tx * forwardX + ty * forwardY) / direction;
      if (Math.abs(crossing) > halfWidth + 0.05) continue;
    }
    const files = Math.max(1, Math.floor(aperture * 2 / gap) + 1);
    actor.passageRanks ??= new Map();
    let narrowed = actor.passageRanks.get(files);
    if (!narrowed) {
      narrowed = formationRanks(marker, capacity, actor.soldiers ?? [], files);
      actor.passageRanks.set(files, narrowed);
    }
    const [narrowWidth, narrowDepth] = narrowed.extents[count - 1];
    const clearDepth = halfRun + narrowDepth + figureInward * ranks.scale + 0.35;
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

function formationFor(actor: Actor, elevation: number, passages: readonly FormationPassage[]): VisibleFormation | undefined {
  const { marker, point, heading, capacity } = actor;
  const wall = atWall(marker);
  const ranks = marker.wallWalk ? actor.deckRanks : wall ? actor.wallRanks : actor.groundRanks;
  if (!ranks || !(capacity && (marker.strength ?? 100) > 0)) return undefined;
  const shown = actor.climb?.ladder ? capacity : marker.climbing ? 4 : ranks.offsets.length;
  const available = Math.min(shown, capacity);
  const count = mountedWedge(marker) ? Math.min(available, mountedWedgeCount(marker, capacity))
    : marker.groupFigures === undefined ? Math.max(1, Math.ceil((marker.strength ?? 100) * available / 100))
      : Math.min(available, marker.groupFigures);
  if (count < 1) return undefined;
  const [figureAcross, figureInward] = modelsExtent(figureKind(marker));
  const figureWidth = figureAcross * ranks.scale;
  const figureDepth = figureInward * ranks.scale;
  const passage = !wall && passages.length ? formationPassage(actor, passages, ranks, count, figureAcross, figureInward) : undefined;
  const axis = wall ? actor.climb?.heading ?? actor.post?.heading ?? marker.wallHeading ?? heading
    : passage?.heading ?? actor.rankHeading ?? heading;
  let [across, inward] = marker.climbing ? [0, (count - 1) * 0.115] : ranks.extents[count - 1];
  if (passage) {
    const [width, depth] = passage.ranks.extents[count - 1];
    across += (width - across) * passage.amount;
    inward += (depth - inward) * passage.amount;
  } else if (!wall && actor.previousRanks) {
    const [width, depth] = actor.previousRanks.extents[count - 1];
    across = width + (across - width) * actor.rankBlend;
    inward = depth + (inward - depth) * actor.rankBlend;
  }
  return { ranks, count, width: across + figureWidth, depth: inward + figureDepth, figureWidth, figureDepth,
    compression: 1, point, elevation, cos: Math.cos(axis), sin: Math.sin(axis), passage };
}

function compressionAt(left: VisibleFormation, right: VisibleFormation) {
  const x = right.point[0] - left.point[0];
  const y = right.point[1] - left.point[1];
  if (Math.abs(x) > 12 || Math.abs(y) > 12 || Math.abs(left.elevation - right.elevation) > 1.7) return 1;
  const separation = Math.hypot(x, y);
  const minimum = 0.94;
  if (separation < 0.03) return minimum;
  const projection = ({ width, depth, figureWidth, figureDepth, cos, sin }: VisibleFormation) => {
    const across = Math.abs(x * cos + y * sin) / separation;
    const inward = Math.abs(y * cos - x * sin) / separation;
    return { full: width * across + depth * inward, figure: figureWidth * across + figureDepth * inward };
  };
  const a = projection(left);
  const b = projection(right);
  const room = separation - 0.08 - a.figure - b.figure;
  const span = a.full + b.full - a.figure - b.figure;
  return Math.max(minimum, Math.min(1, room / Math.max(0.01, span)));
}

// Immediately after a partial remount, both centres can occupy the same point.
// Only offset the rendered ranks, leaving the two simulated positions unchanged.
function trailingFootPoint(point: Point, foot: VisibleFormation, leader: Actor, riders: VisibleFormation, walls: GroundWallCollision): Point {
  if (riders.passage || foot.passage) return point;
  const dx = point[0] - leader.marker.point[0];
  const dy = point[1] - leader.marker.point[1];
  const { cos, sin } = riders;
  if (Math.abs(dx * cos + dy * sin) >= riders.width + foot.width) return point;
  const behind = dy * cos - dx * sin;
  const depth = riders.depth + foot.depth * Math.abs(foot.cos * cos + foot.sin * sin)
    + foot.width * Math.abs(foot.sin * cos - foot.cos * sin);
  const shift = depth - Math.max(0, behind);
  if (shift <= 0) return point;
  const clamp = walls.nearby(point, shift + foot.figureDepth);
  const target = offset(point, -sin * shift, cos * shift);
  const clear = clamp?.(target, foot.figureDepth) ?? target;
  return Number.isFinite(landCost(clear)) ? clear : point;
}

function updateGroundContact(actor: Actor, target: Actor | undefined, delta: number, paused: boolean): GroundContact | undefined {
  const previous = actor.contact;
  const step = paused || !delta ? 1 : Math.min(1, delta * (target ? 5 : 3.8));
  if (!target) {
    if (!previous || previous.blend <= 0.015 || step === 1) return actor.contact = undefined;
    previous.blend *= 1 - step;
    return previous;
  }
  const dx = target.point[0] - actor.point[0];
  const dy = target.point[1] - actor.point[1];
  const gap = Math.hypot(dx, dy);
  const x = gap > 0.03 ? dx / gap : Math.sin(actor.heading);
  const y = gap > 0.03 ? dy / gap : -Math.cos(actor.heading);
  const existing = previous?.blend ?? 0;
  return actor.contact = { x, y, gap, blend: existing >= 0.99 ? 1 : existing + (1 - existing) * step };
}

function contactFront(contact: GroundContact, layout: VisibleFormation, foe: VisibleFormation | undefined,
  cos: number, sin: number, spacing: number): ContactFront {
  const across = contact.x * cos + contact.y * sin;
  const inward = contact.y * cos - contact.x * sin;
  let front = -Infinity;
  let back = Infinity;
  for (let index = 0; index < layout.count; index += 1) {
    const [column, row] = layout.ranks.offsets[index];
    const reach = (column * across + row * inward) * spacing;
    front = Math.max(front, reach);
    back = Math.min(back, reach);
  }
  const edge = contact.gap * 0.5 - Math.max(0.63, layout.figureDepth * 0.78 + 0.22);
  const shift = Math.min(0.66, edge - front);
  const halfWidth = foe ? Math.max(0.65, (foe.width * Math.abs(contact.y * foe.cos - contact.x * foe.sin)
    + foe.depth * Math.abs(contact.y * foe.sin + contact.x * foe.cos)) * 0.77) : Math.max(1.1, layout.width);
  // Translate intact ranks apart when their tactical centers overlap, leaving space for the fighting line.
  return { ...contact, edge: front, shift, halfWidth, activeDepth: Math.min(1.38, Math.max(0.72, (front - back) * 0.33)) };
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
  if (marker.kind === 'battle-monument') return `${marker.kind}/${marker.color}/${marker.selected}/${marker.monumentAtSea}`;
  return `${marker.kind}/${marker.color}/${marker.side}/${marker.selected}/${marker.count === 1}/${marker.commander}/${marker.routed}/${atWall(marker)}/${!!marker.climbing}`;
}

function atWall(marker: BoardMarker) {
  return marker.kind === 'unit' && (!!marker.climbing || !!marker.wallWalk || !!marker.wallStationId || (marker.elevation ?? 0) > 0.05);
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

function bindFigureInstances(actor: Actor, mesh: Mesh, matrices = actor.matrices) {
  if (!matrices) return;
  mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
  if (mesh.isVerticesDataPresent(infantryLegAttribute)) {
    actor.gait ??= new Float32Array(actor.capacity * 2);
    mesh.thinInstanceSetBuffer(infantryGaitAttribute, actor.gait, 2, false);
  }
}

function makeActor(marker: BoardMarker, scene: Scene, material: Material, models: Material): Actor {
  const actor: Actor = {
    marker, point: markerPoint(marker), badge: badge(marker, scene, marker.kind === 'fleet' && marker.unitType ? models : material),
    heading: marker.heading ?? 0, phase: 0, spacing: 1, rankBlend: 1, capacity: 0, visualKey: glyphKey(marker),
  };
  if (marker.kind === 'unit') {
    actor.capacity = figureCapacity(marker);
    actor.soldiers = soldierVariations(marker.id, actor.capacity);
    actor.groundRanks = formationRanks(marker, actor.capacity, actor.soldiers);
    actor.model = actor.distantModel = model(marker, scene, models, false);
    actor.matrices = new Float32Array(actor.capacity * 16);
    bindFigureInstances(actor, actor.model);
    if (!landUnitIsHeavyEngine(marker.unitType)) actor.motion = new FormationMotion(actor.capacity);
  } else if (marker.kind === 'fleet' && marker.unitType) {
    const surface = new Surface();
    for (const sign of [-1, 1]) {
      surface.ribbon([[sign * 0.26, 1.53], [sign * 0.77, 2.93], [sign * 1.35, 3.78]], 0.18, 0.19, '#A6C6AD');
      surface.ribbon([[sign * 0.28, 2.10], [sign * 0.47, 2.76]], 0.11, 0.23, '#C1D0B8');
    }
    actor.wake = surface.mesh(`wake ${marker.id}`, scene, material);
    actor.wake.scaling.setAll(shipScale);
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
  private readonly wallPassages: readonly FormationPassage[];
  private readonly groundWalls: GroundWallCollision;
  private readonly looseMounts: LooseMounts;
  private formationSlots = new FormationSlots(Math.max(...Object.values(LAND_UNITS).map(({ figures }) => figures)));
  private readonly wallDecks: ReadonlyMap<string, WalkableWall>;
  private readonly gatePassages: readonly FormationPassage[];
  private openWalls: readonly FormationPassage[] = [];
  private openGates: readonly FormationPassage[] = [];
  private inFight = new Map<string, string>();
  private route?: Mesh;
  private routeKey?: string;
  private deploymentGhost?: { preview: Mesh; blocked: Mesh };
  private readonly contacts?: ReturnType<typeof contactShadows>;
  private readonly matrix = new Matrix();
  private readonly rotation = new Quaternion();
  private readonly position = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);

  constructor(private readonly scene: Scene, private readonly material: Material,
    private readonly heightAt: (point: Point) => number = boardSurfaceHeight, private readonly settlement?: SettlementPlan,
    private readonly camp?: TacticalCampPlan, private readonly models: Material = material) {
    if (models !== material) this.contacts = contactShadows(scene);
    this.posts = wallFootings(settlement);
    this.groundWalls = new GroundWallCollision(settlement);
    this.looseMounts = new LooseMounts(scene, models, heightAt, this.groundWalls);
    this.wallDecks = new Map((settlement?.siege?.walls ?? []).map((wall) => [wall.id, wall]));
    this.standingGround = settlement ? (point) => settlementElevation(settlement, point) : heightAt;
    this.wallPassages = settlement?.siege?.sections?.flatMap(({ id, from, to, strength }): FormationPassage[] => {
      const dx = to[0] - from[0];
      const dy = to[1] - from[1];
      const length = Math.hypot(dx, dy);
      return length > 0 ? [{
        id, strength, center: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2],
        tangent: [dx / length, dy / length], normal: [-dy / length, dx / length], halfWidth: length / 2,
      }] : [];
    }) ?? [];
    this.gatePassages = settlement?.siege?.entries.flatMap(({ id, kind, position, outside, inside, openingWidth }): FormationPassage[] => {
      const length = distance(outside, inside);
      if (kind !== 'gate' || !length || !openingWidth) return [];
      const normal: Point = [(inside[0] - outside[0]) / length, (inside[1] - outside[1]) / length];
      return [{ id, center: position, normal, tangent: [-normal[1], normal[0]], halfWidth: openingWidth / 2, strength: 0 }];
    }) ?? [];
  }

  setWallSectionStrengths(strengths?: Readonly<Record<string, number>>) {
    this.groundWalls.setSections(strengths);
    if (this.wallPassages.length) this.openWalls = this.wallPassages.filter(({ id, strength }) => (strengths?.[id] ?? strength) <= 0);
  }

  positionOf(marker: BoardMarker) {
    const actor = this.items.get(marker.id);
    return actor?.displayPoint ?? actor?.point ?? markerPoint(marker);
  }

  elevationOf(marker: BoardMarker) {
    return this.items.get(marker.id)?.displayElevation ?? (marker.kind === 'fleet' || marker.monumentAtSea ? 0
      : this.heightAt(this.positionOf(marker)) + (marker.elevation ?? 0));
  }

  visibleFigureAnchors(id: string): Vertex[] {
    const mounts = this.looseMounts.anchors(id);
    if (mounts) return mounts;
    const actor = this.items.get(id);
    if (!actor?.matrices || !actor.lastPose || !actor.visibleCount) return [];
    const { matrices, visibleCount } = actor;
    const lift = (actor.groundRanks?.scale ?? 1) * 0.75;
    return Array.from({ length: visibleCount }, (_, figure) => {
      const position = figure * 16 + 12;
      return [matrices[position], -matrices[position + 2], matrices[position + 1] + lift];
    });
  }

  figureCasualtyPose(id: string, index: number): { point: Point; height: number; yaw: number; scale: number } | undefined {
    const actor = this.items.get(id);
    if (!actor?.matrices || !actor.lastPose || index < 0 || index >= (actor.visibleCount ?? 0)) return;
    const matrix = actor.matrices;
    const start = index * 16;
    return { point: [matrix[start + 12], -matrix[start + 14]], height: matrix[start + 13],
      yaw: Math.atan2(matrix[start + 8], matrix[start + 10]), scale: Math.hypot(matrix[start], matrix[start + 1], matrix[start + 2]) };
  }

  setMarkers(markers: readonly BoardMarker[]) {
    if (this.gatePassages.length) {
      const opened = new Set(markers.flatMap(({ gateId, strength }) => gateId && strength === 0 ? [gateId] : []));
      this.groundWalls.setGates(opened);
      this.openGates = this.gatePassages.filter(({ id }) => opened.has(id));
    }
    this.looseMounts.set(markers.filter(({ kind }) => kind === 'mount'));
    const liveIds = new Set(markers.map(({ id }) => id));
    const ladders = new Map(markers.flatMap((marker) => marker.ladder ? [[marker.id, marker] as const] : []));
    this.inFight = new Map(markers.flatMap(({ id, climbingContestedBy }) =>
      climbingContestedBy ? [[climbingContestedBy, id] as const] : []));
    for (const [id, actor] of this.items) {
      if (liveIds.has(id)) continue;
      actor.badge.dispose();
      actor.distantModel?.dispose();
      actor.nearModel?.dispose();
      actor.shootingModel?.dispose();
      actor.ladderBatch?.mesh.dispose();
      actor.wake?.dispose();
      this.items.delete(id);
    }
    for (const marker of markers) {
      if (marker.kind === 'mount') continue;
      const actor = this.items.get(marker.id);
      if (!actor || actor.marker.unitType !== marker.unitType || actor.marker.kind !== marker.kind ||
          actor.capacity !== figureCapacity(marker) || !!actor.marker.commander !== !!marker.commander ||
          actor.marker.color !== marker.color || actor.marker.side !== marker.side || actor.marker.faction !== marker.faction) {
        actor?.badge.dispose();
        actor?.distantModel?.dispose();
        actor?.nearModel?.dispose();
        actor?.shootingModel?.dispose();
        actor?.ladderBatch?.mesh.dispose();
        actor?.wake?.dispose();
        const opening = marker.observedMarchMs && marker.previousPoint ? { ...marker, point: marker.previousPoint } : marker;
        const next = makeActor(opening, this.scene, this.material, this.models);
        if (opening !== marker) beginTravel(next, marker);
        next.marker = marker;
        this.setWallPose(next, marker, ladders);
        this.items.set(marker.id, next);
        continue;
      }
      if (glyphKey(marker) !== actor.visualKey) {
        actor.badge.dispose();
        actor.badge = badge(marker, this.scene, marker.kind === 'fleet' && marker.unitType ? this.models : this.material);
        actor.visualKey = glyphKey(marker);
      }
      const mountChanged = !!actor.marker.dismounted !== !!marker.dismounted;
      if (actor.model && actor.matrices && (mountChanged || hasDagger(actor.marker) !== hasDagger(marker))) {
        actor.distantModel?.dispose();
        actor.nearModel?.dispose();
        actor.nearModel = undefined;
        actor.shootingModel?.dispose();
        actor.shootingModel = undefined;
        actor.shot = undefined;
        if (actor.ladderBatch) actor.ladderBatch.groundMesh = undefined;
        actor.model = actor.distantModel = model(marker, this.scene, this.models, false);
        bindFigureInstances(actor, actor.model);
        actor.lastPose = undefined;
      }
      const wedgeChanged = (mountedWedge(marker) || mountedWedge(actor.marker))
        && mountedWedgeCount(marker, actor.capacity) !== mountedWedgeCount(actor.marker, actor.capacity);
      const groupChanged = actor.marker.groupFigures !== marker.groupFigures || wedgeChanged;
      if (actor.soldiers && (mountChanged || groupChanged || actor.marker.formation !== marker.formation || actor.marker.spacing !== marker.spacing)) {
        actor.previousRanks = mountChanged || groupChanged ? undefined : actor.groundRanks;
        actor.rankBlend = actor.previousRanks ? 0 : 1;
        actor.groundRanks = formationRanks(marker, actor.capacity, actor.soldiers);
        actor.passageRanks = undefined;
        actor.lastPose = undefined;
      }
      if (mountChanged) {
        actor.wallRanks = undefined;
        actor.deckRanks = undefined;
      }
      if (marker.battleTick !== undefined && actor.marker.battleTick !== undefined && marker.battleTick < actor.marker.battleTick) {
        actor.point = markerPoint(marker);
        actor.heading = marker.heading ?? actor.heading;
        actor.motion?.reset();
        actor.slots = undefined;
        actor.assignedRanks = undefined;
        actor.rankHeading = undefined;
        actor.reformNearWall = undefined;
        actor.wallShift = undefined;
        actor.rejoinAfterLadder = undefined;
        actor.visibleCount = 0;
        actor.lastPose = undefined;
      } else if (atWall(actor.marker) !== atWall(marker) || !!actor.marker.wallWalk !== !!marker.wallWalk) {
        actor.motion?.reset();
      }
      beginTravel(actor, marker);
      this.setWallPose(actor, marker, ladders);
      actor.marker = marker;
    }
  }

  private setWallPose(actor: Actor, marker: BoardMarker, ladders: ReadonlyMap<string, BoardMarker>) {
    if (!actor.model) return;
    const entryId = marker.climbingEntryId;
    const stationId = marker.wallStationId ?? (marker.climbingDirection !== 'assault' ? entryId : undefined);
    const post = stationId ? this.posts.get(stationId) : atWall(marker) && !marker.climbing && !marker.wallWalk
      ? [...this.posts.values()].find(({ station }) => distance(station.position, marker.point) < 0.13) : undefined;
    if (marker.wallWalk) actor.deckRanks ??= deckRanks(marker, actor.capacity);
    if (actor.post !== post || !actor.wallRanks) actor.wallRanks = wallRanks(marker, actor.capacity, post);
    actor.post = post;
    if (!marker.climbing || entryId !== actor.marker.climbingEntryId) actor.visualClimb = undefined;
    if (!marker.climbing) {
      if (actor.climb?.ladder && actor.visibleCount && !atWall(marker)) actor.rejoinAfterLadder = true;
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
    const exit: Point = live?.ladder?.exit ?? known?.inside ?? [crest[0] + Math.sin(heading) * 1.7, crest[1] - Math.cos(heading) * 1.7];
    actor.climb = { foot, crest, exit, height: live?.ladder ? live.ladder.height - 0.42 : known?.elevation ?? 2.4, heading, ladder: true };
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

  fire(id: string, target: Point) {
    const actor = this.items.get(id);
    if (actor?.model) actor.shot = { target, age: 0 };
  }

  private updateDetail(actor: Actor, pixels: number, drawBow: boolean) {
    if (!actor.model || !actor.matrices) return;
    const isNear = actor.model === actor.nearModel;
    const dense = actor.capacity >= 40;
    const near = isNear ? pixels >= (dense ? 25 : 21) : pixels > (dense ? 33 : 27);
    const slot = drawBow ? 'shootingModel' : near ? 'nearModel' : 'distantModel';
    if (!actor[slot]) {
      actor[slot] = model(actor.marker, this.scene, this.models, near, drawBow);
      bindFigureInstances(actor, actor[slot]);
    }
    if (actor.model === actor[slot]) return;
    actor.model.setEnabled(false);
    actor.model = actor[slot];
    actor.lastPose = undefined;
  }

  private updateLadderBatch(actor: Actor, mesh: Mesh, onLadder: boolean) {
    if (actor.ladderBatch?.groundMesh && (actor.ladderBatch.groundMesh !== mesh || !onLadder)) {
      bindFigureInstances(actor, actor.ladderBatch.groundMesh);
      actor.ladderBatch.groundMesh = undefined;
    }
    if (!onLadder) {
      actor.ladderBatch?.mesh.setEnabled(false);
      if (actor.ladderBatch) actor.ladderBatch.approach = undefined;
      return;
    }
    if (!actor.ladderBatch) {
      const climbers = new Float32Array(actor.capacity * 16);
      const ladder = model(actor.marker, this.scene, this.models, true, false, true);
      bindFigureInstances(actor, ladder, climbers);
      actor.ladderBatch = { mesh: ladder, climbers, ground: new Float32Array(climbers.length), joining: 1 };
    }
    if (!actor.ladderBatch.groundMesh) {
      bindFigureInstances(actor, mesh, actor.ladderBatch.ground);
      actor.ladderBatch.groundMesh = mesh;
    }
    return actor.ladderBatch;
  }

  frame(delta: number, paused: boolean, inView: (point: Point) => boolean, pixels: number) {
    let needsAnimation = false;
    const passages = [...this.openWalls, ...this.openGates, ...bridgePassages];
    const formations = new Map<Actor, VisibleFormation>();
    for (const actor of this.items.values()) {
      if (!actor.model) continue;
      if (actor.previousRanks) {
        actor.rankBlend = paused || !delta ? 1 : Math.min(1, actor.rankBlend + delta * 3.5);
        if (actor.rankBlend >= 1) actor.previousRanks = undefined;
      }
      const formation = formationFor(actor, this.heightAt(actor.point) + (actor.marker.elevation ?? 0), passages);
      if (formation) formations.set(actor, formation);
    }
    const deployed = [...formations];
    for (let index = 0; index < deployed.length; index += 1) {
      const [leftActor, left] = deployed[index];
      for (let other = index + 1; other < deployed.length; other += 1) {
        const [rightActor, right] = deployed[other];
        if (leftActor.marker.meleeTargetId || rightActor.marker.meleeTargetId) continue;
        const compression = compressionAt(left, right);
        left.compression = Math.min(left.compression, compression);
        right.compression = Math.min(right.compression, compression);
      }
    }
    for (const actor of this.items.values()) {
      const { marker, badge, matrices, wake, motion } = actor;
      const layout = formations.get(actor);
      const passage = layout?.passage;
      const equipment = landUnitIsHeavyEngine(marker.unitType);
      let point = markerPoint(marker);
      if (layout && marker.parentUnitId && !marker.meleeTargetId) {
        const leader = this.items.get(marker.parentUnitId);
        const riders = leader && formations.get(leader);
        if (leader && riders) point = trailingFootPoint(point, layout, leader, riders, this.groundWalls);
      }
      const opponent = this.inFight.get(marker.id);
      const opponentCrest = opponent ? this.items.get(opponent)?.climb?.crest : undefined;
      const engaged = !!opponent || !!marker.climbingContested || !!marker.climbingContestedBy;
      const moving = !!((actor.model || wake) && (marker.moving || marker.climbing || marker.yieldingTo || engaged) && !paused);
      const dagger = hasDagger(marker);
      if (actor.shot && !paused) {
        actor.shot.age += delta;
        if (actor.shot.age >= .48) actor.shot = undefined;
      }
      const shot = actor.shot;
      const archer = figureKind(marker);
      const drawBow = !!shot && !dagger && (archer === 'B' || archer === 'RB');
      const fighting = dagger && !paused;
      const elevated = atWall(marker);
      const groundUnit = !!actor.model && (!elevated || !!marker.wallWalk) && !marker.snapMotion;
      const previousPoint = actor.point;
      const toDestination = distance(previousPoint, point);
      const blend = groundUnit ? paused ? 0 : toDestination < 0.003 ? 1 : 1 - Math.exp(-delta * 23)
        : moving ? Math.min(1, delta * 28) : 1;
      actor.point = travelPoint(actor, delta, paused, point) ??
        [actor.point[0] + (point[0] - actor.point[0]) * blend, actor.point[1] + (point[1] - actor.point[1]) * blend];
      const heading = marker.heading ?? actor.heading;
      const turn = turnBetween(actor.heading, heading);
      const step = groundUnit && !paused ? headingStep(turn, delta) : turn * blend;
      const canReorientRanks = !!motion && groundUnit && !elevated && !passage;
      const axis = actor.rankHeading ?? actor.heading;
      const rankTurn = turnBetween(axis, heading);
      const sharpTurn = canReorientRanks && !paused && Math.abs(rankTurn) >= Math.PI / 3;
      if (!canReorientRanks) actor.rankHeading = undefined;
      else if (!paused) actor.rankHeading = sharpTurn ? heading : axis + headingStep(rankTurn, delta);
      actor.heading += step;
      const centerMoving = groundUnit && !paused && distance(previousPoint, actor.point) > 0.002;
      const centerSettling = groundUnit && !paused && (toDestination > 0.003 || Math.abs(turn - step) > 0.004
        || Math.abs(turnBetween(actor.rankHeading ?? heading, heading)) > 0.004);
      const lane = updateYieldLane(actor, !elevated && !equipment && marker.yieldingTo ? this.items.get(marker.yieldingTo) : undefined, delta, paused);
      const target = marker.meleeTargetId ? this.items.get(marker.meleeTargetId) : undefined;
      const contact = layout && !elevated && !passage && !equipment && !marker.routed
        ? updateGroundContact(actor, target && !atWall(target.marker) && (target.marker.strength ?? 100) > 0 ? target : undefined, delta, paused)
        : (actor.contact = undefined);
      const supportingHeight = elevated && !marker.climbing ? this.standingGround : this.heightAt;
      const deck = marker.wallWalk && this.wallDecks.get(marker.wallWalk.wallId);
      const nextDeck = marker.wallWalk?.joiningWallId ? this.wallDecks.get(marker.wallWalk.joiningWallId) : undefined;
      const crest = marker.elevation ?? actor.post?.station.elevation ?? 0;
      const elevation = marker.kind === 'fleet' || marker.monumentAtSea ? 0 : supportingHeight(actor.point) + crest;
      let settling = false;
      let spacing = 1;
      let front: ContactFront | undefined;
      const formationHeading = elevated ? actor.climb?.heading ?? actor.post?.heading ?? marker.wallHeading ?? actor.heading
        : passage?.heading ?? actor.rankHeading ?? actor.heading;
      const cos = Math.cos(formationHeading);
      const sin = Math.sin(formationHeading);
      const path = actor.climb;
      if (path) {
        const progress = unitInterval(marker.climbingProgress ?? (path.height ? crest / path.height : 0));
        const inward = (point[0] - path.crest[0]) * Math.sin(path.heading) - (point[1] - path.crest[1]) * Math.cos(path.heading);
        const target = path.ladder && inward > 0.0001 && !marker.climbingRepelled ? 2 - progress : progress;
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
        const compression = elevated ? 1 : layout.compression;
        const change = compression - actor.spacing;
        actor.spacing = paused || !delta || Math.abs(change) < 0.008 ? compression : actor.spacing + change * Math.min(1, delta * 9);
        spacing = elevated ? 1 : actor.spacing;
        settling = !paused && !elevated && Math.abs(spacing - compression) >= 0.008;
        if (contact) {
          front = contactFront(contact, layout, target ? formations.get(target) : undefined, cos, sin, spacing);
          const retreat = Math.min(0, front.shift) * front.blend;
          const center: Point = [actor.point[0] + front.x * retreat, actor.point[1] + front.y * retreat];
          actor.displayPoint = center;
          actor.displayElevation = this.heightAt(center);
          badge.position.set(center[0], actor.displayElevation, -center[1]);
        }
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
      const visible = alive && ((!actor.model && !wake) || inView(actor.displayPoint ?? actor.point));
      badge.setEnabled(visible);
      const specialMarch = elevated && !marker.wallWalk || !actor.model ? moving : equipment && centerMoving;
      needsAnimation ||= ((specialMarch || centerSettling || fighting || settling || !paused &&
        (!!contact || !!actor.previousRanks || !!shot || !!lane || !!motion?.active)) && visible) || !!actor.travel;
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
      if (visible) this.updateDetail(actor, pixels, drawBow);
      const model = actor.model;
      if (!model || !matrices) continue;
      const walking = marker.pace === 'walk';
      if (specialMarch || fighting || contact && !paused) actor.phase += delta * (walking && !engaged && !contact ? 8 : 12);
      model.setEnabled(visible && (actor.ladderBatch?.groundMesh !== model || model.thinInstanceCount > 0));
      if (!visible || !layout) {
        if (motion) motion.reset();
        actor.ladderBatch?.mesh.setEnabled(false);
        if (actor.ladderBatch) actor.ladderBatch.approach = undefined;
        actor.visibleCount = 0;
        actor.rejoinAfterLadder = undefined;
        actor.slots = undefined;
        actor.assignedRanks = undefined;
        actor.wasInPassage = undefined;
        actor.rankHeading = undefined;
        actor.reformNearWall = undefined;
        actor.wallShift = undefined;
        actor.lastPose = undefined;
        continue;
      }
      const ladderBatch = this.updateLadderBatch(actor, model, !!path?.ladder);
      if (ladderBatch && !ladderBatch.approach && actor.visibleCount && actor.lastPose && actor.visualClimb !== undefined && actor.visualClimb < 0.3) {
        ladderBatch.approach = matrices.slice();
        ladderBatch.joining = 0;
      }
      if (ladderBatch && !paused) ladderBatch.joining = unitInterval(ladderBatch.joining + delta * 2.8);
      let onLadder = 0;
      let onGround = 0;
      const footsteps = groundUnit ? motion : undefined;
      if (motion && !footsteps) {
        motion.reset();
        actor.slots = undefined;
        actor.assignedRanks = undefined;
        actor.wasInPassage = undefined;
        actor.wallShift = undefined;
      }
      const { ranks, count } = layout;
      const previousCount = actor.visibleCount ?? 0;
      const rejoining = !!actor.rejoinAfterLadder;
      const leavingPassage = !!actor.wasInPassage && !passage;
      const reassign = !!footsteps && previousCount > 0 && (sharpTurn || rejoining || leavingPassage
        || actor.assignedRanks !== ranks || previousCount !== count);
      actor.assignedRanks = footsteps ? ranks : undefined;
      actor.wasInPassage = !!footsteps && !!passage;
      const limbMotion = model.isVerticesDataPresent(infantryLegAttribute) ? actor.gait : undefined;
      const pose = [actor.point[0], actor.point[1], actor.heading, actor.phase, count, specialMarch, elevation, formationHeading, elevated,
        !!marker.climbing, actor.visualClimb ?? -1, engaged, !!marker.climbingRepelled, spacing, !!opponent, dagger, walking,
        passage?.amount ?? 0, passage?.shift[0] ?? 0, passage?.shift[1] ?? 0, layout.width, layout.depth, actor.rankBlend,
        front?.x ?? 0, front?.y ?? 0, front?.shift ?? 0, front?.blend ?? 0, shot?.age ?? -1,
        lane?.strength ?? 0, lane?.point[0] ?? 0, lane?.point[1] ?? 0, lane?.across[0] ?? 0, lane?.across[1] ?? 0];
      if (!reassign && (!footsteps?.active || paused) && actor.lastPose?.every((value, index) => value === pose[index])) {
        if (actor.wallShift) this.displayWallShift(actor, actor.wallShift);
        continue;
      }
      actor.lastPose = pose;
      const marching = specialMarch && !front;
      const strideDelta = paused ? 0 : delta;
      if (sharpTurn) footsteps?.clearTrail();
      footsteps?.advance(actor.point, formationHeading, strideDelta);
      if (rejoining && footsteps) {
        for (let index = 0; index < Math.min(count, previousCount); index += 1) {
          const start = index * 16;
          footsteps.seed(index, matrices[start + 12], -matrices[start + 14], Math.atan2(matrices[start + 8], matrices[start + 10]));
        }
      }
      actor.rejoinAfterLadder = undefined;
      const loose = marker.spacing === 'loose';
      // The formation footprint can change without altering the figures' size.
      const modelScale = ranks.scale;
      this.scale.setAll(modelScale);
      const [originX, originY] = front ? actor.displayPoint ?? actor.point : actor.point;
      let x = originX + (passage?.shift[0] ?? 0);
      let y = originY + (passage?.shift[1] ?? 0);
      const bank = !passage && !elevated && !equipment && bankFit(x, y, layout.width, layout.depth, cos, sin);
      const fightColumn = opponentCrest ? (opponentCrest[0] - x) * cos + (opponentCrest[1] - y) * sin : 0;
      const riding = mounted(figureKind(marker));
      const clearance = (riding ? 0.39 : equipment ? 0.66 : 0.27) * Math.max(0.65, modelScale);
      const groundReach = layout.width + layout.depth + 2.8 + clearance;
      const groundClamp = elevated ? undefined : this.groundWalls.nearby(actor.point, groundReach, previousPoint);
      const ladderApproach = ladderBatch && path ? this.groundWalls.nearby(path.foot, 9) : undefined;
      const ladderLanding = ladderBatch && path ? this.groundWalls.nearby(path.exit, 9) : undefined;
      const slotOffset = (slot: number): Point => {
        const offset = ranks.offsets[slot];
        if (!passage) return offset;
        const [column, row] = offset;
        const [nextColumn, nextRow] = passage.ranks.offsets[slot];
        return [column + (nextColumn - column) * passage.amount, row + (nextRow - row) * passage.amount];
      };
      const targetAt = (slot: number) => {
        const [column, row] = slotOffset(slot);
        return rankPoint(x, y, column * spacing, row * spacing, cos, sin);
      };
      actor.reformNearWall = !!(footsteps && groundClamp && !passage && !front && (rejoining || sharpTurn || actor.reformNearWall));
      actor.wallShift = undefined;
      if (actor.reformNearWall && groundClamp && !bank) {
        const [dx, dy] = wallReformShift(groundClamp, targetAt, count, clearance);
        if (Math.hypot(dx, dy) > 0.01) {
          x += dx;
          y += dy;
          actor.wallShift = [dx, dy];
          this.displayWallShift(actor, actor.wallShift);
        }
      }
      if (reassign) {
        actor.slots ??= new Uint16Array(actor.capacity);
        if (count > this.formationSlots.capacity) this.formationSlots = new FormationSlots(count);
        this.formationSlots.match(matrices, previousCount, actor.slots, count, (slot) => {
          const point = targetAt(slot);
          return groundClamp?.(point, clearance) ?? point;
        });
      }
      for (let index = 0; index < count; index += 1) {
        const soldier = actor.soldiers?.[index];
        const individualPhase = soldier?.phase ?? index * 2.39;
        const rhythm = actor.phase * (soldier?.cadence ?? 1) + individualPhase;
        const [column, row] = marker.climbing ? [0, (index - (count - 1) / 2) * 0.23]
          : slotOffset(actor.slots?.[index] ?? index);
        const wave = Math.sin(rhythm);
        const softStep = Math.sin(rhythm * 0.48 + index * 0.11);
        let figure = rankPoint(x, y, column * spacing, row * spacing, cos, sin);
        if (groundClamp) figure = groundClamp(figure, clearance);
        let yaw = formationHeading;
        let gait = individualPhase;
        let effort = 0;
        let isClimbing = false;
        if (footsteps) {
          const slot = footsteps.place(index, figure[0], figure[1], yaw, column * spacing, row * spacing, strideDelta,
            riding, walking, modelScale, soldier?.cadence ?? 1, passage?.amount ?? 0, !passage && !front && !bank && !actor.wallShift);
          const poses = footsteps.poses;
          figure = [poses[slot + soldierPose.x], poses[slot + soldierPose.y]];
          yaw = poses[slot + soldierPose.heading];
          gait += poses[slot + soldierPose.phase];
          effort = poses[slot + soldierPose.effort];
        }
        let pitch = marching && equipment ? wave * 0.022 : 0.02 + effort * (walking ? 0.014 : 0.033);
        let roll = 0;
        if (shot && !dagger) {
          const direction = Math.atan2(shot.target[0] - x, y - shot.target[1]);
          const fade = 1 - unitInterval(shot.age / .48);
          if (drawBow && !passage) yaw += Math.atan2(Math.sin(direction - yaw), Math.cos(direction - yaw)) * (elevated ? .40 : .92);
          pitch -= fade * fade * (equipment ? .085 : .19);
        }
        let base = this.heightAt === boardSurfaceHeight && !passage && !front ? elevation : this.heightAt(figure);
        let lift = equipment ? 0.18 + (marching ? Math.abs(wave) * 0.03 : 0)
          : 0.075 + effort * Math.abs(Math.sin(gait)) * (riding ? 0.045 : 0.018);
        if (!elevated && !passage && !equipment && soldier) {
          yaw += soldier.lateral * (loose ? 0.24 : 0.095);
          roll = Math.cos(gait) * effort * (riding ? 0.036 : 0.019);
        }
        if (elevated) {
          // The figure origin is just below its boots. The boots rest on the real deck.
          lift = 0.01 - 0.055 * modelScale;
          base = supportingHeight(figure) + crest;
          pitch = 0;
          if (deck) {
            const first = wallDeckPoint(figure, deck);
            const second = nextDeck && wallDeckPoint(figure, nextDeck);
            const onNext = second && distance(figure, second) < distance(figure, first);
            figure = onNext ? second : first;
            base = supportingHeight(figure) + (onNext ? nextDeck.height : deck.height);
            roll = Math.cos(gait) * effort * 0.019;
          } else if (path?.ladder && actor.visualClimb !== undefined) {
            const step = ladderFooting(path, actor.visualClimb, index, count, this.heightAt, {
              groundOffsets: actor.groundRanks?.offsets,
              contested: engaged,
              repelled: marker.climbingRepelled,
              tangentLimit: actor.post?.tangentLimit,
            });
            isClimbing = step.phase === 'climbing' || step.phase === 'descending';
            const clamp = step.phase === 'waiting' ? ladderApproach : step.phase === 'landed' ? ladderLanding : undefined;
            const approach = ladderBatch?.approach;
            const joining = ladderBatch?.joining ?? 1;
            const start = index * 16;
            const spot: Point = step.phase === 'waiting' && approach && joining < 1
              ? [approach[start + 12] + (step.point[0] - approach[start + 12]) * joining,
                -approach[start + 14] + (step.point[1] + approach[start + 14]) * joining]
              : step.point;
            figure = clamp?.(spot, clearance) ?? spot;
            base = this.heightAt(figure) + step.height;
            yaw = step.yaw;
            if (!isClimbing && strideDelta && index < (actor.visibleCount ?? 0)) {
              effort = unitInterval(Math.hypot(figure[0] - matrices[start + 12], figure[1] + matrices[start + 14]) / (strideDelta * 2.5));
              gait += actor.phase;
            }
            if (isClimbing) {
              pitch = marker.climbingRepelled ? -0.08 : (engaged ? 0.30 : 0.20) + (moving ? wave * 0.037 : 0);
              roll = moving ? wave * (engaged ? 0.14 : 0.060) : 0;
              lift += 0.022;
            }
          } else if (path && actor.visualClimb !== undefined) {
            const step = climbFooting(path, actor.visualClimb, index, this.heightAt);
            figure = step.point;
            base = this.heightAt(figure) + step.height;
            if (marker.climbingDirection === 'down') yaw += Math.PI;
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
        } else if (front && soldier) {
          const dx = figure[0] - x;
          const dy = figure[1] - y;
          const depth = Math.max(0, front.edge - (dx * front.x + dy * front.y));
          const across = dx * -front.y + dy * front.x;
          const frontage = front.blend * unitInterval((front.halfWidth + 0.5 - Math.abs(across)) / 0.62);
          const active = frontage * Math.sqrt(unitInterval(1 - depth / front.activeDepth));
          if (active > 0) {
            const cycle = Math.sin(rhythm * 0.58 + soldier.inward * 2.4);
            const strike = Math.max(0, cycle) ** 3;
            const recover = Math.max(0, -cycle) ** 2;
            const forward = active * (Math.max(0, front.shift) + strike * 0.23 - recover * 0.16 + soldier.inward * 0.09);
            const sidestep = active * (soldier.lateral * 0.18 + softStep * 0.09);
            figure = [figure[0] + front.x * forward - front.y * sidestep,
              figure[1] + front.y * forward + front.x * sidestep];
            const aim = Math.atan2(front.x, -front.y) + soldier.lateral * 0.33 + softStep * 0.16;
            yaw += Math.atan2(Math.sin(aim - yaw), Math.cos(aim - yaw)) * active;
            pitch += active * (0.10 + strike * 0.28 - recover * 0.13);
            roll += active * (softStep * 0.15 + soldier.lateral * strike * 0.22);
            lift += active * (strike * 0.08 + Math.abs(softStep) * 0.035);
            base = this.heightAt(figure);
          }
        } else if (dagger) {
          pitch += 0.09 + (fighting ? wave * 0.065 : 0);
          roll = fighting ? wave * 0.07 : 0;
        }
        if (lane && !elevated && !front) {
          figure = yieldFigure(figure, actor.point, lane, !!passage);
          base = this.heightAt(figure);
        }
        if (bank) {
          const { nx, ny, extent, fraction } = bank;
          const along = (figure[0] - x) * nx + (figure[1] - y) * ny;
          const shift = Math.max(0, fraction * (extent - along));
          figure = [figure[0] + nx * shift, figure[1] + ny * shift];
          base = this.heightAt(figure);
        }
        if (groundClamp) {
          figure = groundClamp(figure, clearance);
          base = this.heightAt(figure);
        }
        if (limbMotion && !isClimbing) {
          const amplitude = front ? effort * 0.34 : effort * (walking ? 0.78 : 1);
          const gaitIndex = (ladderBatch ? onGround : index) * 2;
          limbMotion[gaitIndex] = Math.sin(gait) * amplitude;
          limbMotion[gaitIndex + 1] = Math.cos(gait) * amplitude;
        }
        this.position.set(figure[0], lift + base, -figure[1]);
        Quaternion.RotationYawPitchRollToRef(yaw, pitch, roll, this.rotation);
        Matrix.ComposeToRef(this.scale, this.rotation, this.position, this.matrix);
        this.matrix.copyToArray(matrices, index * 16);
        if (ladderBatch) {
          if (isClimbing) this.matrix.copyToArray(ladderBatch.climbers, onLadder++ * 16);
          else this.matrix.copyToArray(ladderBatch.ground, onGround++ * 16);
        }
      }
      actor.visibleCount = count;
      if (ladderBatch) {
        model.setEnabled(onGround > 0);
        ladderBatch.mesh.setEnabled(onLadder > 0);
        ladderBatch.mesh.thinInstanceCount = onLadder;
        ladderBatch.mesh.thinInstanceBufferUpdated('matrix');
      }
      model.thinInstanceCount = ladderBatch ? onGround : count;
      model.thinInstanceBufferUpdated('matrix');
      if (limbMotion) model.thinInstanceBufferUpdated(infantryGaitAttribute);
      needsAnimation ||= !paused && !!footsteps?.active;
    }
    if (this.contacts) {
      for (const [actor, { ranks, count }] of formations) {
        if (actor.matrices && actor.model?.isEnabled() && !actor.marker.climbing) {
          const kind = figureKind(actor.marker);
          const base = mounted(kind) ? .65 : landUnitIsHeavyEngine(kind) ? .92 : .41;
          this.contacts.add(actor.matrices, count, ranks.scale * base);
        }
      }
      this.looseMounts.addContactShadows(this.contacts.add);
      this.contacts.finish();
    }
    return needsAnimation;
  }

  private displayWallShift(actor: Actor, shift: Point) {
    const point = offset(actor.point, shift[0], shift[1]);
    actor.displayPoint = point;
    actor.displayElevation = this.heightAt(point);
    actor.badge.position.set(point[0], actor.displayElevation, -point[1]);
  }
}
