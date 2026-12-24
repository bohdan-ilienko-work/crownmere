import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { Vector4 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { atlas, battleRangeAtHeight, type LandUnitKind, type Point } from '@crownmere/simulation';
import { color, type BoardBounds } from './geometry';

export interface BoardShootingRange {
  id: string;
  point: Point;
  elevation: number;
  kind?: LandUnitKind;
  maximum: number;
  minimum: number;
}

export interface BoardShootingRanges {
  units: readonly BoardShootingRange[];
  layered: boolean;
  elevationAt?: (point: Point) => number;
}

const angles = Array.from({ length: 96 }, (_, index): Point => {
  const angle = index * 2 * Math.PI / 96;
  return [Math.cos(angle), Math.sin(angle)];
});
const unitScale = atlas.coordinates.tacticalUnitsPerStep;
const strokeOffsets = [-0.29, -0.15, 0.15, 0.29];
const verticesPerRing = angles.length * strokeOffsets.length;
const groundClearance = 0.42;

const vertexSource = `
  precision highp float;
  attribute vec3 position;
  attribute vec4 color;
  uniform mat4 worldViewProjection;
  varying vec2 groundPoint;
  varying vec4 strokeColor;
  void main(void) {
    groundPoint = vec2(position.x, -position.z);
    strokeColor = color;
    gl_Position = worldViewProjection * vec4(position, 1.0);
  }
`;

const fragmentSource = `
  precision highp float;
  uniform vec4 fieldBounds;
  varying vec2 groundPoint;
  varying vec4 strokeColor;
  void main(void) {
    if (any(lessThan(groundPoint, fieldBounds.xy)) || any(greaterThan(groundPoint, fieldBounds.zw))) discard;
    gl_FragColor = strokeColor;
  }
`;

/** The farthest ground target that satisfies the combat range rule along this bearing. */
export function shootingRangeRadius({ point, elevation, maximum, kind }: BoardShootingRange, direction: Point,
  layered: boolean, elevationAt?: (point: Point) => number): number {
  if (!elevationAt) return battleRangeAtHeight(maximum, elevation, layered, kind) / unitScale;
  const [x, y] = point;
  const [dx, dy] = direction;
  const reaches = (distance: number) => {
    const height = elevationAt([x + dx * distance, y + dy * distance]);
    return distance * unitScale <= battleRangeAtHeight(maximum, elevation - (Number.isFinite(height) ? height : 0), layered, kind);
  };
  // Search inward from the greatest possible downhill reach. The terrain can rise and fall along a bearing.
  let high = battleRangeAtHeight(maximum, Infinity, layered, kind) / unitScale;
  const minimum = battleRangeAtHeight(maximum, -Infinity, layered, kind) / unitScale;
  if (reaches(high)) return high;
  let low = Math.max(minimum, high - 0.8);
  while (low > minimum && !reaches(low)) {
    high = low;
    low = Math.max(minimum, high - 0.8);
  }
  for (let step = 0; step < 4; step++) {
    const middle = (low + high) / 2;
    if (reaches(middle)) low = middle;
    else high = middle;
  }
  return low;
}

interface Ring {
  unit: BoardShootingRange;
  dashed: boolean;
}

function ringsFor(units: readonly BoardShootingRange[]): Ring[] {
  return units.flatMap((unit) => unit.minimum > 0 ? [{ unit, dashed: false }, { unit, dashed: true }] : [{ unit, dashed: false }]);
}

function sameRing(previous: Ring | undefined, { unit, dashed }: Ring) {
  return previous && previous.dashed === dashed && previous.unit.id === unit.id && previous.unit.kind === unit.kind && previous.unit.maximum === unit.maximum
    && previous.unit.minimum === unit.minimum && Math.abs(previous.unit.elevation - unit.elevation) < 0.04
    && Math.hypot(previous.unit.point[0] - unit.point[0], previous.unit.point[1] - unit.point[1]) < 0.16;
}

function sampleElevation(heightAt: (point: Point) => number, bounds: BoardBounds) {
  // Range searches overlap heavily when a group moves. Share terrain samples across units and ticks.
  const step = 0.75;
  const margin = 12;
  const originX = bounds.minX - margin;
  const originY = bounds.minY - margin;
  const columns = Math.ceil((bounds.maxX + margin - originX) / step) + 1;
  const rows = Math.ceil((bounds.maxY + margin - originY) / step) + 1;
  const heights = new Float32Array(columns * rows).fill(NaN);
  function sample(column: number, row: number) {
    const index = row * columns + column;
    if (Number.isNaN(heights[index])) heights[index] = heightAt([originX + column * step, originY + row * step]);
    return heights[index];
  }
  return ([x, y]: Point) => {
    const gridX = (x - originX) / step;
    const gridY = (y - originY) / step;
    const column = Math.floor(gridX);
    const row = Math.floor(gridY);
    if (column < 0 || column >= columns - 1 || row < 0 || row >= rows - 1) return heightAt([x, y]);
    const east = gridX - column;
    const south = gridY - row;
    const top = sample(column, row) * (1 - east) + sample(column + 1, row) * east;
    const bottom = sample(column, row + 1) * (1 - east) + sample(column + 1, row + 1) * east;
    return top * (1 - south) + bottom * south;
  };
}

export class ShootingRanges {
  private readonly mesh: Mesh;
  private positions = new Float32Array();
  private rings: Ring[] = [];
  private layered = false;
  private elevationAt?: BoardShootingRanges['elevationAt'];
  private sampledElevation?: BoardShootingRanges['elevationAt'];

  constructor(scene: Scene, private readonly bounds: BoardBounds, private readonly heightAt: (point: Point) => number) {
    const material = new ShaderMaterial('Shooting range strokes', scene, { vertexSource, fragmentSource }, {
      attributes: ['position', 'color'], uniforms: ['worldViewProjection', 'fieldBounds'],
    });
    material.backFaceCulling = false;
    material.setVector4('fieldBounds', new Vector4(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY));
    this.mesh = new Mesh('Selected unit shooting ranges', scene);
    this.mesh.material = material;
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.setEnabled(false);
    this.mesh.freezeWorldMatrix();
  }

  set(ranges?: BoardShootingRanges): boolean {
    if (!ranges?.units.length) {
      if (!this.mesh.isEnabled()) return false;
      this.mesh.setEnabled(false);
      return true;
    }
    const next = ringsFor(ranges.units);
    const layoutChanged = this.rings.length !== next.length || next.some((ring, index) => this.rings[index]?.dashed !== ring.dashed);
    if (layoutChanged) this.setLayout(next);
    const elevationChanged = this.elevationAt !== ranges.elevationAt;
    const terrainChanged = this.layered !== ranges.layered || elevationChanged;
    if (elevationChanged) this.sampledElevation = ranges.elevationAt && sampleElevation(ranges.elevationAt, this.bounds);
    this.layered = ranges.layered;
    this.elevationAt = ranges.elevationAt;
    let updated = false;
    for (const [index, ring] of next.entries()) {
      if (!layoutChanged && !terrainChanged && sameRing(this.rings[index], ring)) continue;
      this.setRing(index, ring);
      this.rings[index] = ring;
      updated = true;
    }
    if (layoutChanged) this.mesh.setVerticesData('position', this.positions, true);
    else if (updated) this.mesh.updateVerticesData('position', this.positions);
    const enabled = this.mesh.isEnabled();
    this.mesh.setEnabled(true);
    return updated || !enabled;
  }

  private setLayout(rings: readonly Ring[]) {
    this.rings = [];
    this.positions = new Float32Array(rings.length * verticesPerRing * 3);
    const colors = new Float32Array(rings.length * verticesPerRing * 4);
    const indices: number[] = [];
    const dark = color('#392b20');
    for (const [ringIndex, { dashed }] of rings.entries()) {
      const ink = color(dashed ? '#ffc1a8' : '#ffe3a2');
      const start = ringIndex * verticesPerRing;
      for (let angle = 0; angle < angles.length; angle++) {
        const from = start + angle * strokeOffsets.length;
        const to = start + ((angle + 1) % angles.length) * strokeOffsets.length;
        for (let edge = 0; edge < strokeOffsets.length; edge++) {
          const shade = edge > 0 && edge < strokeOffsets.length - 1 ? ink : dark;
          colors.set([shade.r, shade.g, shade.b, 1], (from + edge) * 4);
          if (edge < strokeOffsets.length - 1 && (!dashed || angle % 8 < 5)) {
            indices.push(from + edge, to + edge, from + edge + 1, to + edge, to + edge + 1, from + edge + 1);
          }
        }
      }
    }
    this.mesh.setVerticesData('color', colors);
    this.mesh.setIndices(indices);
  }

  private setRing(index: number, { unit, dashed }: Ring) {
    const [x, y] = unit.point;
    let cursor = index * verticesPerRing * 3;
    for (const direction of angles) {
      const [dx, dy] = direction;
      const radius = dashed ? unit.minimum / unitScale : shootingRangeRadius(unit, direction, this.layered, this.sampledElevation);
      const height = this.heightAt([x + dx * radius, y + dy * radius]) + groundClearance;
      for (const offset of strokeOffsets) {
        this.positions[cursor++] = x + dx * (radius + offset);
        this.positions[cursor++] = height;
        this.positions[cursor++] = -y - dy * (radius + offset);
      }
    }
  }
}
