import { tacticalToWorld } from './atlas';
import type { Point } from './atlas';
import { autoResolveBattle, landUnitCanFight } from './battle';
import { battleNavalReport } from './battle-report-record';
import { awardBattleExperience, heroBattleEffects, heroForGroup } from './heroes';
import {
  applyNavalResult, autoResolveNavalBattle, canBlockade, fleetRetreat, fleetRetreatOptions,
  prepareNavalEncounter,
} from './naval';
import type { Fleet, NavalBattleResult, Ship } from './naval';
import { navalEscape, navalStrength, navalTemperament } from './realm-ai-fleet';
import { recordRulerBattleDeath } from './realm-dynasty';
import {
  atWar, cityCount, CONTACT_COST, distance, landRetreatOptions, prepareRealmLandBattle, province,
  realmBattleTerrain, realmFaction,
} from './realm-land';
import { combatFaction, conquerRealmCity, finishRealmLandResult } from './realm-land-battle-results';
import { BOT_NAVAL_RETRY_TURNS, realmArmyOnLand } from './realm-model';
import type {
  RealmAction, RealmArmy, RealmCity, RealmLandEncounter, RealmNavalEncounter, RealmState,
} from './realm-model';
import { clearRealmLandPortBlockade } from './realm-port-blockades';
import { realmFleetTransportLoad, synchronizeRealmCargo } from './realm-transport';
import {
  clearRealmSiege, fleetAtPort, noteRealm, noteRealmBlockade, realmCityCanEnterWithoutBattle, realmPorts,
} from './realm-turn';
import { realmBattleWeather } from './realm-weather';

export { captureRealmCity, transferRealmCity } from './realm-city-transfer';
export { applyRealmLandResult } from './realm-land-battle-results';

function botRetreats(state: RealmState, pending: RealmLandEncounter): boolean {
  if (pending.mode !== 'field' || !pending.canRetreat.length || pending.defenderFaction === state.player) return false;
  const army = state.armies.find(({ id }) => id === pending.defenderId);
  if (!army) return false;
  const visible = new Set((state.seen[army.faction] ?? []).filter(({ visible }) => visible).map(({ id }) => id));
  if (!visible.has(pending.attackerId)) return false;
  const threshold = cityCount(state, army.faction);
  if (threshold === 1 || threshold === 10) {
    const protectsCity = state.cities.some((city) => city.owner === army.faction && distance(province(city.id).gate, army.position) <= 24);
    if (protectsCity) return false;
  }
  const supporting = (pending.battle.reinforcements ?? []).filter(({ armyId, side }) =>
    side === 'defender' || visible.has(armyId));
  const combatStrength = (side: 'attacker' | 'defender') => [
    ...pending.battle.units.filter((unit) => unit.side === side),
    ...supporting.filter((group) => group.side === side).flatMap(({ units }) => units),
  ].filter(({ kind }) => landUnitCanFight(kind)).reduce((sum, unit) => sum + unit.strength, 0);
  if (combatStrength('defender') >= 0.75 * combatStrength('attacker')) return false;
  army.position = pending.canRetreat[0];
  army.retreated = true;
  clearRealmSiege(state, army);
  noteRealm(state, 'battle', 'The defender withdrew before battle.', army.faction, [pending.attackerFaction, army.faction]);
  return true;
}

export function enterRealmLandBattle(state: RealmState, attacker: RealmArmy, mode: RealmLandEncounter['mode'],
  defender?: RealmArmy, city?: RealmCity): string | undefined {
  const id = `land-${state.serial}`;
  if (mode === 'assault' && city && realmCityCanEnterWithoutBattle(state, city)) {
    state.serial++;
    const cause = city.siegeArmyId === attacker.id ? 'surrender' : 'unopposed';
    attacker.movement = 0;
    delete attacker.marchOrder;
    delete attacker.dispatch;
    clearRealmLandPortBlockade(attacker);
    conquerRealmCity(state, city, attacker.faction, id, attacker, cause);
    state.applied.push(id);
    return;
  }
  const pending = prepareRealmLandBattle(state, id, attacker, mode, defender, city);
  if (!pending) return 'Units could not be deployed in this area.';
  for (const army of [attacker, defender]) {
    if (!army) continue;
    delete army.marchOrder;
    delete army.dispatch;
  }
  state.serial++;
  attacker.movement = Math.max(0, attacker.movement - CONTACT_COST);
  if (botRetreats(state, pending)) return;
  if (pending.attackerFaction === state.player || pending.defenderFaction === state.player || pending.playerReliefSide) {
    if (pending.defenderFaction !== state.player) pending.canRetreat = [];
    state.pending = pending;
    state.phase = 'interruption';
    return;
  }
  pending.phase = 'auto';
  finishRealmLandResult(state, pending, autoResolveBattle(pending.battle, realmBattleTerrain(pending)));
}

function sortieAt(state: RealmState, cityId: string) {
  if (state.phase !== 'orders' || state.pending) return { error: 'Wait for your turn and for the encounter to end.' } as const;
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === state.turn);
  const besieger = state.armies.find(({ id }) => id === city?.siegeArmyId);
  if (!city || !besieger || besieger.siegeCityId !== city.id || !realmArmyOnLand(besieger) || !atWar(state, state.turn, besieger.faction)) {
    return { error: 'A sortie requires a besieged city you own.' } as const;
  }
  const army = state.armies.find(({ id, faction, cityId }) => id === city.armyId && faction === city.owner && cityId === city.id);
  if (!army || !realmArmyOnLand(army) || !army.units.some(({ kind, strength }) => strength > 0 && landUnitCanFight(kind))) {
    return { error: 'A sortie requires a capable field army in the city.' } as const;
  }
  if (army.movement + 0.00001 < CONTACT_COST) return { error: `A sortie requires ${CONTACT_COST} AP.` } as const;
  return { city, army, besieger } as const;
}

export function realmSortieProblem(state: RealmState, cityId: string): string | undefined {
  return sortieAt(state, cityId).error;
}

export function beginRealmSortie(state: RealmState, cityId: string): string | undefined {
  const sortie = sortieAt(state, cityId);
  if ('error' in sortie) return sortie.error;
  return enterRealmLandBattle(state, sortie.army, 'sortie', sortie.besieger, sortie.city);
}

export function finishRealmNavalResult(state: RealmState, result: NavalBattleResult, stayAtPort = false): string | undefined {
  const pending = state.pending;
  if (state.applied.includes(result.id)) return;
  if (pending?.kind !== 'naval' || pending.spec.id !== result.id || pending.phase === 'choice') return 'This result does not belong to an open encounter.';
  const updated = applyNavalResult(pending, result, state.fleets, state.blockades, (a, b) => atWar(state, a, b), realmPorts(state), stayAtPort);
  if (!updated) return 'Could not apply naval battle results.';
  const makeSide = (factionId: number, groupId: string) => {
    const before = state.fleets.find(({ id }) => id === groupId)?.ships ?? [];
    return { factionId, groupId, heroId: heroForGroup(state.heroes, groupId)?.id, ownTurn: realmFaction(state, factionId)?.turns ?? 0,
      groupSurvived: updated.fleets.some(({ id }) => id === groupId),
      units: before.map((ship) => ({ before: ship.condition, after: result.ships[ship.id] ?? 0 })) };
  };
  const attacker = makeSide(pending.attackerFaction, pending.attackerId);
  const defender = makeSide(pending.defenderFaction, pending.defenderId);
  awardBattleExperience(state.heroes, {
    id: result.id, round: state.round, winner: result.winner,
    withdrawn: result.reason === 'withdrawal' ? (result.winner === 'attacker' ? 'defender' : 'attacker') : undefined,
    sides: { attacker, defender },
  });
  state.fleets = updated.fleets;
  let rulerFallen = false;
  for (const { factionId, heroId, groupSurvived } of [attacker, defender]) {
    if (heroId && !groupSurvived && recordRulerBattleDeath(state, { battleId: result.id, factionId, heroId, remaining: 0 })) rulerFallen = true;
  }
  for (const blockade of updated.blockades) {
    if (!state.blockades.some(({ portId, fleetId }) => portId === blockade.portId && fleetId === blockade.fleetId)) {
      noteRealmBlockade(state, blockade, result.id);
    }
  }
  state.blockades = updated.blockades;
  synchronizeRealmCargo(state);
  if (result.reason === 'timeout' && pending.attackerFaction !== state.player) rememberNavalTimeout(state, pending);
  state.pending = null;
  state.phase = 'orders';
  const winner = result.winner === 'attacker' ? pending.attackerFaction : result.winner === 'defender' ? pending.defenderFaction : null;
  if (pending.attackerFaction === state.player || pending.defenderFaction === state.player) {
    state.report = { id: result.id, kind: 'naval', reason: result.reason, winner, ticks: result.tick, remaining: result.ships, cityId: pending.portId };
  }
  state.applied.push(result.id);
  const ships = Object.values(result.ships);
  const sides = { attacker: pending.attackerFaction, defender: pending.defenderFaction };
  const report = battleNavalReport(pending.spec, result, sides);
  const attackers = combatFaction(pending.attackerFaction);
  const defenders = combatFaction(pending.defenderFaction) + (pending.portId ? ' · ' + province(pending.portId).name : '');
  const afloat = ships.filter(hp => hp > 0).length;
  noteRealm(state, 'battle', winner === null ? 'Both fleets lost.' : `Naval battle · victory for ${combatFaction(winner)}.`,
    winner, [pending.attackerFaction, pending.defenderFaction], `${attackers} against ${defenders}. ${afloat} of ${ships.length} ships remained afloat.`,
    report ? { battleReport: { ...report, ...sides, kind: 'naval', id: pending.id,
      point: tacticalToWorld(pending.spec.meeting, pending.spec.field), cityId: pending.portId, reliefPortId: pending.reliefPortId,
      ...(rulerFallen ? { rulerFallen: true } : {}) } } : undefined);
}

function rememberNavalTimeout(state: RealmState, pending: RealmNavalEncounter): void {
  const attacker = state.fleets.find(({ id }) => id === pending.attackerId);
  const defender = state.fleets.find(({ id }) => id === pending.defenderId);
  const faction = realmFaction(state, pending.attackerFaction);
  if (!attacker || !defender || !faction) return;
  const snapshot = ({ id, position, ships }: Fleet, contact: Point) => ({
    id, position: [...position] as Point, contact: [...contact] as Point, ships: ships.map(({ id, condition }) => ({ id, condition })),
  });
  const previous = (state.navalTimeouts ?? []).filter((entry) => {
    if (entry.attacker.id === attacker.id && entry.defender.id === defender.id) return false;
    const initiator = realmFaction(state, entry.attackerFaction);
    return initiator && !initiator.eliminated && initiator.turns - entry.attackerTurn < BOT_NAVAL_RETRY_TURNS;
  });
  state.navalTimeouts = [...previous, {
    attacker: snapshot(attacker, pending.attackerPosition), defender: snapshot(defender, pending.defenderPosition),
    attackerFaction: faction.id, attackerTurn: faction.turns,
  }];
}

export function enterRealmNavalBattle(state: RealmState, attacker: Fleet, defender: Fleet, portId?: string): string | undefined {
  if (attacker.held || defender.held) return 'No valid naval encounter.';
  const ownedDock = Boolean(portId && state.cities.some(({ id, owner }) => id === portId && owner === defender.faction)
    && fleetAtPort(state, portId, defender.faction)?.id === defender.id);
  const shipShield = (fleet: Fleet) => (ship: Ship) => heroBattleEffects(heroForGroup(state.heroes, fleet.id), {
    strength: ship.condition, defendingHome: ownedDock && fleet.id === defender.id,
  }).shield;
  const encounter = prepareNavalEncounter(`naval-${state.serial}`, attacker, defender, (a, b) => atWar(state, a, b), {
    portId, attackerShield: shipShield(attacker), defenderShield: shipShield(defender),
  });
  if (!encounter) return 'Fleets are not ready to engage yet.';
  encounter.spec.weather = realmBattleWeather(state, tacticalToWorld(encounter.spec.meeting, encounter.spec.field), portId);
  const stance = navalTemperament(state, defender);
  encounter.spec.aiTemperaments = { attacker: navalTemperament(state, attacker), defender: stance };
  delete attacker.marchOrder;
  delete defender.marchOrder;
  state.serial++;
  attacker.movement -= 10;
  const humans = attacker.faction === state.player || defender.faction === state.player;
  const retreatRestrictions = {
    blocked: state.fleets.filter(({ id, faction, held }) => !held && id !== defender.id && id !== attacker.id && atWar(state, defender.faction, faction)).map(({ position }) => position),
    occupied: state.fleets.filter(({ id, held }) => !held && id !== defender.id).map(({ position }) => position),
    forbiddenDocks: realmPorts(state).filter(({ owner }) => owner !== defender.faction).map(({ dock }) => dock),
  };
  const canRetreat = !defender.retreated && defender.faction === state.player ? fleetRetreatOptions(defender, attacker.position, retreatRestrictions) : [];
  const threshold = realmFleetTransportLoad(state, defender.id) ? 1.1 : stance === 'aggressive' ? 0.65 : stance === 'cautious' ? 0.85 : 0.75;
  const retreat = !defender.retreated && defender.faction !== state.player && navalStrength(defender) < threshold * navalStrength(attacker)
    ? navalEscape(state, defender, attacker, realmPorts(state, defender.faction, true), fleetRetreatOptions(defender, attacker.position, retreatRestrictions))
    : undefined;
  if (retreat) {
    defender.position = retreat;
    defender.retreated = true;
    state.blockades = state.blockades.filter(({ fleetId }) => fleetId !== defender.id);
    freePortAfterRetreat(state, attacker.id, portId);
    return;
  }
  const pending: RealmNavalEncounter = {
    ...encounter, id: encounter.spec.id, kind: 'naval', phase: humans ? 'choice' : 'auto', attackerFaction: attacker.faction, defenderFaction: defender.faction,
    canRetreat,
  };
  state.pending = pending;
  state.phase = 'interruption';
  if (!humans) {
    const { result } = autoResolveNavalBattle(encounter.spec);
    if (result) return finishRealmNavalResult(state, result, Boolean(portId && result.winner === 'attacker'));
  }
}

function freePortAfterRetreat(state: RealmState, attackerId: string, portId?: string) {
  const port = realmPorts(state).find(({ id }) => id === portId);
  const fleet = state.fleets.find(({ id }) => id === attackerId);
  if (!port || !fleet || canBlockade(fleet, port, port.owner, (a, b) => atWar(state, a, b), state.fleets, state.blockades, true)) return;
  if (fleet.faction === state.player) {
    state.freeBlockade = { fleetId: fleet.id, portId: port.id };
    return;
  }
  fleet.movement = 0;
  const blockade = { fleetId: fleet.id, portId: port.id };
  state.blockades.push(blockade);
  noteRealmBlockade(state, blockade, `retreat-${state.serial}`);
}

export function answerRealmBattle(state: RealmState, choice: Extract<RealmAction, { type: 'answer-battle' }>['choice'], target?: Point): string | undefined {
  const pending = state.pending;
  if (!pending || pending.phase !== 'choice') return 'No encounter awaits a decision.';
  if (choice === 'decline-relief') {
    if (pending.kind !== 'land' || !pending.playerReliefSide) return 'No request for aid.';
    delete pending.playerReliefSide;
    pending.battle.reinforcements = pending.battle.reinforcements?.filter(({ faction }) => faction !== state.player);
    state.pending = null;
    state.phase = 'orders';
    if (!botRetreats(state, pending)) {
      pending.phase = 'auto';
      finishRealmLandResult(state, pending, autoResolveBattle(pending.battle, realmBattleTerrain(pending)));
    }
    return;
  }
  if (pending.kind === 'land' && pending.playerReliefSide && choice !== 'auto') return 'AI commands the allied relief force.';
  if (choice === 'retreat' && pending.reliefPortId && pending.attackerFaction === state.player) {
    if (pending.kind === 'land') {
      const army = state.armies.find(({ id }) => id === pending.attackerId);
      if (!army) return 'Your army no longer exists.';
      if (!army.cityId && !army.retreated) {
        const exit = landRetreatOptions(state, army, pending.defenderPosition)[0];
        if (exit) {
          army.position = exit;
          clearRealmSiege(state, army);
        }
      }
      army.movement = 0;
      army.retreated = true;
    } else {
      const fleet = state.fleets.find(({ id }) => id === pending.attackerId);
      if (!fleet) return 'Your fleet no longer exists.';
      if (!fleet.retreated) {
        const others = state.fleets.filter(({ id, held }) => !held && id !== fleet.id);
        const exit = fleetRetreat(fleet, pending.defenderPosition, {
          blocked: others.filter(({ faction }) => atWar(state, fleet.faction, faction)).map(({ position }) => position),
          occupied: others.map(({ position }) => position),
          forbiddenDocks: realmPorts(state).filter(({ owner }) => owner !== fleet.faction).map(({ dock }) => dock),
        });
        if (exit) fleet.position = exit;
      }
      fleet.movement = 0;
      fleet.retreated = true;
    }
    state.pending = null;
    state.phase = 'orders';
    noteRealm(state, 'battle', `Troops declined to lift the siege · ${province(pending.reliefPortId).name}.`, state.player, [state.player]);
    return;
  }
  const defender = pending.kind === 'land' ? state.armies.find(({ id }) => id === pending.defenderId)
    : state.fleets.find(({ id }) => id === pending.defenderId);
  if (choice === 'retreat') {
    const exit = target ? pending.canRetreat.find((point) => distance(point, target) < 0.1) : pending.canRetreat[0];
    if (!defender || !exit || pending.defenderFaction !== state.player || defender.retreated) return 'No valid retreat.';
    defender.position = exit;
    defender.retreated = true;
    if ('units' in defender) clearRealmSiege(state, defender);
    else {
      state.blockades = state.blockades.filter(({ fleetId }) => fleetId !== defender.id);
      if (pending.kind === 'naval') freePortAfterRetreat(state, pending.attackerId, pending.portId);
    }
    state.pending = null;
    state.phase = 'orders';
    noteRealm(state, 'battle', 'The defender withdrew before battle.', defender.faction, [pending.attackerFaction, defender.faction]);
    return;
  }
  pending.phase = choice;
  for (const group of [...state.armies, ...state.fleets]) {
    if (group.id === pending.attackerId || group.id === pending.defenderId) group.movement = 0;
  }
}
