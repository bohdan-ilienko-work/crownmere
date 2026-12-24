import { atlas, provinceAt, startingRealmProvinces, worldTerrainVersion } from './atlas';
import { advanceDiplomacy, createDiplomacy } from './diplomacy';
import { factionTraditionBonus } from './faction-traditions';
import { createHeroRoster } from './heroes';
import { clearInvalidBlockades, fleetDockedAt } from './naval';
import { consumeRealmArmyMovementAdjustment, prepareRealmAgents } from './realm-agents';
import { advanceRealmTradeContracts, realmTradeContractText } from './realm-commerce';
import { advanceRealmConstruction, refreshRealmConstruction } from './realm-construction';
import {
  cityFortification, cityGateCapacity, cityProvision, emptyProvinceStock, initialCityDevelopment,
  provinceCommodities, startingProvinceStock, syncCityGarrison,
} from './realm-development';
import { advanceRealmDispatches } from './realm-dispatch';
import { initializeRealmDynasties, prepareRealmDynastyTurn } from './realm-dynasty';
import {
  advanceRealmProvinceEvents, applyRealmFoodAndGrowth, realmProvinceEffectValue, reconcileRealmProvinceEvents,
  resolveBotProvinceEventChoices,
} from './realm-events';
import { realmFactionIdentity } from './realm-faction-identity';
import {
  buildRealmArmy, buildRealmFleet, clearRealmSiege, exhaustCityDefenders, innerGateOf, makeGarrison,
  nextRealmId, realmCityCanEnterWithoutBattle,
} from './realm-forces';
import { armyHomePlacement, evictRealmGuests, occupiedLand, relocateRealmPortFleet } from './realm-guest-relocation';
import { realmEventWitnesses } from './realm-intel';
import { noteRealm, noteRealmProvinceEvent } from './realm-journal';
import {
  atWar, cityCount, province, realmArmyInContact, realmCanEnter, realmFaction, refreshRealmSight,
} from './realm-land';
import type { RealmCity, RealmConfig, RealmFaction, RealmLedger, RealmState, RealmUnit } from './realm-model';
import { advanceRealmMarches, realmArmyMarchBudget, realmFleetMarchBudget } from './realm-movement';
import { advanceRealmNegotiations, payRealmTributes, tributeAmount } from './realm-negotiation';
import { holdsRealmObjective, realmVictoryRounds } from './realm-objective';
import { advanceRealmDepartures } from './realm-passage';
import { advanceRealmUprisings, realmCityJustRevolted } from './realm-rebellion';
import { planRealmStart, realmStartRole, selectRealmOpponents } from './realm-start';
import { prepareRealmBotTaxes } from './realm-tax';
import { collectRealmTradeRoutes } from './realm-trade-routes';
import { refreshRealmTraining } from './realm-training';
import { realmIncome, realmPorts } from './realm-turn-economy';

export { selectRealmOpponents } from './realm-start';
export {
  buildRealmArmy, buildRealmFleet, clearRealmSiege, leaveRealmCity, makeGarrison, nextRealmId,
  realmCityCanEnterWithoutBattle, removeRealmArmy, removeRealmFleet,
} from './realm-forces';
export { noteRealm, noteRealmProvinceEvent } from './realm-journal';
export {
  fleetAtPort, forecastRealmIncome, forecastRealmTrade, noteRealmBlockade, realmAgreementForecast,
  realmIncome, realmIndependenceForecast, realmKnownCommonEnemy, realmPorts,
} from './realm-turn-economy';
export { evictRealmGuests, relocateRealmPortFleet } from './realm-guest-relocation';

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
