import { atlas, worldTerrainVersion, landCost, provinceAt } from './atlas';
import type { Point } from './atlas';
import { advanceDiplomacy, createDiplomacy, tradePayout, treatyPartner } from './diplomacy';
import { assignHero, createHeroRoster, releaseHero } from './heroes';
import { calculateTrade, clearInvalidBlockades, NAVAL_SHIPS } from './naval';
import type { Fleet, NavalPort } from './naval';
import { atWar, cityCount, directLegal, distance, province, realmCanEnter, realmFaction, refreshRealmSight } from './realm-land';
import { realmCityYield, realmRecruitOptions } from './realm-model';
import type { RealmArmy, RealmCity, RealmConfig, RealmFaction, RealmLedger, RealmLogEntry, RealmState, RealmUnit } from './realm-model';

export function nextRealmId(state: RealmState, prefix: string): string {
  return `${prefix}-${state.serial++}`;
}

export function noteRealm(state: RealmState, type: RealmLogEntry['type'], text: string,
  faction: number | null = state.turn, visibleTo?: number[]): void {
  state.log.push({ sequence: state.log.length + 1, round: state.round, faction, type, text, visibleTo });
}

export function makeGarrison(city: string, strength: number): RealmUnit[] {
  const result: RealmUnit[] = [{ id: `${city}-P`, kind: 'P', strength }];
  if (province(city).type === 'capital') result.push({ id: `${city}-B`, kind: 'B', strength });
  return result;
}

export function buildRealmArmy(state: RealmState, faction: number, position: RealmArmy['position'], units: RealmUnit[], cityId: string | null): RealmArmy {
  const id = nextRealmId(state, 'army');
  const hero = assignHero(state.heroes, { factionId: faction, profession: 'general', groupId: id, ownTurn: realmFaction(state, faction)?.turns ?? 0 });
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
}

export function leaveRealmCity(state: RealmState, army: RealmArmy) {
  const city = state.cities.find(({ id }) => id === army.cityId);
  if (city?.armyId === army.id) city.armyId = null;
  army.cityId = null;
}

export function removeRealmArmy(state: RealmState, army: RealmArmy, release = true) {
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

export function evictRealmGuests(state: RealmState, departing?: { from: number; to: number }): void {
  const ownerAt = (point: Point) => {
    const region = provinceAt(point)?.id;
    return state.cities.find(({ id }) => id === region)?.owner ?? null;
  };
  const ordered = [...state.armies].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  for (const army of ordered) {
    const originOwner = ownerAt(army.position);
    const leavingWarPartner = departing && ((army.faction === departing.from && originOwner === departing.to)
      || (army.faction === departing.to && originOwner === departing.from));
    if (!leavingWarPartner && realmCanEnter(state, army.faction, army.position)) continue;
    const hostile = state.armies.filter((other) => other.id !== army.id && !other.cityId && other.faction !== originOwner
      && atWar(state, army.faction, other.faction));
    const allowed = (point: Point) => realmCanEnter(state, army.faction, point)
      && (!leavingWarPartner || ownerAt(point) !== originOwner)
      && hostile.every((other) => distance(other.position, point) > 8);
    const available = (point: Point) => allowed(point) && !state.armies.some((other) => other.id !== army.id && distance(point, other.position) < 0.1);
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
    if (!destination) {
      const homes = state.cities.filter(({ owner }) => owner === army.faction).map(({ id }) => province(id).gate)
        .sort((a, b) => distance(a, army.position) - distance(b, army.position));
      for (const home of homes) {
        destination = [home, ...([[-2, 0], [2, 0], [0, -2], [0, 2]] as const).map(([x, z]) => [home[0] + x, home[1] + z] as const)].find(available);
        if (destination) break;
      }
    }
    if (!destination) continue;
    leaveRealmCity(state, army);
    clearRealmSiege(state, army);
    army.position = destination;
    army.movement = 0;
    noteRealm(state, 'diplomacy', 'Армия выведена из закрытой провинции.', army.faction, [army.faction]);
  }
}

export function realmPorts(state: RealmState): NavalPort[] {
  return state.cities.flatMap(({ id, owner }) => {
    const dock = province(id).dock;
    return dock ? [{ id, owner, dock }] : [];
  });
}

export function fleetAtPort(state: RealmState, cityId: string, faction: number) {
  const dock = province(cityId).dock;
  return dock ? state.fleets.find((fleet) => fleet.faction === faction && distance(fleet.position, dock) <= 0.1) : undefined;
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
  const found = state.fleets.filter((fleet) => fleet.faction !== 2 && routes.some((path) => closeToVoyage(fleet.position, path)));
  if (!found.length) return;
  const sightings = (state.seen[2] ?? []).filter(({ id }) => !found.some((fleet) => fleet.id === id));
  for (const fleet of found) {
    sightings.push({ id: fleet.id, kind: 'fleet', owner: fleet.faction, position: fleet.position, round: state.round,
      visible: false, strength: fleet.ships.reduce((sum, ship) => sum + ship.condition, 0) });
  }
  state.seen[2] = sightings;
  noteRealm(state, 'naval', `Речная почта · отмечено флотилий ${found.length}.`, 2, [2]);
}

export function realmIncome(state: RealmState, faction: number, recordPayout = false): RealmLedger {
  const ports = realmPorts(state);
  const war = (a: number, b: number) => atWar(state, a, b);
  const ownTrade = calculateTrade(faction, ports, state.fleets, war, state.blockades);
  const partner = treatyPartner(state.diplomacy, faction, 'trade');
  const partnerTrade = partner == null ? 0 : calculateTrade(partner, ports, state.fleets, war, state.blockades).portIncome;
  const gold = state.cities.filter(({ owner }) => owner === faction).reduce((sum, city) => sum + realmCityYield[province(city.id).type][0], 0);
  const reserves = state.cities.filter(({ owner }) => owner === faction).reduce((sum, city) => sum + realmCityYield[province(city.id).type][1], 0);
  const landUpkeep = state.armies.filter((army) => army.faction === faction).flatMap(({ units }) => units)
    .reduce((sum, unit) => sum + realmRecruitOptions[unit.kind].upkeep, 0);
  const fleetUpkeep = state.fleets.filter((fleet) => fleet.faction === faction).flatMap(({ ships }) => ships)
    .reduce((sum, ship) => sum + NAVAL_SHIPS[ship.kind].upkeep, 0);
  const { portIncome } = ownTrade;
  if (recordPayout) {
    tradePayout(state.diplomacy, faction, { [faction]: portIncome / 25, [partner ?? 0]: partnerTrade / 25 }, state.round);
    if (faction === 2) receiveRiverPost(state, ownTrade.voyages.flatMap(({ route }) => route ? [route.points] : []));
  }
  const treatyIncome = partnerTrade > 0 && portIncome > 0 ? 8 : 0;
  return { gold, reserves, portIncome, treatyIncome, landUpkeep, fleetUpkeep, net: gold + portIncome + treatyIncome - landUpkeep - fleetUpkeep };
}

function repairCity(city: RealmCity) {
  if (city.siegeArmyId) return;
  city.gate = Math.min(100, city.gate + 25);
  for (const unit of city.garrison) unit.strength = Math.min(100, unit.strength + 25);
}

export function finishRealmPreparation(state: RealmState, ledger: RealmLedger): void {
  const faction = realmFaction(state, state.turn)!;
  faction.gold -= ledger.landUpkeep + ledger.fleetUpkeep;
  faction.ledger = ledger;
  for (const army of state.armies.filter((army) => army.faction === faction.id)) {
    army.movement = 100;
    army.retreated = false;
    const city = state.cities.find(({ id }) => id === army.siegeCityId);
    if (!city) continue;
    const blockaded = state.blockades.some(({ portId, fleetId }) => portId === city.id
      && state.fleets.some((fleet) => fleet.id === fleetId && fleet.faction === faction.id));
    city.gate = Math.max(0, city.gate - (blockaded ? 35 : 25));
    noteRealm(state, 'siege', `${province(city.id).name} · ворота ${city.gate} / 100`, faction.id, [faction.id, city.owner ?? 0]);
  }
  for (const fleet of state.fleets.filter((fleet) => fleet.faction === faction.id)) {
    fleet.movement = 120;
    fleet.retreated = false;
  }
  for (const city of state.cities.filter(({ owner }) => owner === faction.id)) {
    repairCity(city);
    city.servicesTurn = state.turnSerial;
    city.servicesBlocked = Boolean(city.siegeArmyId);
    city.marineBlocked = state.blockades.some(({ portId }) => portId === city.id);
    city.recruitUsed = false;
    city.refillUsed = false;
    city.shipRefillUsed = false;
  }
  state.phase = 'orders';
  refreshRealmSight(state);
  noteRealm(state, 'income', `Казна ${ledger.net >= 0 ? '+' : ''}${ledger.net}, резервы +${ledger.reserves}.`, faction.id, [faction.id]);
}

function beginRealmTurn(state: RealmState) {
  const faction = realmFaction(state, state.turn)!;
  state.turnSerial++;
  state.botActions = 0;
  state.botGroups = {};
  state.firstOrder = false;
  faction.turns++;
  const ledger = realmIncome(state, faction.id, true);
  faction.ledger = ledger;
  faction.gold += ledger.gold + ledger.portIncome + ledger.treatyIncome;
  faction.reserves += ledger.reserves;
  noteRealm(state, 'turn', `Начался ход · ${atlas.factions.find(({ id }) => id === faction.id)?.name}.`);
  if (faction.gold < ledger.landUpkeep + ledger.fleetUpkeep) {
    state.phase = 'deficit';
    return;
  }
  finishRealmPreparation(state, ledger);
}

export function nextRealmOpener(state: RealmState): number {
  const living = state.factions.filter(({ eliminated }) => !eliminated).map(({ id }) => id);
  return living.find((id) => id > state.opener) ?? living[0] ?? state.opener;
}

function finishRealmRound(state: RealmState): boolean {
  for (const city of state.cities.filter(({ owner }) => owner === null)) repairCity(city);
  for (const faction of state.factions.filter(({ eliminated }) => !eliminated)) {
    if (cityCount(state, faction.id) < 10) {
      faction.streak = 0;
      faction.streakSince = null;
      continue;
    }
    faction.streakSince ??= state.log.length + 1;
    faction.streak++;
    noteRealm(state, 'streak', `Огни маяка ${faction.streak} / 5.`, faction.id);
  }
  const victors = state.factions.filter(({ streak }) => streak >= 5).sort((a, b) => cityCount(state, b.id) - cityCount(state, a.id)
    || (a.streakSince ?? Infinity) - (b.streakSince ?? Infinity) || a.id - b.id);
  if (!victors.length) return false;
  state.winner = victors[0].id;
  state.phase = 'finished';
  noteRealm(state, 'victory', 'Пятый огонь зажжён.', state.winner);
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
    state.opener = nextRealmOpener(state);
    const living = state.factions.filter(({ eliminated }) => !eliminated).map(({ id }) => id);
    state.queue = [...living.filter((id) => id >= state.opener), ...living.filter((id) => id < state.opener)];
    advanceDiplomacy(state.diplomacy, state.round, living);
    for (const army of state.armies) {
      const target = state.cities.find(({ id }) => id === army.siegeCityId);
      if (target && !atWar(state, army.faction, target.owner)) clearRealmSiege(state, army);
    }
    state.blockades = clearInvalidBlockades(state.blockades, realmPorts(state), state.fleets, (a, b) => atWar(state, a, b));
  }
  state.turn = state.queue[0];
  beginRealmTurn(state);
}

export function selectRealmOpponents(player: number, explicit: number[] = [], count = explicit.length || 5): number[] {
  const candidates = atlas.factions.map(({ id }) => id).filter((id) => id !== player);
  const desired = Math.min(5, Math.max(1, Math.trunc(count) || 1));
  const picked = [...new Set(explicit.filter((id) => candidates.includes(id)))].slice(0, desired);
  const clockwise = (id: number) => (id - player + 6) % 6;
  const spacing = (a: number, b: number) => Math.min(Math.abs(a - b), 6 - Math.abs(a - b));
  while (picked.length < desired) {
    const chosen = [player, ...picked];
    const rank = (id: number) => Math.min(...chosen.map((other) => spacing(id, other)));
    const [available] = candidates.filter((id) => !picked.includes(id)).sort((a, b) => rank(b) - rank(a) || clockwise(a) - clockwise(b));
    picked.push(available);
  }
  return picked;
}

export function initializeRealm(config: RealmConfig): RealmState {
  const player = config.tutorial ? 1 : config.player;
  if (!atlas.factions.some(({ id }) => id === player)) throw new RangeError(`Unknown faction ${player}`);
  const opponents = config.tutorial ? [4] : selectRealmOpponents(player, config.opponents, config.opponentCount);
  const roster = [player, ...opponents].sort((a, b) => a - b);
  const factions: RealmFaction[] = roster.map((id) => ({ id, gold: 260, reserves: 55, streak: 0, streakSince: null, eliminated: false, turns: 0, ledger: null }));
  const cityOwners = new Map(atlas.factions.filter(({ id }) => roster.includes(id))
    .flatMap((faction) => faction.startIfActive.map((id) => [id, faction.id] as const)));
  const cities: RealmCity[] = atlas.provinces.map(({ id }) => ({
    id, owner: cityOwners.get(id) ?? null, gate: 100, garrison: makeGarrison(id, 100), armyId: null, siegeArmyId: null,
    servicesTurn: 0, recruitUsed: false, refillUsed: false, shipRefillUsed: false, servicesBlocked: false, marineBlocked: false,
  }));
  const state: RealmState = {
    format: 1, mapVersion: worldTerrainVersion, player, difficulty: config.tutorial ? 'calm' : config.difficulty ?? 'current', tutorial: config.tutorial ?? false,
    round: 1, opener: roster[0], turn: roster[0], queue: roster, turnSerial: 0, phase: 'orders', firstOrder: false,
    factions, cities, armies: [], fleets: [], blockades: [], diplomacy: createDiplomacy(roster), heroes: createHeroRoster(roster),
    pending: null, report: null, winner: null, seen: {}, log: [], applied: [], serial: 1, botActions: 0, botGroups: {},
  };
  for (const faction of atlas.factions.filter(({ id }) => roster.includes(id))) {
    const capital = province(faction.capital);
    const town = state.cities.find(({ id }) => id === capital.id)!;
    const army = buildRealmArmy(state, faction.id, capital.gate, (['L', 'L', 'P', 'B'] as const)
      .map((kind) => ({ id: nextRealmId(state, 'unit'), kind, strength: 100 })), capital.id);
    town.armyId = army.id;
    buildRealmFleet(state, faction.id, capital.dock!, Array.from({ length: 2 }, () => ({ id: nextRealmId(state, 'ship'), kind: 'boat', condition: 100 })));
  }
  beginRealmTurn(state);
  return state;
}
