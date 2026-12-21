import { findLandRoute, landCost, nearestWorldPosition, provinceAt } from './atlas';
import type { Point } from './atlas';
import { advanceDiplomacy, getDiplomaticPair, recordDiplomaticEvent, recordDiplomaticMemory } from './diplomacy';
import { initializeRealmDynasties } from './realm-dynasty';
import { emptyProvinceStock } from './realm-development';
import { realmCommunityId, realmFactionIdentity } from './realm-faction-identity';
import { CONTACT_RANGE, directLegal, distance, province, realmFaction } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmCity, RealmFaction, RealmState, RealmUnit } from './realm-model';
import { advanceRealmNegotiations } from './realm-negotiation';
import { buildRealmArmy, nextRealmId, noteRealm, removeRealmArmy } from './realm-turn';
import { ringContains, ringDistance } from './settlement-fortifications';
import { planSettlement } from './settlement-plan';

export interface RealmUprising {
  cityId: string;
  against: number;
  armyId: string;
  startedRound: number;
  foundedRound?: number;
}

export const revoltThreshold = 100;
const eligibilityDelay = 4;
const name = (id: number) => realmFactionIdentity(id)?.name ?? String(id);

function chooseRallyPoint(state: RealmState, city: RealmCity) {
  const gate = province(city.id).gate;
  const plan = planSettlement(city);
  const walls = plan.fortifications?.perimeter ?? plan.court;
  const armies = state.armies.filter(realmArmyOnLand);
  const dry = (point: Point) => Number.isFinite(landCost(point));
  const available = (point: Point) => distance(point, gate) >= 5 && dry(point) && provinceAt(point)?.id === city.id
    && !ringContains(point, walls) && ringDistance(point, walls) >= 1
    && !armies.some((army) => distance(army.position, point) < 1.8)
    && !plan.buildings.some(({ footprint }) => ringContains(point, footprint));
  return nearestWorldPosition(gate, (point) => available(point)
    && directLegal(point, gate, (sample) => dry(sample) && (distance(sample, gate) < 0.3 || !ringContains(sample, walls))), CONTACT_RANGE)
    ?? nearestWorldPosition(gate, (point) => available(point) && findLandRoute(point, gate) !== null, 24);
}

function setDiplomacy(state: RealmState, faction: number, oppressor: number, former?: number) {
  const living = state.diplomacy.factionIds.filter(id => id !== faction);
  for (const other of living) {
    const parties: [number, number] = other < faction ? [other, faction] : [faction, other];
    state.diplomacy.pairs[parties.join('/')] = { parties, status: other === oppressor ? 'war' : 'peace', treaties: [] };
  }
  state.diplomacy.factionIds = [...living, faction].sort((a, b) => a - b);
  recordDiplomaticEvent(state.diplomacy, 'uprising', faction, oppressor);
  if (former && former !== oppressor && living.includes(former)) {
    const event = `uprising/${state.round}/${faction}/${former}`;
    recordDiplomaticMemory(state.diplomacy, event + '/support', former, faction, 'help', 24, 16);
    recordDiplomaticMemory(state.diplomacy, event + '/homeland', faction, former, 'help', 32, 16);
  }
  const memory = `uprising/${state.round}/${faction}/war`;
  recordDiplomaticMemory(state.diplomacy, memory, faction, oppressor, 'declaration', -36, 12);
}

export function advanceRealmUprisings(state: RealmState, owner: number): void {
  if (state.tutorial || state.phase === 'finished') return;
  for (const city of state.cities) {
    if (city.owner !== owner || (city.unrest ?? 0) < revoltThreshold || (city.uprisingCooldownThrough ?? 0) >= state.round) continue;
    if (state.factions.some(faction => !faction.eliminated && faction.uprising?.cityId === city.id && faction.uprising.foundedRound === undefined)) continue;
    const former = city.historicalOwners?.at(-1);
    const id = realmCommunityId(city.id, former ?? owner);
    let faction = realmFaction(state, id);
    if (!realmFactionIdentity(id) || faction && !faction.eliminated) continue;
    const point = chooseRallyPoint(state, city);
    if (!point) continue;

    const stock = { ...emptyProvinceStock(), food: 12, timber: 6, stone: 3 };
    if (faction) {
      Object.assign(faction, { gold: 116, reserves: 20, eliminated: false, stock, streak: 0, streakSince: null, ledger: null });
    } else {
      faction = { id, gold: 116, reserves: 20, streak: 0, streakSince: null, eliminated: false, turns: 0, ledger: null, stock };
      state.factions.push(faction);
    }
    setDiplomacy(state, id, owner, former);
    const kinds: RealmUnit['kind'][] = ['M', 'L', 'P', 'B'];
    const force = city.garrison.length >= 4 ? kinds : kinds.slice(0, 3);
    const army = buildRealmArmy(state, id, point, force.map(kind => ({ id: nextRealmId(state, 'rebel'), kind, strength: 85 })), null, true);
    faction.uprising = { cityId: city.id, against: owner, startedRound: state.round, armyId: army.id };
    for (const unit of city.garrison) unit.strength = Math.round(unit.strength * 0.76);
    city.unrest = 38;
    city.uprisingCooldownThrough = state.round + eligibilityDelay;
    noteRealm(state, 'event', `${province(city.id).name} · мятежники вышли из города и собираются взять его.`, id,
      [owner, id, ...(former && former !== owner ? [former] : [])], 'Мятежное войско действует за городскими стенами. Если оно возьмёт город, появится независимая держава.');
  }
}

export function realmCityJustRevolted(state: RealmState, cityId: string): boolean {
  return state.factions.some(({ uprising }) => uprising?.cityId === cityId && uprising.startedRound === state.round
    && uprising.foundedRound === undefined);
}

/** An uprising has a single objective until it holds land. After that the state uses the regular campaign AI. */
export function realmUprisingOrder(state: RealmState): RealmAction | undefined {
  const revolt = realmFaction(state, state.turn)?.uprising;
  if (!revolt || revolt.foundedRound !== undefined) return;
  const army = state.armies.find(group => group.id === revolt.armyId);
  const target = state.cities.find(city => city.id === revolt.cityId && city.owner === revolt.against);
  if (!army || !target || army.movement < 10 || state.botActions >= 2) return { type: 'end-turn' };
  const gate = province(target.id).gate;
  if (distance(army.position, gate) > CONTACT_RANGE || !directLegal(army.position, gate, p => Number.isFinite(landCost(p)))) {
    return { type: 'march', armyId: army.id, target: gate };
  }
  if (target.siegeArmyId && target.siegeArmyId !== army.id) return { type: 'end-turn' };
  if (target.gate > 35) return target.siegeArmyId ? { type: 'end-turn' } : { type: 'siege', armyId: army.id, cityId: target.id };
  return { type: 'assault', armyId: army.id, cityId: target.id };
}

export function recognizeRealmCommunity(state: RealmState, faction: number, city: RealmCity): void {
  const uprising = realmFaction(state, faction)?.uprising;
  if (!uprising || uprising.cityId !== city.id || uprising.foundedRound !== undefined) return;
  uprising.foundedRound = state.round;
  city.loyalty = 64;
  city.unrest = 0;
  initializeRealmDynasties(state);
  recordDiplomaticEvent(state.diplomacy, 'rebel-independence', faction, uprising.against, undefined, city.id);
  noteRealm(state, 'diplomacy', `${name(faction)} провозглашает независимость.`, faction, state.diplomacy.factionIds);
}

export function reconcileRealmUprisings(state: RealmState): void {
  let changed = false;
  for (const faction of state.factions) {
    const uprising = faction.uprising;
    if (faction.eliminated || !uprising || uprising.foundedRound !== undefined) continue;
    const army = state.armies.find(item => item.id === uprising.armyId);
    const city = state.cities.find(item => item.id === uprising.cityId);
    if (army?.units.length && city?.owner === uprising.against && getDiplomaticPair(state.diplomacy, faction.id, uprising.against)?.status === 'war') continue;
    if (army) removeRealmArmy(state, army);
    faction.eliminated = true;
    changed = true;
    if (state.turn !== faction.id) state.queue = state.queue.filter(id => id !== faction.id);
    noteRealm(state, 'event', `${province(uprising.cityId).name} · мятежное войско распалось.`, faction.id, [uprising.against]);
  }
  if (changed) {
    advanceDiplomacy(state.diplomacy, state.round, state.factions.filter(faction => !faction.eliminated).map(faction => faction.id));
    advanceRealmNegotiations(state);
  }
}
