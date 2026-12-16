import { landCost } from './atlas';
import type { Point } from './atlas';
import {
  answerAllianceCall, declareWar, evaluateAgreement, evaluateAllianceCall, notifyTreatyTermination, offerAgreement, recordBlockade, respondToAgreement,
} from './diplomacy';
import { learnSkill, releaseHero, replaceHero } from './heroes';
import { canBlockade, clearInvalidBlockades, NAVAL_SHIPS, navalContact, planFleetApproach, planFleetMarch, waterLineCost } from './naval';
import type { Fleet, WaterRouteOptions } from './naval';
import { answerRealmBattle, applyRealmLandResult, enterRealmLandBattle, enterRealmNavalBattle, finishRealmNavalResult } from './realm-combat';
import { atWar, CONTACT_COST, CONTACT_RANGE, directLegal, distance, planRealmMarch, province, realmCanEnter, realmFaction, refreshRealmSight } from './realm-land';
import { realmRecruitOptions } from './realm-model';
import type { RealmAction, RealmArmy, RealmCity, RealmConfig, RealmState, RealmUnit } from './realm-model';
import { chooseRealmBotAction } from './realm-ai';
import {
  advanceRealmTurn, buildRealmArmy, buildRealmFleet, clearRealmSiege, evictRealmGuests, finishRealmPreparation, fleetAtPort, initializeRealm, leaveRealmCity,
  nextRealmId, noteRealm, realmPorts, removeRealmArmy, removeRealmFleet,
} from './realm-turn';

export * from './realm-model';
export { cityCount, planRealmMarch, realmBattleTerrain, realmVisibleTo } from './realm-land';
export { nextRealmOpener, realmIncome, realmPorts, selectRealmOpponents } from './realm-turn';

export const createRealm = (config: RealmConfig) => initializeRealm(config);

function ownedArmy(state: RealmState, id: string) {
  return state.armies.find((army) => army.id === id && army.faction === state.turn);
}

function ownedFleet(state: RealmState, id: string) {
  return state.fleets.find((fleet) => fleet.id === id && fleet.faction === state.turn);
}

function capacity(cityId: string | null): number {
  return !cityId ? 8 : province(cityId).type === 'capital' ? 6 : 7;
}

function splitPoint(start: Point, available: (point: Point) => boolean): Point | undefined {
  for (let bearing = 0; bearing < 360; bearing += 15) {
    const angle = bearing * Math.PI / 180;
    const candidate: Point = [start[0] + Math.cos(angle), start[1] + Math.sin(angle)];
    if (available(candidate)) return candidate;
  }
}

function troopsWithin(state: RealmState, army: RealmArmy): boolean {
  return state.armies.some((other) => !other.cityId && other.id !== army.id && atWar(state, army.faction, other.faction)
    && distance(army.position, other.position) <= CONTACT_RANGE && directLegal(army.position, other.position, (point) => Number.isFinite(landCost(point))));
}

function armyBesieged(state: RealmState, army: RealmArmy) {
  return Boolean(army.cityId && state.cities.some(({ id, siegeArmyId }) => id === army.cityId && siegeArmyId));
}

function recruitService(state: RealmState, cityId: string, sea = false): RealmCity | undefined {
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === state.turn);
  if (!city || city.servicesTurn !== state.turnSerial || city.servicesBlocked || city.siegeArmyId) return undefined;
  if (sea && (city.marineBlocked || state.blockades.some(({ portId }) => portId === city.id) || !province(city.id).dock)) return undefined;
  return city;
}

function recruitLand(state: RealmState, cityId: string, kind: RealmUnit['kind']): string | undefined {
  const city = recruitService(state, cityId);
  if (!city || city.recruitUsed) return 'Заказ в городе недоступен.';
  const faction = realmFaction(state, state.turn)!;
  const price = realmRecruitOptions[kind];
  if (faction.gold < price.gold || faction.reserves < price.reserves) return 'Недостаточно золота или резервов.';
  let army = state.armies.find(({ id }) => id === city.armyId);
  if (army ? army.units.length >= capacity(city.id) : state.armies.filter(({ faction }) => faction === state.turn).length >= 4) return 'Достигнут предел вместимости.';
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

function marchLand(state: RealmState, armyId: string, target: Point): string | undefined {
  const army = ownedArmy(state, armyId);
  if (army && armyBesieged(state, army)) return 'Ворота закрыты осадой. Армия может сделать вылазку.';
  const plan = army ? planRealmMarch(state, armyId, target, false) : null;
  if (!army || !plan || plan.route.cost <= 0.000001) return plan?.explanation ?? 'Армии недоступен этот маршрут.';
  const destination = state.cities.find((city) => city.owner === state.turn && distance(province(city.id).gate, plan.stop) < 0.0001);
  if (destination && (destination.siegeArmyId || destination.armyId || army.units.length > capacity(destination.id))) {
    return 'Армия не может занять место у этих ворот.';
  }
  if (state.armies.some((other) => other.id !== army.id && distance(plan.stop, other.position) < 0.1)) return 'Точка занята другой армией.';
  clearRealmSiege(state, army);
  leaveRealmCity(state, army);
  army.position = plan.stop;
  army.movement = plan.movement;
  if (destination) {
    army.cityId = destination.id;
    destination.armyId = army.id;
  }
  noteRealm(state, 'march', 'Армия закончила переход.', army.faction, [army.faction]);
}

function armyCanFight(army: RealmArmy | undefined): army is RealmArmy {
  return Boolean(army && army.movement + 0.00001 >= CONTACT_COST && army.units.some(({ kind }) => kind !== 'S'));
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
  const faction = realmFaction(state, state.turn)!;
  const due = faction.ledger;
  if (state.phase === 'deficit') {
    const land = armies.flatMap(({ units }) => units).filter(({ id }) => remove.has(id)).reduce((sum, unit) => sum + realmRecruitOptions[unit.kind].upkeep, 0);
    const water = fleets.flatMap(({ ships }) => ships).filter(({ id }) => remove.has(id)).reduce((sum, ship) => sum + NAVAL_SHIPS[ship.kind].upkeep, 0);
    if (!due || faction.gold < due.landUpkeep + due.fleetUpkeep - land - water) return 'После роспуска всё ещё не хватает золота.';
    faction.ledger = { ...due, landUpkeep: due.landUpkeep - land, fleetUpkeep: due.fleetUpkeep - water, net: due.net + land + water };
  } else if (armies.some((army) => army.siegeCityId || armyBesieged(state, army) || troopsWithin(state, army)) || fleets.some((fleet) => state.blockades.some(({ fleetId }) => fleetId === fleet.id)
    || state.fleets.some((other) => other.id !== fleet.id && distance(other.position, fleet.position) <= CONTACT_RANGE && atWar(state, fleet.faction, other.faction)))) {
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
  if (!source || source.movement <= 0 || source.siegeCityId || armyBesieged(state, source) || troopsWithin(state, source)) return 'Армия не свободна для передачи.';
  const selection = new Set(action.unitIds);
  const units = source.units.filter(({ id }) => selection.has(id));
  if (!units.length || units.length !== selection.size) return 'Выберите целые отряды для передачи.';
  if (action.targetArmyId && (!target || target === source || target.movement <= 0 || target.siegeCityId || armyBesieged(state, target) || troopsWithin(state, target)
    || distance(target.position, source.position) > CONTACT_RANGE || target.units.length + units.length > capacity(target.cityId)
    || !directLegal(source.position, target.position, (point) => realmCanEnter(state, source.faction, point)))) return 'Передача в эту армию недоступна.';
  const retreat = source.retreated || Boolean(target?.retreated);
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
      return gap <= 1.00001 && gap >= 0.01 && !state.armies.some(({ position }) => distance(position, point) < 0.1)
        && directLegal(source.position, point, (sample) => realmCanEnter(state, source.faction, sample));
    };
    const point = action.target ?? splitPoint(source.position, available);
    if (!point || units.length === source.units.length || state.armies.filter(({ faction }) => faction === source.faction).length >= 4
      || !available(point)) return 'Нет свободного места для новой армии.';
    const newArmy = buildRealmArmy(state, source.faction, point, units, null);
    newArmy.retreated = retreat;
  }
  source.units = source.units.filter(({ id }) => !selection.has(id));
  source.movement = 0;
  source.retreated = retreat;
  if (!source.units.length) removeRealmArmy(state, source);
}

function waterRestrictions(state: RealmState, fleet: Fleet, visibleOnly: boolean): WaterRouteOptions {
  return {
    blocked: state.fleets.filter((other) => other.id !== fleet.id && atWar(state, fleet.faction, other.faction)
      && (!visibleOnly || state.seen[fleet.faction]?.some((item) => item.id === other.id && item.visible))).map(({ position }) => position),
    occupied: state.fleets.filter(({ id, faction }) => id !== fleet.id && (!visibleOnly || faction === fleet.faction
      || state.seen[fleet.faction]?.some((item) => item.id === id && item.visible))).map(({ position }) => position),
    forbiddenDocks: realmPorts(state).filter(({ owner }) => owner !== fleet.faction).map(({ dock }) => dock),
  };
}

export function planRealmFleet(state: RealmState, fleetId: string, target: Point, visibleOnly = true) {
  const fleet = ownedFleet(state, fleetId);
  if (!fleet) return null;
  const options = waterRestrictions(state, fleet, visibleOnly);
  const contact = options.blocked?.some((point) => distance(point, target) < 0.1)
    || realmPorts(state).some(({ owner, dock }) => owner !== fleet.faction && atWar(state, fleet.faction, owner) && distance(dock, target) < 0.1);
  return contact ? planFleetApproach(fleet, target, options) : planFleetMarch(fleet, target, options);
}

function recruitShip(state: RealmState, action: Extract<RealmAction, { type: 'recruit-ship' }>): string | undefined {
  const city = recruitService(state, action.cityId, true);
  if (!city || city.recruitUsed) return 'Заказ в порту недоступен.';
  const faction = realmFaction(state, state.turn)!;
  const cost = NAVAL_SHIPS[action.kind];
  if (faction.gold < cost.gold || faction.reserves < cost.reserves) return 'Недостаточно золота или резервов.';
  let fleet = fleetAtPort(state, city.id, faction.id);
  if (fleet ? fleet.ships.length >= 4 : state.fleets.filter((fleet) => fleet.faction === state.turn).length >= 3) return 'Достигнут предел флота.';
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
    && !state.fleets.some((other) => navalContact(group, other, (a, b) => atWar(state, a, b)));
  if (!fleet || !available(fleet)) return 'Флот не свободен для передачи.';
  const selection = new Set(action.shipIds);
  const ships = fleet.ships.filter(({ id }) => selection.has(id));
  if (!ships.length || ships.length !== selection.size) return 'Выберите целые суда.';
  const retreat = fleet.retreated || Boolean(target?.retreated);
  if (action.targetFleetId && (!target || target === fleet || !available(target) || distance(target.position, fleet.position) > CONTACT_RANGE
    || target.ships.length + ships.length > 4 || !Number.isFinite(waterLineCost(fleet.position, target.position)))) return 'Передача в этот флот недоступна.';
  if (target) {
    target.ships.push(...ships);
    target.movement = 0;
    target.retreated = retreat;
  } else {
    const available = (point: Point) => {
      const gap = distance(point, fleet.position);
      return gap <= 1.00001 && gap >= 0.01 && !state.fleets.some((other) => distance(other.position, point) < 0.1)
        && Number.isFinite(waterLineCost(fleet.position, point));
    };
    const position = action.target ?? splitPoint(fleet.position, available);
    if (!position || ships.length === fleet.ships.length || state.fleets.filter(({ faction }) => faction === fleet.faction).length >= 3
      || !available(position)) return 'Нет свободного места для нового флота.';
    const created = buildRealmFleet(state, state.turn, position, ships);
    created.retreated = retreat;
  }
  fleet.ships = fleet.ships.filter(({ id }) => !selection.has(id));
  fleet.movement = 0;
  fleet.retreated = retreat;
  if (!fleet.ships.length) removeRealmFleet(state, fleet);
}

export function realmDiplomacyActor(state: RealmState): number | undefined {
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

function resolveBotsInCouncil(state: RealmState): void {
  for (let i = 0; i < 3; i++) {
    const pending = state.diplomacy.pending;
    const actor = realmDiplomacyActor(state);
    if (!pending || !actor || actor === state.player) break;
    if (pending.kind === 'offer') {
      const openPorts = Object.fromEntries(realmPorts(state).filter(({ owner }) => owner != null).map(({ owner }) => [owner, 1]));
      const score = evaluateAgreement(state.diplomacy, actor, pending.from, pending.treaty, { openPorts });
      const decision = respondToAgreement(state.diplomacy, actor, pending.id, score.accepted);
      if (decision.peace) peaceCleanup(state);
    } else {
      const accept = pending.stage === 'invite' || evaluateAllianceCall(state.diplomacy, pending.ally, pending.defender, pending.aggressor).accepted;
      const decision = answerAllianceCall(state.diplomacy, actor, pending.id, accept, accept);
      if (decision.war) evictRealmGuests(state, decision.war);
    }
  }
  state.phase = state.diplomacy.pending ? 'interruption' : 'orders';
}

function perform(state: RealmState, action: RealmAction): string | undefined {
  if (action.type === 'dismiss-report') { state.report = null; return; }
  if (action.type === 'apply-land-battle') return applyRealmLandResult(state, action.battle);
  if (action.type === 'apply-naval-battle') return finishRealmNavalResult(state, action.result, action.stayAtPort);
  if (action.type === 'answer-battle') return answerRealmBattle(state, action.choice, action.target);
  if (action.type === 'answer-offer' || action.type === 'answer-call') {
    if (realmDiplomacyActor(state) !== state.player) return 'Совет ждёт другую сторону.';
    const result = action.type === 'answer-offer' ? respondToAgreement(state.diplomacy, state.player, action.id, action.accept)
      : answerAllianceCall(state.diplomacy, state.player, action.id, action.accept, action.confirmBreach);
    if (!result.ok) return result.reason ?? 'Совет не принял решение.';
    if (result.peace) peaceCleanup(state);
    if (result.war) evictRealmGuests(state, result.war);
    noteRealm(state, 'diplomacy', action.accept ? 'Совет принял предложение.' : 'Совет отклонил предложение.', state.player);
    resolveBotsInCouncil(state);
    return;
  }
  if (state.phase === 'deficit' && action.type === 'disband') return disband(state, action.unitIds);
  if (state.phase !== 'orders' || state.report) return 'Сначала завершите текущее событие.';
  if (action.type === 'offer' || action.type === 'war' || action.type === 'terminate-treaty') {
    if (action.type === 'offer' && state.firstOrder) return 'Предложения доступны до первого приказа.';
    const decision = action.type === 'offer' ? offerAgreement(state.diplomacy, state.turn, action.target, action.treaty)
      : action.type === 'war' ? declareWar(state.diplomacy, state.turn, action.target, action) : notifyTreatyTermination(state.diplomacy, state.turn, action.target, action.treaty);
    if (!decision.ok) return decision.reason ?? 'Решение недоступно.';
    if (decision.war) evictRealmGuests(state, decision.war);
    noteRealm(state, 'diplomacy', action.type === 'war' ? 'Объявлена война.' : 'Совет рассмотрел договор.');
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'end-turn') {
    advanceRealmTurn(state);
    peaceCleanup(state);
    return;
  }
  state.firstOrder = true;
  switch (action.type) {
    case 'march': return marchLand(state, action.armyId, action.target);
    case 'recruit': return recruitLand(state, action.cityId, action.kind);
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
      const foe = state.armies.find(({ id, cityId }) => id === action.targetId && !cityId);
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
      fleet.movement = plan.movement;
      state.blockades = state.blockades.filter(({ fleetId }) => fleet.id !== fleetId);
      return;
    }
    case 'engage-fleet': {
      const fleet = ownedFleet(state, action.fleetId);
      const target = state.fleets.find(({ id }) => id === action.targetId);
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
      state.blockades.push({ fleetId: fleet.id, portId: port.id });
      const city = state.cities.find(({ id }) => id === port.id)!;
      city.marineBlocked = true;
      if (port.owner !== null) recordBlockade(state.diplomacy, port.owner, fleet.faction, port.id, nextRealmId(state, 'blockade'));
      noteRealm(state, 'naval', `${province(port.id).name} · блокада порта.`);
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
    case 'learn-skill': return learnSkill(state.heroes, action.heroId, action.branch, { actingFaction: state.turn, freePhase: true }) ? undefined : 'Навык недоступен.';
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
  if (action.type !== 'dismiss-report') refreshRealmSight(next);
  return { state: next };
}

export function advanceRealmBot(state: RealmState): RealmState {
  if (state.turn === state.player || state.pending || state.diplomacy.pending || state.phase === 'finished' || state.report) return state;
  const action = chooseRealmBotAction(state);
  const result = actRealm(state, action);
  if (result.error) {
    if (state.phase === 'deficit') return state;
    return actRealm(state, { type: 'end-turn' }).state;
  }
  if (action.type !== 'end-turn') {
    const next = result.state;
    next.botActions++;
    const group = 'armyId' in action ? action.armyId : 'fleetId' in action ? action.fleetId : undefined;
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
