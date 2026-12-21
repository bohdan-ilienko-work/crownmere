import type { Point, TacticalCampPlan } from '@crownmere/simulation';
import { distance, offset, rng, tint, type Surface } from './geometry';
import { drawCampProp } from './tactical-camp-props';
import { pointedPalisade } from './wooden-fortifications';

function between(a: Point, b: Point, fraction: number): Point {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

function campGround(surface: Surface, { center, outline }: TacticalCampPlan) {
  const groundHeight = 0.106;
  const random = rng(Math.round(center[0] * 2857 + center[1] * 4871));
  const dirt = '#A19572';
  const wornEdge = '#9B926B';
  const vertex = (point: Point) => [point[0], point[1], groundHeight] as const;
  for (let side = 0; side < outline.length; side++) {
    const from = outline[side];
    const to = outline[(side + 1) % outline.length];
    const columns = Math.ceil(distance(from, to) / 1.15);
    for (let column = 0; column < columns; column++) {
      const a = between(from, to, column / columns);
      const b = between(from, to, (column + 1) / columns);
      for (let row = 0; row < 7; row++) {
        const inner = row / 7;
        const outer = (row + 1) / 7;
        const shade = tint(row >= 5 ? wornEdge : dirt, .975 + random() * .045);
        const left = vertex(between(center, a, outer));
        const right = vertex(between(center, b, outer));
        if (row === 0) surface.triangle(vertex(center), left, right, shade);
        else surface.quad(vertex(between(center, a, inner)), left, right, vertex(between(center, b, inner)), shade);
      }
    }
  }
}

function campPath(surface: Surface, path: readonly Point[]) {
  if (path.length < 2) return;
  const stepped: Point[] = [path[0]];
  for (let index = 1; index < path.length; index++) {
    const from = path[index - 1], to = path[index];
    const steps = Math.max(1, Math.ceil(distance(from, to) / .86));
    for (let step = 1; step <= steps; step++) stepped.push(between(from, to, step / steps));
  }
  const sections = stepped.map((point, index) => {
    const a = stepped[Math.max(0, index - 1)];
    const b = stepped[Math.min(index + 1, stepped.length - 1)];
    const heading = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const tips = Math.min(1, (index + .2) / 3, (stepped.length - index - .8) / 3);
    const width = (.89 + Math.sin(index * .62) * .11) * tips;
    return [-1.26, -.56, .53, 1.20].map((edge) => {
      const [x, y] = offset(point, 0, width * edge + Math.sin(index * .36) * .13, heading);
      return [x, y, .185] as const;
    });
  });
  const shoulder = '#A29772';
  const dirt = '#AFA07A';
  for (let index = 1; index < sections.length; index++) {
    const [a, b] = [sections[index - 1], sections[index]];
    const light = 1 + .024 * Math.sin(index * 1.54);
    surface.quad(a[0], b[0], b[1], a[1], tint(shoulder, light));
    surface.quad(a[1], b[1], b[2], a[2], tint(dirt, light));
    surface.quad(a[2], b[2], b[3], a[3], tint(shoulder, light * .987));
  }
}

function lowFence(surface: Surface, from: Point, to: Point, height: number) {
  const span = distance(from, to);
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const posts = Math.max(1, Math.ceil(span / 1.3));
  for (let index = 0; index < posts; index++) {
    const a = between(from, to, index / posts);
    const b = between(from, to, (index + 1) / posts);
    const center = between(a, b, .5);
    surface.tower(a, .025, height + .14, .14, .115, '#73503B', 5);
    surface.box(center, span / posts, .15, height * .32, height * .48, '#806047', angle);
    surface.box(center, span / posts, .15, height * .70, height * .87, '#A07852', angle);
  }
  surface.tower(to, .025, height + .14, .14, .115, '#73503B', 5);
}

export function drawTacticalCamp(surface: Surface, plan: TacticalCampPlan) {
  campGround(surface, plan);
  for (const lane of plan.lanes) campPath(surface, lane);
  for (const { from, to, height, style } of plan.walls) {
    if (style === 'palisade') pointedPalisade(surface, from, to, height);
    else lowFence(surface, from, to, height);
  }
  for (const { position, inside, width } of plan.gates) {
    const angle = Math.atan2(inside[1] - position[1], inside[0] - position[0]);
    for (const side of [-1, 1]) {
      const post = offset(position, 0, (width / 2 + .03) * side, angle);
      surface.tower(post, .03, 1.86, .23, .18, '#71503A', 6);
      surface.tower(post, 1.86, 2.12, .18, 0, '#B28D60', 6);
      surface.box(post, .46, .37, 1.31, 1.43, '#513E32', angle);
    }
  }
  for (const prop of plan.props) drawCampProp(surface, prop);
}
