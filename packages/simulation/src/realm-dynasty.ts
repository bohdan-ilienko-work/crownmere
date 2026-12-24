import { realmUprisingIdentity } from './realm-faction-identity';
import { assignHero, heroForGroup, heroRank, realmFoundingCommanders } from './heroes';
import type { Hero, HeroProfession, HeroTrait } from './heroes';
import type { RealmState } from './realm-model';

export type RulerTemperament = 'friendly' | 'deceitful' | 'honorable' | 'hotheaded';
export type RealmDynastyRole = 'founder' | 'spouse' | 'son' | 'kin' | HeroProfession;
export const DYNASTY_ADULT_AGE = 18;

export const rulerTemperamentNames: Readonly<Record<RulerTemperament, string>> = {
  friendly: 'Friendly', deceitful: 'Deceitful', honorable: 'Honorable', hotheaded: 'Hotheaded',
};

const temperamentHonor: Readonly<Record<RulerTemperament, number>> = {
  friendly: 65, deceitful: 44, honorable: 76, hotheaded: 50,
};

const temperamentTraits: Readonly<Record<RulerTemperament, HeroTrait>> = {
  friendly: 'protector', deceitful: 'careful', honorable: 'underdog', hotheaded: 'initiative',
};

interface HouseNames {
  ruler: string;
  temperament: RulerTemperament;
  names: readonly [spouse: string, heir: string, brother: string, kin: string];
  heirAge: number;
  rulerAge: number;
}

const houses: Readonly<Record<number, HouseNames>> = {
  1: { ruler: 'Gremen', temperament: 'honorable', names: ['Water Lily', 'Siltkin', 'Hop', 'Frogg'], heirAge: 18, rulerAge: 48 },
  2: { ruler: 'Scarlet Fin', temperament: 'hotheaded', names: ['Goldspeck', 'Scale', 'Shallowwater', 'Crucian'], heirAge: 14, rulerAge: 43 },
  3: { ruler: 'Hardoak', temperament: 'friendly', names: ['Alder', 'Rod', 'Willowswitch', 'Twig'], heirAge: 20, rulerAge: 50 },
  4: { ruler: 'Greywing', temperament: 'deceitful', names: ['Veyana', 'Wisp', 'Wedge', 'Rush'], heirAge: 12, rulerAge: 42 },
  5: { ruler: 'Crest', temperament: 'deceitful', names: ['Waterweed', 'Mossling', 'Springlet', 'Rill'], heirAge: 17, rulerAge: 45 },
  6: { ruler: 'Swiftriver', temperament: 'friendly', names: ['Brooklet', 'Pebblebank', 'Eeling', 'Quickturn'], heirAge: 21, rulerAge: 49 },
  7: { ruler: 'Cattail', temperament: 'honorable', names: ['Cattail Bud', 'Willowbrush', 'Brook', 'Downwind'], heirAge: 16, rulerAge: 46 },
  8: { ruler: 'Windchaser', temperament: 'hotheaded', names: ['Estuary', 'Siltcoat', 'Ashwing', 'Uplift'], heirAge: 18, rulerAge: 47 },
  9: { ruler: 'Shoreward', temperament: 'friendly', names: ['Pebble', 'Diver', 'Quiet Water', 'Driftwood'], heirAge: 19, rulerAge: 44 },
};

const otherFoundingRulers = [
  'Deepwater', 'Zatyos', 'Coppersmith', 'Redbank', 'Stillriver', 'Whitefeather', 'Bright Crest', 'Drytrunk',
  'Moonsplash', 'Veresen', 'Crimsonshade', 'Alderwatch', 'Reedfeather', 'Blackwater', 'Shellwarden',
];

export interface RealmHostageCustody {
  holder: number;
  sinceRound: number;
  releaseRound: number;
}

export interface RealmDynastyMember {
  id: string;
  name: string;
  age: number;
  lifespan: number;
  role: RealmDynastyRole;
  temperament: RulerTemperament;
  parentId?: string;
  partnerId?: string;
  commanderId?: string;
  death?: { cause: 'age' | 'battle'; round: number; battleId?: string };
  hostage?: RealmHostageCustody;
}

export interface RealmSuccession {
  round: number;
  from: string;
  to: string;
  reason: 'son' | 'spouse-regent' | 'majority' | 'general' | 'admiral' | 'kin';
}

export interface RealmDynasty {
  factionId: number;
  rulerId: string;
  honor: number;
  members: RealmDynastyMember[];
  lastAgedOwnTurn: number;
  nextMember: number;
  regency?: { heirId: string; round: number };
  succession: RealmSuccession[];
}

export interface RealmRulerProfile {
  id: string;
  name: string;
  age: number;
  temperament: RulerTemperament;
  honor: number;
  regent: boolean;
}

export interface RealmDynastyMemberView {
  id: string;
  name: string;
  age: number;
  role: RealmDynastyRole;
  temperament: RulerTemperament;
  parentId?: string;
  partnerId?: string;
  commanderId?: string;
  death?: RealmDynastyMember['death'];
  hostage?: RealmHostageCustody;
}

export interface RealmDynastyView {
  ruler: RealmRulerProfile;
  heir?: Pick<RealmDynastyMemberView, 'id' | 'name' | 'age' | 'role'>;
  members?: RealmDynastyMemberView[];
  succession?: RealmSuccession[];
}

export interface RealmRulerBattleLoss {
  battleId: string;
  factionId: number | null;
  heroId: string;
  remaining: number;
}

const temperaments = Object.keys(temperamentHonor) as RulerTemperament[];
const familyNames: readonly HouseNames['names'][] = [
  ['Darkwater', 'Murkwater', 'Little Stone', 'Sunken Log'], ['Burl', 'Barkstrip', 'Plank', 'Blockwood'],
  ['Mica', 'Fleetturn', 'Dapple', 'Twiner'], ['Rowanberry', 'Cluster', 'Berrybush', 'Flail'],
  ['Backwater', 'Brookward', 'Ebbtide', 'Silt'], ['Dawn', 'Snowfall', 'Snowdrift', 'Greylock'],
  ['Sparklin', 'Russet', 'Goldleaf', 'Leafward'], ['Birchbark', 'Moss', 'Rotwood', 'Stump'],
  ['Moon', 'Halflight', 'Stillpool', 'Shade'], ['Heath', 'Blossom', 'Pinewatch', 'Stalk'],
  ['Raspberry', 'Autumnwood', 'Pigment', 'Ember'], ['Alderwood', 'Sapling', 'Branch', 'Bridgekeeper'],
  ['Straw', 'Switch', 'Snag', 'Yoke'], ['Mist', 'Darkcoat', 'Deepwell', 'Eddylad'],
  ['Pearl', 'Sandgrain', 'Riverstone', 'Little Crest'],
];

function foundingHouse(id: number): HouseNames | undefined {
  if (houses[id]) return houses[id];
  const community = realmUprisingIdentity(id);
  const names = community ? familyNames[community.number % familyNames.length] : familyNames[id - 10];
  const ruler = community ? realmFoundingCommanders(id)?.general : otherFoundingRulers[id - 10];
  if (!names || !ruler) return;
  return { ruler, names, temperament: temperaments[id % temperaments.length], heirAge: 15 + id % 7, rulerAge: 42 + id % 9 };
}

export function realmFoundingRuler(factionId: number): RealmRulerProfile | undefined {
  const house = foundingHouse(factionId);
  if (!house) return;
  const { ruler: name, rulerAge: age, temperament } = house;
  return { id: `house-${factionId}-0`, name, age, temperament, honor: temperamentHonor[temperament], regent: false };
}
const livingFaction = (state: RealmState, factionId: number) => state.factions.find((faction) =>
  faction.id === factionId && !faction.eliminated);
const dynastyFor = (state: RealmState, factionId: number) => state.dynasties?.find((dynasty) => dynasty.factionId === factionId);
const memberById = (dynasty: RealmDynasty, id?: string) => dynasty.members.find((member) => member.id === id);
const isAlive = (member: RealmDynastyMember | undefined): member is RealmDynastyMember => Boolean(member && !member.death);
const isAdult = (member: RealmDynastyMember) => member.age >= DYNASTY_ADULT_AGE;

function isHeld(member: RealmDynastyMember, round: number): boolean {
  return Boolean(member.hostage && member.hostage.releaseRound > round);
}

function stableIndex(value: string) {
  let total = 0;
  for (const char of value) total = (Math.imul(total, 31) + char.charCodeAt(0)) >>> 0;
  return total;
}

function addMember(dynasty: RealmDynasty, name: string, age: number, role: RealmDynastyRole, temperament?: RulerTemperament): RealmDynastyMember {
  const id = `house-${dynasty.factionId}-${dynasty.nextMember++}`;
  const seed = stableIndex(id);
  const member: RealmDynastyMember = { id, name, age, role, lifespan: 70 + seed % 13, temperament: temperament ?? temperaments[seed % temperaments.length] };
  dynasty.members.push(member);
  return member;
}

function note(state: RealmState, factionId: number, text: string, privateEvent = false) {
  state.log.push({ sequence: state.log.length + 1, round: state.round, faction: factionId, type: 'diplomacy', text,
    ...(privateEvent ? { visibleTo: [factionId] } : {}) });
}

function seedDynasty(state: RealmState, factionId: number): RealmDynasty | undefined {
  const house = foundingHouse(factionId);
  const faction = livingFaction(state, factionId);
  if (!house || !faction || state.tutorial || faction.uprising && faction.uprising.foundedRound === undefined) return undefined;
  const rebelLeader = faction.uprising && heroForGroup(state.heroes, faction.uprising.armyId);
  const dynasty: RealmDynasty = { factionId, rulerId: '', honor: temperamentHonor[house.temperament],
    members: [], lastAgedOwnTurn: Math.max(1, faction.turns), nextMember: 0, succession: [] };
  const ruler = addMember(dynasty, rebelLeader?.name ?? house.ruler, house.rulerAge, 'founder', house.temperament);
  dynasty.rulerId = ruler.id;
  if (rebelLeader) ruler.commanderId = rebelLeader.id;
  const [partner, heir, brother, kin] = house.names;
  const spouse = addMember(dynasty, partner, house.rulerAge - 4, 'spouse');
  ruler.partnerId = spouse.id;
  spouse.partnerId = ruler.id;
  addMember(dynasty, heir, house.heirAge, 'son').parentId = ruler.id;
  addMember(dynasty, brother, house.heirAge - 3, 'son').parentId = ruler.id;
  addMember(dynasty, kin, house.rulerAge - 9, 'kin');
  return dynasty;
}

export function initializeRealmDynasties(state: RealmState): void {
  if (state.tutorial) return;
  const dynasties = state.dynasties ??= [];
  for (const faction of state.factions) {
    if (faction.eliminated || dynasties.some(({ factionId }) => factionId === faction.id)) continue;
    const dynasty = seedDynasty(state, faction.id);
    if (dynasty) dynasties.push(dynasty);
  }
}

function readDynasty(state: RealmState, factionId: number) {
  return livingFaction(state, factionId) && !state.tutorial ? dynastyFor(state, factionId) ?? seedDynasty(state, factionId) : undefined;
}

function sonsOf(dynasty: RealmDynasty, parentId: string): RealmDynastyMember[] {
  return dynasty.members.filter((member) => member.role === 'son' && member.parentId === parentId && !member.death)
    .sort((a, b) => b.age - a.age || a.id.localeCompare(b.id, 'en', { numeric: true }));
}

function designatedHeir(dynasty: RealmDynasty): RealmDynastyMember | undefined {
  const regentHeir = memberById(dynasty, dynasty.regency?.heirId);
  return isAlive(regentHeir) ? regentHeir : sonsOf(dynasty, dynasty.rulerId)[0];
}

function publicRuler(dynasty: RealmDynasty | undefined): RealmRulerProfile | undefined {
  if (!dynasty) return undefined;
  const ruler = memberById(dynasty, dynasty.rulerId);
  if (!isAlive(ruler)) return undefined;
  const { id, name, age, temperament } = ruler;
  return { id, name, age, temperament, honor: dynasty.honor, regent: Boolean(dynasty.regency) };
}

export function realmRulerProfile(state: RealmState, factionId: number): RealmRulerProfile | undefined {
  return publicRuler(readDynasty(state, factionId));
}

function titledMember({ id, name, age, role }: RealmDynastyMember) {
  return { id, name, age, role };
}

export function realmDynastyView(state: RealmState, viewer: number, factionId: number): RealmDynastyView | undefined {
  const dynasty = readDynasty(state, factionId);
  const ruler = publicRuler(dynasty);
  if (!dynasty || !ruler) return undefined;
  const heir = designatedHeir(dynasty);
  const publicView = { ruler, ...(heir ? { heir: titledMember(heir) } : {}) };
  if (viewer !== factionId) return publicView;
  const members: RealmDynastyMemberView[] = dynasty.members.map(({ lifespan: _lifespan, hostage, death, ...member }) => ({
    ...member,
    ...(hostage && hostage.releaseRound > state.round ? { hostage: { ...hostage } } : {}),
    ...(death ? { death: { ...death } } : {}),
  }));
  return { ...publicView, members, succession: dynasty.succession.map((entry) => ({ ...entry })) };
}

export function changeRealmHonor(state: RealmState, factionId: number, delta: number, reason?: string): number | undefined {
  if (!Number.isFinite(delta) || state.tutorial || !livingFaction(state, factionId)) return undefined;
  initializeRealmDynasties(state);
  const dynasty = dynastyFor(state, factionId);
  if (!dynasty) return undefined;
  const previous = dynasty.honor;
  dynasty.honor = Math.max(0, Math.min(100, previous + Math.trunc(delta)));
  const change = dynasty.honor - previous;
  if (reason && change) note(state, factionId, `${reason} · Honor ${change > 0 ? '+' : ''}${change}.`, true);
  return dynasty.honor;
}

export function realmHostageCandidates(state: RealmState, factionId: number): Pick<RealmDynastyMember, 'id' | 'name' | 'age' | 'role'>[] {
  const dynasty = readDynasty(state, factionId);
  if (!dynasty) return [];
  const heir = designatedHeir(dynasty);
  return dynasty.members.filter((member) => isAlive(member) && isAdult(member)
    && member.id !== dynasty.rulerId && member.id !== heir?.id && !isHeld(member, state.round))
    .map(titledMember);
}

export function isRealmHostageEligible(state: RealmState, factionId: number, memberId: string): boolean {
  return realmHostageCandidates(state, factionId).some(({ id }) => id === memberId);
}

export function quoteRealmHostage(state: RealmState, offeredByFaction: number, recipientFaction: number, memberId: string): string | null {
  if (offeredByFaction === recipientFaction || !livingFaction(state, offeredByFaction) || !livingFaction(state, recipientFaction)) {
    return 'The exchange requires two active realms.';
  }
  return isRealmHostageEligible(state, offeredByFaction, memberId) ? null : 'This relative is unavailable for transfer.';
}

export function takeRealmHostage(state: RealmState, offeredByFaction: number, recipientFaction: number, memberId: string, releaseRound: number): boolean {
  if (!Number.isInteger(releaseRound) || releaseRound <= state.round || quoteRealmHostage(state, offeredByFaction, recipientFaction, memberId)) return false;
  initializeRealmDynasties(state);
  const dynasty = dynastyFor(state, offeredByFaction)!;
  const member = memberById(dynasty, memberId)!;
  member.hostage = { holder: recipientFaction, sinceRound: state.round, releaseRound };
  return true;
}

export function releaseRealmHostage(state: RealmState, memberId: string, holder?: number): boolean {
  for (const dynasty of state.dynasties ?? []) {
    const member = memberById(dynasty, memberId);
    if (!member?.hostage || (holder !== undefined && member.hostage.holder !== holder)) continue;
    delete member.hostage;
    return true;
  }
  return false;
}

export function realmReleaseExpiredHostages(state: RealmState): void {
  for (const dynasty of state.dynasties ?? []) {
    for (const member of dynasty.members) {
      if (member.hostage && (member.hostage.releaseRound <= state.round || member.death
        || !livingFaction(state, member.hostage.holder) || !livingFaction(state, dynasty.factionId))) delete member.hostage;
    }
  }
}

export function realmHostages(state: RealmState, viewer: number) {
  return (state.dynasties ?? []).flatMap((dynasty) => dynasty.members.flatMap((member) => {
    const custody = member.hostage;
    if (!isAlive(member) || !custody || custody.releaseRound <= state.round
      || (viewer !== dynasty.factionId && viewer !== custody.holder)) return [];
    return [{ ...titledMember(member), factionId: dynasty.factionId, ...custody }];
  }));
}

function makeCourtCommander(ruler: RealmDynastyMember, factionId: number, ownTurn: number): Hero {
  return { id: `${ruler.id}/command`, factionId, profession: 'general', name: ruler.name,
    trait: temperamentTraits[ruler.temperament], traitCompleted: false, groupId: null, experience: 0,
    skills: { profession: 0, logistics: 0 }, availableTurn: ownTurn, factionCredit: {}, neutralCredit: 0 };
}

function createRulerEscort(state: RealmState, dynasty: RealmDynasty, ruler: RealmDynastyMember): Hero | undefined {
  if (ruler.commanderId) return state.heroes.heroes.find(({ id }) => id === ruler.commanderId);
  const hero = makeCourtCommander(ruler, dynasty.factionId, livingFaction(state, dynasty.factionId)?.turns ?? 0);
  state.heroes.heroes.push(hero);
  ruler.commanderId = hero.id;
  return hero;
}

export function realmCourtCommander(state: RealmState, factionId: number): Hero | undefined {
  const dynasty = readDynasty(state, factionId);
  if (!dynasty || dynasty.regency) return;
  const ruler = memberById(dynasty, dynasty.rulerId);
  if (!isAlive(ruler) || ruler.commanderId) return;
  return makeCourtCommander(ruler, factionId, livingFaction(state, factionId)?.turns ?? 0);
}

export function musterRealmShogun(state: RealmState, factionId: number, heroId: string): Hero | undefined {
  if (realmCourtCommander(state, factionId)?.id !== heroId) return;
  initializeRealmDynasties(state);
  const dynasty = dynastyFor(state, factionId);
  const ruler = dynasty && memberById(dynasty, dynasty.rulerId);
  if (dynasty && ruler) return createRulerEscort(state, dynasty, ruler);
}

export function realmCommanderIsHeld(state: RealmState, hero: Hero): boolean {
  return Boolean(dynastyFor(state, hero.factionId)?.members.some((member) => member.commanderId === hero.id && isHeld(member, state.round)));
}

function fillVacancy(state: RealmState, dynasty: RealmDynasty, ruler: RealmDynastyMember, vacancy: string | undefined) {
  if (!vacancy) return;
  const group = [...state.armies, ...state.fleets].find(({ id, faction, commanderId }) => id === vacancy && faction === dynasty.factionId && !commanderId);
  const hero = state.heroes.heroes.find(({ id }) => id === ruler.commanderId);
  const ownTurn = livingFaction(state, dynasty.factionId)?.turns ?? 0;
  if (!group) return;
  const profession = 'units' in group ? 'general' : 'admiral';
  const appointment = { factionId: dynasty.factionId, groupId: group.id, profession, ownTurn } as const;
  const assigned = (hero && assignHero(state.heroes, { ...appointment, heroId: hero.id })) ?? assignHero(state.heroes, appointment);
  if (assigned) group.commanderId = assigned.id;
}

function unusedFamilyName(dynasty: RealmDynasty, base: string): string {
  const taken = new Set(dynasty.members.map(({ name }) => name));
  let name = base;
  for (let number = 2; taken.has(name); number++) name = `${base} ${number}`;
  return name;
}

function establishHousehold(dynasty: RealmDynasty, ruler: RealmDynastyMember) {
  const house = foundingHouse(dynasty.factionId);
  if (!house || ruler.role === 'founder' || ruler.role === 'spouse') return;
  if (!ruler.partnerId) {
    const spouse = addMember(dynasty, unusedFamilyName(dynasty, house.names[0]), Math.max(DYNASTY_ADULT_AGE, ruler.age - 4), 'spouse');
    ruler.partnerId = spouse.id;
    spouse.partnerId = ruler.id;
  }
  const children = dynasty.members.filter(({ parentId }) => parentId === ruler.id).length;
  for (let index = children; index < 2; index++) {
    const age = ruler.age - 23 - index * 3;
    if (age < 0) break;
    const name = unusedFamilyName(dynasty, house.names[index + 1]);
    addMember(dynasty, name, Math.min(22 - index * 3, age), 'son').parentId = ruler.id;
  }
}

function ascend(state: RealmState, dynasty: RealmDynasty, ruler: RealmDynastyMember, reason: RealmSuccession['reason'],
  vacancy?: string, heir?: RealmDynastyMember) {
  const from = dynasty.rulerId;
  dynasty.rulerId = ruler.id;
  if (heir) dynasty.regency = { heirId: heir.id, round: state.round };
  else delete dynasty.regency;
  dynasty.honor = Math.round(dynasty.honor * 0.65 + temperamentHonor[ruler.temperament] * 0.35);
  dynasty.succession.push({ from, to: ruler.id, reason, round: state.round });
  if (!heir) {
    createRulerEscort(state, dynasty, ruler);
    establishHousehold(dynasty, ruler);
  }
  fillVacancy(state, dynasty, ruler, vacancy);
  note(state, dynasty.factionId, heir
    ? `${ruler.name} becomes regent until the heir (${heir.name}) comes of age.`
    : `${ruler.name} takes the title of shogun.`);
}

function ascendSuccessor(state: RealmState, dynasty: RealmDynasty, vacancy?: string): void {
  const available = state.heroes.heroes.filter((hero) => hero.factionId === dynasty.factionId
    && (hero.groupId || heroRank(hero) >= 2)
    && !dynasty.members.some((member) => member.commanderId === hero.id && (member.death || isHeld(member, state.round))))
    .sort((a, b) => b.experience - a.experience || a.id.localeCompare(b.id, 'en', { numeric: true }));
  const hero = available[0];
  const previous = hero && dynasty.members.find((member) => member.commanderId === hero.id && isAlive(member));
  if (hero) {
    const officer = previous ?? addMember(dynasty, hero.name, 37, hero.profession);
    officer.commanderId = hero.id;
    ascend(state, dynasty, officer, hero.profession, vacancy);
    return;
  }
  const kin = dynasty.members.find((member) => member.id !== dynasty.rulerId && member.role === 'kin'
    && isAlive(member) && isAdult(member) && !isHeld(member, state.round));
  const base = foundingHouse(dynasty.factionId)?.names[3] ?? 'Whirlpool';
  ascend(state, dynasty, kin ?? addMember(dynasty, unusedFamilyName(dynasty, base), 37, 'kin'), 'kin', vacancy);
}

function die(state: RealmState, dynasty: RealmDynasty, member: RealmDynastyMember, cause: 'age' | 'battle', battleId?: string) {
  if (!isAlive(member)) return;
  const ruling = dynasty.rulerId === member.id;
  member.death = { cause, round: state.round, ...(battleId ? { battleId } : {}) };
  delete member.hostage;
  const hero = member.commanderId && state.heroes.heroes.find(({ id }) => id === member.commanderId);
  const groups = [...state.armies, ...state.fleets];
  const vacancy = hero ? hero.groupId ?? groups.find(({ commanderId }) => commanderId === hero.id)?.id : undefined;
  if (hero) {
    for (const group of groups) if (group.commanderId === hero.id) group.commanderId = '';
    state.heroes.heroes = state.heroes.heroes.filter(({ id }) => id !== hero.id);
  }
  if (!ruling) {
    if (dynasty.regency?.heirId === member.id) {
      const previousParent = memberById(dynasty, member.parentId);
      const sibling = previousParent && sonsOf(dynasty, previousParent.id).find((candidate) => !isHeld(candidate, state.round));
      if (!sibling) ascendSuccessor(state, dynasty);
      else if (isAdult(sibling)) ascend(state, dynasty, sibling, 'son');
      else dynasty.regency.heirId = sibling.id;
    }
    return;
  }
  note(state, dynasty.factionId, cause === 'battle' ? `Shogun ${member.name} died in battle.` : `Shogun ${member.name} has died.`);
  const regencyHeir = memberById(dynasty, dynasty.regency?.heirId);
  const sons = regencyHeir ? [regencyHeir] : sonsOf(dynasty, member.id);
  const eligible = sons.filter((son) => isAlive(son) && !isHeld(son, state.round));
  const adult = eligible.find(isAdult);
  if (adult) {
    ascend(state, dynasty, adult, 'son', vacancy);
    return;
  }
  const heir = eligible[0];
  const spouse = memberById(dynasty, member.partnerId);
  if (heir && isAlive(spouse) && isAdult(spouse) && !isHeld(spouse, state.round)) {
    ascend(state, dynasty, spouse, 'spouse-regent', vacancy, heir);
    return;
  }
  ascendSuccessor(state, dynasty, vacancy);
}

export function prepareRealmDynastyTurn(state: RealmState, factionId: number): void {
  if (state.tutorial) return;
  initializeRealmDynasties(state);
  realmReleaseExpiredHostages(state);
  const dynasty = dynastyFor(state, factionId);
  const faction = livingFaction(state, factionId);
  if (!dynasty || !faction) return;
  while (dynasty.lastAgedOwnTurn < faction.turns) {
    dynasty.lastAgedOwnTurn++;
    const living = dynasty.members.filter(isAlive);
    for (const member of living) member.age++;
    const dying = living.filter(({ age, lifespan }) => age >= lifespan);
    const ordered = [...dying.filter(({ id }) => id !== dynasty.rulerId), ...dying.filter(({ id }) => id === dynasty.rulerId)];
    for (const member of ordered) die(state, dynasty, member, 'age');
    const heir = memberById(dynasty, dynasty.regency?.heirId);
    if (isAlive(heir) && isAdult(heir) && !isHeld(heir, state.round)) ascend(state, dynasty, heir, 'majority');
    const ruler = memberById(dynasty, dynasty.rulerId);
    if (isAlive(ruler) && !dynasty.regency) establishHousehold(dynasty, ruler);
  }
}

export function recordRulerBattleDeath(state: RealmState, { battleId, factionId, heroId, remaining }: RealmRulerBattleLoss): boolean {
  if (state.tutorial || factionId == null || !livingFaction(state, factionId) || !heroId || remaining !== 0) return false;
  initializeRealmDynasties(state);
  const dynasty = dynastyFor(state, factionId);
  if (!dynasty || dynasty.members.some(({ death }) => death?.battleId === battleId)) return false;
  const ruler = memberById(dynasty, dynasty.rulerId);
  if (!isAlive(ruler) || ruler.commanderId !== heroId) return false;
  die(state, dynasty, ruler, 'battle', battleId);
  return true;
}
