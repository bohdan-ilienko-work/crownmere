import { crossingOutline, crossings, tributaryWidth, type Point } from '@crownmere/simulation';
import { distance, isWithin, offset, rng, type BoardBounds, type Surface } from './geometry';

const bridgeDeckHeight = 0.35;

function bridgeHeight(point: Point, from: Point, to: Point, width: number) {
  const [x, y] = [to[0] - from[0], to[1] - from[1]];
  const length = Math.hypot(x, y);
  if (!length) return 0;
  const [dx, dy] = [point[0] - from[0], point[1] - from[1]];
  const progress = (x * dx + y * dy) / length;
  return progress >= 0 && progress <= length && Math.abs(x * dy - y * dx) <= width * length * 0.5 ? bridgeDeckHeight : 0;
}

export function boardSurfaceHeight(point: Point) {
  for (const { kind, width, centerline: [from, to] } of crossings) {
    if (kind === 'bridge') {
      const height = bridgeHeight(point, from, to, width);
      if (height) return height;
    }
  }
  return 0;
}

function bridgeJoinery(surface: Surface, center: Point, length: number, width: number, angle: number, boards: number) {
  const local = (x: number, y: number) => offset(center, x, y, angle);
  const wood = rng(Math.round(center[0] * 17249 + center[1] * 59387));
  const half = width / 2;
  for (let i = 0; i < boards; ++i) {
    const x = length * ((i + .5) / boards - .5);
    for (const sign of [-1, 1]) {
      surface.disc(local(x, sign * (half - .25)), .05, bridgeDeckHeight + .012, '#695138', 6);
      if (wood() < .72) {
        const shift = (wood() - .5) * .27;
        const to = local(x + shift, sign * (half * .92 - .32));
        const from = local(x + shift * .86, sign * half * wood() * .54);
        surface.ribbon([from, to], .026 + wood() * .022, bridgeDeckHeight + .007, wood() < .5 ? '#9F7049' : '#DCB279');
      }
    }
  }
  for (const sign of [-1, 1]) {
    const y = sign * (half + .11);
    surface.box(local(0, y), length, .22, .90, 1.02, '#AA7848', angle);
    for (const x of [-length * .26, 0, length * .26]) {
      const post = local(x, y);
      surface.tower(post, .07, 1.23, .169, .139, '#765336', 7);
      surface.tower(post, .99, 1.08, .177, .177, '#473B31', 7);
      surface.tower(post, 1.23, 1.26, .136, .09, '#D7AE76', 7);
      // Small arcs of foam form only around the supports in the channel.
      if (x === 0) {
        surface.ribbon([local(-.48, y + sign * .14), local(-.22, y + sign * .25),
          local(.12, y + sign * .33), local(.46, y + sign * .18)], .064, .135, '#93C6B9');
      }
    }
    for (const end of [-1, 1]) {
      const anchor = local(end * (length / 2 - .12), sign * (half + .13));
      surface.tower(anchor, 1.65, 1.72, .161, .11, '#C49762', 5);
      for (const bottom of [.32, .76]) surface.tower(anchor, bottom, bottom + .12, .212, .212, '#4D453B', 6);
      const toe = local(end * (length / 2 + .05), sign * (half + .35));
      surface.box(toe, .82, .58, .08, .32, '#766959', angle);
      surface.box(toe, .73, .52, .32, .47, '#B3A58A', angle);
    }
  }
}

export function drawCrossings(surface: Surface, bounds: BoardBounds, tactical: boolean) {
  for (const crossing of crossings) {
    if (!isWithin(crossing.center, bounds, 10)) continue;
    const outline = crossingOutline(crossing);
    const [start, end] = crossing.centerline;
    const length = distance(start, end);
    const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
    if (crossing.kind === 'ford') {
      const depth = tributaryWidth + 0.75;
      surface.box(crossing.center, depth, crossing.width, 0.10, 0.108, '#76A192', angle);
      const random = rng(crossing.center[0] * 73 + crossing.center[1] * 119);
      for (let index = 0; index < 19; index += 1) {
        const stone = offset(crossing.center, (random() - 0.5) * depth, (random() - 0.5) * crossing.width, angle);
        surface.disc(stone, 0.09 + random() * 0.19, 0.112, index % 2 ? '#ABC1A0' : '#679489', 5);
      }
      for (const direction of [-1, 1]) {
        const stake = offset(crossing.center, direction * (length / 2 - 0.1), crossing.width / 2 + 0.15, angle);
        surface.box(stake, 0.35, 0.35, 0.08, 1.2, '#887553');
        surface.box(stake, 0.34, 0.34, 1.2, 1.5, '#EBD9A9');
      }
      continue;
    }
    for (const bank of [start, end]) {
      surface.box(bank, 0.80, crossing.width + 0.44, 0.085, 0.23, '#78735B', angle);
      surface.box(bank, 0.62, crossing.width + 0.29, 0.23, 0.29, '#A19A7E', angle);
    }
    surface.prism(outline, 0.14, 0.30, '#AD7947');
    const boards = Math.ceil(length / 0.5);
    if (tactical) bridgeJoinery(surface, crossing.center, length, crossing.width, angle, boards);
    const shades = ['#BE8E58', '#CB9B63', '#B28552', '#CEA16A'];
    for (let index = 0; index < boards; index += 1) {
      const point = offset(crossing.center, length * ((index + 0.5) / boards - 0.5), 0, angle);
      surface.box(point, length / boards - 0.035, crossing.width, 0.30, bridgeDeckHeight, shades[index % shades.length], angle);
    }
    for (const direction of [-1, 1]) {
      surface.box(offset(crossing.center, 0, direction * (crossing.width / 2 + 0.075), angle), length, 0.15, 0.4, 0.94, '#805F3D', angle);
      for (const tip of [-1, 1]) {
        const stake = offset(crossing.center, tip * (length / 2 - 0.12), direction * (crossing.width / 2 + 0.13), angle);
        surface.tower(stake, 0.19, 1.65, 0.19, 0.16, '#7F6147', 5);
        surface.tower(stake, 1.36, 1.50, 0.19, 0.19, '#D9C08E', 5);
      }
    }
  }
}
