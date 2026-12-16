import type { Point } from './atlas';

export interface WorldContinent {
  id: 'west' | 'east';
  name: string;
  factionIds: readonly number[];
  ring: readonly Point[];
}

export interface WorldCauseway {
  id: string;
  onRoad: string;
  centerline: readonly [Point, Point];
  width: number;
  costPerStep: number;
}

interface ContinentSource {
  lake: readonly Point[];
  beacon: readonly Point[];
  roads: readonly { id: string; centerline: readonly Point[]; costPerStep: number }[];
}

function interpolate(a: Point, b: Point, t: number): Point {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function intersectsRing(a: Point, b: Point, ring: readonly Point[]): number[] {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const cuts: number[] = [];
  for (let index = 0; index < ring.length; index += 1) {
    const c = ring[index];
    const d = ring[(index + 1) % ring.length];
    const edgeX = d[0] - c[0];
    const edgeZ = d[1] - c[1];
    const cross = dx * edgeZ - dz * edgeX;
    if (Math.abs(cross) < 1e-8) continue;
    const x = c[0] - a[0];
    const z = c[1] - a[1];
    const t = (x * edgeZ - z * edgeX) / cross;
    const u = (x * dz - z * dx) / cross;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
  }
  return cuts.sort((x, y) => x - y);
}

export function buildContinentWorld({ lake, beacon, roads }: ContinentSource) {
  const northeastWest = interpolate(lake[5], lake[6], 0.34);
  const northeastEast = interpolate(lake[5], lake[6], 0.76);
  const southwestEast = interpolate(lake[23], lake[24], 0.23);
  const southwestWest = interpolate(lake[23], lake[24], 0.57);

  // The channels open two former stretches of the bay into the sea. The
  // surviving stretches retain their authored bank and harbour coordinates.
  const west: readonly Point[] = [
    [38, 145], [29, 118], [58, 92], [77, 97], [87, 73], [122, 56], [139, 58], [160, 38], [203, 33],
    [215, 45], [241, 40], [256, 26], [279, 25], [295, 17], [327, 16], [339, 8], [370, 8], [382, 19],
    [410, 27], [424, 22], [441, 33], [447, 52], [459, 56], [455, 79], [467, 94], [458, 111], [474, 122],
    [467, 134], [478, 154], [469, 176], northeastWest,
    ...lake.slice(0, 6).reverse(), ...lake.slice(24).reverse(), southwestWest,
    [236, 360], [227, 368], [231, 382], [213, 396], [219, 413], [210, 430], [207, 458], [196, 472],
    [207, 491], [189, 503], [179, 493], [147, 490], [126, 480], [105, 478], [92, 463], [58, 461],
    [43, 436], [49, 417], [31, 393], [36, 360], [26, 346], [26, 319], [38, 302], [25, 277],
    [33, 258], [25, 221], [36, 200], [28, 184], [40, 164],
  ];
  const east: readonly Point[] = [
    [502, 28], [519, 22], [540, 32], [562, 30], [577, 38], [609, 34], [621, 43], [652, 48], [674, 66],
    [672, 84], [687, 86], [696, 113], [687, 137], [701, 157], [691, 174], [699, 207], [686, 224],
    [695, 250], [683, 268], [697, 294], [684, 315], [691, 343], [680, 358], [682, 385], [677, 411],
    [664, 421], [661, 451], [638, 466], [612, 462], [600, 490], [570, 492], [560, 511], [531, 511],
    [524, 526], [485, 528], [460, 516], [442, 529], [414, 526], [393, 531], [365, 530], [341, 533],
    [323, 524], [294, 531], [270, 526], [257, 514], [245, 491], [255, 472], [241, 459], [247, 444],
    [242, 423], [249, 411], [246, 395], [261, 383], [254, 367], southwestEast,
    ...lake.slice(6, 24).reverse(), northeastEast,
    [492, 183], [501, 175], [497, 159], [513, 149], [504, 132], [516, 122], [506, 108], [523, 91],
    [508, 80], [516, 64], [503, 54], [515, 43],
  ];
  const islands: readonly (readonly Point[])[] = [
    beacon,
    [[473, 50], [482, 46], [493, 50], [495, 60], [489, 70], [480, 68], [474, 61]],
    [[476, 24], [483, 25], [488, 31], [483, 37], [475, 34], [471, 28]],
    [[222, 477], [230, 480], [239, 490], [235, 498], [225, 501], [218, 495], [215, 487]],
    [[216, 513], [224, 510], [234, 516], [231, 524], [220, 527], [213, 521]],
    [[605, 507], [615, 502], [632, 503], [643, 511], [639, 521], [628, 529], [614, 524], [608, 517]],
    [[15, 235], [20, 241], [20, 250], [15, 255], [10, 249], [10, 240]],
    [[706, 247], [712, 251], [715, 263], [710, 272], [704, 267], [702, 256]],
  ];
  const continents: readonly WorldContinent[] = [
    { id: 'west', name: 'Западный материк', factionIds: [1, 5, 6], ring: west },
    { id: 'east', name: 'Восточный материк', factionIds: [2, 3, 4], ring: east },
  ];
  const spans: readonly WorldCauseway[] = [
    { road: 'R05', width: 7, from: west, to: east },
    { road: 'R20', width: 6, from: east, to: west },
  ].map(({ road, width, from, to }) => {
    const route = roads.find(({ id }) => id === road);
    if (!route || route.centerline.length !== 2) throw new Error(`Missing bridge approach on ${road}`);
    const [start, end] = route.centerline;
    const first = intersectsRing(start, end, from).at(-1);
    const last = intersectsRing(start, end, to)[0];
    if (first === undefined || last === undefined || first >= last) throw new Error(`No sea gap on ${road}`);
    const landing = 2.5 / Math.hypot(end[0] - start[0], end[1] - start[1]);
    return {
      id: `crossing-${road}`, onRoad: road, width, costPerStep: route.costPerStep,
      centerline: [interpolate(start, end, first - landing), interpolate(start, end, last + landing)],
    };
  });
  return { continents, islands, spans };
}
