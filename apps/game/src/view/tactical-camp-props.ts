import type { Point, TacticalCampProp } from '@crownmere/simulation';
import { offset, rng, tint, type Surface } from './geometry';

export type CampProp = TacticalCampProp;

type Vertex = readonly [number, number, number];
type Shade = Parameters<Surface['triangle']>[3];

const timber = '#775337';
const dryTimber = '#9A7047';
const rope = '#AC9468';
const linen = ['#C6B182', '#CABB93', '#C9B294', '#BDA580'];
const accents = {
  navy: { cloth: '#526A78', hem: '#405764', thread: '#CFB680' },
  rust: { cloth: '#9B6049', hem: '#7D4737', thread: '#D5B37C' },
  olive: { cloth: '#75805C', hem: '#5E674C', thread: '#D3B880' },
};

function frame(surface: Surface, { center, angle = 0, scale = 1, seed = 1, accent = 'navy' }: CampProp) {
  const point = (x: number, y: number) => offset(center, x * scale, y * scale, angle);
  const ground = .102;
  const at = ([x, y, z]: Vertex): Vertex => [...point(x, y), ground + z * scale];
  return {
    random: rng(seed), accent: accents[accent],
    triangle: (a: Vertex, b: Vertex, c: Vertex, shade: Shade) => surface.triangle(at(a), at(b), at(c), shade),
    quad: (a: Vertex, b: Vertex, c: Vertex, d: Vertex, shade: Shade) => surface.quad(at(a), at(b), at(c), at(d), shade),
    box: (x: number, y: number, width: number, depth: number, bottom: number, top: number, shade: Shade, turn = 0) =>
      surface.box(point(x, y), width * scale, depth * scale, ground + bottom * scale, ground + top * scale, shade, angle + turn),
    post: (x: number, y: number, bottom: number, top: number, radius: number, shade: Shade = timber) =>
      surface.tower(point(x, y), ground + bottom * scale, ground + top * scale, radius * scale, radius * scale * .79, shade, 5),
    disc: (x: number, y: number, radius: number, height: number, shade: Shade, sides = 6, ratio = 1) =>
      surface.disc(point(x, y), radius * scale, ground + height * scale, shade, sides, ratio),
    outline: (points: readonly Point[], z: number, shade: Shade) =>
      surface.polygon(points.map(([x, y]) => point(x, y)), ground + z * scale, shade),
  };
}
type Model = ReturnType<typeof frame>;

function seam(model: Model, from: Vertex, to: Vertex, width: number, shade: Shade) {
  const [x0, y0, h0] = from;
  const [x1, y1, h1] = to;
  const length = Math.hypot(x1 - x0, y1 - y0) || 1;
  const x = (y1 - y0) * width / length;
  const y = (x0 - x1) * width / length;
  model.quad([x0 + x, y0 + y, h0], [x0 - x, y0 - y, h0], [x1 - x, y1 - y, h1], [x1 + x, y1 + y, h1], shade);
}

function cord(model: Model, from: Vertex, to: Vertex, width = .016, shade: Shade = rope) {
  seam(model, from, to, width, shade);
  model.quad([from[0], from[1], from[2] - width], [from[0], from[1], from[2] + width],
    [to[0], to[1], to[2] + width], [to[0], to[1], to[2] - width], shade);
}

function guy(model: Model, anchor: Point, from: Vertex) {
  cord(model, from, [anchor[0], anchor[1], .105]);
  model.box(anchor[0], anchor[1], .095, .08, .015, .18, '#7F6447', .3);
}

function selectCanvas(model: Model) {
  return linen[Math.floor(model.random() * linen.length)];
}

function stitchedShade(model: Model, tone: string, light: number, variation = .09) {
  return tint(tone, light + (model.random() - .5) * variation);
}

function crate(model: Model, x: number, y: number, size: number, turn = 0, base = 0) {
  const board = size * .14;
  const height = size * .75;
  model.box(x, y, size, size * .79, base, base + height, dryTimber, turn);
  for (const sign of [-1, 1]) {
    const [barX, barY] = offset([x, y], sign * size * .30, 0, turn);
    model.box(barX, barY, board, size * .82, base + height - .04, base + height + board * .55, '#B18955', turn);
    const [nearX, nearY] = offset([x, y], sign * size * .30, -size * .40, turn);
    model.box(nearX, nearY, board, .045, base + .025, base + height, '#6F4D34', turn);
  }
}

function barrel(model: Model, x: number, y: number, radius: number, height: number, base = 0) {
  model.post(x, y, base, base + height, radius, '#906741');
  for (const position of [.26, .73]) {
    model.post(x, y, base + height * position, base + height * (position + .08),
      radius * (1.01 - position * .18), '#5C594A');
  }
  model.disc(x, y, radius * .75, base + height + .003, '#AA8153', 5);
}

function bundles(model: Model, x: number, y: number, width: number, turn: number, base = 0) {
  const at = (u: number, v: number) => offset([x, y], u, v, turn);
  const first = at(.09, -.12);
  const second = at(-.21, .19);
  model.disc(first[0], first[1], width * .50, base + .23, '#AA956B', 5, .76);
  model.disc(second[0], second[1], width * .44, base + .175, '#B39D70', 6, .64);
  model.post(first[0], first[1], base + .01, base + .225, width * .49, '#A99162');
  model.post(second[0], second[1], base + .01, base + .17, width * .45, '#9C875D');
}

function entryMats(model: Model, width: number, length: number, y: number) {
  model.outline([[-width * .53, y], [width * .46, y - .03], [width * .51, y - length],
    [-width * .43, y - length + .03]], .045, '#816B4B');
  for (const pos of [.25, .48, .72]) {
    seam(model, [-width * .41, y - length * pos, .049], [width * .43, y - length * pos - .025, .049], .022, '#AF9869');
  }
}

function pavilion(model: Model) {
  const cloth = selectCanvas(model);
  const { accent } = model;
  const front = -1.60;
  const rear = 1.65;
  const edge = 1.78;
  const eaves = 1.51;
  const hem = .18;
  const awning = [[front, -1.04], [-.50, -.36], [.57, .41], [rear, 1.06]] as const;
  const ridge = awning.map(([, y], i): Vertex => [.05 + (i % 2 - .5) * .10, y, i === 0 || i === 3 ? 2.56 : 2.86]);
  const eave = (side: number, index: number, lift = 0): Vertex => [
    side * (edge + (index === 0 || index === 3 ? -.02 : .14)),
    awning[index][0], eaves + (index === 0 || index === 3 ? .11 : .02 * index) + lift,
  ];
  model.outline([[-1.72, -1.43], [1.73, -1.43], [1.58, 1.49], [-1.60, 1.41]], .052, '#675541');
  entryMats(model, 1.15, .66, -1.37);
  for (const side of [-1, 1]) {
    for (let i = 0; i < awning.length - 1; i += 1) {
      const a = eave(side, i);
      const b = eave(side, i + 1);
      model.quad(a, b, ridge[i + 1], ridge[i], stitchedShade(model, cloth, side < 0 ? 1.08 : .88));
      model.quad([side * 1.64, a[1] + .035, hem], [side * 1.69, b[1] - .051, hem + .02],
        [side * 1.72, b[1], b[2]], [side * 1.72, a[1], a[2]], stitchedShade(model, cloth, side < 0 ? .91 : .78, .16));
      model.quad(a, b, [b[0] * .97, b[1], b[2] - .215], [a[0] * .96, a[1], a[2] - .215], accent.hem);
      if (i) seam(model, eave(side, i, .017), [ridge[i][0], ridge[i][1], ridge[i][2] + .017], .028, tint(cloth, 1.18));
    }
    guy(model, [side * 2.45, -1.88], eave(side, 0));
    guy(model, [side * 2.35, 1.91], eave(side, 3));
    model.post(side * 1.69, front + .05, .02, eaves + .23, .065);
  }
  model.triangle(eave(-1, 0), eave(1, 0), ridge[0], tint(cloth, 1.04));
  model.triangle(eave(1, 3), eave(-1, 3), ridge[3], tint(cloth, .87));
  model.quad([-1.66, rear, hem], [1.65, rear, hem], [1.73, rear, eaves + .11], [-1.72, rear, eaves + .11], tint(cloth, .76));
  model.quad([-.66, front + .20, .09], [.66, front + .20, .09],
    [.66, front + .20, eaves], [-.66, front + .20, eaves], '#4F4032');
  for (const sign of [-1, 1]) {
    model.quad([sign * 1.70, front + .05, .15], [sign * .69, front - .06, .16],
      [sign * .53, front + .10, 1.47], [sign * 1.67, front + .025, eaves + .10], stitchedShade(model, cloth, sign < 0 ? .97 : .81));
    model.triangle([sign * .67, front - .069, .28], [sign * .97, front - .041, 1.34],
      [sign * .52, front + .088, 1.48], accent.cloth);
  }
  for (let i = 1; i < ridge.length; i += 1) {
    const a = ridge[i - 1];
    const b = ridge[i];
    seam(model, [a[0], a[1], a[2] + .022], [b[0], b[1], b[2] + .022], .071, accent.cloth);
  }
}

function aframe(model: Model) {
  const cloth = selectCanvas(model);
  const { accent, random } = model;
  const front = -1.42;
  const rear = 1.57;
  const ridge: Vertex[] = [[.025, front, 1.76], [-.09 + random() * .18, -.07, 1.90], [.09, rear, 1.69]];
  const eave = (side: number, i: number): Vertex => [side * (i === 1 ? 1.29 : 1.36), ridge[i][1], i === 1 ? .23 : .12];
  entryMats(model, .82, .33, front + .02);
  model.triangle([-.88, front + .17, .08], [.89, front + .17, .08], [0, front + .17, 1.57], '#5B4936');
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 2; i += 1) {
      const a = eave(sign, i);
      const b = eave(sign, i + 1);
      model.quad(a, b, ridge[i + 1], ridge[i], stitchedShade(model, cloth, sign < 0 ? 1.03 : .90));
      model.quad([a[0] - sign * .009, a[1], a[2] + .04], [b[0] - sign * .009, b[1], b[2] + .04],
        [b[0] - sign * .12, b[1], b[2] + .18], [a[0] - sign * .12, a[1], a[2] + .18], tint(cloth, .78));
      if (i) seam(model, [a[0], a[1], a[2] + .022],
        [ridge[i][0], ridge[i][1], ridge[i][2] + .022], .022, tint(cloth, 1.09));
    }
    model.triangle(eave(sign, 0), [sign * .43, front - .009, .13], [ridge[0][0], front - .015, ridge[0][2]],
      stitchedShade(model, cloth, sign < 0 ? .93 : .81));
    cord(model, [sign * .49, front - .036, .71], [sign * .74, front - .045, .73], .026, accent.hem);
    guy(model, [sign * 1.79, 1.65], [sign * 1.23, .65, .33]);
  }
  model.triangle(eave(-1, 2), eave(1, 2), ridge[2], tint(cloth, .83));
  seam(model, [ridge[0][0], front, ridge[0][2] + .014], [ridge[1][0], ridge[1][1], ridge[1][2] + .014], .046, accent.hem);
  guy(model, [.16, -1.93], [ridge[0][0], front, ridge[0][2] - .025]);
}

function canopy(model: Model) {
  const cloth = selectCanvas(model);
  const front = -1.25;
  const rear = 1.22;
  const bottom = [.99, 1.44] as const;
  const ribs = [-1.77, -.59, .54, 1.78];
  const outer = ribs.map((x, i): Vertex => [
    x, front + (i % 2) * .04, bottom[0] + (i === 0 || i === 3 ? .18 : .065),
  ]);
  const crest = ribs.map((x, i): Vertex => [x, -.07 + (i % 2) * .09, 1.56 + i * .027]);
  crate(model, -.75, .41, .70, .08);
  crate(model, -.39, .03, .44, -.14);
  barrel(model, 1.17, .48, .33, .71);
  bundles(model, .55, .34, .58, .08);
  for (const y of [front, rear]) for (const x of [-1.67, 1.64]) {
    const top = y === front ? bottom[0] + .19 : bottom[1] + .10;
    model.post(x, y, .014, top, .067);
    const anchor = x * 1.18;
    cord(model, [x, y, top - .24], [anchor, y - Math.sign(y) * .014, .08], .028, '#7D6649');
  }
  for (let i = 0; i < ribs.length - 1; i += 1) {
    const a = ribs[i];
    const b = ribs[i + 1];
    const frontA = outer[i];
    const frontB = outer[i + 1];
    const ridgeA = crest[i];
    const ridgeB = crest[i + 1];
    model.quad(frontA, frontB, ridgeB, ridgeA, stitchedShade(model, cloth, i === 1 ? .94 : 1.07, .047));
    model.quad(ridgeA, ridgeB, [b, rear, bottom[1]], [a, rear, bottom[1]], stitchedShade(model, cloth, .87, .073));
    model.quad(frontA, frontB, [b, frontB[1] + .013, frontB[2] - .14],
      [a, frontA[1] + .013, frontA[2] - .14], model.accent.cloth);
  }
}

function rack(model: Model) {
  for (const x of [-.89, .91]) {
    model.post(x, .18, 0, .88, .068);
    const outside = x * 1.18;
    cord(model, [outside, -.41, .04], [x, .21, .63], .044, timber);
  }
  model.box(.01, .19, 2.03, .16, .66, .75, dryTimber, -.025);
  for (const [x, rise, lean] of [[-.66, .69, .03], [-.40, .79, -.06], [-.13, .70, .02], [.22, .82, .08], [.44, .71, -.065]]) {
    cord(model, [x, -.43, .03], [x + lean, .25, rise], .028, '#B08A58');
  }
  bundles(model, .74, -.12, .39, .33);
}

function supplies(model: Model) {
  crate(model, -.39, .16, .59, -.29);
  crate(model, .09, .27, .47, .12);
  crate(model, -.47, .14, .37, .1, .462);
  barrel(model, .56, -.20, .29, .60);
  bundles(model, -.13, -.49, .57, -.31);
}

function banner(model: Model) {
  const { accent } = model;
  const y = -.02;
  model.post(-.04, .03, .02, 2.81, .058);
  model.post(-.04, .03, 2.79, 2.96, .081, '#A38251');
  cord(model, [-.45, y, 2.65], [.47, y - .04, 2.65], .041, '#7C5737');
  const left: Vertex = [-.34, y, 2.62];
  const right: Vertex = [.39, y + .015, 2.61];
  const knee: Vertex = [.12, y - .15, 2.17];
  const lower: Vertex = [.35, y - .13, 1.78];
  const tail: Vertex = [-.21, y + .01, 1.77];
  model.triangle(left, right, knee, accent.cloth);
  model.triangle(right, lower, knee, accent.hem);
  model.triangle(left, knee, tail, tint(accent.cloth, 1.10));
  model.triangle(tail, knee, lower, accent.cloth);
  model.triangle(tail, lower, [.08, y - .09, 1.59], accent.hem);
  const eye: Vertex = [.07, y - .153, 2.20];
  model.quad([-.051, y - .093, 2.32], eye, [-.048, y - .10, 2.04], [-.155, y - .052, 2.18], accent.thread);
}

function hearth(model: Model) {
  model.disc(0, 0, .60, .013, '#64533E', 8, .83);
  for (let i = 0; i < 7; i += 1) {
    const angle = i * Math.PI * 2 / 7 + model.random() * .13;
    const [x, y] = offset([0, 0], .72, 0, angle);
    const length = .29 + model.random() * .13;
    model.post(x, y * .92, .012, .15 + model.random() * .08, length * .53, i % 2 ? '#9C9276' : '#B09E81');
  }
  model.box(.07, -.15, .75, .14, .025, .13, '#493B2E', -.23);
  model.box(.10, -.04, .69, .14, .04, .16, '#584431', .85);
  for (const x of [-.24, .04, .19]) {
    const z = .28 + model.random() * .25;
    model.triangle([x - .095, -.04, .13], [x + .09, -.04, .15], [x + .04, .025, z], '#D69851');
    model.triangle([x, -.13, .12], [x, .08, .12], [x + .04, .025, z], '#A9643B');
  }
}

function bench(model: Model) {
  for (const x of [-.62, .62]) {
    model.box(x, 0, .15, .44, .032, .37, timber, -.06);
  }
  model.box(0, 0, 1.68, .47, .35, .43, '#9C744E', .022);
  model.box(.39, .07, .30, .29, .43, .475, '#C7B480', -.17);
  model.post(-.41, -.096, .43, .56, .12, '#7C744F');
}

function wheel(model: Model, x: number, y: number, radius: number, phase: number) {
  const sides = 9;
  const rimWidth = .094;
  const tireWidth = radius * .16;
  const side = Math.sign(x);
  const axle = radius + .032;
  const circle = (index: number, depth: number, size: number): Vertex => {
    const theta = phase + 2 * Math.PI * index / sides;
    return [x + side * depth, y + Math.cos(theta) * size, axle + Math.sin(theta) * size];
  };
  for (let index = 0; index < sides; index += 1) {
    const next = index + 1;
    const shade = .91 + .14 * Math.sin(2 * Math.PI * index / sides);
    const a = circle(index, rimWidth, radius);
    const b = circle(next, rimWidth, radius);
    const inner = radius - tireWidth;
    const back = circle(index, -rimWidth, radius);
    const backNext = circle(next, -rimWidth, radius);
    model.quad(a, b, circle(next, rimWidth, inner), circle(index, rimWidth, inner), tint('#8F6948', shade));
    model.quad(a, back, backNext, b, tint('#645548', shade));
    const n = index + .5;
    const [u, v, w] = circle(n, rimWidth * .74, inner + .009);
    const theta = phase + 2 * Math.PI * n / sides;
    const dy = -Math.sin(theta) * .022;
    const dz = Math.cos(theta) * .022;
    model.quad([u, y + dy, axle + dz], [u, y - dy, axle - dz], [u, v - dy, w - dz],
      [u, v + dy, w + dz], tint('#A97F52', shade));
    model.triangle([x + side * .17, y, axle], circle(index, rimWidth, radius * .24),
      circle(next, rimWidth, radius * .24), tint('#B58F60', shade));
  }
}

function axle(model: Model, y: number, span: number, radius: number, phase: number) {
  model.box(0, y, span * 2.08, .125, radius - .035, radius + .103, '#67503C');
  wheel(model, -span, y, radius, phase);
  wheel(model, span, y, radius, phase + .10);
}

function timberBed(model: Model, width: number, length: number, floor: number, rim: number) {
  model.box(0, 0, width, length, floor - .14, floor, dryTimber);
  for (const sign of [-1, 1]) {
    const x = sign * width * .49;
    model.box(x, 0, .13, length + .04, floor - .033, floor + rim, '#875D3D', sign * .008);
    model.box(x, -.015, .18, length + .12, floor + rim - .042, floor + rim + .041, '#AB8051');
    cord(model, [x + sign * .075, -length * .40, floor + .04], [x + sign * .075, length * .35, floor + rim * .86], .025, '#795337');
  }
  model.box(0, length * .46, width, .13, floor, floor + rim * .84, '#936B48');
  model.box(0, -length * .48, width, .13, floor, floor + rim * .51, '#99734C');
  for (let plank = 1; plank < 6; plank += 1) {
    const y = -length / 2 + plank * length / 6;
    seam(model, [-width * .44, y, floor + .003], [width * .45, y, floor + .003], .015, '#735437');
  }
}

function shafts(model: Model, width: number, bedEnd: number, shaftEnd: number, yHeight: number, toHeight: number,
  woodenSpan: number, darkGrip: boolean) {
  for (const side of [-1, 1]) {
    cord(model, [side * width, bedEnd, yHeight], [side * width * woodenSpan, shaftEnd, toHeight], .063, '#9A754E');
    const grip = shaftEnd + .31;
    cord(model, [side * width * (woodenSpan * .87 + .13), grip, toHeight + .024],
      [side * width * woodenSpan, shaftEnd, toHeight], .069, darkGrip ? '#66523E' : '#816448');
  }
}

function wagonCover(model: Model, floor: number) {
  const fabric = selectCanvas(model);
  const cross = [[-.90, .12], [-.78, .49], [-.35, .76], [.30, .73], [.79, .45], [.90, .13]] as const;
  const front: Vertex[] = cross.map(([x, h], i) => [x, -.42 + (i % 2) * .05, floor + h]);
  const rear: Vertex[] = cross.map(([x, h], i) => [x * .98, 1.05 - (i % 2) * .045, floor + h * .88]);
  for (let i = 0; i < cross.length - 1; i += 1) {
    model.quad(front[i], rear[i], rear[i + 1], front[i + 1], stitchedShade(model, fabric, .87 + .21 * (1 - Math.abs(i - 2) / 2), .046));
    const [x0, y0, h0] = front[i];
    const [x1, y1, h1] = front[i + 1];
    model.quad(front[i], front[i + 1], [x1 * .98, y1 + .034, h1 - .092],
      [x0 * .98, y0 + .034, h0 - .092], model.accent.hem);
  }
  model.quad(rear[0], rear[2], rear[3], rear[5], tint(fabric, .86));
  for (const x of [-.88, .88]) {
    cord(model, [x, -.18, floor + .12], [x * 1.04, -.30, floor - .09], .018);
    cord(model, [x, .89, floor + .10], [x * 1.03, .76, floor - .09], .018);
  }
}

function wagon(model: Model) {
  const floor = .83;
  axle(model, -.76, 1.13, .57, .060);
  axle(model, .82, 1.13, .59, .17);
  timberBed(model, 1.89, 2.48, floor, .32);
  shafts(model, .58, -1.07, -2.49, .68, .47, .77, false);
  cord(model, [-.47, -1.87, .55], [.47, -1.87, .55], .043, timber);
  if (model.random() < .58) {
    wagonCover(model, floor + .31);
    crate(model, -.48, -.82, .43, .14, floor);
    bundles(model, .27, -.68, .63, -.32, floor);
  } else {
    barrel(model, -.48, .50, .31, .54, floor);
    barrel(model, .30, .69, .28, .53, floor);
    crate(model, -.19, -.44, .57, -.17, floor);
    bundles(model, .46, -.44, .54, -.19, floor);
  }
}

function handcart(model: Model) {
  const floor = .57;
  axle(model, .12, .83, .465, .12);
  timberBed(model, 1.22, 1.45, floor, .23);
  shafts(model, .44, -.62, -1.59, .45, .60, 1.27, true);
  const x = model.random() < .5 ? -.26 : .27;
  crate(model, x, .32, .44, -.18, floor);
  bundles(model, x > 0 ? -.21 : .20, -.13, .47, .15, floor);
  model.box(.02, -.57, .85, .09, .11, .46, timber);
}

function workbench(model: Model) {
  for (const x of [-.71, .72]) {
    for (const sign of [-1, 1]) {
      cord(model, [x, sign * .41, .02], [x + .055, sign * .30, .64], .072, timber);
    }
    cord(model, [x, -.38, .32], [x, .38, .32], .053, '#A07852');
  }
  model.box(0, .29, 1.57, .11, .22, .29, '#9F7750');
  model.box(0, 0, 2.04, .94, .59, .713, '#99734E');
  for (const y of [-.39, -.13, .17]) {
    seam(model, [-.94, y, .718], [.96, y - .018, .718], .025, '#B28C5F');
  }
  model.box(-.57, .11, .49, .31, .715, .77, '#BDAB76', -.23);
  const [rollX, rollY] = offset([-.57, .11], .21, 0, -.23);
  model.box(rollX, rollY, .12, .34, .755, .845, '#C7B886', -.23);
  model.box(.35, -.15, .41, .092, .722, .792, '#70503A', -.54);
  model.box(.53, -.27, .20, .14, .727, .872, '#8C7761', -.54);
  model.box(.59, .25, .48, .088, .716, .748, '#977547', .14);
  model.box(.81, .29, .20, .108, .720, .759, '#A99C82', .14);
}

export function drawCampProp(surface: Surface, prop: CampProp) {
  const model = frame(surface, prop);
  switch (prop.kind) {
    case 'pavilion': pavilion(model); break;
    case 'tent': aframe(model); break;
    case 'canopy': canopy(model); break;
    case 'rack': rack(model); break;
    case 'supplies': supplies(model); break;
    case 'banner': banner(model); break;
    case 'hearth': hearth(model); break;
    case 'bench': bench(model); break;
    case 'wagon': wagon(model); break;
    case 'cart': handcart(model); break;
    case 'workbench': workbench(model); break;
  }
}
