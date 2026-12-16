import { atlas, battleWindow, cityCourtyard, findLandRoute, findTerrainRoute, landCost, limitRoute, provinceAt, tacticalToWorld, terrainBlocksSight, worldToTactical } from './atlas';
import type { LandRoute, Point, Province } from './atlas';
import { LAND_UNITS } from './battle';
import type { BattleSpec, BattleTerrain, BattleUnitSpec } from './battle';
import { footprintFits } from './battle-placement';
import { canEnterLand, diplomaticStatus } from './diplomacy';
import { heroBattleEffects, heroForGroup, heroSight } from './heroes';
import { cityFortification } from './realm-development';
import { realmArmyOnLand } from './realm-model';
import type { RealmArmy, RealmCity, RealmLandEncounter, RealmMarchPlan, RealmSighting, RealmState, RealmUnit } from './realm-model';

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

export function realmCanEnter(state: RealmState, faction: number, point: Point): boolean {
  if (!Number.isFinite(landCost(point))) return false;
  const territory = provinceAt(point);
  const owner = state.cities.find(({ id }) => id === territory?.id)?.owner ?? null;
  return canEnterLand(state.diplomacy, faction, owner);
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

export function authorizedRealmRoute(state: RealmState, faction: number, start: Point, target: Point, passage?: number): LandRoute | null {
  const closed = new Set(state.cities.filter(({ owner }) => owner !== passage && !canEnterLand(state.diplomacy, faction, owner)).map(({ id }) => id));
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

export function realmVisibleTo(state: RealmState, faction: number, point: Point, concealment = 0): boolean {
  return state.cities.some((city) => city.owner === faction && distance(province(city.id).gate, point) <= 55 - concealment)
    || state.armies.some((army) => realmArmyOnLand(army) && army.faction === faction && distance(army.position, point) <= heroSight(heroForGroup(state.heroes, army.id), faction === 4 ? 54 : 48) - concealment)
    || state.fleets.some((fleet) => !fleet.held && fleet.faction === faction && distance(fleet.position, point) <= heroSight(heroForGroup(state.heroes, fleet.id), 60) - concealment);
}

function armyConcealment(faction: number | null, position: Point) {
  return faction === 5 && landCost(position) === 1.5 ? 6 : 0;
}

function strength(units: readonly RealmUnit[]) {
  return units.reduce((sum, unit) => sum + unit.strength, 0);
}

export function refreshRealmSight(state: RealmState): void {
  const eyes = new Map<number, Array<{ point: Point; range: number }>>();
  const heroes = new Map(state.heroes.heroes.filter(({ groupId }) => groupId).map((hero) => [hero.groupId, hero]));
  const cities = state.cities.map((city) => ({ ...city, position: province(city.id).gate }));
  function observe(faction: number, point: Point, range: number) {
    const observers = eyes.get(faction);
    if (observers) observers.push({ point, range });
    else eyes.set(faction, [{ point, range }]);
  }
  for (const { owner, position } of cities) if (owner !== null) observe(owner, position, 55);
  for (const army of state.armies) if (realmArmyOnLand(army)) observe(army.faction, army.position, heroSight(heroes.get(army.id), army.faction === 4 ? 54 : 48));
  for (const fleet of state.fleets) if (!fleet.held) observe(fleet.faction, fleet.position, heroSight(heroes.get(fleet.id), 60));
  for (const { id } of state.factions.filter(({ eliminated }) => !eliminated)) {
    const observers = eyes.get(id) ?? [];
    const sees = (position: Point, concealment = 0) => observers.some(({ point, range }) => distance(point, position) <= range - concealment);
    const present: RealmSighting[] = [
      ...state.armies.filter((army) => realmArmyOnLand(army) && army.faction !== id && sees(army.position,
        army.cityId || army.siegeCityId ? 0 : armyConcealment(army.faction, army.position)))
        .map((army) => ({ id: army.id, kind: 'army' as const, owner: army.faction, position: army.position, strength: strength(army.units), round: state.round, visible: true })),
      ...state.fleets.filter((fleet) => !fleet.held && fleet.faction !== id && sees(fleet.position))
        .map((fleet) => ({ id: fleet.id, kind: 'fleet' as const, owner: fleet.faction, position: fleet.position,
          strength: fleet.ships.reduce((sum, ship) => sum + ship.condition, 0), round: state.round, visible: true })),
      ...cities.filter((city) => city.owner !== id && sees(city.position))
        .map((city) => ({ id: city.id, kind: 'garrison' as const, owner: city.owner, position: city.position, strength: strength(city.garrison), round: state.round, visible: true })),
    ];
    const fresh = new Set(present.map((item) => item.id));
    const old = (state.seen[id] ?? []).filter((item) => !fresh.has(item.id) && state.round - item.round <= 2
      && !sees(item.position, item.kind === 'army' ? armyConcealment(item.owner, item.position) : 0));
    state.seen[id] = [...present, ...old.map((item) => ({ ...item, visible: false }))];
  }
}

interface Contact {
  kind: 'army' | 'city';
  id: string;
  center: Point;
}

function legalContacts(state: RealmState, faction: number, perspective = false): Contact[] {
  return [
    ...state.armies.filter((army) => realmArmyOnLand(army) && !army.cityId && atWar(state, faction, army.faction) && (!perspective
      || state.seen[faction]?.some((item) => item.id === army.id && item.visible)))
      .map((army) => ({ kind: 'army' as const, id: army.id, center: army.position })),
    ...state.cities.filter((city) => city.owner !== faction && atWar(state, faction, city.owner))
      .map((city) => ({ kind: 'city' as const, id: city.id, center: province(city.id).gate })),
  ];
}

export function realmArmyInContact(state: RealmState, army: RealmArmy, visibleOnly = false): boolean {
  return realmArmyOnLand(army) && legalContacts(state, army.faction, visibleOnly).some(({ center }) => distance(army.position, center) <= CONTACT_RANGE + EPSILON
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

function legalPrefix(state: RealmState, army: RealmArmy, route: LandRoute, visibleOnly: boolean) {
  let used = 0;
  const contacts = legalContacts(state, army.faction, visibleOnly);
  for (let i = 0; i < route.segmentCosts.length; i++) {
    const start = route.points[i];
    const end = route.points[i + 1];
    const steps = Math.max(1, Math.ceil(distance(start, end) / 0.4));
    let fraction = 1;
    let stop: RealmMarchPlan['contact'] = null;
    let explanation: string | undefined;
    for (let j = 1; j <= steps; j++) {
      if (!realmCanEnter(state, army.faction, pointAlong(start, end, j / steps))) {
        let legal = (j - 1) / steps;
        let denied = j / steps;
        for (let refinement = 0; refinement < 9; refinement++) {
          const mid = (legal + denied) / 2;
          if (realmCanEnter(state, army.faction, pointAlong(start, end, mid))) legal = mid;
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
    }
    if (fraction < 1 || stop) return { cost: used + route.segmentCosts[i] * fraction, contact: stop, explanation };
    used += route.segmentCosts[i];
  }
  return { cost: route.cost, contact: null, explanation: undefined };
}

export function planRealmMarch(state: RealmState, armyId: string, target: Point, visibleOnly = true): RealmMarchPlan | null {
  const army = state.armies.find(({ id }) => id === armyId);
  if (!army || !realmArmyOnLand(army) || army.faction !== state.turn || army.movement <= 0 || distance(army.position, target) < EPSILON) return null;
  if (state.cities.some(({ id, siegeArmyId }) => id === army.cityId && siegeArmyId)) return null;
  let route = terrainRoute(army.position, target);
  if (!route) return null;
  let prefix = legalPrefix(state, army, route, visibleOnly);
  if (prefix.explanation && realmCanEnter(state, army.faction, target)) {
    const alternative = authorizedRealmRoute(state, army.faction, army.position, target);
    if (alternative) {
      const rerouted = legalPrefix(state, army, alternative, visibleOnly);
      if (!rerouted.explanation) {
        route = alternative;
        prefix = rerouted;
      }
    }
  }
  const clipped = limitRoute(route, Math.min(army.movement, prefix.cost));
  const march = clipped === route ? { ...route, points: [...route.points], segmentCosts: [...route.segmentCosts] } : clipped;
  return {
    target, route: march, stop: march.points.at(-1) ?? army.position, movement: Math.max(0, army.movement - march.cost),
    contact: prefix.cost <= army.movement + EPSILON ? prefix.contact : null,
    explanation: prefix.cost > army.movement + EPSILON ? 'Очков пути хватит до отмеченной остановки.' : prefix.explanation,
  };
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

export function realmBattleTerrain(encounter: RealmLandEncounter): BattleTerrain {
  return {
    blocksSight: (from, to) => terrainBlocksSight(tacticalToWorld(from, encounter.field), tacticalToWorld(to, encounter.field)),
    costAt: (point) => landCost(tacticalToWorld(point, encounter.field), {
      window: encounter.field, cityId: encounter.mode === 'assault' ? encounter.cityId : undefined,
      gateOpen: encounter.mode === 'assault',
    }),
  };
}

function fallbackDeploymentPoint(encounter: RealmLandEncounter, deployed: BattleUnitSpec[], attacker: boolean, terrain: BattleTerrain): Point | undefined {
  const { battle, field } = encounter;
  const { gate, approach } = battle;
  const meeting = battle.meeting!;
  const inside = Boolean(gate && !attacker);
  const from = inside ? gate!.courtyard : worldToTactical(attacker ? encounter.attackerPosition : encounter.defenderPosition, field);
  const legal = (point: Point) => Number.isFinite(terrain.costAt(point));
  const sign = attacker ? -1 : 1;
  const radiusLimit = inside ? 20 : 100;
  for (let radius = 0; radius <= radiusLimit; radius += 4) {
    for (let bearing = 0; bearing < (radius ? 360 : 1); bearing += 15) {
      const angle = bearing * Math.PI / 180;
      const point = add(from, [Math.cos(angle), Math.sin(angle)], radius);
      const relative: Point = [point[0] - meeting[0], point[1] - meeting[1]];
      const depth = relative[0] * approach[0] + relative[1] * approach[1];
      const lateral = relative[0] * -approach[1] + relative[1] * approach[0];
      if (depth * sign < 5 || (inside && (depth > (gate?.depth ?? 36) - 3 || Math.abs(lateral) > (gate?.wallWidth ?? 44) / 2 - 3))) continue;
      if (deployed.some(({ position }) => distance(position, point) < 7) || !footprintFits(point, 2, legal)) continue;
      if (!directLegal(from, point, (sample) => distance(sample, from) < 0.01 || legal(sample), 1.25)) continue;
      return point;
    }
  }
}

function deployRealmUnits(state: RealmState, encounter: RealmLandEncounter, own: RealmArmy | undefined,
  units: RealmUnit[], attacker: boolean, city?: RealmCity): BattleUnitSpec[] | null {
  const { battle } = encounter;
  const { approach } = battle;
  const side = attacker ? 'attacker' : 'defender';
  const across: Point = [-approach[1], approach[0]];
  const terrain = realmBattleTerrain(encounter);
  const sign = attacker ? -1 : 1;
  const deployed: BattleUnitSpec[] = [];
  const gate = battle.gate;
  const shieldId = city?.owner === 3 && !attacker ? city.garrison.find(({ strength }) => strength > 0)?.id : undefined;
  for (const [index, unit] of units.entries()) {
    const column = index % 4;
    const file = Math.floor(index / 4);
    const inside = Boolean(gate && !attacker);
    const depth = gate ? (attacker ? 42 + file * 12 : 14 + file * 11) : 64 + file * 17;
    const center = add(battle.meeting!, approach, sign * depth);
    const offset = (column - 1.5) * (inside ? 8 : 13);
    const base = add(center, across, offset);
    let point: Point | undefined;
    for (let ring = 0; ring <= (inside ? 2 : 18) && !point; ring++) {
      const shifted = add(base, approach, sign * ring * 3);
      for (const shift of [0, ring * 3, -ring * 3]) {
        const candidate = add(shifted, across, shift);
        if (Number.isFinite(terrain.costAt(candidate)) && deployed.every(({ position }) => distance(position, candidate) >= 5)) {
          point = candidate;
          break;
        }
      }
    }
    point ??= fallbackDeploymentPoint(encounter, deployed, attacker, terrain);
    if (!point) return null;
    const faction = attacker ? encounter.attackerFaction : encounter.defenderFaction;
    const fortShield = !attacker && city?.garrison.some(({ id }) => id === unit.id) ? cityFortification(city).garrisonShield : 0;
    const effects = heroBattleEffects(own ? heroForGroup(state.heroes, own.id) : undefined, {
      strength: unit.strength, morale: LAND_UNITS[unit.kind].morale,
      defendingHome: !attacker && encounter.mode === 'assault' && city?.owner === faction,
      factionShield: fortShield + (unit.id === shieldId ? 8 : 0),
    });
    deployed.push({ ...unit, side, position: point, facing: add([0, 0], approach, -sign), ...effects,
      rally: faction === 1 && (unit.kind === 'L' || unit.kind === 'P') });
  }
  return deployed;
}

export function prepareRealmLandBattle(state: RealmState, id: string, attacker: RealmArmy,
  mode: RealmLandEncounter['mode'], defender?: RealmArmy, city?: RealmCity): RealmLandEncounter | null {
  if (!realmArmyOnLand(attacker) || (defender && !realmArmyOnLand(defender))) return null;
  const defenderPosition = mode === 'assault' && city ? province(city.id).gate : defender?.position;
  if (!defenderPosition) return null;
  const point = mode === 'assault' ? defenderPosition : pointAlong(attacker.position, defenderPosition, 0.5);
  const axis = distance(attacker.position, defenderPosition) > EPSILON
    ? direction(attacker.position, defenderPosition) : attacker.lastApproach ?? [1, 0];
  let courtAxis = axis;
  if (mode === 'assault' && city) {
    const court = cityCourtyard(province(city.id));
    courtAxis = direction(defenderPosition, pointAlong(court[2], court[3], 0.5));
  }
  for (let size = 0; size < 3; size++) {
    const field = battleWindow(point, size);
    const meeting = worldToTactical(point, field);
    const battle: BattleSpec = {
      id, kind: mode === 'assault' ? 'assault' : 'field', size: [field.size[0] * 4, field.size[1] * 4],
      approach: courtAxis, meeting, units: [],
    };
    if (mode === 'assault' && city) {
      battle.gate = { position: meeting, courtyard: add(meeting, courtAxis, 28), strength: city.gate, openingWidth: 8, wallWidth: 44, depth: 36,
        damageResistance: cityFortification(city).gateProtection };
    }
    const encounter: RealmLandEncounter = {
      kind: 'land', phase: 'choice', mode, id, attackerId: attacker.id, defenderId: defender?.id ?? null,
      attackerFaction: attacker.faction, defenderFaction: mode === 'assault' ? city?.owner ?? null : defender?.faction ?? null,
      cityId: city?.id, point, field, battle, attackerPosition: attacker.position, defenderPosition,
      canRetreat: mode === 'field' && defender && !defender.retreated ? landRetreatOptions(state, defender, attacker.position, attacker.id, axis) : [],
    };
    const attackers = deployRealmUnits(state, encounter, attacker, attacker.units, true, city);
    const defending = [...(defender?.units ?? []), ...(mode === 'assault' ? city?.garrison.filter(({ strength }) => strength > 0) ?? [] : [])];
    const defenders = deployRealmUnits(state, encounter, defender, defending, false, city);
    if (attackers && defenders) {
      encounter.battle.units = [...attackers, ...defenders];
      return encounter;
    }
  }
  return null;
}
