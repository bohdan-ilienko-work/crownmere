import { atlas, landCost } from './atlas';
import { diplomaticStatus } from './diplomacy';
import { clearInvalidBlockades } from './naval-navigation';
import { landUnitCanFight } from './battle';
import { atWar, CONTACT_RANGE, directLegal, distance } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmArmy, RealmCity, RealmState } from './realm-model';

export type PortBlockadePolicy = 'closed' | 'tribute' | 'food';
export const portBlockadePolicies: readonly PortBlockadePolicy[] = ['closed', 'tribute', 'food'];
export const portBlockadeRationCost = 3;
export const portBlockadeFoodPayment = 3;
export const portBlockadeGoldShare = 0.25;
const harbors = new Map(atlas.provinces.flatMap(({ id, dock, gate }) => dock ? [[id, { dock, gate }] as const] : []));

export interface RealmPortBlockader {
  kind: 'land' | 'sea';
  groupId: string;
  faction: number;
  policy: PortBlockadePolicy;
  siege?: true;
}

export interface PortTradeBlockade {
  closed: boolean;
  collectors: number[];
  fleetId?: string;
}

export function realmLandPortContact(army: RealmArmy, portId: string): boolean {
  const gate = harbors.get(portId)?.gate;
  return Boolean(gate && distance(army.position, gate) <= CONTACT_RANGE + 0.00001
    && directLegal(army.position, gate, (point) => Number.isFinite(landCost(point))));
}

function armyCanBlockade(army: RealmArmy) {
  return realmArmyOnLand(army) && army.units.some(({ strength, kind }) => strength > 0 && landUnitCanFight(kind));
}

function activeLandPortBlockade(state: RealmState, army: RealmArmy, city: RealmCity): boolean {
  return army.portBlockadeId === city.id && !army.cityId && !army.siegeCityId
    && !army.marchOrder && !army.dispatch && armyCanBlockade(army) && atWar(state, army.faction, city.owner)
    && realmLandPortContact(army, city.id);
}

export function clearRealmLandPortBlockade(army: RealmArmy): void {
  if (!army.portBlockadeId) return;
  delete army.portBlockadeId;
  delete army.portBlockadePolicy;
}

export function reconcileRealmLandPortBlockades(state: RealmState): void {
  for (const army of state.armies) {
    if (!army.portBlockadeId) continue;
    const city = state.cities.find(({ id }) => id === army.portBlockadeId);
    if (!city || !activeLandPortBlockade(state, army, city)) clearRealmLandPortBlockade(army);
  }
}

export function realmPortBlockaders(state: RealmState, portId: string, observer?: number): RealmPortBlockader[] {
  const city = state.cities.find(({ id }) => id === portId);
  const dock = harbors.get(portId)?.dock;
  if (!city || !dock) return [];
  const war = (a: number, b: number) => diplomaticStatus(state.diplomacy, a, b) === 'war';
  const observed = (groupId: string, faction: number) => observer === undefined || observer === city.owner
    || observer === faction || state.seen[observer]?.some(({ id, visible }) => groupId === id && visible);
  const naval = clearInvalidBlockades(state.blockades.filter((entry) => entry.portId === portId),
    [{ id: portId, dock, owner: city.owner }], state.fleets, war);
  const result = naval.flatMap(({ fleetId, policy }) => {
    const fleet = state.fleets.find(({ id }) => id === fleetId);
    return fleet && observed(fleetId, fleet.faction)
      ? [{ kind: 'sea' as const, groupId: fleetId, faction: fleet.faction, policy: policy ?? 'closed' }] : [];
  }) as RealmPortBlockader[];
  const army = state.armies.find(({ id, siegeCityId }) => id === city.siegeArmyId && siegeCityId === city.id);
  if (army && armyCanBlockade(army) && atWar(state, army.faction, city.owner) && observed(army.id, army.faction)) {
    result.push({ kind: 'land', groupId: army.id, faction: army.faction, policy: army.portBlockadePolicy ?? 'closed', siege: true });
  }
  for (const blocker of state.armies) if (blocker.portBlockadeId === portId && observed(blocker.id, blocker.faction)
    && activeLandPortBlockade(state, blocker, city)) {
    result.push({ kind: 'land', groupId: blocker.id, faction: blocker.faction, policy: blocker.portBlockadePolicy ?? 'closed' });
  }
  return result;
}

export function portTradeBlockade(state: RealmState, cityId: string, observer?: number): PortTradeBlockade | undefined {
  const groups = realmPortBlockaders(state, cityId, observer);
  if (!groups.length) return undefined;
  const closed = groups.some(({ policy }) => policy === 'closed');
  return {
    closed,
    collectors: closed ? [] : [...new Set(groups.filter(({ policy }) => policy === 'tribute').map(({ faction }) => faction))],
    fleetId: closed ? undefined : groups.find(({ kind }) => kind === 'sea')?.groupId,
  };
}

function portTradeTollPayments(state: RealmState, payer: number, gold: number, collectors: readonly number[]) {
  const payment = Math.floor(Math.max(0, gold) * portBlockadeGoldShare);
  if (!payment) return [];
  return [...new Set(collectors)].flatMap((id) => {
    const recipient = id !== payer && state.factions.find((faction) => faction.id === id && !faction.eliminated);
    return recipient ? [{ recipient, payment }] : [];
  }).slice(0, 2);
}

export function realmPortTradeTollQuote(state: RealmState, payer: number, gold: number, collectors: readonly number[]): number {
  return portTradeTollPayments(state, payer, gold, collectors).reduce((total, { payment }) => total + payment, 0);
}

export function payRealmPortTradeToll(state: RealmState, payer: number, gold: number, collectors: readonly number[]): number {
  const payments = portTradeTollPayments(state, payer, gold, collectors);
  for (const { recipient, payment } of payments) recipient.gold += payment;
  return payments.reduce((total, { payment }) => total + payment, 0);
}

export function setRealmPortBlockadePolicy(state: RealmState, portId: string, groupId: string, policy: PortBlockadePolicy): string | undefined {
  if (!portBlockadePolicies.includes(policy)) return 'Choose a blockade policy.';
  const group = realmPortBlockaders(state, portId).find((item) => item.groupId === groupId && item.faction === state.turn);
  if (!group) return 'Your forces are not blockading this port.';
  if (group.kind === 'land') state.armies.find(({ id }) => id === groupId)!.portBlockadePolicy = policy;
  else state.blockades.find((entry) => entry.portId === portId && entry.fleetId === groupId)!.policy = policy;
}
