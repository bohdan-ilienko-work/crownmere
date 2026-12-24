import { atlas } from './atlas';
import type { Point } from './atlas';
import { landUnitCanFight } from './battle';
import {
  AGREEMENTS, FOREIGN_ACTIONS, applyForeignAction, diplomaticStatus, evaluateAgreement, foreignActionAvailability, getDiplomaticPair,
  recordDiplomaticEvent, recordDiplomaticMemory, relationship, treatyPartner, vassalageBetween, warAvailability,
} from './diplomacy';
import type { DiplomaticCompact, DiplomacyDecision, DiplomacyState, ForeignAction, NegotiationIntent, NegotiationOffer, NegotiationTerm } from './diplomacy';
import { emptyProvinceStock, provinceCommodities } from './realm-development';
import type { ProvinceCommodity } from './realm-development';
import { aidPaymentScore, priceRelease, realmAidNeeds, realmNegotiationFood } from './realm-diplomatic-aid';
export { realmNegotiationFood } from './realm-diplomatic-aid';
import { changeRealmHonor, quoteRealmHostage, realmRulerProfile, releaseRealmHostage, takeRealmHostage } from './realm-dynasty';
import { realmCitiesIntel } from './realm-intel';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { realmFaction } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmState } from './realm-model';
import { realmAgreementForecast } from './realm-turn';
import { scoreRealmIndependence } from './realm-ai-independence';

export type { DiplomaticCompact, NegotiationIntent, NegotiationOffer, NegotiationTerm } from './diplomacy';
export type RealmNegotiationTerms = readonly NegotiationTerm[];
export type NegotiationResponse = { kind: 'accept' | 'reject' } | { kind: 'counter'; terms: RealmNegotiationTerms; intent?: NegotiationIntent };
export type NegotiationPressure = 'unknown' | 'balanced' | 'ours' | 'theirs';
type Tribute = Extract<NegotiationTerm, { kind: 'tribute' }>;
type Independence = Extract<NegotiationTerm, { kind: 'independence' }>;
type ForeignTerm = Extract<NegotiationTerm, { kind: 'foreign-action' }>;
type MilitaryAidTerm = Extract<NegotiationTerm, { kind: 'military-aid' }>;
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
const provinces = new Map(atlas.provinces.map((province) => [province.id, province]));
const distance = ([ax, ay]: Point, [bx, by]: Point) => Math.hypot(ax - bx, ay - by);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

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

function failure(error: string): RealmNegotiationDecision { return { ok: false, error }; }

function live(state: RealmState, id: number): boolean {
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

function tractableTerms(from: number, to: number, terms: RealmNegotiationTerms, intent: NegotiationIntent): string | undefined {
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

function termSignature(terms: RealmNegotiationTerms): string {
  return terms.map((term) => JSON.stringify(term.kind === 'independence' ? [term.kind, term.vassal, term.suzerain]
    : term.kind === 'treaty' ? [term.kind, term.treaty, term.duration, term.grantor]
    : term.kind === 'tribute' ? [term.kind, term.from, term.to, term.gold, term.turns, term.resource ?? 'gold']
    : term.kind === 'foreign-action' ? [term.kind, term.actor, term.target, term.action]
    : term.kind === 'military-aid' ? [term.kind, term.from, term.to, term.enemy, term.cityId]
      : [term.kind, term.from, term.to, term.characterId, term.turns])).sort().join('|');
}

// A response can change the price or guarantees, never silently replace the release with a gift.
function independenceConflict(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, intent: NegotiationIntent, parent?: NegotiationOffer) {
  const term = terms.find((item) => item.kind === 'independence');
  if (!term) return parent?.terms.some((item) => item.kind === 'independence')
    ? 'Keep the independence clause in your counteroffer.' : undefined;
  const relation = vassalageBetween(state.diplomacy, from, to);
  if (state.tutorial || relation?.vassal !== term.vassal || relation.suzerain !== term.suzerain
    || relation.independenceSince !== undefined || diplomaticStatus(state.diplomacy, from, to) === 'war'
    || (intent === 'demand' && from !== term.vassal)) return independenceError;
}

function treatyConflict(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms): string | undefined {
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

function tributeBalance(state: RealmState, term: Tribute): number {
  const payer = realmFaction(state, term.from);
  return term.resource ? payer?.stock?.[term.resource] ?? 0 : payer?.gold ?? 0;
}

function resourceConflict(state: RealmState, terms: RealmNegotiationTerms, party?: number): string | undefined {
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

function validParties(state: RealmState, from: number, to: number): boolean {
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

function foreignActionMessage(reason: DiplomacyDecision['reason']): string {
  if (reason === 'war-protected') return 'An active peace treaty or truce protects the third realm.';
  if (reason === 'confirm-breach') return 'Confirm the breach of existing obligations before declaring war.';
  if (reason === 'already-ending') return 'Notice has already been given to end the treaty with the third realm.';
  if (reason === 'no-treaty') return 'The acting realm has no treaty of this kind with the third realm.';
  return foreignActionError;
}

function foreignActionConflict(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, proposed = false): string | undefined {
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

function knowsWar(state: RealmState, viewer: number, a: number, b: number): boolean {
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

function militaryAidConflict(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, proposed = false): string | undefined {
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

function openNegotiation(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, intent: NegotiationIntent, parent?: NegotiationOffer) {
  const event = parent ? 'package-counter' : intent === 'demand' ? 'package-demand' : 'package-offer';
  const subject = parent?.id ?? (terms.some((term) => term.kind === 'independence') ? 'independence' : undefined);
  const id = recordDiplomaticEvent(state.diplomacy, event, from, to, undefined, subject);
  state.diplomacy.negotiation = { id, from, to, terms: terms.map((term) => ({ ...term })), intent,
    exchange: parent ? parent.exchange + 1 : 0, openedRound: parent?.openedRound ?? state.round,
    ...(parent ? { counterOf: parent.id } : {}) };
  if (intent === 'demand') recordDiplomaticMemory(state.diplomacy, id, to, from, 'threat', -7, 5);
}

export function proposeRealmNegotiation(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, intent: NegotiationIntent = 'offer'): RealmNegotiationDecision {
  if (state.diplomacy.negotiation) return failure('The council is already considering another proposal.');
  const quote = realmNegotiationQuote(state, from, to, terms, intent);
  if (!quote.ok) return failure(quote.error!);
  getDiplomaticPair(state.diplomacy, from, to)!.offeredRound = state.round;
  openNegotiation(state, from, to, terms, intent);
  return { ok: true, outcome: 'proposed' };
}

function signTreaty(state: RealmState, compact: DiplomaticCompact, term: Extract<NegotiationTerm, { kind: 'treaty' }>) {
  const pair = getDiplomaticPair(state.diplomacy, ...compact.parties)!;
  const through = state.round + term.duration - 1;
  if (term.treaty === 'peace' || term.treaty === 'truce') {
    pair.status = term.treaty;
    if (term.treaty === 'truce') pair.truceThrough = through;
    else pair.warAllowedRound = through + 1;
  } else {
    pair.treaties.push({ kind: term.treaty, signedRound: state.round, terminatesAfter: through,
      compactId: compact.id, ...(term.grantor === undefined ? {} : { grantor: term.grantor }) });
  }
}

function transferTribute(state: RealmState, term: Tribute) {
  const payer = realmFaction(state, term.from)!;
  const recipient = realmFaction(state, term.to)!;
  if (term.resource) {
    (payer.stock ??= emptyProvinceStock())[term.resource] -= term.gold;
    (recipient.stock ??= emptyProvinceStock())[term.resource] += term.gold;
  } else {
    payer.gold -= term.gold;
    recipient.gold += term.gold;
  }
}

function ratify(state: RealmState, proposal: NegotiationOffer): RealmNegotiationDecision {
  const { from, to, terms } = proposal;
  const problem = tractableTerms(from, to, terms, proposal.intent) ?? independenceConflict(state, from, to, terms, proposal.intent)
    ?? treatyConflict(state, from, to, terms) ?? foreignActionConflict(state, from, to, terms)
    ?? militaryAidConflict(state, from, to, terms) ?? resourceConflict(state, terms);
  if (problem) return failure(problem);
  const foreign = terms.filter((term) => term.kind === 'foreign-action');
  // An alliance call can open when war is declared, so validate notices first.
  const orderedForeign = [...foreign.filter(({ action }) => action !== 'declare-war'), ...foreign.filter(({ action }) => action === 'declare-war')];
  let diplomacy: DiplomacyState | undefined;
  const foreignActions: DiplomacyDecision[] = [];
  if (orderedForeign.length) {
    diplomacy = structuredClone(state.diplomacy);
    delete diplomacy.negotiation;
    for (const term of orderedForeign) {
      const applied = applyForeignAction(diplomacy, term.actor, term.target, term.action);
      if (!applied.ok) return failure(foreignActionMessage(applied.reason));
      foreignActions.push(applied);
    }
  }
  const hostages = terms.filter((term) => term.kind === 'hostage');
  if (hostages.length) {
    const dynasties = structuredClone(state.dynasties);
    const draft = { ...state, dynasties };
    if (!hostages.every((term) => takeRealmHostage(draft, term.from, term.to, term.characterId, state.round + term.turns)))
      return failure('One of the dynastic transfer terms is unavailable.');
    state.dynasties = draft.dynasties;
  }
  if (diplomacy) state.diplomacy = diplomacy;
  const id = recordDiplomaticEvent(state.diplomacy, 'package-accepted', to, from, undefined, proposal.id);
  const compact: DiplomaticCompact = { id, parties: [from, to], signedRound: state.round, terms, tribute: [], status: 'active' };
  let peace: RealmNegotiationDecision['peace'];
  let independence: Independence | undefined;
  for (const [index, term] of terms.entries()) {
    if (term.kind === 'independence') {
      // Sovereignty changes once on ratification. Expiring or defaulted installments cannot undo it.
      independence = term;
      state.diplomacy.vassalages = state.diplomacy.vassalages!.filter(({ vassal }) => vassal !== term.vassal);
      recordDiplomaticEvent(state.diplomacy, 'independence-recognized', term.vassal, term.suzerain, undefined, id);
    } else if (term.kind === 'treaty') {
      signTreaty(state, compact, term);
      if (term.treaty === 'peace' || term.treaty === 'truce') peace = { from, to };
    } else if (term.kind === 'tribute') {
      transferTribute(state, term);
      if (term.turns > 1) compact.tribute.push({ index, remaining: term.turns - 1, nextTurn: realmFaction(state, term.from)!.turns + 1 });
      recordDiplomaticEvent(state.diplomacy, 'tribute-paid', term.from, term.to, undefined, id);
    } else if (term.kind === 'hostage') {
      (compact.hostages ??= []).push(index);
      recordDiplomaticEvent(state.diplomacy, 'hostage-delivered', term.from, term.to, undefined, id);
    } else if (term.kind === 'military-aid') {
      const pledges = (state.landAidPledges ??= []);
      const existing = pledges.find((pledge) => pledge.donor === term.from && pledge.beneficiary === term.to
        && pledge.enemy === term.enemy && pledge.cityId === term.cityId);
      if (existing) Object.assign(existing, { expiresRound: state.round + 4, compactId: id });
      else pledges.push({ donor: term.from, beneficiary: term.to, enemy: term.enemy, cityId: term.cityId, expiresRound: state.round + 4, compactId: id });
    }
  }
  (state.diplomacy.compacts ??= []).push(compact);
  delete state.diplomacy.negotiation;
  recordDiplomaticMemory(state.diplomacy, `${id}/${from}`, from, to, 'negotiation', peace ? 12 : 7, 6);
  recordDiplomaticMemory(state.diplomacy, `${id}/${to}`, to, from, 'negotiation', proposal.intent === 'demand' ? -4 : peace ? 12 : 7, 6);
  for (const term of hostages) recordDiplomaticMemory(state.diplomacy, `${id}/${term.characterId}`, term.to, term.from, 'hostage', 6, term.turns);
  if (!compactHasObligations(state, compact)) endCompact(state, compact, 'fulfilled');
  return { ok: true, outcome: 'accepted', ...(peace ? { peace } : {}), ...(independence ? { independence } : {}),
    ...(foreignActions.length ? { foreignActions } : {}) };
}

export function respondRealmNegotiation(state: RealmState, actor: number, id: string, response: NegotiationResponse): RealmNegotiationDecision {
  const proposal = state.diplomacy.negotiation;
  if (!proposal || proposal.id !== id || actor !== proposal.to || !validParties(state, proposal.from, actor))
    return failure('This proposal is no longer awaiting your answer.');
  if (response.kind === 'accept') return ratify(state, proposal);
  if (response.kind === 'counter') {
    const quote = realmNegotiationQuote(state, actor, proposal.from, response.terms, response.intent ?? 'offer');
    if (!quote.ok) return failure(quote.error!);
    if (termSignature(proposal.terms) === termSignature(response.terms) && proposal.intent === (response.intent ?? 'offer'))
      return failure('A counteroffer must change the terms.');
    openNegotiation(state, actor, proposal.from, response.terms, response.intent ?? 'offer', proposal);
    return { ok: true, outcome: 'countered' };
  }
  const event = recordDiplomaticEvent(state.diplomacy, 'package-rejected', actor, proposal.from, undefined, proposal.id);
  const release = proposal.terms.find((term) => term.kind === 'independence');
  const deniedRelease = release?.vassal === proposal.from;
  const penalty = deniedRelease ? (proposal.intent === 'demand' ? -10 : -6) : (proposal.intent === 'demand' ? -5 : -2);
  recordDiplomaticMemory(state.diplomacy, event, proposal.from, actor, 'refusal', penalty, 4, state.round, deniedRelease ? 'independence' : undefined);
  delete state.diplomacy.negotiation;
  return { ok: true, outcome: 'rejected' };
}

function termExpires(compact: DiplomaticCompact, term: Extract<NegotiationTerm, { kind: 'treaty' | 'hostage' }>): number {
  return compact.signedRound + (term.kind === 'treaty' ? term.duration : term.turns);
}

function compactHasObligations(state: RealmState, compact: DiplomaticCompact): boolean {
  return compact.tribute.some(({ remaining }) => remaining > 0) || Boolean(compact.hostages?.length)
    || compact.terms.some((term) => term.kind === 'treaty' && state.round < termExpires(compact, term))
    || !!state.landAidPledges?.some(({ compactId, expiresRound }) => compactId === compact.id && expiresRound >= state.round);
}

function releaseCustody(state: RealmState, compact: DiplomaticCompact, force: boolean) {
  if (!compact.hostages?.length) return;
  compact.hostages = compact.hostages.filter((index) => {
    const term = compact.terms[index];
    if (term?.kind !== 'hostage') return false;
    const member = state.dynasties?.find(({ factionId }) => factionId === term.from)?.members.find(({ id }) => id === term.characterId);
    const custody = member?.hostage;
    const expiry = termExpires(compact, term);
    if (!custody || custody.holder !== term.to || custody.sinceRound !== compact.signedRound || custody.releaseRound !== expiry) return false;
    if (!force && !member.death && state.round < expiry) return true;
    if (releaseRealmHostage(state, term.characterId, term.to) && !member.death)
      recordDiplomaticEvent(state.diplomacy, 'hostage-returned', term.to, term.from, undefined, compact.id);
    return false;
  });
}

function endCompact(state: RealmState, compact: DiplomaticCompact, status: Exclude<DiplomaticCompact['status'], 'active'>) {
  const [from, to] = compact.parties;
  const pair = getDiplomaticPair(state.diplomacy, from, to);
  if (pair) {
    pair.treaties = pair.treaties.filter(({ compactId }) => compactId !== compact.id);
    if (status !== 'fulfilled') for (const term of compact.terms) {
      if (term.kind !== 'treaty') continue;
      if (term.treaty === 'truce' && pair.status === 'truce' && pair.truceThrough === termExpires(compact, term) - 1) {
        pair.status = 'peace';
        delete pair.truceThrough;
      }
      if (term.treaty === 'peace' && pair.warAllowedRound === termExpires(compact, term)) delete pair.warAllowedRound;
    }
  }
  releaseCustody(state, compact, true);
  if (state.landAidPledges?.some(({ compactId }) => compactId === compact.id))
    state.landAidPledges = state.landAidPledges.filter(({ compactId }) => compactId !== compact.id);
  compact.status = status;
  compact.endedRound = state.round;
  recordDiplomaticEvent(state.diplomacy, `compact-${status}`, from, to, undefined, compact.id);
}

export function advanceRealmNegotiations(state: RealmState): void {
  if (state.landAidPledges) state.landAidPledges = state.landAidPledges.filter(({ donor, beneficiary, enemy, cityId, expiresRound }) =>
    expiresRound >= state.round && live(state, donor) && live(state, beneficiary) && live(state, enemy)
    && state.cities.some(({ id, owner }) => id === cityId && owner === beneficiary)
    && diplomaticStatus(state.diplomacy, donor, enemy) === 'war' && diplomaticStatus(state.diplomacy, beneficiary, enemy) === 'war'
    && diplomaticStatus(state.diplomacy, donor, beneficiary) !== 'war');
  const pending = state.diplomacy.negotiation;
  if (pending && (!validParties(state, pending.from, pending.to) || state.round > pending.openedRound)) {
    recordDiplomaticEvent(state.diplomacy, 'package-expired', pending.from, pending.to, undefined, pending.id);
    delete state.diplomacy.negotiation;
  }
  for (const compact of state.diplomacy.compacts ?? []) {
    if (compact.status !== 'active') continue;
    const [from, to] = compact.parties;
    if (!validParties(state, from, to) || diplomaticStatus(state.diplomacy, from, to) === 'war') {
      endCompact(state, compact, 'dissolved');
      continue;
    }
    if (compact.termination && compact.termination.effectiveRound <= state.round) {
      endCompact(state, compact, 'breached');
      continue;
    }
    releaseCustody(state, compact, false);
    if (!compactHasObligations(state, compact)) endCompact(state, compact, 'fulfilled');
  }
}

export interface TributeSettlement {
  compactId: string;
  from: number;
  to: number;
  gold: number;
  resource?: ProvinceCommodity;
  paid: boolean;
}

export function payRealmTributes(state: RealmState, payer: number): TributeSettlement[] {
  const treasury = realmFaction(state, payer);
  if (!treasury || treasury.eliminated) return [];
  advanceRealmNegotiations(state);
  const settled: TributeSettlement[] = [];
  for (const compact of state.diplomacy.compacts ?? []) {
    if (compact.status !== 'active') continue;
    const due = compact.tribute.flatMap((schedule) => {
      const term = compact.terms[schedule.index];
      return term?.kind === 'tribute' && term.from === payer && schedule.remaining > 0 && treasury.turns >= schedule.nextTurn ? [{ term, schedule }] : [];
    });
    const payment = ({ from, to, gold, resource }: Tribute, paid: boolean): TributeSettlement =>
      ({ compactId: compact.id, from, to, gold, ...(resource ? { resource } : {}), paid });
    const unpaid = due.find(({ term }) => tributeBalance(state, term) < term.gold)?.term;
    if (unpaid) {
      settled.push(payment(unpaid, false));
      const event = recordDiplomaticEvent(state.diplomacy, 'tribute-default', unpaid.from, unpaid.to, undefined, compact.id);
      recordDiplomaticMemory(state.diplomacy, event, unpaid.to, unpaid.from, 'default', -26, 8);
      changeRealmHonor(state, unpaid.from, -8, 'Treaty payment missed');
      endCompact(state, compact, 'breached');
      continue;
    }
    for (const { schedule, term } of due) {
      transferTribute(state, term);
      settled.push(payment(term, true));
      schedule.remaining--;
      schedule.nextTurn = treasury.turns + 1;
      recordDiplomaticEvent(state.diplomacy, 'tribute-paid', term.from, term.to, undefined, compact.id);
      if (!schedule.remaining) changeRealmHonor(state, term.from, 2, 'Tribute paid in full');
    }
    if (compact.status === 'active' && !compactHasObligations(state, compact)) endCompact(state, compact, 'fulfilled');
  }
  return settled;
}

export function scoreRealmForeignAction(state: RealmState, actor: number, other: number, term: ForeignTerm): number {
  const { action, target } = term;
  const attitude = relationship(state.diplomacy, actor, target);
  const trust = relationship(state.diplomacy, actor, other);
  const opinion = clamp(attitude / 3, -18, 18);
  const ownEnemy = diplomaticStatus(state.diplomacy, actor, target) === 'war';
  if (term.actor !== actor) {
    const trouble = ownEnemy ? 22 : attitude < -20 ? 10 : -9;
    if (action === 'declare-war') return trouble + 11 + clamp(trust / 8, -8, 8);
    if (action === 'break-alliance') return trouble + 6;
    return trouble * 0.65 + (action === 'revoke-passage' ? 4 : 0);
  }
  const otherFightsTarget = knowsWar(state, actor, other, target);
  const sharedEnemy = state.diplomacy.factionIds.some(enemy => ![actor, target].includes(enemy)
    && diplomaticStatus(state.diplomacy, actor, enemy) === 'war' && knowsWar(state, actor, target, enemy));
  if (action === 'declare-war') {
    const activeWars = state.diplomacy.factionIds.filter(enemy => diplomaticStatus(state.diplomacy, actor, enemy) === 'war').length;
    const pressure = realmNegotiationPressure(state, actor, target);
    const treasury = realmFaction(state, actor)?.gold ?? 0;
    return -40 - opinion - activeWars * 7 - (treasury < 90 ? 10 : 0)
      + (pressure === 'ours' ? 12 : pressure === 'theirs' ? -14 : 0) + (otherFightsTarget ? 13 : 0);
  }
  if (action === 'break-alliance') return -32 - opinion - (sharedEnemy ? 22 : 0) + (otherFightsTarget && trust >= 18 ? 9 : 0);
  if (action === 'end-trade') return -16 - opinion * 0.75 + (otherFightsTarget ? 4 : 0);
  const suspiciousGuests = (state.seen[actor] ?? []).some(record => record.visible && record.kind === 'army' && record.owner === target
    && state.cities.some(city => city.owner === actor && distance(provinces.get(city.id)!.gate, record.position) < 20));
  return -11 - opinion * 0.8 + (suspiciousGuests ? 12 : 0);
}

function militaryAidScore(state: RealmState, actor: number, other: number, term: MilitaryAidTerm): number {
  const trust = relationship(state.diplomacy, actor, other);
  const ownTownBesieged = (faction: number) => state.cities.some(city => city.owner === faction && city.siegeArmyId);
  if (term.to === actor) {
    const city = state.cities.find(({ id }) => id === term.cityId);
    const nearThreat = city && (state.seen[actor] ?? []).some(({ visible, owner, position }) =>
      visible && owner === term.enemy && distance(position, provinces.get(city.id)!.gate) <= 35);
    return 17 + (city?.siegeArmyId ? 21 : nearThreat ? 11 : 0) + clamp(trust / 6, -8, 8);
  }
  const sharedWar = diplomaticStatus(state.diplomacy, actor, term.enemy) === 'war';
  return -26 + (sharedWar ? 10 : -8) - (ownTownBesieged(actor) ? 19 : 0) + clamp(trust / 4, -12, 12);
}

export function scoreRealmNegotiation(state: RealmState, actor: number, other: number, terms: RealmNegotiationTerms, intent: NegotiationIntent = 'offer'): number {
  const pressure = realmNegotiationPressure(state, actor, other);
  const profile = realmRulerProfile(state, actor);
  const honor = clamp(profile?.honor ?? 50, 0, 100);
  const trust = relationship(state.diplomacy, actor, other);
  let needs: ReturnType<typeof realmAidNeeds> | undefined;
  const release = terms.find((term) => term.kind === 'independence');
  let score = 5 + clamp(trust / 4, -25, 25);
  for (const term of terms) {
    if (term.kind === 'independence') {
      score += scoreRealmIndependence(state, actor, other, pressure);
    } else if (term.kind === 'tribute') {
      needs ??= realmAidNeeds(state, actor);
      const value = aidPaymentScore(needs, term, term.to === actor, !!release);
      score += term.to === actor ? value : -value;
      if (term.resource && actor === term.from && term.gold > needs.surplus[term.resource] && release) score -= 20;
      if (release && actor === term.from && !term.resource) {
        const treasury = realmFaction(state, actor)!.gold;
        if (treasury - term.gold < needs.goldReserve) score -= 20;
        if (term.gold * term.turns > treasury) score -= 15;
      }
    } else if (term.kind === 'hostage') {
      score += term.from === actor ? -(22 + honor * 0.13 + term.turns * 2) : 14 + term.turns;
    } else if (term.kind === 'foreign-action') {
      score += scoreRealmForeignAction(state, actor, other, term);
    } else if (term.kind === 'military-aid') {
      score += militaryAidScore(state, actor, other, term);
    } else {
      const forecast = realmAgreementForecast(state, actor, other, term.treaty);
      const { interest, leaderPenalty } = evaluateAgreement(state.diplomacy, actor, other, term.treaty, forecast);
      if (term.treaty === 'passage' && term.grantor !== undefined) score += term.grantor === actor ? -10 - term.duration : Math.max(12, interest);
      else score += interest + leaderPenalty / 2;
      if (term.treaty === 'peace' || term.treaty === 'truce') score += pressure === 'theirs' ? 18 : pressure === 'ours' ? -8 : 0;
      if (release?.suzerain === actor) {
        if (term.treaty === 'alliance' && trust >= 10) score += Math.min(10, term.duration * 2);
        if (term.treaty === 'nonaggression') score += Math.min(6, term.duration * 1.5);
      }
    }
  }
  if (profile?.temperament === 'friendly') score += 5;
  if (profile?.temperament === 'honorable' && intent === 'offer') score += (honor - 50) / 10;
  if (profile?.temperament === 'deceitful' && terms.some((term) => term.kind === 'tribute' && term.to === actor)) score += 4;
  if (intent === 'demand') {
    const defiance = (profile?.temperament === 'hotheaded' ? 13 : 0) + honor / 10;
    score += (pressure === 'theirs' ? 33 : pressure === 'ours' ? -18 : pressure === 'balanced' ? -8 : -12) - defiance;
    if (pressure === 'theirs' && terms.some((term) => term.kind === 'foreign-action' || term.kind === 'military-aid')
      && !warAvailability(state.diplomacy, other, actor).ok) score -= 15;
  }
  return score;
}

function counterPackages(state: RealmState, proposal: NegotiationOffer): RealmNegotiationTerms[] {
  const actor = proposal.to;
  const other = proposal.from;
  const status = diplomaticStatus(state.diplomacy, actor, other);
  const treasury = realmFaction(state, actor)?.gold ?? 0;
  const needs = realmAidNeeds(state, actor);
  const pressure = realmNegotiationPressure(state, actor, other);
  const paying = Math.max(0, Math.min(pressure === 'theirs' ? 24 : 12, Math.floor(treasury * 0.25)));
  const peace: NegotiationTerm = { kind: 'treaty', treaty: 'peace', duration: 2 };
  const clean: NegotiationTerm[] = [];
  for (const term of proposal.terms) {
    if (term.kind === 'independence') {
      clean.push(term);
    } else if (term.kind === 'tribute') {
      const available = term.resource ? Math.min(pressure === 'theirs' ? 10 : 6, needs.surplus[term.resource]) : paying;
      if (term.from === actor && available === 0) continue;
      clean.push({ ...term, gold: term.from === actor ? Math.min(available, Math.max(1, Math.floor(term.gold / 2))) : term.gold,
        turns: Math.min(term.turns, 2) });
    } else if (term.kind === 'hostage') {
      // Withdraw a family claim from a counter if its member cannot be offered or the bot would have to part with them.
      if (term.from !== actor && !quoteRealmHostage(state, term.from, term.to, term.characterId)) clean.push({ ...term, turns: Math.min(term.turns, 2) });
    } else if (term.kind === 'foreign-action' || term.kind === 'military-aid') {
      clean.push(term);
    } else {
      const shortened = { ...term, duration: Math.min(term.duration, 3) };
      const needsPeace = status === 'war' && term.treaty !== 'peace' && term.treaty !== 'truce';
      if (!treatyConflict(state, actor, other, needsPeace ? [peace, shortened] : [shortened])) clean.push(shortened);
    }
  }
  if (status === 'war' && !clean.some((term) => term.kind === 'treaty' && (term.treaty === 'peace' || term.treaty === 'truce')))
    clean.unshift({ kind: 'treaty', treaty: 'truce', duration: 2 });
  const withoutCost = clean.filter((term) => term.kind !== 'tribute' || term.from !== actor);
  if (clean.some((term) => term.kind === 'foreign-action' || term.kind === 'military-aid')) {
    const guarantees = withoutCost.filter((term) => term.kind !== 'tribute');
    const missing = 10 - scoreRealmNegotiation(state, actor, other, guarantees);
    const price = missing > 0 && missing <= 58 ? priceRelease(needs, other, actor, missing) : [];
    return [clean, withoutCost, [...guarantees, ...price]];
  }
  const release = clean.find((term) => term.kind === 'independence');
  if (release) {
    // Keep the original guarantees when possible. Price the missing value, never peek at the other treasury.
    const guarantees = withoutCost.filter((term) => term.kind !== 'tribute');
    const offers: RealmNegotiationTerms[] = [clean];
    if (actor === release.suzerain) {
      for (const base of [guarantees, [release]]) {
        const deficit = 10 - scoreRealmNegotiation(state, actor, other, base);
        if (deficit <= 0) offers.push(base);
        else if (deficit <= 42) offers.push([...base, ...priceRelease(needs, other, actor, deficit)]);
      }
    } else {
      const gold = Math.min(Math.floor(treasury / 3), Math.max(0, treasury - 50));
      if (gold) offers.push([...guarantees, { kind: 'tribute', from: actor, to: other, gold, turns: 1 }]);
      offers.push(withoutCost);
    }
    return offers;
  }
  const truce = clean.some((term) => term.kind === 'treaty' && term.treaty === 'truce');
  const concession = withoutCost.filter((term) => term.kind === 'hostage' || term.kind === 'treaty'
    && (!truce || term.treaty === 'truce' || term.treaty === 'passage' || term.treaty === 'nonaggression'));
  const requested: Tribute = needs.deficit.food ? { kind: 'tribute', from: other, to: actor, gold: 8, turns: 2, resource: 'food' }
    : { kind: 'tribute', from: other, to: actor, gold: 24, turns: 2 };
  return [clean, withoutCost, [...concession, requested],
    [{ kind: 'treaty', treaty: status === 'war' ? 'truce' : 'nonaggression', duration: 2 }]];
}

function withinBotAidReserve(state: RealmState, actor: number, terms: RealmNegotiationTerms, intent: NegotiationIntent): boolean {
  if (intent !== 'offer' || terms.some(term => term.kind !== 'tribute' && (term.kind !== 'treaty' || term.treaty !== 'trade'))) return true;
  const outgoing = terms.filter((term): term is Tribute => term.kind === 'tribute' && term.from === actor);
  if (!outgoing.length) return true;
  const reserve = realmAidNeeds(state, actor);
  const gold = realmFaction(state, actor)!.gold - reserve.goldReserve;
  return outgoing.every(term => term.gold <= (term.resource ? reserve.surplus[term.resource] : gold));
}

export function resolveRealmBotNegotiation(state: RealmState, actor: number): RealmNegotiationDecision {
  const proposal = state.diplomacy.negotiation;
  if (!proposal || proposal.to !== actor || actor === state.player) return failure('This participant cannot decide for another.');
  const { from, terms, intent } = proposal;
  if (withinBotAidReserve(state, actor, terms, intent) && scoreRealmNegotiation(state, actor, from, terms, intent) >= 10) {
    const result = respondRealmNegotiation(state, actor, proposal.id, { kind: 'accept' });
    if (result.ok) return result;
  }
  if (proposal.exchange < MAX_NEGOTIATION_COUNTERS) {
    for (const alternative of counterPackages(state, proposal)) {
      if (termSignature(terms) === termSignature(alternative) || tractableTerms(actor, from, alternative, 'offer')
        || treatyConflict(state, actor, from, alternative) || resourceConflict(state, alternative, actor)
        || foreignActionConflict(state, actor, from, alternative, true) || militaryAidConflict(state, actor, from, alternative, true)
        || !withinBotAidReserve(state, actor, alternative, 'offer')
        || scoreRealmNegotiation(state, actor, from, alternative, 'offer') < 10) continue;
      return respondRealmNegotiation(state, actor, proposal.id, { kind: 'counter', terms: alternative });
    }
  }
  return respondRealmNegotiation(state, actor, proposal.id, { kind: 'reject' });
}
