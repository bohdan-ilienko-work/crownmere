import { atlas, provinceAt, worldForestAt } from './atlas';
import type { Point } from './atlas';
import { treatyPartner, treatyPartners } from './diplomacy';
import { factionTraditionBonus } from './faction-traditions';
import { heroForGroup, heroSight } from './heroes';
import { realmAgentVisionPoints, realmNinjaSpiesOn } from './realm-agents';
import { realmArmyOnLand } from './realm-model';
import type { RealmCity, RealmLogEntry, RealmSighting, RealmState, RealmUnit } from './realm-model';
import { provinceWeatherRules, realmProvinceWeatherKind } from './realm-weather';

export type RealmIntelSource = 'own' | 'vision' | 'alliance' | 'trade' | 'spy' | 'capture';
type RealmSightSource = Exclude<RealmIntelSource, 'capture'>;

export interface RealmCityObservation {
  owner: number | null;
  round: number;
  source: RealmIntelSource;
}

export type RealmCityIntel = { status: 'unknown'; owner: undefined }
  | (RealmCityObservation & { status: 'remembered'; age: number })
  | (RealmCityObservation & { status: 'live'; source: RealmSightSource; age: 0; details?: { gate: number; garrison: number; sieged: boolean } });

export interface RealmSightArea {
  point: Point;
  range: number;
  faction: number;
}

const cityPoints = new Map(atlas.provinces.map(({ id, gate }) => [id, gate]));
const harborPoints = new Map(atlas.provinces.flatMap(({ id, dock }) => dock ? [[id, dock] as const] : []));
const unknown: RealmCityIntel = { status: 'unknown', owner: undefined };

function viewerSources(state: RealmState, viewer: number) {
  return { ally: treatyPartner(state.diplomacy, viewer, 'alliance'), traders: new Set(treatyPartners(state.diplomacy, viewer, 'trade', state.round)) };
}

function sightAreas(state: RealmState, viewer: number, ally?: number): RealmSightArea[] {
  const canShare = (faction: number | null): faction is number => faction === viewer || faction === ally;
  const areas: RealmSightArea[] = [];
  const mist = new Set(state.cities.filter((city) => realmProvinceWeatherKind(state, city) === 'fog').map(({ id }) => id));
  const harbors = [...mist].flatMap((id) => {
    const dock = harborPoints.get(id);
    return dock ? [dock] : [];
  });
  const reduced = (range: number, obscured: boolean, faction?: number) => obscured
    ? Math.round(range * provinceWeatherRules.fogSightFactor) + factionTraditionBonus(faction, 'fog-vision') : range;
  const groundMist = (point: Point) => mist.size > 0 && mist.has(provinceAt(point)?.id ?? '');
  const harborMist = ([x, y]: Point) => harbors.some(([dx, dy]) => Math.hypot(x - dx, y - dy) <= provinceWeatherRules.fogHarborRadius);
  for (const { id, owner } of state.cities) if (canShare(owner)) {
    const range = 55 + factionTraditionBonus(owner, 'city-vision');
    areas.push({ point: cityPoints.get(id)!, range: reduced(range, mist.has(id), owner), faction: owner });
  }
  for (const army of state.armies) if (canShare(army.faction) && realmArmyOnLand(army)) {
    const range = heroSight(heroForGroup(state.heroes, army.id), army.faction === 4 ? 54 : 48);
    areas.push({ point: army.position, range: reduced(range, groundMist(army.position), army.faction), faction: army.faction });
  }
  for (const fleet of state.fleets) if (canShare(fleet.faction) && !fleet.held) {
    const range = heroSight(heroForGroup(state.heroes, fleet.id), 60 + factionTraditionBonus(fleet.faction, 'fleet-vision'));
    areas.push({ point: fleet.position, range: reduced(range, harborMist(fleet.position), fleet.faction), faction: fleet.faction });
  }
  for (const { position, range } of realmAgentVisionPoints(state, viewer)) {
    areas.push({ point: position, range: reduced(range, groundMist(position)), faction: viewer });
  }
  return areas;
}

export function realmSightAreas(state: RealmState, viewer: number): RealmSightArea[] {
  return sightAreas(state, viewer, treatyPartner(state.diplomacy, viewer, 'alliance'));
}

function sees(area: RealmSightArea, point: Point, concealment = 0): boolean {
  return Math.hypot(area.point[0] - point[0], area.point[1] - point[1]) <= area.range - concealment;
}

export function realmVisibleTo(state: RealmState, viewer: number, point: Point, concealment = 0): boolean {
  return realmSightAreas(state, viewer).some((area) => sees(area, point, concealment));
}

export function realmEventWitnesses(state: RealmState, point: Point, ...participants: (number | null)[]): number[] {
  return state.factions.filter(({ id, eliminated }) => participants.includes(id) || (!eliminated && realmVisibleTo(state, id, point))).map(({ id }) => id);
}

export function recordRealmCityCaptureIntel(state: RealmState, cityId: string, owner: number | null, witnesses: readonly number[]): void {
  for (const viewer of witnesses) {
    const cities = (state.cityIntel ??= {})[viewer] ??= {};
    cities[cityId] = { owner, round: state.round, source: 'capture' };
    const sightings = state.seen[viewer];
    if (sightings) state.seen[viewer] = sightings.filter(({ id, kind }) => id !== cityId || kind !== 'garrison');
  }
}

function recoverCityLoss(state: RealmState, viewer: number, cityId: string, since: number): RealmCityObservation | undefined {
  for (let index = state.log.length - 1; index >= 0; index--) {
    const { type, provinceId, round, capture, visibleTo, faction } = state.log[index];
    if (round < since) break;
    if (type !== 'capture' || provinceId !== cityId || !capture) continue;
    const participant = capture.from === viewer || capture.to === viewer || capture.actor === viewer;
    const witnessed = visibleTo ? visibleTo.includes(viewer) : faction === viewer;
    if (!participant && !witnessed) continue;
    if (capture.to !== viewer) return { owner: capture.to, round, source: 'capture' };
    break;
  }
}

const strength = (units: readonly RealmUnit[]) => units.reduce((sum, unit) => sum + unit.strength, 0);

function cityReport(state: RealmState, viewer: number, city: RealmCity, areas: readonly RealmSightArea[], traders: ReadonlySet<number>): RealmCityIntel {
  const position = cityPoints.get(city.id);
  let source: RealmSightSource | undefined;
  if (city.owner === viewer) source = 'own';
  else if (position && areas.some((area) => area.faction === viewer && sees(area, position))) source = 'vision';
  else if (position && areas.some((area) => sees(area, position))) source = 'alliance';
  else if (realmNinjaSpiesOn(state, viewer, city.id)) source = 'spy';
  else if (city.owner !== null && traders.has(city.owner)) source = 'trade';
  if (source) {
    const details = source === 'trade' ? undefined : { gate: city.gate, garrison: strength(city.garrison), sieged: Boolean(city.siegeArmyId) };
    return { status: 'live', owner: city.owner, source, round: state.round, age: 0, details };
  }
  const last = state.cityIntel?.[viewer]?.[city.id] ?? state.seen[viewer]?.find(({ id, kind }) => id === city.id && kind === 'garrison');
  // Old saves can remember a former holding as ours. Recover only ownership
  // that this viewer could have learned, even if it changed again out of sight.
  const memory = last?.owner === viewer ? recoverCityLoss(state, viewer, city.id, last.round) : last;
  if (!memory) return unknown;
  return { status: 'remembered', owner: memory.owner, round: memory.round, source: 'source' in memory ? memory.source : 'vision',
    age: Math.max(0, state.round - memory.round) };
}

export function realmCityIntel(state: RealmState, viewer: number, cityId: string): RealmCityIntel {
  const city = state.cities.find(({ id }) => id === cityId);
  if (!city) return unknown;
  const { ally, traders } = viewerSources(state, viewer);
  return cityReport(state, viewer, city, sightAreas(state, viewer, ally), traders);
}

export function realmCitiesIntel(state: RealmState, viewer: number): Record<string, RealmCityIntel> {
  const { ally, traders } = viewerSources(state, viewer);
  const areas = sightAreas(state, viewer, ally);
  return Object.fromEntries(state.cities.map((city) => [city.id, cityReport(state, viewer, city, areas, traders)]));
}

function armyConcealment(faction: number | null, position: Point) {
  return worldForestAt(position) ? (faction === 5 ? 6 : 3) : 0;
}

export function refreshRealmSight(state: RealmState): void {
  for (const { id } of state.factions.filter(({ eliminated }) => !eliminated)) {
    const { ally, traders } = viewerSources(state, id);
    const areas = sightAreas(state, id, ally);
    const observe = (point: Point, concealment = 0) => areas.some((area) => sees(area, point, concealment));
    const memory = (state.cityIntel ??= {})[id] ??= {};
    const present: RealmSighting[] = [
      ...state.armies.filter((army) => realmArmyOnLand(army) && army.faction !== id && observe(army.position,
        army.cityId || army.siegeCityId ? 0 : armyConcealment(army.faction, army.position)))
        .map((army) => ({ id: army.id, kind: 'army' as const, owner: army.faction, position: army.position, strength: strength(army.units), round: state.round, visible: true })),
      ...state.fleets.filter((fleet) => !fleet.held && fleet.faction !== id && observe(fleet.position))
        .map((fleet) => ({ id: fleet.id, kind: 'fleet' as const, owner: fleet.faction, position: fleet.position,
          strength: fleet.ships.reduce((sum, ship) => sum + ship.condition, 0), round: state.round, visible: true })),
    ];
    for (const city of state.cities) {
      const report = cityReport(state, id, city, areas, traders);
      if (report.status === 'unknown') delete memory[city.id];
      else memory[city.id] = { owner: report.owner, round: report.round, source: report.source };
      if (report.status === 'live' && report.details && city.owner !== id) {
        present.push({ id: city.id, kind: 'garrison', owner: city.owner, position: cityPoints.get(city.id)!,
          strength: report.details.garrison, round: state.round, visible: true });
      }
    }
    const fresh = new Set(present.map((item) => item.id));
    const old = (state.seen[id] ?? []).filter((item) => item.kind !== 'garrison' && !fresh.has(item.id) && state.round - item.round <= 2
      && !observe(item.position, item.kind === 'army' ? armyConcealment(item.owner, item.position) : 0));
    state.seen[id] = [...present, ...old.map((item) => ({ ...item, visible: false }))];
  }
}

const publicEvents = new Set<RealmLogEntry['type']>(['turn', 'elimination', 'victory']);

export function realmVisibleLog(state: RealmState, viewer: number): RealmLogEntry[] {
  return state.log.filter(({ type, faction, visibleTo }) => visibleTo ? visibleTo.includes(viewer) : faction === viewer || publicEvents.has(type));
}
