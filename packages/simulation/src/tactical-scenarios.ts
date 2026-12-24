import type { BattleWeather } from './battle-weather';
import { atlas, crossings, landCost, waterCost } from './atlas';
import type { Point } from './atlas';
import type { BattleSide, LandUnitKind } from './battle';
import { add, direction, scale, tangent } from './battle-navigation';
import type { LobArtilleryKind } from './battle-siege-weapons';
import { declareWar } from './diplomacy';
import { createHeroRoster } from './heroes';
import { prepareNavalEncounter } from './naval';
import type { ShipKind } from './naval';
import { cityGateCapacity, initialCityDevelopment } from './realm-development';
import { prepareRealmLandBattle, province } from './realm-land';
import type { RealmState, RealmUnit } from './realm-model';
import { buildRealmArmy, buildRealmFleet, initializeRealm } from './realm-turn';
import { planSettlement } from './settlement-plan';

type LandLine = 'host' | 'spears' | 'bows' | 'woodland' | 'horse' | 'siege' | 'siege-infantry' | 'garrison';
type Site =
  | { category: 'siege'; cityId: string; level: number; gate: number; reserve?: number }
  | { category: 'bridge'; crossing: number }
  | { category: 'ambush' | 'field'; center: Point; approach?: Point; fieldSearch?: 'flanks' }
  | { category: 'naval'; center: Point; approach?: Point; portId?: string };

export type TacticalScenario = Site & {
  id: string;
  title: string;
  weather: BattleWeather;
  description: string;
  attacker: number;
  defender: number;
  attackerCount: number;
  defenderCount: number;
  playerSide?: BattleSide;
  lines?: readonly [LandLine, LandLine];
  artillery?: readonly [attacker?: LobArtilleryKind, defender?: LobArtilleryKind];
};

export const tacticalScenarios: readonly TacticalScenario[] = [
  // Siege totals include relief armies. Only the opening guard is deployed within the walls.
  { id: 'willow-assault', weather: 'clear', category: 'siege', cityId: 'P03', level: 4, gate: 82, attacker: 1, defender: 4, attackerCount: 17, defenderCount: 12,
    title: 'Assault on Willow Ford', description: 'Engineers and rams approach the coastal market. Defenders have archers on the approaches and infantry in the courtyard.' },
  { id: 'palace-assault', weather: 'clear', category: 'siege', cityId: 'P11', level: 6, gate: 100, attacker: 2, defender: 3, attackerCount: 38, defenderCount: 30,
    lines: ['siege-infantry', 'garrison'], artillery: ['TREB'],
    title: 'The Last Gate of Crown Court', description: 'An assault force with ballistae advances on the imperial fortress. Beyond the outer gate lies the fight for the inner courtyard.' },
  { id: 'tin-defense', weather: 'rain', category: 'siege', cityId: 'P01', level: 5, gate: 68, reserve: 12, attacker: 5, defender: 1, attackerCount: 28, defenderCount: 23, playerSide: 'defender',
    title: 'Defense of Reed Court', description: 'The outer gate is damaged. Hold the courtyard until reinforcements arrive and coordinate a counterattack.' },
  { id: 'highwater-assault', weather: 'storm', category: 'siege', cityId: 'P13', level: 4, gate: 90, reserve: 8, attacker: 6, defender: 4, attackerCount: 24, defenderCount: 19, artillery: ['CAT'],
    title: 'Backwater Under Fire', description: 'The siege train has reached the harbor fortress. Choose an approach to the gate before enemy reserves arrive.' },
  { id: 'goldwater-defense', weather: 'clear', category: 'siege', cityId: 'P05', level: 5, gate: 56, reserve: 10, attacker: 3, defender: 2, attackerCount: 26, defenderCount: 20, playerSide: 'defender',
    title: 'Goldenreach Garrison', description: 'The gate is damaged. Protect your archers and hold the second line while relief approaches.' },
  { id: 'azure-assault', weather: 'drought', category: 'siege', cityId: 'P41', level: 4, gate: 100, reserve: 8, attacker: 8, defender: 15, attackerCount: 22, defenderCount: 18,
    title: 'Assault on Azure Port', description: 'Two Heron houses dispute the harbor. A ram approaches the gate as a fresh garrison army advances from the mainland.' },
  { id: 'willow-bridge', weather: 'clear', category: 'bridge', crossing: 0, attacker: 1, defender: 4, attackerCount: 12, defenderCount: 12, lines: ['host', 'spears'],
    title: 'At Willow Bridge', description: 'Spears line the far bank. Archers can cover the crossing before infantry reaches the bridge.' },
  { id: 'east-bridge', weather: 'frost', category: 'bridge', crossing: 1, attacker: 2, defender: 5, attackerCount: 15, defenderCount: 14, lines: ['bows', 'host'],
    title: 'Two Armies at Blue Oak Crossing', description: 'Carps advance under archer cover. Newts meet them on the opposite bank.' },
  { id: 'dam-bridge', weather: 'rain', category: 'bridge', crossing: 2, attacker: 3, defender: 4, attackerCount: 12, defenderCount: 15, playerSide: 'defender', lines: ['host', 'spears'],
    title: 'Hold the Plotinsk Bridge', description: 'Numbers count for little at the narrow crossing. Spear units hold the bank while engineers prepare obstacles.' },
  { id: 'rice-bridge', weather: 'mist', category: 'bridge', crossing: 3, attacker: 15, defender: 6, attackerCount: 13, defenderCount: 12, lines: ['horse', 'bows'],
    title: 'Rice Court Crossing', description: 'Cavalry must cross the river under fire. Cover the vanguard with archers or press forward in waves.' },
  { id: 'silver-ambush', weather: 'snow', category: 'ambush', center: [144, 84], approach: [0.8, -0.6], attacker: 7, defender: 13, attackerCount: 9, defenderCount: 10, playerSide: 'defender', lines: ['spears', 'woodland'],
    title: 'Ambush in Silverwood', description: 'A Reedfolk column reaches the forest. Rowanfolk archers lie hidden among the trees beside the road.' },
  { id: 'fir-ambush', weather: 'snow', category: 'ambush', center: [102, 254], approach: [0, 1], attacker: 14, defender: 5, attackerCount: 15, defenderCount: 14, lines: ['horse', 'spears'],
    title: 'The Black Fir Grove', description: 'Stillwater riders encounter spearmen in the forest. An open clearing allows a sweep around the enemy along the field edge.' },
  { id: 'cloud-ambush', weather: 'mist', category: 'ambush', center: [1013, 453], attacker: 4, defender: 23, attackerCount: 14, defenderCount: 13, playerSide: 'defender', lines: ['host', 'woodland'],
    title: 'Shadows at Cloud Cliff', description: 'Darkwater holds a wooded ridge. Its archers can scatter the advancing Herons while their column searches for a route.' },
  { id: 'wheat-ambush', weather: 'drought', category: 'ambush', center: [776, 552], attacker: 2, defender: 22, attackerCount: 14, defenderCount: 14, lines: ['host', 'woodland'],
    title: 'Shots Beyond the Wheat Field', description: 'A grove beside an open field conceals the Reedfolk. Scout before sending heavy infantry along the tree line.' },
  { id: 'sedge-valley', weather: 'rain', category: 'field', center: [261, 104], attacker: 1, defender: 3, attackerCount: 21, defenderCount: 25, lines: ['host', 'spears'],
    title: 'Battle for Osokin Road', description: 'Two infantry armies meet by the road. Beaver spearmen cover engineers on the open flank.' },
  { id: 'wolf-slope', weather: 'frost', category: 'field', center: [165, 374], approach: [0, 1], attacker: 18, defender: 6, attackerCount: 26, defenderCount: 23, lines: ['bows', 'host'],
    title: 'Clash in Wolf Ravine', description: 'Moonfolk archers face an equal force on uneven ground. Keep both flanks connected.' },
  { id: 'submontane-charge', weather: 'clear', category: 'field', center: [920, 361], approach: direction([0, 0], [1, 1]), attacker: 16, defender: 17, attackerCount: 24, defenderCount: 22, lines: ['horse', 'spears'],
    title: 'Cavalry at the Foothills', description: 'Brightscale has gathered a cavalry army. Barkbiters can stop it with spears if they cover their flanks in time.' },
  { id: 'white-braid', weather: 'clear', category: 'field', center: [861, 596], attacker: 4, defender: 19, attackerCount: 40, defenderCount: 40,
    lines: ['host', 'host'], artillery: ['CAT', 'TREB'], fieldSearch: 'flanks',
    title: 'Great Battle for White Spit', description: 'Forty units on each side. Distribute infantry, cavalry and artillery across the center and flanks.' },
  { id: 'imperial-meadow', weather: 'clear', category: 'field', center: [888, 564], approach: [0, -1], attacker: 11, defender: 12, attackerCount: 27, defenderCount: 29, lines: ['spears', 'horse'],
    title: 'Encounter on Crown Meadow', description: 'Woodwrights prepare a defense in the open meadow. Serpents seek a cavalry route along the field edge.' },
  { id: 'frontier-fight', weather: 'drought', category: 'field', center: [1083, 535], attacker: 20, defender: 24, attackerCount: 21, defenderCount: 21, playerSide: 'defender', lines: ['horse', 'bows'],
    title: 'Clash at the Far Boundary', description: 'Crimson riders press the edges of the formation. Shellfolk can delay them with missiles and a reserve counterattack.' },
  { id: 'cedar-strait', weather: 'clear', category: 'naval', center: [610, 415], attacker: 9, defender: 2, attackerCount: 8, defenderCount: 8,
    title: 'Sails off Cedar Island', description: 'Two flotillas meet in the strait. Swifts break toward the circle while barges hold the center.' },
  { id: 'fog-bay', weather: 'mist', category: 'naval', center: [714, 393], approach: direction([0, 0], [1, -1]), portId: 'P55',
    attacker: 6, defender: 4, attackerCount: 9, defenderCount: 9, playerSide: 'defender',
    title: 'Relief of Mist Bay', description: 'Otters try to seize the approaches to the pier. Intercept them with fast ships while the barges form up near shore.' },
  { id: 'azure-shoals', weather: 'rain', category: 'naval', center: [1073, 373], approach: [0, 1], portId: 'P41',
    attacker: 24, defender: 8, attackerCount: 9, defenderCount: 9,
    title: 'Azure Shoals', description: 'Shellfolk meet the Reapers\' fleet near coastal shoals. Deep channels suit heavy ships.' },
  { id: 'southern-convoy', weather: 'storm', category: 'naval', center: [1099, 714], approach: direction([0, 0], [1, 1]), portId: 'P58',
    attacker: 10, defender: 21, attackerCount: 16, defenderCount: 16, playerSide: 'defender',
    title: 'Convoy off South Spit', description: 'Alderfolk\'s heavy barges sail along the spit. Light ships must cover their approach to the battle circle.' },
];

const formations: Record<LandLine, readonly LandUnitKind[]> = {
  host: ['L', 'P', 'B', 'H', 'L', 'P', 'B', 'RS', 'RW', 'RB', 'ENG', 'BAL'],
  spears: ['P', 'P', 'B', 'H', 'L', 'P', 'B', 'ENG', 'M', 'RS', 'B', 'L'],
  bows: ['B', 'L', 'B', 'P', 'RB', 'H', 'B', 'RS', 'P', 'ENG', 'B', 'RW'],
  woodland: ['B', 'B', 'L', 'B', 'P', 'B', 'L', 'ENG', 'B', 'P', 'B', 'M'],
  horse: ['RS', 'P', 'RW', 'B', 'RB', 'RS', 'L', 'RW', 'RB', 'B', 'P', 'ENG'],
  siege: ['RAM', 'P', 'L', 'BAL', 'B', 'ENG', 'H', 'L', 'B', 'RS', 'P', 'B'],
  'siege-infantry': ['RAM', 'P', 'H', 'BAL', 'B', 'ENG', 'H', 'L', 'L', 'RS', 'P', 'B'],
  garrison: ['B', 'H', 'P', 'B', 'P', 'L', 'B', 'M', 'L', 'H', 'B', 'P'],
};
const shipLine: readonly ShipKind[] = ['swift', 'boat', 'barge', 'boat', 'swift', 'barge'];
const bridges = crossings.filter(({ kind }) => kind === 'bridge');
const garrisonCount = 6;

function formationKinds(count: number, line: LandLine, variation: number): LandUnitKind[] {
  const kinds = formations[line];
  return Array.from({ length: count }, (_, index) => kinds[(index + variation) % kinds.length]);
}

function troops(prefix: string, kinds: readonly LandUnitKind[]): RealmUnit[] {
  return kinds.map((kind, index) => ({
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

function landFormationKinds(scenario: TacticalScenario, side: BattleSide, count: number): LandUnitKind[] {
  const index = side === 'attacker' ? 0 : 1;
  const kinds = formationKinds(count, landLine(scenario, side), index);
  const artillery = scenario.artillery?.[index];
  const ballista = kinds.indexOf('BAL');
  if (artillery && ballista >= 0) kinds[ballista] = artillery;
  return kinds;
}

export function tacticalScenarioRoster(scenario: TacticalScenario, side: BattleSide): { kind: string; count: number }[] {
  const count = side === 'attacker' ? scenario.attackerCount : scenario.defenderCount;
  const defenses = scenario.category === 'siege' && side === 'defender';
  const reserve = defenses ? scenario.reserve ?? 0 : 0;
  const garrison = defenses ? garrisonCount : 0;
  const kinds = scenario.category === 'naval' ? shipKinds(scenario, side) : [
    ...landFormationKinds(scenario, side, count - reserve - garrison - 1),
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

export function tacticalScenarioWeather(id: string): BattleWeather {
  return tacticalScenarios.find(scenario => scenario.id === id)?.weather ?? 'clear';
}

export function createTacticalScenario(id: string, side?: BattleSide, weather: BattleWeather | 'auto' = 'auto'): RealmState | undefined {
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
    const positions = armiesAround(scenario.center, scenario.approach ?? [1, 0], (point) => Number.isFinite(waterCost(point)), 3);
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
      city.garrison = troops('scenario-garrison', formationKinds(garrisonCount, 'garrison', 0));
    }
    const attackArmy = buildRealmArmy(state, attacker, attackPosition,
      troops('scenario-attacker', landFormationKinds(scenario, 'attacker', scenario.attackerCount - 1)), null, true);
    const reserve = siege?.reserve ?? 0;
    const defendArmy = buildRealmArmy(state, defender, defendPosition,
      troops('scenario-defender', landFormationKinds(scenario, 'defender', scenario.defenderCount - 1 - (city?.garrison.length ?? 0) - reserve)),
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
        buildRealmArmy(state, defender, relief, troops('scenario-reserve', formationKinds(reserve, 'host', 0)), null);
      }
    }
    const encounter = prepareRealmLandBattle(state, id, attackArmy, city ? 'assault' : 'field', defendArmy, city, {
      broadRanks: true, ambush: scenario.category === 'ambush', weather: weather === 'auto' ? scenario.weather : weather,
    });
    if (!encounter) return;
    if (scenario.category === 'field' && scenario.fieldSearch) encounter.battle.fieldSearch = scenario.fieldSearch;
    state.pending = { ...encounter, phase: 'manual' };
  }
  const spec = state.pending.kind === 'naval' ? state.pending.spec : state.pending.battle;
  spec.weather = weather === 'auto' ? scenario.weather : weather;
  state.phase = 'interruption';
  return state;
}
