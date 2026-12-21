import type { Point, SettlementWallMaterial } from '@crownmere/simulation';
import { distance, offset, rng, tint, type Surface } from './geometry';
import type { WallFinish } from './wooden-fortifications';

type DamagedWall = {
  from: Point;
  to: Point;
  height: number;
  inside: number;
  material: SettlementWallMaterial;
  finish: WallFinish;
};

type DamagedTower = Omit<DamagedWall, 'from' | 'to' | 'inside'> & { point: Point; radius: number; angle: number };

function wallFrame(from: Point, to: Point) {
  const length = distance(from, to);
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const at = (along: number, across = 0) => offset(from, along, across, angle);
  return { length, angle, at };
}

export function drawWallDamage(surface: Surface, { from, to, height, inside, material, finish }: DamagedWall) {
  const { length, at } = wallFrame(from, to);
  const stone = material === 'stone';
  const random = rng(Math.round(from[0] * 67 + from[1] * 179));
  const lateral = -inside * (stone ? 0.416 : material === 'timber' ? 0.403 : 0.319);
  const light = stone ? tint(finish.crown, 0.92) : '#B58D60';
  const dark = stone ? '#55483A' : '#49372B';
  const across = Math.min(0.35, length * 0.16);
  const center = length * (0.36 + random() * 0.24);
  const fracture = [[center, 0.91], [center + across, 0.72], [center - across * 0.2, 0.56],
    [center + across * 0.42, 0.38], [center - across * 0.53, 0.15]];
  const face = (along: number, level: number, depth = 0) => [...at(along, lateral - inside * depth), height * level] as const;
  for (let index = 1; index < fracture.length; index += 1) {
    const [x0, h0] = fracture[index - 1];
    const [x1, h1] = fracture[index];
    const opening = (stone ? 0.052 : 0.075) * (1.2 - index * 0.10);
    surface.quad(face(x0 - opening, h0), face(x0 + opening, h0), face(x1 + opening, h1), face(x1 - opening, h1), dark);
    surface.triangle(face(x0 - opening, h0, 0.008), face(x1 - opening, h1, 0.008), face(x1 - opening * 2.7, h1 + 0.035, 0.008), light);
    if (index % 2 === 0) {
      const direction = index === 2 ? 1 : -1;
      const tip = x1 + direction * across * 0.95;
      surface.triangle(face(x1 - opening, h1 + 0.018, 0.004), face(x1 + opening, h1 - 0.009, 0.004), face(tip, h1 - 0.076, 0.004), dark);
    }
  }
}

export function drawWallRubble(surface: Surface, { from, to, inside, material, finish }: DamagedWall) {
  const { length, angle, at } = wallFrame(from, to);
  if (length <= 0.02) return;
  const stone = material === 'stone';
  const random = rng(Math.round(from[0] * 113 + from[1] * 213) ^ Math.round(to[0] * 37 + to[1] * 97));
  const run = Math.min(1.0, length * 0.23);
  surface.polygon([at(0, -0.37), at(run * 0.75, -0.85), at(length * 0.42, -0.58), at(length * 0.82, -0.76),
    at(length, -0.39), at(length, 0.51), at(length * 0.69, 0.82), at(length * 0.34, 0.51), at(run * 0.53, 0.89), at(0, 0.43)],
  0.092, stone ? tint(finish.wall, 0.77) : '#867252');

  for (const end of [0, length]) {
    const toward = end === 0 ? 1 : -1;
    const joint = at(end + toward * run * 0.27, 0);
    const point = (along: number, across: number, height: number) => [...offset(joint, along * toward, across, angle), height] as const;
    const baseWidth = Math.min(run * 0.72, 0.62);
    const low = stone ? 0.14 : 0.09;
    const high = stone ? 0.44 : 0.38;
    surface.quad(point(-baseWidth * 0.36, -0.36, 0.10), point(baseWidth, -0.27, 0.10),
      point(baseWidth * 0.67, -0.24, low), point(0, -0.32, high), tint(finish.wall, 0.83));
    surface.quad(point(0, -0.32, high), point(baseWidth * 0.67, -0.24, low),
      point(baseWidth * 0.47, 0.29, low + 0.035), point(0, 0.31, high * 0.83), tint(finish.crown, 0.83));
    surface.quad(point(0, 0.31, high * 0.83), point(baseWidth * 0.47, 0.29, low + 0.035),
      point(baseWidth * 0.83, 0.32, 0.09), point(-baseWidth * 0.36, 0.36, 0.10), tint(finish.wall, 0.73));
  }

  const pieces = Math.min(17, 7 + Math.floor(length * 1.55));
  for (let index = 0; index < pieces; index += 1) {
    const end = index % 2 === 0 ? 0 : length;
    const toward = end === 0 ? 1 : -1;
    const along = index < 8 ? end + toward * (0.19 + random() * run) : length * (0.13 + random() * 0.74);
    const lateral = (0.43 + random() * 0.87) * (index % 3 ? -inside : inside);
    const point = at(along, lateral);
    const size = Math.min(run * 0.45, 0.10 + random() * 0.26);
    const shade = tint(index % 3 ? finish.wall : finish.crown, 0.72 + random() * 0.23);
    if (stone) {
      surface.tower(point, 0.09, 0.11 + size * (0.36 + random() * 0.38), size, size * 0.69, shade, 5);
    } else {
      const rotation = angle + (random() - 0.5) * 2.4;
      const tip = offset(point, size * 1.62, 0, rotation);
      const shaft = [offset(point, -size, -size * 0.26, rotation), offset(point, size * 0.75, -size * 0.20, rotation),
        tip, offset(point, size * 0.81, size * 0.26, rotation), offset(point, -size * 0.97, size * 0.27, rotation)];
      surface.prism(shaft, 0.09, 0.10 + size * 0.38, shade);
    }
  }
}

export function drawTowerDamage(surface: Surface, { point, radius, height, material, finish, angle }: DamagedTower) {
  const stone = material === 'stone';
  const shade = stone ? '#66513F' : '#51392C';
  for (const side of [0, 1, 2, 3]) {
    const facing = stone ? (side + 0.25) * Math.PI / 2 : angle + side * Math.PI / 2;
    const faceRadius = radius * (stone ? 0.854 : 0.556);
    const at = (u: number, y: number) => [...offset(point, u * radius, -faceRadius, facing), height * y] as const;
    const x = (side % 2 - 0.5) * 0.22;
    const top = stone ? 0.68 : 0.45;
    const middle = top - 0.13;
    const tail = top - 0.28;
    surface.quad(at(x - 0.03, top), at(x + 0.047, top - 0.035), at(x + 0.188, middle), at(x + 0.108, middle), shade);
    surface.quad(at(x + 0.108, middle), at(x + 0.181, middle + 0.018), at(x - 0.044, tail), at(x - 0.086, tail + 0.016), shade);
    surface.triangle(at(x + 0.12, middle), at(x + 0.157, middle + 0.034), at(x - 0.19, middle - 0.03), tint(finish.crown, 0.81));
    surface.triangle(at(x - 0.088, tail), at(x - 0.062, tail), at(x - 0.167, tail - 0.10), shade);
  }
}

export function drawTowerRubble(surface: Surface, { point, radius, material, finish, angle }: DamagedTower) {
  const stone = material === 'stone';
  const random = rng(Math.round(point[0] * 37 + point[1] * 179));
  const debrisFootprint = Array.from({ length: 9 }, (_, index) => {
    const turn = angle + index * 2 * Math.PI / 9;
    return offset(point, (0.76 + random() * 0.22) * radius, 0, turn);
  });
  surface.polygon(debrisFootprint, 0.11, stone ? tint(finish.course, 0.96) : '#77674E');

  if (stone) {
    const chunks = [0.07, 0.46, 1.01, 1.73, 2.45, 3.12, 4.0, 4.82, 5.42];
    for (const turn of chunks) {
      const base = offset(point, radius * (0.35 + random() * 0.31), 0, angle + turn);
      const size = radius * (0.12 + random() * 0.15);
      surface.tower(base, 0.103, 0.23 + random() * 0.22, size, size * (0.54 + random() * 0.29),
        tint(random() > 0.3 ? finish.wall : finish.crown, 0.77 + random() * 0.20), 5);
    }
    surface.tower(point, 0.106, 0.42, radius * 0.35, radius * 0.24, tint(finish.post, 0.91), 6);
    return;
  }

  for (let index = 0; index < 10; index += 1) {
    const turn = angle + ((index % 2) * Math.PI / 2) + (random() - 0.5) * 0.75;
    const beam = offset(point, (random() - 0.5) * radius * 0.97, (random() - 0.5) * radius * 0.81, angle);
    const length = radius * (0.45 + random() * 0.51);
    const breadth = radius * (0.068 + random() * 0.079);
    const at = (along: number, across: number) => offset(beam, along * length, across * breadth, turn);
    surface.prism([at(-0.49, -0.5), at(0.35, -0.5), at(0.53, 0.02), at(0.34, 0.48), at(-0.48, 0.49)],
      0.109 + (index % 3) * 0.075, 0.19 + (index % 3) * 0.086, index % 4 ? tint(finish.wall, 0.72 + random() * 0.37) : '#745048');
  }
}
