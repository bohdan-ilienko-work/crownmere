import type { Material } from '@babylonjs/core/Materials/material';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import type { Point } from '@crownmere/simulation';
import { infantryLegAttribute } from './infantry-gait';

export interface BoardBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

// The first two coordinates use the atlas axes. Height is rendered up.
type Vertex = readonly [x: number, y: number, height: number];
type Color = Color3 | string;
const colorCache = new Map<string, Color3>();

export function color(hex: Color): Color3 {
  if (typeof hex !== 'string') return hex;
  let value = colorCache.get(hex);
  if (!value) {
    value = Color3.FromHexString(hex);
    colorCache.set(hex, value);
  }
  return value;
}

export function tint(hex: Color, brightness: number): Color3 {
  return color(hex).scale(brightness);
}

export function boardMaterial(scene: Scene) {
  const material = new StandardMaterial('painted wood', scene);
  material.disableLighting = true;
  material.emissiveColor = Color3.White();
  material.specularColor = Color3.Black();
  material.backFaceCulling = false;
  return material;
}

function clipVertices(vertices: Vertex[], axis: 0 | 1, limit: number, direction: number): Vertex[] {
  const clipped: Vertex[] = [];
  for (let index = 0; index < vertices.length; index += 1) {
    const from = vertices[(index + vertices.length - 1) % vertices.length];
    const to = vertices[index];
    const fromInside = direction * (from[axis] - limit) >= 0;
    const toInside = direction * (to[axis] - limit) >= 0;
    if (fromInside !== toInside) {
      const ratio = (limit - from[axis]) / (to[axis] - from[axis]);
      clipped.push([
        axis === 0 ? limit : from[0] + (to[0] - from[0]) * ratio,
        axis === 1 ? limit : from[1] + (to[1] - from[1]) * ratio,
        from[2] + (to[2] - from[2]) * ratio,
      ]);
    }
    if (toInside) clipped.push(to);
  }
  return clipped;
}

export class Surface {
  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  private gaitLegs?: { from: number; to: number; side: number; hip: number; foot: number; mounted: boolean }[];
  private translucent = false;

  constructor(private readonly bounds?: BoardBounds, private readonly elevation?: (point: Point) => number) {}

  gaitLeg(side: number, hip: number, foot: number, mounted: boolean, draw: () => void) {
    const from = this.positions.length / 3;
    draw();
    (this.gaitLegs ??= []).push({ from, to: this.positions.length / 3, side, hip, foot, mounted });
  }

  triangle(a: Vertex, b: Vertex, c: Vertex, shade: Color, opacity = 1) {
    const { bounds } = this;
    let vertices = [a, b, c];
    if (bounds) {
      vertices = clipVertices(vertices, 0, bounds.minX, 1);
      vertices = clipVertices(vertices, 0, bounds.maxX, -1);
      vertices = clipVertices(vertices, 1, bounds.minY, 1);
      vertices = clipVertices(vertices, 1, bounds.maxY, -1);
    }
    if (vertices.length < 3) return;

    const start = this.positions.length / 3;
    const { r, g, b: blue } = color(shade);
    this.translucent ||= opacity < 1;
    for (const [x, y, height] of vertices) {
      this.positions.push(x, height + (this.elevation?.([x, y]) ?? 0), -y);
      this.colors.push(r, g, blue, opacity);
    }
    for (let index = 1; index < vertices.length - 1; index += 1) {
      this.indices.push(start, start + index, start + index + 1);
    }
  }

  // One indexed fan with a transparent rim. Batch these on their own
  // surface so opaque foliage keeps depth writes and regular culling.
  softSpot(center: Point, radius: number, height: number, shade: Color, opacity: number) {
    if (this.bounds && !isWithin(center, this.bounds, -radius)) return;
    this.translucent = true;
    const start = this.positions.length / 3;
    const { r, g, b } = color(shade);
    const [x, y] = center;
    this.positions.push(x, height, -y);
    this.colors.push(r, g, b, opacity);
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      this.positions.push(x + radius * Math.cos(angle), height, -y - radius * Math.sin(angle) * 0.88);
      this.colors.push(r, g, b, 0);
      this.indices.push(start, start + 1 + i, start + 1 + (i + 1) % 8);
    }
  }

  quad(a: Vertex, b: Vertex, c: Vertex, d: Vertex, shade: Color, opacity = 1) {
    this.triangle(a, b, c, shade, opacity);
    this.triangle(a, c, d, shade, opacity);
  }

  polygon(points: readonly Point[], height: number, shade: Color) {
    const ring = points.filter((point, index) => {
      const previous = points[(index + points.length - 1) % points.length];
      return previous[0] !== point[0] || previous[1] !== point[1];
    });
    const area = ring.reduce((sum, point, index) => {
      const next = ring[(index + 1) % ring.length];
      return sum + point[0] * next[1] - point[1] * next[0];
    }, 0);
    if (area < 0) ring.reverse();
    while (ring.length >= 3) {
      const ear = ring.findIndex((b, index) => {
        const a = ring[(index + ring.length - 1) % ring.length];
        const c = ring[(index + 1) % ring.length];
        if (cross(a, b, c) < 1e-8) return false;
        return !ring.some((point) => point !== a && point !== b && point !== c &&
          cross(a, b, point) > 1e-8 && cross(b, c, point) > 1e-8 && cross(c, a, point) > 1e-8);
      });
      if (ear < 0) return;
      const a = ring[(ear + ring.length - 1) % ring.length];
      const c = ring[(ear + 1) % ring.length];
      this.triangle([a[0], a[1], height], [ring[ear][0], ring[ear][1], height], [c[0], c[1], height], shade);
      ring.splice(ear, 1);
    }
  }

  disc(center: Point, radius: number, height: number, shade: Color, sides = 10, ratio = 1) {
    const points = Array.from({ length: sides }, (_, index): Point => {
      const angle = 2 * Math.PI * index / sides;
      return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle) * ratio];
    });
    for (let index = 0; index < sides; index += 1) {
      const [x1, y1] = points[index];
      const [x2, y2] = points[(index + 1) % points.length];
      this.triangle([center[0], center[1], height], [x1, y1, height], [x2, y2, height], shade);
    }
  }

  ribbon(points: readonly Point[], width: number, height: number, shade: Color, rounded = false) {
    const half = width / 2;
    for (let index = 1; index < points.length; index += 1) {
      const [x1, y1] = points[index - 1];
      const [x2, y2] = points[index];
      const length = Math.hypot(x2 - x1, y2 - y1);
      if (!length) continue;
      const nx = (y1 - y2) * half / length;
      const ny = (x2 - x1) * half / length;
      this.quad([x1 + nx, y1 + ny, height], [x2 + nx, y2 + ny, height],
        [x2 - nx, y2 - ny, height], [x1 - nx, y1 - ny, height], shade);
    }
    if (rounded) for (const point of points) this.disc(point, half, height, shade, 10);
  }

  prism(ring: readonly Point[], bottom: number, top: number, shade: Color) {
    this.polygon(ring, top, shade);
    for (let index = 0; index < ring.length; index += 1) {
      const [x1, y1] = ring[index];
      const [x2, y2] = ring[(index + 1) % ring.length];
      const length = Math.hypot(x2 - x1, y2 - y1);
      if (!length) continue;
      const brightness = 0.79 + 0.15 * (x2 - x1 + y1 - y2) / length;
      this.quad([x1, y1, bottom], [x2, y2, bottom], [x2, y2, top], [x1, y1, top], tint(shade, brightness));
    }
  }

  box(center: Point, width: number, depth: number, bottom: number, top: number, shade: Color, angle = 0) {
    this.prism(rectangle(center, width, depth, angle), bottom, top, shade);
  }

  tower(center: Point, base: number, top: number, bottomRadius: number, topRadius: number, shade: Color, sides = 7) {
    for (let index = 0; index < sides; index += 1) {
      const a = 2 * Math.PI * index / sides;
      const b = 2 * Math.PI * (index + 1) / sides;
      const brightness = 0.79 + 0.18 * Math.cos(a - 0.5);
      this.quad(
        [center[0] + bottomRadius * Math.sin(a), center[1] + bottomRadius * Math.cos(a), base],
        [center[0] + bottomRadius * Math.sin(b), center[1] + bottomRadius * Math.cos(b), base],
        [center[0] + topRadius * Math.sin(b), center[1] + topRadius * Math.cos(b), top],
        [center[0] + topRadius * Math.sin(a), center[1] + topRadius * Math.cos(a), top],
        tint(shade, brightness),
      );
    }
    if (topRadius > 0) this.disc(center, topRadius, top, shade, sides);
  }

  mesh(name: string, scene: Scene, material: Material) {
    const mesh = new Mesh(name, scene);
    if (!this.indices.length) return mesh;
    const normals: number[] = [];
    VertexData.ComputeNormals(this.positions, this.indices, normals);
    const data = new VertexData();
    data.positions = this.positions;
    data.colors = this.colors;
    data.indices = this.indices;
    data.normals = normals;
    data.applyToMesh(mesh);
    if (this.gaitLegs) {
      const weights = new Float32Array(this.positions.length / 3 * 2);
      for (const { from, to, side, hip, foot, mounted } of this.gaitLegs) {
        for (let vertex = from; vertex < to; vertex++) {
          const height = this.positions[vertex * 3 + 1];
          weights[vertex * 2] = side * Math.max(0, Math.min(1, (hip - height) / (hip - foot)));
          weights[vertex * 2 + 1] = Number(mounted);
        }
      }
      mesh.setVerticesData(infantryLegAttribute, weights, false, 2);
    }
    mesh.hasVertexAlpha = this.translucent;
    mesh.material = material;
    mesh.isPickable = false;
    return mesh;
  }
}

function cross(a: Point, b: Point, point: Point) {
  return (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);
}

export function offset(point: Point, x: number, y: number, angle = 0): Point {
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  return [point[0] + x * cos - y * sin, point[1] + x * sin + y * cos];
}

export function rectangle(center: Point, width: number, depth: number, angle: number): Point[] {
  return [offset(center, -width / 2, -depth / 2, angle), offset(center, width / 2, -depth / 2, angle),
    offset(center, width / 2, depth / 2, angle), offset(center, -width / 2, depth / 2, angle)];
}

export function distance(a: Point, b: Point) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function isWithin(point: Point, bounds: BoardBounds, margin = 0) {
  return point[0] >= bounds.minX - margin && point[0] <= bounds.maxX + margin &&
    point[1] >= bounds.minY - margin && point[1] <= bounds.maxY + margin;
}

export function rng(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function joinRing(ring: readonly Point[]) {
  return [...ring, ring[0]];
}
