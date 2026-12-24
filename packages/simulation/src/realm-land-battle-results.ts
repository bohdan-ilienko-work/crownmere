import type { BattleState } from './battle';
import { BATTLE_FRONT_GATE } from './battle-navigation';
import { battleLandReport } from './battle-report-record';
import { awardBattleExperience, heroForGroup } from './heroes';
import { retreatAfterBattle, transferRealmCity } from './realm-city-transfer';
import { nominateFighter } from './realm-distinction';
import { recordRulerBattleDeath } from './realm-dynasty';
import { realmFactionIdentity } from './realm-faction-identity';
import { realmEventWitnesses } from './realm-intel';
import { province, realmFaction } from './realm-land';
import type {
  RealmArmy, RealmBattleReport, RealmCaptureCause, RealmCity, RealmLandEncounter, RealmState, RealmUnit,
} from './realm-model';
import { pursueRealmOccupation } from './realm-occupation';
import { noteRealm, removeRealmArmy } from './realm-turn';
import { unitExperience } from './unit-experience';

export function conquerRealmCity(state: RealmState, city: RealmCity, faction: number, eventId: string,
  attacker?: RealmArmy, cause: RealmCaptureCause = 'assault'): void {
  if (!pursueRealmOccupation(state, city, faction, eventId, attacker, cause)) transferRealmCity(state, city, faction, eventId, attacker, cause);
}

export const combatFaction = (id: number | null) => realmFactionIdentity(id)?.name ?? 'Neutral';

export function finishRealmLandResult(state: RealmState, pending: RealmLandEncounter, battle: BattleState): void {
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
