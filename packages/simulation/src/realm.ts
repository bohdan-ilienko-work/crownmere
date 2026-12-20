import { atlas, landCost } from './atlas';
import type { Point } from './atlas';
import { landUnitCanFight } from './battle';
import {
  answerAllianceCall, declareWar, diplomaticStatus, hasActiveCompact, notifyTreatyTermination, offerAgreement, respondToAgreement,
} from './diplomacy';
import type { DiplomacyDecision } from './diplomacy';
import { learnSkill, releaseHero, replaceHero } from './heroes';
import { canBlockade, clearInvalidBlockades, NAVAL_SHIPS, navalContact, waterLineCost } from './naval';
import type { Fleet } from './naval';
import { answerRealmBattle, applyRealmLandResult, enterRealmLandBattle, enterRealmNavalBattle, finishRealmNavalResult } from './realm-combat';
import { atWar, CONTACT_COST, CONTACT_RANGE, directLegal, distance, planRealmMarch, province, realmArmyInContact, realmCanEnter, realmFaction, refreshRealmSight } from './realm-land';
import { realmArmyOnLand, realmRecruitKinds, realmRecruitOptions } from './realm-model';
import { beginCityProject, cityFieldCapacity, cityPortCapacity, cityProjectName, cityRecruitQuote, cityRecruitmentRequirement } from './realm-development';
import { commodityOrderText, tradeProvinceCommodity } from './realm-commerce';
import { applyRealmAgentAction, regroupRealmAgents, synchronizeRealmAgentAttachments } from './realm-agents';
import type { RealmAction, RealmArmy, RealmCity, RealmConfig, RealmMarchPlan, RealmState, RealmUnit, RealmUnitMarchPlan } from './realm-model';
import { beginRealmEmbark, finishRealmDisembark, planRealmSeaPassage, realmFleetCargo, realmFleetTransportCapacity, realmFleetTransportLoad, synchronizeRealmCargo, transferRealmCargo } from './realm-transport';
import { chooseRealmBotAction } from './realm-ai';
import { acceptRealmBotAgreement, acceptRealmBotAllianceCall } from './realm-ai-council';
import { changeRealmHonor } from './realm-dynasty';
import { advanceRealmNegotiations, proposeRealmNegotiation, resolveRealmBotNegotiation, respondRealmNegotiation } from './realm-negotiation';
import type { RealmNegotiationDecision } from './realm-negotiation';
import {
  advanceRealmTurn, buildRealmArmy, buildRealmFleet, clearRealmSiege, evictRealmGuests, finishRealmPreparation, fleetAtPort, initializeRealm, leaveRealmCity,
  nextRealmId, noteRealm, noteRealmBlockade, realmPorts, removeRealmArmy, removeRealmFleet,
} from './realm-turn';

export * from './realm-model';
export { planRealmAgentMarch, realmAgentAttachmentError, realmAgentList, realmAgentMissionQuote, realmAgentRank, realmAgentRecruitQuote, realmAgentVisible,
  realmAgentVoyageQuote, realmArmyLoyalty, realmArmySupport, realmCityLoyalty, realmNinjaSpiesOn, REALM_AGENT_MISSIONS, REALM_AGENT_RULES } from './realm-agents';
export type { RealmAgentMarchPlan, RealmAgentQuote } from './realm-agents';
export { HOSTILE_LANDING_COST, planRealmDisembark, realmCargoTransferProblem, realmDisembarkProblem, realmEmbarkProblem, realmFleetCargo, realmFleetTransportCapacity, realmFleetTransportLoad, realmTradeHarborPair } from './realm-transport';
export { cityCount, planRealmMarch, realmBattleTerrain, realmVisibleTo } from './realm-land';
export { forecastRealmIncome, forecastRealmTrade, nextRealmOpener, realmAgreementForecast, realmIncome, realmPorts, selectRealmOpponents } from './realm-turn';

export const createRealm = (config: RealmConfig) => initializeRealm(config);

function ownedArmy(state: RealmState, id: string) {
  return state.armies.find((army) => realmArmyOnLand(army) && army.id === id && army.faction === state.turn);
}

function ownedFleet(state: RealmState, id: string) {
  return state.fleets.find((fleet) => !fleet.held && fleet.id === id && fleet.faction === state.turn);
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
  if (sea && (cityPortCapacity(city) === 0 || city.marineBlocked || state.blockades.some(({ portId }) => portId === city.id) || !province(city.id).dock)) return undefined;
  return city;
}

function recruitLand(state: RealmState, cityId: string, kind: RealmUnit['kind']): string | undefined {
  const city = recruitService(state, cityId);
  if (!city || city.recruitUsed) return 'Заказ в городе недоступен.';
  if (!realmRecruitKinds(state.tutorial).includes(kind)) return 'Этот отряд недоступен для набора в кампании.';
  const faction = realmFaction(state, state.turn)!;
  const requirement = cityRecruitmentRequirement(city, kind, state.tutorial);
  if (requirement) return `Для набора нужен квартал «${requirement}».`;
  const price = cityRecruitQuote(city, kind, state.tutorial);
  if (faction.gold < price.gold || faction.reserves < price.reserves) return 'Недостаточно золота или резервов.';
  let army = state.armies.find(({ id }) => id === city.armyId);
  if (army && army.units.length >= capacity(state, city.id)) return 'В гарнизоне нет свободного места для полевого отряда.';
  if (!army) army = buildRealmArmy(state, state.turn, province(city.id).gate, [], city.id);
  army.units.push({ id: nextRealmId(state, 'unit'), kind, strength: 100 });
  army.movement = 0;
  city.armyId = army.id;
  city.recruitUsed = true;
  faction.gold -= price.gold;
  faction.reserves -= price.reserves;
  noteRealm(state, 'recruit', `${province(city.id).name} · отряд готов.`, faction.id, [faction.id]);
}

function replenishLand(state: RealmState, cityId: string, unitId: string): string | undefined {
  const city = recruitService(state, cityId);
  const group = state.armies.find(({ id }) => id === city?.armyId);
  const unit = group?.units.find(({ id }) => id === unitId);
  const faction = realmFaction(state, state.turn)!;
  if (!city || city.refillUsed || !group || !unit || unit.strength >= 100) return 'Пополнение отряда недоступно.';
  if (faction.gold < 5 || faction.reserves < 2) return 'Недостаточно золота или резервов.';
  faction.gold -= 5;
  faction.reserves -= 2;
  city.refillUsed = true;
  group.movement = 0;
  unit.strength = Math.min(100, unit.strength + 20);
  noteRealm(state, 'refill', `${province(city.id).name} · состав восстановлен до ${unit.strength}.`, faction.id, [faction.id]);
}

function applyLandMarch(state: RealmState, army: RealmArmy, plan: RealmMarchPlan): string | undefined {
  const destination = state.cities.find((city) => city.owner === state.turn && distance(province(city.id).gate, plan.stop) < 0.0001);
  if (destination && (destination.siegeArmyId || destination.armyId || army.units.length > capacity(state, destination.id))) {
    return 'Армия не может занять место у этих ворот.';
  }
  if (state.armies.some((other) => realmArmyOnLand(other) && other.id !== army.id && distance(plan.stop, other.position) < 0.1)) return 'Точка занята другой армией.';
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
  noteRealm(state, 'march', army.units.length === 1 ? 'Отряд закончил переход.' : 'Армия закончила переход.', army.faction, [army.faction]);
}

function marchLand(state: RealmState, armyId: string, target: Point): string | undefined {
  const army = ownedArmy(state, armyId);
  if (army && armyBesieged(state, army)) return 'Ворота закрыты осадой. Армия может сделать вылазку.';
  const plan = army ? planRealmMarch(state, armyId, target, false) : null;
  if (!army || !plan || plan.route.cost <= 0.000001) return plan?.explanation ?? 'Армии недоступен этот маршрут.';
  return applyLandMarch(state, army, plan);
}

export function planRealmUnitMarch(state: RealmState, armyId: string, unitId: string, target: Point, visibleOnly = true): RealmUnitMarchPlan | null {
  const army = ownedArmy(state, armyId);
  const unit = army?.units.find(({ id, strength }) => id === unitId && strength > 0);
  if (!army || !unit) return null;
  const detaches = army.units.length > 1;
  if (detaches && (army.siegeCityId || realmArmyInContact(state, army, visibleOnly))) return null;
  const plan = planRealmMarch(state, armyId, target, visibleOnly);
  if (!plan || plan.route.cost <= 0.000001) return null;
  if (!detaches) return { ...plan, detaches, parentMovement: null };
  const movement = plan.contact && landUnitCanFight(unit.kind) && plan.movement + 0.000001 >= CONTACT_COST ? CONTACT_COST : 0;
  return { ...plan, movement, detaches, parentMovement: Math.max(0, plan.movement - movement) };
}

function marchUnit(state: RealmState, action: Extract<RealmAction, { type: 'march-unit' }>): string | undefined {
  const source = ownedArmy(state, action.armyId);
  const unit = source?.units.find(({ id }) => id === action.unitId);
  if (!source || !unit) return 'Выберите отряд своей армии.';
  const plan = planRealmUnitMarch(state, source.id, unit.id, action.target, false);
  if (!plan) return 'Отряд не может пройти по указанному маршруту.';
  if (!plan.detaches) return applyLandMarch(state, source, plan);
  const detached = buildRealmArmy(state, source.faction, source.position, [unit], null);
  detached.retreated = source.retreated;
  const error = applyLandMarch(state, detached, plan);
  if (error) return error;
  source.units = source.units.filter(({ id }) => id !== unit.id);
  source.movement = plan.parentMovement!;
}

function armyCanFight(army: RealmArmy | undefined): army is RealmArmy {
  return Boolean(army && realmArmyOnLand(army) && army.movement + 0.00001 >= CONTACT_COST
    && army.units.some(({ kind, strength }) => strength > 0 && landUnitCanFight(kind)));
}

function siegeOrAssault(state: RealmState, armyId: string, cityId: string, assault: boolean): string | undefined {
  const army = ownedArmy(state, armyId);
  const city = state.cities.find(({ id }) => id === cityId);
  if (!armyCanFight(army) || !city || !atWar(state, army.faction, city.owner)) return 'Штурм или осада недоступны.';
  if (army.cityId || (army.siegeCityId && army.siegeCityId !== city.id) || (city.siegeArmyId && city.siegeArmyId !== army.id)) return 'Место осады уже занято.';
  const gate = province(city.id).gate;
  if (distance(army.position, gate) > CONTACT_RANGE + 0.00001 || !directLegal(army.position, gate, (point) => Number.isFinite(landCost(point)))) return 'Подойдите на восемь шагов к воротам.';
  if (!assault) {
    if (city.siegeArmyId === army.id) return 'Армия уже ведёт осаду.';
    city.siegeArmyId = army.id;
    city.servicesBlocked = true;
    army.siegeCityId = city.id;
    army.movement = 0;
    noteRealm(state, 'siege', `${province(city.id).name} осаждён.`);
    return;
  }
  return enterRealmLandBattle(state, army, 'assault', state.armies.find(({ id }) => id === city.armyId), city);
}

function disband(state: RealmState, unitIds: string[]): string | undefined {
  const remove = new Set(unitIds);
  const armies = state.armies.filter(({ faction, units }) => faction === state.turn && units.some(({ id }) => remove.has(id)));
  const fleets = state.fleets.filter(({ faction, ships }) => faction === state.turn && ships.some(({ id }) => remove.has(id)));
  if (!remove.size || armies.flatMap(({ units }) => units).filter(({ id }) => remove.has(id)).length
    + fleets.flatMap(({ ships }) => ships).filter(({ id }) => remove.has(id)).length !== remove.size) return 'Выберите собственные части.';
  if (fleets.some((fleet) => realmFleetCargo(state, fleet.id).reduce((total, army) =>
    total + army.units.filter(({ id }) => !remove.has(id)).length, 0) > realmFleetTransportCapacity({ ships: fleet.ships.filter(({ id }) => !remove.has(id)) }))) {
    return 'Нельзя распустить перевозящие армию суда до её высадки или передачи.';
  }
  const faction = realmFaction(state, state.turn)!;
  const due = faction.ledger;
  if (state.phase === 'deficit') {
    const land = armies.flatMap(({ units }) => units).filter(({ id }) => remove.has(id)).reduce((sum, unit) => sum + realmRecruitOptions[unit.kind].upkeep, 0);
    const water = fleets.flatMap(({ ships }) => ships).filter(({ id }) => remove.has(id)).reduce((sum, ship) => sum + NAVAL_SHIPS[ship.kind].upkeep, 0);
    if (!due || faction.gold < due.landUpkeep + due.fleetUpkeep - land - water) return 'После роспуска всё ещё не хватает золота.';
    faction.ledger = { ...due, landUpkeep: due.landUpkeep - land, fleetUpkeep: due.fleetUpkeep - water, net: due.net + land + water };
  } else if (armies.some(({ held }) => held) || fleets.some(({ held }) => held)) {
    return 'Группа ждёт возвращения на карту.';
  } else if (armies.some((army) => army.siegeCityId || armyBesieged(state, army) || realmArmyInContact(state, army))
    || fleets.some((fleet) => state.blockades.some(({ fleetId }) => fleetId === fleet.id) || fleetInContact(state, fleet))) {
    return 'Сначала освободите группу от контакта, осады или блокады.';
  }
  for (const army of armies) {
    army.units = army.units.filter(({ id }) => !remove.has(id));
    if (!army.units.length) removeRealmArmy(state, army);
  }
  for (const fleet of fleets) {
    fleet.ships = fleet.ships.filter(({ id }) => !remove.has(id));
    if (!fleet.ships.length) removeRealmFleet(state, fleet);
  }
  noteRealm(state, 'disband', `Распущено частей · ${remove.size}.`, faction.id, [faction.id]);
  if (state.phase === 'deficit') finishRealmPreparation(state, faction.ledger!);
}

function transferLand(state: RealmState, action: Extract<RealmAction, { type: 'transfer' }>): string | undefined {
  const source = ownedArmy(state, action.armyId);
  const target = action.targetArmyId ? ownedArmy(state, action.targetArmyId) : undefined;
  if (!source || source.movement <= 0 || source.siegeCityId || armyBesieged(state, source) || realmArmyInContact(state, source)) return 'Армия не свободна для передачи.';
  const selection = new Set(action.unitIds);
  const units = source.units.filter(({ id }) => selection.has(id));
  if (!units.length || units.length !== selection.size) return 'Выберите целые отряды для передачи.';
  if (action.targetArmyId && (!target || target === source || target.movement <= 0 || target.siegeCityId || armyBesieged(state, target) || realmArmyInContact(state, target)
    || distance(target.position, source.position) > CONTACT_RANGE || target.units.length + units.length > capacity(state, target.cityId)
    || !directLegal(source.position, target.position, (point) => realmCanEnter(state, source.faction, point)))) return 'Передача в эту армию недоступна.';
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
    if (!point || units.length === source.units.length || !available(point)) return 'Нет свободного места для новой армии.';
    const center: Point = [(source.position[0] + point[0]) / 2, (source.position[1] + point[1]) / 2];
    const remaining = source.movement - distance(source.position, point) * landCost(center);
    if (remaining < 0) return 'На разделение армии не хватает очков пути.';
    const newArmy = buildRealmArmy(state, source.faction, point, units, null);
    newArmy.movement = remaining * units.length / source.units.length;
    newArmy.marchPath = [source.position, point];
    newArmy.retreated = retreat;
    movement = remaining - newArmy.movement;
  }
  source.units = source.units.filter(({ id }) => !selection.has(id));
  source.movement = movement;
  source.retreated = retreat;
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

function recruitShip(state: RealmState, action: Extract<RealmAction, { type: 'recruit-ship' }>): string | undefined {
  const city = recruitService(state, action.cityId, true);
  if (!city || city.recruitUsed) return 'Заказ в порту недоступен.';
  const faction = realmFaction(state, state.turn)!;
  const cost = NAVAL_SHIPS[action.kind];
  if (faction.gold < cost.gold || faction.reserves < cost.reserves) return 'Недостаточно золота или резервов.';
  let fleet = fleetAtPort(state, city.id, faction.id);
  if (fleet && fleet.ships.length >= 4) return 'Во флотилии четыре судна. Освободите причал, чтобы собрать новый флот.';
  if (!fleet && state.fleets.some((group) => !group.held && distance(group.position, province(city.id).dock!) < 0.00001)) return 'Причал занят другим флотом.';
  if (!fleet) fleet = buildRealmFleet(state, faction.id, province(city.id).dock!, []);
  fleet.ships.push({ id: nextRealmId(state, 'ship'), kind: action.kind, condition: 100 });
  fleet.movement = 0;
  city.recruitUsed = true;
  faction.gold -= cost.gold;
  faction.reserves -= cost.reserves;
  noteRealm(state, 'naval', `${province(city.id).name} · судно готово.`, faction.id, [faction.id]);
}

function repairShip(state: RealmState, action: Extract<RealmAction, { type: 'repair-ship' }>): string | undefined {
  const city = recruitService(state, action.cityId, true);
  const fleet = city ? fleetAtPort(state, city.id, state.turn) : undefined;
  const ship = fleet?.ships.find(({ id }) => id === action.shipId);
  const faction = realmFaction(state, state.turn)!;
  if (!city || city.shipRefillUsed || !fleet || !ship || ship.condition >= 100) return 'Ремонт судна недоступен.';
  if (faction.gold < 5) return 'Недостаточно золота.';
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
  if (!fleet || !available(fleet)) return 'Флот не свободен для передачи.';
  const selection = new Set(action.shipIds);
  const ships = fleet.ships.filter(({ id }) => selection.has(id));
  if (!ships.length || ships.length !== selection.size) return 'Выберите целые суда.';
  const remaining = fleet.ships.filter(({ id }) => !selection.has(id));
  const departingCargo = realmFleetCargo(state, fleet.id);
  if (remaining.length && realmFleetTransportLoad(state, fleet.id) > realmFleetTransportCapacity({ ships: remaining })) {
    return 'Оставшимся судам не хватит места для армии.';
  }
  const retreat = fleet.retreated || Boolean(target?.retreated);
  if (action.targetFleetId && (!target || target === fleet || !available(target) || distance(target.position, fleet.position) > CONTACT_RANGE
    || target.ships.length + ships.length > 4 || !Number.isFinite(waterLineCost(fleet.position, target.position)))) return 'Передача в этот флот недоступна.';
  if (target) {
    if (!remaining.length && realmFleetTransportLoad(state, fleet.id) + realmFleetTransportLoad(state, target.id)
      > realmFleetTransportCapacity({ ships: [...target.ships, ...ships] })) return 'В объединённом флоте не хватит места для армий.';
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
    if (!position || !remaining.length || !available(position)) return 'Нет свободного места для нового флота.';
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
  if (pending?.kind === 'offer') return pending.to;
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

const councilFactionName = (id: number) => atlas.factions.find((faction) => faction.id === id)?.name ?? String(id);

function finishWarDeclaration(state: RealmState, war: NonNullable<DiplomacyDecision['war']>) {
  const betrayed = war.broken.length > 0 || hasActiveCompact(state.diplomacy, war.from, war.to);
  if (betrayed) changeRealmHonor(state, war.from, -12, 'Нарушенное обязательство');
  advanceRealmNegotiations(state);
  evictRealmGuests(state, war);
  noteRealm(state, 'diplomacy', `${councilFactionName(war.from)} и ${councilFactionName(war.to)} · ${betrayed ? 'обязательства нарушены, объявлена война' : 'объявлена война'}.`,
    war.from, state.diplomacy.factionIds);
}

function announceAlliance(state: RealmState, from: number, to: number) {
  noteRealm(state, 'diplomacy', `${councilFactionName(from)} и ${councilFactionName(to)} заключили союз.`, from, state.diplomacy.factionIds);
}

function finishPeace(state: RealmState, peace: NonNullable<DiplomacyDecision['peace']>) {
  peaceCleanup(state);
  const { from, to } = peace;
  const treaty = diplomaticStatus(state.diplomacy, from, to) === 'truce' ? 'перемирие' : 'мир';
  noteRealm(state, 'diplomacy', `${councilFactionName(from)} и ${councilFactionName(to)} заключили ${treaty}.`, from, state.diplomacy.factionIds);
}

function announceTermination(state: RealmState, result: DiplomacyDecision) {
  const termination = result.termination;
  if (!termination) return;
  const { from, to, treaty, effectiveRound, compactId } = termination;
  const immediate = effectiveRound <= state.round;
  if (immediate) {
    changeRealmHonor(state, from, -10, 'Отказ помочь союзнику');
    advanceRealmNegotiations(state);
    evictRealmGuests(state);
  } else if (compactId) changeRealmHonor(state, from, -5, 'Досрочный разрыв договора');
  const audience = treaty === 'alliance' ? state.diplomacy.factionIds : [from, to];
  const topic = treaty === 'alliance' ? 'союз' : 'договор';
  noteRealm(state, 'diplomacy', `${councilFactionName(from)} и ${councilFactionName(to)} · ${immediate ? `${topic} расторгнут` : `${topic} расторгается с раунда ${effectiveRound}`}.`, from, audience);
}

function noteNegotiation(state: RealmState, result: RealmNegotiationDecision, parties: readonly [number, number]) {
  if (result.peace) finishPeace(state, result.peace);
  if (result.outcome === 'accepted' && state.diplomacy.compacts?.at(-1)?.terms.some((term) => term.kind === 'treaty' && term.treaty === 'alliance')) {
    announceAlliance(state, ...parties);
  }
  const message = result.outcome === 'accepted' ? 'Совет принял условия договора.'
    : result.outcome === 'rejected' ? 'Совет отклонил условия договора.'
      : result.outcome === 'countered' ? 'Совет выдвинул встречные условия.' : undefined;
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
    } else {
      const accept = pending.stage === 'invite' || acceptRealmBotAllianceCall(state, pending.ally, pending.defender, pending.aggressor);
      const decision = answerAllianceCall(state.diplomacy, actor, pending.id, accept, accept);
      if (decision.war) finishWarDeclaration(state, decision.war);
      announceTermination(state, decision);
    }
  }
  state.phase = realmDiplomacyActor(state) ? 'interruption' : 'orders';
}

function perform(state: RealmState, action: RealmAction): string | undefined {
  if (action.type === 'dismiss-report') { state.report = null; return; }
  if (action.type === 'apply-land-battle') return applyRealmLandResult(state, action.battle);
  if (action.type === 'apply-naval-battle') return finishRealmNavalResult(state, action.result, action.stayAtPort);
  if (action.type === 'answer-battle') return answerRealmBattle(state, action.choice, action.target);
  if (action.type === 'answer-negotiation') {
    const pending = state.diplomacy.negotiation;
    if (!pending || pending.to !== state.player) return 'Совет ждёт другую сторону.';
    const decision = respondRealmNegotiation(state, state.player, action.id, action.response);
    if (!decision.ok) return decision.error ?? 'Ответ недоступен.';
    noteNegotiation(state, decision, [pending.from, pending.to]);
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'answer-offer' || action.type === 'answer-call') {
    if (realmDiplomacyActor(state) !== state.player) return 'Совет ждёт другую сторону.';
    const pending = state.diplomacy.pending;
    const result = action.type === 'answer-offer' ? respondToAgreement(state.diplomacy, state.player, action.id, action.accept)
      : answerAllianceCall(state.diplomacy, state.player, action.id, action.accept, action.confirmBreach);
    if (!result.ok) return result.reason ?? 'Совет не принял решение.';
    if (result.peace) finishPeace(state, result.peace);
    if (result.war) finishWarDeclaration(state, result.war);
    if (action.accept && pending?.kind === 'offer' && pending.treaty === 'alliance') announceAlliance(state, pending.from, pending.to);
    announceTermination(state, result);
    noteRealm(state, 'diplomacy', action.accept ? 'Совет принял предложение.' : 'Совет отклонил предложение.', state.player);
    resolveBotsInCouncil(state);
    return;
  }
  if (state.phase === 'deficit' && action.type === 'disband') return disband(state, action.unitIds);
  if (state.phase !== 'orders' || state.report) return 'Сначала завершите текущее событие.';
  if (action.type === 'negotiate') {
    const decision = proposeRealmNegotiation(state, state.turn, action.target, action.terms, action.intent);
    if (!decision.ok) return decision.error ?? 'Предложение недоступно.';
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'offer' || action.type === 'war' || action.type === 'terminate-treaty') {
    if (action.type === 'offer' && state.firstOrder) return 'Предложения доступны до первого приказа.';
    const decision = action.type === 'offer' ? offerAgreement(state.diplomacy, state.turn, action.target, action.treaty)
      : action.type === 'war' ? declareWar(state.diplomacy, state.turn, action.target, action) : notifyTreatyTermination(state.diplomacy, state.turn, action.target, action.treaty);
    if (!decision.ok) return decision.reason ?? 'Решение недоступно.';
    if (decision.war) finishWarDeclaration(state, decision.war);
    announceTermination(state, decision);
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'end-turn') {
    advanceRealmTurn(state);
    return;
  }
  state.firstOrder = true;
  switch (action.type) {
    case 'recruit-agent':
    case 'agent-march':
    case 'agent-mission':
    case 'attach-agent':
    case 'detach-agent':
    case 'agent-voyage': return applyRealmAgentAction(state, action);
    case 'march': return marchLand(state, action.armyId, action.target);
    case 'march-unit': return marchUnit(state, action);
    case 'recruit': return recruitLand(state, action.cityId, action.kind);
    case 'build-city': {
      const error = beginCityProject(state, action.cityId, action.project);
      if (error) return error;
      noteRealm(state, 'construction', `${province(action.cityId).name} · начато строительство «${cityProjectName(action.cityId, action.project)}».`,
        state.turn, [state.turn]);
      return;
    }
    case 'trade-commodity': {
      const error = tradeProvinceCommodity(state, action);
      if (error) return error;
      noteRealm(state, 'naval', `${province(action.cityId).name} · ${commodityOrderText(action, state.cities.find(({ id }) => id === action.cityId))}`,
        state.turn, [state.turn, action.partnerId]);
      return;
    }
    case 'refill': return replenishLand(state, action.cityId, action.unitId);
    case 'disband': return disband(state, action.unitIds);
    case 'transfer': return transferLand(state, action);
    case 'siege': case 'assault': return siegeOrAssault(state, action.armyId, action.cityId, action.type === 'assault');
    case 'lift-siege': {
      const army = ownedArmy(state, action.armyId);
      if (!army?.siegeCityId) return 'Армия не ведёт осаду.';
      clearRealmSiege(state, army);
      return;
    }
    case 'engage': {
      const army = ownedArmy(state, action.armyId);
      const foe = state.armies.find((army) => realmArmyOnLand(army) && army.id === action.targetId && !army.cityId);
      if (!armyCanFight(army) || army.cityId || !foe || !atWar(state, army.faction, foe.faction)
        || distance(army.position, foe.position) > CONTACT_RANGE + 0.00001 || !directLegal(army.position, foe.position, (point) => Number.isFinite(landCost(point)))) {
        return 'Нет законного полевого контакта. Нужно 10 ОП и до восьми шагов.';
      }
      return enterRealmLandBattle(state, army, 'field', foe);
    }
    case 'sortie': {
      const city = state.cities.find(({ id, owner }) => id === action.cityId && owner === state.turn);
      const army = state.armies.find(({ id }) => id === city?.armyId);
      const foe = state.armies.find(({ id }) => id === city?.siegeArmyId);
      if (!city || !armyCanFight(army) || !foe) return 'Вылазка недоступна.';
      return enterRealmLandBattle(state, army, 'sortie', foe, city);
    }
    case 'fleet-march': {
      const fleet = ownedFleet(state, action.fleetId);
      const plan = planRealmFleet(state, action.fleetId, action.target, false);
      if (!fleet || !plan || plan.route.cost <= 0.000001) return 'Флоту недоступен этот маршрут.';
      if (fleet.id === state.freeBlockade?.fleetId) delete state.freeBlockade;
      fleet.position = plan.stop;
      fleet.marchPath = [...plan.route.points];
      fleet.movement = plan.movement;
      state.blockades = state.blockades.filter(({ fleetId }) => fleet.id !== fleetId);
      return;
    }
    case 'embark': return beginRealmEmbark(state, action);
    case 'disembark': return finishRealmDisembark(state, action);
    case 'transfer-cargo': return transferRealmCargo(state, action);
    case 'engage-fleet': {
      const fleet = ownedFleet(state, action.fleetId);
      const target = state.fleets.find(({ id, held }) => id === action.targetId && !held);
      if (!fleet || !target || !navalContact(fleet, target, (a, b) => atWar(state, a, b))) return 'Нет законного контакта на воде.';
      const port = realmPorts(state).find(({ dock, owner }) => owner === target.faction && distance(dock, target.position) < 0.01);
      const blockade = state.blockades.find(({ fleetId }) => fleetId === target.id);
      return enterRealmNavalBattle(state, fleet, target, port?.id ?? blockade?.portId);
    }
    case 'blockade': {
      const fleet = ownedFleet(state, action.fleetId);
      const port = realmPorts(state).find(({ id }) => id === action.portId);
      if (!fleet || !port) return 'Выберите свой флот и порт.';
      const free = state.freeBlockade?.fleetId === fleet.id && state.freeBlockade.portId === port.id;
      const error = canBlockade(fleet, port, port.owner, (a, b) => atWar(state, a, b), state.fleets, state.blockades, free);
      if (error) return error;
      if (free) delete state.freeBlockade;
      fleet.movement = 0;
      const blockade = { fleetId: fleet.id, portId: port.id };
      state.blockades.push(blockade);
      noteRealmBlockade(state, blockade, nextRealmId(state, 'blockade'));
      return;
    }
    case 'lift-blockade': {
      if (!ownedFleet(state, action.fleetId)) return 'Это чужой флот.';
      state.blockades = state.blockades.filter(({ fleetId }) => fleetId !== action.fleetId);
      return;
    }
    case 'recruit-ship': return recruitShip(state, action);
    case 'repair-ship': return repairShip(state, action);
    case 'transfer-ships': return transferShips(state, action);
    case 'learn-skill': {
      const group = state.heroes.heroes.find(({ id }) => id === action.heroId)?.groupId;
      if (!group || !(ownedArmy(state, group) || ownedFleet(state, group))) return 'Командир пока недоступен.';
      return learnSkill(state.heroes, action.heroId, action.branch, { actingFaction: state.turn, freePhase: true }) ? undefined : 'Навык недоступен.';
    }
    case 'appoint': {
      const army = ownedArmy(state, action.groupId);
      const fleet = ownedFleet(state, action.groupId);
      const fleetCity = fleet ? realmPorts(state).find(({ owner, dock }) => owner === fleet.faction && distance(dock, fleet.position) < 0.1) : undefined;
      const city = state.cities.find(({ id }) => id === (army?.cityId ?? fleetCity?.id));
      const group = army ?? fleet;
      if (!group || !city) return 'Назначение возможно в своём городе или порту.';
      const replaced = replaceHero(state.heroes, { factionId: state.turn, profession: army ? 'general' : 'admiral', groupId: group.id,
        ownTurn: realmFaction(state, state.turn)!.turns, heroId: action.heroId, ownLocation: true, movement: group.movement,
        besieged: Boolean(city.siegeArmyId), blocked: state.blockades.some(({ portId }) => portId === city.id) });
      if (!replaced) return 'Командир пока недоступен.';
      group.commanderId = replaced.hero.id;
      group.movement = 0;
      return;
    }
  }
}

export function actRealm(state: RealmState, action: RealmAction): { state: RealmState; error?: string } {
  const next = JSON.parse(JSON.stringify(state)) as RealmState;
  const error = perform(next, action);
  if (error) return { state, error };
  synchronizeRealmCargo(next);
  synchronizeRealmAgentAttachments(next);
  for (const group of [...next.armies, ...next.fleets]) {
    const pathEnd = group.marchPath?.at(-1);
    if (pathEnd && distance(pathEnd, group.position) > 0.000001) delete group.marchPath;
  }
  if (action.type !== 'dismiss-report') refreshRealmSight(next);
  return { state: next };
}

export function advanceRealmBot(state: RealmState): RealmState {
  if (state.turn === state.player || state.pending || realmDiplomacyActor(state) || state.phase === 'finished' || state.report) return state;
  const action = chooseRealmBotAction(state);
  const result = actRealm(state, action);
  if (result.error) {
    if (state.phase === 'deficit') return state;
    return actRealm(state, { type: 'end-turn' }).state;
  }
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
