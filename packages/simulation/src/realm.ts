import { reconcileRealmUprisings } from './realm-rebellion';
import { realmFactionIdentity } from './realm-faction-identity';
import { realmWarHeadline } from './realm-chronicle';
import { answerFieldPromotion, reconcileFieldPromotions } from './realm-distinction';
import { atlas, landCost } from './atlas';
import type { Point } from './atlas';
import { landUnitCanFight } from './battle';
import {
  answerAllianceCall, declareIndependence, declareWar, diplomaticStatus, hasActiveCompact, notifyTreatyTermination, offerAgreement,
  proposeVassalage, releaseVassalage, respondToAgreement, respondVassalage,
} from './diplomacy';
import type { DiplomacyDecision } from './diplomacy';
import { heroAvailability, learnSkill, releaseHero } from './heroes';
import type { Hero, HeroProfession } from './heroes';
import { clearInvalidBlockades, NAVAL_SHIPS, navalContact, waterLineCost } from './naval';
import type { Fleet } from './naval';
import { answerRealmBattle, applyRealmLandResult, beginRealmSortie, enterRealmLandBattle, enterRealmNavalBattle, finishRealmNavalResult } from './realm-combat';
import { atWar, clipRealmLandMarch, CONTACT_COST, CONTACT_RANGE, directLegal, distance, landRetreatOptions, planRealmMarchJourney, province, realmArmyInContact, realmCanEnter, realmFaction, refreshRealmSight } from './realm-land';
import { realmArmyOnLand, realmRecruitOptions } from './realm-model';
import { cityFieldCapacity, cityPortCapacity } from './realm-development';
import { cancelRealmConstruction, refreshRealmConstruction, submitRealmConstruction } from './realm-construction';
import { dispatchOrderError, realmTransferQuote, rememberRealmDispatchRoute } from './realm-dispatch';
import { beginRealmTraining, cancelRealmTraining, refreshRealmTraining, realmCityTraining } from './realm-training';
import { cancelRealmTradeContract, closeInvalidRealmTradeContracts, commodityOrderText, realmTradeContractText, signRealmTradeContract,
  tradeProvinceCommodity } from './realm-commerce';
import { interceptRealmTradeRoute, reconcileRealmTradeInterceptions, releaseRealmTradeInterception, setRealmVassalTradeLevy } from './realm-trade-routes';
import { applyRealmAgentAction, regroupRealmAgents, synchronizeRealmAgentAttachments } from './realm-agents';
import { observeRealmDiplomaticLeads } from './realm-diplomatic-intel';
import { blockadeRealmPortByLand, liftRealmLandPortBlockade, raidRealmIrrigation, realmPortBlockadeProblem, relieveRealmPort } from './realm-port-actions';
import { clearRealmLandPortBlockade, portBlockadePolicies, realmPortBlockaders, reconcileRealmLandPortBlockades, setRealmPortBlockadePolicy } from './realm-port-blockades';
import type { RealmAction, RealmArmy, RealmCity, RealmConfig, RealmMarchPlan, RealmState, RealmUnit, RealmUnitMarchPlan } from './realm-model';
import { beginRealmEmbark, finishRealmDisembark, planRealmSeaPassage, realmFleetCargo, realmFleetTransportCapacity, realmFleetTransportLoad, synchronizeRealmCargo, transferRealmCargo } from './realm-transport';
import { answerRealmPassage, realmPassageDecision, realmPassageLocked, reconcileRealmPassages, settleBotPassages } from './realm-passage';
import { keepRealmMarchRemainder, reconcileRealmMarchPermissions, startRealmFleetMarch, startRealmMarch } from './realm-movement';
import { chooseRealmBotAction } from './realm-ai';
import { acceptRealmBotAgreement, acceptRealmBotAllianceCall, acceptRealmBotVassalage } from './realm-ai-council';
import { changeRealmHonor, musterRealmShogun, realmCommanderIsHeld, realmCourtCommander } from './realm-dynasty';
import { answerRealmProvinceEvent, realmProvinceEventChoices, reconcileRealmProvinceEvents } from './realm-events';
import { advanceRealmNegotiations, proposeRealmNegotiation, resolveRealmBotNegotiation, respondRealmNegotiation } from './realm-negotiation';
import type { RealmNegotiationDecision } from './realm-negotiation';
import { resolveRealmOccupation, restoreRealmVassal } from './realm-occupation';
import { setRealmCityTax, setRealmTaxPolicy } from './realm-tax';
import {
  advanceRealmTurn, buildRealmArmy, buildRealmFleet, clearRealmSiege, evictRealmGuests, finishRealmPreparation, fleetAtPort, initializeRealm, leaveRealmCity,
  nextRealmId, noteRealm, noteRealmBlockade, noteRealmProvinceEvent, realmPorts, removeRealmArmy, removeRealmFleet,
} from './realm-turn';

export * from './realm-model';
export { planRealmAgentMarch, realmAgentAttachmentError, realmAgentCounterMission, realmAgentList, realmAgentMissionQuote, realmAgentMovement,
  realmAgentProgress, realmAgentRank, realmAgentRecruitQuote, realmAgentSkillQuote, realmAgentVisible, realmAgentVoyageQuote, realmArmyLoyalty,
  realmArmySupport, realmCityLoyalty, realmNinjaSpiesOn, REALM_AGENT_MISSIONS, REALM_AGENT_RULES, REALM_AGENT_SKILLS } from './realm-agents';
export type { RealmAgentMarchPlan, RealmAgentQuote } from './realm-agents';
export { HOSTILE_LANDING_COST, planRealmDisembark, realmCargoTransferProblem, realmDisembarkProblem, realmEmbarkProblem, realmFleetCargo, realmFleetTransportCapacity, realmFleetTransportLoad, realmTradeHarborPair } from './realm-transport';
export { cityCount, planRealmMarch, realmBattleTerrain, realmVisibleTo } from './realm-land';
export { realmSortieProblem } from './realm-combat';
export { realmOccupationDecision, realmOccupationLoot, realmRestorationCandidates } from './realm-occupation';
export type { RealmOccupation, RealmOccupationLoot } from './realm-occupation';
export { forecastRealmIncome, forecastRealmTrade, nextRealmOpener, realmAgreementForecast, realmIncome, realmPorts, selectRealmOpponents } from './realm-turn';

export const createRealm = (config: RealmConfig) => initializeRealm(config);

function ownedArmy(state: RealmState, id: string) {
  return state.armies.find((army) => realmArmyOnLand(army) && army.id === id && army.faction === state.turn);
}

function ownedFleet(state: RealmState, id: string) {
  return state.fleets.find((fleet) => !fleet.held && fleet.id === id && fleet.faction === state.turn);
}

function commandPost(state: RealmState, group: RealmArmy | Fleet) {
  if (group.movement <= 0) return;
  const land = 'units' in group;
  const cityId = land ? group.cityId : realmPorts(state).find(({ owner, dock }) =>
    owner === group.faction && distance(dock, group.position) < 0.1)?.id;
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === group.faction);
  if (!city || city.siegeArmyId || (!land && (!cityPortCapacity(city) || realmPortBlockaders(state, city.id).length))) return;
  return city;
}

export function realmCommanderAssignments(state: RealmState, groupId: string) {
  if (state.phase !== 'orders' || state.pending) return [];
  const group = ownedArmy(state, groupId) ?? ownedFleet(state, groupId);
  const city = group && commandPost(state, group);
  const faction = realmFaction(state, state.turn);
  if (!group || !city || !faction) return [];
  const profession = 'units' in group ? 'general' : 'admiral';
  const court = realmCourtCommander(state, faction.id);
  const roster = court ? [...state.heroes.heroes, court] : state.heroes.heroes;
  return roster.flatMap<{ hero: Hero; profession: HeroProfession; from: RealmArmy | Fleet | null }>((hero) => {
    if (hero.factionId !== faction.id || hero.groupId === groupId || realmCommanderIsHeld(state, hero)) return [];
    if (!hero.groupId) return heroAvailability(hero, faction.turns) === 'ready' ? [{ hero, profession, from: null }] : [];
    if (hero.profession === profession) return [];
    const from = hero.profession === 'general' ? ownedArmy(state, hero.groupId) : ownedFleet(state, hero.groupId);
    if (!from || commandPost(state, from)?.id !== city.id) return [];
    return [{ hero, profession, from }];
  }).sort((a, b) => Number(a.hero.profession !== a.profession) - Number(b.hero.profession !== b.profession)
    || b.hero.experience - a.hero.experience || a.hero.name.localeCompare(b.hero.name, 'ru'));
}

function appointCommander(state: RealmState, groupId: string, heroId: string): string | undefined {
  const group = ownedArmy(state, groupId) ?? ownedFleet(state, groupId);
  if (!group || !commandPost(state, group)) return 'You can make the assignment in a city you control or an open port while the formation has movement points.';
  const candidate = realmCommanderAssignments(state, groupId).find(({ hero }) => hero.id === heroId);
  if (!candidate) return 'The commander is currently unavailable.';
  const hero = state.heroes.heroes.find(({ id }) => id === heroId) ?? musterRealmShogun(state, state.turn, heroId);
  if (!hero) return 'The commander is currently unavailable.';
  releaseHero(state.heroes, groupId, realmFaction(state, state.turn)!.turns);
  if (candidate.from) {
    candidate.from.commanderId = '';
    candidate.from.movement = 0;
  }
  hero.groupId = groupId;
  hero.profession = candidate.profession;
  delete hero.woundedUntil;
  group.commanderId = hero.id;
  group.movement = 0;
}

function capacity(state: RealmState, cityId: string | null): number {
  const city = cityId ? state.cities.find(({ id }) => id === cityId) : undefined;
  return city ? cityFieldCapacity(city) : 8;
}

function splitPoint(start: Point, available: (point: Point) => boolean): Point | undefined {
  for (let bearing = 0; bearing < 360; bearing += 15) {
    const angle = bearing * Math.PI / 180;
    const candidate: Point = [start[0] + Math.cos(angle), start[1] + Math.sin(angle)];
    if (available(candidate)) return candidate;
  }
}

function fleetInContact(state: RealmState, fleet: Fleet): boolean {
  const canReach = (point: Point) => distance(fleet.position, point) <= CONTACT_RANGE + 0.00001
    && Number.isFinite(waterLineCost(fleet.position, point));
  return state.fleets.some((other) => !other.held && other.id !== fleet.id && atWar(state, fleet.faction, other.faction) && canReach(other.position))
    || realmPorts(state).some(({ owner, dock }) => atWar(state, fleet.faction, owner) && canReach(dock));
}

function armyBesieged(state: RealmState, army: RealmArmy) {
  return Boolean(army.cityId && state.cities.some(({ id, siegeArmyId }) => id === army.cityId && siegeArmyId));
}

function recruitService(state: RealmState, cityId: string, sea = false): RealmCity | undefined {
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === state.turn);
  if (!city || city.servicesTurn !== state.turnSerial || city.servicesBlocked || city.siegeArmyId) return undefined;
  if (sea && (cityPortCapacity(city) === 0 || state.blockades.some(({ portId }) => portId === city.id) || !province(city.id).dock)) return undefined;
  return city;
}

function replenishLand(state: RealmState, cityId: string, unitId: string): string | undefined {
  const city = recruitService(state, cityId);
  const group = state.armies.find(({ id }) => id === city?.armyId);
  const unit = group?.units.find(({ id }) => id === unitId);
  const faction = realmFaction(state, state.turn)!;
  if (!city || city.refillUsed || !group || !unit || unit.strength >= 100) return 'This unit cannot be reinforced right now.';
  if (faction.gold < 5 || faction.reserves < 2) return 'Insufficient gold or reserves.';
  faction.gold -= 5;
  faction.reserves -= 2;
  city.refillUsed = true;
  group.movement = 0;
  unit.strength = Math.min(100, unit.strength + 20);
  noteRealm(state, 'refill', `${province(city.id).name} · Strength restored to ${unit.strength}.`, faction.id, [faction.id]);
}

export function applyLandMarch(state: RealmState, army: RealmArmy, plan: RealmMarchPlan): string | undefined {
  const destination = state.cities.find((city) => city.owner === state.turn && distance(province(city.id).gate, plan.stop) < 0.0001);
  if (destination) {
    if (destination.siegeArmyId) return 'The city is under siege. Defeat the besiegers first.';
    const stationed = state.armies.find((other) => other.id === destination.armyId);
    if ((stationed?.units.length ?? 0) + army.units.length > capacity(state, destination.id)) {
      return 'The garrison has no room for the whole army. Send an individual unit.';
    }
    if (stationed && stationed !== army) {
      if (stationed.faction !== army.faction || stationed.cityId !== destination.id) return 'The garrison is unavailable.';
      stationed.units.push(...army.units);
      stationed.retreated ||= army.retreated;
      stationed.movement = 0;
      regroupRealmAgents(state, army, stationed);
      if (army.agentSabotageTurn) stationed.agentSabotageTurn = Math.max(stationed.agentSabotageTurn ?? 0, army.agentSabotageTurn);
      for (const other of state.armies) if (other.dispatch?.destinationArmyId === army.id) other.dispatch.destinationArmyId = stationed.id;
      for (const city of state.cities) for (const { request } of city.training ?? []) {
        if (request.type === 'recruit' && request.destinationArmyId === army.id) request.destinationArmyId = stationed.id;
      }
      removeRealmArmy(state, army);
      noteRealm(state, 'march', `${province(destination.id).name} · troops joined the garrison.`, stationed.faction, [stationed.faction]);
      return;
    }
  }
  if (state.armies.some((other) => realmArmyOnLand(other) && other.id !== army.id && distance(plan.stop, other.position) < 0.1)) return 'Another army occupies this location.';
  clearRealmSiege(state, army);
  leaveRealmCity(state, army);
  const previous = plan.route.points.at(-2) ?? army.position;
  const lastLength = distance(previous, plan.stop);
  if (lastLength > 0.000001) army.lastApproach = [(plan.stop[0] - previous[0]) / lastLength, (plan.stop[1] - previous[1]) / lastLength];
  army.marchPath = [...plan.route.points];
  army.position = plan.stop;
  army.movement = plan.movement;
  if (destination) {
    army.cityId = destination.id;
    destination.armyId = army.id;
  }
  noteRealm(state, 'march', destination ? `${province(destination.id).name} · the army joined the garrison.`
    : army.units.length === 1 ? 'The unit has completed its march.' : 'The army has completed its march.', army.faction, [army.faction]);
}

function marchLand(state: RealmState, armyId: string, target: Point): string | undefined {
  const army = ownedArmy(state, armyId);
  if (army && armyBesieged(state, army)) return 'The siege has closed the gates. The army can launch a sortie.';
  return army ? startRealmMarch(state, army, target) : 'This route is unavailable to the army.';
}

export function planRealmUnitMarch(state: RealmState, armyId: string, unitId: string, target: Point, visibleOnly = true): RealmUnitMarchPlan | null {
  const army = ownedArmy(state, armyId);
  const unit = army?.units.find(({ id, strength }) => id === unitId && strength > 0);
  if (!army || !unit || army.movement <= 0 || realmPassageLocked(state, army.id)) return null;
  const detaches = army.units.length > 1;
  if (detaches && (army.siegeCityId || realmArmyInContact(state, army, visibleOnly))) return null;
  const journey = planRealmMarchJourney(state, army, target, visibleOnly);
  if (!journey) return null;
  const plan = clipRealmLandMarch(state, army, journey, visibleOnly);
  if (plan.route.cost <= 0.000001) return null;
  if (!detaches) return { ...plan, journey, detaches, parentMovement: null };
  const movement = plan.contact && landUnitCanFight(unit.kind) && plan.movement + 0.000001 >= CONTACT_COST ? CONTACT_COST : 0;
  return { ...plan, journey, movement, detaches, parentMovement: Math.max(0, plan.movement - movement) };
}

function marchUnit(state: RealmState, action: Extract<RealmAction, { type: 'march-unit' }>): string | undefined {
  const source = ownedArmy(state, action.armyId);
  const unit = source?.units.find(({ id }) => id === action.unitId);
  if (!source || !unit) return 'Select a unit from your army.';
  if (source.units.length === 1) return marchLand(state, source.id, action.target);
  const plan = planRealmUnitMarch(state, source.id, unit.id, action.target, false);
  if (!plan) return 'The unit cannot follow this route.';
  const detached = buildRealmArmy(state, source.faction, source.position, [unit], null);
  detached.retreated = source.retreated;
  const error = applyLandMarch(state, detached, plan);
  if (error) return error;
  keepRealmMarchRemainder(detached, plan.journey, plan.route, Boolean(plan.contact));
  source.units = source.units.filter(({ id }) => id !== unit.id);
  source.movement = plan.parentMovement!;
}

function armyCanFight(army: RealmArmy | undefined): army is RealmArmy {
  return Boolean(army && realmArmyOnLand(army) && army.movement + 0.00001 >= CONTACT_COST
    && army.units.some(({ kind, strength }) => strength > 0 && landUnitCanFight(kind)));
}

export function realmAssaultProblem(state: RealmState, armyId: string, cityId: string): string | undefined {
  const army = ownedArmy(state, armyId);
  const city = state.cities.find(({ id }) => id === cityId);
  if (army && army.movement + 0.00001 < CONTACT_COST) return 'An assault or siege requires 10 MP.';
  if (!armyCanFight(army) || !city || !atWar(state, army.faction, city.owner)) return 'Assault and siege are unavailable.';
  if (army.cityId || (army.siegeCityId && army.siegeCityId !== city.id) || (city.siegeArmyId && city.siegeArmyId !== army.id)) return 'The siege position is already occupied.';
  const gate = province(city.id).gate;
  if (distance(army.position, gate) > CONTACT_RANGE + 0.00001 || !directLegal(army.position, gate, (point) => Number.isFinite(landCost(point)))) return 'Move within eight steps of the gates.';
}

function encircleCity(state: RealmState, army: RealmArmy, city: RealmCity) {
  clearRealmLandPortBlockade(army);
  city.siegeArmyId = army.id;
  city.servicesBlocked = true;
  army.siegeCityId = city.id;
  army.movement = 0;
  noteRealm(state, 'siege', `${province(city.id).name} · siege.`);
}

function reconsiderAssault(state: RealmState, choice: 'withdraw' | 'siege') {
  const match = state.pending;
  if (match?.kind !== 'land' || match.mode !== 'assault' || match.phase !== 'choice'
    || match.attackerFaction !== state.player || state.turn !== state.player) return 'The assault decision has already been made.';
  const army = ownedArmy(state, match.attackerId);
  const city = state.cities.find(({ id }) => id === match.cityId);
  if (!army || !city || (city.siegeArmyId && city.siegeArmyId !== army.id)) return 'The army is no longer near the city.';
  // The encounter already reserved the contact cost. No combat or relief has occurred.
  if (choice === 'siege') encircleCity(state, army, city);
  else {
    const exit = !army.retreated && landRetreatOptions(state, army, province(city.id).gate)[0];
    if (!exit) return 'There is no safe retreat route.';
    clearRealmSiege(state, army);
    army.marchPath = [army.position, exit];
    army.position = exit;
    army.movement = 0;
    army.retreated = true;
    noteRealm(state, 'march', `The army withdrew from ${province(city.id).name} without a fight.`, army.faction, [army.faction]);
  }
  state.pending = null;
  state.phase = 'orders';
}

function siegeOrAssault(state: RealmState, armyId: string, cityId: string, assault: boolean): string | undefined {
  const problem = realmAssaultProblem(state, armyId, cityId);
  if (problem) return problem;
  const army = ownedArmy(state, armyId)!;
  const city = state.cities.find(({ id }) => id === cityId)!;
  if (!assault) {
    if (city.siegeArmyId === army.id) return 'The army is already conducting a siege.';
    encircleCity(state, army, city);
    return;
  }
  return enterRealmLandBattle(state, army, 'assault', state.armies.find(({ id }) => id === city.armyId), city);
}

function disband(state: RealmState, unitIds: string[]): string | undefined {
  const remove = new Set(unitIds);
  const armies = state.armies.filter(({ faction, units }) => faction === state.turn && units.some(({ id }) => remove.has(id)));
  const fleets = state.fleets.filter(({ faction, ships }) => faction === state.turn && ships.some(({ id }) => remove.has(id)));
  if (!remove.size || armies.flatMap(({ units }) => units).filter(({ id }) => remove.has(id)).length
    + fleets.flatMap(({ ships }) => ships).filter(({ id }) => remove.has(id)).length !== remove.size) return 'Select troops or ships you control.';
  if (fleets.some((fleet) => realmFleetCargo(state, fleet.id).reduce((total, army) =>
    total + army.units.filter(({ id }) => !remove.has(id)).length, 0) > realmFleetTransportCapacity({ ships: fleet.ships.filter(({ id }) => !remove.has(id)) }))) {
    return 'Disembark or transfer the army before disbanding the ships carrying it.';
  }
  const faction = realmFaction(state, state.turn)!;
  const due = faction.ledger;
  if (state.phase === 'deficit') {
    const land = armies.flatMap(({ units }) => units).filter(({ id }) => remove.has(id)).reduce((sum, unit) => sum + realmRecruitOptions[unit.kind].upkeep, 0);
    const water = fleets.flatMap(({ ships }) => ships).filter(({ id }) => remove.has(id)).reduce((sum, ship) => sum + NAVAL_SHIPS[ship.kind].upkeep, 0);
    if (!due || faction.gold < due.landUpkeep + due.fleetUpkeep - land - water) return 'There is still too little gold after disbanding.';
    faction.ledger = { ...due, landUpkeep: due.landUpkeep - land, fleetUpkeep: due.fleetUpkeep - water, net: due.net + land + water };
  } else if (armies.some(({ held }) => held) || fleets.some(({ held }) => held)) {
    return 'The formation is waiting to return to the map.';
  } else if (armies.some((army) => army.siegeCityId || armyBesieged(state, army) || realmArmyInContact(state, army))
    || fleets.some((fleet) => state.blockades.some(({ fleetId }) => fleetId === fleet.id) || fleetInContact(state, fleet))) {
    return 'Disengage the formation from contact, siege, or blockade first.';
  }
  for (const army of armies) {
    army.units = army.units.filter(({ id }) => !remove.has(id));
    if (!army.units.length) removeRealmArmy(state, army);
  }
  for (const fleet of fleets) {
    fleet.ships = fleet.ships.filter(({ id }) => !remove.has(id));
    if (!fleet.ships.length) removeRealmFleet(state, fleet);
  }
  noteRealm(state, 'disband', `Units disbanded · ${remove.size}.`, faction.id, [faction.id]);
  if (state.phase === 'deficit') finishRealmPreparation(state, faction.ledger!);
}

function dispatchLandTransfer(state: RealmState, source: RealmArmy, parts: RealmUnit[], target: RealmArmy,
  replacementCommander?: string): string | undefined {
  const origin = source.cityId ?? undefined;
  const all = parts.length === source.units.length;
  const wantsDeparturePoint = !all || origin !== undefined;
  const position = wantsDeparturePoint ? splitPoint(source.position, (point) => !state.armies.some((army) => realmArmyOnLand(army)
    && distance(army.position, point) < 0.1) && directLegal(source.position, point, (sample) => realmCanEnter(state, source.faction, sample))
    && !realmArmyInContact(state, { ...source, position: point, cityId: null })) : source.position;
  if (!position) return 'There is no clear exit for the marching column.';
  const remaining = source.movement - distance(source.position, position) * landCost(position);
  if (remaining < 0) return 'The column requires more movement points to form up.';
  const column = all ? source : buildRealmArmy(state, source.faction, position, parts, null);
  if (all) {
    leaveRealmCity(state, source);
    column.position = position;
  } else {
    const sent = new Set(parts.map(({ id }) => id));
    const previousSize = source.units.length;
    source.units = source.units.filter(({ id }) => !sent.has(id));
    source.movement = remaining * source.units.length / previousSize;
    column.retreated = source.retreated;
  }
  column.movement = 0;
  column.dispatch = { ...(origin ? { cityId: origin } : {}), destinationArmyId: target.id, departureTurn: realmFaction(state, source.faction)!.turns,
    ...(all && replacementCommander === source.commanderId ? { replacementCommander } : {}) };
  rememberRealmDispatchRoute(state, column, target);
  noteRealm(state, 'march', 'The units are on their way to join the army.', source.faction, [source.faction]);
}

function transferLand(state: RealmState, action: Extract<RealmAction, { type: 'transfer' }>): string | undefined {
  const source = ownedArmy(state, action.armyId);
  const target = action.targetArmyId ? ownedArmy(state, action.targetArmyId) : undefined;
  if (!source || source.movement <= 0 || source.siegeCityId || armyBesieged(state, source) || realmArmyInContact(state, source)) return 'This army is unavailable for unit transfers.';
  const selection = new Set(action.unitIds);
  const units = source.units.filter(({ id }) => selection.has(id));
  if (!units.length || units.length !== selection.size) return 'Select whole units to transfer.';
  if (action.targetArmyId) {
    const quote = realmTransferQuote(state, source.id, action.unitIds, action.targetArmyId);
    if (quote.error || !target) return quote.error ?? 'Units cannot be transferred to this army.';
    if (!quote.immediate) return dispatchLandTransfer(state, source, units, target, action.replacementCommander);
    if (realmArmyInContact(state, target)) return 'Units cannot be transferred to this army.';
  }
  const retreat = source.retreated || Boolean(target?.retreated);
  let movement = 0;
  if (target) {
    if (action.replacementCommander && units.length === source.units.length && action.replacementCommander === source.commanderId) {
      releaseHero(state.heroes, target.id, realmFaction(state, source.faction)?.turns ?? 0);
      const incoming = state.heroes.heroes.find(({ id }) => id === source.commanderId);
      if (incoming) incoming.groupId = target.id;
      target.commanderId = source.commanderId;
    }
    target.units.push(...units);
    target.movement = 0;
    target.retreated = retreat;
  } else {
    const available = (point: Point) => {
      const gap = distance(source.position, point);
      return gap <= 1.00001 && gap >= 0.01 && !state.armies.some((army) => realmArmyOnLand(army) && distance(army.position, point) < 0.1)
        && directLegal(source.position, point, (sample) => realmCanEnter(state, source.faction, sample))
        && !realmArmyInContact(state, { ...source, position: point, cityId: null });
    };
    const point = action.target ?? splitPoint(source.position, available);
    if (!point || units.length === source.units.length || !available(point)) return 'There is no room for a new army.';
    const center: Point = [(source.position[0] + point[0]) / 2, (source.position[1] + point[1]) / 2];
    const remaining = source.movement - distance(source.position, point) * landCost(center);
    if (remaining < 0) return 'Splitting the army requires more movement points.';
    const newArmy = buildRealmArmy(state, source.faction, point, units, null);
    newArmy.movement = remaining * units.length / source.units.length;
    newArmy.marchPath = [source.position, point];
    newArmy.retreated = retreat;
    movement = remaining - newArmy.movement;
  }
  source.units = source.units.filter(({ id }) => !selection.has(id));
  source.movement = movement;
  source.retreated = retreat;
  delete source.dispatch;
  if (!source.units.length) {
    if (target) {
      regroupRealmAgents(state, source, target);
      if (source.agentSabotageTurn !== undefined) target.agentSabotageTurn = Math.max(source.agentSabotageTurn, target.agentSabotageTurn ?? 0);
    }
    removeRealmArmy(state, source);
  }
}

export function planRealmFleet(state: RealmState, fleetId: string, target: Point, visibleOnly = true) {
  const fleet = ownedFleet(state, fleetId);
  return fleet ? planRealmSeaPassage(state, fleet, target, visibleOnly) : null;
}

function repairShip(state: RealmState, action: Extract<RealmAction, { type: 'repair-ship' }>): string | undefined {
  const city = recruitService(state, action.cityId, true);
  const fleet = city ? fleetAtPort(state, city.id, state.turn) : undefined;
  const ship = fleet?.ships.find(({ id }) => id === action.shipId);
  const faction = realmFaction(state, state.turn)!;
  if (!city || city.shipRefillUsed || !fleet || !ship || ship.condition >= 100) return 'The ship cannot be repaired right now.';
  if (faction.gold < 5) return 'Insufficient gold.';
  faction.gold -= 5;
  ship.condition = Math.min(100, ship.condition + 20);
  fleet.movement = 0;
  city.shipRefillUsed = true;
}

function transferShips(state: RealmState, action: Extract<RealmAction, { type: 'transfer-ships' }>): string | undefined {
  const fleet = ownedFleet(state, action.fleetId);
  const target = action.targetFleetId ? ownedFleet(state, action.targetFleetId) : undefined;
  const available = (group: Fleet) => group.movement > 0 && !state.blockades.some(({ fleetId }) => fleetId === group.id)
    && !fleetInContact(state, group);
  if (!fleet || !available(fleet)) return 'This fleet is unavailable for ship transfers.';
  const selection = new Set(action.shipIds);
  const ships = fleet.ships.filter(({ id }) => selection.has(id));
  if (!ships.length || ships.length !== selection.size) return 'Select whole ships.';
  const remaining = fleet.ships.filter(({ id }) => !selection.has(id));
  const departingCargo = realmFleetCargo(state, fleet.id);
  if (remaining.length && realmFleetTransportLoad(state, fleet.id) > realmFleetTransportCapacity({ ships: remaining })) {
    return 'The remaining ships will have too little room for the army.';
  }
  const retreat = fleet.retreated || Boolean(target?.retreated);
  if (action.targetFleetId && (!target || target === fleet || !available(target) || distance(target.position, fleet.position) > CONTACT_RANGE
    || target.ships.length + ships.length > 4 || !Number.isFinite(waterLineCost(fleet.position, target.position)))) return 'Ships cannot be transferred to this fleet.';
  if (target) {
    if (!remaining.length && realmFleetTransportLoad(state, fleet.id) + realmFleetTransportLoad(state, target.id)
      > realmFleetTransportCapacity({ ships: [...target.ships, ...ships] })) return 'The combined fleet will have too little room for the armies.';
    if (action.replacementCommander === fleet.commanderId && ships.length === fleet.ships.length) {
      releaseHero(state.heroes, target.id, realmFaction(state, fleet.faction)?.turns ?? 0);
      const incoming = state.heroes.heroes.find(({ id }) => id === fleet.commanderId);
      if (incoming) incoming.groupId = target.id;
      target.commanderId = fleet.commanderId;
    }
    target.ships.push(...ships);
    if (!remaining.length && departingCargo.length) {
      for (const army of departingCargo) army.embarkedOn = target.id;
      if (!target.transportPortId && fleet.transportPortId) target.transportPortId = fleet.transportPortId;
    }
    target.movement = 0;
    target.retreated = retreat;
  } else {
    const available = (point: Point) => {
      const gap = distance(point, fleet.position);
      return gap <= 1.00001 && gap >= 0.01 && !state.fleets.some((other) => !other.held && distance(other.position, point) < 0.1)
        && Number.isFinite(waterLineCost(fleet.position, point)) && !fleetInContact(state, { ...fleet, position: point });
    };
    const position = action.target ?? splitPoint(fleet.position, available);
    if (!position || !remaining.length || !available(position)) return 'There is no room for a new fleet.';
    const created = buildRealmFleet(state, state.turn, position, ships);
    created.marchPath = [fleet.position, position];
    created.retreated = retreat;
  }
  fleet.ships = remaining;
  fleet.movement = 0;
  fleet.retreated = retreat;
  if (!fleet.ships.length) removeRealmFleet(state, fleet);
}

export function realmDiplomacyActor(state: RealmState): number | undefined {
  if (state.diplomacy.negotiation) return state.diplomacy.negotiation.to;
  const pending = state.diplomacy.pending;
  if (pending?.kind === 'offer' || pending?.kind === 'vassalage') return pending.to;
  if (pending?.kind === 'call') return pending.stage === 'invite' ? pending.defender : pending.ally;
}

function peaceCleanup(state: RealmState) {
  for (const army of state.armies) {
    const city = state.cities.find(({ id }) => id === army.siegeCityId);
    if (city && !atWar(state, army.faction, city.owner)) clearRealmSiege(state, army);
  }
  state.blockades = clearInvalidBlockades(state.blockades, realmPorts(state), state.fleets, (a, b) => atWar(state, a, b));
  evictRealmGuests(state);
}

const councilFactionName = (id: number) => realmFactionIdentity(id)?.name ?? String(id);

function finishWarDeclaration(state: RealmState, war: NonNullable<DiplomacyDecision['war']>, cause?: 'ultimatum' | 'alliance' | 'independence' | 'negotiation') {
  const betrayed = war.breachedPeace || war.broken.length > 0 || hasActiveCompact(state.diplomacy, war.from, war.to);
  if (betrayed) changeRealmHonor(state, war.from, -12, 'Broken obligation');
  advanceRealmNegotiations(state);
  evictRealmGuests(state, cause === 'ultimatum' ? undefined : war);
  const reason = cause === 'ultimatum' ? 'The province\'s ruler declared war after the troops refused to withdraw.'
    : cause === 'alliance' ? 'The realm entered the war in response to its ally\'s call.'
    : cause === 'independence' ? 'The vassal began a war of independence.' : cause === 'negotiation' ? 'The realm joined the war under a negotiated agreement.' : undefined;
  const details = [reason, betrayed ? 'The declaration of war violated existing commitments.' : undefined].filter(Boolean).join('\n');
  noteRealm(state, 'diplomacy', realmWarHeadline(war.from, war.to), war.from, state.diplomacy.factionIds, details);
}

function announceAlliance(state: RealmState, from: number, to: number) {
  noteRealm(state, 'diplomacy', `${councilFactionName(from)} and ${councilFactionName(to)} formed an alliance.`, from, state.diplomacy.factionIds);
}

function finishPeace(state: RealmState, peace: NonNullable<DiplomacyDecision['peace']>) {
  peaceCleanup(state);
  const { from, to } = peace;
  const treaty = diplomaticStatus(state.diplomacy, from, to) === 'truce' ? 'a truce' : 'a peace treaty';
  noteRealm(state, 'diplomacy', `${councilFactionName(from)} and ${councilFactionName(to)} agreed to ${treaty}.`, from, state.diplomacy.factionIds);
}

function announceTermination(state: RealmState, result: DiplomacyDecision) {
  const termination = result.termination;
  if (!termination) return;
  const { from, to, treaty, effectiveRound, compactId } = termination;
  const immediate = effectiveRound <= state.round;
  if (immediate) {
    changeRealmHonor(state, from, -10, 'Refusal to aid an ally');
    advanceRealmNegotiations(state);
    evictRealmGuests(state);
  } else if (compactId) changeRealmHonor(state, from, -5, 'Early treaty termination');
  const audience = treaty === 'alliance' ? state.diplomacy.factionIds : [from, to];
  const topic = treaty === 'alliance' ? 'alliance' : 'treaty';
  const first = councilFactionName(from);
  const second = councilFactionName(to);
  noteRealm(state, 'diplomacy', immediate
    ? `${first} and ${second} · ${topic} ended.`
    : `${first} and ${second} · ${topic} ends in round ${effectiveRound}.`, from, audience);
}

function noteNegotiation(state: RealmState, result: RealmNegotiationDecision, parties: readonly [number, number]) {
  if (result.peace) finishPeace(state, result.peace);
  if (result.independence) {
    const { vassal } = result.independence;
    evictRealmGuests(state);
    noteRealm(state, 'diplomacy', `The ${councilFactionName(vassal)} gained independence.`, vassal, state.diplomacy.factionIds);
  }
  if (result.outcome === 'accepted' && state.diplomacy.compacts?.at(-1)?.terms.some((term) => term.kind === 'treaty' && term.treaty === 'alliance')) {
    announceAlliance(state, ...parties);
  }
  for (const decision of result.foreignActions ?? []) {
    if (decision.war) finishWarDeclaration(state, decision.war, 'negotiation');
    announceTermination(state, decision);
  }
  const message = result.outcome === 'accepted' ? 'The council accepted the terms.'
    : result.outcome === 'rejected' ? 'The council rejected the terms.'
      : result.outcome === 'countered' ? 'The council made a counteroffer.' : undefined;
  if (message) noteRealm(state, 'diplomacy', message, parties[1], [...parties]);
}

function resolveBotsInCouncil(state: RealmState): void {
  for (let i = 0; i < 8; i++) {
    const pending = state.diplomacy.pending;
    const actor = realmDiplomacyActor(state);
    if (!actor || actor === state.player) break;
    const negotiation = state.diplomacy.negotiation;
    if (negotiation) {
      const decision = resolveRealmBotNegotiation(state, actor);
      if (!decision.ok) break;
      noteNegotiation(state, decision, [negotiation.from, negotiation.to]);
      continue;
    }
    if (!pending) break;
    if (pending.kind === 'offer') {
      const accept = acceptRealmBotAgreement(state, actor, pending.from, pending.treaty);
      const decision = respondToAgreement(state.diplomacy, actor, pending.id, accept);
      if (decision.peace) finishPeace(state, decision.peace);
      if (accept && decision.ok && pending.treaty === 'alliance') announceAlliance(state, pending.from, actor);
    } else if (pending.kind === 'vassalage') {
      const accept = acceptRealmBotVassalage(state, pending);
      const decision = respondVassalage(state.diplomacy, actor, pending.id, accept);
      noteVassalageResponse(state, pending, accept && decision.ok);
    } else {
      const accept = pending.stage === 'invite' || acceptRealmBotAllianceCall(state, pending.ally, pending.defender, pending.aggressor);
      const decision = answerAllianceCall(state.diplomacy, actor, pending.id, accept, accept);
      if (decision.war) finishWarDeclaration(state, decision.war, 'alliance');
      announceTermination(state, decision);
    }
  }
  state.phase = realmDiplomacyActor(state) ? 'interruption' : 'orders';
}

function noteVassalageResponse(state: RealmState, offer: { suzerain: number; vassal: number }, accepted: boolean) {
  const { suzerain, vassal } = offer;
  const message = accepted ? `The ${councilFactionName(vassal)} recognized the ${councilFactionName(suzerain)} as their suzerain.`
    : 'The Council rejected the vassalage proposal.';
  noteRealm(state, 'diplomacy', message, vassal, accepted ? state.diplomacy.factionIds : [suzerain, vassal]);
}

function perform(state: RealmState, action: RealmAction): string | undefined {
  if (action.type === 'resolve-occupation') return resolveRealmOccupation(state, action);
  if (state.occupation && action.type !== 'dismiss-report') return 'Decide the fate of the captured province first.';
  if (action.type === 'answer-passage') {
    const decision = answerRealmPassage(state, action);
    if (decision.war) {
      finishWarDeclaration(state, decision.war, 'ultimatum');
      resolveBotsInCouncil(state);
    }
    return decision.error;
  }
  if (realmPassageDecision(state)) return 'Resolve the troop passage dispute first.';
  if ('armyId' in action && action.armyId && realmPassageLocked(state, action.armyId)
    || action.type === 'transfer' && action.targetArmyId && realmPassageLocked(state, action.targetArmyId)) {
    return 'The army lacks right of passage. Wait for the border dispute to be resolved.';
  }
  if (action.type === 'acknowledge-campaign-start') {
    if (!state.campaignStart || state.round !== 1 || state.turn !== state.player) return 'The opening brief has already been dismissed.';
    state.campaignStart.briefingRead = true;
    return;
  }
  if (action.type === 'dismiss-report') { state.report = null; return; }
  if (action.type === 'apply-land-battle') return applyRealmLandResult(state, action.battle);
  if (action.type === 'apply-naval-battle') return finishRealmNavalResult(state, action.result, action.stayAtPort);
  if (action.type === 'reconsider-assault') return reconsiderAssault(state, action.choice);
  if (action.type === 'answer-battle') return answerRealmBattle(state, action.choice, action.target);
  if (action.type === 'answer-negotiation') {
    const pending = state.diplomacy.negotiation;
    if (!pending || pending.to !== state.player) return 'The Council is waiting for the other party.';
    const decision = respondRealmNegotiation(state, state.player, action.id, action.response);
    if (!decision.ok) return decision.error ?? 'You cannot respond right now.';
    noteNegotiation(state, decision, [pending.from, pending.to]);
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'answer-vassalage') {
    const pending = state.diplomacy.pending;
    if (pending?.kind !== 'vassalage' || pending.to !== state.player) return 'The Council is waiting for the other party.';
    const decision = respondVassalage(state.diplomacy, state.player, action.id, action.accept);
    if (!decision.ok) return decision.reason ?? 'Offer already considered.';
    noteVassalageResponse(state, pending, action.accept);
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'answer-offer' || action.type === 'answer-call') {
    if (realmDiplomacyActor(state) !== state.player) return 'The Council is waiting for the other party.';
    const pending = state.diplomacy.pending;
    const result = action.type === 'answer-offer' ? respondToAgreement(state.diplomacy, state.player, action.id, action.accept)
      : answerAllianceCall(state.diplomacy, state.player, action.id, action.accept, action.confirmBreach);
    if (!result.ok) return result.reason ?? 'The Council reached no decision.';
    if (result.peace) finishPeace(state, result.peace);
    if (result.war) finishWarDeclaration(state, result.war, 'alliance');
    if (action.accept && pending?.kind === 'offer' && pending.treaty === 'alliance') announceAlliance(state, pending.from, pending.to);
    announceTermination(state, result);
    noteRealm(state, 'diplomacy', action.accept ? 'The Council accepted the proposal.' : 'The Council rejected the proposal.', state.player);
    resolveBotsInCouncil(state);
    return;
  }
  if (state.phase === 'deficit' && action.type === 'disband') return disband(state, action.unitIds);
  if (state.phase !== 'orders' || state.report) return 'Resolve the current event first.';
  if (action.type === 'set-tax-policy') return setRealmTaxPolicy(state, action.rate, action.resetCityOverrides);
  if (action.type === 'set-city-tax') return setRealmCityTax(state, action.cityId, action.rate);
  if (action.type === 'propose-vassalage' || action.type === 'release-vassal' || action.type === 'independence') {
    if (state.tutorial) return 'Vassalage is unavailable in the tutorial campaign.';
    if (action.type === 'propose-vassalage' && state.firstOrder) return 'Proposals are available before your first order.';
    const result = action.type === 'propose-vassalage' ? proposeVassalage(state.diplomacy, state.turn, action.target, action.as)
      : action.type === 'release-vassal' ? releaseVassalage(state.diplomacy, state.turn, action.target)
        : declareIndependence(state.diplomacy, state.turn, action.target, action.confirmBreach);
    if (!result.ok) return result.reason ?? 'That action is unavailable.';
    if (result.war) finishWarDeclaration(state, result.war, 'independence');
    if (action.type === 'release-vassal') {
      evictRealmGuests(state);
      noteRealm(state, 'diplomacy', `The ${councilFactionName(action.target)} were released from vassalage.`,
        state.turn, state.diplomacy.factionIds);
    }
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'negotiate') {
    const decision = proposeRealmNegotiation(state, state.turn, action.target, action.terms, action.intent);
    if (!decision.ok) return decision.error ?? 'The offer is unavailable.';
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'offer' || action.type === 'war' || action.type === 'terminate-treaty') {
    if (action.type === 'offer' && state.firstOrder) return 'Proposals are available before your first order.';
    const decision = action.type === 'offer' ? offerAgreement(state.diplomacy, state.turn, action.target, action.treaty)
      : action.type === 'war' ? declareWar(state.diplomacy, state.turn, action.target, action) : notifyTreatyTermination(state.diplomacy, state.turn, action.target, action.treaty);
    if (!decision.ok) return decision.reason ?? 'This decision is unavailable.';
    if (decision.war) finishWarDeclaration(state, decision.war);
    announceTermination(state, decision);
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'answer-field-promotion') return answerFieldPromotion(state, action.id, action.choice);
  if (action.type === 'set-vassal-trade-levy') return setRealmVassalTradeLevy(state, action.target, action.percent);
  if (action.type === 'answer-province-event') {
    const result = answerRealmProvinceEvent(state, action.eventId, action.choice);
    if (result.error) return result.error;
    if (result.notice) noteRealmProvinceEvent(state, result.notice, state.turn);
    return;
  }
  if (action.type === 'end-turn') {
    if (state.turn === state.player && state.fieldPromotions?.length) return 'Decide on the promotion in the Chronicle.';
    if (state.turn === state.player && realmProvinceEventChoices(state).length) return 'Decide on the city\'s proposal in the Chronicle.';
    advanceRealmTurn(state);
    return;
  }
  state.firstOrder = true;
  switch (action.type) {
    case 'restore-vassal': return restoreRealmVassal(state, action);
    case 'recruit-agent':
    case 'agent-march':
    case 'agent-mission':
    case 'learn-agent-skill':
    case 'attach-agent':
    case 'detach-agent':
    case 'agent-voyage': return applyRealmAgentAction(state, action);
    case 'stop-dispatch': {
      const army = ownedArmy(state, action.armyId);
      if (!army?.dispatch) return 'The unit is currently under no orders to merge.';
      delete army.dispatch;
      return;
    }
    case 'cancel-march': {
      const army = ownedArmy(state, action.groupId);
      const group = army ?? ownedFleet(state, action.groupId);
      if (!group || (!group.marchOrder && !army?.dispatch)) return 'The formation has no route to cancel.';
      delete group.marchOrder;
      if (army) delete army.dispatch;
      return;
    }
    case 'march': return marchLand(state, action.armyId, action.target);
    case 'march-unit': return marchUnit(state, action);
    case 'recruit': return beginRealmTraining(state, action.cityId,
      { type: 'recruit', kind: action.kind, destinationArmyId: action.destinationArmyId }, action.queue);
    case 'retrain': return beginRealmTraining(state, action.cityId, { type: 'retrain', kind: action.kind, unitId: action.unitId }, action.queue);
    case 'cancel-training': return cancelRealmTraining(state, action.cityId, action.orderId);
    case 'build-city': return submitRealmConstruction(state, action.cityId, action.project, action.queue);
    case 'cancel-construction': return cancelRealmConstruction(state, action.cityId, action.orderId);
    case 'trade-commodity': {
      const error = tradeProvinceCommodity(state, action);
      if (error) return error;
      noteRealm(state, 'naval', `${province(action.cityId).name} · ${commodityOrderText(action, state.cities.find(({ id }) => id === action.cityId))}`,
        state.turn, [state.turn, action.partnerId]);
      return;
    }
    case 'sign-trade-contract': {
      const contract = signRealmTradeContract(state, action, action.deliveries);
      if (typeof contract === 'string') return contract;
      noteRealm(state, 'naval', `Contract signed · ${realmTradeContractText(contract)}.`, contract.faction, [contract.faction, contract.partnerId]);
      return;
    }
    case 'cancel-trade-contract': {
      const contract = cancelRealmTradeContract(state, action.contractId);
      if (!contract) return 'The contract has ended or belongs to another realm.';
      noteRealm(state, 'naval', `Contract ended · ${realmTradeContractText(contract)}`, state.turn, [contract.faction, contract.partnerId]);
      return;
    }
    case 'intercept-trade-route': return interceptRealmTradeRoute(state, action.routeId, action.groupId, action.method);
    case 'lift-trade-interception': return releaseRealmTradeInterception(state, action.routeId);
    case 'refill': return replenishLand(state, action.cityId, action.unitId);
    case 'disband': return disband(state, action.unitIds);
    case 'transfer': return transferLand(state, action);
    case 'siege': case 'assault': return siegeOrAssault(state, action.armyId, action.cityId, action.type === 'assault');
    case 'lift-siege': {
      const army = ownedArmy(state, action.armyId);
      if (!army?.siegeCityId) return 'The army is conducting no siege.';
      clearRealmSiege(state, army);
      return;
    }
    case 'engage': {
      const army = ownedArmy(state, action.armyId);
      const foe = state.armies.find((army) => realmArmyOnLand(army) && army.id === action.targetId && !army.cityId);
      if (!armyCanFight(army) || army.cityId || !foe || !atWar(state, army.faction, foe.faction)
        || distance(army.position, foe.position) > CONTACT_RANGE + 0.00001 || !directLegal(army.position, foe.position, (point) => Number.isFinite(landCost(point)))) {
        return 'No eligible field engagement. You need 10 MP and must be within eight steps.';
      }
      return enterRealmLandBattle(state, army, 'field', foe);
    }
    case 'sortie': return beginRealmSortie(state, action.cityId);
    case 'raid-irrigation': return raidRealmIrrigation(state, action.armyId, action.cityId);
    case 'blockade-land': return blockadeRealmPortByLand(state, action);
    case 'lift-land-blockade': return liftRealmLandPortBlockade(state, action.armyId);
    case 'fleet-march': {
      const fleet = ownedFleet(state, action.fleetId);
      return fleet ? startRealmFleetMarch(state, fleet, action.target) : 'This route is unavailable to the fleet.';
    }
    case 'embark': return beginRealmEmbark(state, action);
    case 'disembark': return finishRealmDisembark(state, action);
    case 'transfer-cargo': return transferRealmCargo(state, action);
    case 'engage-fleet': {
      const fleet = ownedFleet(state, action.fleetId);
      const target = state.fleets.find(({ id, held }) => id === action.targetId && !held);
      if (!fleet || !target || !navalContact(fleet, target, (a, b) => atWar(state, a, b))) return 'No valid naval encounter.';
      const port = realmPorts(state).find(({ dock, owner }) => owner === target.faction && distance(dock, target.position) < 0.01);
      const blockade = state.blockades.find(({ fleetId }) => fleetId === target.id);
      return enterRealmNavalBattle(state, fleet, target, port?.id ?? blockade?.portId);
    }
    case 'blockade': {
      if (action.policy !== undefined && !portBlockadePolicies.includes(action.policy)) return 'Choose a blockade policy.';
      const problem = realmPortBlockadeProblem(state, action.portId, action.fleetId);
      if (problem) return problem;
      const fleet = ownedFleet(state, action.fleetId);
      const port = realmPorts(state).find(({ id }) => id === action.portId);
      if (!fleet || !port) return 'Select a fleet and port you control.';
      const free = state.freeBlockade?.fleetId === fleet.id && state.freeBlockade.portId === port.id;
      if (free) delete state.freeBlockade;
      fleet.movement = 0;
      const blockade = { fleetId: fleet.id, portId: port.id, ...(action.policy && action.policy !== 'closed' ? { policy: action.policy } : {}) };
      state.blockades.push(blockade);
      noteRealmBlockade(state, blockade, nextRealmId(state, 'blockade'));
      return;
    }
    case 'port-blockade-policy': return setRealmPortBlockadePolicy(state, action.portId, action.groupId, action.policy);
    case 'relieve-port': return relieveRealmPort(state, action.portId, action.groupId, action.blockaderId);
    case 'lift-blockade': {
      if (!ownedFleet(state, action.fleetId)) return 'This fleet belongs to another realm.';
      state.blockades = state.blockades.filter(({ fleetId }) => fleetId !== action.fleetId);
      return;
    }
    case 'recruit-ship': return beginRealmTraining(state, action.cityId, { type: 'ship', kind: action.kind }, action.queue);
    case 'repair-ship': return repairShip(state, action);
    case 'transfer-ships': return transferShips(state, action);
    case 'learn-skill': {
      const group = state.heroes.heroes.find(({ id }) => id === action.heroId)?.groupId;
      if (!group || !(ownedArmy(state, group) || ownedFleet(state, group))) return 'The commander is currently unavailable.';
      return learnSkill(state.heroes, action.heroId, action.branch, { actingFaction: state.turn, freePhase: true }) ? undefined : 'This skill is unavailable.';
    }
    case 'appoint': return appointCommander(state, action.groupId, action.heroId);
  }
}

export function trainingInterruptedBy(state: RealmState, action: RealmAction) {
  if (action.type !== 'march' && action.type !== 'march-unit' && action.type !== 'embark' && action.type !== 'transfer') return [];
  const army = ownedArmy(state, action.armyId);
  if (!army?.cityId) return [];
  const ids = new Set(action.type === 'march-unit' ? [action.unitId] : action.type === 'transfer' ? action.unitIds : army.units.map(({ id }) => id));
  return realmCityTraining(state, army.cityId).orders.filter(({ request, paid }) =>
    paid && request.type === 'retrain' && ids.has(request.unitId)).map((order) => ({ cityId: army.cityId!, order }));
}

export function actRealm(state: RealmState, action: RealmAction): { state: RealmState; error?: string } {
  const next = JSON.parse(JSON.stringify(state)) as RealmState;
  if (action.type === 'recruit' && action.destinationArmyId !== undefined) {
    const problem = dispatchOrderError(state, action.destinationArmyId, action.cityId, action.kind);
    if (problem) return { state, error: problem };
  }
  for (const { cityId, order } of trainingInterruptedBy(state, action)) {
    if (!action.cancelTrainingIds?.includes(order.id)) return { state, error: 'Confirm the retraining cancellation first.' };
    const refusal = cancelRealmTraining(next, cityId, order.id);
    if (refusal) return { state, error: refusal };
  }
  const error = perform(next, action);
  if (error) return { state, error };
  // The victor holds the city during the occupation decision, but trade,
  // passage and the previous ruler's claims are settled by that decision.
  if (next.occupation?.secured) {
    if (action.type !== 'dismiss-report') refreshRealmSight(next);
    return { state: next };
  }
  for (const contract of closeInvalidRealmTradeContracts(next)) {
    noteRealm(next, 'naval', `Contract ended · ${realmTradeContractText(contract)}`, contract.faction, [contract.faction, contract.partnerId]);
  }
  if (action.type === 'march' || action.type === 'march-unit' || action.type === 'embark'
      || action.type === 'siege' || action.type === 'assault' || action.type === 'engage') {
    const army = next.armies.find(({ id }) => id === action.armyId);
    const split = action.type === 'march-unit' && (state.armies.find(({ id }) => id === action.armyId)?.units.length ?? 0) > 1;
    if (army && !split) {
      delete army.dispatch;
      if (action.type !== 'engage') clearRealmLandPortBlockade(army);
    }
    if (army && action.type !== 'march' && action.type !== 'march-unit') delete army.marchOrder;
  }
  if (action.type === 'transfer') {
    const army = next.armies.find(({ id }) => id === action.armyId);
    if (army) delete army.marchOrder;
  }
  if (action.type === 'blockade' || action.type === 'engage-fleet' || action.type === 'transfer-ships') {
    const fleet = next.fleets.find(({ id }) => id === action.fleetId);
    if (fleet) delete fleet.marchOrder;
  }
  if (action.type === 'intercept-trade-route') {
    const group = [...next.armies, ...next.fleets].find(({ id }) => id === action.groupId);
    if (group) delete group.marchOrder;
  }
  reconcileFieldPromotions(next);
  reconcileRealmMarchPermissions(next);
  reconcileRealmPassages(next, state);
  for (let war = settleBotPassages(next); war; war = settleBotPassages(next)) {
    finishWarDeclaration(next, war, 'ultimatum');
    resolveBotsInCouncil(next);
    reconcileRealmPassages(next);
  }
  reconcileRealmUprisings(next);
  synchronizeRealmCargo(next);
  synchronizeRealmAgentAttachments(next);
  reconcileRealmLandPortBlockades(next);
  reconcileRealmTradeInterceptions(next);
  reconcileRealmProvinceEvents(next);
  refreshRealmTraining(next);
  refreshRealmConstruction(next);
  for (const group of [...next.armies, ...next.fleets]) {
    const pathEnd = group.marchPath?.at(-1);
    if (pathEnd && distance(pathEnd, group.position) > 0.000001) delete group.marchPath;
    if (group.marchOrder && distance(group.marchOrder.route.points[0], group.position) > 0.000001) delete group.marchOrder;
  }
  if (action.type !== 'dismiss-report') refreshRealmSight(next);
  if (next.diplomacy.sequence !== state.diplomacy.sequence || next.round !== state.round
    || action.type === 'agent-mission' && action.mission === 'network') observeRealmDiplomaticLeads(next, state.diplomacy.sequence);
  return { state: next };
}

export function advanceRealmBot(state: RealmState): RealmState {
  if (state.turn === state.player || state.pending || state.occupation || realmPassageDecision(state) || realmDiplomacyActor(state)
    || state.phase === 'finished' || state.report) return state;
  let operation: NonNullable<RealmState['botLandOperations']>[number] | null | undefined;
  const action = chooseRealmBotAction(state, next => { operation = next; });
  const result = actRealm(state, action);
  if (result.error) {
    if (state.phase === 'deficit') return state;
    return actRealm(state, { type: 'end-turn' }).state;
  }
  if (operation === null && result.state.botLandOperations) delete result.state.botLandOperations[state.turn];
  else if (operation) (result.state.botLandOperations ??= {})[state.turn] = operation;
  if (action.type !== 'end-turn') {
    const next = result.state;
    next.botActions++;
    const group = 'agentId' in action ? action.agentId : 'armyId' in action ? action.armyId
      : 'fleetId' in action ? action.fleetId : action.type === 'recruit-agent' ? 'agent-hire' : undefined;
    if (group) next.botGroups[group] = (next.botGroups[group] ?? 0) + 1;
  }
  return result.state;
}

export function runRealmBots(state: RealmState): RealmState {
  let next = state;
  for (let i = 0; i < 100; i++) {
    const more = advanceRealmBot(next);
    if (more === next) break;
    next = more;
  }
  return next;
}
