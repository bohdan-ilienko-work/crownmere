import { tint, type Surface } from './geometry';

// Scenery shares both the vegetation batches and their distance culling.
export type GroundProp = 'lilies' | 'shoal' | 'rocks' | 'gravel' | 'driftwood' | 'fungi'
  | 'tracks' | 'bones' | 'shield' | 'firepit';

type Tip = readonly [x: number, y: number, height: number];
type Place = (tip: Tip) => Tip;
type Random = () => number;
const tau = Math.PI * 2;

// A slightly inclined top, a dark broken face and a chipped-off corner.
function stone(surface: Surface, at: Place, random: Random, x: number, y: number, span: number,
  shade: string, wet = false) {
  const count = span > .32 ? 6 : 4;
  const height = span * (.38 + random() * .52);
  const width = span * (.49 + random() * .34);
  const phi = random() * .45;
  const base: Tip[] = [];
  const top: Tip[] = [];
  for (let i = 0; i < count; i++) {
    const angle = phi + i * tau / count;
    const dx = Math.cos(angle) * span * (.76 + random() * .35);
    const dy = Math.sin(angle) * width * (.76 + random() * .35);
    base.push(at([x + dx, y + dy, span > .32 ? -.08 : -.02]));
    top.push(at([x + dx * .63 - span * .11, y + dy * .66, height * (.53 + random() * .36)]));
  }
  const cap = at([x - span * .12, y - width * .19, height]);
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    const light = Math.cos(phi + (i + .5) * tau / count + 1.1) * .17;
    if (span > .32) surface.quad(base[i], base[next], top[next], top[i], tint(shade, (wet ? .70 : .78) + light));
    const rim = span > .32 ? top : base;
    surface.triangle(rim[i], rim[next], cap, tint(shade, (span > .32 ? 1.12 : .95) + light));
  }
}

function outcrop(surface: Surface, at: Place, random: Random, kind: 'shoal' | 'rocks' | 'gravel') {
  const wet = kind === 'shoal';
  const big = kind !== 'gravel';
  const rock = wet ? (random() < .5 ? '#838A77' : '#817E6B') : random() < .46 ? '#9E9276' : '#8C8A7B';
  if (big) {
    stone(surface, at, random, 0, 0, .51 + random() * .24, rock, wet);
    stone(surface, at, random, .52, .21, .29 + random() * .2, wet ? '#979582' : '#ACA180', wet);
  }
  for (let i = 0; i < (big ? 4 : 6); i++) {
    const x = (random() - .5) * (big ? 2.32 : 1.36);
    const y = (random() - .5) * .88;
    const span = .11 + random() * .18;
    stone(surface, at, random, x, y, span, random() < .38 ? rock : wet ? '#B4B499' : '#B9AA87', wet);
  }
  if (wet) {
    // Foam forms only at the waterward face. Local -Y always points into the water.
    surface.triangle(at([-.98, -.28, .008]), at([-.28, -.61, .011]), at([.05, -.47, .013]), '#BAD5BB');
    surface.triangle(at([-.3, -.65, .006]), at([.63, -.38, .011]), at([.91, -.44, .012]), '#A6C8AE');
  }
}

function lilyPond(surface: Surface, at: Place, random: Random) {
  const pink = random() < .46;
  const pads = [[0, 0, .31], [-.51, -.18, .21], [.52, .11, .23], [-.14, -.5, .15]];
  const count = random() < .36 ? 2 : 4;
  for (let index = 0; index < count; index++) {
    const [x, y, size] = pads[index];
    const z = .004 * index;
    const phase = random() * tau;
    const center = at([x, y, z]);
    const edge = (angle: number) => at([x + size * Math.cos(angle), y + size * Math.sin(angle), z + .016]);
    // Leave a slit between the first and last segment of the leaf.
    for (let i = 0; i < 7; i++) {
      surface.triangle(center, edge(phase + i * .80), edge(phase + (i + 1) * .80),
        tint(index % 2 ? '#719753' : '#98AB59', .93 + .14 * Math.cos(phase + i)));
    }
  }
  if (random() < .37) return;
  for (let i = 0; i < 7; i++) {
    const angle = tau * i / 7;
    const s = Math.sin(angle);
    const c = Math.cos(angle);
    const petal = at([c * .18, s * .18, i % 2 ? .14 : .18]);
    surface.triangle(at([-.09 * s, .09 * c, .055]), at([.09 * s, -.09 * c, .055]), petal,
      pink ? i % 2 ? '#F0B0AC' : '#FFCFBB' : i % 2 ? '#FAEDD2' : '#E5D6A9');
    surface.triangle(at([c * .08, s * .08, .055]), at([-.09 * s, .09 * c, .055]), at([0, 0, .16]), '#EDB84E');
  }
}

function twig(surface: Surface, at: Place, a: Tip, b: Tip, width: number, shade: string) {
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const x = -Math.sin(angle) * width;
  const y = Math.cos(angle) * width;
  const left = ([u, v, h]: Tip) => at([u + x, v + y, h]);
  const right = ([u, v, h]: Tip) => at([u - x, v - y, h]);
  const high = ([u, v, h]: Tip) => at([u, v, h + width * 1.35]);
  surface.quad(left(a), left(b), high(b), high(a), shade);
  surface.quad(right(b), right(a), high(a), high(b), tint(shade, .82));
}

function driftwood(surface: Surface, at: Place) {
  twig(surface, at, [-.99, -.14, .012], [.57, .08, .023], .115, '#896747');
  twig(surface, at, [.55, .08, .023], [.96, -.14, .02], .08, '#AD8557');
  twig(surface, at, [.15, .02, .08], [.52, .45, .16], .056, '#7A5A43');
  twig(surface, at, [-.62, -.09, .08], [-.82, -.21, .34], .068, '#B19262');
}

function mushrooms(surface: Surface, at: Place, random: Random) {
  for (const [x, y, scale] of [[-.27, -.16, .69], [.27, -.22, .58], [0, .07, 1]]) {
    const height = scale * (.33 + random() * .12);
    twig(surface, at, [x, y, 0], [x + .02, y + .02, height], .057 * scale, '#E2C998');
    for (let i = 0; i < 6; i++) {
      const cap = (index: number) => at([x + Math.cos(index * tau / 6) * .22 * scale,
        y + Math.sin(index * tau / 6) * .22 * scale, height * .77]);
      surface.triangle(cap(i), cap(i + 1), at([x + .04, y + .02, height * 1.26]), i % 2 ? '#A0593C' : '#C27245');
    }
  }
}

function hoofprints(surface: Surface, at: Place, random: Random) {
  for (let i = 0; i < 7; i++) {
    if (random() < .13) continue;
    const x = -.96 + i * .32;
    const y = (i % 2 ? -.16 : .16) + Math.sin(x * 2.4) * .18;
    for (const sign of [-1, 1]) {
      const atHoof = (u: number, v: number) => at([x + u, y + sign * v, .008 * i]);
      surface.quad(atHoof(-.1, .014), atHoof(-.07, .086), atHoof(.035, .066), atHoof(.12, .016), '#837453');
    }
  }
}

function remains(surface: Surface, at: Place, random: Random) {
  const bone = '#DDD1A7';
  twig(surface, at, [-.62, 0, .18], [.48, 0, .25], .06, bone);
  for (let i = 0; i < 5; i++) {
    const x = -.42 + i * .19;
    const reach = .26 + Math.sin(i * .78) * .18;
    for (const side of [-1, 1]) {
      const bend: Tip = [x - .04, reach * side * .72, .24];
      twig(surface, at, [x, 0, .20 + i * .015], bend, .032, bone);
      twig(surface, at, bend, [x - .14, reach * side, .012], .035, '#C7B487');
    }
  }
  stone(surface, at, random, .76, .07, .28, bone);
  for (const side of [-1, 1]) {
    twig(surface, at, [.71, .07 + side * .12, .12], [.54, side * .33, .28], .05, '#B8A576');
  }
  twig(surface, at, [-.86, .51, .01], [-.34, .68, .01], .061, bone);
}

function abandonedShield(surface: Surface, at: Place) {
  twig(surface, at, [-1.17, .24, .04], [.8, -.33, .04], .044, '#79563B');
  surface.triangle(at([.76, -.43, .06]), at([.84, -.24, .06]), at([1.13, -.43, .085]), '#A9A891');
  for (let i = 0; i < 9; i++) {
    const rim = (n: number, r: number) => at([Math.cos(n * tau / 9) * r, Math.sin(n * tau / 9) * r, .13]);
    surface.quad(rim(i, .46), rim(i + 1, .46), rim(i + 1, .39), rim(i, .39), '#AB986C');
    surface.triangle(rim(i, .39), rim(i + 1, .39), at([0, 0, .24]), i % 2 ? '#8E4F38' : '#955A38');
    surface.triangle(rim(i, .12), rim(i + 1, .12), at([0, 0, .37]), '#9C9785');
  }
}

function embers(surface: Surface, at: Place, random: Random) {
  const point = (angle: number) => at([.51 * Math.cos(angle), .51 * Math.sin(angle), 0]);
  for (let i = 0; i < 9; i++) {
    const angle = i * tau / 9;
    surface.triangle(point(angle), point(angle + tau / 9), at([0, 0, .012]), '#62563F');
    stone(surface, at, random, .51 * Math.cos(angle), .51 * Math.sin(angle), .17 + random() * .1, '#85775E');
  }
  twig(surface, at, [-.28, .13, .03], [.29, -.25, .03], .082, '#423B32');
  twig(surface, at, [-.25, -.16, .09], [.18, .28, .11], .086, '#55463A');
}

export function drawGroundProp(surface: Surface, kind: GroundProp, at: Place, random: Random) {
  switch (kind) {
    case 'shoal': case 'rocks': case 'gravel': outcrop(surface, at, random, kind); break;
    case 'lilies': lilyPond(surface, at, random); break;
    case 'fungi': mushrooms(surface, at, random); break;
    case 'driftwood': driftwood(surface, at); break;
    case 'tracks': hoofprints(surface, at, random); break;
    case 'bones': remains(surface, at, random); break;
    case 'shield': abandonedShield(surface, at); break;
    case 'firepit': embers(surface, at, random); break;
  }
}
