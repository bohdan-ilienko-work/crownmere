import { clipPolygonToWindow, type Point, type TacticalCampPlan } from '@crownmere/simulation';
import { distance, offset, tint, type Surface } from './geometry';
import { drawCampProp } from './tactical-camp-props';
import { pointedPalisade } from './wooden-fortifications';

function between(a: Point, b: Point, fraction: number): Point {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

function campGround(surface: Surface, { bounds, outline }: TacticalCampPlan) {
  const step = 1.28;
  const dirt = '#A19572';
  for (let x = bounds.minX; x < bounds.maxX; x += step) {
    for (let y = bounds.minY; y < bounds.maxY; y += step) {
      const tile = clipPolygonToWindow(outline, { origin: [x, y], size: [step, step] });
      if (tile.length < 3) continue;
      const light = 1 + .029 * Math.sin(x * .47) * Math.sin(y * .58) + .008 * Math.cos(x * 2.4 + y * 1.9);
      surface.polygon(tile, .12, tint(dirt, light));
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
