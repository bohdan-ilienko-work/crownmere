import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import type { BattleWeather, Point } from '@crownmere/simulation';

// Repeating fields anchored to the map. The nearest two scales crossfade as
// the camera zooms. Only time and the visible rectangle change per frame.
const vertexSource = `
  precision highp float;
  attribute vec3 position;
  attribute vec2 uv;
  uniform vec4 viewport;
  uniform vec4 wind;
  uniform float seconds;
  varying vec2 corner;
  varying float opacity;
  void main() {
    float span = position.z;
    float zoom = max(viewport.z, viewport.w);
    float fade = smoothstep(.122, .34, zoom / span) * (1. - smoothstep(1., 1.29, zoom / span));
    if (fade <= .001) {
      gl_Position = vec4(2., 2., 0., 1.);
      return;
    }
    float seed = fract(position.x * 23. + position.y * 69.);
    float rate = (.7 + seed * .6);
    vec2 shift = wind.xy * rate * seconds;
    #if defined(SNOW) || defined(DROUGHT)
      shift.x += sin(seconds * 1.4 + seed * 31.) * .57;
      shift.y += sin(seconds + seed * 57.) * .43;
    #endif
    vec2 tile = vec2(span * 1.32);
    vec2 p = (fract(position.xy + (shift - viewport.xy) / tile + .5) - .5) * tile;
    float size = clamp(zoom / 90., .48, 4.) * (.48 + .65 * seed);
    vec2 vertex = uv * wind.zw * size;
    #if defined(RAIN) || defined(STORM)
      vertex.x += vertex.y * wind.x / wind.y;
    #endif
    corner = uv;
    opacity = (.38 + seed * .58) * fade;
    gl_Position = vec4((p + vertex) * vec2(2., -2.) / viewport.zw, -.99, 1.);
  }
`;
const fragmentSource = `
  precision mediump float;
  varying vec2 corner;
  varying float opacity;
  void main() {
    #if defined(RAIN) || defined(STORM)
      float shape = (1. - abs(corner.x)) * (.63 + .37 * corner.y);
      gl_FragColor = vec4(.79, .91, 1., shape * opacity * .55);
    #else
      float shape = 1. - smoothstep(.16, 1., dot(corner, corner));
      #ifdef SNOW
        gl_FragColor = vec4(.99, 1., 1., shape * opacity);
      #else
        gl_FragColor = vec4(1., .86, .51, shape * opacity * .64);
      #endif
    #endif
  }
`;

const fields = {
  rain:    { count: 1050, wind: [4, 17, .093, .54] },
  storm:   { count: 1850, wind: [13, 23, .103, .78] },
  snow:    { count: 900, wind: [.87, 2.8, .19, .22] },
  drought: { count: 245, wind: [3.4, .52, .23, .097] },
};

export function tacticalParticles(scene: Scene, weather: BattleWeather) {
  if (weather === 'clear' || weather === 'frost' || weather === 'mist') return;
  const { count, wind } = fields[weather];
  const material = new ShaderMaterial('Weather in the valley', scene, { vertexSource, fragmentSource }, {
    attributes: ['position', 'uv'], uniforms: ['viewport', 'wind', 'seconds'],
    defines: ['#define ' + weather.toUpperCase()], needAlphaBlending: true,
  });
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  material.setArray4('wind', wind);
  const mesh = new Mesh('Precipitation and blown dust', scene);
  const data = new VertexData();
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  let seed = 55974;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (const span of [16, 48, 144, 432, 1296]) {
    for (let i = 0; i < count; ++i) {
      const first = positions.length / 3, x = next(), y = next();
      for (let j = 0; j < 4; j++) positions.push(x, y, span);
      uvs.push(-1,-1, 1,-1, 1,1, -1,1);
      indices.push(first, first+1, first+2, first, first+2, first+3);
    }
  }
  data.positions = positions;
  data.uvs = uvs;
  data.indices = indices;
  data.applyToMesh(mesh);
  mesh.material = material;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.isPickable = false;
  mesh.alphaIndex = 100;
  return (time: number, center: Point, width: number, height: number, tilt: number) => {
    material.setArray4('viewport', [center[0], center[1] * tilt, width, height]).setFloat('seconds', time);
  };
}
