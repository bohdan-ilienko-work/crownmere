import type { Point } from '@crownmere/simulation';
import { atlas, realmFactionIdentity } from '@crownmere/simulation';
import { factionSpecies } from '../faction-visuals';
import { Surface, tint } from './geometry';

type Vertex = readonly [x: number, y: number, height: number];
type Paint = Parameters<Surface['triangle']>[3];

const steel = '#D0C8B2';
const shadowSteel = '#77766E';
const brass = '#D9A653';
const hide = '#584131';
const linen = '#E1C5A0';
const ink = '#332521';

const liveries = [
  { coat: '#747967', dark: '#4C5145', skin: '#9E9373', pale: '#D5C6A0', accent: '#916747' },
  { coat: '#607839', dark: '#32482D', skin: '#90AD40', pale: '#DBCE81', accent: '#A38A47' },
  { coat: '#A83F2F', dark: '#672820', skin: '#DF6943', pale: '#EFD2AB', accent: '#F49356' },
  { coat: '#AD713A', dark: '#684329', skin: '#9D613B', pale: '#DAB387', accent: '#C99356' },
  { coat: '#456591', dark: '#283B5C', skin: '#E9DFC8', pale: '#F3E9D1', accent: '#6281AC' },
  { coat: '#78447A', dark: '#402C55', skin: '#A669AA', pale: '#DFB9A5', accent: '#E5863E' },
  { coat: '#347667', dark: '#224C47', skin: '#A4734E', pale: '#D8AC7D', accent: '#428A7B' },
  { coat: '#B1A85C', dark: '#524927', skin: '#7A914C', pale: '#DCD589', accent: '#DDD079' },
  { coat: '#767FA2', dark: '#3E435D', skin: '#B7BED0', pale: '#E8E6DB', accent: '#ABA8CD' },
  { coat: '#AA6574', dark: '#613442', skin: '#8E674B', pale: '#DCB894', accent: '#E596A8' },
] as const;

export interface TrooperStyle {
  faction: number;
  kind?: string;
  detailed: boolean;
  commander?: boolean;
  climbing?: boolean;
  closeCombat?: boolean;
  shooting?: boolean;
  fallen?: boolean;
}

function atFigure(surface: Surface, center: Point, size: number, base: number) {
  const point = ([x, y]: Point): Point => [center[0] + x * size, center[1] + y * size];
  const vertex = ([x, y, z]: Vertex): Vertex => [...point([x, y]), base + z * size];
  const triangle = (a: Vertex, b: Vertex, c: Vertex, paint: Paint) => surface.triangle(vertex(a), vertex(b), vertex(c), paint);
  const quad = (a: Vertex, b: Vertex, c: Vertex, d: Vertex, paint: Paint) => surface.quad(vertex(a), vertex(b), vertex(c), vertex(d), paint);
  const box = (p: Point, width: number, depth: number, low: number, high: number, paint: Paint, angle = 0) =>
    surface.box(point(p), width * size, depth * size, base + low * size, base + high * size, paint, angle);
  const tower = (p: Point, low: number, high: number, from: number, to: number, paint: Paint, faces = 5) =>
    surface.tower(point(p), base + low * size, base + high * size, from * size, to * size, paint, faces);
  const face = (a: Vertex, b: Vertex, c: Vertex, d: Vertex, paint: Paint) => {
    quad(a, b, c, d, paint);
    triangle(d, c, [(a[0] + b[0]) / 2, (c[1] + d[1]) / 2, c[2] - 0.13], tint(paint, 0.76));
  };
  const strut = (a: Vertex, b: Vertex, from: number, to: number, paint: Paint) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const height = b[2] - a[2];
    const horizontal = Math.hypot(dx, dy);
    const length = Math.hypot(horizontal, height);
    if (!length) return;
    const u: Vertex = horizontal ? [-dy / horizontal, dx / horizontal, 0] : [1, 0, 0];
    const v: Vertex = horizontal ? [-dx * height / (length * horizontal), -dy * height / (length * horizontal), horizontal / length] : [0, 1, 0];
    const corner = (p: Vertex, radius: number, sx: number, sy: number): Vertex => [
      p[0] + radius * (u[0] * sx + v[0] * sy), p[1] + radius * (u[1] * sx + v[1] * sy),
      p[2] + radius * (u[2] * sx + v[2] * sy),
    ];
    const sides = [[-1,-1], [1,-1], [1,1], [-1,1]];
    const bottom = sides.map(([sx, sy]) => corner(a, from, sx, sy));
    const top = sides.map(([sx, sy]) => corner(b, to, sx, sy));
    for (let index = 0; index < 4; index += 1) {
      const next = (index + 1) % 4;
      quad(bottom[index], bottom[next], top[next], top[index], tint(paint, [0.76, 0.92, 1.08, 0.89][index]));
    }
    quad(top[0], top[1], top[2], top[3], paint);
  };
  return { triangle, quad, box, tower, face, strut };
}

type Figure = ReturnType<typeof atFigure>;
type Livery = { [K in keyof typeof liveries[number]]: Paint };

const houseLiveries = new Map<number, Livery>(atlas.factions.map(({ id, banner }) => {
  const local = liveries[id];
  const base = liveries[factionSpecies(id)] ?? liveries[0];
  return [id, local ?? { ...base, coat: tint(banner, 0.72), dark: tint(banner, 0.39), accent: banner }];
}));

function factionLivery(id: number): Livery {
  const known = houseLiveries.get(id);
  if (known) return known;
  const identity = realmFactionIdentity(id);
  if (!identity) return liveries[0];
  const base = liveries[factionSpecies(id)] ?? liveries[0];
  const palette = { ...base, coat: tint(identity.banner, 0.72), dark: tint(identity.banner, 0.39), accent: identity.banner };
  houseLiveries.set(id, palette);
  return palette;
}

function eyes(figure: Figure, width: number, y: number, height: number, detailed: boolean, shade = '#B88F47') {
  for (const sign of [-1, 1]) {
    const x = width * sign;
    figure.quad([x - 0.066, y + 0.012, height - 0.041], [x + 0.066, y + 0.012, height - 0.041],
      [x + 0.047, y, height + 0.04], [x - 0.047, y, height + 0.04], ink);
    if (detailed) figure.quad([x - 0.015, y - 0.004, height - 0.025], [x + 0.033, y - 0.004, height - 0.025],
      [x + 0.033, y - 0.007, height + 0.027], [x - 0.015, y - 0.007, height + 0.027], shade);
  }
}

function animalHead(figure: Figure, { faction, detailed }: TrooperStyle, livery: Livery) {
  const { triangle, quad, tower, strut, box, face } = figure;
  const facets = detailed ? 6 : 5;
  const species = factionSpecies(faction);
  if (species === 4) {
    strut([0, 0.08, 1.15], [0, -0.02, 1.60], 0.114, 0.087, livery.skin);
    tower([0, -0.07], 1.51, 1.82, 0.22, 0.132, livery.pale, facets);
    triangle([-0.155, -0.205, 1.71], [0.155, -0.205, 1.71], [0, -0.68, 1.63], '#E7B45B');
    triangle([-0.155, -0.205, 1.71], [0, -0.68, 1.63], [0, -0.215, 1.55], '#B5793B');
    triangle([0.155, -0.205, 1.71], [0, -0.215, 1.55], [0, -0.68, 1.63], '#D4984B');
    quad([-0.15, -0.17, 1.75], [0.15, -0.17, 1.75], [0.12, -0.192, 1.70], [-0.12, -0.192, 1.70], '#555A63');
    if (detailed) {
      triangle([-0.104, 0.01, 1.80], [-0.21, 0.34, 1.76], [-0.087, 0.13, 1.89], '#405065');
      triangle([-0.018, 0.04, 1.83], [0.016, 0.38, 1.76], [0.05, 0.15, 1.89], livery.pale);
      strut([0, -0.227, 1.685], [0, -0.589, 1.646], 0.017, 0.006, '#F1CD82');
    }
    eyes(figure, 0.10, -0.224, 1.725, detailed);
  } else if (species === 1) {
    tower([0, -0.04], 1.15, 1.49, 0.269, 0.295, livery.skin, facets);
    face([-0.235, -0.20, 1.22], [0.235, -0.20, 1.22], [0.21, -0.34, 1.41], [-0.21, -0.34, 1.41], livery.pale);
    for (const sign of [-1, 1]) tower([sign * 0.184, -0.102], 1.42, 1.64, 0.133, 0.086, livery.skin, detailed ? 5 : 4);
    eyes(figure, 0.17, -0.221, 1.54, detailed, '#EBC462');
  } else if (species === 2 || species === 5) {
    const carp = species === 2;
    tower([0, -0.04], 1.17, 1.63, carp ? 0.247 : 0.227, 0.182, livery.skin, facets);
    face([-0.20, -0.16, 1.23], [0.20, -0.16, 1.23], [0.14, carp ? -0.36 : -0.4, 1.44],
      [-0.14, carp ? -0.36 : -0.4, 1.44], livery.pale);
    eyes(figure, 0.161, -0.238, 1.511, detailed, '#EAC160');
    triangle([0, 0.02, 1.58], [0, -0.022, 1.83], [0, 0.32, 1.60], livery.accent);
    if (carp) {
      for (const side of [-1, 1]) triangle([side * 0.18, 0.03, 1.39], [side * 0.34, 0.16, 1.66],
        [side * 0.23, -0.04, 1.61], livery.pale);
    } else {
      triangle([0, 0.17, 1.63], [0, 0.19, 1.77], [0, 0.38, 1.51], livery.accent);
      strut([0, 0.16, 0.54], [0.03, 0.58, 0.23], 0.071, 0.034, livery.skin);
    }
  } else {
    const beaver = species === 3;
    const width = beaver ? 0.29 : 0.232;
    tower([0, -0.045], 1.16, 1.63, width * 0.91, width, livery.skin, facets);
    for (const side of [-1, 1]) tower([side * width * 0.78, 0.045], 1.51, beaver ? 1.76 : 1.71, 0.092, 0.056, livery.skin, 4);
    strut([0, -0.165, 1.32], [0, beaver ? -0.34 : -0.43, 1.37], beaver ? 0.143 : 0.127, 0.104, livery.pale);
    box([0, beaver ? -0.359 : -0.449], 0.132, 0.035, 1.39, 1.46, ink);
    if (beaver) {
      box([0, -0.348], 0.123, 0.034, 1.20, 1.33, '#F2DFB9');
      if (detailed) box([0, -0.369], 0.012, 0.012, 1.20, 1.32, '#87654D');
    } else if (detailed) {
      for (const side of [-1, 1]) triangle([side * 0.07, -0.448, 1.35], [side * 0.207, -0.325, 1.29],
        [side * 0.16, -0.35, 1.345], livery.pale);
    }
    strut([0, 0.15, 0.52], [beaver ? 0 : 0.10, beaver ? 0.63 : 0.54, 0.22], beaver ? 0.14 : 0.09, 0.064, livery.dark);
    eyes(figure, beaver ? 0.18 : 0.14, -0.238, 1.53, detailed);
  }
}

function headgear(figure: Figure, style: TrooperStyle, livery: Livery) {
  const { faction, kind, commander, detailed } = style;
  const { triangle, quad, tower, strut, box } = figure;
  const species = factionSpecies(faction);
  const heron = species === 4;
  const toad = species === 1;
  const high = heron ? 1.8 : 1.59;
  const brim = heron ? 0.222 : toad ? 0.30 : 0.271;
  if (kind === 'M') {
    tower([0, 0.054], high - 0.025, high + 0.034, brim, brim, livery.dark, 5);
    tower([-0.025, 0.071], high + 0.029, high + 0.162, brim * 0.86, brim * 0.64, '#A59872', 5);
    return;
  }
  if (kind === 'ENG') {
    tower([0, 0.052], high - 0.018, high + 0.17, brim * 0.85, brim * 0.57, '#A3714A', 5);
    for (const x of [-0.106, 0.106]) {
      box([x, -0.149], 0.153, 0.058, high - 0.018, high + 0.118, brass);
      box([x, -0.187], 0.108, 0.028, high + 0.007, high + 0.088, shadowSteel);
    }
    return;
  }
  if ((kind === 'L' || kind === 'B') && !commander) {
    const fabric = kind === 'L' ? linen : livery.dark;
    quad([-brim, -0.02, high - 0.34], [-brim * 0.55, -0.09, high + 0.24],
      [-0.06, 0.16, high + 0.38], [-brim * 0.8, 0.27, high - 0.26], fabric);
    quad([brim, -0.02, high - 0.34], [brim * 0.55, -0.09, high + 0.24],
      [-0.06, 0.16, high + 0.38], [brim * 0.8, 0.27, high - 0.26], tint(fabric, 0.86));
    triangle([-brim * 0.55, -0.09, high + 0.24], [brim * 0.55, -0.09, high + 0.24], [-0.06, 0.16, high + 0.38], fabric);
    quad([-brim * 0.8, 0.27, high - 0.26], [brim * 0.8, 0.27, high - 0.26],
      [brim * 0.47, 0.18, high + 0.22], [-brim * 0.47, 0.18, high + 0.22], tint(fabric, 0.77));
    return;
  }
  tower([0, 0.044], high, high + 0.08, brim, brim, brass, detailed ? 6 : 5);
  tower([0, 0.065], high + 0.075, high + 0.235, brim * 0.95, brim * (commander ? 0.47 : 0.63),
    kind === 'H' || commander ? shadowSteel : livery.coat, detailed ? 6 : 5);
  if (commander || kind === 'RW' || faction === 2 || faction === 5) {
    const plume = commander ? '#E1AB4E' : faction === 5 ? livery.accent : faction === 2 ? '#CC4438' : '#A95440';
    quad([0, -0.07, high + 0.16], [0, -0.106, high + 0.39], [0, 0.15, high + (commander ? 0.62 : 0.51)], [0, 0.35, high + 0.245], plume);
    if (detailed) triangle([0.018, 0.115, high + 0.46], [0.018, 0.15, high + 0.56], [0.018, 0.305, high + 0.27], tint(plume, 1.18));
  } else if (kind === 'P' || kind === 'RS' || heron) {
    strut([0.04, 0.08, high + 0.19], [-0.13, 0.31, high + 0.37], 0.091, 0.022, livery.accent);
    if (detailed) triangle([0.04, 0.10, high + 0.23], [0.035, 0.38, high + 0.31], [-0.12, 0.30, high + 0.39], brass);
  }
}

function bow(figure: Figure, mounted: boolean, detailed: boolean, shooting: boolean) {
  const x = mounted ? 0.46 : 0.36;
  const { strut, triangle } = figure;
  const top: Vertex = shooting ? [.41, -.59, 1.90] : [x - 0.05, -0.31, 1.64];
  const upper: Vertex = shooting ? [.43, -.79, 1.71] : [x + 0.22, -0.361, 1.44];
  const grip: Vertex = shooting ? [.37, -.92, 1.41] : [x + 0.28, -0.405, 1.13];
  const lower: Vertex = shooting ? [.32, -.78, 1.12] : [x + 0.19, -0.36, 0.84];
  const low: Vertex = shooting ? [.28, -.58, .92] : [x - 0.06, -0.30, 0.64];
  strut(top, upper, 0.020, 0.038, brass);
  strut(upper, grip, 0.039, 0.055, '#AD7744');
  strut(grip, lower, 0.055, 0.036, '#AD7744');
  strut(lower, low, 0.036, 0.018, brass);
  if (shooting) {
    const string: Vertex = [.04, -.32, 1.44];
    strut(top, string, .014, .014, linen);
    strut(string, low, .014, .014, linen);
  } else if (detailed) triangle(top, low, [x - 0.03, -0.31, 1.13], linen);
}

function slungBow({ strut, triangle }: Figure, detailed: boolean) {
  const top: Vertex = [-0.38, 0.40, 1.49];
  const grip: Vertex = [-0.02, 0.43, 0.96];
  const heel: Vertex = [0.35, 0.35, 0.68];
  strut(top, [-0.29, 0.46, 1.28], 0.020, 0.031, '#A5794E');
  strut([-0.29, 0.46, 1.28], grip, 0.031, 0.038, '#A5794E');
  strut(grip, heel, 0.038, 0.022, '#93683F');
  if (detailed) triangle(top, heel, [-0.01, 0.38, 1.08], '#CBAF7C');
}

function dagger({ strut, triangle }: Figure, hand: Vertex) {
  const [x, y, z] = hand;
  const heel: Vertex = [x - 0.045, y + 0.09, z - 0.095];
  const guard: Vertex = [x + 0.03, y - 0.085, z + 0.092];
  const spine: Vertex = [x + 0.046, y - 0.101, z + 0.16];
  const edge: Vertex = [x + 0.17, y - 0.105, z + 0.10];
  const tip: Vertex = [x + 0.36, y - 0.28, z + 0.39];
  strut(heel, guard, 0.041, 0.041, hide);
  strut([x - 0.063, y - 0.067, z + 0.125], [x + 0.165, y - 0.10, z + 0.062], 0.026, 0.024, brass);
  triangle(spine, edge, tip, '#E8DDCB');
  triangle(spine, tip, [x + 0.084, y - 0.127, z + 0.123], '#9C9C97');
}

function shield(figure: Figure, kind: string | undefined, livery: Livery, detailed: boolean) {
  const { quad, triangle } = figure;
  const broad = kind === 'H';
  const x = broad ? -0.36 : -0.423;
  const width = broad ? 0.266 : 0.198;
  const a: Vertex = [x - width, -0.278, 1.055];
  const b: Vertex = [x + width, -0.36, 1.065];
  const c: Vertex = [x + width * 0.75, -0.39, 0.63];
  const d: Vertex = [x - width * 0.70, -0.32, 0.58];
  const tip: Vertex = [x, -0.397, broad ? 0.33 : 0.51];
  quad(a, b, c, d, brass);
  triangle(d, c, tip, brass);
  const short = width * 0.78;
  quad([x - short, -0.302, 1.016], [x + short, -0.377, 1.02], [x + short * 0.72, -0.402, 0.654], [x - short * 0.67, -0.341, 0.622], livery.dark);
  triangle([x - short * 0.67, -0.341, 0.622], [x + short * 0.72, -0.402, 0.654], [x, -0.408, tip[2] + 0.085], livery.dark);
  if (detailed) {
    triangle([x - 0.081, -0.395, 0.86], [x, -0.415, 0.97], [x + 0.08, -0.414, 0.86], livery.accent);
    triangle([x - 0.081, -0.395, 0.86], [x + 0.08, -0.414, 0.86], [x, -0.415, 0.75], brass);
  }
}

export function drawTrooper(surface: Surface, style: TrooperStyle, center: Point = [0, 0], size = 1, base = 0, mounted = false) {
  const livery = factionLivery(style.faction);
  const { kind, detailed, commander } = style;
  const figure = atFigure(surface, center, size, base);
  const { box, tower, quad, triangle, strut } = figure;
  const heavy = kind === 'H' || commander;
  const archer = kind === 'B' || kind === 'RB';
  const drawnBlade = archer && style.closeCombat;
  const shooting = archer && !!style.shooting && !drawnBlade && !style.climbing;
  const spear = kind === 'P' || kind === 'RS';
  const militia = kind === 'M';
  const engineer = kind === 'ENG';
  const climbing = style.climbing && !mounted;
  const groundGait = !climbing && !mounted && !style.fallen && size === 1 && base === 0 && center[0] === 0 && center[1] === 0;
  const shoulder = heavy ? 0.35 : archer ? 0.245 : 0.279;
  const facets = detailed ? 6 : 4;
  if (!mounted) {
    const boots = detailed || climbing || style.fallen || groundGait ? [-0.144, 0.144] : [0];
    for (const x of boots) {
      if (climbing) {
        const raised = x > 0;
        const foot: Vertex = [x, raised ? -0.29 : -0.13, raised ? 0.36 : 0.13];
        const knee: Vertex = [x, raised ? -0.41 : -0.13, raised ? 0.61 : 0.37];
        strut([x * 0.75, 0.08, 0.60], knee, 0.105, 0.078, livery.dark);
        strut(knee, foot, 0.078, 0.065, livery.dark);
        box([x, foot[1] - 0.08], 0.17, 0.28, foot[2] - 0.075, foot[2] + 0.09, hide);
      } else {
        const drawBoot = () => {
          box([x, x * 0.42 - 0.035], x ? 0.17 : 0.36, 0.33, 0.055, groundGait && !detailed ? 0.40 : 0.29, hide);
          if (detailed || style.fallen) strut([x, -x * 0.32 - 0.045, 0.20], [x * 0.81, 0.04, 0.58], 0.082, 0.102, livery.dark);
          if (detailed && heavy) box([x, -x * 0.32 - 0.124], 0.148, 0.055, 0.25, 0.48, '#9C8C70');
        };
        if (groundGait) surface.gaitLeg(Math.sign(x), detailed ? 0.58 : 0.40, 0.20, false, drawBoot);
        else drawBoot();
      }
    }
  }
  tower([0, 0.045], mounted ? 0.35 : 0.27, 0.68, heavy ? 0.29 : 0.24, 0.237, livery.dark, facets);
  tower([0, 0.045], 0.653, 1.06, 0.23, shoulder, engineer ? '#875943' : livery.coat, facets);
  tower([0, 0.018], 1.022, 1.21, shoulder, 0.19, heavy ? brass : livery.coat, facets);
  quad([-0.199, -0.225, 0.663], [0.20, -0.225, 0.663], [0.257, -0.264, 0.758], [-0.242, -0.264, 0.758], hide);
  if (heavy || detailed) {
    const trim = heavy ? brass : livery.accent;
    quad([-0.237, -0.26, 0.83], [0.239, -0.26, 0.83], [0.263, -0.249, 0.89], [-0.262, -0.249, 0.89], trim);
    if (heavy) quad([-0.288, -0.262, 0.947], [0.285, -0.262, 0.947], [0.30, -0.247, 1.003], [-0.30, -0.247, 1.003], brass);
  }
  if (detailed) {
    const binding = engineer || militia ? '#B19368' : heavy ? brass : livery.accent;
    quad([-0.168, -0.212, 1.13], [0.158, -0.212, 1.13], [0.091, -0.256, 1.04], [-0.10, -0.256, 1.04], binding);
    box([0.038, -0.267], 0.109, 0.042, 0.692, 0.753, '#C1A16B');
    if (heavy) for (const direction of [-1, 1]) {
      const shoulderEdge = direction * (shoulder + 0.10);
      const collar = direction * 0.125;
      quad([collar, -0.132, 1.158], [shoulderEdge, -0.136, 1.055], [shoulderEdge, 0.175, 1.023], [collar, 0.153, 1.133], '#AB9270');
      quad([collar, -0.144, 1.158], [shoulderEdge, -0.149, 1.056], [shoulderEdge * 1.02, -0.15, 1.012],
        [collar, -0.153, 1.10], brass);
    }
  }
  const cape = commander || kind === 'L' || kind === 'R' || kind === 'RW';
  if (cape) {
    const trim = commander ? brass : livery.accent;
    quad([-0.19, 0.18, 1.12], [0.24, 0.17, 1.11], [0.375, 0.37, 0.41], [-0.26, 0.425, 0.46], livery.coat);
    triangle([-0.26, 0.425, 0.46], [0.375, 0.37, 0.41], [0.30, 0.394, 0.31], livery.dark);
    if (detailed || commander) quad([-0.226, 0.404, 0.53], [0.329, 0.376, 0.47], [0.36, 0.38, 0.397], [-0.25, 0.43, 0.469], trim);
  }
  const bladeHand: Vertex = climbing ? [0.42, -0.48, 1.18] : [0.38, mounted ? -0.45 : -0.39, mounted ? 0.85 : 0.92];
  for (const side of [-1, 1]) {
    let hand: Vertex = climbing ? [side * 0.43, -0.53, side > 0 ? 1.34 : 1.65]
      : [side * (spear ? 0.354 : 0.4), -0.27, spear && side === 1 ? 0.82 : 0.80];
    if (drawnBlade && side === 1) hand = bladeHand;
    if (shooting) hand = side > 0 ? [.37, -.90, 1.41] : [.04, -.32, 1.44];
    const arm: Vertex = [side * shoulder, 0.008, 1.034];
    if (shooting) {
      const elbow: Vertex = side > 0 ? [.34, -.42, 1.25] : [-.36, .04, 1.34];
      strut(arm, elbow, .085, .071, livery.coat);
      strut(elbow, hand, .071, .052, livery.coat);
    } else if (climbing) {
      const elbow: Vertex = [side * 0.45, -0.27, (hand[2] + arm[2]) * 0.5 - 0.075];
      strut(arm, elbow, 0.092, 0.071, livery.coat);
      strut(elbow, hand, 0.071, 0.057, livery.coat);
    } else strut(arm, hand, heavy ? 0.102 : 0.078, 0.057, livery.coat);
    if (detailed || heavy || climbing || drawnBlade || shooting) {
      tower([side * (shoulder - 0.015), 0.03], 1.00, 1.123, heavy ? 0.167 : 0.097, heavy ? 0.093 : 0.071,
        heavy ? brass : livery.accent, 4);
      box([hand[0], hand[1] - 0.015], 0.115, 0.115, hand[2] - 0.025, hand[2] + 0.098, livery.skin);
    }
  }
  animalHead(figure, style, livery);
  headgear(figure, style, livery);
  if (style.fallen) return;
  if (drawnBlade) {
    slungBow(figure, detailed);
    dagger(figure, bladeHand);
  } else if (climbing) {
    // Both hands stay on the ladder until front-rank contact.
    const polearm = spear || militia;
    const end: Vertex = polearm ? [-0.30, 0.41, militia ? 1.8 : 2.08] : [-0.24, 0.37, 1.39];
    if (archer) slungBow(figure, detailed);
    else strut([0.36, 0.42, 0.30], end, polearm ? 0.035 : 0.075, 0.024, polearm ? '#AC7E51' : '#686256');
  } else if (spear) {
    const butt: Vertex = [0.35, 0.14, 0.34];
    const neck: Vertex = mounted ? [0.49, -1.60, 1.48] : [0.52, -0.45, 2.30];
    strut(butt, neck, 0.031, 0.026, '#AF8753');
    const tip: Vertex = [neck[0] + 0.020, neck[1] - (mounted ? 0.39 : 0.098), neck[2] + (mounted ? 0.13 : 0.38)];
    triangle([neck[0] - 0.092, neck[1], neck[2] - 0.065], [neck[0] + 0.083, neck[1], neck[2] - 0.051], tip, steel);
    if (detailed) triangle([neck[0], neck[1] + 0.023, neck[2] - 0.07], [neck[0] + 0.082, neck[1], neck[2] - 0.05], tip, '#E9DAA9');
    if (!mounted) shield(figure, kind, livery, detailed);
  } else if (archer) {
    strut([0.34, 0.28, 0.74], [0.226, 0.28, 1.45], 0.075, 0.094, hide);
    if (detailed) for (const x of [0.18, 0.26, 0.32]) strut([x, 0.285, 1.40], [x - 0.006, 0.261, 1.58], 0.019, 0.02, linen);
    bow(figure, mounted, detailed, shooting);
  } else if (engineer) {
    box([0, 0.285], 0.45, 0.21, 0.67, 1.09, '#866344');
    strut([0.366, -0.286, 0.55], [0.456, -0.296, 1.33], 0.045, 0.037, '#AA7C4C');
    box([0.456, -0.296], 0.31, 0.117, 1.27, 1.43, brass, -0.08);
    if (detailed) box([0, -0.24], 0.315, 0.02, 0.42, 0.82, '#B58655');
  } else if (militia) {
    strut([0.31, 0.025, 0.26], [0.56, -0.59, 1.72], 0.045, 0.039, '#9C744E');
    triangle([0.50, -0.59, 1.66], [0.60, -0.59, 1.64], [0.60, -0.68, 1.94], '#A6A39A');
    const center: Vertex = [-0.35, -0.398, 0.86];
    const rim: Vertex[] = [[-0.60, -0.383, 0.86], [-0.46, -0.397, 1.09], [-0.22, -0.414, 1.07],
      [-0.105, -0.42, 0.85], [-0.25, -0.414, 0.63], [-0.47, -0.395, 0.65]];
    for (let side = 0; side < rim.length; side++) triangle(center, rim[side], rim[(side + 1) % rim.length],
      side % 2 ? '#94704D' : '#A5815A');
    if (detailed) box([-0.35, -0.418], 0.114, 0.041, 0.807, 0.925, '#71624D');
  } else {
    const hand: Vertex = [0.392, -0.3, 0.81];
    strut([0.36, -0.237, 0.68], hand, 0.052, 0.039, hide);
    const blade: Vertex = [0.47, -0.44, 1.14];
    const edge: Vertex = [0.613, -0.46, 1.09];
    const tip: Vertex = [heavy ? 0.687 : 0.826, -0.52, heavy ? 1.88 : 1.56];
    strut([0.32, -0.3, 0.915], [0.564, -0.324, 0.821], 0.032, 0.029, brass);
    quad(hand, [0.516, -0.307, 0.818], edge, blade, steel);
    triangle(blade, edge, tip, '#E0D5BD');
    if (detailed) triangle([0.546, -0.455, 1.118], edge, tip, '#AFAAA0');
    if (heavy || !mounted) shield(figure, kind, livery, detailed);
  }
}

function drawCavalryAnimal(surface: Surface, style: Pick<TrooperStyle, 'faction' | 'detailed'>, loose: boolean) {
  const livery = factionLivery(style.faction);
  const { triangle, quad, box, tower, strut } = atFigure(surface, [0, 0], 1, 0);
  const high = '#817251';
  const shell = '#51513D';
  const mid = '#635A42';
  const crest: Vertex = [0, 0.20, 0.83];
  for (const side of [-1, 1]) {
    quad([0, -0.55, 0.69], [side * 0.49, -0.37, 0.48], [side * 0.50, 0.36, 0.52], crest, side > 0 ? high : mid);
    quad(crest, [side * 0.50, 0.36, 0.52], [side * 0.32, 0.83, 0.46], [0, 0.82, 0.72], side > 0 ? mid : shell);
    quad([side * 0.22, -0.48, 0.64], [side * 0.465, -0.38, 0.51], [side * 0.50, 0.28, 0.54], [side * 0.24, 0.26, 0.755], livery.coat);
    if (style.detailed) strut([side * 0.42, -0.31, 0.58], [side * 0.465, 0.38, 0.55], 0.035, 0.043, brass);
    for (const [rank, y] of [-0.38, 0.075, 0.50].entries()) {
      const knee: Vertex = [side * 0.65, y - 0.05, 0.35];
      const shoulder: Vertex = [side * 0.335, y, 0.53];
      const foot: Vertex = [side * 0.69, y + 0.10, 0.06];
      const leg = () => {
        if (style.detailed) {
          strut(shoulder, knee, 0.064, 0.042, mid);
          strut(knee, foot, 0.050, 0.038, shell);
        } else {
          quad(shoulder, [side * 0.43, y + 0.09, 0.51], [side * 0.65, y + 0.04, 0.33], knee, mid);
          quad(knee, [side * 0.65, y + 0.04, 0.33], [side * 0.69, y + 0.15, 0.05], foot, shell);
        }
      };
      if (loose) leg();
      else surface.gaitLeg(rank % 2 ? -side : side, 0.51, 0.12, true, leg);
    }
    triangle([side * 0.09, -0.71, 0.5], [side * 0.24, -0.74, 0.5], [side * 0.16, -1.04, 0.72], brass);
  }
  tower([0, -0.52], 0.34, 0.69, 0.29, 0.239, shell, style.detailed ? 6 : 4);
  tower([0, -0.57], 0.661, 0.729, 0.238, 0.214, brass, 4);
  if (loose) {
    box([0, .13], .52, .48, .77, .87, hide);
    box([0, -.10], .38, .11, .83, .91, '#77543A');
    box([0, .35], .44, .12, .83, .94, '#77543A');
  }
}

export function drawLooseMount(surface: Surface, faction: number) {
  drawCavalryAnimal(surface, { faction, detailed: false }, true);
}

export function drawMountedTrooper(surface: Surface, style: TrooperStyle) {
  drawCavalryAnimal(surface, style, false);
  drawTrooper(surface, style, [0, 0.086], 0.80, 0.49, true);
}
