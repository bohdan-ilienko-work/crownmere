import { findLandRoute, provinceAt } from './atlas';
import type { Point } from './atlas';
import {
  canEnterLand, diplomaticStatus, hasTreaty, independenceAvailability, recordBlockade, tradePayout,
} from './diplomacy';
import type { Agreement, AgreementForecast } from './diplomacy';
import { factionTraditionBonus } from './faction-traditions';
import { calculateTrade, fleetDockedAt, NAVAL_SHIPS } from './naval';
import type { Blockade, NavalPort, TradeIncome } from './naval';
import { cityPortTradeCapacity, cityTaxableDevelopmentIncome, developmentIncome } from './realm-development';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { adjustRealmProvinceEconomy } from './realm-events';
import { realmCitiesIntel, realmEventWitnesses } from './realm-intel';
import type { RealmCityIntel } from './realm-intel';
import { noteRealm } from './realm-journal';
import { atWar, authorizedRealmRoute, directLegal, distance, province } from './realm-land';
import { realmArmyOnLand, realmCityKind, realmCityYield, realmRecruitOptions } from './realm-model';
import type { RealmLedger, RealmState } from './realm-model';
import { portTradeBlockade } from './realm-port-blockades';
import { realmCityTaxIncome } from './realm-tax';
import { realmProvinceWeatherKind } from './realm-weather';

export function realmPorts(state: RealmState, observer?: number, includeRemembered = false): NavalPort[] {
  const known = observer === undefined ? undefined : realmCitiesIntel(state, observer);
  return state.cities.flatMap((city) => {
    const { id, owner } = city;
    const dock = province(id).dock;
    if (!dock) return [];
    const report = known?.[id];
    if (known && report?.status !== 'live' && !(includeRemembered && report?.status === 'remembered')) return [];
    const capacity = !known || report?.status === 'live' && report.details
      ? cityPortTradeCapacity(city, realmProvinceWeatherKind(state, city) ?? null) : 1;
    const tradeBlockade = portTradeBlockade(state, id, observer);
    return [{ id, owner: report ? report.owner ?? null : owner, dock, ...(capacity === 1 ? {} : { capacity }),
      ...(tradeBlockade ? { tradeBlockade } : {}) }];
  });
}

export function fleetAtPort(state: RealmState, cityId: string, faction: number) {
  const dock = province(cityId).dock;
  return dock ? state.fleets.find((fleet) => !fleet.held && fleet.faction === faction && fleetDockedAt(fleet, dock)) : undefined;
}

export function noteRealmBlockade(state: RealmState, { portId, fleetId }: Blockade, eventId: string): void {
  const city = state.cities.find(({ id }) => id === portId);
  const fleet = state.fleets.find(({ id }) => id === fleetId);
  if (!city || !fleet) return;
  city.marineBlocked = true;
  if (city.owner !== null) recordBlockade(state.diplomacy, city.owner, fleet.faction, portId, eventId);
  noteRealm(state, 'naval', `${province(portId).name} · port blockade.`, fleet.faction,
    realmEventWitnesses(state, fleet.position, fleet.faction, city.owner));
}

function closeToVoyage(point: Point, path: Point[]) {
  return path.slice(1).some((end, index) => {
    const start = path[index];
    const x = end[0] - start[0];
    const z = end[1] - start[1];
    const length = x * x + z * z;
    const fraction = length ? Math.max(0, Math.min(1, ((point[0] - start[0]) * x + (point[1] - start[1]) * z) / length)) : 0;
    return distance(point, [start[0] + x * fraction, start[1] + z * fraction]) <= 12;
  });
}

function receiveRiverPost(state: RealmState, routes: Point[][]): void {
  const found = state.fleets.filter((fleet) => !fleet.held && fleet.faction !== 2 && routes.some((path) => closeToVoyage(fleet.position, path)));
  if (!found.length) return;
  const sightings = (state.seen[2] ?? []).filter(({ id }) => !found.some((fleet) => fleet.id === id));
  for (const fleet of found) {
    sightings.push({ id: fleet.id, kind: 'fleet', owner: fleet.faction, position: fleet.position, round: state.round,
      visible: false, strength: fleet.ships.reduce((sum, ship) => sum + ship.condition, 0) });
  }
  state.seen[2] = sightings;
  noteRealm(state, 'naval', `River Post · ${found.length} flotillas spotted.`, 2, [2]);
}

function knowsWar(state: RealmState, observer: number, a: number, b: number): boolean {
  return a === observer || b === observer ? diplomaticStatus(state.diplomacy, a, b) === 'war'
    : realmDiplomaticIntel(state, observer, a, b)?.pair.status === 'war';
}

export function realmKnownCommonEnemy(state: RealmState, observer: number, a: number, b: number): boolean {
  return state.diplomacy.factionIds.some((enemy) => enemy !== a && enemy !== b
    && knowsWar(state, observer, a, enemy) && knowsWar(state, observer, b, enemy));
}

export function realmIndependenceForecast(state: RealmState, vassal: number, suzerain: number, confirmBreach = false) {
  return independenceAvailability(state.diplomacy, vassal, suzerain, confirmBreach);
}

function addPortTradition(faction: number, trade: TradeIncome): TradeIncome {
  const bonus = trade.portIncome > 0 ? factionTraditionBonus(faction, 'port-income') : 0;
  return bonus ? { ...trade, income: trade.income + bonus, portIncome: trade.portIncome + bonus } : trade;
}

export function forecastRealmTrade(state: RealmState, faction: number, observer = faction): TradeIncome {
  const visible = new Set((state.seen[observer] ?? []).filter(({ kind, visible }) => kind === 'fleet' && visible).map(({ id }) => id));
  const fleets = state.fleets.filter(({ id, faction, held }) => !held && (faction === observer || visible.has(id)));
  const trade = calculateTrade(faction, realmPorts(state, observer), fleets, (a, b) => a !== null && b !== null && knowsWar(state, observer, a, b), state.blockades,
    (a, b) => {
      if (a === observer || b === observer) return hasTreaty(state.diplomacy, a, b, 'trade', state.round);
      const report = realmDiplomaticIntel(state, observer, a, b);
      return report?.quality === 'full' && report.pair.treaties.some(({ kind, terminatesAfter, compactId }) => kind === 'trade'
        && (terminatesAfter ?? Infinity) >= state.round
        && (report.compacts.find(({ id }) => id === compactId)?.termination?.effectiveRound ?? Infinity) > state.round);
    });
  return addPortTradition(faction, trade);
}

function incomeLedger(state: RealmState, faction: number, trade: TradeIncome): RealmLedger {
  const development = adjustRealmProvinceEconomy(state, faction, developmentIncome(state, faction));
  let gold = development.levelIncome;
  let reserves = 0;
  let taxGold = 0;
  let taxDelta = 0;
  for (const city of state.cities.filter(({ owner }) => owner === faction)) {
    const [cityGold, cityReserves] = realmCityYield[realmCityKind(city, province(city.id).type)];
    if (state.tutorial) gold += cityGold;
    else {
      const localTax = realmCityTaxIncome(state, city);
      gold += localTax.gold - cityTaxableDevelopmentIncome(city);
      taxGold += localTax.gold;
      taxDelta += localTax.gold - localTax.baseGold;
    }
    reserves += city.plunderedRound !== undefined && state.round - city.plunderedRound < 3 ? Math.floor(cityReserves / 2) : cityReserves;
  }
  const landUpkeep = state.armies.filter((army) => army.faction === faction).flatMap(({ units }) => units)
    .reduce((sum, unit) => sum + realmRecruitOptions[unit.kind].upkeep, 0);
  const fleetUpkeep = state.fleets.filter((fleet) => fleet.faction === faction).flatMap(({ ships }) => ships)
    .reduce((sum, ship) => sum + NAVAL_SHIPS[ship.kind].upkeep, 0);
  const { portIncome, treatyIncome, voyages } = trade;
  return { gold, reserves, portIncome, treatyIncome, landUpkeep, fleetUpkeep,
    ...(state.tutorial ? {} : { ...development, taxGold, taxDelta }),
    net: gold + development.supportGold + portIncome + treatyIncome - landUpkeep - fleetUpkeep, voyages, round: state.round };
}

export function forecastRealmIncome(state: RealmState, faction: number): RealmLedger {
  return incomeLedger(state, faction, forecastRealmTrade(state, faction));
}

function passageShortensRoute(state: RealmState, evaluator: number, other: number, known: Record<string, RealmCityIntel>): boolean {
  if (canEnterLand(state.diplomacy, evaluator, other)) return false;
  const targets = Object.entries(known).flatMap(([id, { owner }]) => owner !== undefined && atWar(state, evaluator, owner) ? [province(id).gate] : []);
  const armies = state.armies.filter((army) => army.faction === evaluator && !army.siegeCityId && realmArmyOnLand(army));
  for (const { position } of armies) {
    const nearby = targets.filter((gate) => distance(position, gate) <= 165)
      .sort((a, b) => distance(position, a) - distance(position, b)).slice(0, 3);
    for (const target of nearby) {
      const natural = findLandRoute(position, target);
      if (!natural) continue;
      let touchesOther = false;
      const usable = natural.points.slice(1).every((point, index) => directLegal(natural.points[index], point, (sample) => {
        const owner = known[provinceAt(sample)?.id ?? '']?.owner ?? null;
        if (owner === other) touchesOther = true;
        return owner === other || canEnterLand(state.diplomacy, evaluator, owner);
      }, 2));
      if (!usable || !touchesOther) continue;
      const current = authorizedRealmRoute(state, evaluator, position, target, undefined, known);
      if (!current || natural.cost < current.cost - 0.01) return true;
    }
  }
  return false;
}

export function realmAgreementForecast(state: RealmState, evaluator: number, other: number, treaty?: Agreement, observer = evaluator): AgreementForecast {
  const known = realmCitiesIntel(state, observer);
  const forecast: AgreementForecast = { otherCities: Object.values(known).filter(({ owner }) => owner === other).length };
  if (!treaty || treaty === 'alliance' || treaty === 'nonaggression') forecast.sharedEnemy = realmKnownCommonEnemy(state, observer, evaluator, other);
  if (!treaty || treaty === 'trade') {
    forecast.openPorts = { [evaluator]: forecastRealmTrade(state, evaluator, observer).voyages.filter(({ income }) => income > 0).length,
      [other]: forecastRealmTrade(state, other, observer).voyages.filter(({ income }) => income > 0).length };
  }
  if ((!treaty || treaty === 'passage') && evaluator === observer) forecast.shorterRoute = passageShortensRoute(state, evaluator, other, known);
  if ((!treaty || treaty === 'peace') && (observer === evaluator || observer === other)) {
    forecast.recentLoss = state.diplomacy.memories.some(({ kind, from, to, round }) =>
      kind === 'capture' && from === evaluator && to === other && round >= state.round - 1);
  }
  if ((!treaty || treaty === 'truce') && (observer === evaluator || observer === other)) {
    forecast.underSiege = state.cities.some((city) => known[city.id].owner === evaluator && state.armies.some(({ id, faction }) =>
      id === city.siegeArmyId && faction === other));
  }
  return forecast;
}

export function realmIncome(state: RealmState, faction: number, recordPayout = false): RealmLedger {
  const ports = realmPorts(state);
  const war = (a: number, b: number) => atWar(state, a, b);
  const trade = calculateTrade(faction, ports, state.fleets.filter(({ held }) => !held), war, state.blockades,
    (a, b) => hasTreaty(state.diplomacy, a, b, 'trade', state.round));
  if (recordPayout) {
    const portCount = trade.voyages.filter(({ income }) => income > 0).length;
    const openPorts = Object.fromEntries(trade.treatyPartners.map((id) => [id, 1]));
    tradePayout(state.diplomacy, faction, { ...openPorts, [faction]: portCount }, state.round);
    if (faction === 2) receiveRiverPost(state, trade.voyages.flatMap(({ route }) => route ? [route.points] : []));
  }
  return incomeLedger(state, faction, addPortTradition(faction, trade));
}
