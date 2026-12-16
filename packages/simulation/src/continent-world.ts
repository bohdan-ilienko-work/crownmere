import type { Point } from './atlas';

export interface WorldContinent {
  id: 'west' | 'east';
  name: string;
  factionIds: readonly number[];
  ring: readonly Point[];
}

export const worldDimensions: Point = [840, 600];
export const westernFactions = [1, 5, 6] as const;
export const easternFactions = [2, 3, 4] as const;
export const shippingExits: readonly Point[] = [[478, 22], [503, 108], [237, 386], [232, 470], [229, 559], [810, 564]];

function interpolate(a: Point, b: Point, t: number): Point {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function buildContinentWorld(authoredBanks: readonly Point[]): readonly WorldContinent[] {
  const southwestWest = interpolate(authoredBanks[24], authoredBanks[23], 0.21);

  // The smaller western mass protects the Willow valley with a narrow
  // northeast headland. Its south coast withdraws well before the open sea.
  const west: readonly Point[] = [
    [43, 150], [31, 123], [51, 101], [74, 103], [89, 72], [122, 60], [143, 63], [166, 42], [204, 38],
    [220, 48], [242, 43], [256, 28], [282, 27], [298, 17], [325, 20], [343, 9], [373, 11], [386, 20],
    [409, 24], [423, 20], [441, 35], [445, 49], [454, 55], [457, 67], [450, 82], [444, 98], [450, 113],
    [436, 131], [443, 149], ...authoredBanks.slice(0, 5).reverse(), ...authoredBanks.slice(24).reverse(), southwestWest,
    [205, 356], [195, 373], [181, 382], [185, 396], [172, 408], [178, 422], [164, 439], [145, 445],
    [129, 440], [116, 447], [94, 433], [77, 437], [56, 424], [48, 412], [49, 404], [36, 391],
    [37, 365], [28, 346], [27, 323], [39, 302], [25, 279], [34, 259], [26, 226], [36, 202], [31, 180],
  ];
  // The eastern mainland reaches far beyond the old shore, with separate
  // eastern peninsulas and an extended southern coast around the delta.
  const east: readonly Point[] = [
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
  return [
    { id: 'west', name: 'Западный материк', factionIds: westernFactions, ring: west },
    { id: 'east', name: 'Восточный материк', factionIds: easternFactions, ring: east },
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
