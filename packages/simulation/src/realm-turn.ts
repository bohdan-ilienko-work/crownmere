import { advanceRealmUprisings, realmCityJustRevolted } from './realm-rebellion';
import { realmFactionIdentity } from './realm-faction-identity';
import { atlas, worldTerrainVersion, findLandRoute, landCost, nearestWorldPosition, provinceAt, startingRealmProvinces, waterCost } from './atlas';
import type { Point } from './atlas';
import { planSettlement } from './settlement-plan';
import { advanceDiplomacy, canEnterLand, createDiplomacy, diplomaticStatus, hasTreaty, independenceAvailability, recordBlockade, tradePayout } from './diplomacy';
import type { Agreement, AgreementForecast } from './diplomacy';
import { factionTraditionBonus } from './faction-traditions';
import { assignHero, createHeroRoster, releaseHero } from './heroes';
import { calculateTrade, clearInvalidBlockades, fleetDockedAt, NAVAL_SHIPS, nearestFreeWater } from './naval';
import type { Blockade, Fleet, NavalPort, TradeIncome } from './naval';
import { atWar, authorizedRealmRoute, cityCount, directLegal, distance, province, realmArmyInContact, realmCanEnter, realmFaction, refreshRealmSight } from './realm-land';
import { realmCityKind, realmCityYield, realmRecruitOptions } from './realm-model';
import { cityFortification, cityGateCapacity, cityGuardKinds, cityPortTradeCapacity, cityProvision, cityTaxableDevelopmentIncome, developmentIncome, emptyProvinceStock,
  initialCityDevelopment, provinceCommodities, startingProvinceStock, syncCityGarrison } from './realm-development';
import type { CityDevelopment } from './realm-development';
import { allowsRealmDock, realmArmyOnLand } from './realm-model';
import type { RealmArmy, RealmCity, RealmConfig, RealmFaction, RealmLedger, RealmLogEntry, RealmState, RealmUnit } from './realm-model';
import { holdsRealmObjective, realmVictoryRounds } from './realm-objective';
import { consumeRealmArmyMovementAdjustment, prepareRealmAgents, releaseRealmArmyAgents } from './realm-agents';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { realmCitiesIntel, realmEventWitnesses } from './realm-intel';
import type { RealmCityIntel } from './realm-intel';
import { initializeRealmDynasties, prepareRealmDynastyTurn } from './realm-dynasty';
import { realmProvinceEventCatalog } from './realm-event-catalog';
import { adjustRealmProvinceEconomy, advanceRealmProvinceEvents, applyRealmFoodAndGrowth, realmProvinceEffectValue,
  reconcileRealmProvinceEvents, resolveBotProvinceEventChoices } from './realm-events';
import type { RealmProvinceNotice } from './realm-events';
import { advanceRealmNegotiations, payRealmTributes, tributeAmount } from './realm-negotiation';
import { advanceRealmTradeContracts, realmTradeContractText } from './realm-commerce';
import { collectRealmTradeRoutes } from './realm-trade-routes';
import { realmProvinceWeatherKind } from './realm-weather';
import { portTradeBlockade } from './realm-port-blockades';
import { advanceRealmDepartures, interruptRealmFleetPassage, interruptRealmPassage } from './realm-passage';
import { advanceRealmMarches, realmArmyMarchBudget, realmFleetMarchBudget, reconcileRealmMarchPermissions } from './realm-movement';
import { advanceRealmDispatches } from './realm-dispatch';
import { advanceRealmConstruction, refreshRealmConstruction } from './realm-construction';
import { refreshRealmTraining } from './realm-training';
import { planRealmStart, realmStartRole, selectRealmOpponents } from './realm-start';
import { prepareRealmBotTaxes, realmCityTaxIncome } from './realm-tax';

export { selectRealmOpponents } from './realm-start';

// The footprint is fixed by province, keep level and wall rank. A long siege
// should not rebuild a whole tactical map every time the armies end a turn.
const innerGates = new Map<string, { id: string; capacity: number } | null>();

function innerGateOf(city: RealmCity) {
  const level = city.development?.level ?? 1;
  const rank = city.development?.districts.walls ?? 0;
  if (level < 5 || rank < 2) return;
  const key = `${city.id}/${level}/${rank}`;
  if (!innerGates.has(key)) {
    const siege = planSettlement(city).siege;
    const gate = siege?.entries.find((entry) => entry.kind === 'gate' && entry.wall === 'front'
      && siege.walls?.some((wall) => wall.id === entry.wallId && wall.layer === 'inner'));
    innerGates.set(key, gate ? { id: gate.id, capacity: Math.ceil(100 * (gate.strengthFactor ?? 1)) } : null);
  }
  return innerGates.get(key);
}

function cityFieldDefenders(state: RealmState, city: RealmCity) {
  return state.armies.find((army) => army.id === city.armyId && army.faction === city.owner
    && army.cityId === city.id && realmArmyOnLand(army));
}

export function realmCityCanEnterWithoutBattle(state: RealmState, city: RealmCity): boolean {
  return !city.garrison.some(({ strength }) => strength > 0)
    && !cityFieldDefenders(state, city)?.units.some(({ strength }) => strength > 0);
}

function exhaustCityDefenders(state: RealmState, city: RealmCity, blockaded: boolean) {
  const garrisonLoss = blockaded ? 30 : 25;
  for (const unit of city.garrison) {
    unit.strength = Math.max(0, unit.strength - garrisonLoss);
    if (!unit.strength) delete unit.battles;
  }
  const army = cityFieldDefenders(state, city);
  if (!army) return;
  const armyLoss = blockaded ? 25 : 20;
  for (const unit of army.units) unit.strength = Math.max(0, unit.strength - armyLoss);
  army.units = army.units.filter(({ strength }) => strength > 0);
  if (!army.units.length) removeRealmArmy(state, army);
}

export function nextRealmId(state: RealmState, prefix: string): string {
  return `${prefix}-${state.serial++}`;
}

export function noteRealm(state: RealmState, type: RealmLogEntry['type'], text: string,
  faction: number | null = state.turn, visibleTo?: number[], details?: string,
  context?: Pick<RealmLogEntry, 'provinceId' | 'capture' | 'battleReport'>): void {
  state.log.push({ sequence: state.log.length + 1, round: state.round, faction, type, text, visibleTo, ...(details ? { details } : {}), ...context });
}

export function makeGarrison(city: string, strength: number, development?: CityDevelopment, capitalSeat = false): RealmUnit[] {
  return cityGuardKinds(city, development, capitalSeat).map((kind, index) => ({
    id: `${city}-${index < 2 ? kind : `guard-${index}`}`, kind, strength,
  }));
}

export function noteRealmProvinceEvent(state: RealmState, event: RealmProvinceNotice, faction: number) {
  const entry = event.kind && realmProvinceEventCatalog.find(item => item.kind === event.kind);
  const details = event.details ?? (entry ? [entry.description, ...(entry.cost ? entry.effects.map(e => e.label) : [])].join(' · ') : undefined);
  state.log.push({ sequence: state.log.length + 1, round: state.round, faction, type: 'event', text: event.text,
    visibleTo: [faction], provinceId: event.cityId, eventKind: event.kind, details });
}

export function buildRealmArmy(state: RealmState, faction: number, position: RealmArmy['position'], units: RealmUnit[], cityId: string | null, founding = false): RealmArmy {
  const id = nextRealmId(state, 'army');
  const hero = founding ? assignHero(state.heroes, { factionId: faction, profession: 'general', groupId: id, ownTurn: realmFaction(state, faction)?.turns ?? 0 }) : undefined;
  const army: RealmArmy = { id, faction, position, movement: 0, retreated: false, units, cityId, siegeCityId: null, commanderId: hero?.id ?? '' };
  state.armies.push(army);
  return army;
}

export function buildRealmFleet(state: RealmState, faction: number, position: Fleet['position'], ships: Fleet['ships']): Fleet {
  const id = nextRealmId(state, 'fleet');
  const hero = assignHero(state.heroes, { factionId: faction, profession: 'admiral', groupId: id, ownTurn: realmFaction(state, faction)?.turns ?? 0 });
  const fleet: Fleet = { id, faction, position, ships, movement: 0, retreated: false, commanderId: hero?.id ?? '' };
  state.fleets.push(fleet);
  return fleet;
}

export function clearRealmSiege(state: RealmState, army: RealmArmy) {
  const city = state.cities.find(({ id }) => id === army.siegeCityId);
  if (city?.siegeArmyId === army.id) city.siegeArmyId = null;
  army.siegeCityId = null;
  delete army.portBlockadePolicy;
}

export function leaveRealmCity(state: RealmState, army: RealmArmy) {
  const city = state.cities.find(({ id }) => id === army.cityId);
  if (city?.armyId === army.id) city.armyId = null;
  army.cityId = null;
}

export function removeRealmArmy(state: RealmState, army: RealmArmy, release = true) {
  releaseRealmArmyAgents(state, army);
  clearRealmSiege(state, army);
  leaveRealmCity(state, army);
  state.armies = state.armies.filter(({ id }) => id !== army.id);
  if (release) releaseHero(state.heroes, army.id, realmFaction(state, army.faction)?.turns ?? 0);
}

export function removeRealmFleet(state: RealmState, fleet: Fleet, release = true) {
  state.blockades = state.blockades.filter(({ fleetId }) => fleetId !== fleet.id);
  state.fleets = state.fleets.filter(({ id }) => id !== fleet.id);
  if (release) releaseHero(state.heroes, fleet.id, realmFaction(state, fleet.faction)?.turns ?? 0);
}

function armyHomePlacement(state: RealmState, army: RealmArmy, available: (point: Point) => boolean): Point | undefined {
  const homes = state.cities.filter(({ owner }) => owner === army.faction).map(({ id }) => province(id).gate)
    .sort((a, b) => distance(a, army.position) - distance(b, army.position));
  for (const home of homes) {
    const position = nearestWorldPosition(home, (point) => distance(home, point) >= 1 && available(point), 12);
    if (position) return position;
  }
}

function occupiedLand(state: RealmState, army: RealmArmy, point: Point): boolean {
  return state.armies.some((other) => realmArmyOnLand(other) && other.id !== army.id && distance(point, other.position) < 0.1);
}

export function relocateRealmPortFleet(state: RealmState, fleet: Fleet): void {
  const active = state.fleets.filter(({ id, held }) => !held && id !== fleet.id);
  const ports = realmPorts(state);
  const blocked = active.filter(({ faction }) => atWar(state, fleet.faction, faction)).map(({ position }) => position);
  const occupied = active.map(({ position }) => position);
  const forbiddenDocks = ports.filter(({ owner }) => !allowsRealmDock(state, fleet.faction, owner)).map(({ dock }) => dock);
  const restrictions = { blocked, occupied, forbiddenDocks };
  const free = (point: Point) => Number.isFinite(waterCost(point)) && blocked.every((other) => distance(point, other) > 8)
    && occupied.every((other) => distance(point, other) >= 0.1) && forbiddenDocks.every((other) => distance(point, other) >= 0.1);
  let destination = free(fleet.position) ? fleet.position : nearestFreeWater(fleet.position, restrictions);
  if (!destination) {
    const homes = ports.filter(({ owner }) => owner === fleet.faction)
      .sort((a, b) => distance(a.dock, fleet.position) - distance(b.dock, fleet.position) || a.id.localeCompare(b.id));
    for (const home of homes) {
      destination = free(home.dock) ? home.dock : nearestFreeWater(home.dock, restrictions);
      if (destination) break;
    }
  }
  const wasHeld = fleet.held;
  fleet.movement = 0;
  state.blockades = state.blockades.filter(({ fleetId }) => fleetId !== fleet.id);
  if (state.freeBlockade?.fleetId === fleet.id) delete state.freeBlockade;
  if (destination) {
    fleet.position = destination;
    delete fleet.held;
    if (wasHeld) noteRealm(state, 'naval', 'The fleet returned to the map.', fleet.faction, [fleet.faction]);
  } else {
    fleet.held = true;
    if (!wasHeld) noteRealm(state, 'naval', 'The fleet is waiting for a safe return point.', fleet.faction, [fleet.faction]);
  }
}

export function evictRealmGuests(state: RealmState, departing?: { from: number; to: number }): void {
  reconcileRealmMarchPermissions(state);
  const ownerAt = (point: Point) => {
    const region = provinceAt(point)?.id;
    return state.cities.find(({ id }) => id === region)?.owner ?? null;
  };
  const ordered = [...state.armies].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  for (const army of ordered) {
    if (!realmArmyOnLand(army)) continue;
    const originOwner = ownerAt(army.position);
    const leavingWarPartner = departing && ((army.faction === departing.from && originOwner === departing.to)
      || (army.faction === departing.to && originOwner === departing.from));
    if (!leavingWarPartner) {
      if (originOwner && !canEnterLand(state.diplomacy, army.faction, originOwner)) interruptRealmPassage(state, army, originOwner);
      continue;
    }
    // A surprise declaration still separates former partners before hostilities.
    delete army.marchOrder;
    delete army.dispatch;
    const hostile = state.armies.filter((other) => realmArmyOnLand(other) && other.id !== army.id && !other.cityId && other.faction !== originOwner
      && atWar(state, army.faction, other.faction));
    const allowed = (point: Point) => realmCanEnter(state, army.faction, point)
      && (!leavingWarPartner || ownerAt(point) !== originOwner)
      && hostile.every((other) => distance(other.position, point) > 8);
    const available = (point: Point) => allowed(point) && !occupiedLand(state, army, point);
    let destination: Point | undefined;
    for (let radius = 1; radius <= 96 && !destination; radius += 1) {
      for (let bearing = 0; bearing < 360; bearing += 15) {
        const angle = bearing * Math.PI / 180;
        const point: Point = [army.position[0] + Math.cos(angle) * radius, army.position[1] + Math.sin(angle) * radius];
        if (!available(point)) continue;
        const usable = directLegal(army.position, point, (sample) => {
          if (!Number.isFinite(landCost(sample))) return false;
          if (hostile.some((other) => distance(other.position, sample) <= 8 && distance(other.position, sample) < distance(other.position, army.position))) return false;
          return allowed(sample) || ownerAt(sample) === originOwner;
        });
        if (usable) { destination = point; break; }
      }
    }
    destination ??= armyHomePlacement(state, army, available);
    leaveRealmCity(state, army);
    clearRealmSiege(state, army);
    delete army.marchPath;
    army.movement = 0;
    if (destination) {
      army.position = destination;
      noteRealm(state, 'diplomacy', 'The army withdrew from the closed province.', army.faction, [army.faction]);
    } else {
      army.held = true;
      noteRealm(state, 'diplomacy', 'The army is waiting for a safe return point.', army.faction, [army.faction]);
    }
  }
  const ports = realmPorts(state);
  for (const fleet of state.fleets) {
    const closed = ports.find(({ owner, dock }) => fleetDockedAt(fleet, dock) && !allowsRealmDock(state, fleet.faction, owner));
    if (fleet.held || !closed) continue;
    if (closed.owner && !departing) interruptRealmFleetPassage(state, fleet, closed.owner, closed.id);
    delete fleet.marchOrder;
    relocateRealmPortFleet(state, fleet);
  }
}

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

function repairCity(state: RealmState, city: RealmCity) {
  if (city.siegeArmyId) return;
  const bonus = city.owner === null ? 0 : realmProvinceEffectValue(state, city.owner, city.id, 'gate-repair');
  const repair = Math.max(0, cityFortification(city).repair + bonus + factionTraditionBonus(city.owner, 'gate-repair'));
  city.gate = Math.min(cityGateCapacity(city), city.gate + repair);
  for (const key of ['flankGateDamage', 'fortificationDamage'] as const) {
    const damageBySection = city[key];
    if (!damageBySection) continue;
    for (const [id, damage] of Object.entries(damageBySection)) {
      if (damage > repair) damageBySection[id] = damage - repair;
      else delete damageBySection[id];
    }
    if (!Object.keys(damageBySection).length) delete city[key];
  }
  const { hunger, weather } = cityProvision(city);
  const care = city.owner === null ? 0 : realmProvinceEffectValue(state, city.owner, city.id, 'garrison-recovery');
  if ((weather !== 'illness' || care > 0) && !hunger && !realmCityJustRevolted(state, city.id)) {
    for (const unit of city.garrison) unit.strength = Math.min(100, unit.strength + 25 + care);
  }
}

export function finishRealmPreparation(state: RealmState, ledger: RealmLedger): void {
  const faction = realmFaction(state, state.turn)!;
  faction.gold -= ledger.landUpkeep + ledger.fleetUpkeep;
  faction.ledger = ledger;
  for (const army of state.armies.filter((army) => army.faction === faction.id)) {
    if (army.embarkedOn) {
      army.movement = 0;
      army.retreated = false;
      continue;
    }
    if (army.held) {
      const position = armyHomePlacement(state, army, (point) => realmCanEnter(state, army.faction, point)
        && !occupiedLand(state, army, point) && !realmArmyInContact(state, { ...army, position: point, held: undefined }));
      if (!position) {
        army.movement = 0;
        continue;
      }
      army.position = position;
      delete army.held;
      noteRealm(state, 'march', 'The army returned to the map.', army.faction, [army.faction]);
    }
    const region = army.cityId ?? (state.provinceEffects?.length ? provinceAt(army.position)?.id : undefined);
    const localReadiness = region ? realmProvinceEffectValue(state, faction.id, region, 'army-movement') : 0;
    army.movement = realmArmyMarchBudget(faction.id) + consumeRealmArmyMovementAdjustment(state, army, faction.turns) + localReadiness;
    army.retreated = false;
    const city = state.cities.find(({ id, siegeArmyId }) => id === army.siegeCityId && siegeArmyId === army.id);
    if (!city || !atWar(state, army.faction, city.owner)) continue;
    const blockaded = state.blockades.some(({ portId, fleetId }) => portId === city.id
      && state.fleets.some((fleet) => !fleet.held && fleet.id === fleetId && fleet.faction === faction.id));
    const resistance = cityFortification(city).siegeResistance + factionTraditionBonus(city.owner, 'siege-resistance');
    // Only the strongest bombardment contributes, so stacking batteries cannot replace a sustained siege.
    const bombardment = army.units.reduce((strongest, { kind, strength }) => {
      const pressure = kind === 'TREB' ? 14 : kind === 'CAT' ? 8 : 0;
      return Math.max(strongest, Math.round(pressure * strength / 100));
    }, 0);
    const damage = Math.max(10, (blockaded ? 35 : 25) - resistance) + bombardment;
    const capacity = cityGateCapacity(city);
    // Once the outer gate is half ruined, siege crews can reach the inner gate.
    const innerDamage = Math.max(0, damage - Math.max(0, city.gate - capacity / 2));
    const inner = !state.tutorial && innerDamage > 0 ? innerGateOf(city) : undefined;
    const exhaustedGates = city.gate === 0 && (!inner || (city.flankGateDamage?.[inner.id] ?? 0) >= inner.capacity);
    city.gate = Math.max(0, city.gate - damage);
    let status = `${province(city.id).name} · Gates ${city.gate} / ${capacity}`;
    if (inner) {
      const losses = city.flankGateDamage ??= {};
      losses[inner.id] = Math.min(inner.capacity, (losses[inner.id] ?? 0) + innerDamage);
      status += ` · Citadel gates ${inner.capacity - losses[inner.id]} / ${inner.capacity}`;
    }
    if (!state.tutorial && exhaustedGates && !realmCityCanEnterWithoutBattle(state, city)) {
      exhaustCityDefenders(state, city, blockaded);
      status += realmCityCanEnterWithoutBattle(state, city) ? ' · the defenders surrendered.' : ' · the defenders are growing weaker.';
    }
    noteRealm(state, 'siege', status, faction.id,
      realmEventWitnesses(state, province(city.id).gate, faction.id, city.owner), undefined, { provinceId: city.id });
  }
  for (const fleet of state.fleets.filter((fleet) => fleet.faction === faction.id)) {
    if (fleet.held) relocateRealmPortFleet(state, fleet);
    if (fleet.held) continue;
    const harbor = state.provinceEffects?.length ? state.cities.find((city) => city.owner === faction.id
      && province(city.id).dock && fleetDockedAt(fleet, province(city.id).dock!)) : undefined;
    fleet.movement = realmFleetMarchBudget(faction.id) + (harbor ? realmProvinceEffectValue(state, faction.id, harbor.id, 'fleet-movement') : 0);
    fleet.retreated = false;
  }
  for (const city of state.cities.filter(({ owner }) => owner === faction.id)) {
    repairCity(state, city);
    if (!city.siegeArmyId) syncCityGarrison(city, state.armies.find(({ id }) => id === city.armyId)?.units.length ?? 0);
    city.servicesTurn = state.turnSerial;
    city.servicesBlocked = Boolean(city.siegeArmyId);
    city.marineBlocked = state.blockades.some(({ portId }) => portId === city.id);
    city.recruitUsed = false;
    city.refillUsed = false;
    city.shipRefillUsed = false;
  }
  state.phase = 'orders';
  for (const event of resolveBotProvinceEventChoices(state)) noteRealmProvinceEvent(state, event, faction.id);
  advanceRealmDepartures(state, faction.id);
  advanceRealmMarches(state, faction.id);
  advanceRealmDispatches(state, faction.id);
  refreshRealmTraining(state, true);
  refreshRealmConstruction(state);
  prepareRealmAgents(state, faction.id);
  refreshRealmSight(state);
  for (const { contract, gold } of advanceRealmTradeContracts(state, faction.id)) {
    ledger.net += gold;
    const status = contract.status === 'paused' ? 'Delivery paused'
      : contract.status === 'terminated' ? 'Contract ended'
        : contract.status === 'completed' ? 'Contract fulfilled' : 'Delivery complete';
    noteRealm(state, 'naval', `${status} · ${realmTradeContractText(contract)}`, contract.faction, [contract.faction, contract.partnerId]);
  }
  noteRealm(state, 'income', `Treasury ${ledger.net >= 0 ? '+' : ''}${ledger.net}, reserves +${ledger.reserves + (ledger.supportReserves ?? 0)}.`, faction.id, [faction.id]);
}

function beginRealmTurn(state: RealmState) {
  const faction = realmFaction(state, state.turn)!;
  state.turnSerial++;
  state.botActions = 0;
  state.botGroups = {};
  state.firstOrder = false;
  faction.turns++;
  reconcileRealmProvinceEvents(state);
  prepareRealmDynastyTurn(state, faction.id);
  for (const event of advanceRealmProvinceEvents(state, faction.id)) noteRealmProvinceEvent(state, event, faction.id);
  for (const city of state.cities.filter(({ owner }) => owner === faction.id)) {
    advanceRealmConstruction(state, city);
  }
  prepareRealmBotTaxes(state, faction.id);
  const ledger = realmIncome(state, faction.id, true);
  faction.ledger = ledger;
  faction.gold += ledger.gold + (ledger.supportGold ?? 0) + ledger.portIncome + ledger.treatyIncome;
  faction.reserves += ledger.reserves + (ledger.supportReserves ?? 0);
  if (ledger.production) {
    const stock = faction.stock ??= emptyProvinceStock();
    for (const item of provinceCommodities) stock[item] += ledger.production[item];
  }
  collectRealmTradeRoutes(state, faction.id, ledger);
  const tributes = payRealmTributes(state, faction.id);
  if (tributes.length) {
    ledger.tributePaid = tributes.reduce((sum, payment) => sum + (payment.paid && !payment.resource ? payment.gold : 0), 0);
    ledger.foodTributePaid = tributes.reduce((sum, payment) => sum + (payment.paid && payment.resource === 'food' ? payment.gold : 0), 0);
    ledger.net -= ledger.tributePaid;
    for (const { from, to, gold, resource, paid } of tributes) {
      const fromName = realmFactionIdentity(from)?.name ?? '';
      const toName = realmFactionIdentity(to)?.name ?? '';
      if (paid && resource && resource !== 'food') {
        const deliveries = ledger.materialTributePaid ??= {};
        deliveries[resource] = (deliveries[resource] ?? 0) + gold;
      }
      const amount = tributeAmount(gold, resource);
      noteRealm(state, 'diplomacy', paid ? `${fromName} → ${toName} · Payment of ${amount}.`
        : `${fromName} misses a payment of ${amount}. The agreement has ended.`, from, [from, to]);
    }
    if (tributes.some(({ paid }) => !paid)) evictRealmGuests(state);
  }
  for (const event of applyRealmFoodAndGrowth(state, faction.id)) noteRealmProvinceEvent(state, event, faction.id);
  advanceRealmUprisings(state, faction.id);
  noteRealm(state, 'turn', `Turn started · ${realmFactionIdentity(faction.id)?.name}.`);
  if (faction.gold < ledger.landUpkeep + ledger.fleetUpkeep) {
    state.phase = 'deficit';
    return;
  }
  finishRealmPreparation(state, ledger);
}

export function nextRealmOpener(state: RealmState): number {
  const living = state.factions.filter(({ eliminated }) => !eliminated).map(({ id }) => id).sort((a, b) => a - b);
  return living.find((id) => id > state.opener) ?? living[0] ?? state.opener;
}

function finishRealmRound(state: RealmState): boolean {
  for (const city of state.cities.filter(({ owner }) => owner === null)) repairCity(state, city);
  for (const faction of state.factions.filter(({ eliminated }) => !eliminated)) {
    if (!holdsRealmObjective(state, faction.id)) {
      faction.streak = 0;
      faction.streakSince = null;
      continue;
    }
    faction.streakSince ??= state.log.length + 1;
    faction.streak++;
    noteRealm(state, 'streak', `Capital and provinces held for ${faction.streak} of ${realmVictoryRounds} rounds.`, faction.id);
  }
  const victors = state.factions.filter(({ streak }) => streak >= realmVictoryRounds).sort((a, b) => cityCount(state, b.id) - cityCount(state, a.id)
    || (a.streakSince ?? Infinity) - (b.streakSince ?? Infinity) || a.id - b.id);
  if (!victors.length) return false;
  state.winner = victors[0].id;
  state.phase = 'finished';
  noteRealm(state, 'victory', 'The imperial capital has been held. Campaign won.', state.winner);
  return true;
}

export function advanceRealmTurn(state: RealmState): void {
  delete state.freeBlockade;
  for (const army of state.armies.filter(({ faction }) => faction === state.turn)) army.movement = 0;
  for (const fleet of state.fleets.filter(({ faction }) => faction === state.turn)) fleet.movement = 0;
  state.queue = state.queue.slice(1).filter((id) => !realmFaction(state, id)?.eliminated);
  if (!state.queue.length) {
    if (finishRealmRound(state)) return;
    state.round++;
    if (!state.tutorial && state.eventSeed === undefined) state.weatherExtrasFromRound ??= state.round;
    state.opener = nextRealmOpener(state);
    const living = state.factions.filter(({ eliminated }) => !eliminated).map(({ id }) => id).sort((a, b) => a - b);
    state.queue = [...living.filter((id) => id >= state.opener), ...living.filter((id) => id < state.opener)];
    advanceDiplomacy(state.diplomacy, state.round, living);
    advanceRealmNegotiations(state);
    for (const army of state.armies) {
      const target = state.cities.find(({ id }) => id === army.siegeCityId);
      if (target && !atWar(state, army.faction, target.owner)) clearRealmSiege(state, army);
    }
    state.blockades = clearInvalidBlockades(state.blockades, realmPorts(state), state.fleets, (a, b) => atWar(state, a, b));
    evictRealmGuests(state);
  }
  state.turn = state.queue[0];
  beginRealmTurn(state);
}

export function initializeRealm(config: RealmConfig): RealmState {
  const player = config.tutorial ? 1 : config.player;
  if (!atlas.factions.some(({ id }) => id === player)) throw new RangeError(`Unknown faction ${player}`);
  const opening = planRealmStart(config);
  const roster = opening?.roster ?? [player, ...(config.tutorial ? [4] : selectRealmOpponents(player, config.opponents, config.opponentCount))].sort((a, b) => a - b);
  const queue = opening ? [...roster.filter((id) => id >= player), ...roster.filter((id) => id < player)] : roster;
  const factions: RealmFaction[] = roster.map((id) => ({ id, gold: 260, reserves: 55, streak: 0, streakSince: null, eliminated: false, turns: 0, ledger: null,
    ...(config.tutorial ? {} : { stock: startingProvinceStock() }) }));
  const active = atlas.factions.filter(({ id }) => roster.includes(id));
  const seats = new Set(active.map(({ capital }) => capital));
  const cityOwners = new Map(active
    .flatMap((faction) => (config.tutorial ? faction.startIfActive : startingRealmProvinces(faction.id)).map((id) => [id, faction.id] as const)));
  const cities: RealmCity[] = atlas.provinces.map(({ id, type }) => {
    const capitalSeat = type !== 'capital' && seats.has(id);
    const development = config.tutorial ? undefined : initialCityDevelopment(id, capitalSeat);
    return { id, ...(capitalSeat ? { capitalSeat: true as const } : {}), owner: opening ? opening.owners[id] : cityOwners.get(id) ?? null,
      gate: cityGateCapacity({ id }), garrison: makeGarrison(id, 100, development, capitalSeat), armyId: null, siegeArmyId: null,
      servicesTurn: 0, recruitUsed: false, refillUsed: false, shipRefillUsed: false, servicesBlocked: false, marineBlocked: false, development };
  });
  const state: RealmState = {
    format: 1, mapVersion: worldTerrainVersion, player, difficulty: config.tutorial ? 'calm' : config.difficulty ?? 'current', tutorial: config.tutorial ?? false,
    ...(opening ? { campaignStart: opening.start } : {}),
    round: 1, opener: queue[0], turn: queue[0], queue, turnSerial: 0, phase: 'orders', firstOrder: false,
    factions, cities, armies: [], fleets: [], blockades: [], diplomacy: opening?.diplomacy ?? createDiplomacy(roster), heroes: createHeroRoster(roster),
    pending: null, report: null, winner: null, seen: {},
    cityIntel: config.tutorial ? { [player]: { P03: { owner: null, round: 1, source: 'vision' } } } : {},
    log: [], applied: [], serial: 1, botActions: 0, botGroups: {},
  };
  for (const faction of active) {
    const capital = province(faction.capital);
    const town = state.cities.find(({ id }) => id === capital.id)!;
    const minor = realmStartRole(faction.id) === 'minor';
    const kinds: readonly RealmUnit['kind'][] = minor ? capital.dock ? ['L'] : ['L', 'P'] : ['L', 'L', 'P', 'B'];
    const army = buildRealmArmy(state, faction.id, capital.gate, kinds
      .map((kind) => ({ id: nextRealmId(state, 'unit'), kind, strength: 100 })), capital.id, true);
    town.armyId = army.id;
    if (capital.dock) buildRealmFleet(state, faction.id, capital.dock, Array.from({ length: minor ? 1 : 2 },
      () => ({ id: nextRealmId(state, 'ship'), kind: 'boat', condition: 100 })));
  }
  initializeRealmDynasties(state);
  beginRealmTurn(state);
  return state;
}
