import type { Point } from './atlas';

export interface WorldContinent {
  id: 'west' | 'east';
  name: string;
  factionIds: readonly number[];
  ring: readonly Point[];
}

export interface WorldIsland {
  id: 'cedar' | 'amber' | 'crags';
  name: string;
  ring: readonly Point[];
}

export type WorldLandmass = WorldContinent | WorldIsland;

export const worldDimensions: Point = [1270, 780];
export const westernFactions = [1, 5, 6] as const;
export const easternFactions = [2, 3, 4] as const;
export const shippingExits: readonly Point[] = [[491, 60], [641, 173], [329, 357], [286, 508], [621, 680], [1255, 700]];

export const worldIslands: readonly WorldIsland[] = [
  { id: 'cedar', name: 'Кедровый остров', ring: [
    [480, 328], [493, 313], [499, 294], [515, 279], [533, 278], [546, 283], [557, 272], [572, 279],
    [579, 291], [598, 295], [610, 313], [600, 330], [583, 331], [576, 344], [561, 354], [541, 351],
    [530, 363], [508, 360], [498, 348], [485, 346],
  ] },
  { id: 'amber', name: 'Янтарный остров', ring: [
    [454, 556], [473, 548], [490, 530], [507, 526], [520, 535], [532, 529], [550, 538], [554, 554],
    [546, 570], [532, 576], [522, 593], [508, 587], [488, 601], [475, 589], [457, 584], [448, 570],
  ] },
  { id: 'crags', name: 'Три Зубца', ring: [
    [323, 580], [318, 566], [326, 552], [341, 548], [347, 530], [364, 533], [372, 522], [386, 534],
    [382, 549], [397, 557], [398, 570], [383, 576], [370, 589], [352, 581], [338, 594],
  ] },
];

export function relocateEasternPoint([x, z]: Point): Point {
  return [x + 80 + z * 0.70, z + 130];
}

function interpolate(a: Point, b: Point, t: number): Point {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function buildContinentWorld(authoredBanks: readonly Point[]): readonly WorldContinent[] {
  const southwestWest = interpolate(authoredBanks[24], authoredBanks[23], 0.21);

  // The western mainland tapers to a long slate peninsula. Its northeast
  // headland retains the Willow valley and the approaches to the old ports.
  const west: readonly Point[] = [
    [43, 150], [31, 123], [24, 108], [34, 86], [18, 68], [31, 37], [55, 48], [74, 42], [91, 52],
    [107, 30], [132, 26], [157, 38], [176, 21], [207, 27], [220, 34], [236, 24], [254, 30], [282, 27],
    [298, 17], [325, 20], [343, 9], [373, 11], [386, 20],
    [409, 24], [423, 20], [441, 35], [445, 49], [454, 55], [457, 67], [450, 82], [444, 98], [450, 113],
    [436, 131], [443, 149], ...authoredBanks.slice(0, 5).reverse(), ...authoredBanks.slice(24).reverse(), southwestWest,
    [205, 356], [195, 373], [181, 382], [185, 396], [186, 416], [174, 435], [159, 447], [170, 463],
    [149, 477], [138, 499], [114, 509], [90, 523], [78, 509], [93, 478], [83, 460], [63, 462],
    [46, 445], [48, 412], [35, 405], [24, 389], [44, 366], [40, 350], [21, 336], [34, 319],
    [21, 293], [28, 271], [19, 255], [22, 234], [32, 215], [29, 192], [31, 180],
  ];
  const east = previousEasternCoast(authoredBanks).map(relocateEasternPoint);
  return [
    { id: 'west', name: 'Западный материк', factionIds: westernFactions, ring: west },
    { id: 'east', name: 'Восточный материк', factionIds: easternFactions, ring: east },
  ];
}

export function previousEasternCoast(authoredBanks: readonly Point[]): readonly Point[] {
  return [
    [617, 35], [646, 30], [669, 45], [683, 35], [714, 46], [735, 63],
    [730, 85], [751, 99], [768, 94], [787, 105], [801, 121], [805, 147], [828, 157], [829, 182],
    [811, 194], [817, 223], [799, 230], [806, 253], [823, 264], [825, 285], [809, 305], [786, 307],
    [771, 322], [777, 347], [801, 354], [814, 370], [829, 399], [821, 424], [833, 440], [825, 465],
    [802, 485], [776, 499], [761, 490], [737, 497], [729, 519], [710, 537], [692, 535], [667, 549],
    [640, 546], [627, 569], [589, 580], [560, 572], [536, 578], [518, 567], [494, 569], [475, 554],
    [459, 560], [443, 574], [415, 579], [394, 567], [370, 574], [348, 566], [322, 562], [303, 547],
    [279, 547], [267, 529], [275, 509], [254, 494], [261, 475], [259, 458], [278, 444], [281, 430],
    [300, 416], [296, 403], [307, 385], ...authoredBanks.slice(12, 21).reverse(),
    [500, 315], [491, 300], [495, 289], [474, 281], [476, 272], [489, 266], [493, 253], [507, 252],
    ...authoredBanks.slice(6, 10).reverse(), [512, 190], [525, 181], [533, 165], [543, 152], [544, 131],
    [555, 114], [553, 97], [575, 84], [581, 66], [606, 57], [603, 46],
  ];
}

export function provinceLandCell(gate: Point, gates: readonly Point[]): Point[] {
  const [width, height] = worldDimensions;
  let cell: Point[] = [[0, 0], [width, 0], [width, height], [0, height]];
  for (const other of gates) {
    if (other === gate) continue;
    const dx = other[0] - gate[0];
    const dz = other[1] - gate[1];
    const center = interpolate(gate, other, 0.5);
    const offset = (point: Point) => (point[0] - center[0]) * dx + (point[1] - center[1]) * dz;
    const input = cell;
    cell = [];
    for (let index = 0; index < input.length; index += 1) {
      const a = input[(index + input.length - 1) % input.length];
      const b = input[index];
      const begin = offset(a);
      const end = offset(b);
      if ((begin <= 0) !== (end <= 0)) cell.push(interpolate(a, b, begin / (begin - end)));
      if (end <= 0) cell.push(b);
    }
  }
  return cell;
}
