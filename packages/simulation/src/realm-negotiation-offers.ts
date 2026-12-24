import { applyForeignAction, getDiplomaticPair, recordDiplomaticEvent, recordDiplomaticMemory } from './diplomacy';
import type {
  DiplomacyDecision, DiplomacyState, DiplomaticCompact, NegotiationIntent, NegotiationOffer, NegotiationTerm,
} from './diplomacy';
import { emptyProvinceStock } from './realm-development';
import { takeRealmHostage } from './realm-dynasty';
import { realmFaction } from './realm-land';
import type { RealmState } from './realm-model';
import { compactHasObligations, endCompact } from './realm-negotiation-compacts';
import {
  failure, foreignActionConflict, foreignActionMessage, independenceConflict, militaryAidConflict,
  realmNegotiationQuote, resourceConflict, termSignature, tractableTerms, treatyConflict, validParties,
} from './realm-negotiation-terms';
import type {
  Independence, NegotiationResponse, RealmNegotiationDecision, RealmNegotiationTerms, Tribute,
} from './realm-negotiation-terms';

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

export function transferTribute(state: RealmState, term: Tribute) {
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
