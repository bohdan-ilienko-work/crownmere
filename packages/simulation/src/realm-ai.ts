import { landCost } from './atlas';
import type { Point } from './atlas';
import { bestAgreement, getDiplomaticPair, warAvailability } from './diplomacy';
import { availableSkills } from './heroes';
import { canBlockade, NAVAL_SHIPS, navalContact, planFleetApproach } from './naval';
import { atWar, cityCount, CONTACT_RANGE, directLegal, distance, planRealmMarch, province, realmFaction } from './realm-land';
import { realmRecruitOptions } from './realm-model';
import type { RealmAction, RealmArmy, RealmCity, RealmState } from './realm-model';
import { fleetAtPort, realmPorts } from './realm-turn';

const END: RealmAction = { type: 'end-turn' };
const values = { capital: 50, marketTown: 40, settlement: 35, hamlet: 30 };

function relieveDeficit(state: RealmState): RealmAction {
  const faction = realmFaction(state, state.turn)!;
  const ledger = faction.ledger!;
  const groups = state.armies.filter((army) => army.faction === state.turn);
  const expenses = [
    ...groups.flatMap((group) => group.units.map((unit) => ({ id: unit.id, cost: realmRecruitOptions[unit.kind].upkeep, preserve: unit.kind !== 'S' && group.units.filter(({ kind }) => kind !== 'S').length <= 1 }))),
    ...state.fleets.filter((fleet) => fleet.faction === state.turn).flatMap((fleet) => fleet.ships.map((ship) => ({ id: ship.id, cost: NAVAL_SHIPS[ship.kind].upkeep, preserve: false }))),
  ].sort((a, b) => Number(a.preserve) - Number(b.preserve) || b.cost - a.cost || a.id.localeCompare(b.id));
  let unpaid = ledger.landUpkeep + ledger.fleetUpkeep - faction.gold;
  const unitIds: string[] = [];
  for (const expense of expenses) {
    if (unpaid <= 0) break;
    unpaid -= expense.cost;
    unitIds.push(expense.id);
  }
  return { type: 'disband', unitIds };
}

function councilOrder(state: RealmState): RealmAction | undefined {
  if (state.firstOrder) return;
  const own = state.cities.filter(({ owner }) => owner === state.turn);
  const openPorts = Object.fromEntries(realmPorts(state).filter(({ owner }) => owner != null).map(({ owner }) => [owner, 1]));
  const neighbors = state.factions.filter(({ id, eliminated }) => id !== state.turn && !eliminated)
    .sort((a, b) => b.streak - a.streak || a.id - b.id);
  if (!(own.length === 1 && own[0].siegeArmyId)) {
    const projected = projectedWar(state, own.length);
    if (projected) return projected;
  }
  if (state.botActions === 0 && (state.round + state.turn) % 3 === 0) {
    for (const neighbor of neighbors) {
      const forecast = { openPorts, otherCities: cityCount(state, neighbor.id), underSiege: own.some(({ siegeArmyId }) => Boolean(siegeArmyId)) };
      const treaty = bestAgreement(state.diplomacy, state.turn, neighbor.id, forecast);
      if (treaty) return { type: 'offer', target: neighbor.id, treaty };
    }
  }
}

function projectedWar(state: RealmState, count: number): RealmAction | undefined {
  if (state.botActions > 0) return;
  const known = (state.seen[state.turn] ?? []).filter(({ visible }) => visible);
  const armies = state.armies.filter((army) => army.faction === state.turn && army.units.some(({ kind }) => kind !== 'S') && !army.siegeCityId);
  const cities = state.cities.filter(({ owner }) => owner !== state.turn);
  const projectedStates = new Map<number, RealmState>();
  for (const opponent of state.factions) {
    if (opponent.eliminated || !warAvailability(state.diplomacy, state.turn, opponent.id, true).ok) continue;
    const pair = getDiplomaticPair(state.diplomacy, state.turn, opponent.id)!;
    const key = Object.keys(state.diplomacy.pairs).find((id) => state.diplomacy.pairs[id] === pair)!;
    const pairs = { ...state.diplomacy.pairs, [key]: { ...pair, status: 'war' as const, treaties: [] } };
    projectedStates.set(opponent.id, { ...state, diplomacy: { ...state.diplomacy, pairs } });
  }
  let best: { score: number; target: number; breach: boolean } | undefined;
  for (const army of armies) {
    const ownStrength = army.units.filter(({ kind }) => kind !== 'S').reduce((sum, unit) => sum + unit.strength, 0);
    let bestFree = 0;
    const choices: Array<{ score: number; target: number; breach: boolean }> = [];
    const consideredByOwner = new Map<number | null, number>();
    const nearby = [...cities].sort((a, b) => distance(army.position, province(a.id).gate) - distance(army.position, province(b.id).gate) || a.id.localeCompare(b.id));
    for (const city of nearby) {
      const location = province(city.id);
      if (city.siegeArmyId) continue;
      const lowerBound = Math.max(0, distance(army.position, location.gate) - CONTACT_RANGE) * 0.7 + 10;
      if (lowerBound > 100 + army.movement) break;
      const opponent = realmFaction(state, city.owner);
      const notAtWar = city.owner !== null && !atWar(state, state.turn, city.owner);
      const projected = notAtWar ? projectedStates.get(city.owner!) : state;
      if (!projected) continue;
      const garrison = known.find(({ id }) => id === city.id)?.strength;
      const guard = known.find(({ id }) => id === city.armyId)?.strength ?? 0;
      const disrupts = opponent && cityCount(state, opponent.id) === 10;
      const risk = garrison === undefined ? 10 : garrison + guard > ownStrength ? 25 : 0;
      const breach = Boolean(notAtWar && opponent && getDiplomaticPair(state.diplomacy, state.turn, opponent.id)?.treaties.length);
      const victoryBonus = Math.max(count === 9 ? 40 : 0, disrupts ? opponent.streak * 15 : 0);
      const conflictCost = notAtWar ? breach ? 25 : 10 : 0;
      const possibleUrgency = notAtWar && disrupts && opponent.streak >= 4 && lowerBound <= army.movement;
      const base = values[location.type] + victoryBonus - risk - conflictCost;
      const upperBound = base - Math.ceil(lowerBound / 25) * 5 + (possibleUrgency ? 100 : 0);
      if (upperBound <= bestFree || (notAtWar && best && upperBound <= best.score)) continue;
      const examined = consideredByOwner.get(city.owner) ?? 0;
      if (examined >= 2) continue;
      consideredByOwner.set(city.owner, examined + 1);
      const horizon = 100 + army.movement;
      const inContact = !army.cityId && distance(army.position, location.gate) <= CONTACT_RANGE + 0.00001
        && directLegal(army.position, location.gate, (point) => Number.isFinite(landCost(point)));
      const plan = inContact ? null : planRealmMarch({
        ...projected, armies: projected.armies.map((candidate) => candidate.id === army.id ? { ...army, movement: horizon } : candidate),
      }, army.id, location.gate);
      if (!inContact && (!plan || plan.contact?.kind !== 'city' || plan.contact.id !== city.id || plan.movement + 0.00001 < 10)) continue;
      const path = (plan?.route.cost ?? 0) + 10;
      const score = base - Math.ceil(path / 25) * 5;
      if (!notAtWar) bestFree = Math.max(bestFree, score);
      else if (opponent) {
        const urgency = possibleUrgency && path <= army.movement ? 100 : 0;
        choices.push({ target: opponent.id, score: score + urgency, breach });
      }
    }
    for (const candidate of choices) {
      if (candidate.score <= bestFree || (best && candidate.score <= best.score)) continue;
      best = candidate;
    }
  }
  return best ? { type: 'war', target: best.target, confirmBreach: best.breach } : undefined;
}

function provisions(state: RealmState, armies: RealmArmy[], cities: RealmCity[]): RealmAction | undefined {
  const faction = realmFaction(state, state.turn)!;
  const reserve = (faction.ledger?.landUpkeep ?? 0) + (faction.ledger?.fleetUpkeep ?? 0);
  const atConflict = state.factions.some(({ id, eliminated }) => !eliminated && atWar(state, state.turn, id));
  if (faction.gold < reserve + 5 || faction.reserves < 2) return;
  const available = cities.filter((city) => !city.servicesBlocked && !city.siegeArmyId && city.servicesTurn === state.turnSerial);
  for (const city of available) {
    const occupying = armies.find(({ id }) => id === city.armyId);
    const damaged = occupying?.units.filter(({ strength }) => strength < 80).sort((a, b) => a.strength - b.strength)[0];
    if (damaged && !city.refillUsed) return { type: 'refill', cityId: city.id, unitId: damaged.id };
  }
  for (const city of available) {
    if (city.recruitUsed) continue;
    const occupying = armies.find(({ id }) => id === city.armyId);
    if (!occupying && armies.length < 2) {
      if (faction.gold >= reserve + 55 && faction.reserves >= 12) return { type: 'recruit', cityId: city.id, kind: 'L' };
      continue;
    }
    if (!occupying || occupying.units.length >= (atConflict ? 5 : 3)) continue;
    const units = occupying.units;
    const kind = !units.some(({ kind }) => kind === 'P') ? 'P' : !units.some(({ kind }) => kind === 'B') ? 'B'
      : units.length < 3 ? 'L' : units.length >= 4 && !units.some(({ kind }) => kind === 'S') ? 'S' : 'H';
    const cost = realmRecruitOptions[kind];
    if (faction.gold >= reserve + cost.gold && faction.reserves >= cost.reserves) return { type: 'recruit', cityId: city.id, kind };
  }
}

function knownArmyAt(state: RealmState, army: RealmArmy, point: Point): boolean {
  return state.armies.some((other) => other.id !== army.id && distance(other.position, point) < 0.1
    && (other.faction === army.faction || state.seen[state.turn]?.some(({ id, visible }) => id === other.id && visible)));
}

function landOrder(state: RealmState, armies: RealmArmy[]): RealmAction | undefined {
  const available = armies.filter((army) => army.movement > 0.01 && (state.botGroups[army.id] ?? 0) < 3 && army.units.some(({ kind }) => kind !== 'S'));
  const visible = (state.seen[state.turn] ?? []).filter(({ visible }) => visible);
  const slots = state.difficulty === 'calm' ? 2 : state.difficulty === 'flood' ? 6 : 4;
  const ownCount = cityCount(state, state.turn);
  const occupied = new Set(armies.filter(({ siegeCityId }) => siegeCityId).map(({ siegeCityId }) => siegeCityId));
  let best: { score: number; cost: number; key: string; action: RealmAction } | undefined;
  const consider = (score: number, cost: number, key: string, action: RealmAction) => {
    if (state.difficulty === 'flood' && state.factions.some(({ id, streak }) => id !== state.turn && streak >= 3)) score -= action.type === 'march' ? 1 : 0;
    if (!best || score > best.score || (score === best.score && (cost < best.cost || (cost === best.cost && key < best.key)))) best = { score, cost, key, action };
  };
  for (const army of available) {
    const strength = army.units.reduce((sum, unit) => sum + unit.strength, 0);
    const ownCity = state.cities.find(({ id }) => id === army.cityId);
    if (ownCity?.siegeArmyId && army.movement >= 10) {
      consider(ownCount === 1 ? 200 : 65, 10, army.id, { type: 'sortie', cityId: ownCity.id });
    }
    for (const contact of visible.filter((item) => item.kind === 'army' && atWar(state, state.turn, item.owner)
      && !state.cities.some(({ armyId }) => armyId === item.id))) {
      const range = distance(army.position, contact.position);
      if (range <= CONTACT_RANGE + 0.00001 && army.movement >= 10 && !army.cityId
        && directLegal(army.position, contact.position, (point) => Number.isFinite(landCost(point)))) {
        consider(42 - (contact.strength > strength ? 25 : 0), 10, `${contact.id}/${army.id}`, { type: 'engage', armyId: army.id, targetId: contact.id });
      }
    }
    const targets = state.cities.filter((city) => atWar(state, state.turn, city.owner) && (!city.siegeArmyId || city.siegeArmyId === army.id)
      && (!occupied.has(city.id) || city.siegeArmyId === army.id))
      .sort((a, b) => distance(army.position, province(a.id).gate) - distance(army.position, province(b.id).gate) || a.id.localeCompare(b.id)).slice(0, slots);
    for (const city of targets) {
      const target = province(city.id);
      const range = distance(army.position, target.gate);
      const guards = visible.find(({ id }) => id === city.id)?.strength;
      const hostileArmyId = city.armyId;
      const hostileArmy = visible.find(({ id }) => id === hostileArmyId)?.strength ?? 0;
      const risk = guards === undefined ? 10 : guards + hostileArmy > strength ? 25 : 0;
      const score = values[target.type] + Math.max(ownCount === 9 ? 40 : 0,
        city.owner && cityCount(state, city.owner) === 10 ? (realmFaction(state, city.owner)?.streak ?? 0) * 15 : 0) - risk;
      if (range <= CONTACT_RANGE + 0.00001 && army.movement + 0.00001 >= 10 && !army.cityId
        && directLegal(army.position, target.gate, (point) => Number.isFinite(landCost(point)))) {
        if (city.gate > 35 && strength < (guards ?? 100) * 1.6 && !city.siegeArmyId) {
          consider(score + 10, 10, `${city.id}/${army.id}`, { type: 'siege', armyId: army.id, cityId: city.id });
        } else if (city.gate <= 35 || strength >= (guards ?? 100) * 1.6) {
          consider(score + 14, 10, `${city.id}/${army.id}`, { type: 'assault', armyId: army.id, cityId: city.id });
        }
      } else if (!army.siegeCityId) {
        const plan = planRealmMarch(state, army.id, target.gate);
        if (!plan || plan.route.cost <= 0.01 || plan.explanation?.includes('права прохода') || knownArmyAt(state, army, plan.stop)) continue;
        consider(score - 5 * Math.ceil((Math.max(0, range - CONTACT_RANGE) * 0.7 + 10) / 25), plan.route.cost,
          `${city.id}/${army.id}`, { type: 'march', armyId: army.id, target: target.gate });
      }
    }
  }
  if (best && best.score > 0) return best.action;
  if (ownCount <= 1) return;
  return frontierOrder(state, available);
}

function frontierOrder(state: RealmState, armies: RealmArmy[]): RealmAction | undefined {
  const foreign = state.cities.filter(({ owner }) => owner !== null && owner !== state.turn
    && (atWar(state, state.turn, owner) || warAvailability(state.diplomacy, state.turn, owner, true).ok));
  let best: { score: number; cost: number; key: string; action: RealmAction } | undefined;
  for (const army of armies) {
    if (army.siegeCityId || army.movement < 20 || army.units.reduce((total, { strength }) => total + strength, 0) < 170) continue;
    for (const city of [...foreign].sort((a, b) => distance(army.position, province(a.id).gate) - distance(army.position, province(b.id).gate)).slice(0, 3)) {
      const target = province(city.id).gate;
      const proximity = distance(army.position, target);
      if (proximity > 170) continue;
      const plan = planRealmMarch(state, army.id, target);
      if (!plan || plan.contact || plan.route.cost < 12 || proximity - distance(plan.stop, target) < 18) continue;
      if (knownArmyAt(state, army, plan.stop)) continue;
      const score = 12 - Math.ceil(plan.route.cost / 25) * 2;
      const key = `${city.id}/${army.id}`;
      if (!best || score > best.score || (score === best.score && (plan.route.cost < best.cost || (plan.route.cost === best.cost && key < best.key)))) {
        best = { score, cost: plan.route.cost, key, action: { type: 'march', armyId: army.id, target } };
      }
    }
  }
  return best?.action;
}

function navalOrder(state: RealmState, ownCities: RealmCity[]): RealmAction | undefined {
  const fleets = state.fleets.filter((fleet) => fleet.faction === state.turn && fleet.movement >= 10 && (state.botGroups[fleet.id] ?? 0) < 3);
  const ports = realmPorts(state);
  const war = (a: number, b: number) => atWar(state, a, b);
  for (const fleet of fleets) {
    const observed = state.fleets.filter(({ id, faction }) => war(state.turn, faction)
      && state.seen[state.turn]?.some((item) => item.id === id && item.visible));
    for (const other of observed) {
      if (navalContact(fleet, other, war)) return { type: 'engage-fleet', fleetId: fleet.id, targetId: other.id };
    }
    if (state.blockades.some(({ fleetId }) => fleetId === fleet.id)) continue;
    const hostilePorts = ports.filter(({ owner }) => owner !== null && war(state.turn, owner));
    for (const port of hostilePorts) {
      if (!canBlockade(fleet, port, port.owner, war, state.fleets, state.blockades)) return { type: 'blockade', fleetId: fleet.id, portId: port.id };
    }
    const threatened = observed.filter(({ position }) => ports.some(({ owner, dock }) => owner === state.turn && distance(dock, position) < 40));
    const options = {
      blocked: observed.map(({ position }) => position),
      occupied: state.fleets.filter(({ id, faction }) => id !== fleet.id && faction === fleet.faction).map(({ position }) => position),
      forbiddenDocks: ports.filter(({ owner }) => owner !== state.turn).map(({ dock }) => dock),
    };
    const destinations = [...threatened.map(({ position }) => ({ point: position, priority: 2 })), ...hostilePorts
      .filter(({ id }) => !state.blockades.some(({ portId }) => portId === id)).map(({ dock }) => ({ point: dock, priority: 1 }))];
    destinations.sort((a, b) => b.priority - a.priority || distance(a.point, fleet.position) - distance(b.point, fleet.position));
    for (const { point } of destinations.slice(0, 2)) {
      if (distance(point, fleet.position) > fleet.movement + 42) continue;
      const plan = planFleetApproach(fleet, point, options);
      if (plan && plan.route.cost > 1) return { type: 'fleet-march', fleetId: fleet.id, target: point };
    }
  }
  for (const city of ownCities.filter(({ id, marineBlocked }) => province(id).dock && !marineBlocked)) {
    const fleet = fleetAtPort(state, city.id, state.turn);
    const ship = fleet?.ships.find(({ condition }) => condition < 80);
    if (ship && !city.shipRefillUsed && !city.servicesBlocked && (realmFaction(state, state.turn)?.gold ?? 0) >= 5) {
      return { type: 'repair-ship', cityId: city.id, shipId: ship.id };
    }
    const cash = realmFaction(state, state.turn);
    if (fleet && fleet.ships.length < 3 && !city.recruitUsed && !city.servicesBlocked && cash && cash.gold >= 130 && cash.reserves >= 10
      && state.factions.some(({ id }) => war(state.turn, id))) return { type: 'recruit-ship', cityId: city.id, kind: 'barge' };
  }
}

export function chooseRealmBotAction(state: RealmState): RealmAction {
  if (state.phase === 'deficit') return relieveDeficit(state);
  if (state.botActions >= 16) return END;
  const council = councilOrder(state);
  if (council) return council;
  const hero = state.heroes.heroes.find(({ factionId, groupId, ...hero }) => factionId === state.turn && groupId && availableSkills({ factionId, groupId, ...hero }) > 0);
  if (hero) return { type: 'learn-skill', heroId: hero.id, branch: hero.skills.profession < 3 ? 'profession' : 'logistics' };
  const army = state.armies.filter(({ faction }) => faction === state.turn);
  const cities = state.cities.filter(({ owner }) => owner === state.turn);
  const defense = army.find((group) => group.cityId && group.movement >= 10 && cities.some(({ id, siegeArmyId }) => id === group.cityId && siegeArmyId));
  if (defense?.cityId && cities.length === 1) return { type: 'sortie', cityId: defense.cityId };
  return provisions(state, army, cities) ?? landOrder(state, army) ?? navalOrder(state, cities) ?? END;
}
