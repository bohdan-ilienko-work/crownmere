import { atlas, imperialCapitalId, worldContinentAt } from './atlas';
import type { Point } from './atlas';
import { agreementAvailability, AGREEMENTS, evaluateAgreement } from './diplomacy';
import { availableSkills, nextBotSkillBranch } from './heroes';
import { canBlockade, fleetDockedAt, NAVAL_SHIPS, navalContact, planFleetApproach } from './naval';
import type { Fleet, NavalPort } from './naval';
import { chooseRealmAgentOrder } from './realm-agents';
import { chooseRealmBotCouncil } from './realm-ai-council';
import { planRealmDefence } from './realm-ai-defence';
import { avoidRepeatedNavalTimeout, navalStrength, planRealmFleetDefence } from './realm-ai-fleet';
import { armyCombatStrength, assessRealmFronts } from './realm-ai-fronts';
import { knownArmyAt, landOrder } from './realm-ai-land-orders';
import { planRealmLandOperation } from './realm-ai-operations';
import type { RealmLandOperation } from './realm-ai-operations';
import { constructionOrder, provisions, relieveDeficit, sendGarrisonSupport } from './realm-ai-provisioning';
import {
  harborContinent, knownHoldings, opponentFleetVisible, projectedSeaWar, projectedWar,
} from './realm-ai-war-planning';
import type { CityIntel } from './realm-ai-war-planning';
import { realmSortieProblem } from './realm-combat';
import { cityPortCapacity, provinceStock } from './realm-development';
import { realmCitiesIntel, realmCityIntel } from './realm-intel';
import { atWar, cityCount, distance, planRealmMarch, province, realmFaction } from './realm-land';
import { allowsRealmDock, realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmArmy, RealmCity, RealmState } from './realm-model';
import { realmPassageLocked } from './realm-passage';
import {
  realmIrrigationRaidProblem, realmLandPortBlockadeAvailability, realmPortReliefProblem,
} from './realm-port-actions';
import { realmPortBlockaders } from './realm-port-blockades';
import type { PortBlockadePolicy } from './realm-port-blockades';
import { realmUprisingOrder } from './realm-rebellion';
import { realmTrainingQuote, realmUnitTraining } from './realm-training';
import {
  HOSTILE_LANDING_COST, planRealmDisembark, planRealmSeaPassage, realmEmbarkProblem, realmFleetCargo,
  realmFleetTransportCapacity, realmFleetTransportLoad,
} from './realm-transport';
import { fleetAtPort, realmAgreementForecast, realmPorts } from './realm-turn';

const END: RealmAction = { type: 'end-turn' };

function councilOrder(state: RealmState, intel: CityIntel): RealmAction | undefined {
  if (state.firstOrder || state.botActions > 0) return;
  const own = state.cities.filter(({ owner }) => owner === state.turn);
  const negotiation = state.tutorial ? undefined : chooseRealmBotCouncil(state, intel);
  if (negotiation?.urgent) return negotiation.action;
  if (own.length > 1 || own.length === 1 && !own[0].siegeArmyId) {
    const fronts = assessRealmFronts(state, intel);
    const land = projectedWar(state, intel, fronts);
    const sea = projectedSeaWar(state, own.length, fronts);
    const bid = land && land.score >= (sea?.score ?? 0) ? land : sea;
    if (bid && (!negotiation || bid.score > negotiation.value)) {
      return { type: 'war', target: bid.target, confirmBreach: bid.breach };
    }
  }
  if (negotiation) return negotiation.action;
  if (!state.tutorial || (state.round + state.turn) % 3 !== 0) return;
  const neighbors = state.factions.filter(({ id, eliminated }) => id !== state.turn && !eliminated)
    .sort((a, b) => knownHoldings(intel, b.id) - knownHoldings(intel, a.id) || a.id - b.id);
  let best: { score: number; action: RealmAction } | undefined;
  for (const treaty of AGREEMENTS) for (const neighbor of neighbors) {
    if (!agreementAvailability(state.diplomacy, state.turn, neighbor.id, treaty).ok) continue;
    const forecast = realmAgreementForecast(state, state.turn, neighbor.id, treaty);
    const decision = evaluateAgreement(state.diplomacy, state.turn, neighbor.id, treaty, forecast);
    if (decision.accepted && (!best || decision.score > best.score)) best = { score: decision.score, action: { type: 'offer', target: neighbor.id, treaty } };
  }
  return best?.action;
}

function ferryDestination(state: RealmState, fleet: Fleet, origin: NavalPort, ports: NavalPort[]): NavalPort | undefined {
  const home = harborContinent(origin);
  const overseas = ports.filter((port) => port.id !== origin.id && harborContinent(port) !== home);
  const opponents = overseas.filter(({ owner }) => atWar(state, fleet.faction, owner));
  const palace = realmCityIntel(state, fleet.faction, imperialCapitalId);
  const palaceContinent = (palace.owner === undefined || atWar(state, fleet.faction, palace.owner))
    ? worldContinentAt(province(imperialCapitalId).gate)?.id : undefined;
  if (!opponents.length && (!palaceContinent || palaceContinent === home)) return undefined;
  const accessible = overseas.filter((port) => {
    if (allowsRealmDock(state, fleet.faction, port.owner)) return palaceContinent === harborContinent(port)
      || opponents.some((enemy) => harborContinent(enemy) === harborContinent(port));
    if (!atWar(state, fleet.faction, port.owner)) return false;
    const defender = opponentFleetVisible(state, fleet, port);
    return !defender || (!avoidRepeatedNavalTimeout(state, fleet, defender) && navalStrength(fleet) > navalStrength(defender) * 1.15);
  });
  return accessible.sort((a, b) => {
    const ferryWeight = (port: NavalPort) => distance(origin.dock, port.dock) - (allowsRealmDock(state, fleet.faction, port.owner) ? 45 : 0);
    return ferryWeight(a) - ferryWeight(b) || a.id.localeCompare(b.id);
  })[0];
}

function transportOrder(state: RealmState, armies: RealmArmy[], ports: NavalPort[], defence: ReturnType<typeof planRealmFleetDefence>): RealmAction | undefined {
  const fleets = state.fleets.filter(({ faction, held, id }) => !held && faction === state.turn
    && !defence.committed.has(id) && !realmPassageLocked(state, id) && (state.botGroups[id] ?? 0) < 3);
  for (const fleet of fleets) {
    const cargo = realmFleetCargo(state, fleet.id);
    if (!cargo.length) continue;
    const destinations = ports.filter(({ owner }) => allowsRealmDock(state, fleet.faction, owner) || atWar(state, fleet.faction, owner))
      .sort((a, b) => Number(b.id === fleet.transportPortId) - Number(a.id === fleet.transportPortId)
        || distance(fleet.position, a.dock) - distance(fleet.position, b.dock));
    const army = cargo.find(({ id }) => (state.botGroups[id] ?? 0) < 3);
    if (!army) continue;
    for (const port of destinations.slice(0, 3)) {
      if (planRealmDisembark(state, army.id, fleet.id, port.id)) return { type: 'disembark', armyId: army.id, fleetId: fleet.id, portId: port.id };
      if (fleet.movement <= 0) break;
      const defender = opponentFleetVisible(state, fleet, port);
      if (defender && (avoidRepeatedNavalTimeout(state, fleet, defender) || navalStrength(fleet) <= navalStrength(defender) * 1.15)) continue;
      if (defender && fleet.movement >= 10 && navalContact(fleet, defender, (a, b) => atWar(state, a, b))) {
        return { type: 'engage-fleet', fleetId: fleet.id, targetId: defender.id };
      }
      if (!allowsRealmDock(state, fleet.faction, port.owner) && distance(fleet.position, port.dock) <= 8.00001 && fleet.movement < HOSTILE_LANDING_COST) break;
      const plan = planRealmSeaPassage(state, fleet, port.dock);
      if (plan && plan.route.cost > 0.01 && !defence.enemies.some(enemy =>
        distance(plan.stop, enemy.position) < 30 && navalStrength(fleet) < navalStrength(enemy) * 1.25)) {
        return { type: 'fleet-march', fleetId: fleet.id, target: port.dock };
      }
    }
  }
  if (cityCount(state, state.turn) <= 1) return;
  const staging = armies.filter((army) => army.movement > 0 && !army.siegeCityId && !army.marchOrder && (state.botGroups[army.id] ?? 0) < 3
    && armyCombatStrength(army) >= 210);
  for (const fleet of fleets) {
    if (realmFleetTransportLoad(state, fleet.id) || realmFleetTransportCapacity(fleet) < 3) continue;
    const origin = ports.find((port) => fleetDockedAt(fleet, port.dock) && allowsRealmDock(state, fleet.faction, port.owner));
    if (!origin) continue;
    const destination = ferryDestination(state, fleet, origin, ports);
    if (!destination || defence.enemies.some(enemy => distance(origin.dock, enemy.position) < 40
      && navalStrength(fleet) < navalStrength(enemy) * 1.25)) continue;
    const gate = province(origin.id).gate;
    for (const army of staging.filter(({ units }) => units.length <= realmFleetTransportCapacity(fleet))
      .sort((a, b) => distance(a.position, gate) - distance(b.position, gate)).slice(0, 2)) {
      if (distance(army.position, gate) < 0.1) {
        if (!realmEmbarkProblem(state, army.id, fleet.id, origin.id)) {
          return { type: 'embark', armyId: army.id, fleetId: fleet.id, portId: origin.id, destinationPortId: destination.id };
        }
        continue;
      }
      if (distance(army.position, gate) > 85) continue;
      const approach = planRealmMarch(state, army.id, gate);
      if (approach && !approach.contact && approach.route.cost > 0.01 && !knownArmyAt(state, army, approach.stop)) {
        return { type: 'march', armyId: army.id, target: gate };
      }
    }
  }
}

function navalOrder(state: RealmState, ownCities: RealmCity[], intel: CityIntel, ports: NavalPort[], defence: ReturnType<typeof planRealmFleetDefence>): RealmAction | undefined {
  const fleets = state.fleets.filter((fleet) => !fleet.held && fleet.faction === state.turn && !realmFleetTransportLoad(state, fleet.id)
    && fleet.movement >= 10 && (state.botGroups[fleet.id] ?? 0) < 3 && !defence.committed.has(fleet.id)
    && !fleet.marchOrder && !realmPassageLocked(state, fleet.id));
  const war = (a: number, b: number) => atWar(state, a, b);
  const observed = defence.enemies;
  for (const fleet of fleets) {
    const dangerous = observed.filter(other => navalStrength(other) > navalStrength(fleet) || avoidRepeatedNavalTimeout(state, fleet, other));
    const unsafe = (point: Point) => dangerous.some(other => distance(other.position, point) < 32);
    if (state.blockades.some(({ fleetId }) => fleetId === fleet.id)) continue;
    const hostilePorts = ports.filter(({ owner }) => owner !== null && war(state.turn, owner));
    for (const port of hostilePorts) {
      if (!canBlockade(fleet, port, port.owner, war, state.fleets, state.blockades)) {
        return { type: 'blockade', fleetId: fleet.id, portId: port.id, policy: botBlockadePolicy(state) };
      }
    }
    const options = {
      blocked: observed.map(({ position }) => position),
      occupied: state.fleets.filter(({ id, faction, held }) => !held && id !== fleet.id && faction === fleet.faction).map(({ position }) => position),
      forbiddenDocks: ports.filter(({ owner }) => owner !== state.turn).map(({ dock }) => dock),
    };
    const destinations = hostilePorts.filter(({ id, dock }) => !state.blockades.some(({ portId }) => portId === id) && !unsafe(dock))
      .sort((a, b) => distance(a.dock, fleet.position) - distance(b.dock, fleet.position));
    for (const { dock: point } of destinations.slice(0, 2)) {
      if (distance(point, fleet.position) > fleet.movement + 42) continue;
      const plan = planFleetApproach(fleet, point, options);
      if (plan && plan.route.cost > 1 && !unsafe(plan.stop)) return { type: 'fleet-march', fleetId: fleet.id, target: point };
    }
    const scout = atlas.provinces.flatMap(({ id, dock }) => dock && intel[id]?.status === 'unknown' ? [dock] : [])
      .sort((a, b) => distance(a, fleet.position) - distance(b, fleet.position)).slice(0, 2);
    for (const dock of scout) {
      if (distance(dock, fleet.position) > fleet.movement + 42) continue;
      const plan = planFleetApproach(fleet, dock, options);
      if (plan && plan.route.cost > 1 && !unsafe(plan.stop)) return { type: 'fleet-march', fleetId: fleet.id, target: plan.stop };
    }
  }
  for (const city of ownCities.filter(({ id }) => province(id).dock && !state.blockades.some(({ portId }) => portId === id))) {
    const fleet = fleetAtPort(state, city.id, state.turn);
    const ship = fleet?.ships.find(({ condition }) => condition < 80);
    if (ship && city.servicesTurn === state.turnSerial && !city.siegeArmyId && !city.shipRefillUsed && !city.servicesBlocked && cityPortCapacity(city) > 0 && (realmFaction(state, state.turn)?.gold ?? 0) >= 5) {
      return { type: 'repair-ship', cityId: city.id, shipId: ship.id };
    }
    const cash = realmFaction(state, state.turn);
    const atConflict = state.factions.some(({ id, eliminated }) => !eliminated && war(state.turn, id));
    if (city.servicesBlocked || !cash || !atConflict) continue;
    const ordered = city.training?.filter(({ request }) => request.type === 'ship').length ?? 0;
    const port = ports.find(({ id }) => id === city.id);
    const threatened = port && observed.some(enemy => distance(enemy.position, port.dock) <= 48);
    const priority = threatened ? ['boat', 'swift', 'barge'] as const
      : fleet && realmFleetTransportCapacity(fleet) >= 3 ? ['swift', 'boat', 'barge'] as const : ['barge', 'swift', 'boat'] as const;
    const kind = priority.find((kind) => {
      const quote = realmTrainingQuote(state, city.id, { type: 'ship', kind });
      return quote.status === 'start' && cash.gold >= quote.gold + 30;
    });
    if (!kind) continue;
    if (fleet && fleet.ships.length + ordered < (threatened ? 4 : 3)) return { type: 'recruit-ship', cityId: city.id, kind };
    const dockOccupied = port && state.fleets.some((group) => !group.held && fleetDockedAt(group, port.dock));
    const localFleets = port && state.fleets.filter((group) => !group.held && group.faction === state.turn && distance(group.position, port.dock) <= 65);
    if (port && !dockOccupied && !localFleets?.length && !ordered && cash.gold >= NAVAL_SHIPS[kind].gold + 50) {
      return { type: 'recruit-ship', cityId: city.id, kind };
    }
  }
}

function botBlockadePolicy(state: RealmState): PortBlockadePolicy {
  const faction = realmFaction(state, state.turn)!;
  const foodUse = faction.ledger?.foodUse ?? cityCount(state, state.turn) * 2;
  if (provinceStock(faction).food < foodUse) return 'food';
  return faction.gold < 250 ? 'tribute' : 'closed';
}

function blockadeOrder(state: RealmState, cities: readonly RealmCity[], armies: readonly RealmArmy[]): RealmAction | undefined {
  for (const city of cities) {
    for (const blockader of realmPortBlockaders(state, city.id, state.turn)) {
      if (blockader.kind === 'land') {
        const foe = state.armies.find(({ id }) => id === blockader.groupId);
        const army = foe && armies.find((candidate) => armyCombatStrength(candidate) >= armyCombatStrength(foe) * 0.9
          && !realmPortReliefProblem(state, city.id, candidate.id, blockader.groupId));
        if (army) return { type: 'relieve-port', portId: city.id, groupId: army.id, blockaderId: blockader.groupId };
      }
    }
  }
  for (const army of armies) {
    const city = army.siegeCityId && state.cities.find(({ id }) => id === army.siegeCityId);
    if (!city) continue;
    if (province(city.id).dock && army.portBlockadePolicy === undefined && army.movement > 0) {
      const policy = botBlockadePolicy(state);
      if (policy !== 'closed') return { type: 'port-blockade-policy', portId: city.id, groupId: army.id, policy };
    }
    if (army.movement >= 25 && !realmIrrigationRaidProblem(state, army.id, city.id)) {
      return { type: 'raid-irrigation', armyId: army.id, cityId: city.id };
    }
  }
  const policy = botBlockadePolicy(state);
  if (state.tutorial || state.round < 3 || policy === 'closed') return;
  for (const army of armies) {
    if (army.cityId || army.siegeCityId || army.portBlockadeId || army.movement < 20) continue;
    const port = state.cities.find((city) => {
      const report = realmCityIntel(state, state.turn, city.id);
      return report.status === 'live' && report.owner != null && atWar(state, state.turn, report.owner)
        && cityPortCapacity(city) > 0 && !realmLandPortBlockadeAvailability(state, army.id, city.id);
    });
    if (port) return { type: 'blockade-land', armyId: army.id, portId: port.id, policy };
  }
}

export function chooseRealmBotAction(state: RealmState, rememberOperation?: (operation: RealmLandOperation | null) => void): RealmAction {
  if (state.phase === 'deficit') return relieveDeficit(state);
  const uprising = realmUprisingOrder(state);
  if (uprising) return uprising;
  if (state.botActions >= 16) return END;
  const intel = realmCitiesIntel(state, state.turn);
  const council = councilOrder(state, intel);
  if (council) return council;
  const army = state.armies.filter((group) => group.faction === state.turn && realmArmyOnLand(group));
  const mobile = army.filter((group) => !realmPassageLocked(state, group.id) && !group.dispatch && !group.units.some(({ id }) => realmUnitTraining(state, id)?.order.paid));
  const cities = state.cities.filter(({ owner }) => owner === state.turn);
  const active = new Set([...army, ...state.fleets].filter(({ held, faction }) => !held && faction === state.turn).map(({ id }) => id));
  const hero = state.heroes.heroes.find((candidate) => candidate.factionId === state.turn && candidate.groupId
    && active.has(candidate.groupId) && availableSkills(candidate) > 0);
  if (hero) {
    const guardedCity = cities.find((city) => city.armyId === hero.groupId && city.siegeArmyId);
    const guardedPort = hero.profession === 'admiral' && cities.some((city) => province(city.id).dock
      && fleetAtPort(state, city.id, state.turn)?.id === hero.groupId);
    const branch = nextBotSkillBranch(hero, Boolean(guardedCity || guardedPort));
    if (branch) return { type: 'learn-skill', heroId: hero.id, branch };
  }
  const defence = planRealmDefence(state, cities, mobile, intel);
  if (defence.response) return defence.response.action;
  const flexible = mobile.filter(({ id }) => !defence.committed.has(id));
  if (cities.length === 1 && flexible.some(({ id }) => id === cities[0].armyId) && !realmSortieProblem(state, cities[0].id)) {
    return { type: 'sortie', cityId: cities[0].id };
  }
  const activeOperation = state.botLandOperations?.[state.turn]
    ? planRealmLandOperation(state, flexible, assessRealmFronts(state, intel), intel) : undefined;
  const free = activeOperation ? flexible.filter(({ id }) => !activeOperation.committed.has(id)) : flexible;
  const ports = realmPorts(state, state.turn, true);
  const navy = planRealmFleetDefence(state, ports);
  const routine = navy.action ?? blockadeOrder(state, cities, free) ?? sendGarrisonSupport(state, free, cities) ?? constructionOrder(state, cities)
    ?? transportOrder(state, free, ports, navy)
    ?? provisions(state, army, cities, intel) ?? chooseRealmAgentOrder(state);
  if (routine) return routine;
  const operation = activeOperation ?? planRealmLandOperation(state, free, assessRealmFronts(state, intel), intel);
  if (operation.update !== undefined) rememberOperation?.(operation.update);
  return operation.action ?? landOrder(state, activeOperation ? free : free.filter(({ id }) => !operation.committed.has(id)), intel, operation.objective)
    ?? navalOrder(state, cities, intel, ports, navy) ?? chooseRealmAgentOrder(state, true) ?? END;
}
