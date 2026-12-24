import {
  answerAllianceCall, diplomaticStatus, hasActiveCompact, respondToAgreement, respondVassalage,
} from './diplomacy';
import type { DiplomacyDecision } from './diplomacy';
import { clearInvalidBlockades } from './naval';
import { acceptRealmBotAgreement, acceptRealmBotAllianceCall, acceptRealmBotVassalage } from './realm-ai-council';
import { realmWarHeadline } from './realm-chronicle';
import { changeRealmHonor } from './realm-dynasty';
import { realmFactionIdentity } from './realm-faction-identity';
import { atWar } from './realm-land';
import type { RealmState } from './realm-model';
import { advanceRealmNegotiations, resolveRealmBotNegotiation } from './realm-negotiation';
import type { RealmNegotiationDecision } from './realm-negotiation';
import { clearRealmSiege, evictRealmGuests, noteRealm, realmPorts } from './realm-turn';

export function realmDiplomacyActor(state: RealmState): number | undefined {
  if (state.diplomacy.negotiation) return state.diplomacy.negotiation.to;
  const pending = state.diplomacy.pending;
  if (pending?.kind === 'offer' || pending?.kind === 'vassalage') return pending.to;
  if (pending?.kind === 'call') return pending.stage === 'invite' ? pending.defender : pending.ally;
}

function peaceCleanup(state: RealmState) {
  for (const army of state.armies) {
    const city = state.cities.find(({ id }) => id === army.siegeCityId);
    if (city && !atWar(state, army.faction, city.owner)) clearRealmSiege(state, army);
  }
  state.blockades = clearInvalidBlockades(state.blockades, realmPorts(state), state.fleets, (a, b) => atWar(state, a, b));
  evictRealmGuests(state);
}

export const councilFactionName = (id: number) => realmFactionIdentity(id)?.name ?? String(id);

export function finishWarDeclaration(state: RealmState, war: NonNullable<DiplomacyDecision['war']>, cause?: 'ultimatum' | 'alliance' | 'independence' | 'negotiation') {
  const betrayed = war.breachedPeace || war.broken.length > 0 || hasActiveCompact(state.diplomacy, war.from, war.to);
  if (betrayed) changeRealmHonor(state, war.from, -12, 'Broken obligation');
  advanceRealmNegotiations(state);
  evictRealmGuests(state, cause === 'ultimatum' ? undefined : war);
  const reason = cause === 'ultimatum' ? 'The province\'s ruler declared war after the troops refused to withdraw.'
    : cause === 'alliance' ? 'The realm entered the war in response to its ally\'s call.'
    : cause === 'independence' ? 'The vassal began a war of independence.' : cause === 'negotiation' ? 'The realm joined the war under a negotiated agreement.' : undefined;
  const details = [reason, betrayed ? 'The declaration of war violated existing commitments.' : undefined].filter(Boolean).join('\n');
  noteRealm(state, 'diplomacy', realmWarHeadline(war.from, war.to), war.from, state.diplomacy.factionIds, details);
}

export function announceAlliance(state: RealmState, from: number, to: number) {
  noteRealm(state, 'diplomacy', `${councilFactionName(from)} and ${councilFactionName(to)} formed an alliance.`, from, state.diplomacy.factionIds);
}

export function finishPeace(state: RealmState, peace: NonNullable<DiplomacyDecision['peace']>) {
  peaceCleanup(state);
  const { from, to } = peace;
  const treaty = diplomaticStatus(state.diplomacy, from, to) === 'truce' ? 'a truce' : 'a peace treaty';
  noteRealm(state, 'diplomacy', `${councilFactionName(from)} and ${councilFactionName(to)} agreed to ${treaty}.`, from, state.diplomacy.factionIds);
}

export function announceTermination(state: RealmState, result: DiplomacyDecision) {
  const termination = result.termination;
  if (!termination) return;
  const { from, to, treaty, effectiveRound, compactId } = termination;
  const immediate = effectiveRound <= state.round;
  if (immediate) {
    changeRealmHonor(state, from, -10, 'Refusal to aid an ally');
    advanceRealmNegotiations(state);
    evictRealmGuests(state);
  } else if (compactId) changeRealmHonor(state, from, -5, 'Early treaty termination');
  const audience = treaty === 'alliance' ? state.diplomacy.factionIds : [from, to];
  const topic = treaty === 'alliance' ? 'alliance' : 'treaty';
  const first = councilFactionName(from);
  const second = councilFactionName(to);
  noteRealm(state, 'diplomacy', immediate
    ? `${first} and ${second} · ${topic} ended.`
    : `${first} and ${second} · ${topic} ends in round ${effectiveRound}.`, from, audience);
}

export function noteNegotiation(state: RealmState, result: RealmNegotiationDecision, parties: readonly [number, number]) {
  if (result.peace) finishPeace(state, result.peace);
  if (result.independence) {
    const { vassal } = result.independence;
    evictRealmGuests(state);
    noteRealm(state, 'diplomacy', `The ${councilFactionName(vassal)} gained independence.`, vassal, state.diplomacy.factionIds);
  }
  if (result.outcome === 'accepted' && state.diplomacy.compacts?.at(-1)?.terms.some((term) => term.kind === 'treaty' && term.treaty === 'alliance')) {
    announceAlliance(state, ...parties);
  }
  for (const decision of result.foreignActions ?? []) {
    if (decision.war) finishWarDeclaration(state, decision.war, 'negotiation');
    announceTermination(state, decision);
  }
  const message = result.outcome === 'accepted' ? 'The council accepted the terms.'
    : result.outcome === 'rejected' ? 'The council rejected the terms.'
      : result.outcome === 'countered' ? 'The council made a counteroffer.' : undefined;
  if (message) noteRealm(state, 'diplomacy', message, parties[1], [...parties]);
}

export function resolveBotsInCouncil(state: RealmState): void {
  for (let i = 0; i < 8; i++) {
    const pending = state.diplomacy.pending;
    const actor = realmDiplomacyActor(state);
    if (!actor || actor === state.player) break;
    const negotiation = state.diplomacy.negotiation;
    if (negotiation) {
      const decision = resolveRealmBotNegotiation(state, actor);
      if (!decision.ok) break;
      noteNegotiation(state, decision, [negotiation.from, negotiation.to]);
      continue;
    }
    if (!pending) break;
    if (pending.kind === 'offer') {
      const accept = acceptRealmBotAgreement(state, actor, pending.from, pending.treaty);
      const decision = respondToAgreement(state.diplomacy, actor, pending.id, accept);
      if (decision.peace) finishPeace(state, decision.peace);
      if (accept && decision.ok && pending.treaty === 'alliance') announceAlliance(state, pending.from, actor);
    } else if (pending.kind === 'vassalage') {
      const accept = acceptRealmBotVassalage(state, pending);
      const decision = respondVassalage(state.diplomacy, actor, pending.id, accept);
      noteVassalageResponse(state, pending, accept && decision.ok);
    } else {
      const accept = pending.stage === 'invite' || acceptRealmBotAllianceCall(state, pending.ally, pending.defender, pending.aggressor);
      const decision = answerAllianceCall(state.diplomacy, actor, pending.id, accept, accept);
      if (decision.war) finishWarDeclaration(state, decision.war, 'alliance');
      announceTermination(state, decision);
    }
  }
  state.phase = realmDiplomacyActor(state) ? 'interruption' : 'orders';
}

export function noteVassalageResponse(state: RealmState, offer: { suzerain: number; vassal: number }, accepted: boolean) {
  const { suzerain, vassal } = offer;
  const message = accepted ? `The ${councilFactionName(vassal)} recognized the ${councilFactionName(suzerain)} as their suzerain.`
    : 'The Council rejected the vassalage proposal.';
  noteRealm(state, 'diplomacy', message, vassal, accepted ? state.diplomacy.factionIds : [suzerain, vassal]);
}
