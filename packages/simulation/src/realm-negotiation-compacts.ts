import { diplomaticStatus, getDiplomaticPair, recordDiplomaticEvent } from './diplomacy';
import type { DiplomaticCompact, NegotiationTerm } from './diplomacy';
import { releaseRealmHostage } from './realm-dynasty';
import type { RealmState } from './realm-model';
import { live, validParties } from './realm-negotiation-terms';

function termExpires(compact: DiplomaticCompact, term: Extract<NegotiationTerm, { kind: 'treaty' | 'hostage' }>): number {
  return compact.signedRound + (term.kind === 'treaty' ? term.duration : term.turns);
}

export function compactHasObligations(state: RealmState, compact: DiplomaticCompact): boolean {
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

export function endCompact(state: RealmState, compact: DiplomaticCompact, status: Exclude<DiplomaticCompact['status'], 'active'>) {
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
