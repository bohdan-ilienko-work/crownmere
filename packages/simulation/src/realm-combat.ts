import { realmBattleWeather } from './realm-weather';
import { recognizeRealmCommunity } from './realm-rebellion';
import { realmFactionIdentity } from './realm-faction-identity';
import { realmCaptureHeadline } from './realm-chronicle';
import { atlas, tacticalToWorld, type Point } from './atlas';
import { autoResolveBattle, landUnitCanFight } from './battle';
import type { BattleState } from './battle';
import { battleLandReport, battleNavalReport } from './battle-report-record';
import { BATTLE_FRONT_GATE } from './battle-navigation';
import { advanceDiplomacy, recordCapture } from './diplomacy';
import { awardBattleExperience, heroBattleEffects, heroForGroup } from './heroes';
import { recordRulerBattleDeath } from './realm-dynasty';
import { pursueRealmOccupation } from './realm-occupation';
import { advanceRealmNegotiations } from './realm-negotiation';
import { applyNavalResult, autoResolveNavalBattle, canBlockade, fleetRetreat, fleetRetreatOptions, prepareNavalEncounter } from './naval';
import type { Fleet, NavalBattleResult, Ship } from './naval';
import { atWar, cityCount, CONTACT_COST, distance, landRetreatOptions, prepareRealmLandBattle, province, realmBattleTerrain, realmFaction } from './realm-land';
import { clearRealmSiege, evictRealmGuests, fleetAtPort, leaveRealmCity, makeGarrison, noteRealm, noteRealmBlockade, realmCityCanEnterWithoutBattle,
  realmPorts, relocateRealmPortFleet, removeRealmArmy, removeRealmFleet } from './realm-turn';
import { clearRealmLandPortBlockade } from './realm-port-blockades';
import { realmFleetTransportLoad, synchronizeRealmCargo } from './realm-transport';
import { navalEscape, navalStrength, navalTemperament } from './realm-ai-fleet';
import { BOT_NAVAL_RETRY_TURNS, realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmArmy, RealmBattleReport, RealmCaptureCause, RealmCity, RealmLandEncounter, RealmNavalEncounter, RealmState, RealmUnit } from './realm-model';
import { holdsRealmObjective } from './realm-objective';
import { cityFieldCapacity } from './realm-development';
import { realmEventWitnesses, recordRealmCityCaptureIntel } from './realm-intel';
import { nominateFighter } from './realm-distinction';
import { unitExperience } from './unit-experience';

export function captureRealmCity(state: RealmState, city: RealmCity, attacker: RealmArmy, eventId: string): void {
  transferRealmCity(state, city, attacker.faction, eventId, attacker, 'assault');
}

function conquerRealmCity(state: RealmState, city: RealmCity, faction: number, eventId: string,
  attacker?: RealmArmy, cause: RealmCaptureCause = 'assault'): void {
  if (!pursueRealmOccupation(state, city, faction, eventId, attacker, cause)) transferRealmCity(state, city, faction, eventId, attacker, cause);
}

export function transferRealmCity(state: RealmState, city: RealmCity, faction: number, eventId: string, attacker?: RealmArmy,
  cause?: RealmCaptureCause, actor?: number): void {
  const previous = city.owner;
  const occupant = state.armies.find(({ id }) => id === city.armyId);
  if (occupant) {
    if (attacker) retreatAfterBattle(state, occupant, attacker.position, attacker.id, true, attacker.lastApproach);
    else leaveRealmCity(state, occupant);
  }
  if (previous !== faction) {
    if (previous !== null) city.historicalOwners = [...(city.historicalOwners ?? []).filter((id) => id !== previous), previous];
    if (!state.tutorial && atWar(state, faction, previous)) city.conqueredRound = state.round;
    else delete city.conqueredRound;
  }
  city.owner = faction;
  delete city.loyalty;
  delete city.taxOverride;
  delete city.unrest;
  delete city.agentInfluenceRound;
  delete city.agentProtectedThrough;
  delete city.training;
  if (city.development) {
    city.development.project = null;
    delete city.development.projectQueue;
  }
  city.garrison = makeGarrison(city.id, 50, city.development, city.capitalSeat);
  city.armyId = null;
  city.siegeArmyId = null;
  city.servicesBlocked = true;
  city.servicesTurn = 0;
  state.blockades = state.blockades.filter(({ portId }) => portId !== city.id);
  if (state.freeBlockade?.portId === city.id) delete state.freeBlockade;
  if (attacker) {
    clearRealmSiege(state, attacker);
    if (attacker.units.length > 0 && attacker.units.length <= cityFieldCapacity(city)) {
      city.armyId = attacker.id;
      attacker.cityId = city.id;
      attacker.position = province(city.id).gate;
    }
    attacker.movement = 0;
  }
  const place = province(city.id);
  const capture = { from: previous, to: faction, ...(cause ? { cause } : {}), ...(actor === undefined ? {} : { actor }) };
  const witnesses = realmEventWitnesses(state, place.gate, faction, previous);
  recordRealmCityCaptureIntel(state, city.id, faction, witnesses);
  noteRealm(state, 'capture', realmCaptureHeadline(place.name, capture), faction, witnesses, undefined, { provinceId: city.id, capture });
  recordCapture(state.diplomacy, previous, faction, eventId);
  recognizeRealmCommunity(state, faction, city);

  const claimant = realmFaction(state, faction)!;
  if (holdsRealmObjective(state, faction)) claimant.streakSince ??= state.log.length;
  evictRealmGuests(state);
  if (!previous) return;
  const previousFaction = realmFaction(state, previous)!;
  const count = cityCount(state, previous);
  if (!holdsRealmObjective(state, previous)) {
    previousFaction.streak = 0;
    previousFaction.streakSince = null;
  }
  if (count === 0) {
    previousFaction.eliminated = true;
    state.queue = state.queue.filter((faction) => faction !== previous || faction === state.turn);
    for (const army of state.armies.filter(({ faction }) => faction === previous)) removeRealmArmy(state, army);
    for (const fleet of state.fleets.filter(({ faction }) => faction === previous)) removeRealmFleet(state, fleet);
    state.agents = state.agents?.filter(({ faction }) => faction !== previous);
    state.agentNetworks = state.agentNetworks?.filter(({ faction }) => faction !== previous);
    state.passages = state.passages?.filter(({ visitor, owner }) => visitor !== previous && owner !== previous);
    advanceDiplomacy(state.diplomacy, state.round, state.factions.filter(({ eliminated }) => !eliminated).map(({ id }) => id));
    advanceRealmNegotiations(state);
    noteRealm(state, 'elimination', 'The last city was lost.', previous);
    if (previous === state.player) state.phase = 'finished';
    return;
  }
  const fleet = fleetAtPort(state, city.id, previous);
  if (fleet) relocateRealmPortFleet(state, fleet);
}

function retreatAfterBattle(state: RealmState, army: RealmArmy, opponent: Point, ignoredId: string | null, release = true, approach?: Point): boolean {
  const [fallback] = landRetreatOptions(state, army, opponent, ignoredId ?? undefined, approach);
  leaveRealmCity(state, army);
  clearRealmSiege(state, army);
  if (!fallback) {
    removeRealmArmy(state, army, release);
    return false;
  }
  army.position = fallback;
  army.movement = 0;
  army.retreated = true;
  return true;
}

const combatFaction = (id: number | null) => realmFactionIdentity(id)?.name ?? 'Neutral';

function finishRealmLandResult(state: RealmState, pending: RealmLandEncounter, battle: BattleState): void {
  const result = battle.result!;
  let rulerFallen = false;
  const attacker = state.armies.find(({ id }) => id === pending.attackerId);
  const defender = state.armies.find(({ id }) => id === pending.defenderId);
  // Determine eligibility before casualties or a change of ruler can leave a command vacant.
  const unled = new Set(state.armies.filter(a => !a.commanderId && !heroForGroup(state.heroes, a.id)).map(a => a.id));
  const city = state.cities.find(({ id }) => id === pending.cityId);
  const won = result.winner === 'attacker';
  const formations = pending.battle.units.filter(({ commander }) => !commander);
  const attackers = formations.filter(({ side }) => side === 'attacker');
  const defenders = formations.filter(({ side }) => side === 'defender');
  const deployed = new Set(battle.units.map(({ id }) => id));
  const reinforcements = (pending.battle.reinforcements ?? []).flatMap(({ armyId, side, units }) => {
    const army = state.armies.find(({ id }) => id === armyId);
    if (!army || army.id === attacker?.id || army.id === defender?.id) return [];
    const arrived = units.filter(({ id }) => deployed.has(id));
    return arrived.length ? [{ army, side, arrived }] : [];
  });
  const ownTurn = (faction: number | null) => realmFaction(state, faction)?.turns ?? 0;
  const after = (unit: RealmUnit) => Math.min(unit.strength, Math.max(0, Math.round(result.units[unit.id] ?? 0)));
  const fieldLosses = (units: RealmUnit[]) => units.map((unit) => ({ ...unit, strength: after(unit) })).filter(({ strength }) => strength > 0);
  const originalOwner = city?.owner ?? null;
  state.pending = null;
  state.phase = 'orders';
  if (attacker) {
    attacker.units = fieldLosses(attacker.units);
    attacker.movement = 0;
  }
  if (defender) {
    defender.units = fieldLosses(defender.units);
    defender.movement = 0;
  }
  if (pending.mode === 'assault' && city) {
    city.gate = Math.max(0, Math.min(100, battle.gateStrength));
    for (const { id, kind, strength } of pending.battle.siege?.entries ?? []) {
      if (kind !== 'gate' || id === BATTLE_FRONT_GATE || strength === undefined) continue;
      const remaining = battle.gateStrengths?.[id] ?? strength;
      const loss = Number.isFinite(remaining) ? Math.min(strength, Math.max(0, strength - remaining)) : 0;
      if (loss > 0) {
        const damage = city.flankGateDamage ??= {};
        damage[id] = Math.min(100, (damage[id] ?? 0) + loss);
      }
    }
    for (const [targets, strengths] of [
      [pending.battle.siege?.sections, battle.wallSectionStrengths],
      [pending.battle.siege?.towers, battle.towerStrengths],
    ] as const) {
      for (const { id, strength, capacity } of targets ?? []) {
        const remaining = strengths?.[id] ?? strength;
        const loss = Number.isFinite(remaining) ? Math.min(strength, Math.max(0, strength - remaining)) : 0;
        if (loss > 0) {
          const damage = city.fortificationDamage ??= {};
          damage[id] = Math.min(capacity ?? strength, (damage[id] ?? 0) + loss);
        }
      }
    }
    city.garrison = city.garrison.map((unit) => {
      if (!deployed.has(unit.id)) return unit;
      const guard = { ...unit, strength: after(unit) };
      if (!guard.strength) delete guard.battles;
      return guard;
    });
  }
  if (attacker && (!attacker.units.length || (!won && pending.mode !== 'sortie'))) {
    if (!attacker.units.length) removeRealmArmy(state, attacker, false);
    else retreatAfterBattle(state, attacker, pending.defenderPosition, defender?.id ?? null, false,
      [-pending.battle.approach[0], -pending.battle.approach[1]]);
  }
  if (defender && (!defender.units.length || won)) {
    if (!defender.units.length) removeRealmArmy(state, defender, false);
    else retreatAfterBattle(state, defender, pending.attackerPosition, attacker?.id ?? null, false, pending.battle.approach);
  }
  for (const { army, side, arrived } of reinforcements) {
    const active = new Set(arrived.map(({ id }) => id));
    const participants = army.units.filter(({ id }) => active.has(id));
    army.units = army.units.flatMap((unit) => {
      if (!active.has(unit.id)) return [unit];
      const strength = after(unit);
      return strength ? [{ ...unit, strength }] : [];
    });
    army.movement = 0;
    const attacking = side === 'attacker';
    const opponent = attacking ? pending.defenderPosition : pending.attackerPosition;
    const opponentFaction = attacking ? pending.defenderFaction : pending.attackerFaction;
    const opponentId = attacking ? pending.defenderId : pending.attackerId;
    if (!army.units.length) removeRealmArmy(state, army, false);
    else if (result.winner !== side) retreatAfterBattle(state, army, opponent, opponentId, false);
    const own = { factionId: army.faction, groupId: army.id, ownTurn: ownTurn(army.faction),
      groupSurvived: state.armies.some(({ id }) => id === army.id),
      units: participants.map((unit) => ({ before: unit.strength, after: after(unit) })) };
    const enemy = { factionId: opponentFaction, ownTurn: ownTurn(opponentFaction),
      units: (attacking ? defenders : attackers).map((unit) => ({ before: unit.strength, after: after(unit) })) };
    awardBattleExperience(state.heroes, {
      id: `${pending.id}:reinforcement:${army.id}`, round: state.round, winner: result.winner,
      withdrawn: result.reason === 'withdrawal' ? (won ? 'defender' : 'attacker') : undefined,
      sides: attacking ? { attacker: own, defender: enemy } : { attacker: enemy, defender: own },
    });
    for (const { id, commander } of arrived) {
      if (commander && result.units[id] === 0 && recordRulerBattleDeath(state, {
        battleId: pending.id, factionId: army.faction, heroId: commander.id, remaining: 0,
      })) rulerFallen = true;
    }
  }
  const attackerSurvives = Boolean(attacker && state.armies.some(({ id }) => id === attacker.id));
  const defenderSurvives = Boolean(defender && state.armies.some(({ id }) => id === defender.id));
  awardBattleExperience(state.heroes, {
    id: pending.id, round: state.round, winner: result.winner,
    withdrawn: result.reason === 'withdrawal' ? (won ? 'defender' : 'attacker') : undefined,
    neutralCityCaptured: pending.mode === 'assault' && won && originalOwner === null ? city?.id : undefined,
    sides: {
      attacker: { factionId: pending.attackerFaction, groupId: attacker?.id, ownTurn: ownTurn(pending.attackerFaction),
        groupSurvived: attackerSurvives, units: attackers.map((unit) => ({ before: unit.strength, after: after(unit) })) },
      defender: { factionId: pending.defenderFaction, groupId: defender?.id, ownTurn: ownTurn(pending.defenderFaction),
        groupSurvived: defenderSurvives, units: defenders.map((unit) => ({ before: unit.strength, after: after(unit) })) },
    },
  });
  for (const { id, side, commander } of pending.battle.units) {
    if (commander && result.units[id] === 0 && recordRulerBattleDeath(state, {
      battleId: pending.id, factionId: side === 'attacker' ? pending.attackerFaction : pending.defenderFaction,
      heroId: commander.id, remaining: 0,
    })) rulerFallen = true;
  }
  if (pending.mode === 'assault' && city && won) {
    const takeover = attackerSurvives ? attacker : reinforcements.find(({ army, side }) => side === 'attacker'
      && army.faction === pending.attackerFaction && state.armies.some(({ id }) => id === army.id))?.army;
    if (takeover) conquerRealmCity(state, city, takeover.faction, pending.id, takeover);
    // A surviving ally can win the objective, but never becomes the new
    // owner or gets merged into the beneficiary's garrison.
    else if (reinforcements.some(({ side, army }) => side === 'attacker' && state.armies.includes(army))) {
      conquerRealmCity(state, city, pending.attackerFaction, pending.id);
    }
  }
  const promotions: NonNullable<RealmBattleReport['promotions']> = [];
  if (result.tick > 0) {
    // The deployed roster includes late arrivals, but excludes armies still approaching the field.
    const participants = new Set(battle.units.filter(({ commander }) => !commander).map(({ id }) => id));
    const award = (units: RealmUnit[], faction: number | null, garrison = false) => {
      for (const unit of units) {
        if (unit.strength <= 0 || !participants.delete(unit.id) || !(result.units[unit.id] > 0)) continue;
        const previous = unitExperience(unit.battles);
        const gained = unitExperience(previous.battles + 1);
        unit.battles = gained.battles;
        if (gained.rank.id !== previous.rank.id) promotions.push({
          unitId: unit.id, kind: unit.kind, faction, battles: gained.battles,
          previousRank: previous.rank.id, rank: gained.rank.id, ...(garrison ? { garrison: true } : {}),
        });
      }
    };
    const involved = new Set([attacker?.id, defender?.id, ...reinforcements.map(({ army }) => army.id)]);
    for (const army of state.armies) if (involved.has(army.id)) award(army.units, army.faction);
    if (city && pending.mode === 'assault' && (city.owner === originalOwner || state.occupation?.secured)) {
      award(city.garrison, originalOwner, true);
    }
  }
  if (pending.mode === 'sortie' && city && attackerSurvives && attacker) {
    attacker.position = province(city.id).gate;
    attacker.cityId = city.id;
    city.armyId = attacker.id;
  }
  const winner = won ? pending.attackerFaction : pending.defenderFaction;
  if (pending.attackerFaction === state.player || pending.defenderFaction === state.player || pending.playerReliefSide) {
    const reinforced = reinforcements.flatMap(({ arrived }) => arrived.filter(({ commander }) => !commander));
    const remaining = Object.fromEntries([...formations, ...reinforced].map((unit) => [unit.id, after(unit)]));
    state.report = { id: pending.id, kind: 'land', winner, reason: result.reason, ticks: result.tick, remaining,
      cityId: city?.id, ...(promotions.length ? { promotions } : {}) };
  }
  state.applied.push(pending.id);
  const helpers = new Set(reinforcements.map(({ army }) => army.faction));
  helpers.delete(pending.attackerFaction);
  if (pending.defenderFaction !== null) helpers.delete(pending.defenderFaction);
  const witnesses = realmEventWitnesses(state, pending.point, pending.attackerFaction, pending.defenderFaction, ...helpers);
  const support = [...helpers].map((id) => realmFactionIdentity(id)?.name);
  const deployedUnits = [...formations, ...reinforcements.flatMap(r => r.arrived.filter(u => !u.commander))];
  const count = (side: 'attacker' | 'defender') => {
    const units = deployedUnits.filter(u => u.side === side);
    return { total: units.length, survived: units.filter(u => after(u) > 0).length,
      strength: units.reduce((sum, u) => sum + u.strength, 0) };
  };
  const attack = count('attacker'), defence = count('defender');
  const label = pending.mode === 'assault' ? 'Assault' : pending.mode === 'sortie' ? 'Sortie' : 'Field battle';
  const reason = { 'attacker-routed': 'Attackers defeated', 'defender-routed': 'Defenders defeated',
    courtyard: 'Courtyard captured', timeout: 'Defense held', withdrawal: 'Retreat' }[result.reason];
  const losses = (side: 'attacker' | 'defender') => deployedUnits.reduce((sum, u) =>
    u.side === side ? sum + u.strength - after(u) : sum, 0);
  // A bloodless retreat or an empty gate cannot be farmed for officers.
  if (result.tick > 0 && losses(won ? 'defender' : 'attacker') >= 15) {
    const costly = losses(result.winner) >= (won ? attack : defence).strength * 0.3;
    const survivors = new Set(deployedUnits.filter(u => u.side === result.winner && after(u) > 0).map(u => u.id));
    const outnumbered = won ? attack.strength < defence.strength : defence.strength < attack.strength;
    const victors = [won ? attacker : defender, ...reinforcements.filter(r => r.side === result.winner).map(r => r.army)];
    for (const army of victors) if (army && unled.has(army.id)) {
      nominateFighter(state, army, pending.id, survivors, !won, outnumbered, costly, city?.id);
    }
  }
  const sides = { attacker: pending.attackerFaction, defender: pending.defenderFaction };
  const report = battleLandReport(battle, sides);
  const place = city ? label + ' · ' + province(city.id).name : label;
  const victor = combatFaction(winner);
  const attackerName = combatFaction(pending.attackerFaction);
  const defenderName = combatFaction(pending.defenderFaction);
  const headline = support.length
    ? `${place} · victory for ${victor}. Allied reinforcements came from ${support.join(', ')}.`
    : `${place} · victory for ${victor}.`;
  noteRealm(state, 'battle', headline, winner, witnesses,
    `${reason}. Surviving units · ${attackerName} (attack) ${attack.survived} of ${attack.total}, ${defenderName} (defense) ${defence.survived} of ${defence.total}.`,
    report ? { battleReport: { ...report, ...sides, kind: 'land', id: pending.id, point: pending.point,
      cityId: pending.cityId, reliefPortId: pending.reliefPortId, playerReliefSide: pending.playerReliefSide,
      ...(rulerFallen ? { rulerFallen: true } : {}) } } : undefined);
}

export function applyRealmLandResult(state: RealmState, battle: BattleState): string | undefined {
  const pending = state.pending;
  if (state.applied.includes(battle.id)) return;
  if (pending?.kind !== 'land' || pending.id !== battle.id || !battle.result || pending.phase === 'choice') return 'This result does not belong to an open encounter.';
  finishRealmLandResult(state, pending, battle);
}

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
