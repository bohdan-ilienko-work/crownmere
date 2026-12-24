import { landCost } from './atlas';
import type { Point } from './atlas';
import { landUnitCanFight } from './battle';
import { enterRealmLandBattle } from './realm-combat';
import { armyBesieged, ownedArmy } from './realm-formation-orders';
import {
  atWar, clipRealmLandMarch, CONTACT_COST, CONTACT_RANGE, directLegal, distance, landRetreatOptions,
  planRealmMarchJourney, province, realmArmyInContact,
} from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmArmy, RealmCity, RealmState, RealmUnitMarchPlan } from './realm-model';
import { applyLandMarch, keepRealmMarchRemainder, startRealmMarch } from './realm-movement';
import { realmPassageLocked } from './realm-passage';
import { clearRealmLandPortBlockade } from './realm-port-blockades';
import { buildRealmArmy, clearRealmSiege, noteRealm } from './realm-turn';

export function marchLand(state: RealmState, armyId: string, target: Point): string | undefined {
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

export function marchUnit(state: RealmState, action: Extract<RealmAction, { type: 'march-unit' }>): string | undefined {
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

export function armyCanFight(army: RealmArmy | undefined): army is RealmArmy {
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

export function reconsiderAssault(state: RealmState, choice: 'withdraw' | 'siege') {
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

export function siegeOrAssault(state: RealmState, armyId: string, cityId: string, assault: boolean): string | undefined {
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
