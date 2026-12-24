import { imperialCapitalId } from './atlas';
import { landUnitCanFight } from './battle';
import { landUnitIsHeavyEngine } from './battle-siege-weapons';
import { relationship } from './diplomacy';
import { recentlyIndependent } from './realm-ai-independence';
import { realmRulerProfile } from './realm-dynasty';
import type { RealmCityIntel } from './realm-intel';
import { atWar, distance, MAX_RELIEF_COST, province, realmFaction, realmTerrainRoute, REINFORCEMENT_RANGE } from './realm-land';
import { realmArmyOnLand, realmRecruitOptions, type RealmArmy, type RealmState } from './realm-model';
import { realmVictoryProvinces } from './realm-objective';
import { realmPassageLocked } from './realm-passage';
import { realmUnitTraining } from './realm-training';

type Intel = Record<string, RealmCityIntel>;
const values = { capital: 50, marketTown: 40, settlement: 35, hamlet: 30 };

export function armyCombatStrength(army: RealmArmy): number {
  return army.units.reduce((total, { kind, strength }) => total + (landUnitCanFight(kind) ? strength : 0), 0);
}

// A force stationed at the gate fights immediately. Field reinforcements
// join late and may need a detour to a bridge, even inside the relief radius.
function expectedRelief(point: RealmArmy['position'], cityId: string): number {
  const gate = province(cityId).gate;
  const range = distance(point, gate);
  if (range < 0.1) return 1;
  if (range > REINFORCEMENT_RANGE) return 0;
  const road = realmTerrainRoute(point, gate);
  return road && road.cost <= MAX_RELIEF_COST ? 0.9 - 0.4 * road.cost / MAX_RELIEF_COST : 0;
}

// One evaluation per decision. Never consult another faction's army list,
// treasury, private victory clock or unreported treaties.
export function assessRealmFronts(state: RealmState, intel: Intel) {
  const actor = state.turn;
  const us = realmFaction(state, actor)!;
  const ruler = realmRulerProfile(state, actor);
  const own = state.armies.filter(army => army.faction === actor && realmArmyOnLand(army));
  const cities = state.cities.filter(city => city.owner === actor);
  const hasPort = cities.some(city => province(city.id).dock);
  const seen = (state.seen[actor] ?? []).filter(contact => contact.kind === 'army' && contact.visible);
  const enemies = state.factions.filter(({ id, eliminated }) => !eliminated && atWar(state, actor, id));
  const reports = Object.values(state.diplomaticIntel?.observers[actor]?.reports ?? {});
  const ledger = us.ledger;
  const upkeep = (ledger?.landUpkeep ?? 0) + (ledger?.fleetUpkeep ?? 0);
  const poor = us.gold + Math.min(0, ledger?.net ?? 0) < upkeep + realmRecruitOptions.L.gold;
  const hungry = (ledger?.foodShortage ?? 0) > 0;
  const mobile = own.filter(army => army.movement > 0 && !army.dispatch && !army.siegeCityId && !army.marchOrder
    && !army.portBlockadeId && armyCombatStrength(army) > 0 && !realmPassageLocked(state, army.id)
    && !cities.some(city => city.id === army.cityId && city.siegeArmyId)
    && !army.units.some(({ id }) => realmUnitTraining(state, id)?.order.paid));
  const besieged = cities.some(city => city.siegeArmyId);
  const cityArmies = new Set(state.cities.flatMap(city => city.armyId && intel[city.id]?.status === 'live' ? [city.armyId] : []));
  const underThreat = cities.flatMap(city => {
    const gate = province(city.id).gate;
    const incoming = seen.filter(contact => !cityArmies.has(contact.id) && atWar(state, actor, contact.owner)
      && distance(contact.position, gate) <= 55 && (realmTerrainRoute(contact.position, gate)?.cost ?? Infinity) <= 100);
    if (!incoming.length) return [];
    const guards = city.garrison.reduce((s, unit) => s + unit.strength, 0);
    const danger = incoming.reduce((s, contact) => s + contact.strength, 0);
    if (danger <= guards) return [];
    const covering = mobile.filter(army => army.cityId === city.id || !army.cityId && expectedRelief(army.position, city.id) > 0);
    return [{ danger, guards, covering }];
  });

  // Score in the same units as a settlement (30–50). Fighting far from
  // home costs less when there is a second force to guard the frontier.
  function openingCost(target: number, expedition: RealmArmy) {
    if (state.tutorial) return 0;
    if (recentlyIndependent(state, actor, target)) return Infinity;
    const exposed = underThreat.some(({ danger, guards, covering }) => danger > guards
      + covering.reduce((sum, army) => sum + (army === expedition ? 0 : armyCombatStrength(army)), 0));
    const danger = (exposed ? 32 : 0) + (besieged ? 22 : 0);
    const pressure = enemies.length * (mobile.length > enemies.length ? 7 : 14);
    const economy = (poor ? 17 : 0) + (hungry ? 10 : 0);
    const temperament = ruler?.temperament === 'hotheaded' ? -3 : ruler?.temperament === 'friendly' ? 4 : 0;
    const friendship = Math.max(0, relationship(state.diplomacy, actor, target) - 12) * 0.6;
    let distracted = 0, allies = 0;
    for (const { intel: { learnedRound, pair } } of reports) {
      if (!pair.parties.includes(target)) continue;
      const weight = Math.max(0, 1 - (state.round - learnedRound) / 5);
      if (pair.status === 'war') distracted += 4 * weight;
      if (pair.treaties.some(t => t.kind === 'alliance' && (t.terminatesAfter ?? Infinity) >= state.round)) allies += 10 * weight;
    }
    return danger + pressure + economy + temperament + friendship + allies - Math.min(7, distracted);
  }

  const recovery = new Map<string, number>();
  for (let i = state.log.length - 1; i >= 0; i--) {
    const { round, provinceId: id, capture } = state.log[i];
    if (state.round - round >= 4) break;
    if (!id || !capture || capture.from !== actor && capture.to !== actor || recovery.has(id)) continue;
    recovery.set(id, capture.from === actor && capture.to === intel[id]?.owner ? 18 - 4 * (state.round - round) : 0);
  }
  const palace = intel[imperialCapitalId];
  const claimant = palace?.status === 'live' && palace.owner !== actor && palace.owner != null
    && Object.values(intel).filter(city => city.owner === palace.owner).length >= realmVictoryProvinces ? palace.owner : undefined;

  function objective(id: string) {
    const location = province(id);
    const report = intel[id];
    const details = report.status === 'live' ? report.details : undefined;
    const garrison = details?.garrison;
    const support = seen.reduce((sum, unit) => sum + (unit.owner === report.owner
      && (!cityArmies.has(unit.id) || distance(unit.position, location.gate) < 0.1)
      ? unit.strength * expectedRelief(unit.position, id) : 0), 0);
    const defended = (garrison ?? 100) + support;
    const decisive = claimant !== undefined && report.owner === claimant;
    const securesVictory = cities.length === realmVictoryProvinces - 1 && (palace?.owner === actor || id === imperialCapitalId);
    const value = values[location.type] + (location.dock && !hasPort ? 7 : 0) + (recovery.get(id) ?? 0)
      + (decisive ? id === imperialCapitalId ? 48 : 25 : securesVictory ? 28 : 0);
    const uncertainty = garrison !== undefined ? 0 : 10 + (report.status === 'remembered' ? Math.min(10, report.age * 2) : 0);

    function assault(army: RealmArmy, staged?: RealmArmy) {
      const relief = own.reduce((sum, group) => {
        if (group === army || group.siegeCityId || group.retreated) return sum;
        const present = group.cityId ? 0 : expectedRelief(group.position, id);
        return sum + armyCombatStrength(group) * (group === staged ? Math.max(present, 0.65) : present);
      }, 0);
      const strength = armyCombatStrength(army) + relief;
      const engines = army.units.some(({ kind, strength }) => strength > 0 && landUnitIsHeavyEngine(kind));
      const assaultRatio = (details?.gate ?? 100) <= 35 ? 1.05 : engines ? 1.3 : 1.6;
      const risk = uncertainty + Math.min(70, Math.max(0, defended * assaultRatio / Math.max(1, strength) - 1) * 26);
      const prize = id === imperialCapitalId && strength >= Math.max(330, defended * 1.35) ? cities.length >= 8 ? 24 : 12 : 0;
      return { score: value + prize - risk, ready: strength >= defended * assaultRatio,
        outmatched: strength < defended * 0.75 || id === imperialCapitalId && strength < Math.max(330, defended) };
    }
    return { assault, details };
  }

  return { openingCost, objective, mobile };
}
