import { getDiplomaticPair, recordDiplomaticEvent } from './diplomacy';
import { clearInvalidBlockades } from './naval';
import { transferRealmCity } from './realm-combat';
import { cityDevelopment, cityMarketLevel, cityPortCondition, damageCityDevelopment, damageCityIrrigation, ensureCityProvision, emptyProvinceStock,
  provinceCommodities } from './realm-development';
import type { ProvinceStock } from './realm-development';
import { initializeRealmDynasties, realmRulerProfile } from './realm-dynasty';
import { realmFactionIdentity } from './realm-faction-identity';
import { atWar, cityCount, distance, province, realmFaction } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmArmy, RealmCaptureCause, RealmCity, RealmState } from './realm-model';
import { advanceRealmNegotiations } from './realm-negotiation';
import { applyRealmPlunderPopulation, cityTaxLoyalty, realmPlunderPopulationLoss, recordRealmStructuralDamage } from './realm-tax';
import { buildRealmArmy, clearRealmSiege, evictRealmGuests, makeGarrison, nextRealmId, noteRealm, realmPorts } from './realm-turn';

export interface RealmOccupation {
  id: string;
  cityId: string;
  faction: number;
  defender: number | null;
  canVassalize: boolean;
  canPlunder: boolean;
  restoreFactions: number[];
  attackerId?: string;
  secured?: true;
  cause?: RealmCaptureCause;
}

export interface RealmOccupationLoot {
  gold: number;
  materials: Partial<ProvinceStock>;
  loyalty: number;
  developmentLevels: number;
  gateDamage: number;
  dockDamage: number;
  populationLoss: number;
}

const factionName = (id: number) => realmFactionIdentity(id)?.name ?? String(id);

function historicFactions(state: RealmState, city: RealmCity, viewer: number): number[] {
  return state.factions.filter(({ id, eliminated, uprising }) => eliminated && id !== viewer
    && (!uprising || uprising.foundedRound !== undefined)
    && (city.historicalOwners?.includes(id) || realmFactionIdentity(id)?.capital === city.id)).map(({ id }) => id);
}

export function realmOccupationDecision(state: RealmState, viewer = state.player): RealmOccupation | undefined {
  const pending = state.occupation;
  return pending?.faction === viewer ? { ...pending, restoreFactions: [...pending.restoreFactions] } : undefined;
}

function quoteOccupationLoot(city: RealmCity, round: number): RealmOccupationLoot {
  const { level, districts } = cityDevelopment(city);
  const recentlyPlundered = city.plunderedRound !== undefined && round - city.plunderedRound < 3;
  const materials: Partial<ProvinceStock> = recentlyPlundered ? {} : {
    food: 3 + level, timber: 4 + (districts.works ?? 0) * 2, stone: 2 + (districts.walls ?? 0) * 2, iron: districts.forge ?? 0,
  };
  return {
    gold: recentlyPlundered ? 0 : 24 + level * 17 + cityMarketLevel(city) * 8,
    materials,
    loyalty: Math.max(0, Math.min(29, cityTaxLoyalty(city) - 30)),
    developmentLevels: Number(level > 1),
    gateDamage: Math.min(city.gate, 30),
    dockDamage: province(city.id).dock ? Math.min(cityPortCondition(city), 35) : 0,
    populationLoss: realmPlunderPopulationLoss(city),
  };
}

export function realmOccupationLoot(state: RealmState, cityId: string): RealmOccupationLoot | undefined {
  const occupation = realmOccupationDecision(state);
  if (!occupation?.canPlunder || occupation.cityId !== cityId) return;
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === (occupation.secured ? occupation.faction : occupation.defender));
  return city && quoteOccupationLoot({ ...city, owner: occupation.defender }, state.round);
}

export function realmRestorationCandidates(state: RealmState, viewer: number, cityId: string): number[] {
  if (state.tutorial || cityCount(state, viewer) <= 1) return [];
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === viewer);
  return city && !city.siegeArmyId ? historicFactions(state, city, viewer) : [];
}

function wouldCycle(state: RealmState, suzerain: number, subject: number): boolean {
  const visited = new Set([subject]);
  for (let leader: number | undefined = suzerain; leader !== undefined;
    leader = state.diplomacy.vassalages?.find(({ vassal }) => vassal === leader)?.suzerain) {
    if (visited.has(leader)) return true;
    visited.add(leader);
  }
  return false;
}

function canVassalize(state: RealmState, faction: number, defender: number | null, secured = false): defender is number {
  return defender !== null && state.diplomacy.factionIds.includes(defender) && cityCount(state, defender) === (secured ? 0 : 1)
    && atWar(state, faction, defender) && !wouldCycle(state, faction, defender);
}

function imposeVassalage(state: RealmState, suzerain: number, subject: number, reason: 'surrender' | 'restoration') {
  const pair = getDiplomaticPair(state.diplomacy, suzerain, subject)!;
  advanceRealmNegotiations(state);
  state.diplomacy.vassalages = (state.diplomacy.vassalages ?? []).filter(({ vassal }) => vassal !== subject);
  state.diplomacy.vassalages.push({ suzerain, vassal: subject, sinceRound: state.round });
  pair.status = 'peace';
  pair.treaties = [];
  delete pair.truceThrough;
  delete pair.warAllowedRound;
  for (const army of state.armies.filter(({ faction, siegeCityId }) => (faction === suzerain || faction === subject) && siegeCityId)) {
    const target = state.cities.find(({ id }) => id === army.siegeCityId);
    if (target && !atWar(state, army.faction, target.owner)) clearRealmSiege(state, army);
  }
  state.blockades = clearInvalidBlockades(state.blockades, realmPorts(state), state.fleets, (a, b) => atWar(state, a, b));
  if (state.freeBlockade) {
    const claimant = state.fleets.find(({ id }) => id === state.freeBlockade?.fleetId);
    const port = state.cities.find(({ id }) => id === state.freeBlockade?.portId);
    if (!claimant || !port || !atWar(state, claimant.faction, port.owner)) delete state.freeBlockade;
  }
  recordDiplomaticEvent(state.diplomacy, reason, suzerain, subject);
  recordDiplomaticEvent(state.diplomacy, 'vassalage', suzerain, subject);
}

function acceptSurrender(state: RealmState, city: RealmCity, occupation: RealmOccupation, attacker?: RealmArmy) {
  const subject = occupation.defender!;
  imposeVassalage(state, occupation.faction, subject, 'surrender');
  if (attacker) {
    clearRealmSiege(state, attacker);
    delete attacker.marchOrder;
    attacker.movement = 0;
  }
  city.servicesBlocked = true;
  city.servicesTurn = 0;
  noteRealm(state, 'diplomacy', `Капитуляция · ${factionName(subject)} становится вассалом державы «${factionName(occupation.faction)}».`,
    occupation.faction, [occupation.faction, subject]);
  evictRealmGuests(state);
}

function annexRealmCity(state: RealmState, city: RealmCity, occupation: RealmOccupation, attacker?: RealmArmy, plunder = false) {
  const loyalty = cityTaxLoyalty(city);
  const loot = plunder ? quoteOccupationLoot(city, state.round) : undefined;
  transferRealmCity(state, city, occupation.faction, occupation.id, attacker, occupation.cause ?? 'assault');
  if (!loot) {
    city.loyalty = loyalty;
    return;
  }
  const treasury = realmFaction(state, occupation.faction)!;
  treasury.gold += loot.gold;
  const stock = treasury.stock ??= emptyProvinceStock();
  for (const commodity of provinceCommodities) stock[commodity] += loot.materials[commodity] ?? 0;
  city.loyalty = loot.loyalty;
  city.unrest = 45;
  city.plunderedRound = state.round;
  city.gate -= loot.gateDamage;
  applyRealmPlunderPopulation(city);
  recordRealmStructuralDamage(city);
  damageCityDevelopment(city);
  damageCityIrrigation(city);
  const provision = ensureCityProvision(city);
  provision.growth = 0;
  if (loot.dockDamage) provision.dockCondition = cityPortCondition(city) - loot.dockDamage;
  city.garrison = makeGarrison(city.id, 30, city.development, city.capitalSeat);
  noteRealm(state, 'capture', `Разграбление · ${province(city.id).name} · добыча ${loot.gold} золота, потеряно жителей ${loot.populationLoss}.`,
    occupation.faction, [occupation.faction, ...(occupation.defender === null ? [] : [occupation.defender])], undefined, { provinceId: city.id });
}

export function pursueRealmOccupation(state: RealmState, city: RealmCity, faction: number, id: string,
  attacker?: RealmArmy, cause: RealmCaptureCause = 'assault'): boolean {
  const uprising = realmFaction(state, faction)?.uprising;
  if (state.tutorial || uprising && uprising.foundedRound === undefined) return false;
  const surrender = canVassalize(state, faction, city.owner);
  const restoreFactions = historicFactions(state, city, faction);
  const occupation = { id, cityId: city.id, faction, defender: city.owner, canVassalize: surrender,
    canPlunder: true, restoreFactions, cause, ...(attacker ? { attackerId: attacker.id } : {}) };
  if (faction === state.player) {
    city.owner = faction;
    state.occupation = { ...occupation, secured: true };
    return true;
  }
  const wars = state.diplomacy.factionIds.filter((id) => atWar(state, faction, id)).length;
  const willing = realmRulerProfile(state, faction)?.temperament;
  const holdings = cityCount(state, faction);
  if (surrender && holdings < 9 && wars >= 2 && willing !== 'hotheaded') {
    acceptSurrender(state, city, occupation, attacker);
    return true;
  }
  if (restoreFactions.length && holdings >= 4 && holdings < 9 && wars >= 2 && willing === 'friendly') {
    annexRealmCity(state, city, occupation, attacker);
    restoreVassal(state, city, faction, restoreFactions[0], `${id}/restore`);
    return true;
  }
  const treasury = realmFaction(state, faction)!;
  const upkeep = (treasury.ledger?.landUpkeep ?? 0) + (treasury.ledger?.fleetUpkeep ?? 0);
  const strained = treasury.gold < upkeep + 65;
  const knownLoot = quoteOccupationLoot(city, state.round);
  const desperate = holdings === 1 && treasury.gold < upkeep + 20;
  const raid = knownLoot.gold > 0 && (desperate || (holdings >= 2 && (strained || (willing === 'hotheaded' && wars >= 2))));
  annexRealmCity(state, city, occupation, attacker, raid);
  return true;
}

function restoreVassal(state: RealmState, city: RealmCity, suzerain: number, subject: number, eventId: string): void {
  const faction = realmFaction(state, subject)!;
  advanceRealmNegotiations(state);
  faction.eliminated = false;
  faction.ledger = null;
  faction.streak = 0;
  faction.streakSince = null;
  state.diplomacy.factionIds = [...new Set([...state.diplomacy.factionIds, subject])].sort((a, b) => a - b);
  for (const other of state.diplomacy.factionIds.filter((id) => id !== subject)) {
    const parties = subject < other ? [subject, other] as const : [other, subject] as const;
    state.diplomacy.pairs[parties.join('/')] = { parties, status: 'peace', treaties: [] };
  }
  imposeVassalage(state, suzerain, subject, 'restoration');
  transferRealmCity(state, city, subject, eventId, undefined, 'restoration', suzerain);
  const provinceGate = province(city.id).gate;
  if (!state.armies.some((army) => realmArmyOnLand(army) && distance(army.position, provinceGate) < 0.1)) {
    const garrison = buildRealmArmy(state, subject, provinceGate,
      [{ id: nextRealmId(state, 'unit'), kind: 'M', strength: 60 }], city.id, true);
    city.armyId = garrison.id;
  }
  initializeRealmDynasties(state);
  noteRealm(state, 'diplomacy', `Восстановление · ${factionName(subject)} возвращается в провинцию ${province(city.id).name} как вассал.`,
    suzerain, [suzerain, subject]);
}

export function resolveRealmOccupation(state: RealmState, action: Extract<RealmAction, { type: 'resolve-occupation' }>): string | undefined {
  const occupation = realmOccupationDecision(state);
  if (!occupation || occupation.id !== action.id || occupation.faction !== state.turn || state.report) return 'Сначала закройте отчёт о победе и выберите действующее решение.';
  const city = state.cities.find(({ id }) => id === occupation.cityId);
  if (!city || city.owner !== (occupation.secured ? occupation.faction : occupation.defender)) return 'Владение этой провинцией уже изменилось.';
  if (action.choice === 'vassalize' && !canVassalize(state, occupation.faction, occupation.defender, occupation.secured)) return 'Вассализация недоступна.';
  if (action.choice === 'plunder' && !occupation.canPlunder) return 'Разграбление недоступно.';
  if (action.choice === 'restore' && (action.subject === undefined || !historicFactions(state, city, occupation.faction).includes(action.subject))) {
    return 'Восстановление этой державы недоступно.';
  }
  const attacker = state.armies.find(({ id, faction }) => id === occupation.attackerId && faction === occupation.faction);
  delete state.occupation;
  // The troops already control the town. Settle the prior owner's claims once
  // the player has decided whether they will retain it through vassalage.
  city.owner = occupation.defender;
  if (action.choice === 'vassalize') {
    acceptSurrender(state, city, occupation, attacker);
    return;
  }
  annexRealmCity(state, city, occupation, attacker, action.choice === 'plunder');
  if (action.choice === 'restore') restoreVassal(state, city, occupation.faction, action.subject!, `${occupation.id}/restore`);
}

export function restoreRealmVassal(state: RealmState, action: Extract<RealmAction, { type: 'restore-vassal' }>): string | undefined {
  if (!realmRestorationCandidates(state, state.turn, action.cityId).includes(action.subject)) return 'Восстановление этой державы недоступно.';
  const city = state.cities.find(({ id }) => id === action.cityId)!;
  restoreVassal(state, city, state.turn, action.subject, nextRealmId(state, 'restoration'));
}
