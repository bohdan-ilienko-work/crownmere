import {
  atlas, battleWindow, cityCourtyard, crossings, findLandRoute, landCost, limitRoute,
  tacticalToWorld, terrainBlocksSight, willowBridge, worldToTactical,
} from "./atlas";
import type { Point } from "./atlas";
import { createBattle } from "./battle";
import type { BattleSpec, BattleState, BattleTerrain, BattleUnitSpec } from "./battle";
import { realmRecruitOptions } from "./realm-model";

type TurnUnit = Pick<BattleUnitSpec, "id" | "kind" | "strength">;
type Route = NonNullable<ReturnType<typeof findLandRoute>>;
export type Field = ReturnType<typeof battleWindow>;

const HOME = "P01";
const HAMLET = "P02";
export const WILLOW_TOWN = "P03";
const CONTACT_COST = 10;
const MAX_MOVEMENT = 100;
const willowApproachFormation = [[60, -8], [60, 8], [78, 0], [92, 0]] as const;
export const recruitOptions = {
  L: { gold: 55, reserves: 12, name: "Light swordsmen" },
  P: { gold: 65, reserves: 12, name: "Spearmen" },
} as const;
const cityIncome = {
  capital: [55, 8],
  settlement: [25, 16],
  marketTown: [55, 4],
  hamlet: [15, 22],
} as const;

export const homeCity = atlas.provinces.find(({ id }) => id === HOME)!;
export const willowTown = atlas.provinces.find(({ id }) => id === WILLOW_TOWN)!;
export const bridgePoint: Point = willowBridge;
const willowSpan = crossings.find(({ center }) => center === bridgePoint)!.centerline;

export interface Encounter {
  type: "bridge" | "assault";
  place: Point;
  fallback: Point;
  field: Field;
  spec: BattleSpec;
}

export interface EncounterReport {
  id: string;
  type: Encounter["type"];
  won: boolean;
  reason: NonNullable<BattleState["result"]>["reason"] | "withdrawal";
  ticks: number;
  units: Array<TurnUnit & { before: number; remaining: number }>;
  defendersBefore: number;
  defendersRemaining: number;
  gate: number;
}

export interface Campaign {
  round: number;
  gold: number;
  reserves: number;
  cities: string[];
  units: TurnUnit[];
  position: Point;
  movement: number;
  bridgeHeld: boolean;
  willowGate: number;
  willowGuard: number;
  ordersUsed: string[];
  nextUnit: number;
  nextEncounter: number;
  encounter: Encounter | null;
  report: EncounterReport | null;
  applied: string[];
  journal: string[];
}

export interface MarchPlan {
  target: Point;
  route: Route;
  stop: Point;
  movement: number;
  encounter: Encounter["type"] | null;
  explanation?: string;
}

export function startCampaign(): Campaign {
  return {
    round: 1, gold: 338, reserves: 79, cities: [HOME, HAMLET],
    units: [
      { id: "g1", kind: "L", strength: 100 }, { id: "g2", kind: "L", strength: 100 },
      { id: "g3", kind: "P", strength: 100 }, { id: "g4", kind: "B", strength: 100 },
    ],
    position: homeCity.gate, movement: MAX_MOVEMENT, bridgeHeld: false,
    willowGate: 100, willowGuard: 100, ordersUsed: [], nextUnit: 5, nextEncounter: 1,
    encounter: null, report: null, applied: [],
    journal: ["Gulka and four units wait at the gates of Silt Court."],
  };
}

function add(a: Point, b: Point, scale = 1): Point {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale];
}
function distance(a: Point, b: Point) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
function lastOutside(points: readonly Point[], center: Point, radius: number): Point | undefined {
  for (let index = points.length - 1; index >= 0; index--) {
    if (distance(points[index], center) >= radius) return points[index];
  }
}
function direction(a: Point, b: Point): Point {
  const size = distance(a, b);
  return size ? [(b[0] - a[0]) / size, (b[1] - a[1]) / size] : [1, 0];
}

function routeNear(route: Route, point: Point, radius: number) {
  return route.points.some((start, index, points) => {
    const end = points[index + 1];
    if (!end) return distance(start, point) <= radius;
    const length = distance(start, end);
    if (!length) return distance(start, point) <= radius;
    const axis = direction(start, end);
    const projection = (point[0] - start[0]) * axis[0] + (point[1] - start[1]) * axis[1];
    return distance(add(start, axis, Math.max(0, Math.min(length, projection))), point) <= radius;
  });
}

export function planMarch(campaign: Campaign, target: Point): MarchPlan | null {
  if (campaign.encounter || campaign.report || !campaign.units.length || campaign.movement <= 0) return null;
  if (distance(campaign.position, target) < 0.1) return null;
  let route = findLandRoute(campaign.position, target);
  if (!route) return null;

  let encounter: MarchPlan["encounter"] = null;
  if (!campaign.bridgeHeld && routeNear(route, bridgePoint, 1.8)) {
    const approach = findLandRoute(campaign.position, bridgePoint);
    if (approach) {
      route = approach;
      encounter = "bridge";
    }
  } else if (!campaign.cities.includes(WILLOW_TOWN) && distance(target, willowTown.gate) <= 1) {
    encounter = "assault";
  }

  if (encounter && route.cost + CONTACT_COST > campaign.movement + 0.001) {
    const shortened = limitRoute(route, Math.min(campaign.movement, Math.max(0, route.cost - 8)));
    const movement = Math.max(0, campaign.movement - shortened.cost);
    return {
      target, route: shortened, stop: shortened.points.at(-1) ?? campaign.position, movement, encounter: null,
      explanation: "Keep 10 MP in reserve for the encounter. The army will halt on the approach.",
    };
  }
  const clipped = limitRoute(route, campaign.movement);
  return {
    target, route: clipped, stop: clipped.points.at(-1) ?? campaign.position,
    movement: Math.max(0, campaign.movement - clipped.cost - (encounter ? CONTACT_COST : 0)),
    encounter,
    explanation: clipped.cost < route.cost - 0.001 ? "There are enough movement points to reach the marked stop." : undefined,
  };
}

export function terrainFor(encounter: Encounter): BattleTerrain {
  return {
    blocksSight: (from, to) => terrainBlocksSight(tacticalToWorld(from, encounter.field), tacticalToWorld(to, encounter.field)),
    costAt: (point) => landCost(tacticalToWorld(point, encounter.field), {
      window: encounter.field,
      cityId: encounter.type === "assault" ? WILLOW_TOWN : undefined,
      gateOpen: encounter.type === "assault",
    }),
  };
}

function prepareEncounter(campaign: Campaign, type: Encounter["type"], route: Route): Encounter {
  const isAssault = type === "assault";
  const place = isAssault ? willowTown.gate : bridgePoint;
  const field = battleWindow(place);
  const [foot, far] = willowSpan;
  const court = cityCourtyard(willowTown);
  const courtAxis = direction(place, [(court[2][0] + court[3][0]) / 2, (court[2][1] + court[3][1]) / 2]);
  const from = lastOutside(route.points, place, 8) ?? campaign.position;
  const bridgeAxis = direction(foot, far);
  const approach = isAssault ? courtAxis : distance(from, foot) <= distance(from, far) ? bridgeAxis : add([0, 0], bridgeAxis, -1);
  const across: Point = [-approach[1], approach[0]];
  const meet = worldToTactical(place, field);
  const fallback = lastOutside(route.points, place, 24) ??
    add(place, approach, -24);
  const gate = isAssault ? {
    position: meet, courtyard: add(meet, approach, 32),
    strength: campaign.willowGate, wallWidth: 44, depth: 36, openingWidth: 8,
  } : undefined;
  const encounter: Encounter = {
    type, place, fallback, field,
    spec: {
      id: `willow-${campaign.nextEncounter}`,
      kind: isAssault ? "assault" : "field",
      size: [field.size[0] * 4, field.size[1] * 4],
      units: [], approach, meeting: meet, gate, tacticalRules: "paced",
    },
  };
  const terrain = terrainFor(encounter);

  const placeUnit = (unit: TurnUnit, index: number, attack: boolean): BattleUnitSpec => {
    const side = attack ? "attacker" : "defender";
    const column = index % 4;
    const file = Math.floor(index / 4);
    const directionSign = attack ? -1 : 1;
    const bridgeApproach = !isAssault && attack ? willowApproachFormation[column] : undefined;
    const depth = bridgeApproach ? bridgeApproach[0] + file * 48
      : isAssault && !attack ? 31 : (isAssault ? 37 : 64) + file * 17;
    const base = add(meet, approach, depth * directionSign);
    const offset = bridgeApproach?.[1] ?? (column - 1.5) * 15;
    let position: Point = add(base, across, isAssault && !attack ? 0 : offset);
    for (let ring = 1; ring <= 8 && !Number.isFinite(terrain.costAt(position)); ring++) {
      const along = add(base, approach, ring * 6 * directionSign);
      const candidates = [offset, offset + ring * 4, offset - ring * 4, 0].map((x) => add(along, across, x));
      position = candidates.find((candidate) => Number.isFinite(terrain.costAt(candidate))) ?? position;
    }
    return { ...unit, side, position, facing: add([0, 0], approach, attack ? 1 : -1) };
  };
  encounter.spec.units = campaign.units.map((unit, index) => placeUnit(unit, index, true));
  const guard: TurnUnit[] = isAssault
    ? [{ id: "willow-guard", kind: "P", strength: campaign.willowGuard }]
    : [{ id: "carp-l", kind: "L", strength: 100 }, { id: "carp-p", kind: "P", strength: 100 }];
  encounter.spec.units.push(...guard.filter(({ strength }) => strength > 0).map((unit, index) => placeUnit(unit, index, false)));
  return encounter;
}

export function march(campaign: Campaign, target: Point): Campaign {
  const plan = planMarch(campaign, target);
  if (!plan || plan.route.cost <= 0) return campaign;
  const encounter = plan.encounter ? prepareEncounter(campaign, plan.encounter, plan.route) : null;
  const notice = encounter?.type === "bridge" ? "A Carp patrol has blocked Willow Bridge."
    : encounter?.type === "assault" ? "Gulka has reached the gates of Willow Ford."
    : "The army has completed its march.";
  return {
    ...campaign, position: plan.stop, movement: plan.movement, encounter,
    nextEncounter: campaign.nextEncounter + Number(Boolean(encounter)),
    journal: [notice, ...campaign.journal].slice(0, 20),
  };
}

export function createEncounterBattle(encounter: Encounter) {
  return createBattle(encounter.spec);
}

export function applyBattle(campaign: Campaign, battle: BattleState, withdrawn = false): Campaign {
  const encounter = campaign.encounter;
  if (!encounter || battle.id !== encounter.spec.id || campaign.applied.includes(battle.id)) return campaign;
  if (!battle.result && !withdrawn) return campaign;
  const won = !withdrawn && battle.result?.winner === "attacker";
  const units = campaign.units.map((unit) => ({
    ...unit,
    before: unit.strength,
    remaining: battle.result?.units[unit.id] ?? battle.units.find(({ id }) => id === unit.id)?.strength ?? 0,
  }));
  const defenders = encounter.spec.units.filter(({ side }) => side === "defender");
  const remaining = (id: string) => battle.result?.units[id] ?? battle.units.find((unit) => unit.id === id)?.strength ?? 0;
  const siege = encounter.type === "assault";
  const captured = siege && won;
  const report: EncounterReport = {
    id: battle.id, type: encounter.type, ticks: battle.tick, won, units,
    defendersBefore: defenders.reduce((sum, unit) => sum + unit.strength, 0),
    defendersRemaining: defenders.reduce((sum, unit) => sum + remaining(unit.id), 0),
    reason: withdrawn ? "withdrawal" : battle.result!.reason,
    gate: battle.gateStrength ?? campaign.willowGate,
  };
  const position = won ? encounter.place
    : Number.isFinite(landCost(encounter.fallback)) ? encounter.fallback : homeCity.gate;
  const note = captured ? "The Toad banner flies above Willow Ford."
    : won ? "The patrol has been defeated. Willow Bridge is open."
    : "Gulka's army has retreated with losses.";
  return {
    ...campaign, report, position, encounter: null, movement: 0,
    units: units.filter(({ remaining }) => remaining > 0).map(({ id, kind, remaining }) => ({ id, kind, strength: remaining })),
    cities: captured ? [...campaign.cities, WILLOW_TOWN] : campaign.cities,
    bridgeHeld: campaign.bridgeHeld || (!siege && won),
    willowGate: siege ? report.gate : campaign.willowGate,
    willowGuard: captured ? 50 : siege ? remaining("willow-guard") : campaign.willowGuard,
    applied: [...campaign.applied, battle.id],
    journal: [note, ...campaign.journal].slice(0, 20),
  };
}

export function turnIncome(campaign: Campaign) {
  const totals = atlas.provinces.filter(({ id }) => campaign.cities.includes(id)).reduce((sum, city) => {
    const [gold, reserves] = cityIncome[city.type as keyof typeof cityIncome] ?? [0, 0];
    sum.gold += gold;
    sum.reserves += reserves;
    if (city.type === "capital") sum.trade += 25;
    return sum;
  }, { gold: 0, reserves: 0, trade: 0 });
  const maintenance = 8 + campaign.units.reduce((sum, unit) => sum + realmRecruitOptions[unit.kind].upkeep, 0);
  return { ...totals, maintenance, net: totals.gold + totals.trade - maintenance };
}

export function endTurn(campaign: Campaign): Campaign {
  if (campaign.encounter || campaign.report) return campaign;
  const income = turnIncome(campaign);
  return {
    ...campaign, round: campaign.round + 1,
    gold: Math.max(0, campaign.gold + income.net), reserves: campaign.reserves + income.reserves,
    movement: MAX_MOVEMENT, ordersUsed: [],
    willowGate: Math.min(100, campaign.willowGate + 25),
    willowGuard: Math.min(100, campaign.willowGuard + 25),
    journal: [`Round ${campaign.round + 1}. Treasury ${income.net >= 0 ? "+" : ""}${income.net}, reserves +${income.reserves}.`, ...campaign.journal].slice(0, 20),
  };
}

export function recruitProblem(campaign: Campaign, cityId: string, kind: keyof typeof recruitOptions): string | null {
  const city = atlas.provinces.find(({ id }) => id === cityId);
  if (!city || !campaign.cities.includes(cityId)) return "The town does not belong to the Toads.";
  if (campaign.encounter || campaign.report) return "Resolve the encounter first.";
  if (campaign.units.length > 0 && distance(campaign.position, city.gate) > 0.1) return "Gulka must be at the gates.";
  if (campaign.ordersUsed.includes(cityId)) return "The order has already been used this round.";
  if (campaign.units.length >= (city.type === "capital" ? 6 : 7)) return "There is no more room at the gates.";
  const price = recruitOptions[kind];
  if (campaign.gold < price.gold || campaign.reserves < price.reserves) return "Insufficient gold or reserves.";
  return null;
}

export function recruit(campaign: Campaign, cityId: string, kind: keyof typeof recruitOptions): Campaign {
  if (recruitProblem(campaign, cityId, kind)) return campaign;
  const city = atlas.provinces.find(({ id }) => id === cityId)!;
  const price = recruitOptions[kind];
  return {
    ...campaign, position: city.gate, gold: campaign.gold - price.gold, reserves: campaign.reserves - price.reserves,
    units: [...campaign.units, { id: `g${campaign.nextUnit}`, kind, strength: 100 }],
    ordersUsed: [...campaign.ordersUsed, cityId], nextUnit: campaign.nextUnit + 1, movement: 0,
    journal: [`${city.name} accepted ${price.name.toLowerCase()}.`, ...campaign.journal].slice(0, 20),
  };
}
