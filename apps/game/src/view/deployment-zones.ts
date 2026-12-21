import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import type { Point } from '@crownmere/simulation';
import type { BoardBounds } from './geometry';

export interface BoardDeploymentZone {
  outline: readonly Point[];
  friendly: boolean;
}

const vertexSource = `
  precision highp float;
  attribute vec3 position;
  attribute vec2 uv;
  uniform mat4 worldViewProjection;
  varying vec2 zoneUV;
  void main(void) {
    zoneUV = uv;
    gl_Position = worldViewProjection * vec4(position, 1.0);
  }
`;

const fragmentSource = `
  precision highp float;
  varying vec2 zoneUV;
  uniform sampler2D zonePaint;
  void main(void) {
    vec4 paint = texture2D(zonePaint, zoneUV);
    if (paint.a < 0.004) discard;
    gl_FragColor = paint;
  }
`;

function paintZones(context: CanvasRenderingContext2D, zones: readonly BoardDeploymentZone[],
  bounds: BoardBounds, passable: (point: Point) => boolean) {
  const { minX, minY, maxX, maxY } = bounds;
  context.setTransform(context.canvas.width / (maxX - minX), 0, 0,
    context.canvas.height / (maxY - minY), 0, 0);
  context.translate(-minX, -minY);
  context.lineJoin = 'round';
  context.lineCap = 'round';
  for (const { outline, friendly } of zones) {
    if (outline.length < 3) continue;
    context.beginPath();
    context.moveTo(...outline[0]);
    for (const point of outline.slice(1)) context.lineTo(...point);
    context.closePath();
    context.fillStyle = friendly ? '#83dab545' : '#dc8c721c';
    context.fill();
    context.setLineDash(friendly ? [2.4, 1.2] : [1.4, 1.35]);
    context.lineWidth = friendly ? 0.84 : 0.68;
    context.strokeStyle = '#292a23b8';
    context.stroke();
    context.lineWidth = friendly ? 0.47 : 0.35;
    context.strokeStyle = friendly ? '#bcebd2e8' : '#ebaf92bc';
    context.stroke();
  }
  // Clip the painted sectors to land or sea, retaining their exact polygon edges.
  const step = 0.9;
  context.globalCompositeOperation = 'destination-in';
  context.beginPath();
  for (let y = minY; y < maxY; y += step) {
    const bottom = Math.min(maxY, y + step);
    let start: number | undefined;
    for (let x = minX; x < maxX; x += step) {
      const end = Math.min(maxX, x + step);
      if (passable([(x + end) / 2, (y + bottom) / 2])) {
        start ??= x;
        if (end === maxX) context.rect(start, y, end - start, bottom - y);
      } else if (start !== undefined) {
        context.rect(start, y, x - start, bottom - y);
        start = undefined;
      }
    }
  }
  context.fillStyle = '#fff';
  context.fill();
}

export function drawDeploymentZones(scene: Scene, bounds: BoardBounds, zones: readonly BoardDeploymentZone[],
  heightAt: (point: Point) => number, passable: (point: Point) => boolean): Mesh {
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxY - bounds.minY;
  const pixelsPerStep = Math.min(7, 1024 / Math.max(width, depth));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * pixelsPerStep);
  canvas.height = Math.ceil(depth * pixelsPerStep);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Deployment zones require Canvas 2D');
  paintZones(context, zones, bounds, passable);
  const texture = new DynamicTexture('Deployment zone paint', canvas, {
    scene, invertY: false, samplingMode: Texture.BILINEAR_SAMPLINGMODE,
  });
  texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  texture.update(false, false);
  const material = new ShaderMaterial('Deployment zone colors', scene, { vertexSource, fragmentSource }, {
    attributes: ['position', 'uv'], uniforms: ['worldViewProjection'], samplers: ['zonePaint'], needAlphaBlending: true,
  });
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  material.setTexture('zonePaint', texture);

  // A static grid follows the battlefield relief below units, buildings and trees.
  const columns = Math.ceil(width / 1.6);
  const rows = Math.ceil(depth / 1.6);
  const stride = columns + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const u = column / columns;
      const v = row / rows;
      const point: Point = [bounds.minX + width * u, bounds.minY + depth * v];
      positions.push(point[0], heightAt(point) + 0.27, -point[1]);
      uvs.push(u, v);
      if (row === rows || column === columns) continue;
      const index = row * stride + column;
      indices.push(index, index + stride, index + 1, index + 1, index + stride, index + stride + 1);
    }
  }
  const mesh = new Mesh('Tactical deployment zones', scene);
  const vertices = new VertexData();
  vertices.positions = positions;
  vertices.uvs = uvs;
  vertices.indices = indices;
  vertices.applyToMesh(mesh);
  mesh.isPickable = false;
  mesh.material = material;
  mesh.freezeWorldMatrix();
  return mesh;
}
