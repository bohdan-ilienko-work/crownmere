import { Constants } from '@babylonjs/core/Engines/constants';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import type { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Scene } from '@babylonjs/core/scene';
import type { BoardBounds } from './geometry';

// Sun rays in map coordinates, per unit of height. The same projection is used
// in the fragment shader when looking up the light visible from a surface.
const dx = 0.79, dy = 0.47, ceiling = 48;
const apron = 18;

export function shadowField(bounds: BoardBounds, quality: 'basic' | 'high') {
  const x = bounds.minX - apron, y = bounds.minY - apron;
  const w = bounds.maxX - x + apron, h = bounds.maxY - y + apron;
  const density = Math.min(12, (quality === 'high' ? 1536 : 1024) / Math.max(w, h));
  const width = Math.ceil(w * density), height = Math.ceil(h * density);
  const sx = width / w, sy = height / h;

  // Terrain is already in world space. Project its triangles once, without
  // a second scene render or a depth-texture extension on mobile devices.
  function project(pixels: Uint8Array, mesh: AbstractMesh) {
    const p = mesh.getVerticesData('position'), indices = mesh.getIndices();
    if (!p || !indices || !mesh.isEnabled()) return;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
      const ha = p[a + 1], hb = p[b + 1], hc = p[c + 1];
      if (Math.max(ha, hb, hc) < 0.24) continue;
      const ax = (p[a] - x + dx * ha) * sx - 0.5, ay = (-p[a + 2] - y + dy * ha) * sy - 0.5;
      const bx = (p[b] - x + dx * hb) * sx - 0.5, by = (-p[b + 2] - y + dy * hb) * sy - 0.5;
      const cx = (p[c] - x + dx * hc) * sx - 0.5, cy = (-p[c + 2] - y + dy * hc) * sy - 0.5;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))), y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy)));
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (x1 < x0 || y1 < y0 || Math.abs(area) < 0.12) continue;
      const du = (cy - ay) / area, dv = (ay - by) / area;
      for (let row = y0; row <= y1; ++row) {
        let u = (x0 - ax) * du - (row - ay) * (cx - ax) / area;
        let v = (x0 - ax) * dv + (row - ay) * (bx - ax) / area;
        let at = row * width + x0;
        for (let col = x0; col <= x1; ++col, ++at, u += du, v += dv) {
          if (u < -1e-5 || v < -1e-5 || u + v > 1.00001) continue;
          const depth = (ha + u * (hb - ha) + v * (hc - ha)) * 255 / ceiling;
          if (depth > pixels[at]) pixels[at] = Math.min(255, depth + 0.5);
        }
      }
    }
  }
  return { width, height, x, y, w, h, project };
}

export function bakeShadows(scene: Scene, bounds: BoardBounds, material: ShaderMaterial,
  movable: AbstractMesh[], quality: 'basic' | 'high') {
  const { width, height, x, y, w, h, project } = shadowField(bounds, quality);
  const fixed = new Uint8Array(width * height);
  const variable = new Set(movable);
  for (const mesh of scene.meshes) {
    if (mesh.material === material && !variable.has(mesh)) project(fixed, mesh);
  }
  const combined = variable.size ? fixed.slice() : fixed;
  for (const mesh of variable) project(combined, mesh);
  const texture = RawTexture.CreateRTexture(combined, width, height, scene, false, false, Texture.NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_UNSIGNED_BYTE);
  texture.name = 'Sunlight over the battlefield';
  texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  material.setTexture('sunDepth', texture)
    .setArray4('sunRect', [x, y, 1 / w, 1 / h])
    .setArray3('sunRay', [dx, dy, ceiling])
    .setArray2('texel', [1 / width, 1 / height]);

  // A breach or gate can change several meshes at once. Rebuild only the
  // fortifications, once at frame start, leaving no shadow in the new gap.
  let dirty = false;
  for (const mesh of variable) mesh.onEnabledStateChangedObservable.add(() => { dirty = true; });
  return () => {
    if (!dirty) return;
    dirty = false;
    combined.set(fixed);
    for (const mesh of variable) project(combined, mesh);
    texture.update(combined);
  };
}
