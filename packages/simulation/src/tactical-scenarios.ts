import { atlas, crossings, landCost, waterCost } from './atlas';
import type { Point } from './atlas';
import type { BattleSide, LandUnitKind } from './battle';
import { add, direction, scale, tangent } from './battle-navigation';
import { declareWar } from './diplomacy';
import { createHeroRoster } from './heroes';
import { prepareNavalEncounter } from './naval';
import type { ShipKind } from './naval';
import { cityGateCapacity, initialCityDevelopment } from './realm-development';
import { prepareRealmLandBattle, province } from './realm-land';
import type { RealmState, RealmUnit } from './realm-model';
import { buildRealmArmy, buildRealmFleet, initializeRealm } from './realm-turn';
import { planSettlement } from './settlement-plan';

type LandLine = 'host' | 'spears' | 'bows' | 'horse' | 'siege' | 'garrison';
type Site =
  | { category: 'siege'; cityId: string; level: number; gate: number; reserve?: number }
  | { category: 'bridge'; crossing: number }
  | { category: 'ambush' | 'field'; center: Point; approach?: Point }
  | { category: 'naval'; center: Point; portId?: string };

export type TacticalScenario = Site & {
  id: string;
  title: string;
  description: string;
  attacker: number;
  defender: number;
  attackerCount: number;
  defenderCount: number;
  playerSide?: BattleSide;
  lines?: readonly [LandLine, LandLine];
};

export const tacticalScenarios: readonly TacticalScenario[] = [
  { id: 'willow-assault', category: 'siege', cityId: 'P03', level: 4, gate: 82, attacker: 1, defender: 4, attackerCount: 29, defenderCount: 22,
    title: 'Штурм Ивового брода', description: 'Инженеры и тараны подходят к прибрежному торгу. У защитников есть лучники на подступах и пехота во дворе.' },
  { id: 'palace-assault', category: 'siege', cityId: 'P11', level: 6, gate: 100, attacker: 2, defender: 3, attackerCount: 40, defenderCount: 32,
    title: 'Последние ворота Венечного двора', description: 'Штурмовая армия с баллистами идёт на имперскую крепость. После внешних ворот предстоит бой за внутренний двор.' },
  { id: 'tin-defense', category: 'siege', cityId: 'P01', level: 5, gate: 68, reserve: 16, attacker: 5, defender: 1, attackerCount: 36, defenderCount: 27, playerSide: 'defender',
    title: 'Оборона Тинного Двора', description: 'Внешние ворота повреждены. Держите двор до подхода подкрепления и скоординируйте контратаку.' },
  { id: 'highwater-assault', category: 'siege', cityId: 'P13', level: 4, gate: 90, reserve: 12, attacker: 6, defender: 4, attackerCount: 31, defenderCount: 23,
    title: 'Заводь под обстрелом', description: 'Осадный обоз вышел к портовой крепости. Выберите подход к воротам до прибытия вражеского резерва.' },
  { id: 'goldwater-defense', category: 'siege', cityId: 'P05', level: 5, gate: 56, reserve: 14, attacker: 3, defender: 2, attackerCount: 33, defenderCount: 25, playerSide: 'defender',
    title: 'Гарнизон Златоплеска', description: 'Ворота повреждены. Берегите лучников и держите второй рубеж, пока к городу идёт помощь.' },
  { id: 'azure-assault', category: 'siege', cityId: 'P41', level: 4, gate: 100, reserve: 12, attacker: 8, defender: 15, attackerCount: 28, defenderCount: 22,
    title: 'Штурм Лазурного порта', description: 'Два дома Цапель спорят за гавань. Таран идёт к воротам, а с материка выдвигается свежая армия гарнизона.' },
  { id: 'willow-bridge', category: 'bridge', crossing: 0, attacker: 1, defender: 4, attackerCount: 28, defenderCount: 26, lines: ['host', 'spears'],
    title: 'У Ивового моста', description: 'На дальнем берегу выставили копья. Лучники могут прикрыть переправу прежде, чем к мосту подойдёт пехота.' },
  { id: 'east-bridge', category: 'bridge', crossing: 1, attacker: 2, defender: 5, attackerCount: 34, defenderCount: 31, lines: ['bows', 'host'],
    title: 'Две армии на переправе Синего Дуба', description: 'Карпы наступают под прикрытием стрелков. Тритоны встречают их на противоположном берегу.' },
  { id: 'dam-bridge', category: 'bridge', crossing: 2, attacker: 3, defender: 4, attackerCount: 38, defenderCount: 32, playerSide: 'defender', lines: ['host', 'spears'],
    title: 'Удержать мост Плотинска', description: 'На узкой переправе трудно воспользоваться числом. Отряды с копьями удерживают берег, инженеры готовят заграждения.' },
  { id: 'rice-bridge', category: 'bridge', crossing: 3, attacker: 15, defender: 6, attackerCount: 27, defenderCount: 24, lines: ['horse', 'bows'],
    title: 'Переправа Рисового двора', description: 'Коннице нужно перейти реку под огнём. Можно прикрыть передовые ряды стрелками или давить несколькими эшелонами.' },
  { id: 'silver-ambush', category: 'ambush', center: [144, 84], attacker: 7, defender: 13, attackerCount: 25, defenderCount: 22, playerSide: 'defender', lines: ['host', 'bows'],
    title: 'Засада в Серебряном бору', description: 'Колонна Камышников выходит к лесу. Стрелки Рябинников скрываются в кронах у края дороги.' },
  { id: 'fir-ambush', category: 'ambush', center: [102, 254], approach: [0, 1], attacker: 14, defender: 5, attackerCount: 26, defenderCount: 25, lines: ['horse', 'spears'],
    title: 'Засека в Чёрном ельнике', description: 'Всадники Тиховодов встречают копейщиков в лесу. Открытая просека позволяет обойти противника по краю поля.' },
  { id: 'cloud-ambush', category: 'ambush', center: [1013, 453], attacker: 4, defender: 23, attackerCount: 31, defenderCount: 27, playerSide: 'defender', lines: ['host', 'bows'],
    title: 'Тени у Облачного обрыва', description: 'Тёмноводы держат лесистый гребень. Их стрелки могут рассеять наступающих Цапель, пока колонна ищет дорогу.' },
  { id: 'wheat-ambush', category: 'ambush', center: [776, 552], attacker: 2, defender: 22, attackerCount: 28, defenderCount: 24, lines: ['host', 'bows'],
    title: 'Выстрелы из-за Пшеничного поля', description: 'Роща у открытого поля скрывает Тростниковых. Ведите разведку, прежде чем пускать тяжёлую пехоту вдоль опушки.' },
  { id: 'sedge-valley', category: 'field', center: [261, 104], attacker: 1, defender: 3, attackerCount: 34, defenderCount: 31, lines: ['host', 'spears'],
    title: 'Бой за дорогу Осокина', description: 'Две пехотные армии встречаются у дороги. Копейные ряды Бобров прикрывают инженеров на открытом фланге.' },
  { id: 'wolf-slope', category: 'field', center: [165, 374], approach: [0, 1], attacker: 18, defender: 6, attackerCount: 28, defenderCount: 30, lines: ['bows', 'host'],
    title: 'Схватка в Волчьей балке', description: 'Лучники Лунников встречают равную армию на пересечённой местности. Держите связь между обоими флангами.' },
  { id: 'submontane-charge', category: 'field', center: [920, 361], approach: [0, 1], attacker: 16, defender: 17, attackerCount: 32, defenderCount: 26, lines: ['horse', 'spears'],
    title: 'Конная атака у Подгорья', description: 'Яркочешуйники собрали конную армию. Короеды могут остановить её копьями, если успеют закрыть фланги.' },
  { id: 'white-braid', category: 'field', center: [861, 596], attacker: 4, defender: 19, attackerCount: 40, defenderCount: 40, lines: ['host', 'host'],
    title: 'Большое сражение за Белую Косицу', description: 'По сорок отрядов с каждой стороны. Распределите пехоту, конницу и артиллерию между центром и флангами.' },
  { id: 'imperial-meadow', category: 'field', center: [888, 570], attacker: 11, defender: 12, attackerCount: 38, defenderCount: 37, lines: ['spears', 'horse'],
    title: 'Встреча на Венечном лугу', description: 'Плотники готовят оборону на открытом лугу. Полозы ищут проход для конницы вдоль границы поля.' },
  { id: 'frontier-fight', category: 'field', center: [1083, 535], approach: [0, 1], attacker: 20, defender: 24, attackerCount: 31, defenderCount: 30, playerSide: 'defender', lines: ['horse', 'bows'],
    title: 'Столкновение у Дальней межи', description: 'Конные отряды Багряников давят на края строя. Ракушники могут задержать их огнём и ударом резерва.' },
  { id: 'cedar-strait', category: 'naval', center: [610, 415], attacker: 9, defender: 2, attackerCount: 8, defenderCount: 9,
    title: 'Паруса у Кедрового острова', description: 'Две флотилии сходятся в проливе. Стрижи прорываются к кругу, баржи удерживают центр.' },
  { id: 'fog-bay', category: 'naval', center: [714, 393], portId: 'P55', attacker: 6, defender: 4, attackerCount: 10, defenderCount: 8, playerSide: 'defender',
    title: 'Деблокада Залива туманов', description: 'Выдры пытаются занять подходы к причалу. Перехватите их быстрыми судами, пока баржи строятся у берега.' },
  { id: 'azure-shoals', category: 'naval', center: [1073, 373], portId: 'P41', attacker: 24, defender: 8, attackerCount: 9, defenderCount: 11,
    title: 'Лазурные мели', description: 'У береговых отмелей Ракушники встречают флот Косарей. Глубокие проходы подходят для тяжёлых кораблей.' },
  { id: 'southern-convoy', category: 'naval', center: [1099, 708], portId: 'P58', attacker: 10, defender: 21, attackerCount: 20, defenderCount: 20, playerSide: 'defender',
    title: 'Конвой у Южной косы', description: 'Тяжёлые баржи Ольховиков проходят вдоль косы. Лёгкие корабли должны прикрыть их подход к боевому кругу.' },
];

const formations: Record<LandLine, readonly LandUnitKind[]> = {
  host: ['L', 'P', 'B', 'H', 'L', 'P', 'B', 'RS', 'RW', 'RB', 'ENG', 'BAL'],
  spears: ['P', 'P', 'B', 'H', 'L', 'P', 'B', 'ENG', 'M', 'RS', 'B', 'L'],
  bows: ['B', 'L', 'B', 'P', 'RB', 'H', 'B', 'RS', 'P', 'ENG', 'B', 'RW'],
  horse: ['RS', 'P', 'RW', 'B', 'RB', 'RS', 'L', 'RW', 'RB', 'B', 'P', 'ENG'],
  siege: ['RAM', 'P', 'L', 'BAL', 'B', 'ENG', 'H', 'L', 'B', 'RS', 'P', 'B'],
  garrison: ['B', 'H', 'P', 'B', 'P', 'L', 'B', 'M', 'L', 'H', 'B', 'P'],
};
const shipLine: readonly ShipKind[] = ['swift', 'boat', 'barge', 'boat', 'swift', 'barge'];
const bridges = crossings.filter(({ kind }) => kind === 'bridge');
const garrisonCount = 6;

function formationKinds(count: number, line: LandLine, variation: number): LandUnitKind[] {
  const kinds = formations[line];
  return Array.from({ length: count }, (_, index) => kinds[(index + variation) % kinds.length]);
}

function troops(prefix: string, count: number, line: LandLine, variation: number): RealmUnit[] {
  return formationKinds(count, line, variation).map((kind, index) => ({
    id: `${prefix}-${index + 1}`, kind, strength: 100,
  }));
}

function shipKinds(scenario: TacticalScenario, side: BattleSide): ShipKind[] {
  const count = side === 'attacker' ? scenario.attackerCount : scenario.defenderCount;
  const variation = side === 'attacker' ? scenario.attacker : scenario.defender + 1;
  return Array.from({ length: count }, (_, index) => shipLine[(index + variation) % shipLine.length]);
}

function landLine(scenario: TacticalScenario, side: BattleSide): LandLine {
  if (scenario.lines) return scenario.lines[side === 'attacker' ? 0 : 1];
  return scenario.category === 'siege' ? side === 'attacker' ? 'siege' : 'garrison' : 'host';
}

export function tacticalScenarioRoster(scenario: TacticalScenario, side: BattleSide): { kind: string; count: number }[] {
  const count = side === 'attacker' ? scenario.attackerCount : scenario.defenderCount;
  const defenses = scenario.category === 'siege' && side === 'defender';
  const reserve = defenses ? scenario.reserve ?? 0 : 0;
  const garrison = defenses ? garrisonCount : 0;
  const kinds = scenario.category === 'naval' ? shipKinds(scenario, side) : [
    ...formationKinds(count - reserve - garrison - 1, landLine(scenario, side), Number(side === 'defender')),
    ...formationKinds(garrison, 'garrison', 0), ...formationKinds(reserve, 'host', 0), 'guard',
  ];
  const totals = new Map<string, number>();
  for (const kind of kinds) totals.set(kind, (totals.get(kind) ?? 0) + 1);
  return Array.from(totals, ([kind, count]) => ({ kind, count }));
}

function armiesAround(center: Point, approach: Point, passable: (point: Point) => boolean, distance: number) {
  for (const axis of [approach, tangent(approach), scale(approach, -1), scale(tangent(approach), -1)]) {
    for (const offset of [distance, distance / 2, distance / 4]) {
      const positions = [add(center, scale(axis, -offset)), add(center, scale(axis, offset))] as const;
      if (positions.every(passable)) return positions;
    }
  }
}

export function createTacticalScenario(id: string, side?: BattleSide): RealmState | undefined {
  const scenario = tacticalScenarios.find((item) => item.id === id);
  if (!scenario) return;
  const { attacker, defender } = scenario;
  const playerSide = side ?? scenario.playerSide ?? 'attacker';
  const player = playerSide === 'attacker' ? attacker : defender;
  const state = initializeRealm({ player, opponents: [playerSide === 'attacker' ? defender : attacker] });
  state.armies = [];
  state.fleets = [];
  state.heroes = createHeroRoster([attacker, defender]);
  for (const city of state.cities) city.armyId = null;
  declareWar(state.diplomacy, attacker, defender);

  if (scenario.category === 'naval') {
    const positions = armiesAround(scenario.center, [1, 0], (point) => Number.isFinite(waterCost(point)), 3);
    if (!positions) return;
    const fleets = [attacker, defender].map((faction, index) => {
      const fleet = buildRealmFleet(state, faction, positions[index], shipKinds(scenario, index ? 'defender' : 'attacker')
        .map((kind, i) => ({ id: `scenario-ship-${index}-${i + 1}`, kind, condition: 100 })));
      fleet.movement = 120;
      return fleet;
    });
    const encounter = prepareNavalEncounter(id, fleets[0], fleets[1], () => true, { portId: scenario.portId, broadFormation: true });
    if (!encounter) return;
    const port = state.cities.find(({ id: cityId }) => cityId === scenario.portId);
    if (port) port.owner = defender;
    state.pending = { ...encounter, kind: 'naval', phase: 'manual', id, attackerFaction: attacker, defenderFaction: defender, canRetreat: [] };
  } else {
    const siege = scenario.category === 'siege' ? scenario : undefined;
    const crossing = scenario.category === 'bridge' ? bridges[scenario.crossing] : undefined;
    const city = siege && state.cities.find(({ id: cityId }) => cityId === siege.cityId);
    const center = city ? province(city.id).gate : crossing?.center ?? ('center' in scenario ? scenario.center : undefined);
    if (!center) return;
    const approach = crossing ? direction(crossing.centerline[0], crossing.centerline[1])
      : 'approach' in scenario ? scenario.approach ?? [1, 0] : [1, 0] as const;
    const positions = armiesAround(center, approach, (point) => Number.isFinite(landCost(point)), crossing ? 10 : 8);
    const attackPosition = positions?.[0] ?? (city ? center : undefined);
    const defendPosition = city ? center : positions?.[1];
    if (!attackPosition || !defendPosition) return;
    if (city && siege) {
      city.owner = defender;
      city.development = initialCityDevelopment(city.id);
      city.development.level = siege.level;
      city.development.districts = { ...city.development.districts, walls: siege.level >= 5 ? 3 : 2,
        barracks: 2, forge: 1, stables: 1, works: 1 };
      city.gate = Math.min(siege.gate, cityGateCapacity(city));
      city.garrison = troops('scenario-garrison', garrisonCount, 'garrison', 0);
    }
    const attackArmy = buildRealmArmy(state, attacker, attackPosition,
      troops('scenario-attacker', scenario.attackerCount - 1, landLine(scenario, 'attacker'), 0), null, true);
    const reserve = siege?.reserve ?? 0;
    const defendArmy = buildRealmArmy(state, defender, defendPosition,
      troops('scenario-defender', scenario.defenderCount - 1 - (city?.garrison.length ?? 0) - reserve, landLine(scenario, 'defender'), 1),
      city?.id ?? null, true);
    if (city) {
      city.armyId = defendArmy.id;
      city.siegeArmyId = attackArmy.id;
      attackArmy.siegeCityId = city.id;
      if (reserve) {
        const facing = planSettlement(city).facing;
        const relief = [tangent(facing), scale(tangent(facing), -1), scale(facing, -1), facing]
          .map((axis) => add(center, scale(axis, 28))).find((point) => Number.isFinite(landCost(point)));
        if (!relief) return;
        buildRealmArmy(state, defender, relief, troops('scenario-reserve', reserve, 'host', 0), null);
      }
    }
    const encounter = prepareRealmLandBattle(state, id, attackArmy, city ? 'assault' : 'field', defendArmy, city, true);
    if (!encounter) return;
    state.pending = { ...encounter, phase: 'manual' };
  }
  state.phase = 'interruption';
  return state;
}
