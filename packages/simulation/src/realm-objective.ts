import { imperialCapitalId } from './atlas';
import { cityCount } from './realm-land';
import type { RealmState } from './realm-model';

export const realmVictoryProvinces = 10;
export const realmVictoryRounds = 5;

export function holdsRealmObjective(state: RealmState, faction: number): boolean {
  const holdsPalace = state.cities.some(({ id, owner }) => id === imperialCapitalId && owner === faction);
  return holdsPalace && cityCount(state, faction) >= realmVictoryProvinces;
}
