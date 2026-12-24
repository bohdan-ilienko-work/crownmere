import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import '@babylonjs/core/Shaders/ShadersInclude/instancesDeclaration';
import '@babylonjs/core/Shaders/ShadersInclude/instancesVertex';
import type { Scene } from '@babylonjs/core/scene';
import type { BattleWeather } from '@crownmere/simulation';
import type { RenderProfile } from './diagnostics';
import { cloudTexture } from './Fog';
import { infantryGaitDeclaration, infantryLegAttribute } from './infantry-gait';

// The map uses painted sRGB vertex colours. Preserve the palette in direct
// light, cooling the sky fill and pushing warm light onto sun-facing planes.
const vertexSource = `
  precision highp float;
  attribute vec3 position;
  attribute vec3 normal;
  attribute vec4 color;
  #include<instancesDeclaration>
  ${infantryGaitDeclaration}
  uniform mat4 viewProjection;
  varying vec4 paint;
  varying vec3 point;
  varying vec3 face;

  void main() {
    #include<instancesVertex>
    vec3 local = position;
    #if defined(THIN_INSTANCES) && defined(INSTANCESCOLOR)
      strideLeg(local);
    #endif
    vec4 worldPoint = finalWorld * vec4(local, 1.);
    point = vec3(worldPoint.x, -worldPoint.z, worldPoint.y);
    vec3 n = mat3(finalWorld) * normal;
    face = vec3(n.x, -n.z, n.y);
    paint = color;
    gl_Position = viewProjection * worldPoint;
  }
`;

const fragmentSource = `
  precision highp float;
  varying vec4 paint;
  varying vec3 point;
  varying vec3 face;
  uniform sampler2D clouds;
  uniform sampler2D sunDepth;
  uniform vec3 sunRay;
  uniform vec4 sunRect;
  uniform vec2 texel;
  uniform vec3 daylight;
  uniform vec4 sky;
  uniform float direct;
  uniform float seconds;

  float blocked(vec2 uv, float limit) {
    return smoothstep(.0, .35, texture2D(sunDepth, uv).r * sunRay.z - limit);
  }

  float shadow(float light) {
    vec2 uv = (point.xy + sunRay.xy * point.z - sunRect.xy) * sunRect.zw;
    vec2 edge = min(uv, 1. - uv);
    float fade = smoothstep(.0, .035, min(edge.x, edge.y));
    float limit = point.z + .16 + .28 * (1. - light);
    // Compare *before* filtering. Interpolating roof depth with street
    // depth makes oversized, jagged silhouettes along pitched roofs.
    #ifdef ECONOMY
      vec2 f = fract(uv / texel - .5);
      vec2 shift = .5 * texel;
      float left = mix(blocked(uv - shift, limit), blocked(uv + vec2(-shift.x, shift.y), limit), f.y);
      float right = mix(blocked(uv + vec2(shift.x, -shift.y), limit), blocked(uv + shift, limit), f.y);
      return fade * mix(left, right, f.x);
    #else
      vec2 grid = uv / texel;
      vec2 start = floor(grid);
      vec2 f = grid - start;
      vec2 origin = (start + .5) * texel;
      vec2 lo = .5 * (1. - f) * (1. - f);
      vec2 hi = .5 * f * f;
      vec2 mid = 1. - lo - hi;
      vec3 wx = vec3(lo.x, mid.x, hi.x);
      vec3 wy = vec3(lo.y, mid.y, hi.y);
      float sum = 0.;
      for (int j = 0; j < 3; j++) {
        for (int i = 0; i < 3; i++) {
          sum += wx[i] * wy[j] * blocked(origin + vec2(i - 1, j - 1) * texel, limit);
        }
      }
      return fade * sum;
    #endif
  }

  #if defined(RAIN) || defined(STORM)
  float drops(vec2 p) {
    vec2 cell = floor(p);
    vec3 hash = fract(vec3(cell.xyx) * vec3(.1031, .11369, .13787));
    hash += dot(hash, hash.yzx + 19.19);
    vec2 noise = fract((hash.xx + hash.yz) * hash.zy);
    vec2 spot = fract(p) - (.19 + .62 * noise);
    float phase = fract(seconds * (1.3 + .8 * noise.x) + 10. * noise.y);
    float radius = phase * (.115 + .073 * noise.y);
    float ring = 1. - smoothstep(.003, .026, abs(length(spot) - radius));
    return ring * smoothstep(.19, .5, noise.x) * (1. - phase) * smoothstep(.0, .09, phase);
  }
  #endif

  vec3 water(vec3 base, vec2 p) {
    // Two crossing trains of broken wavelets, softened by mipmaps at map scale.
    vec2 uv = p * vec2(.037, .103);
    float crest = texture2D(clouds, uv + vec2(.008, -.048) * seconds).r;
    float swell = texture2D(clouds, mat2(.53,.11,-.11,.53) * uv + vec2(-.024, .012) * seconds).r;
    float shine = smoothstep(.65, .88, crest * .61 + swell * .39);
    base = base * vec3(.91, 1.09, 1.10) + (swell - .5) * vec3(.13, .18, .16);
    #ifdef STORM
      // Narrow whitecaps on exposed water. The shallow blue inlets stay calmer.
      float offshore = 1. - smoothstep(.34, .57, base.g);
      float chop = texture2D(clouds, mat2(.91, -.29, .22, 1.8) * uv + vec2(.12, -.18) * seconds).r;
      float lip = 1. - smoothstep(.0, .068, abs(chop - .61));
      float foam = lip * smoothstep(.51, .77, crest + .36 * (swell - .5));
      base += vec3(.38, .56, .64) * (shine + offshore * (.57 * foam + .25 * (chop - .43)));
    #else
      base += vec3(.23, .30, .28) * shine;
    #endif
    #if defined(RAIN) || defined(STORM)
      // Keep rings subpixel-safe as the camera rises.
      float visibility = 1. - smoothstep(.035, .17, fwidth(p.x));
      vec2 flow = mat2(.87, -.49, .49, .87) * p;
      base += vec3(.21, .26, .27) * drops(flow * .77) * visibility;
    #endif
    #if defined(FROST) || defined(SNOW)
      base = mix(base, vec3(.63, .82, .89), .13 + .48 * smoothstep(.42,.66,base.g));
    #endif
    return base;
  }

  void main() {
    vec3 n = normalize(face + vec3(0.,0.,.00001));
    // Surface meshes are two-sided and can be wound either way.
    if (dot(n, vec3(0., .669, .743)) < 0.) n = -n;
    float light = max(0., dot(n, normalize(vec3(-sunRay.xy, 1.))));
    float shade = shadow(light);
    vec2 p = point.xy;
    float bank = texture2D(clouds, (p + seconds * vec2(.43, .14)) * .008).r;
    vec3 base = paint.rgb;
    #ifndef THIN_INSTANCES
      bool wet = point.z < .14 && base.b > base.r + .03 && base.g > base.r + .04;
      float uneven = texture2D(clouds, p * .048).r;
      float grain = texture2D(clouds, p * .32).r;
      if (wet) {
        base = water(base, p);
      } else {
        float cover = smoothstep(.24, .98, n.z);
        float variation = .7 * uneven + .3 * grain;
        base *= 1. + (.19 * (variation - .5) + .09 * (grain - .5)) * cover;
        #if defined(SNOW) || defined(FROST)
          float drift = smoothstep(.23, .68, variation + n.z * .16 - .105);
          #ifdef SNOW
            float snow = .34 + .62 * drift;
          #else
            float snow = .01 + .37 * drift * drift * smoothstep(.4, .75, grain);
          #endif
          vec3 ice = mix(vec3(.69, .79, .84), vec3(.99, .99, 1.), variation);
          base = mix(base, ice, snow * cover * smoothstep(.13, .38, base.g));
        #elif defined(DROUGHT)
          float green = smoothstep(-.1, .14, base.g - base.r) * smoothstep(.01, .14, base.g - base.b);
          base = mix(base, vec3(base.g * 1.24, base.g, base.b * .93), green * (.46 + .46 * variation));
          // Fine seams of dry earth break up the bare, sunlit patches.
          float cracks = 1. - smoothstep(.0, .026, abs(grain - .52));
          base *= 1. - .145 * cracks * smoothstep(.59, .77, uneven) * cover * green;
        #elif defined(RAIN) || defined(STORM)
          float puddle = smoothstep(.62, .77, variation) * smoothstep(.96, 1., n.z);
          base = mix(base * vec3(.92,.95,.93), vec3(.52,.63,.66), .32 * puddle);
        #endif
      }
    #endif
    float cloud = smoothstep(.26, .76, bank);
    vec3 fill = vec3(.77,.83,.94) + .065 * n.z;
    vec3 sunlight = vec3(.37,.32,.19) * (light + .09) * (1. - .33 * cloud);
    vec3 lit = mix(vec3(.91 + light * .105), fill + sunlight, direct);
    lit *= mix(vec3(1.), vec3(.74, .80, .89), shade * (.4 + .6 * direct));
    lit -= sunlight * shade * direct * .30;
    float haze = sky.a * (.38 + .93 * cloud) * (1. - .63 * smoothstep(0., 11., point.z));
    #ifdef MIST
      haze += .19 * smoothstep(.23, .77, bank) * (1. - smoothstep(.0, 4., point.z));
    #endif
    #ifdef THIN_INSTANCES
      lit = mix(vec3(1.), lit, .66);
      haze *= .68;
    #endif
    gl_FragColor = vec4(mix(base * lit * daylight, sky.rgb, haze), paint.a);
  }
`;

const lighting = {
  clear:   { sun: 1,   colour: [1.01, 1, .97], sky: [.85, .91, 1, .015] },
  rain:    { sun: .28, colour: [.87, .96, 1.09], sky: [.57, .70, .8, .15] },
  mist:    { sun: .34, colour: [.92, .99, 1.04], sky: [.80, .87, .85, .39] },
  frost:   { sun: .94, colour: [.93, 1, 1.13], sky: [.71, .84, .98, .115] },
  drought: { sun: 1,   colour: [1.13, .99, .84], sky: [1, .76, .46, .115] },
  snow:    { sun: .49, colour: [.93, .98, 1.05], sky: [.83, .91, .99, .16] },
  storm:   { sun: .17, colour: [.69, .78, .93], sky: [.39, .50, .64, .22] },
} satisfies Record<BattleWeather, { sun: number; colour: number[]; sky: number[] }>;

export function tacticalLight(scene: Scene, weather: BattleWeather, profile: RenderProfile) {
  const { sun, colour, sky } = lighting[weather];
  const material = new ShaderMaterial('Battlefield sunlight', scene, { vertexSource, fragmentSource }, {
    attributes: ['position', 'normal', 'color', infantryLegAttribute],
    uniforms: ['world', 'viewProjection', 'sunRay', 'sunRect', 'texel', 'daylight', 'sky', 'direct', 'seconds'],
    samplers: ['clouds', 'sunDepth'],
    defines: ['#define ' + weather.toUpperCase(), ...(profile === 'basic' ? ['#define ECONOMY'] : [])],
  });
  material.backFaceCulling = false;
  return material.setTexture('clouds', cloudTexture(scene)).setFloat('seconds', 0)
    .setArray3('daylight', colour).setArray4('sky', sky).setFloat('direct', sun);
}
