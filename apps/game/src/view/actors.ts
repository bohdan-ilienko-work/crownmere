import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { Scene } from '@babylonjs/core/scene';
import { LAND_UNITS, type LandUnitKind, type Point } from '@crownmere/simulation';
import { Surface, distance, joinRing, offset, tint } from './geometry';

export interface BoardMarker {
  id: string;
  point: Point;
  label?: string;
  color: string;
  kind: 'city' | 'army' | 'unit' | 'gate' | 'fleet' | 'landmark';
  side?: 'friendly' | 'enemy';
  selected?: boolean;
  strength?: number;
  unitType?: string;
  heading?: number;
  moving?: boolean;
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

function standard(surface: Surface, shade: string, scale: number) {
  const height = 4.7 * scale;
  surface.tower(origin, 0.15, height + 0.3 * scale, 0.14 * scale, 0.11 * scale, '#6F5437', 5);
  surface.tower(origin, height + 0.3 * scale, height + 0.63 * scale, 0.2 * scale, 0.04 * scale, ivory, 5);
  const corners = [[0.08 * scale, 0, height], [2.4 * scale, 0.19 * scale, height - 0.25 * scale],
    [1.73 * scale, 0.26 * scale, height - 0.82 * scale], [2.27 * scale, 0.22 * scale, height - 1.43 * scale],
    [0.08 * scale, 0, height - 1.6 * scale]] as const;
  surface.triangle(corners[0], corners[1], corners[2], shade);
  surface.quad(corners[0], corners[2], corners[3], corners[4], tint(shade, 0.87));
  surface.triangle([0.75 * scale, -0.035 * scale, height - 0.4 * scale],
    [1.38 * scale, 0.02 * scale, height - 0.76 * scale], [0.76 * scale, -0.03 * scale, height - 1.10 * scale], dark);
}

function badge(marker: BoardMarker, scene: Scene, material: StandardMaterial) {
  const surface = new Surface();
  const { kind, color, side, selected } = marker;
  if (kind === 'city') {
    surface.disc(origin, 1.34, 0.26, '#5D6148', 8);
    surface.disc(origin, 1.09, 0.3, color, 8);
    if (selected) surface.ribbon(joinRing(ring(2.6, 14)), 0.2, 0.32, ivory);
    standard(surface, color, 0.92);
  } else if (kind === 'landmark') {
    surface.disc(origin, selected ? 1.17 : 0.79, 0.41, ivory, 4);
    surface.disc(origin, selected ? 0.67 : 0.39, 0.43, color, 4);
  } else if (kind === 'gate') {
    const indicator = ring(1.7, 4);
    surface.ribbon(joinRing(indicator), 0.22, 3.3, selected ? ivory : color);
  } else if (kind === 'army' || kind === 'fleet') {
    surface.disc(origin, 2.45, 0.13, dark, 12);
    surface.prism(ring(2.06, kind === 'army' ? 12 : 4), 0.21, 0.7, color);
    surface.disc(origin, 1.56, 0.73, tint(color, 0.8), 12);
    if (selected) surface.ribbon(joinRing(ring(2.72, 16)), 0.25, 0.24, ivory);
    if (kind === 'army') standard(surface, color, 1.36);
    else {
      surface.prism([[-1.85, 0], [-1.04, -0.62], [1.04, -0.62], [1.85, 0], [1.04, 0.62], [-1.04, 0.62]], 0.65, 1.15, '#A7793D');
      surface.box(origin, 1.3, 0.39, 1.13, 1.61, color);
      standard(surface, color, 0.7);
    }
  } else {
    const sides = side === 'enemy' ? 4 : 16;
    const outline = ring(side === 'enemy' ? 3.35 : 3.12, sides);
    surface.disc(origin, 2.83, 0.16, tint(color, 0.56), sides);
    surface.ribbon(joinRing(outline), 0.18, 0.18, color);
    if (selected) surface.ribbon(joinRing(ring(side === 'enemy' ? 3.78 : 3.55, sides)), 0.27, 0.22, ivory);
  }
  return surface.mesh(`${kind} ${marker.id}`, scene, material);
}

function model(marker: BoardMarker, scene: Scene, material: StandardMaterial) {
  const surface = new Surface();
  const skin = marker.side === 'enemy' ? '#D8A776' : '#9AAD67';
  const cloak = marker.color;
  const isSpear = marker.unitType === 'P';
  const isArcher = marker.unitType === 'B';
  surface.box([-0.16, 0], 0.14, 0.28, 0.03, 0.43, '#574632');
  surface.box([0.16, 0], 0.14, 0.28, 0.03, 0.43, '#574632');
  surface.tower(origin, 0.35, 0.89, 0.34, 0.28, cloak, 5);
  surface.tower([0, -0.07], 0.85, 1.27, 0.29, 0.25, skin, 6);
  if (isArcher) {
    surface.tower([0, -0.05], 1.14, 1.40, 0.31, 0.11, tint(cloak, 0.78), 6);
    surface.ribbon([offset(origin, 0.3, -0.42), offset(origin, 0.47, 0), offset(origin, 0.30, 0.33)], 0.038, 0.94, '#DEC08A');
  } else {
    for (const x of [-0.19, 0.19]) surface.tower([x, -0.102], 1.19, 1.35, 0.085, 0.055, skin, 4);
    const width = isSpear ? 0.047 : 0.086;
    const height = isSpear ? 1.78 : 1.05;
    surface.box([0.37, -0.12], width, 0.06, 0.42, height, isSpear ? '#795B40' : '#D9CA9D');
    if (isSpear) surface.tower([0.37, -0.12], 1.70, 1.99, 0.106, 0.009, '#D4CEB7', 4);
  }
  surface.box([-0.30, -0.10], 0.18, isSpear ? 0.18 : 0.28, 0.53, 0.89, tint(cloak, 0.77));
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
  matrices?: Float32Array;
  capacity: number;
  heading: number;
  phase: number;
  visualKey: string;
}

function glyphKey(marker: BoardMarker) {
  return `${marker.kind}/${marker.color}/${marker.side}/${marker.selected}`;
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
    const unit = LAND_UNITS[marker.unitType as LandUnitKind];
    actor.capacity = unit?.figures ?? 20;
    actor.model = model(marker, scene, material);
    actor.matrices = new Float32Array(actor.capacity * 16);
    actor.model.thinInstanceSetBuffer('matrix', actor.matrices, 16, false);
  }
  return actor;
}

export class Actors {
  private items = new Map<string, Actor>();
  private route?: Mesh;
  private routeKey?: string;
  private readonly matrix = new Matrix();
  private readonly rotation = new Quaternion();
  private readonly position = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);

  constructor(private readonly scene: Scene, private readonly material: StandardMaterial) {}

  setMarkers(markers: readonly BoardMarker[]) {
    const liveIds = new Set(markers.map(({ id }) => id));
    for (const [id, actor] of this.items) {
      if (liveIds.has(id)) continue;
      actor.badge.dispose();
      actor.model?.dispose();
      this.items.delete(id);
    }
    for (const marker of markers) {
      const actor = this.items.get(marker.id);
      if (!actor || actor.marker.unitType !== marker.unitType || actor.marker.kind !== marker.kind ||
          actor.marker.color !== marker.color || actor.marker.side !== marker.side) {
        actor?.badge.dispose();
        actor?.model?.dispose();
        this.items.set(marker.id, makeActor(marker, this.scene, this.material));
        continue;
      }
      if (glyphKey(marker) !== actor.visualKey) {
        actor.badge.dispose();
        actor.badge = badge(marker, this.scene, this.material);
        actor.visualKey = glyphKey(marker);
      }
      actor.marker = marker;
    }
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
        surface.disc(point, radius * 1.28, 0.48, '#665436', 6);
        surface.disc(point, radius, 0.49, ivory, 6);
      }
    }
    const target = points[points.length - 1];
    const marker = ring(radius * 3.5, 4).map(([x, y]) => offset(target, x, y));
    surface.ribbon(joinRing(marker), radius * 0.46, 0.51, ivory);
    surface.disc(target, radius, 0.51, '#E2B161', 6);
    this.route = surface.mesh('planned path', this.scene, this.material);
  }

  frame(delta: number, paused: boolean) {
    let needsAnimation = false;
    for (const actor of this.items.values()) {
      const { marker, badge, model, matrices, capacity } = actor;
      const point = markerPoint(marker);
      const moving = !!(model && marker.moving && !paused);
      const blend = moving ? Math.min(1, delta * 28) : 1;
      actor.point = [actor.point[0] + (point[0] - actor.point[0]) * blend, actor.point[1] + (point[1] - actor.point[1]) * blend];
      badge.position.set(actor.point[0], 0, -actor.point[1]);
      const alive = marker.kind !== 'unit' || (marker.strength ?? 100) > 0;
      badge.setEnabled(alive);
      if (!model || !matrices) continue;
      model.setEnabled(alive);
      if (!alive) continue;
      needsAnimation ||= moving;
      if (moving) actor.phase += delta * 12;
      const heading = marker.heading ?? actor.heading;
      const turn = Math.atan2(Math.sin(heading - actor.heading), Math.cos(heading - actor.heading));
      actor.heading += turn * blend;
      const count = Math.min(capacity, Math.max(1, Math.ceil((marker.strength ?? 100) * capacity / 100)));
      const columns = Math.min(capacity, marker.unitType === 'P' ? 6 : 5);
      const rows = Math.ceil(capacity / columns);
      const spacing = marker.unitType === 'P' ? 0.87 : 0.94;
      for (let index = 0; index < count; index += 1) {
        const column = index % columns - (columns - 1) / 2;
        const row = Math.floor(index / columns) - (rows - 1) / 2;
        const local = offset(actor.point, column * spacing, row * 0.79, actor.heading);
        const wave = Math.sin(actor.phase + index * 2.39);
        const pitch = marker.moving ? wave * 0.09 : 0.02;
        const height = 0.18 + (marker.moving ? Math.abs(wave) * 0.14 : 0);
        this.position.set(local[0], height, -local[1]);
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
