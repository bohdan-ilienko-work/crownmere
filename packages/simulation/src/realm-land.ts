import { atlas, battleWindow, cityCourtyard, crossings, findLandRoute, findTerrainRoute, landCost, limitRoute, provinceAt, tacticalToWorld, worldToTactical } from './atlas';
import type { LandRoute, Point, Province } from './atlas';
import { BATTLE_COMMANDER_GUARD, BATTLE_TICK_MS, createBattle, landUnitCanFight, landUnitIsCavalry, LAND_UNITS } from './battle';
import type { BattleAITemperament, BattleReinforcement, BattleSpec, BattleTerrain, BattleUnitSpec } from './battle';
import { battleDeploymentZone, deploymentZoneFits } from './battle-deployment';
import { BATTLE_FRONT_GATE, battleReachability, crossesWall, dot, insideBattleCourt, subtract } from './battle-navigation';
import { footprintFits, nearbyBattlePoints } from './battle-placement';
import { canEnterLand, diplomaticStatus, getDiplomaticPair, treatyPartner } from './diplomacy';
import { factionTraditionBonus } from './faction-traditions';
import { heroBattleEffects, heroForGroup } from './heroes';
import { battlefieldDrill } from './realm-drill';
import { realmArmySupport } from './realm-agents';
import { cityFortification } from './realm-development';
import { realmRulerProfile } from './realm-dynasty';
import { realmCitiesIntel } from './realm-intel';
import type { RealmCityIntel } from './realm-intel';
import { realmArmyOnLand } from './realm-model';
import type { RealmArmy, RealmCity, RealmLandEncounter, RealmMarchPlan, RealmState, RealmUnit } from './realm-model';
import { realmCityDamage } from './realm-tax';
import { wallSegmentDistance } from './settlement-fortifications';
import { planSettlement, tacticalSettlementTerrain } from './settlement-plan';
import { planTacticalCamp, tacticalCampContains, whiteBraidCampCity } from './tactical-camp';

export { refreshRealmSight, realmVisibleTo } from './realm-intel';

export const CONTACT_RANGE = 8;
export const CONTACT_COST = 10;
const EPSILON = 1e-6;
const geography = new Map(atlas.provinces.map((province) => [province.id, province]));

export function province(id: string): Province {
  const city = geography.get(id);
  if (!city) throw new RangeError(`Unknown province ${id}`);
  return city;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function pointAlong(a: Point, b: Point, fraction: number): Point {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

function add(point: Point, axis: Point, scale: number): Point {
  return [point[0] + axis[0] * scale, point[1] + axis[1] * scale];
}

function direction(a: Point, b: Point): Point {
  const length = distance(a, b);
  return length ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : [1, 0];
}

export function realmFaction(state: RealmState, id: number | null) {
  return state.factions.find((faction) => faction.id === id);
}

export function cityCount(state: RealmState, faction: number): number {
  return state.cities.filter(({ owner }) => owner === faction).length;
}

export function atWar(state: RealmState, a: number, b: number | null): boolean {
  return b === null || (a !== b && diplomaticStatus(state.diplomacy, a, b) === 'war');
}

export function realmCanEnter(state: RealmState, faction: number, point: Point, known?: Record<string, RealmCityIntel>): boolean {
  if (!Number.isFinite(landCost(point))) return false;
  const territory = provinceAt(point);
  const owner = territory && known ? known[territory.id]?.owner : state.cities.find(({ id }) => id === territory?.id)?.owner;
  return canEnterLand(state.diplomacy, faction, owner ?? null);
}

const strategicRoutes = new Map<string, LandRoute | null>();

function rememberRoute(start: Point, target: Point, closed: ReadonlySet<string>, find: () => LandRoute | null): LandRoute | null {
  const key = `${start[0]},${start[1]}:${target[0]},${target[1]}:${[...closed].sort().join(',')}`;
  const known = strategicRoutes.get(key);
  if (known !== undefined) return known;
  const route = find();
  if (strategicRoutes.size >= 256) strategicRoutes.delete(strategicRoutes.keys().next().value!);
  strategicRoutes.set(key, route);
  return route;
}

const openTerrain = new Set<string>();
const terrainRoute = (start: Point, target: Point) => rememberRoute(start, target, openTerrain, () => findLandRoute(start, target));

export function authorizedRealmRoute(state: RealmState, faction: number, start: Point, target: Point, passage?: number, known?: Record<string, RealmCityIntel>): LandRoute | null {
  const territories = known ? Object.entries(known).map(([id, { owner }]) => ({ id, owner })) : state.cities;
  const closed = new Set(territories.filter(({ owner }) => owner !== undefined && owner !== passage && !canEnterLand(state.diplomacy, faction, owner)).map(({ id }) => id));
  if (!closed.size) return terrainRoute(start, target);
  return rememberRoute(start, target, closed, () => {
    const memo = new Map<string, number>();
    const costAt = (point: Point) => {
      const key = `${point[0]},${point[1]}`;
      const cached = memo.get(key);
      if (cached !== undefined) return cached;
      const base = landCost(point);
      const region = Number.isFinite(base) ? provinceAt(point)?.id : undefined;
      const cost = region && closed.has(region) ? Infinity : base;
      memo.set(key, cost);
      return cost;
    };
    return findTerrainRoute(start, target, { costAt, minCost: 0.7 });
  });
}

export function directLegal(a: Point, b: Point, pass: (point: Point) => boolean, interval = 0.4): boolean {
  const steps = Math.max(1, Math.ceil(distance(a, b) / interval));
  for (let i = 0; i <= steps; i++) if (!pass(pointAlong(a, b, i / steps))) return false;
  return true;
}

interface Contact {
  kind: 'army' | 'city';
  id: string;
  center: Point;
}

function legalContacts(state: RealmState, faction: number, perspective = false, known?: Record<string, RealmCityIntel>): Contact[] {
  const territories = known ? Object.entries(known).map(([id, { owner }]) => ({ id, owner })) : state.cities;
  return [
    ...state.armies.filter((army) => realmArmyOnLand(army) && !army.cityId && atWar(state, faction, army.faction) && (!perspective
      || state.seen[faction]?.some((item) => item.id === army.id && item.visible)))
      .map((army) => ({ kind: 'army' as const, id: army.id, center: army.position })),
    ...territories.filter(({ owner }) => owner !== undefined && owner !== faction && atWar(state, faction, owner))
      .map((city) => ({ kind: 'city' as const, id: city.id, center: province(city.id).gate })),
  ];
}

export function realmArmyInContact(state: RealmState, army: RealmArmy, visibleOnly = false): boolean {
  const known = visibleOnly ? realmCitiesIntel(state, army.faction) : undefined;
  return realmArmyOnLand(army) && legalContacts(state, army.faction, visibleOnly, known).some(({ center }) => distance(army.position, center) <= CONTACT_RANGE + EPSILON
    && directLegal(army.position, center, (point) => Number.isFinite(landCost(point))));
}

function entryFraction(start: Point, end: Point, center: Point): number | undefined {
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const mx = start[0] - center[0];
  const mz = start[1] - center[1];
  const a = dx * dx + dz * dz;
  const b = mx * dx + mz * dz;
  const c = mx * mx + mz * mz - CONTACT_RANGE ** 2;
  if (c <= EPSILON) return b < -EPSILON ? 0 : undefined;
  const discriminant = b * b - a * c;
  if (discriminant < 0 || !a) return undefined;
  const t = (-b - Math.sqrt(discriminant)) / a;
  return t >= 0 && t <= 1 ? t : undefined;
}

function legalPrefix(state: RealmState, army: RealmArmy, route: LandRoute, visibleOnly: boolean, known?: Record<string, RealmCityIntel>, stopAtContact = true) {
  let used = 0;
  const contacts = stopAtContact ? legalContacts(state, army.faction, visibleOnly, known) : [];
  for (let i = 0; i < route.segmentCosts.length; i++) {
    const start = route.points[i];
    const end = route.points[i + 1];
    const steps = Math.max(1, Math.ceil(distance(start, end) / 0.4));
    let fraction = 1;
    let stop: RealmMarchPlan['contact'] = null;
    let explanation: string | undefined;
    let deniedOwner: number | undefined;
    for (let j = 1; j <= steps; j++) {
      const sample = pointAlong(start, end, j / steps);
      if (!realmCanEnter(state, army.faction, sample, known)) {
        const area = provinceAt(sample)?.id;
        const owner = area && (known ? known[area]?.owner : state.cities.find(({ id }) => id === area)?.owner);
        if (typeof owner === 'number' && !canEnterLand(state.diplomacy, army.faction, owner)) deniedOwner = owner;
        let legal = (j - 1) / steps;
        let denied = j / steps;
        for (let refinement = 0; refinement < 9; refinement++) {
          const mid = (legal + denied) / 2;
          if (realmCanEnter(state, army.faction, pointAlong(start, end, mid), known)) legal = mid;
          else denied = mid;
        }
        fraction = legal;
        explanation = 'Дальше начинается земля без права прохода.';
        break;
      }
    }
    for (const contact of contacts) {
      const entry = entryFraction(start, end, contact.center);
      if (entry === undefined || entry > fraction || !directLegal(pointAlong(start, end, entry), contact.center,
        (point) => Number.isFinite(landCost(point)))) continue;
      fraction = entry;
      stop = { kind: contact.kind, id: contact.id };
      explanation = undefined;
      deniedOwner = undefined;
    }
    if (fraction < 1 || stop) return { cost: used + route.segmentCosts[i] * fraction, contact: stop, explanation, deniedOwner };
    used += route.segmentCosts[i];
  }
  return { cost: route.cost, contact: null, explanation: undefined, deniedOwner: undefined };
}

export function planRealmMarchJourney(state: RealmState, army: RealmArmy, target: Point, visibleOnly: boolean) {
  if (!realmArmyOnLand(army) || distance(army.position, target) < EPSILON) return null;
  if (state.cities.some(({ id, siegeArmyId }) => id === army.cityId && siegeArmyId)) return null;
  let route = terrainRoute(army.position, target);
  if (!route) return null;
  const known = visibleOnly ? realmCitiesIntel(state, army.faction) : undefined;
  let prefix = legalPrefix(state, army, route, visibleOnly, known, false);
  if (prefix.explanation && realmCanEnter(state, army.faction, target, known)) {
    const alternative = authorizedRealmRoute(state, army.faction, army.position, target, undefined, known);
    if (alternative) {
      const rerouted = legalPrefix(state, army, alternative, visibleOnly, known, false);
      if (!rerouted.explanation) {
        route = alternative;
        prefix = rerouted;
      }
    }
  }
  return { target, route: limitRoute(route, prefix.cost), ...(prefix.explanation ? { reason: prefix.explanation } : {}), deniedOwner: prefix.deniedOwner };
}

export function realmLandRouteContact(state: RealmState, army: RealmArmy, route: LandRoute, visibleOnly: boolean) {
  const known = visibleOnly ? realmCitiesIntel(state, army.faction) : undefined;
  return legalPrefix(state, army, route, visibleOnly, known);
}

export function clipRealmLandMarch(state: RealmState, army: RealmArmy, journey: { target: Point; route: LandRoute; reason?: string },
  visibleOnly: boolean): RealmMarchPlan {
  const { target, route } = journey;
  const prefix = realmLandRouteContact(state, army, route, visibleOnly);
  const clipped = limitRoute(route, Math.min(army.movement, prefix.cost));
  const march = clipped === route ? { ...route, points: [...route.points], segmentCosts: [...route.segmentCosts] } : clipped;
  return {
    target, route: march, stop: march.points.at(-1) ?? army.position, movement: Math.max(0, army.movement - march.cost),
    contact: prefix.cost <= army.movement + EPSILON ? prefix.contact : null,
    explanation: prefix.cost > army.movement + EPSILON ? 'Очков пути хватит до отмеченной остановки.' : prefix.explanation ?? (!prefix.contact ? journey.reason : undefined),
  };
}

export function planRealmMarch(state: RealmState, armyId: string, target: Point, visibleOnly = true): RealmMarchPlan | null {
  const army = state.armies.find(({ id }) => id === armyId);
  if (!army || army.faction !== state.turn || army.movement <= 0) return null;
  const journey = planRealmMarchJourney(state, army, target, visibleOnly);
  return journey && clipRealmLandMarch(state, army, journey, visibleOnly);
}

export function landRetreatOptions(state: RealmState, army: RealmArmy, opponent: Point, ignoredId?: string, fallback?: Point): Point[] {
  const axis = distance(opponent, army.position) > EPSILON ? direction(opponent, army.position) : fallback ?? [1, 0];
  const base = Math.atan2(axis[1], axis[0]);
  const contacts = legalContacts(state, army.faction).filter(({ id }) => id !== ignoredId);
  const result: Point[] = [];
  for (const angle of [0, ...Array.from({ length: 60 }, (_, i) => [i + 1, -i - 1]).flat()]) {
    const phi = base + angle * Math.PI / 180;
    const end = add(army.position, [Math.cos(phi), Math.sin(phi)], 24);
    if (!directLegal(army.position, end, (point) => realmCanEnter(state, army.faction, point))) continue;
    if (state.armies.some((other) => realmArmyOnLand(other) && other.id !== army.id && distance(end, other.position) < 1)
      || state.cities.some((city) => distance(end, province(city.id).gate) < 1)) continue;
    const denied = contacts.some(({ center }) => {
      const startDistance = distance(army.position, center);
      if (startDistance <= CONTACT_RANGE) return distance(end, center) <= CONTACT_RANGE
        || distance(pointAlong(army.position, end, 0.001), center) < startDistance;
      return entryFraction(army.position, end, center) !== undefined;
    });
    if (!denied) result.push(end);
  }
  return result;
}

export function realmBattleTerrain(encounter: Pick<RealmLandEncounter, 'field' | 'cityId' | 'mode' | 'battle'>): BattleTerrain {
  const assault = encounter.mode === 'assault';
  return tacticalSettlementTerrain(encounter.field, {
    cityId: assault ? encounter.cityId : undefined, gateOpen: assault, settlement: encounter.battle.settlement,
    naturalRelief: encounter.battle.naturalRelief, fieldCamp: encounter.battle.fieldCamp,
  });
}

function fallbackDeploymentPoint(encounter: RealmLandEncounter, deployed: BattleUnitSpec[], attacker: boolean, legal: (point: Point) => boolean,
  connected?: (point: Point) => boolean, deployClear?: (point: Point) => boolean): Point | undefined {
  const { battle, field } = encounter;
  const { gate, approach } = battle;
  const meeting = battle.meeting!;
  const inside = Boolean(gate && !attacker);
  const from = inside ? gate!.courtyard : worldToTactical(attacker ? encounter.attackerPosition : encounter.defenderPosition, field);
  const polygon = !!battle.siege?.walls?.length;
  const sign = attacker ? -1 : 1;
  const radiusLimit = inside ? (polygon ? Math.max(gate!.wallWidth ?? 44, gate!.depth ?? 36) : 20) : 100;
  for (let radius = 0; radius <= radiusLimit; radius += 4) {
    for (let bearing = 0; bearing < (radius ? 360 : 1); bearing += 15) {
      const angle = bearing * Math.PI / 180;
      const point = add(from, [Math.cos(angle), Math.sin(angle)], radius);
      const relative: Point = [point[0] - meeting[0], point[1] - meeting[1]];
      const depth = relative[0] * approach[0] + relative[1] * approach[1];
      const lateral = relative[0] * -approach[1] + relative[1] * approach[0];
      if (depth * sign < 5 || (inside && !polygon && (depth > (gate?.depth ?? 36) - 3 || Math.abs(lateral) > (gate?.wallWidth ?? 44) / 2 - 3))) continue;
      if (deployClear?.(point) === false || deployed.some(({ position }) => distance(position, point) < 7) || !footprintFits(point, 2, legal)) continue;
      if (!polygon && !directLegal(from, point, (sample) => distance(sample, from) < 0.01 || legal(sample), 1.25)) continue;
      if (connected && !connected(point)) continue;
      return point;
    }
  }
}

interface CampBattleRanks {
  columns: number;
  interval: number;
  lateral: number;
  firstLine: number;
  rowStep: number;
  direction: number;
  minimum: number;
}

function campBattleRanks(encounter: RealmLandEncounter, attackers: number, defenders: number,
  broadRanks: boolean): readonly [CampBattleRanks, CampBattleRanks] | undefined {
  if (encounter.mode !== 'field' || encounter.battle.fieldCamp !== 'populated') return;
  const { field, battle } = encounter;
  const camp = planTacticalCamp(field, whiteBraidCampCity, 'populated');
  if (!camp || !battle.meeting) return;
  const meeting = battle.meeting;
  const [east, south] = battle.approach;
  const depth = (point: Point) => (point[0] - meeting[0]) * east + (point[1] - meeting[1]) * south;
  const center = worldToTactical(camp.center, field);
  const across = (center[1] - meeting[1]) * east - (center[0] - meeting[0]) * south;
  const campDepth = depth(center);
  // Use the camp only when it is on one army's side, near the actual point of contact.
  if (Math.abs(campDepth) < 24 || Math.hypot(campDepth, across) > 160) return;
  const forward = campDepth < 0 ? 1 : -1;
  const columns = broadRanks ? 12 : 5;
  const step = 13;
  const minimum = 17 + Math.max(...camp.outline.map((point) => forward * depth(worldToTactical(point, field))));
  const files = Math.floor((forward === 1 ? attackers : defenders) / columns);
  const first = minimum + files * step;
  const lateral = Math.max(-34, Math.min(34, across));
  const home = { columns, interval: 17, lateral, firstLine: forward * first, rowStep: -forward * step,
    direction: forward, minimum };
  const farLine = Math.max(64, first + 56);
  const rival = { columns: broadRanks ? 9 : 5, interval: 15, lateral, firstLine: forward * farLine, rowStep: forward * 16,
    direction: forward, minimum: farLine - 8 };
  return forward === 1 ? [home, rival] : [rival, home];
}

function garrisonDeployment({ battle, field }: RealmLandEncounter, count: number, legal: (point: Point) => boolean,
  connected?: (point: Point) => boolean): Point[] {
  const gate = battle.gate!;
  const halfWidth = (gate.wallWidth ?? 44) / 2;
  const depth = gate.depth ?? 36;
  const inward = battle.approach;
  const across: Point = [-inward[1], inward[0]];
  const slots: Point[] = [];
  if (!count) return slots;

  for (const outline of battle.settlement?.musterGrounds ?? []) {
    const center = outline.reduce<Point>((point, vertex) => add(point, vertex, 1 / outline.length), [0, 0]);
    const point = worldToTactical(center, field);
    if (footprintFits(point, 10, legal) && connected?.(point) !== false && slots.every((prior) => distance(prior, point) >= 23)) {
      slots.push(point);
      if (slots.length === count) return slots;
    }
  }
  // Use the full ward before tightening ranks around narrow streets or stairs.
  for (const { clearance, spacing, stride } of [
    { clearance: 10, spacing: 23, stride: 11 },
    { clearance: 7, spacing: 19, stride: 9 },
    { clearance: 4, spacing: 14, stride: 7 },
  ]) {
    for (let row = clearance + 4; row < depth - clearance; row += stride) {
      const line = add(gate.position, inward, row);
      for (let offset = clearance - halfWidth; offset <= halfWidth - clearance; offset += stride) {
        const point = add(line, across, offset);
        if (slots.some((prior) => distance(prior, point) < spacing)
          || !footprintFits(point, clearance, legal) || connected?.(point) === false) continue;
        slots.push(point);
        if (slots.length === count) return slots;
      }
    }
  }
  return slots;
}

function siegeDeploymentTerrain(encounter: RealmLandEncounter) {
  const { battle } = encounter;
  const terrain = realmBattleTerrain(encounter);
  if (!battle.gate || !battle.settlement) return { terrain };
  const state = createBattle(battle);
  // Both armies use the same reachability grid with the breach and inner passages open.
  state.gateStrength = 0;
  for (const entry of battle.siege?.entries ?? []) {
    if (entry.kind === 'gate' && state.gateStrengths
      && battle.siege?.walls?.some((wall) => wall.id === entry.wallId && wall.layer === 'inner')) {
      state.gateStrengths[entry.id] = 0;
    }
  }
  return { terrain, state, connected: battleReachability(state, battle.gate.courtyard, terrain) };
}

function deployRealmUnits(state: RealmState, encounter: RealmLandEncounter, own: RealmArmy | undefined,
  units: RealmUnit[], attacker: boolean, deployment: ReturnType<typeof siegeDeploymentTerrain>,
  city?: RealmCity, broadRanks = false, ranks?: CampBattleRanks): BattleUnitSpec[] | null {
  const { battle } = encounter;
  const { approach } = battle;
  const side = attacker ? 'attacker' : 'defender';
  const across: Point = [-approach[1], approach[0]];
  const { terrain } = deployment;
  const camp = battle.fieldCamp ? planTacticalCamp(encounter.field, whiteBraidCampCity,
    battle.fieldCamp === true ? 'original' : 'populated') : undefined;
  const deployClear = (point: Point) => {
    if (ranks) {
      const [x, y] = battle.meeting!;
      const depth = (point[0] - x) * approach[0] + (point[1] - y) * approach[1];
      if (depth * ranks.direction < ranks.minimum - EPSILON) return false;
    }
    return !camp || !tacticalCampContains(camp, tacticalToWorld(point, encounter.field), 4.1);
  };
  const sign = attacker ? -1 : 1;
  const deployed: BattleUnitSpec[] = [];
  const gate = battle.gate;
  const inside = Boolean(gate && !attacker);
  const walls = battle.siege?.walls;
  const approachState = attacker || walls?.length ? deployment.state : undefined;
  const connected = approachState ? deployment.connected : undefined;
  const legal = (point: Point) => Number.isFinite(terrain.costAt(point)) && (!walls?.length || !approachState ||
    (insideBattleCourt(approachState, point) === inside && walls.every((wall) => wallSegmentDistance(point, wall.from, wall.to) >= 0.6)));
  const hero = own && heroForGroup(state.heroes, own.id);
  const general = battle.moraleRules && own?.units.length && hero?.profession === 'general' ? hero : undefined;
  const garrisonSlots = inside && walls?.length
    ? garrisonDeployment(encounter, units.length + Number(!!general), legal, connected) : [];
  const morale = battle.moraleRules && own ? realmArmySupport(state, own.id).morale : 0;
  const defendingHome = !attacker && encounter.mode === 'assault' && city?.owner === encounter.defenderFaction;
  const shieldId = city?.owner === 3 && !attacker ? city.garrison.find(({ strength }) => strength > 0)?.id : undefined;
  // Leave room for complete ranks. Narrow courts form additional files in depth.
  const columns = ranks?.columns ?? (inside && walls?.length
    ? Math.min(broadRanks ? 6 : 4, Math.max(2, Math.floor((gate!.wallWidth ?? 44) / (broadRanks ? 13 : 18))))
    : broadRanks ? 7 : 4);
  const interval = ranks?.interval ?? (!walls?.length ? (inside ? 8 : 13) : inside ? Math.min(21, (gate!.wallWidth ?? 44) / columns) : 27);
  const spacing = !walls?.length ? (inside ? 11 : 12) : inside ? (broadRanks ? 13 : 17) : 23;
  const rowCenter = (file: number, depth: number) => ranks
    ? add(add(battle.meeting!, approach, ranks.firstLine + file * ranks.rowStep), across, ranks.lateral)
    : add(battle.meeting!, approach, sign * depth);
  const rankSpacing = ranks ? 12 : walls?.length ? spacing - 2 : 5;
  const fits = (point: Point) => deployClear(point) && (battle.settlement || ranks ? footprintFits(point, 2, legal) : legal(point));
  for (const [index, unit] of units.entries()) {
    const column = index % columns;
    const file = Math.floor(index / columns);
    const depth = gate ? (attacker ? 42 : 14) + file * spacing : 64 + file * 17;
    const center = rowCenter(file, depth);
    const offset = (column - (columns - 1) / 2) * interval;
    const base = add(center, across, offset);
    let point: Point | undefined = garrisonSlots[index];
    for (let ring = 0; ring <= (inside ? 2 : 18) && !point; ring++) {
      const shifted = add(base, approach, sign * (ranks ? ring % 4 : ring) * 3);
      for (const shift of ring ? [0, ring * 3, -ring * 3] : [0]) {
        const candidate = add(shifted, across, shift);
        if (deployed.every(({ position }) => distance(position, candidate) >= rankSpacing)
          && fits(candidate)
          && (!connected || connected(candidate))) {
          point = candidate;
          break;
        }
      }
    }
    if (!ranks) point ??= fallbackDeploymentPoint(encounter, deployed, attacker, legal, connected, deployClear);
    if (!point) return null;
    const faction = attacker ? encounter.attackerFaction : encounter.defenderFaction;
    const fortShield = !attacker && city?.garrison.some(({ id }) => id === unit.id) ? cityFortification(city).garrisonShield : 0;
    const drill = battlefieldDrill(state, faction, unit.kind);
    const archeryMorale = unit.kind === 'B' ? factionTraditionBonus(faction, 'bow-morale') : 0;
    const effects = heroBattleEffects(hero, {
      strength: unit.strength, morale: LAND_UNITS[unit.kind].morale + drill.morale + archeryMorale + (own?.units.includes(unit) ? morale : 0),
      defendingHome,
      factionShield: fortShield + drill.shield + (unit.id === shieldId ? 8 : 0),
    });
    deployed.push({ ...unit, side, position: point, facing: add([0, 0], approach, -sign), ...effects,
      rally: faction === 1 && (unit.kind === 'L' || unit.kind === 'P') });
  }
  if (general && own) {
    const secondLine = Math.ceil(own.units.length / columns) - 1;
    const depth = inside ? (gate!.depth ?? 36) - 6 : gate ? 62 + secondLine * spacing : 84 + secondLine * 17;
    const base = rowCenter(ranks ? Math.floor(units.length / columns) : secondLine, depth);
    const offsets = ranks ? Array.from({ length: columns * 2 - 1 }, (_, slot) => Math.ceil(slot / 2) * (slot % 2 ? -1 : 1) * interval / 2)
      : [0, -10, 10, -16, 16];
    const positions = offsets.filter((offset) => !inside || Math.abs(offset) <= (gate!.wallWidth ?? 44) / 2 - 3);
    let position: Point | undefined = garrisonSlots[units.length] ?? positions.map((offset) => add(base, across, offset)).find((point) => deployClear(point) && footprintFits(point, 2, legal)
      && deployed.every((unit) => distance(unit.position, point) >= (ranks ? rankSpacing : walls?.length ? 15 : 8)) && (!connected || connected(point)));
    if (!ranks) position ??= fallbackDeploymentPoint(encounter, deployed, attacker, legal, connected, deployClear);
    if (!position) return null;
    const strength = 100;
    deployed.push({ id: `commander-${general.id}`, kind: 'R', side, position, strength, commander: { id: general.id, name: general.name },
      facing: add([0, 0], approach, -sign), ...heroBattleEffects(general, {
        strength, morale: BATTLE_COMMANDER_GUARD.morale + morale, defendingHome,
      }) });
  }
  return deployed;
}

function spreadFieldDeployment(encounter: RealmLandEncounter, terrain: BattleTerrain): BattleUnitSpec[] {
  const { battle, field } = encounter;
  const approach = battle.approach;
  const across: Point = [-approach[1], approach[0]];
  const meeting = battle.meeting!;
  const camp = battle.fieldCamp && planTacticalCamp(field, whiteBraidCampCity,
    battle.fieldCamp === true ? 'original' : 'populated');
  const legal = ([x, y]: Point) => x > 0 && y > 0 && x < battle.size[0] && y < battle.size[1]
    && Number.isFinite(terrain.costAt([x, y]));
  return (['attacker', 'defender'] as const).flatMap((side) => {
    const units = battle.units.filter((unit) => unit.side === side);
    if (units.length < 2) return units;
    const zone = battleDeploymentZone(battle, side);
    const sign = side === 'attacker' ? -1 : 1;
    const lateral = (point: Point) => dot(subtract(point, meeting), across);
    const depth = (point: Point) => dot(subtract(point, meeting), approach) * sign;
    const offsets = units.map(({ position }) => lateral(position));
    const center = (Math.min(...offsets) + Math.max(...offsets)) / 2;
    const front = Math.min(...units.map(({ position }) => depth(position)));
    const ground = units.map((unit) => ({ unit, forest: !!terrain.forestAt?.(unit.position) }));
    const forestUnits = ground.filter(({ forest }) => forest).length;
    const countByCover = (forest: boolean) => forest ? forestUnits : units.length - forestUnits;
    // Secure the smaller clearings or woodland pockets before fitting the larger ranks.
    ground.sort((a, b) => countByCover(a.forest) - countByCover(b.forest));

    const fitRanks = (minimum: number, wider: number, deeper: number) => {
      const positions = new Map<string, Point>();
      for (const { unit, forest } of ground) {
        const start = unit.position;
        const target = add(add(start, across, (lateral(start) - center) * wider), approach, (depth(start) - front) * sign * deeper);
        let position: Point | undefined;
        for (const point of nearbyBattlePoints(target, 6)) {
          if (!deploymentZoneFits(zone, point, 5) || [...positions.values()].some((other) => distance(other, point) < minimum - EPSILON)
            || !!terrain.forestAt?.(point) !== forest || !footprintFits(point, 5, legal)
            || camp && tacticalCampContains(camp, tacticalToWorld(point, field), 4.1)
            || !directLegal(start, point, (sample) => footprintFits(sample, 2, legal), 2)) continue;
          position = point;
          break;
        }
        if (!position) return;
        positions.set(unit.id, position);
      }
      return units.map((unit) => ({ ...unit, position: positions.get(unit.id)! }));
    };
    return (units.length >= 12 ? fitRanks(23, 1, 0.6) : undefined) ?? fitRanks(18, 0.55, 0.35) ?? units;
  });
}

function openingRole(unit: BattleUnitSpec): 'cavalry' | 'artillery' | 'ram' | undefined {
  if (unit.commander) return;
  if (landUnitIsCavalry(unit.kind)) return 'cavalry';
  if (unit.kind === 'BAL') return 'artillery';
  if (unit.kind === 'RAM' || unit.kind === 'S') return 'ram';
}

function placeOpeningSpecialists(encounter: RealmLandEncounter, deployment: ReturnType<typeof siegeDeploymentTerrain>,
  ranks?: readonly [CampBattleRanks, CampBattleRanks]): BattleUnitSpec[] {
  const { battle, field } = encounter;
  const { terrain, state: siege } = deployment;
  const { approach } = battle;
  const across: Point = [-approach[1], approach[0]];
  const meeting = battle.meeting!;
  const camp = battle.fieldCamp && planTacticalCamp(field, whiteBraidCampCity,
    battle.fieldCamp === true ? 'original' : 'populated');
  const lateral = (point: Point) => dot(subtract(point, meeting), across);
  const signedDepth = (point: Point) => dot(subtract(point, meeting), approach);
  const elevation = terrain.elevationAt ?? (() => 0);
  const openGround = (point: Point) => footprintFits(point, 5, (sample) => !terrain.forestAt?.(sample));
  const narrowApproach = encounter.mode === 'field' && crossings.some(({ kind, center }) =>
    kind === 'bridge' && distance(center, encounter.point) <= 5);
  let routing = siege;

  return (['attacker', 'defender'] as const).flatMap((side, index) => {
    const units = battle.units.filter((unit) => unit.side === side);
    if (!units.some(openingRole)) return units;
    const compactCrossing = narrowApproach && units.length <= 10;
    const troops = units.filter(({ commander }) => !commander);
    const infantry = troops.filter((unit) => !openingRole(unit));
    const anchors = infantry.length ? infantry : troops;
    const zone = battleDeploymentZone(battle, side);
    const sign = side === 'attacker' ? -1 : 1;
    const depth = (point: Point) => sign * signedDepth(point);
    const ranksForSide = ranks?.[index];
    const deployed = units.map((unit) => ({ ...unit }));
    const front = Math.min(...anchors.map(({ position }) => depth(position)));
    const rear = Math.max(...anchors.map(({ position }) => depth(position)));
    const left = Math.min(...anchors.map(({ position }) => lateral(position)));
    const right = Math.max(...anchors.map(({ position }) => lateral(position)));
    const center = (left + right) / 2;
    const fitsSpacing = (minimum: number) => units.every(({ position }, i) =>
      units.slice(i + 1).every((other) => distance(position, other.position) >= minimum - EPSILON));
    const spacing = battle.gate ? 12 : fitsSpacing(23) ? 23 : fitsSpacing(18) ? 18 : 14;
    const groundHeight = anchors.reduce((total, { position }) => total + elevation(position), 0) / anchors.length;
    const at = (offset: number, back: number) => add(add(meeting, across, offset), approach, sign * back);
    const flankDepth = front + (rear - front) * 0.4;
    const ballistaDepth = rear + (infantry.length ? spacing : 0);
    const ramDepth = !infantry.length ? rear : battle.gate && side === 'attacker' ? front + spacing : rear + spacing;
    const campClear = (point: Point) => (!ranksForSide || signedDepth(point) * ranksForSide.direction >= ranksForSide.minimum - EPSILON)
      && (!camp || !tacticalCampContains(camp, tacticalToWorld(point, field), 4.1));
    const legal = ([x, y]: Point) => x > 0 && y > 0 && x < battle.size[0] && y < battle.size[1]
      && Number.isFinite(terrain.costAt([x, y]));
    const flank = [-1, 1].map((direction) => at((direction < 0 ? left : right) + direction * spacing, flankDepth));
    const targets = {
      cavalry: flank.flatMap((point) => [...nearbyBattlePoints(point, 11)]),
      artillery: [center, (left + center) / 2, (right + center) / 2, left, right]
        .flatMap((offset) => [...nearbyBattlePoints(at(offset, ballistaDepth), 10)]),
      ram: [battle.gate ? 0 : center, (left + center) / 2, (right + center) / 2]
        .flatMap((offset) => [...nearbyBattlePoints(at(offset, ramDepth), 9)]),
    };
    const specialists = deployed.filter(openingRole).sort((a, b) => Number(openingRole(b) === 'ram') - Number(openingRole(a) === 'ram'));
    let nextFlank = -1;

    for (const unit of specialists) {
      const role = openingRole(unit)!;
      const start = unit.position;
      // Keep approach order in a small crossing unless a nearby clearing rescues a wooded unit.
      if (compactCrossing && !terrain.forestAt?.(start)) continue;
      const outside = siege && insideBattleCourt(siege, start);
      const inner = siege && insideBattleCourt(siege, start, 'inner');
      const inCompartment = (point: Point) => !siege || insideBattleCourt(siege, point) === outside
        && insideBattleCourt(siege, point, 'inner') === inner;
      const score = (point: Point) => {
        const x = lateral(point);
        const back = depth(point);
        const woodland = openGround(point) ? 0 : terrain.forestAt?.(point) ? 320 : 160;
        const travel = distance(start, point) * 0.15;
        if (role === 'cavalry') {
          const direction = x < center ? -1 : 1;
          const wing = direction < 0 ? left - x : x - right;
          return woodland + travel + Math.abs(back - flankDepth) * 0.5
            + Math.min(Math.abs(wing - spacing), Math.abs(wing - spacing * 2)) + Math.max(0, spacing - wing) * 2
            + (direction === nextFlank ? 0 : 7);
        }
        if (role === 'ram') return woodland + travel + Math.abs(back - ramDepth) * 1.8
          + Math.abs(x - (battle.gate ? 0 : center)) * 0.9;
        const height = elevation(point);
        const grade = Math.max(...[[-5, 0], [5, 0], [0, -5], [0, 5]]
          .map(([dx, dy]) => Math.abs(elevation([point[0] + dx, point[1] + dy]) - height)));
        const rise = Math.min(4, Math.max(0, height - groundHeight));
        return woodland + travel + Math.abs(back - ballistaDepth) * 1.2 + Math.abs(x - center) * 0.35
          + Math.max(0, grade - 1.2) * 14 - rise * 4;
      };
      const originalScore = score(start);
      const choices = targets[role].map((point) => ({ point, cost: score(point) }))
        .filter(({ cost }) => cost < originalScore - EPSILON).sort((a, b) => a.cost - b.cost);
      const available = (point: Point) => deploymentZoneFits(zone, point, 5) && campClear(point)
        && (!compactCrossing || distance(start, point) <= 16 && openGround(point))
        && deployed.every((other) => other === unit || distance(other.position, point) >= spacing - EPSILON)
        && footprintFits(point, 5, (sample) => legal(sample) && inCompartment(sample));
      const straight = (point: Point) => (!siege || !crossesWall(siege, start, point))
        && directLegal(start, point, (sample) => footprintFits(sample, 2, legal), 2);
      let preferred = choices.find(({ point }) => available(point) && straight(point))?.point;
      if (role !== 'cavalry' && !compactCrossing && !openGround(preferred ?? start)) {
        const clear = choices.filter(({ point }) => openGround(point) && available(point));
        routing ??= createBattle(battle);
        const routeTerrain: BattleTerrain = siege ? { costAt: (point) => inCompartment(point) ? terrain.costAt(point) : Infinity } : terrain;
        const reachable = battleReachability(routing, start, routeTerrain);
        let open = clear.find(({ point }) => reachable(point))?.point;
        if (!open) {
          // A narrow clearing can fit an engine between the regular rank slots.
          const back = role === 'artillery' ? ballistaDepth : ramDepth;
          const pockets: { point: Point; cost: number }[] = [];
          const sample = 2;
          const firstRow = Math.ceil((back - spacing * 3) / sample) * sample;
          const firstOffset = Math.ceil((left - spacing * 6) / sample) * sample;
          for (let row = firstRow; row <= back + spacing * 2; row += sample) {
            for (let offset = firstOffset; offset <= right + spacing * 6; offset += sample) {
              const point = at(offset, row);
              if (available(point) && openGround(point)) pockets.push({ point, cost: score(point) });
            }
          }
          pockets.sort((a, b) => a.cost - b.cost);
          open = pockets.find(({ point }) => reachable(point))?.point;
        }
        preferred = open ?? preferred;
      }
      if (preferred) unit.position = preferred;
      if (role === 'cavalry') nextFlank = lateral(unit.position) < center ? 1 : -1;
    }
    return deployed;
  });
}

// Strategic steps, including the cost of detours to a ford or a bridge.
export const REINFORCEMENT_RANGE = 42;
const MAX_RELIEF_COST = 52;

function reinforcementEntries(encounter: RealmLandEncounter, source: Point, count: number, occupied: Point[]): Point[] {
  const { battle } = encounter;
  const [width, height] = battle.size;
  const center = battle.meeting!;
  const from = worldToTactical(source, encounter.field);
  const bearing = direction(center, from);
  const terrain = realmBattleTerrain(encounter);
  const scene = createBattle(battle);
  // Both sides must be able to reach the fighting outside the walls, even
  // when the besieged city's only defenders are inside the citadel.
  const target = battle.units.find(({ side }) => side === 'attacker')!.position;
  const connected = battleReachability(scene, target, terrain);
  const legal = (p: Point) => p[0] > 0 && p[1] > 0 && p[0] < width && p[1] < height
    && Number.isFinite(terrain.costAt(p)) && (!battle.gate || !insideBattleCourt(scene, p));
  const result: Point[] = [];
  const candidates: { p: Point; score: number }[] = [];
  // Prefer the edge facing the approaching army. At a cliff or coast,
  // follow the edge to a landing or fall back inland on the same flank.
  for (let inset = 9; inset < Math.min(width, height) * 0.41; inset += 16) {
    const offer = (p: Point) => {
      const axes = direction(center, p);
      const similarity = axes[0] * bearing[0] + axes[1] * bearing[1];
      if (similarity < -0.15 || distance(p, center) < 70) return;
      candidates.push({ p, score: (1 - similarity) * 172 + inset });
    };
    for (let x = inset; x <= width - inset; x += 16) { offer([x, inset]); offer([x, height - inset]); }
    for (let y = inset + 16; y < height - inset; y += 16) { offer([inset, y]); offer([width - inset, y]); }
  }
  candidates.sort((a, b) => a.score - b.score);
  for (const { p } of candidates) {
    if (occupied.some((other) => distance(p, other) < 14) || result.some((other) => distance(p, other) < 14)
      || !footprintFits(p, 4, legal)) continue;
    const adjacent = result.some((other) => distance(p, other) < 26 && directLegal(p, other, (q) => footprintFits(q, 2, legal), 1));
    if (!adjacent && !connected(p)) continue;
    result.push(p);
    if (result.length === count) break;
  }
  return result;
}

// A defensive pact grants local relief through the beneficiary's land, not
// general passage. An alliance must never silently break peace with a third
// party. Unclaimed towns have no treaty obligations.
function reliefPartner(state: RealmState, principal: number | null, enemy: number | null): number | undefined {
  if (principal === null) return;
  const ally = treatyPartner(state.diplomacy, principal, 'alliance');
  if (ally === undefined || ally === enemy || realmFaction(state, ally)?.eliminated !== false
    || !atWar(state, ally, enemy)) return;
  const pair = getDiplomaticPair(state.diplomacy, principal, ally);
  if (pair?.status !== 'peace' || !pair.treaties.some(({ kind, terminatesAfter }) =>
    kind === 'alliance' && (terminatesAfter ?? Infinity) >= state.round)) return;
  return ally;
}

function enlistReinforcements(state: RealmState, encounter: RealmLandEncounter): BattleReinforcement[] {
  const { attackerId, defenderId, attackerFaction, defenderFaction, point, battle } = encounter;
  const occupied = battle.units.map(({ position }) => position);
  const attackerAlly = reliefPartner(state, attackerFaction, defenderFaction);
  const defenderAlly = reliefPartner(state, defenderFaction, attackerFaction);
  const waves: BattleReinforcement[] = [];
  for (const army of state.armies) {
    if (army.id === attackerId || army.id === defenderId || !realmArmyOnLand(army) || army.retreated
      || army.cityId || army.siegeCityId || distance(army.position, point) > REINFORCEMENT_RANGE) continue;
    const attacking = army.faction === attackerFaction || army.faction === attackerAlly;
    if (!attacking && army.faction !== defenderFaction && army.faction !== defenderAlly) continue;
    const principal = attacking ? attackerFaction : defenderFaction;
    const allied = army.faction !== principal;
    const troops = army.units.filter(({ strength }) => strength > 0);
    if (!troops.some(({ kind }) => landUnitCanFight(kind))) continue;
    const passage = allied ? principal : attacking ? defenderFaction : attackerFaction;
    const route = authorizedRealmRoute(state, army.faction, army.position, point, passage ?? undefined);
    if (!route || route.cost > MAX_RELIEF_COST) continue;
    const side = attacking ? 'attacker' : 'defender';
    const hero = heroForGroup(state.heroes, army.id);
    const guard = hero?.profession === 'general' ? hero : undefined;
    const positions = reinforcementEntries(encounter, army.position, troops.length + Number(!!guard), occupied);
    if (positions.length !== troops.length + Number(!!guard)) continue;
    occupied.push(...positions);
    const morale = realmArmySupport(state, army.id).morale;
    const effects = (strength: number, baseMorale: number, unit?: RealmUnit) => {
      const drill = unit && battlefieldDrill(state, army.faction, unit.kind);
      const archeryMorale = unit?.kind === 'B' ? factionTraditionBonus(army.faction, 'bow-morale') : 0;
      return heroBattleEffects(hero, {
        strength, morale: baseMorale + morale + archeryMorale + (drill?.morale ?? 0), factionShield: drill?.shield,
        defendingHome: !allied && !attacking && encounter.mode === 'assault',
      });
    };
    const units: BattleUnitSpec[] = troops.map((unit, i) => ({
      ...unit, side, position: positions[i], facing: direction(positions[i], battle.meeting!),
      ...effects(unit.strength, LAND_UNITS[unit.kind].morale, unit),
      rally: army.faction === 1 && (unit.kind === 'L' || unit.kind === 'P'),
    }));
    if (guard) {
      const position = positions[troops.length];
      units.push({ id: 'commander-' + guard.id, kind: 'R', side, position, strength: 100,
        facing: direction(position, battle.meeting!), commander: { id: guard.id, name: guard.name },
        ...effects(100, BATTLE_COMMANDER_GUARD.morale) });
    }
    const seconds = 6 + Math.ceil(route.cost * 0.55);
    waves.push({ armyId: army.id, name: hero?.name ?? 'Резерв', side, faction: army.faction,
      ...(allied ? { allied: true } : {}), arrivalTick: seconds * (1000 / BATTLE_TICK_MS), units });
  }
  return waves.sort((a, b) => a.arrivalTick - b.arrivalTick || a.armyId.localeCompare(b.armyId));
}

function battleLeadership(state: RealmState, faction: number | null, army?: RealmArmy): BattleAITemperament {
  if (faction === null) return 'balanced';
  const commander = army?.faction === faction ? heroForGroup(state.heroes, army.id) : undefined;
  if (commander?.profession === 'general') {
    if (commander.trait === 'initiative') return 'aggressive';
    if (commander.trait === 'careful') return 'cautious';
  }
  const temperament = realmRulerProfile(state, faction)?.temperament;
  if (temperament === 'hotheaded') return 'aggressive';
  return temperament === 'friendly' || temperament === 'deceitful' ? 'cautious' : 'balanced';
}

export function prepareRealmLandBattle(state: RealmState, id: string, attacker: RealmArmy,
  mode: RealmLandEncounter['mode'], defender?: RealmArmy, city?: RealmCity, broadRanks = false): RealmLandEncounter | null {
  if (!realmArmyOnLand(attacker) || (defender && !realmArmyOnLand(defender))) return null;
  const exit = mode === 'sortie' && city ? province(city.id).gate : undefined;
  const attackerPosition = exit ?? attacker.position;
  const defenderPosition = mode === 'assault' && city ? province(city.id).gate : defender?.position;
  if (!defenderPosition) return null;
  const point = exit ?? (mode === 'assault' ? defenderPosition : pointAlong(attackerPosition, defenderPosition, 0.5));
  let axis = distance(attackerPosition, defenderPosition) > EPSILON ? direction(attackerPosition, defenderPosition) : attacker.lastApproach ?? [1, 0];
  if (exit && city && distance(exit, defenderPosition) <= EPSILON) {
    const court = cityCourtyard(province(city.id));
    axis = direction(pointAlong(court[2], court[3], 0.5), exit);
  }
  const settlement = mode === 'assault' && city && !state.tutorial ? planSettlement(city) : undefined;
  const defenderFaction = mode === 'assault' ? city?.owner ?? null : defender?.faction ?? null;
  const aiTemperaments = !state.tutorial ? {
    attacker: battleLeadership(state, attacker.faction, attacker),
    defender: battleLeadership(state, defenderFaction, defender),
  } : undefined;
  let courtAxis = axis;
  if (mode === 'assault' && city) {
    const court = cityCourtyard(province(city.id));
    courtAxis = settlement?.facing ?? direction(defenderPosition, pointAlong(court[2], court[3], 0.5));
  }
  const broadFortress = settlement && (distance(settlement.court[1], settlement.court[2]) > 43
    || distance(settlement.court[0], settlement.court[1]) > 50);
  const fieldCenter = settlement && (broadFortress || distance(point, settlement.gate) > 18)
    ? pointAlong(point, settlement.objective, 0.6) : point;
  const port = settlement?.port;
  const waterfront = port ? [port.shore, port.dock,
    ...port.boats.flatMap(([x, y]): Point[] => [[x - 3, y - 3], [x + 3, y + 3]])] : [];
  const developedGround = broadFortress && settlement ? [
    ...settlement.buildings.flatMap(({ footprint }) => footprint),
    ...settlement.lanes.flatMap(({ centerline }) => centerline),
  ] : [];
  for (let size = 0; size < 3; size++) {
    const field = battleWindow(fieldCenter, size);
    const outside = ([x, y]: Point) => x < field.origin[0] || x > field.origin[0] + field.size[0]
      || y < field.origin[1] || y > field.origin[1] + field.size[1];
    const walls = settlement?.fortifications?.perimeter;
    if (walls?.some(outside) || (size < 2 && (waterfront.some(outside) || developedGround.some(outside)))) continue;
    const meeting = worldToTactical(settlement?.gate ?? point, field);
    const battle: BattleSpec = {
      id, kind: mode === 'assault' ? 'assault' : 'field', size: [field.size[0] * 4, field.size[1] * 4],
      approach: courtAxis, meeting, units: [], tacticalRules: 'paced',
      ...(aiTemperaments ? { aiTemperaments } : {}),
      ...(state.tutorial ? {} : { moraleRules: 'witness', naturalRelief: true }),
      ...(!state.tutorial && mode !== 'assault' ? { fieldCamp: 'populated' } : {}),
      ...(settlement && city ? { settlement, settlementDamage: realmCityDamage(city) } : {}),
    };
    if (mode === 'assault' && city) {
      const scale = atlas.coordinates.tacticalUnitsPerStep;
      const resistance = cityFortification(city).gateProtection;
      battle.gate = { position: meeting, courtyard: settlement ? worldToTactical(settlement.objective, field) : add(meeting, courtAxis, 28),
        strength: city.gate, openingWidth: settlement ? settlement.openingWidth * scale : 8,
        wallWidth: settlement ? distance(settlement.court[0], settlement.court[1]) * scale : 44,
        depth: settlement ? distance(settlement.court[1], settlement.court[2]) * scale : 36,
        damageResistance: resistance };
      if (settlement?.siege) {
        const tactical = (point: Point) => worldToTactical(point, field);
        battle.siege = {
          walls: settlement.siege.walls?.map(({ from, to, id, layer, height, inward }) => ({
            id, layer, height, inward, from: tactical(from), to: tactical(to),
          })),
          sections: settlement.siege.sections?.map(({ id, wallId, from, to, strength: capacity, damageResistance }) => ({
            id, wallId, from: tactical(from), to: tactical(to), capacity, damageResistance,
            strength: Math.max(0, capacity - (city.fortificationDamage?.[id] ?? 0)),
          })),
          towers: settlement.siege.towers?.map(({ id, position, radius, layer, strength: capacity, damageResistance }) => ({
            id, layer, position: tactical(position), radius: radius * scale, capacity, damageResistance,
            strength: Math.max(0, capacity - (city.fortificationDamage?.[id] ?? 0)),
          })),
          entries: settlement.siege.entries.map(({ position, outside, inside, openingWidth, approach, strengthFactor, ...entry }) => {
            const factor = strengthFactor ?? 1;
            const capacity = Math.ceil(100 * factor);
            const strength = entry.id === BATTLE_FRONT_GATE ? city.gate
              : Math.max(0, capacity - (city.flankGateDamage?.[entry.id] ?? 0));
            return { ...entry, position: tactical(position), outside: tactical(outside), inside: tactical(inside), openingWidth: openingWidth * scale,
              approach: approach.map(tactical),
              ...(entry.kind === 'gate' ? { strength, capacity, damageResistance: resistance * factor } : {}) };
          }),
          wallPositions: settlement.siege.wallPositions.map(({ position, access, ...station }) => ({
            ...station, position: tactical(position), access: tactical(access),
          })),
        };
      }
    }
    const encounter: RealmLandEncounter = {
      kind: 'land', phase: 'choice', mode, id, attackerId: attacker.id, defenderId: defender?.id ?? null,
      attackerFaction: attacker.faction, defenderFaction,
      cityId: city?.id, point, field, battle, attackerPosition, defenderPosition,
      canRetreat: mode === 'field' && defender && !defender.retreated ? landRetreatOptions(state, defender, attacker.position, attacker.id, axis) : [],
    };
    const defending = [...(defender?.units ?? []), ...(mode === 'assault' ? city?.garrison.filter(({ strength }) => strength > 0) ?? [] : [])];
    let ranks = campBattleRanks(encounter, attacker.units.length, defending.length, broadRanks);
    const deployment = siegeDeploymentTerrain(encounter);
    let attackers = deployRealmUnits(state, encounter, attacker, attacker.units, true, deployment, city, broadRanks, ranks?.[0]);
    let defenders = deployRealmUnits(state, encounter, defender, defending, false, deployment, city, broadRanks, ranks?.[1]);
    if (ranks && (!attackers || !defenders)) {
      ranks = undefined;
      attackers = deployRealmUnits(state, encounter, attacker, attacker.units, true, deployment, city, broadRanks);
      defenders = deployRealmUnits(state, encounter, defender, defending, false, deployment, city, broadRanks);
    }
    if (attackers && defenders) {
      battle.units = [...attackers, ...defenders];
      if (!state.tutorial && mode === 'field' && !ranks) battle.units = spreadFieldDeployment(encounter, deployment.terrain);
      if (!state.tutorial) {
        battle.units = placeOpeningSpecialists(encounter, deployment, ranks);
        const reserves = enlistReinforcements(state, encounter);
        if (reserves.length) battle.reinforcements = reserves;
        const invitation = reserves.find(({ allied, faction }) => allied && faction === state.player);
        if (invitation) encounter.playerReliefSide = invitation.side;
      }
      return encounter;
    }
  }
  return null;
}
