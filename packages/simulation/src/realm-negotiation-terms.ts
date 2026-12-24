import { atlas } from './atlas';
import type { Point } from './atlas';
import { landUnitCanFight } from './battle';
import {
  AGREEMENTS, diplomaticStatus, FOREIGN_ACTIONS, foreignActionAvailability, getDiplomaticPair, treatyPartner,
  vassalageBetween,
} from './diplomacy';
import type {
  DiplomacyDecision, ForeignAction, NegotiationIntent, NegotiationOffer, NegotiationTerm,
} from './diplomacy';
import { provinceCommodities } from './realm-development';
import type { ProvinceCommodity } from './realm-development';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { quoteRealmHostage } from './realm-dynasty';
import { realmCitiesIntel } from './realm-intel';
import { realmFaction } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmState } from './realm-model';

export type RealmNegotiationTerms = readonly NegotiationTerm[];

export type NegotiationResponse = { kind: 'accept' | 'reject' } | { kind: 'counter'; terms: RealmNegotiationTerms; intent?: NegotiationIntent };

export type NegotiationPressure = 'unknown' | 'balanced' | 'ours' | 'theirs';

export type Tribute = Extract<NegotiationTerm, { kind: 'tribute' }>;

export type Independence = Extract<NegotiationTerm, { kind: 'independence' }>;

export type ForeignTerm = Extract<NegotiationTerm, { kind: 'foreign-action' }>;

export type MilitaryAidTerm = Extract<NegotiationTerm, { kind: 'military-aid' }>;

const independenceError = 'These realms have no vassalage agreement.';

const foreignActionError = 'This action against the third realm is unavailable.';

const militaryAidError = 'Military aid requires a province to defend and a common enemy.';

const tributeUnits: Record<ProvinceCommodity, string> = {
  food: 'food', timber: 'timber', iron: 'iron', stone: 'stone',
};

export function tributeAmount(gold: number, resource?: ProvinceCommodity) {
  return `${gold} ${resource ? tributeUnits[resource] : 'gold'}`;
}

export const MAX_NEGOTIATION_TERMS = 6;

export const MAX_NEGOTIATION_TURNS = 8;

export const MAX_NEGOTIATION_GOLD = 500;

export const MAX_NEGOTIATION_COUNTERS = 3;

const frontierRange = 95;

const forceRange = 44;

export const provinces = new Map(atlas.provinces.map((province) => [province.id, province]));

export const distance = ([ax, ay]: Point, [bx, by]: Point) => Math.hypot(ax - bx, ay - by);

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export interface RealmNegotiationDecision {
  ok: boolean;
  error?: string;
  outcome?: 'proposed' | 'countered' | 'accepted' | 'rejected';
  peace?: { from: number; to: number };
  independence?: Independence;
  foreignActions?: DiplomacyDecision[];
}

export interface RealmNegotiationQuote extends RealmNegotiationDecision {
  pressure: NegotiationPressure;
  warning?: string;
}

export function failure(error: string): RealmNegotiationDecision { return { ok: false, error }; }

export function live(state: RealmState, id: number): boolean {
  const faction = realmFaction(state, id);
  return state.diplomacy.factionIds.includes(id) && faction?.eliminated === false
    && (!faction.uprising || faction.uprising.foundedRound !== undefined);
}

export function realmNegotiationPressure(state: RealmState, viewer: number, other: number): NegotiationPressure {
  if (viewer === other || !live(state, viewer) || !live(state, other)) return 'unknown';
  const intel = realmCitiesIntel(state, viewer);
  const own = state.cities.filter(({ owner }) => owner === viewer).map(({ id }) => provinces.get(id)!);
  const rival = state.cities.flatMap(({ id }) => intel[id]?.owner === other ? [provinces.get(id)!] : []);
  const ownFront = own.filter((town) => rival.some((target) => town.landmassId === target.landmassId && distance(town.gate, target.gate) <= frontierRange));
  const otherFront = rival.filter((town) => ownFront.some((target) => town.landmassId === target.landmassId && distance(town.gate, target.gate) <= frontierRange));
  const watched = (state.seen[viewer] ?? []).filter(({ owner, kind, visible }) => owner === other && visible && kind !== 'fleet');
  const threatened = own.filter((town) => watched.some(({ kind, position }) => kind === 'army' && distance(town.gate, position) <= forceRange));
  const front = [...ownFront, ...otherFront, ...threatened];
  const nearby = (point: Point) => front.some(({ gate }) => distance(gate, point) <= forceRange);
  const observed = watched.filter(({ position }) => nearby(position));
  if (!observed.length) return 'unknown';
  const strength = (units: RealmState['armies'][number]['units']) => units.reduce((sum, unit) => sum + (landUnitCanFight(unit.kind) ? unit.strength : 0), 0);
  const theirs = observed.reduce((sum, { strength, kind }) => sum + strength * (kind === 'garrison' ? 0.55 : 1), 0);
  const field = state.armies.filter((army) => army.faction === viewer && realmArmyOnLand(army) && nearby(army.position))
    .reduce((sum, { units }) => sum + strength(units), 0);
  const guards = state.cities.filter(({ id, owner }) => owner === viewer && nearby(provinces.get(id)!.gate))
    .reduce((sum, { garrison }) => sum + strength(garrison), 0);
  const ours = field + guards * 0.55;
  if (ours >= theirs * 1.35 && ours - theirs >= 60) return 'ours';
  if (theirs >= ours * 1.35 && theirs - ours >= 60) return 'theirs';
  return 'balanced';
}

export function tractableTerms(from: number, to: number, terms: RealmNegotiationTerms, intent: NegotiationIntent): string | undefined {
  if (intent !== 'offer' && intent !== 'demand') return 'Choose a proposal type.';
  if (!Array.isArray(terms) || terms.length < 1 || terms.length > MAX_NEGOTIATION_TERMS) return 'Add one to six terms.';
  const validDuration = (turns: number) => Number.isInteger(turns) && turns >= 1 && turns <= MAX_NEGOTIATION_TURNS;
  const participants = (a: number, b: number) => a === from && b === to || a === to && b === from;
  const distinct = new Set<string>();
  let declarations = 0;
  for (const term of terms) {
    if (!term || typeof term !== 'object') return 'Unknown term.';
    let key: string;
    switch (term.kind) {
      case 'independence':
        if (!participants(term.vassal, term.suzerain)) return independenceError;
        key = term.kind;
        break;
      case 'treaty':
        if (!AGREEMENTS.includes(term.treaty) || !validDuration(term.duration)) return 'Specify the treaty type and duration from one to eight rounds.';
        if (term.grantor !== undefined && (term.treaty !== 'passage' || ![from, to].includes(term.grantor))) return 'Passage rights must be granted by one of the negotiating parties.';
        key = term.treaty === 'peace' || term.treaty === 'truce' ? 'cessation' : term.treaty;
        break;
      case 'tribute':
        if (!participants(term.from, term.to) || !validDuration(term.turns) || !Number.isInteger(term.gold)
          || term.gold < 1 || term.gold > MAX_NEGOTIATION_GOLD || term.resource !== undefined && !provinceCommodities.includes(term.resource)) {
          return 'Choose both parties, 1–8 payments and 1–500 units per payment.';
        }
        key = `tribute/${term.resource ?? 'gold'}`;
        break;
      case 'hostage':
        if (!participants(term.from, term.to) || !validDuration(term.turns) || typeof term.characterId !== 'string' || !term.characterId.trim())
          return 'Specify the dynasty member, party and transfer duration.';
        key = `hostage/${term.from}`;
        break;
      case 'foreign-action':
        if (![from, to].includes(term.actor) || [from, to].includes(term.target) || !Number.isInteger(term.target)
          || !FOREIGN_ACTIONS.includes(term.action)) return 'Choose a negotiating party, an action and a third realm.';
        if (term.action === 'declare-war' && ++declarations > 1) return 'A deal can include only one declaration of war.';
        key = `foreign/${term.actor}/${term.target}`;
        break;
      case 'military-aid':
        if (!participants(term.from, term.to) || [from, to].includes(term.enemy) || !Number.isInteger(term.enemy)
          || typeof term.cityId !== 'string' || !term.cityId.trim()) return militaryAidError;
        key = `military-aid/${term.from}`;
        break;
      default: return 'Unknown term.';
    }
    if (distinct.has(key)) return 'The terms are duplicated or contradict one another.';
    distinct.add(key);
  }
}

export function termSignature(terms: RealmNegotiationTerms): string {
  return terms.map((term) => JSON.stringify(term.kind === 'independence' ? [term.kind, term.vassal, term.suzerain]
    : term.kind === 'treaty' ? [term.kind, term.treaty, term.duration, term.grantor]
    : term.kind === 'tribute' ? [term.kind, term.from, term.to, term.gold, term.turns, term.resource ?? 'gold']
    : term.kind === 'foreign-action' ? [term.kind, term.actor, term.target, term.action]
    : term.kind === 'military-aid' ? [term.kind, term.from, term.to, term.enemy, term.cityId]
      : [term.kind, term.from, term.to, term.characterId, term.turns])).sort().join('|');
}

// A response can change the price or guarantees, never silently replace the release with a gift.
export function independenceConflict(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, intent: NegotiationIntent, parent?: NegotiationOffer) {
  const term = terms.find((item) => item.kind === 'independence');
  if (!term) return parent?.terms.some((item) => item.kind === 'independence')
    ? 'Keep the independence clause in your counteroffer.' : undefined;
  const relation = vassalageBetween(state.diplomacy, from, to);
  if (state.tutorial || relation?.vassal !== term.vassal || relation.suzerain !== term.suzerain
    || relation.independenceSince !== undefined || diplomaticStatus(state.diplomacy, from, to) === 'war'
    || (intent === 'demand' && from !== term.vassal)) return independenceError;
}

export function treatyConflict(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms): string | undefined {
  const pair = getDiplomaticPair(state.diplomacy, from, to)!;
  const cessation = terms.find((term) => term.kind === 'treaty' && (term.treaty === 'peace' || term.treaty === 'truce'));
  if (pair.status === 'war' && !cessation) return 'During war, the package must include peace or a truce.';
  if (cessation && pair.status !== 'war') return 'Only warring parties can conclude peace or a truce.';
  const status = cessation?.kind === 'treaty' ? cessation.treaty : pair.status;
  for (const term of terms) {
    if (term.kind !== 'treaty' || term.treaty === 'peace' || term.treaty === 'truce') continue;
    const compatibleTruce = status === 'truce' && (term.treaty === 'passage' || term.treaty === 'nonaggression');
    if (status !== 'peace' && !compatibleTruce) return 'The parties must make peace before signing this treaty.';
    if (pair.treaties.some(({ kind, terminatesAfter }) => kind === term.treaty && (terminatesAfter ?? Infinity) >= state.round))
      return 'One of these treaties is already in force between the parties.';
    if (term.treaty === 'alliance' && state.diplomacy.factionIds.length < 3) return 'An alliance requires at least three realms in the campaign.';
    if (term.treaty === 'alliance' && [from, to].some((id) => treatyPartner(state.diplomacy, id, 'alliance')))
      return 'A participant already has a treaty with another realm.';
  }
}

export function tributeBalance(state: RealmState, term: Tribute): number {
  const payer = realmFaction(state, term.from);
  return term.resource ? payer?.stock?.[term.resource] ?? 0 : payer?.gold ?? 0;
}

export function resourceConflict(state: RealmState, terms: RealmNegotiationTerms, party?: number): string | undefined {
  for (const term of terms) {
    if (term.kind === 'treaty' || term.kind === 'independence' || term.kind === 'foreign-action' || term.kind === 'military-aid'
      || (party !== undefined && term.from !== party)) continue;
    if (term.kind === 'tribute' && tributeBalance(state, term) < term.gold) {
      if (party === undefined) return 'One party cannot make the first payment.';
      if (term.resource === 'food') return 'There is not enough food in storage for the first delivery.';
      return term.resource ? 'Not enough resources in storage for the first delivery.' : 'The treasury lacks gold for the first payment.';
    }
    if (term.kind === 'hostage') {
      const error = quoteRealmHostage(state, term.from, term.to, term.characterId);
      if (error) return party === undefined ? 'One of the dynastic transfer terms is unavailable.' : error;
    }
  }
}

export function validParties(state: RealmState, from: number, to: number): boolean {
  return from !== to && live(state, from) && live(state, to) && !!getDiplomaticPair(state.diplomacy, from, to);
}

function knowsForeignAction(state: RealmState, viewer: number, { actor, target, action }: ForeignTerm): boolean {
  if (viewer === actor) return true;
  const intel = realmDiplomaticIntel(state, viewer, actor, target);
  if (intel?.quality !== 'full') return false;
  const key = actor < target ? `${actor}/${target}` : `${target}/${actor}`;
  const known = { ...state.diplomacy, pairs: { [key]: intel.pair }, compacts: intel.compacts,
    vassalages: intel.vassalage ? [intel.vassalage] : [] };
  return foreignActionAvailability(known, actor, target, action).ok;
}

export function realmForeignActionOptions(state: RealmState, from: number, to: number, actor: number, action: ForeignAction): number[] {
  if (!validParties(state, from, to) || ![from, to].includes(actor) || !FOREIGN_ACTIONS.includes(action)) return [];
  const prior = state.diplomacy.negotiation?.to === from && state.diplomacy.negotiation.from === to ? state.diplomacy.negotiation : undefined;
  return state.diplomacy.factionIds.filter((target) => target !== from && target !== to && live(state, target)
    && (knowsForeignAction(state, from, { kind: 'foreign-action', actor, target, action })
      || prior?.terms.some((term) => term.kind === 'foreign-action' && term.actor === actor && term.target === target && term.action === action))
    && foreignActionAvailability(state.diplomacy, actor, target, action).ok);
}

export function foreignActionMessage(reason: DiplomacyDecision['reason']): string {
  if (reason === 'war-protected') return 'An active peace treaty or truce protects the third realm.';
  if (reason === 'confirm-breach') return 'Confirm the breach of existing obligations before declaring war.';
  if (reason === 'already-ending') return 'Notice has already been given to end the treaty with the third realm.';
  if (reason === 'no-treaty') return 'The acting realm has no treaty of this kind with the third realm.';
  return foreignActionError;
}

export function foreignActionConflict(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, proposed = false): string | undefined {
  for (const term of terms) {
    if (term.kind !== 'foreign-action') continue;
    if (!live(state, term.target) || term.target === from || term.target === to) return foreignActionError;
    if (proposed && !realmForeignActionOptions(state, from, to, term.actor, term.action).includes(term.target)) {
      return term.actor === from ? foreignActionMessage(foreignActionAvailability(state.diplomacy, term.actor, term.target, term.action).reason)
        : foreignActionError;
    }
    const availability = foreignActionAvailability(state.diplomacy, term.actor, term.target, term.action);
    if (!availability.ok) return proposed && term.actor !== from ? foreignActionError : foreignActionMessage(availability.reason);
  }
}

export function knowsWar(state: RealmState, viewer: number, a: number, b: number): boolean {
  return viewer === a || viewer === b ? diplomaticStatus(state.diplomacy, a, b) === 'war'
    : realmDiplomaticIntel(state, viewer, a, b)?.pair.status === 'war';
}

function joinsWar(terms: RealmNegotiationTerms, actor: number, target: number): boolean {
  return terms.some((term) => term.kind === 'foreign-action' && term.action === 'declare-war' && term.actor === actor && term.target === target);
}

function canSupplyMilitaryAid(state: RealmState, actor: number): boolean {
  return state.armies.some((army) => army.faction === actor && realmArmyOnLand(army) && !army.siegeCityId
    && army.units.reduce((strength, unit) => strength + (landUnitCanFight(unit.kind) ? unit.strength : 0), 0) >= 60);
}

export function realmMilitaryAidOptions(state: RealmState, from: number, to: number, donor: number, terms: RealmNegotiationTerms = []): { enemy: number; cityId: string }[] {
  if (!validParties(state, from, to) || ![from, to].includes(donor) || donor === from && !canSupplyMilitaryAid(state, donor)) return [];
  const beneficiary = donor === from ? to : from;
  const intel = beneficiary === from ? undefined : realmCitiesIntel(state, from);
  const towns = state.cities.filter((city) => (intel ? intel[city.id]?.owner : city.owner) === beneficiary);
  return state.diplomacy.factionIds.filter(enemy => enemy !== from && enemy !== to && live(state, enemy)
    && (knowsWar(state, from, donor, enemy) || joinsWar(terms, donor, enemy))
    && (knowsWar(state, from, beneficiary, enemy) || joinsWar(terms, beneficiary, enemy)))
    .flatMap(enemy => towns.map(({ id }) => ({ enemy, cityId: id })));
}

export function militaryAidConflict(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, proposed = false): string | undefined {
  for (const term of terms) {
    if (term.kind !== 'military-aid') continue;
    if (diplomaticStatus(state.diplomacy, from, to) === 'war'
      && !terms.some((term) => term.kind === 'treaty' && (term.treaty === 'peace' || term.treaty === 'truce'))) return militaryAidError;
    if (!live(state, term.enemy) || state.cities.find(({ id }) => id === term.cityId)?.owner !== term.to
      || diplomaticStatus(state.diplomacy, term.from, term.enemy) !== 'war' && !joinsWar(terms, term.from, term.enemy)
      || diplomaticStatus(state.diplomacy, term.to, term.enemy) !== 'war' && !joinsWar(terms, term.to, term.enemy)) return militaryAidError;
    if (proposed && !realmMilitaryAidOptions(state, from, to, term.from, terms).some(({ enemy, cityId }) => enemy === term.enemy && cityId === term.cityId)
      && !state.diplomacy.negotiation?.terms.some((prior) => prior.kind === 'military-aid' && prior.from === term.from && prior.to === term.to
        && prior.enemy === term.enemy && prior.cityId === term.cityId)) return militaryAidError;
    if ((!proposed || term.from === from) && !canSupplyMilitaryAid(state, term.from)) return 'The realm has no troops available for this pledge.';
    if ((!proposed || term.from === from) && state.landAidPledges?.some((pledge) => pledge.donor === term.from && pledge.expiresRound >= state.round
      && (pledge.beneficiary !== term.to || pledge.enemy !== term.enemy || pledge.cityId !== term.cityId)))
      return 'The realm has already pledged its troops to another operation.';
  }
}

export function realmNegotiationQuote(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, intent: NegotiationIntent = 'offer'): RealmNegotiationQuote {
  const pressure = realmNegotiationPressure(state, from, to);
  if (!validParties(state, from, to)) return { ...failure('The other party is unavailable for negotiations.'), pressure };
  const pending = state.diplomacy.negotiation;
  const replying = pending?.to === from && pending.from === to;
  if (state.diplomacy.pending || pending && !replying) return { ...failure('The council is already considering another proposal.'), pressure };
  if (replying && pending.exchange >= MAX_NEGOTIATION_COUNTERS) return { ...failure('The counteroffer limit has been reached.'), pressure };
  const error = tractableTerms(from, to, terms, intent) ?? independenceConflict(state, from, to, terms, intent, pending)
    ?? foreignActionConflict(state, from, to, terms, true) ?? militaryAidConflict(state, from, to, terms, true) ?? resourceConflict(state, terms, from);
  if (error) return { ...failure(error), pressure };
  if (!replying && getDiplomaticPair(state.diplomacy, from, to)?.offeredRound === state.round && !terms.some((term) => term.kind === 'independence'))
    return { ...failure('These parties already negotiated this round.'), pressure };
  const warning = treatyConflict(state, from, to, terms);
  return { ok: true, pressure, ...(warning ? { warning } : {}) };
}
