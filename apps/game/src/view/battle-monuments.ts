import type { Point } from '@crownmere/simulation';
import { joinRing, offset, Surface, tint } from './geometry';

const origin: Point = [0, 0];
const stone = '#C8C0AA';
const gray = '#9E9B8B';
const footing = '#77796A';
const bronze = '#A07D44';

export function battleMonumentHeight(atSea?: boolean) {
  return atSea ? 5.12 : 7.14;
}

function octagon(width: number, depth: number, center: Point = origin): Point[] {
  const x = width / 2;
  const y = depth / 2;
  const corner = Math.min(width, depth) * .19;
  return [
    [-x + corner, -y], [x - corner, -y], [x, -y + corner], [x, y - corner],
    [x - corner, y], [-x + corner, y], [-x, y - corner], [-x, -y + corner],
  ].map(([dx, dy]) => offset(center, dx, dy));
}

function memorialPlinth(surface: Surface, accent: string) {
  surface.prism(octagon(5.40, 4.65), -.20, .36, footing);
  surface.prism(octagon(4.78, 4.07), .31, .76, gray);
  surface.prism(octagon(3.88, 3.22), .72, 1.65, gray);
  surface.prism(octagon(4.12, 3.45), 1.61, 1.94, stone);
  surface.box([0, 1.62], 2.45, .11, .83, 1.52, '#645B48');
  surface.box([0, 1.69], 2.19, .035, .91, 1.44, bronze);
  for (const [index, width] of [1.50, 1.15, .95].entries()) {
    const level = 1.30 - index * .12;
    surface.box([0, 1.72], width, .025, level, level + .04, '#5E543F');
  }
  for (const x of [-1.62, 1.62]) {
    surface.box([x, 1.41], .17, .11, .78, 1.59, tint(accent, .90));
  }
}

function guardian(surface: Surface) {
  const cloak = '#969D92';
  surface.prism(octagon(2.94, 1.94, [0, -.26]), 1.92, 3.33, cloak);
  surface.prism(octagon(1.94, 1.81, [0, -.04]), 3.14, 5.57, stone);
  for (const x of [-.69, .69]) {
    surface.box([x, .61], 1.07, 1.02, 1.93, 2.34, stone);
    surface.prism(octagon(.78, .87, [x, .18]), 2.22, 3.67, gray);
  }

  surface.tower([0, -.04], 5.18, 5.95, .63, .73, gray, 8);
  surface.prism(octagon(2.25, 1.62, [0, .01]), 5.76, 6.50, stone);
  // The wide muzzle and raised brow ridges make the weathered figure read as a toad.
  surface.prism(octagon(2.08, .68, [0, .64]), 5.76, 6.08, gray);
  surface.prism(octagon(2.01, .59, [0, .70]), 6.11, 6.35, stone);
  for (const x of [-.68, .68]) {
    surface.tower([x, .24], 6.34, battleMonumentHeight(), .53, .28, stone, 6);
    surface.box([x, .66], .37, .15, 6.43, 6.62, '#81877A');
  }

  surface.box([1.13, .08], .74, .88, 3.85, 5.41, gray, .16);
  surface.box([1.16, .69], .60, .86, 3.60, 4.26, stone, -.19);
  surface.box([1.17, 1.03], .31, .23, 2.28, 4.24, '#E0D6BC');
  surface.box([1.17, 1.05], .94, .30, 3.86, 4.05, gray);
  surface.tower([1.17, 1.04], 4.04, 4.56, .17, .23, stone, 6);

  // The shield is a solid three-dimensional relief with a crown on its face.
  const shield = (y: number): [number, number, number][] => [
    [-2.04, y, 4.64], [-1.09, y, 4.79], [-.36, y, 4.40],
    [-.56, y, 3.22], [-1.14, y, 2.81], [-1.81, y, 3.35],
  ];
  const back = shield(.61);
  const front = shield(1.11);
  for (const [index, point] of front.entries()) {
    const next = (index + 1) % front.length;
    surface.triangle(point, front[next], [-1.17, 1.32, 3.92], tint(stone, index % 2 ? .93 : 1.06));
    surface.quad(point, back[index], back[next], front[next], gray);
  }
  surface.box([-1.18, 1.35], .79, .09, 3.82, 4.00, bronze);
  for (const [index, x] of [-1.48, -1.18, -.88].entries()) {
    surface.triangle([x - .10, 1.41, 3.98], [x + .10, 1.41, 3.98], [x, 1.41, index === 1 ? 4.28 : 4.17], bronze);
  }
}

function seaMarker(surface: Surface, accent: string) {
  surface.prism(octagon(5.05, 4.58), -.17, .33, '#50392A');
  surface.prism(octagon(4.65, 4.20), .29, .63, '#9A7850');
  for (const y of [-1.45, -.91, -.37, .17, .71, 1.25]) {
    surface.ribbon([[-1.95, y], [1.95, y]], .045, .645, '#694F39');
  }
  for (const x of [-1.76, 1.76]) for (const y of [-1.55, 1.55]) {
    surface.tower([x, y], .29, 1.12, .29, .24, '#735238', 6);
    surface.tower([x, y], .74, .88, .296, .289, '#C0A279', 6);
  }
  surface.prism(octagon(2.63, 2.42), .62, 1.23, gray);
  surface.tower(origin, 1.18, 3.94, 1.02, .66, stone, 8);
  surface.tower(origin, 2.10, 2.34, .94, .91, accent, 8);
  surface.box([0, .89], 1.12, .13, 1.44, 2.03, bronze);
  surface.tower(origin, 3.76, 4.10, .71, .91, gray, 8);
  surface.tower(origin, 4.05, 4.61, .65, .56, '#D7BA7F', 6);
  surface.tower(origin, 4.54, battleMonumentHeight(true), .86, .13, '#686B60', 8);
}

export function drawBattleMonument(surface: Surface, accent: string, selected?: boolean, atSea?: boolean) {
  if (atSea) seaMarker(surface, accent);
  else {
    memorialPlinth(surface, accent);
    guardian(surface);
  }
  if (selected) {
    const perimeter = joinRing(Array.from({ length: 16 }, (_, index): Point =>
      [Math.cos(index * Math.PI / 8) * 3.15, Math.sin(index * Math.PI / 8) * 2.74]));
    surface.ribbon(perimeter, .17, .10, '#59482F');
    surface.ribbon(perimeter, .11, .13, '#FAE4A5');
  }
}
