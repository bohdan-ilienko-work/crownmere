import { recordDiplomaticEvent, recordDiplomaticMemory } from './diplomacy';
import type { ProvinceCommodity } from './realm-development';
import { changeRealmHonor } from './realm-dynasty';
import { realmFaction } from './realm-land';
import type { RealmState } from './realm-model';
import { advanceRealmNegotiations, compactHasObligations, endCompact } from './realm-negotiation-compacts';
import { transferTribute } from './realm-negotiation-offers';
import { tributeBalance } from './realm-negotiation-terms';
import type { Tribute } from './realm-negotiation-terms';

export { realmNegotiationFood } from './realm-diplomatic-aid';
export type { DiplomaticCompact, NegotiationIntent, NegotiationOffer, NegotiationTerm } from './diplomacy';
export {
  MAX_NEGOTIATION_COUNTERS, MAX_NEGOTIATION_GOLD, MAX_NEGOTIATION_TERMS, MAX_NEGOTIATION_TURNS,
  realmForeignActionOptions, realmMilitaryAidOptions, realmNegotiationPressure, realmNegotiationQuote,
  tributeAmount,
} from './realm-negotiation-terms';
export type {
  NegotiationPressure, NegotiationResponse, RealmNegotiationDecision, RealmNegotiationQuote,
  RealmNegotiationTerms,
} from './realm-negotiation-terms';
export { proposeRealmNegotiation, respondRealmNegotiation } from './realm-negotiation-offers';
export { resolveRealmBotNegotiation, scoreRealmForeignAction, scoreRealmNegotiation } from './realm-negotiation-bot';
export { advanceRealmNegotiations } from './realm-negotiation-compacts';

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
