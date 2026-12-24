import type { Point } from '@crownmere/simulation';
import { rng, tint, type Surface } from './geometry';
import { drawGroundProp, type GroundProp } from './tactical-ground-props';

export type PlantKind = 'meadow-grass' | 'dry-grass' | 'fescue' | 'fern' | 'clover' | 'daisy' | 'poppy'
  | 'bluebell' | 'heather' | 'bramble' | 'shrub' | 'sedge' | 'reed' | 'rush';

export interface GroundPlant {
  kind: PlantKind | GroundProp;
  base?: number;
  point: Point;
  scale: number;
  angle: number;
  seed: number;
}

type Tip = readonly [x: number, y: number, height: number];
type Place = (tip: Tip) => Tip;
type Random = () => number;

const tau = 2 * Math.PI;
const bladeTones = {
  'meadow-grass': ['#628450', '#85954E', '#52784E', '#A1A058'],
  fescue: ['#798849', '#92894D', '#B29E5C', '#65754A'],
  sedge: ['#576E43', '#6E8945', '#85954E'],
};
const meadowBlueGreen = ['#538264', '#749366', '#48765B', '#8EA170'];

const direction = (angle: number, length: number, height: number): Tip => [
  Math.cos(angle) * length, Math.sin(angle) * length, height,
];

function stem(surface: Surface, at: Place, root: Tip, tip: Tip, width: number, shade: string) {
  const [x, y, height] = root;
  const length = Math.hypot(tip[0] - x, tip[1] - y) || 1;
  const left = (tip[1] - y) * width / length;
  const right = (x - tip[0]) * width / length;
  surface.triangle(at([x - left, y - right, height]), at([x + left, y + right, height]), at(tip), shade);
  surface.triangle(at([x - right, y + left, height]), at([x + right, y - left, height]), at(tip), tint(shade, .82));
}

function blade(surface: Surface, at: Place, phi: number, reach: number, height: number, width: number,
  shade: string, root: Tip = [0, 0, 0]) {
  const [x, y, base] = root;
  const alongX = Math.cos(phi);
  const alongY = Math.sin(phi);
  const low = at([x - alongY * width * .54, y + alongX * width * .54, base]);
  const high = at([x + alongY * width * .54, y - alongX * width * .54, base]);
  const shoulder = at([x + reach * alongX * .42 - alongY * width * .46, y + reach * alongY * .42 + alongX * width * .46, base + height * .76]);
  const bend = at([x + reach * alongX * .58 + alongY * width * .33, y + reach * alongY * .58 - alongX * width * .33, base + height * .87]);
  const end = at([x + alongX * reach + alongY * width * .51, y + alongY * reach - alongX * width * .51, base + height]);
  surface.triangle(low, high, shoulder, tint(shade, .88));
  surface.triangle(high, bend, shoulder, shade);
  surface.triangle(shoulder, bend, end, tint(shade, 1.08));
}

function grass(surface: Surface, at: Place, kind: keyof typeof bladeTones, random: Random) {
  const meadow = kind === 'meadow-grass';
  const colors = meadow && random() < .36 ? meadowBlueGreen : bladeTones[kind];
  const hasSeed = kind === 'fescue';
  const height = kind === 'sedge' ? .53 : hasSeed ? .33 : .40;
  const leaves = meadow ? 6 : hasSeed ? 5 : 4;
  for (let i = 0; i < leaves; i += 1) {
    const lean = i % 3 === 0;
    const angle = i * tau / leaves + random() * .57;
    const spread = meadow || hasSeed ? (lean ? .35 : .22) : .15;
    const rise = height * ((lean ? .54 : .89) + random() * .37);
    blade(surface, at, angle, spread + random() * .20, rise,
      (meadow ? .108 : hasSeed ? .078 : .064) + random() * .059, colors[i % colors.length]);
  }
  if (hasSeed) {
    const tip = direction(.26, .17 + random() * .1, .46 + random() * .08);
    stem(surface, at, [0, 0, .012], tip, .013, '#7C7950');
    grain(surface, at, tip, .045, .088, '#A59761', '#BAA56C');
  }
}

function grain(surface: Surface, at: Place, [x, y, z]: Tip, width: number, height: number, dark: string, light: string) {
  const a = at([x - width, y, z + height * .31]);
  const b = at([x + width, y, z + height * .32]);
  const top = at([x + width * .18, y + width * .70, z + height]);
  const root = at([x, y - width * .25, z]);
  surface.triangle(a, root, top, dark);
  surface.triangle(root, b, top, light);
}

function dryGrass(surface: Surface, at: Place, random: Random) {
  for (let i = 0; i < 3; i += 1) {
    const phi = i * 2.11 + random() * .44;
    const endpoint = direction(phi, .13 + random() * .16, .37 + random() * .16);
    stem(surface, at, direction(phi, .024, 0), endpoint, .015, '#958355');
    grain(surface, at, endpoint, .030 + random() * .025, .09 + random() * .06, '#AE915D', '#C6AE74');
  }
  blade(surface, at, 1.25, .31, .23, .070, '#A4945E');
}

function leaf(surface: Surface, at: Place, root: Tip, angle: number, length: number, width: number, climb: number, shade: string) {
  const [x, y, z] = root;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const left = at([x + cos * length * .53 - sin * width, y + sin * length * .53 + cos * width, z + climb * .45]);
  const right = at([x + cos * length * .53 + sin * width, y + sin * length * .53 - cos * width, z + climb * .62]);
  const tip = at([x + cos * length, y + sin * length, z + climb]);
  surface.triangle(at(root), left, tip, shade);
  surface.triangle(at(root), tip, right, tint(shade, .78));
}

function fern(surface: Surface, at: Place, random: Random) {
  for (let branch = 0; branch < 3; branch += 1) {
    const angle = branch * tau / 3 + random() * .25;
    const reach = .41 + random() * .15;
    const crest = .36 + random() * .11;
    const along = (progress: number) => direction(angle, reach * progress, Math.sin(progress * Math.PI * .72) * crest);
    const fan = [0, .28, .52, .76, 1].map(along);
    for (let joint = 0; joint < fan.length - 1; joint += 1) {
      const [x, y, z] = fan[joint];
      const [a, b] = direction(angle + 1.57, .022 - joint * .0035, 0);
      surface.triangle(at([x + a, y + b, z]), at([x - a, y - b, z]), at(fan[joint + 1]), '#68874E');
    }
    for (let pair = 0; pair < 3; pair += 1) {
      const progress = .28 + pair * .24;
      const root = fan[pair + 1];
      for (const sign of [-1, 1]) {
        const [x, y, height] = root;
        const side = direction(angle + sign * 1.16, (.48 - progress * .31) * reach, height * .91);
        surface.triangle(at(root), at([x + side[0], y + side[1], side[2]]), at(along(progress + .19)),
          (branch + pair) % 2 ? '#829856' : '#567746');
      }
    }
  }
}

function flowerHead(surface: Surface, at: Place, root: Tip, petals: number, outer: number, flare: number,
  bright: string, shaded: string, center: string) {
  const [x, y, z] = root;
  const cup = at([x, y, z + flare * .28]);
  const base = (angle: number, radius: number, height: number) => at([
    x + Math.cos(angle) * radius, y + Math.sin(angle) * radius, z + height + Math.sin(angle) * radius * .25,
  ]);
  for (let petal = 0; petal < petals; petal += 1) {
    const angle = petal * tau / petals;
    const spread = Math.PI / petals;
    const centerRadius = outer * .33;
    const inner = base(angle - spread, centerRadius, .004);
    const next = base(angle + spread, centerRadius, .004);
    const edge = base(angle - spread * .42, outer, flare * .69);
    const tip = base(angle + spread * .41, outer * (.92 + .08 * Math.cos(petal * 3)), flare);
    surface.triangle(cup, inner, next, center);
    surface.triangle(inner, tip, next, shaded);
    surface.triangle(inner, edge, tip, bright);
  }
}

function daisyOrPoppy(surface: Surface, at: Place, kind: 'daisy' | 'poppy', random: Random) {
  const daisy = kind === 'daisy';
  const length = (daisy ? .39 : .46) + random() * .11;
  const tip = direction(.62 + random() * .42, .08 + random() * .055, length);
  stem(surface, at, [0, 0, 0], tip, .024, '#5F7942');
  leaf(surface, at, [tip[0] * .35, tip[1] * .35, length * .36], 2.62, .16, .038, .064, '#7F9552');
  leaf(surface, at, [tip[0] * .60, tip[1] * .60, length * .58], -1.26, .135, .032, .046, '#657D43');
  if (daisy) {
    flowerHead(surface, at, tip, 6, .108 + random() * .016, .024,
      '#E9DFC0', '#CFC9A5', '#D6AF56');
  } else {
    const palettes = random() < .5 ? ['#BD6556', '#9F4D43'] : ['#C4745F', '#A75A48'];
    flowerHead(surface, at, tip, 5, .112 + random() * .018, .075,
      palettes[0], palettes[1], '#60463A');
  }
}

function facets(surface: Surface, at: Place, center: Tip, radius: number, height: number,
  sides: number, shade: string, rotation = 0) {
  const [x, y, z] = center;
  const peak = at([x + radius * .11, y - radius * .12, z + height]);
  const bed = at([x, y, z]);
  const ring = Array.from({ length: sides }, (_, index) => {
    const angle = rotation + index * tau / sides;
    const variation = 1 + .11 * Math.sin(index * 2.2 + rotation);
    return at([x + radius * Math.cos(angle) * variation, y + radius * Math.sin(angle) * variation,
      z + height * (.34 + .12 * Math.cos(index * 2.4))]);
  });
  for (let index = 0; index < sides; index += 1) {
    const next = (index + 1) % sides;
    const light = Math.cos(rotation + index * tau / sides + 1.1) * .17;
    surface.triangle(ring[index], ring[next], peak, tint(shade, .99 + light));
    surface.triangle(bed, ring[next], ring[index], tint(shade, .75 + light));
  }
}

function clover(surface: Surface, at: Place, random: Random) {
  const tip = direction(.34, .093 + random() * .055, .38 + random() * .085);
  stem(surface, at, [0, 0, 0], tip, .020, '#668447');
  for (let i = 0; i < 3; i += 1) {
    leaf(surface, at, [0, 0, .13], i * tau / 3, .15, .051, .056, i === 1 ? '#628249' : '#7B9751');
  }
  facets(surface, at, tip, .099, .095, 5, random() < .53 ? '#BB86A0' : '#CB9CA9', .23);
}

function bluebell(surface: Surface, at: Place, random: Random) {
  const tall = .45 + random() * .11;
  const tip: Tip = [.19, -.04, tall];
  stem(surface, at, [0, 0, 0], tip, .024, '#647C44');
  leaf(surface, at, [.057, -.008, tall * .24], 2.4, .19, .045, .088, '#779457');
  leaf(surface, at, [.083, -.018, tall * .39], -1.1, .14, .041, .073, '#547644');
  for (let index = 0; index < 3; index += 1) {
    const x = .108 + .065 * index;
    const y = index % 2 === 0 ? -.036 : .039;
    const z = tall - .15 + index * .065;
    const anchor = at([x - .03, y * .53, z + .076]);
    const left = at([x - .064, y - .046, z - .008]);
    const rim = at([x + .030, y + .051, z + .004]);
    const front = at([x + .075, y - .045, z - .019]);
    surface.triangle(anchor, left, rim, '#93A3C5');
    surface.triangle(anchor, rim, front, '#7389B1');
    surface.triangle(anchor, front, left, '#9A9BC5');
    surface.triangle(left, front, rim, '#586789');
  }
}

function heather(surface: Surface, at: Place, random: Random) {
  for (let cluster = 0; cluster < 3; cluster += 1) {
    const angle = cluster * tau / 3;
    const tip = direction(angle, .19 + random() * .1, .37 + random() * .13);
    stem(surface, at, [0, 0, 0], tip, .016, '#6F7144');
    facets(surface, at, [tip[0], tip[1], tip[2] - .07], .058 + random() * .033, .12, 3,
      cluster === 1 ? '#A96F92' : '#B88AA0', angle);
  }
}

function shrub(surface: Surface, at: Place, kind: 'bramble' | 'shrub', random: Random) {
  const bramble = kind === 'bramble';
  const reach = (bramble ? .41 : .30) + random() * .13;
  const height = (bramble ? .44 : .57) + random() * .14;
  const front: Tip = [reach * .38, reach * .14, height * .35];
  const back: Tip = [-reach * .61, -reach * .30, height * .37];
  stem(surface, at, [0, 0, 0], [front[0], front[1], height * .66], .038, '#63573D');
  stem(surface, at, [0, 0, 0], [back[0], back[1], height * .66], .038, '#62543C');
  facets(surface, at, front, reach, height * (bramble ? .84 : .95), 6, bramble ? '#5D7740' : '#71884E', .21);
  facets(surface, at, back, reach * .67, height * .57, 5, bramble ? '#455F35' : '#7C8F51', .92);
  facets(surface, at, [reach * .13, -reach * .43, height * .14], reach * .53, height * .46, 4,
    bramble ? '#718748' : '#5F7644', .51);
  leaf(surface, at, [front[0] + reach * .53, front[1] + reach * .34, height * .83],
    .87, reach * .58, reach * .15, height * .12, '#899E58');
  leaf(surface, at, [back[0] - reach * .32, back[1] - reach * .14, height * .69],
    -2.53, reach * .64, reach * .17, height * .09, bramble ? '#6A8645' : '#859951');
  if (bramble) {
    const [x, y, z] = front;
    surface.triangle(at([x + .09, y + .12, z + height * .65]), at([x + .20, y + .09, z + height * .52]),
      at([x + .15, y + .19, z + height * .48]), '#74576A');
  }
}

function waterStems(surface: Surface, at: Place, kind: 'reed' | 'rush', random: Random) {
  const reed = kind === 'reed';
  for (let i = 0; i < (reed ? 6 : 4); i++) {
    const phi = i * 2.4 + random() * .45;
    blade(surface, at, phi, .19 + random() * .34, .18 + random() * .29, .094,
      i % 2 ? '#719049' : '#557C48', direction(phi, .07, -.043));
  }
  for (let i = 0; i < 3; i += 1) {
    const direction = i * tau / 3 + random() * .35;
    const x = Math.cos(direction) * .102;
    const y = Math.sin(direction) * .10;
    const height = (reed ? .66 : .54) + random() * (reed ? .19 : .25);
    const tip: Tip = [x * 1.58 + .08, y * 1.68, height];
    stem(surface, at, [x, y, 0], tip, .023, reed ? '#76844C' : '#62754A');
    grain(surface, at, tip, reed ? .059 : .033, reed ? .18 : .075,
      reed ? '#805B43' : '#77724D', reed ? '#AA8761' : '#A39167');
    if (reed || i < 2) {
      leaf(surface, at, [x * 1.19 + .025, y * 1.26, height * .44],
        direction + .48, .22 + random() * .13, .047, .13, reed ? '#85934E' : '#6E8951');
    }
  }
}

export function drawGroundPlant(surface: Surface, plant: GroundPlant) {
  const { angle, scale, point: [x, y], kind } = plant;
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;
  const at: Place = ([u, v, height]) => [x + u * cos - v * sin, y + u * sin + v * cos, (plant.base ?? .051) + height * scale];
  const random = rng(plant.seed);
  switch (kind) {
    case 'meadow-grass': case 'fescue': case 'sedge': grass(surface, at, kind, random); break;
    case 'dry-grass': dryGrass(surface, at, random); break;
    case 'fern': fern(surface, at, random); break;
    case 'daisy': case 'poppy': daisyOrPoppy(surface, at, kind, random); break;
    case 'clover': clover(surface, at, random); break;
    case 'bluebell': bluebell(surface, at, random); break;
    case 'heather': heather(surface, at, random); break;
    case 'bramble': case 'shrub': shrub(surface, at, kind, random); break;
    case 'reed': case 'rush': waterStems(surface, at, kind, random); break;
    default: drawGroundProp(surface, kind, at, random);
  }
}
