import { tint, type Surface } from './geometry';

type Vertex = readonly [x: number, y: number, height: number];
const oak = '#98653B';
const endGrain = '#D5A36A';
const iron = '#4F5958';
const cord = '#D9B78E';

function beam(surface: Surface, from: Vertex, to: Vertex, width: number, color: string) {
  const [x, y, z] = from;
  const [endX, endY, endZ] = to;
  const cross = Math.atan2(endY - y, endX - x) + Math.PI / 2;
  const dx = Math.cos(cross) * width / 2;
  const dy = Math.sin(cross) * width / 2;
  const edge = (point: Vertex, side: number, height: number): Vertex =>
    [point[0] + dx * side, point[1] + dy * side, point[2] + height * width / 2];
  surface.quad(edge(from, -1, 1), edge(to, -1, 1), edge(to, 1, 1), edge(from, 1, 1), tint(color, 1.12));
  surface.quad(edge(from, 1, 1), edge(to, 1, 1), edge(to, 1, -1), edge(from, 1, -1), color);
  surface.quad(edge(from, -1, -1), edge(to, -1, -1), edge(to, -1, 1), edge(from, -1, 1), tint(color, .79));
  surface.quad(edge(to, -1, 1), edge(to, -1, -1), edge(to, 1, -1), edge(to, 1, 1), endGrain);
}

function wheel(surface: Surface, x: number, y: number, radius: number) {
  const face = (angle: number, side: number, depth: number): Vertex =>
    [x + side * depth, y + Math.sin(angle) * radius, radius + .035 + Math.cos(angle) * radius];
  const hub: Vertex = [x, y, radius + .035];
  for (let i = 0; i < 8; ++i) {
    const a = i * Math.PI / 4, b = a + Math.PI / 4;
    surface.quad(face(a, -1, .13), face(b, -1, .13), face(b, 1, .13), face(a, 1, .13), i < 3 ? '#626761' : iron);
    for (const side of [-1, 1]) {
      surface.triangle([x + side * .13, y, hub[2]], face(a, side, .129), face(b, side, .129), i % 2 ? oak : endGrain);
    }
  }
  beam(surface, [x - .19, y, hub[2]], [x + .19, y, hub[2]], .21, iron);
}

function stone(surface: Surface, x: number, y: number, base: number, radius: number) {
  surface.tower([x, y], base, base + radius * .53, radius * .73, radius, '#8A887B', 6);
  surface.tower([x, y], base + radius * .53, base + radius * 1.28, radius, radius * .44, '#B3AA90', 6);
}

/** Source geometry is shared by the overhead field and the equipment render. */
export function drawLobArtillery(surface: Surface, kind: 'CAT' | 'TREB', colors: string, detailed: boolean) {
  const trebuchet = kind === 'TREB';
  const width = trebuchet ? 1.12 : .85;
  const length = trebuchet ? 1.62 : 1.19;
  const deck = trebuchet ? .43 : .46;
  const pivot = trebuchet ? 3.19 : 1.49;
  const axleY = trebuchet ? -.46 : -.36;
  const armEnd: Vertex = trebuchet ? [0, 1.75, 4.65] : [0, 1.06, 2.45];
  const shortEnd: Vertex = trebuchet ? [0, -.99, 2.68] : [0, -.53, .74];
  for (const x of [-width, width]) {
    surface.box([x, 0], .24, length * 2.16, deck - .18, deck + .18, oak);
    for (const y of [-length * .7, length * .7]) wheel(surface, x * 1.17, y, trebuchet ? .48 : .39);
    if (trebuchet) {
      beam(surface, [x, -length * .87, deck], [x, axleY, pivot], .25, oak);
      beam(surface, [x, length * .93, deck], [x, axleY, pivot], .25, endGrain);
      beam(surface, [x, -.93, 1.98], [x, .36, 1.98], .18, oak);
    } else {
      surface.box([x, axleY], .28, .36, deck, pivot + .22, oak);
      beam(surface, [x, .95, deck], [x, axleY, 1.18], .21, endGrain);
      beam(surface, [x, -.90, deck], [x, axleY, 1.18], .19, oak);
    }
    // Painted cheek identifies whose machine it is at the default zoom.
    surface.box([x * 1.026, .40], .28, trebuchet ? .63 : .48, .55, .91, colors);
  }
  for (const y of [-.9 * length, 0, .9 * length]) {
    surface.box([0, y], width * 2.2, .30, deck - .08, deck + .15, '#A67A48');
  }
  beam(surface, [-width * 1.15, axleY, pivot], [width * 1.15, axleY, pivot], .22, iron);
  beam(surface, shortEnd, armEnd, trebuchet ? .24 : .22, '#C59051');
  if (trebuchet) {
    for (const x of [-.39, .39]) {
      beam(surface, [x * .25, -1.02, 2.72], [x, -1.12, 2.19], .09, iron);
    }
    surface.box([0, -1.12], .97, .68, 1.62, 2.21, oak);
    for (const x of [-.28, .28]) surface.box([x, -1.12], .12, .73, 1.58, 2.27, iron);
    const pouch: Vertex = [.07, 2.35, 3.13];
    beam(surface, armEnd, pouch, .06, cord);
    stone(surface, pouch[0], pouch[1], pouch[2] - .12, .25);
  } else {
    const [x, y, z] = armEnd;
    surface.tower([x, y], z - .12, z + .08, .27, .38, iron, 8);
    stone(surface, x, y, z + .04, .29);
    for (let i = -2; i <= 2; ++i) {
      surface.box([i * .17, axleY], .11, .38, pivot - .13, pivot + .14, cord);
    }
  }
  if (detailed) {
    const pileY = trebuchet ? .95 : .79;
    surface.box([0, pileY], 1.1, .77, deck + .15, deck + .28, oak);
    for (const x of [-.33, .29]) {
      stone(surface, x, pileY + .15, deck + .28, .25);
      stone(surface, x * .9, pileY - .15, deck + .28, .21);
    }
    for (const x of [-width, width]) for (const y of [-length * .59, length * .59]) {
      surface.tower([x, y], deck + .18, deck + .24, .085, .08, iron, 5);
    }
  }
}
