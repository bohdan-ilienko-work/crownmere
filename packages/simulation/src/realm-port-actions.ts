import { landCost } from './atlas';
import { landUnitCanFight } from './battle';
import { recordBlockade } from './diplomacy';
import { canBlockade, FLEET_CONTACT_COST, navalContact } from './naval';
import { enterRealmLandBattle, enterRealmNavalBattle, realmSortieProblem } from './realm-combat';
import { cityIrrigationCondition, damageCityIrrigation } from './realm-development';
import { atWar, CONTACT_COST, CONTACT_RANGE, directLegal, distance, province } from './realm-land';
import { realmEventWitnesses } from './realm-intel';
import { realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmArmy, RealmState } from './realm-model';
import { realmPassageLocked } from './realm-passage';
import { clearRealmLandPortBlockade, portBlockadePolicies, realmLandPortContact, realmPortBlockaders } from './realm-port-blockades';
import { nextRealmId, noteRealm, realmPorts } from './realm-turn';

function armyReady(army: RealmArmy) {
  return realmArmyOnLand(army) && army.movement >= CONTACT_COST
    && army.units.some(({ kind, strength }) => strength > 0 && landUnitCanFight(kind));
}

export function realmPortBlockadeProblem(state: RealmState, portId: string, fleetId: string): string | undefined {
  const fleet = state.fleets.find(({ faction, id }) => faction === state.turn && id === fleetId);
  const port = realmPorts(state).find(({ id }) => id === portId);
  if (!fleet || !port || state.phase !== 'orders' || realmPassageLocked(state, fleetId)) return 'Выберите свой флот и порт в свой ход.';
  const free = state.freeBlockade?.fleetId === fleet.id && state.freeBlockade.portId === port.id;
  return canBlockade(fleet, port, port.owner, (a, b) => atWar(state, a, b), state.fleets, state.blockades, free) ?? undefined;
}

export function realmLandPortBlockadeAvailability(state: RealmState, armyId: string, portId: string): string | undefined {
  const army = state.armies.find(({ faction, id }) => faction === state.turn && id === armyId);
  const city = state.cities.find(({ id }) => id === portId);
  if (!army || !city || !province(city.id).dock || state.phase !== 'orders' || state.pending || realmPassageLocked(state, armyId)) {
    return 'Выберите свою полевую армию и порт в свой ход.';
  }
  if (!atWar(state, army.faction, city.owner)) return 'Можно блокировать только порт противника или нейтралов.';
  if (army.cityId || army.siegeCityId) return 'Для блокады нужна армия вне города и осады.';
  if (!armyReady(army) || !realmLandPortContact(army, city.id)) return 'Подведите боеспособную армию к воротам на расстояние до 8 шагов и оставьте 10 ОП.';
  if (realmPortBlockaders(state, city.id).some(({ kind, siege }) => kind === 'land' && !siege)) {
    return 'Сухопутная блокада порта уже действует.';
  }
}

export function blockadeRealmPortByLand(state: RealmState, { armyId, portId, policy = 'closed' }: Extract<RealmAction, { type: 'blockade-land' }>): string | undefined {
  if (!portBlockadePolicies.includes(policy)) return 'Выберите режим блокады.';
  const problem = realmLandPortBlockadeAvailability(state, armyId, portId);
  if (problem) return problem;
  const army = state.armies.find(({ id }) => id === armyId)!;
  const city = state.cities.find(({ id }) => id === portId)!;
  army.movement -= CONTACT_COST;
  delete army.marchOrder;
  delete army.dispatch;
  army.portBlockadeId = city.id;
  army.portBlockadePolicy = policy;
  if (state.tradeInterceptions) state.tradeInterceptions = state.tradeInterceptions.filter(({ groupId }) => groupId !== army.id);
  if (city.owner !== null) recordBlockade(state.diplomacy, city.owner, army.faction, portId, nextRealmId(state, 'blockade'));
  noteRealm(state, 'naval', `${province(portId).name} · сухопутная блокада порта.`, army.faction,
    realmEventWitnesses(state, army.position, army.faction, city.owner), undefined, { provinceId: portId });
}

export function liftRealmLandPortBlockade(state: RealmState, armyId: string): string | undefined {
  const army = state.armies.find(({ faction, id }) => faction === state.turn && id === armyId);
  if (!army?.portBlockadeId) return 'Эта армия не блокирует порт.';
  clearRealmLandPortBlockade(army);
}

function reliefAt(state: RealmState, portId: string, groupId: string, blockaderId: string) {
  const city = state.cities.find(({ id, owner }) => id === portId && owner === state.turn);
  if (!city || state.phase !== 'orders' || state.pending || realmPassageLocked(state, groupId)) {
    return { error: 'Деблокада доступна для своего порта в свой ход.' } as const;
  }
  const threat = realmPortBlockaders(state, portId).find(({ groupId: id }) => id === blockaderId);
  if (!threat) return { error: 'Этот противник уже покинул блокаду.' } as const;
  if (threat.kind === 'sea') {
    const defender = state.fleets.find(({ id }) => id === blockaderId);
    const attacker = state.fleets.find(({ id, faction }) => id === groupId && faction === state.turn);
    if (!attacker || !defender) return { error: 'Против морской блокады нужен флот.' } as const;
    if (attacker.movement < FLEET_CONTACT_COST || !navalContact(attacker, defender, (a, b) => atWar(state, a, b))) {
      return { error: 'Сблизьте флоты до 8 шагов и оставьте 10 ОП для боя.' } as const;
    }
    return { kind: 'sea', city, attacker, defender } as const;
  }
  const defender = state.armies.find(({ id }) => id === blockaderId);
  const attacker = state.armies.find(({ id, faction }) => id === groupId && faction === state.turn);
  if (!attacker || !defender) return { error: 'Против сухопутной блокады нужна армия.' } as const;
  if (attacker.cityId === city.id) {
    if (attacker.id !== city.armyId) return { error: 'Выберите полевую армию в городе.' } as const;
    if (threat.siege) {
      const error = realmSortieProblem(state, city.id);
      return error ? { error } as const : { kind: 'sortie', city, attacker, defender } as const;
    }
    if (!armyReady(attacker)) return { error: 'Для вылазки нужна боеспособная армия в городе и 10 ОП.' } as const;
    return { kind: 'sortie', city, attacker, defender } as const;
  }
  if (attacker.cityId || !armyReady(attacker) || distance(attacker.position, defender.position) > CONTACT_RANGE + 0.00001
    || !directLegal(attacker.position, defender.position, (point) => Number.isFinite(landCost(point)))) {
    return { error: 'Сблизьте армии до 8 шагов и оставьте 10 ОП для боя.' } as const;
  }
  return { kind: 'land', city, attacker, defender } as const;
}

export function realmPortReliefProblem(state: RealmState, portId: string, groupId: string, blockaderId: string) {
  return reliefAt(state, portId, groupId, blockaderId).error;
}

export function relieveRealmPort(state: RealmState, portId: string, groupId: string, blockaderId: string): string | undefined {
  const contact = reliefAt(state, portId, groupId, blockaderId);
  if ('error' in contact && contact.error) return contact.error;
  const error = contact.kind === 'sea' ? enterRealmNavalBattle(state, contact.attacker, contact.defender, portId)
    : enterRealmLandBattle(state, contact.attacker!, contact.kind === 'sortie' ? 'sortie' : 'field', contact.defender,
      contact.kind === 'sortie' ? contact.city : undefined);
  const pending = state.pending as RealmState['pending'];
  if (!error && pending) pending.reliefPortId = portId;
  return error;
}

export function realmIrrigationRaidProblem(state: RealmState, armyId: string, cityId: string): string | undefined {
  const city = state.cities.find(({ id }) => id === cityId);
  const army = state.armies.find(({ id, faction }) => id === armyId && faction === state.turn);
  if (!city || !army || state.phase !== 'orders' || realmPassageLocked(state, army.id) || !atWar(state, army.faction, city.owner)) {
    return 'Нужна своя армия у вражеского поселения.';
  }
  if (city.siegeArmyId !== army.id || army.siegeCityId !== city.id) return 'Сначала осадите поселение.';
  if (!cityIrrigationCondition(city)) return 'Работающих оросительных каналов здесь нет.';
  if (!armyReady(army) || distance(army.position, province(city.id).gate) > CONTACT_RANGE + 0.00001) {
    return 'Для рейда нужны боеспособные войска у ворот и 10 ОП.';
  }
}

export function raidRealmIrrigation(state: RealmState, armyId: string, cityId: string): string | undefined {
  const problem = realmIrrigationRaidProblem(state, armyId, cityId);
  if (problem) return problem;
  const city = state.cities.find(({ id }) => id === cityId)!;
  const army = state.armies.find(({ id }) => id === armyId)!;
  army.movement -= CONTACT_COST;
  damageCityIrrigation(city);
  noteRealm(state, 'siege', `Орошение разрушено · ${province(city.id).name}.`, state.turn,
    city.owner === null ? [state.turn] : [state.turn, city.owner],
    'Урожай и рост снизятся до восстановления каналов.', { provinceId: city.id });
}
