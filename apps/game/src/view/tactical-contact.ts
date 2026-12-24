import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';

const vertexSource = `
  precision highp float;
  attribute vec3 position;
  #include<instancesDeclaration>
  uniform mat4 viewProjection;
  varying vec2 uv;
  void main() {
    #include<instancesVertex>
    gl_Position = viewProjection * finalWorld * vec4(position, 1.);
    uv = position.xz;
  }
`;
const fragmentSource = `
  precision mediump float;
  varying vec2 uv;
  void main() {
    float edge = 1. - smoothstep(.13, 1., dot(uv, uv));
    vec2 heel = (uv + vec2(.37, .0)) * vec2(1.9, 1.2);
    float footprint = 1. - smoothstep(.0, 1., dot(heel, heel));
    gl_FragColor = vec4(.094, .106, .12, .28 * edge + .22 * footprint);
  }
`;

// One instanced draw for all visible feet, hooves and wheels. The projections
// stay on the ground, independent of heading, attack leans and animation bob.
export function contactShadows(scene: Scene) {
  const mesh = new Mesh('Troop contact shadows', scene);
  const material = new ShaderMaterial('Footing', scene, { vertexSource, fragmentSource }, {
    attributes: ['position'], uniforms: ['world', 'viewProjection'], needAlphaBlending: true,
  });
  const data = new VertexData();
  data.positions = [-1,0,-1, 1,0,-1, 1,0,1, -1,0,1];
  data.indices = [0,1,2, 0,2,3];
  data.applyToMesh(mesh);
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  mesh.material = material;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.doNotSyncBoundingInfo = true;
  mesh.isPickable = false;
  mesh.setEnabled(false);
  let buffer = new Float32Array(0);
  let size = 0;
  let allocate = false;
  return {
    add(matrices: Float32Array, count: number, radius: number) {
      if (size + count > buffer.length / 16) {
        const next = new Float32Array(16 * Math.max(256, size + count, buffer.length / 8));
        next.set(buffer);
        buffer = next;
        allocate = true;
      }
      for (let i = 0; i < count; i++) {
        const to = size++ * 16;
        buffer[to] = radius * 1.42;
        buffer[to + 2] = -radius * .84;
        buffer[to + 5] = 1;
        buffer[to + 8] = radius * .55;
        buffer[to + 10] = radius * .92;
        buffer[to + 12] = matrices[i * 16 + 12] + radius * .54;
        buffer[to + 13] = matrices[i * 16 + 13] + .025;
        buffer[to + 14] = matrices[i * 16 + 14] - radius * .32;
        buffer[to + 15] = 1;
      }
    },
    finish() {
      mesh.setEnabled(size > 0);
      if (size) {
        if (allocate) mesh.thinInstanceSetBuffer('matrix', buffer, 16, false);
        else mesh.thinInstanceBufferUpdated('matrix');
        mesh.thinInstanceCount = size;
        allocate = false;
        size = 0;
      }
    },
  };
}
