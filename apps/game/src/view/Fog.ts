import { Constants } from '@babylonjs/core/Engines/constants';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import type { Point } from '@crownmere/simulation';
import type { BoardBounds } from './geometry';

export interface FogArea {
  point: Point;
  range: number;
}

const textureSize = 256;
const fogEdgeWidth = 12;
const seaPadding = 116;
const fogRenderGroup = 1;

const vertexSource = `
  precision highp float;
  attribute vec3 position;
  uniform mat4 worldViewProjection;
  varying vec3 mapPosition;

  void main(void) {
    mapPosition = vec3(position.x, -position.z, position.y);
    gl_Position = worldViewProjection * vec4(position, 1.0);
  }
`;

const fragmentSource = `
  precision highp float;
  varying vec3 mapPosition;
  uniform sampler2D clouds;
  uniform sampler2D obscurity;
  uniform vec2 fogOrigin;
  uniform vec2 fogSize;
  uniform float groundSlope;
  uniform float oceanPadding;
  const float fogOpacity = 0.70;

  void main(void) {
    vec2 point = mapPosition.xy;
    vec2 fogUV = (point - fogOrigin) / fogSize;
    vec2 groundUV = fogUV - vec2(0.0, mapPosition.z * groundSlope / fogSize.y);
    float hidden = min(texture2D(obscurity, fogUV).a, texture2D(obscurity, groundUV).a);
    if (hidden < 0.004) discard;

    float layer = step(2.5, mapPosition.z) + step(10.0, mapPosition.z);
    vec2 bank = point / vec2(450.0, 378.0) + vec2(0.064, 0.125) * layer;
    float coarse = texture2D(clouds, bank).r;
    float fine = texture2D(clouds, bank * 2.15 + vec2(0.25, 0.43)).r;
    float density = mix(coarse, fine, 0.28);
    float lit = smoothstep(0.15, 0.85, density + layer * 0.085);
    vec3 shade = mix(vec3(0.34, 0.46, 0.53), vec3(0.81, 0.88, 0.91), lit);

    float opacity = mix(0.63, 0.78, lit);
    if (layer > 0.0) {
      opacity = layer > 1.0 ? 0.72 * smoothstep(0.33, 0.68, density) : 0.58 * smoothstep(0.23, 0.67, density);
      hidden = smoothstep(0.12, 0.93, hidden);
    }
    vec2 border = min(point - fogOrigin, fogOrigin + fogSize - point);
    float offshore = length(max(vec2(oceanPadding) - border, vec2(0.0)));
    float oceanFade = 1.0 - smoothstep(13.0 + 24.0 * coarse, oceanPadding - 12.0 + 10.0 * coarse, offshore);
    gl_FragColor = vec4(shade, fogOpacity * opacity * hidden * oceanFade);
  }
`;

export function cloudTexture(scene: Scene) {
  let seed = 193723;
  const layers = [[4, 6, 0.52], [9, 14, 0.27], [19, 27, 0.14], [39, 53, 0.07]].map(([columns, rows, weight]) => ({
    columns, rows, weight,
    samples: Float32Array.from({ length: columns * rows }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }),
  }));
  const smooth = (fraction: number) => fraction * fraction * (3 - 2 * fraction);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const pixels = new Uint8Array(textureSize * textureSize);
  for (let y = 0; y < textureSize; y++) {
    for (let x = 0; x < textureSize; x++) {
      let density = 0;
      for (const { columns, rows, samples, weight } of layers) {
        const gridX = x * columns / textureSize;
        const gridY = y * rows / textureSize;
        const i = Math.floor(gridX), j = Math.floor(gridY);
        const right = (i + 1) % columns, bottom = (j + 1) % rows;
        const u = smooth(gridX - i), v = smooth(gridY - j);
        const topValue = lerp(samples[j * columns + i], samples[j * columns + right], u);
        const bottomValue = lerp(samples[bottom * columns + i], samples[bottom * columns + right], u);
        density += lerp(topValue, bottomValue, v) * weight;
      }
      pixels[y * textureSize + x] = Math.round(density * 255);
    }
  }
  const texture = RawTexture.CreateRTexture(pixels, textureSize, textureSize, scene, true, false,
    Texture.TRILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_UNSIGNED_BYTE);
  texture.name = 'Cloud banks';
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
  return texture;
}

function fogMesh(scene: Scene, bounds: BoardBounds, material: ShaderMaterial) {
  const mesh = new Mesh('Fog banks over the atlas', scene);
  const data = new VertexData();
  const positions: number[] = [];
  const indices: number[] = [];
  const columns = Math.ceil((bounds.maxX - bounds.minX) / 48);
  const rows = Math.ceil((bounds.maxY - bounds.minY) / 48);
  for (const [height, swell] of [[1.1, 0.35], [6.5, 2.1], [16.4, 4.0]]) {
    const start = positions.length / 3;
    for (let row = 0; row <= rows; row++) {
      const z = bounds.minY + (bounds.maxY - bounds.minY) * row / rows;
      for (let column = 0; column <= columns; column++) {
        const x = bounds.minX + (bounds.maxX - bounds.minX) * column / columns;
        const wave = Math.sin(x * 0.023 + z * 0.017) * Math.cos(z * 0.034 - x * 0.016);
        positions.push(x, height + wave * swell, -z);
        if (column === columns || row === rows) continue;
        const a = start + row * (columns + 1) + column;
        const b = a + columns + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  data.positions = positions;
  data.indices = indices;
  data.applyToMesh(mesh);
  mesh.isPickable = false;
  mesh.material = material;
  // Render after the terrain and shoreline water while keeping their depth buffer.
  scene.setRenderingAutoClearDepthStencil(fogRenderGroup, false);
  mesh.renderingGroupId = fogRenderGroup;
  mesh.freezeWorldMatrix();
  return mesh;
}

export class WorldFog {
  private readonly mesh: Mesh;
  private readonly sightTexture: DynamicTexture;
  private readonly sightContext: CanvasRenderingContext2D;
  private readonly bounds: BoardBounds;
  private sightKey?: string;

  constructor(scene: Scene, board: BoardBounds, groundSlope: number) {
    const bounds = { minX: board.minX - seaPadding, maxX: board.maxX + seaPadding,
      minY: board.minY - seaPadding, maxY: board.maxY + seaPadding };
    this.bounds = bounds;
    const width = bounds.maxX - bounds.minX, height = bounds.maxY - bounds.minY;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width);
    canvas.height = Math.ceil(height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Campaign visibility requires Canvas 2D');
    this.sightContext = context;
    this.sightTexture = new DynamicTexture('Campaign visibility by world position', canvas, {
      scene, invertY: false, samplingMode: Texture.BILINEAR_SAMPLINGMODE,
    });
    this.sightTexture.wrapU = this.sightTexture.wrapV = Texture.CLAMP_ADDRESSMODE;
    const material = new ShaderMaterial('Ground fog', scene, { vertexSource, fragmentSource }, {
      attributes: ['position'], uniforms: ['worldViewProjection', 'fogOrigin', 'fogSize', 'groundSlope', 'oceanPadding'],
      samplers: ['clouds', 'obscurity'], needAlphaBlending: true,
    });
    material.backFaceCulling = false;
    material.disableDepthWrite = true;
    material.setVector2('fogOrigin', { x: bounds.minX, y: bounds.minY });
    material.setVector2('fogSize', { x: width, y: height });
    material.setFloat('groundSlope', groundSlope);
    material.setFloat('oceanPadding', seaPadding);
    material.setTexture('clouds', cloudTexture(scene));
    material.setTexture('obscurity', this.sightTexture);
    this.mesh = fogMesh(scene, bounds, material);
  }

  update(areas: readonly FogArea[] | undefined) {
    this.mesh.setEnabled(areas !== undefined);
    if (!areas) return;
    const key = areas.map(({ point, range }) => `${point[0]},${point[1]},${range}`).join(';');
    if (key === this.sightKey) return;
    this.sightKey = key;
    const context = this.sightContext;
    const { minX, minY, maxX, maxY } = this.bounds;
    const width = maxX - minX, height = maxY - minY;
    context.setTransform(context.canvas.width / width, 0, 0, context.canvas.height / height, 0, 0);
    context.globalCompositeOperation = 'source-over';
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.globalCompositeOperation = 'destination-out';
    for (const { point, range } of areas) {
      if (range <= 0) continue;
      const x = point[0] - minX, y = point[1] - minY;
      // A texel of clearance keeps filtering from bleeding into visible ground.
      const clear = range + 1;
      const outer = clear + fogEdgeWidth;
      const edge = context.createRadialGradient(x, y, clear, x, y, outer);
      edge.addColorStop(0, '#000');
      edge.addColorStop(0.32, 'rgba(0, 0, 0, .82)');
      edge.addColorStop(0.75, 'rgba(0, 0, 0, .19)');
      edge.addColorStop(1, 'transparent');
      context.fillStyle = edge;
      context.fillRect(x - outer, y - outer, outer * 2, outer * 2);
    }
    this.sightTexture.update(false);
  }
}
