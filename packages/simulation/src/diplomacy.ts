export type DiplomaticStatus = 'peace' | 'war' | 'truce'
export type PeaceTreaty = 'trade' | 'nonaggression' | 'passage' | 'alliance'
export type Agreement = PeaceTreaty | 'peace' | 'truce'

export const AGREEMENTS: readonly Agreement[] = ['trade', 'nonaggression', 'passage', 'alliance', 'peace', 'truce']

export interface Treaty {
  kind: PeaceTreaty
  signedRound: number
  terminatesAfter?: number
  grantor?: number
  compactId?: string
  noticeBy?: number
}

export interface DiplomaticPair {
  parties: readonly [number, number]
  status: DiplomaticStatus
  treaties: Treaty[]
  offeredRound?: number
  truceThrough?: number
  warAllowedRound?: number
}

export type MemoryKind = 'trade' | 'peace' | 'declaration' | 'broken-agreement' | 'reputation' | 'capture' | 'blockade' | 'help' | 'refusal'
  | 'negotiation' | 'threat' | 'default' | 'hostage' | 'history' | 'trade-interception'
export interface DiplomaticMemory {
  id: string
  from: number
  to: number
  kind: MemoryKind
  amount: number
  round: number
  through: number
  subject?: string
}

export type DiplomacyPending =
  | { kind: 'offer'; id: string; from: number; to: number; treaty: Agreement }
  | { kind: 'vassalage'; id: string; from: number; to: number; suzerain: number; vassal: number }
  | { kind: 'call'; id: string; aggressor: number; defender: number; ally: number; stage: 'invite' | 'answer' }

export interface RealmVassalage {
  suzerain: number
  vassal: number
  sinceRound: number
  /** Legacy campaigns kept a vassal on the rolls until the first peace. */
  independenceSince?: number
  tradeLevy?: import('./realm-trade-routes').RealmVassalTradeRate
}

export type NegotiationIntent = 'offer' | 'demand'

export const FOREIGN_ACTIONS = ['declare-war', 'end-trade', 'revoke-passage', 'break-alliance'] as const
export type ForeignAction = typeof FOREIGN_ACTIONS[number]

export type NegotiationTerm =
  | { kind: 'independence'; vassal: number; suzerain: number }
  | { kind: 'treaty'; treaty: Agreement; duration: number; grantor?: number }
  | { kind: 'tribute'; from: number; to: number; gold: number; turns: number; resource?: import('./realm-development').ProvinceCommodity }
  | { kind: 'hostage'; from: number; to: number; characterId: string; turns: number }
  | { kind: 'foreign-action'; actor: number; target: number; action: ForeignAction }
  | { kind: 'military-aid'; from: number; to: number; enemy: number; cityId: string }

export interface NegotiationOffer {
  id: string
  from: number
  to: number
  terms: NegotiationTerm[]
  intent: NegotiationIntent
  exchange: number
  openedRound: number
  counterOf?: string
}

export interface DiplomaticCompact {
  id: string
  parties: readonly [number, number]
  signedRound: number
  terms: NegotiationTerm[]
  tribute: { index: number; remaining: number; nextTurn: number }[]
  hostages?: number[]
  status: 'active' | 'fulfilled' | 'breached' | 'dissolved'
  endedRound?: number
  termination?: { by: number; effectiveRound: number }
}

export interface DiplomacyState {
  round: number
  factionIds: number[]
  pairs: Record<string, DiplomaticPair>
  pending: DiplomacyPending | null
  vassalages?: RealmVassalage[]
  negotiation?: NegotiationOffer
  compacts?: DiplomaticCompact[]
  memories: DiplomaticMemory[]
  recorded: Record<string, true>
  history: { id: string; round: number; kind: string; from: number; to: number; treaty?: Agreement; subject?: string }[]
  sequence: number
}

export interface DiplomacyDecision {
  ok: boolean
  reason?: 'invalid-party' | 'pending' | 'already-offered' | 'wrong-status' | 'already-active' | 'partner-taken'
    | 'too-few-factions' | 'stale-request' | 'war-protected' | 'confirm-breach' | 'no-treaty' | 'already-ending'
    | 'vassalage' | 'vassal-cycle'
  war?: { from: number; to: number; broken: PeaceTreaty[]; breachedPeace?: true }
  peace?: { from: number; to: number }
  alliance?: 'available' | 'already-at-war' | 'war-protected'
  termination?: { from: number; to: number; treaty: PeaceTreaty; effectiveRound: number; compactId?: string }
}

const denied = (reason: NonNullable<DiplomacyDecision['reason']>): DiplomacyDecision => ({ ok: false, reason })
const pairKey = (a: number, b: number) => a < b ? `${a}/${b}` : `${b}/${a}`

export function createDiplomacy(activeFactionIds: readonly number[]): DiplomacyState {
  const factionIds = [...new Set(activeFactionIds)].filter((id) => id > 0).sort((a, b) => a - b)
  const pairs: DiplomacyState['pairs'] = {}
  for (const [index, a] of factionIds.entries()) {
    for (const b of factionIds.slice(index + 1)) pairs[pairKey(a, b)] = { parties: [a, b], status: 'peace', treaties: [] }
  }
  return { round: 1, factionIds, pairs, pending: null, memories: [], recorded: {}, history: [], sequence: 0 }
}

export function getDiplomaticPair(state: DiplomacyState, a: number, b: number): DiplomaticPair | undefined {
  return state.pairs[pairKey(a, b)]
}

function livePair(state: DiplomacyState, a: number, b: number) {
  return state.factionIds.includes(a) && state.factionIds.includes(b) ? getDiplomaticPair(state, a, b) : undefined
}

export function diplomaticStatus(state: DiplomacyState, a: number, b: number): DiplomaticStatus {
  return getDiplomaticPair(state, a, b)?.status ?? 'peace'
}

export function vassalageBetween(state: DiplomacyState, a: number, b: number): RealmVassalage | undefined {
  if (!livePair(state, a, b)) return
  return state.vassalages?.find(({ suzerain, vassal }) => suzerain === a && vassal === b || suzerain === b && vassal === a)
}

export function vassalageAvailability(state: DiplomacyState, suzerain: number, vassal: number): DiplomacyDecision {
  const pair = livePair(state, suzerain, vassal)
  if (!pair) return denied('invalid-party')
  if (state.pending || state.negotiation) return denied('pending')
  if (pair.offeredRound === state.round) return denied('already-offered')
  if (pair.status !== 'peace') return denied('wrong-status')
  if (state.vassalages?.some((relation) => relation.vassal === vassal)) return denied('vassalage')
  const visited = new Set<number>([vassal])
  let step: number | undefined = suzerain
  while (step !== undefined) {
    if (visited.has(step)) return denied('vassal-cycle')
    visited.add(step)
    step = state.vassalages?.find((relation) => relation.vassal === step)?.suzerain
  }
  return { ok: true }
}

export function proposeVassalage(state: DiplomacyState, from: number, to: number, role: 'suzerain' | 'vassal'): DiplomacyDecision {
  const [suzerain, vassal] = role === 'suzerain' ? [from, to] : [to, from]
  const available = vassalageAvailability(state, suzerain, vassal)
  if (!available.ok) return available
  const id = record(state, 'vassalage-offer', from, to)
  state.pending = { kind: 'vassalage', id, from, to, suzerain, vassal }
  return { ok: true }
}

export function respondVassalage(state: DiplomacyState, actor: number, id: string, accept: boolean): DiplomacyDecision {
  const pending = state.pending
  if (pending?.kind !== 'vassalage' || pending.to !== actor || pending.id !== id) return denied('stale-request')
  const { from, to, suzerain, vassal } = pending
  state.pending = null
  const available = vassalageAvailability(state, suzerain, vassal)
  const pair = getDiplomaticPair(state, from, to)
  if (pair) pair.offeredRound = state.round
  if (!accept || !available.ok) {
    record(state, 'vassalage-declined', to, from)
    return accept ? available : { ok: true }
  }
  (state.vassalages ??= []).push({ suzerain, vassal, sinceRound: state.round })
  record(state, 'vassalage', suzerain, vassal)
  return { ok: true }
}

export function releaseVassalage(state: DiplomacyState, suzerain: number, vassal: number): DiplomacyDecision {
  const relation = vassalageBetween(state, suzerain, vassal)
  if (relation?.suzerain !== suzerain) return denied('vassalage')
  if (relation.independenceSince !== undefined) return denied('wrong-status')
  state.vassalages = state.vassalages!.filter((item) => item !== relation)
  const id = record(state, 'vassalage-released', suzerain, vassal)
  memory(state, id, vassal, suzerain, 'help', 14, 8)
  return { ok: true }
}

export function clearLegacyIndependenceWars(state: DiplomacyState) {
  if (state.vassalages?.some(({ independenceSince }) => independenceSince !== undefined))
    state.vassalages = state.vassalages.filter(({ independenceSince }) => independenceSince === undefined)
}

export function canEnterLand(state: DiplomacyState, visitor: number, owner: number | null): boolean {
  if (!owner || visitor === owner || vassalageBetween(state, visitor, owner)?.suzerain === visitor) return true
  const pair = livePair(state, visitor, owner)
  return !!pair && (pair.status === 'war' || pair.treaties.some(({ kind, grantor, terminatesAfter }) => kind === 'passage'
    && (grantor === undefined || grantor === owner) && (terminatesAfter ?? Infinity) >= state.round))
}

export function hasTreaty(state: DiplomacyState, a: number, b: number, kind: PeaceTreaty, round = state.round): boolean {
  const pair = a !== b ? livePair(state, a, b) : undefined
  return Boolean(pair && pair.status !== 'war' && pair.treaties.some((term) =>
    term.kind === kind && (term.terminatesAfter ?? Infinity) >= round))
}

export function treatyPartners(state: DiplomacyState, faction: number, kind: 'trade' | 'alliance', round = state.round): number[] {
  return state.factionIds.filter((other) => hasTreaty(state, faction, other, kind, round))
}

export function treatyPartner(state: DiplomacyState, faction: number, kind: 'trade' | 'alliance'): number | undefined {
  return state.factionIds.find((other) => hasTreaty(state, faction, other, kind))
}

export function relationship(state: DiplomacyState, from: number, to: number): number {
  const total = state.memories.reduce((sum, memory) => sum + (memory.from === from && memory.to === to ? memory.amount : 0), 0)
  return Math.max(-100, Math.min(100, total))
}

export function recordDiplomaticMemory(state: DiplomacyState, id: string, from: number, to: number, kind: MemoryKind,
  amount: number, duration: number, round = state.round, subject?: string) {
  if (state.recorded[id]) return
  state.recorded[id] = true
  if (kind === 'blockade') {
    state.memories = state.memories.filter((entry) =>
      !(entry.from === from && entry.to === to && entry.kind === 'blockade' && entry.subject === subject))
  }
  state.memories.push({ id, from, to, kind, amount, round, through: round + duration - 1, subject })
}

export function recordDiplomaticEvent(state: DiplomacyState, kind: string, from: number, to: number, treaty?: Agreement, subject?: string) {
  const id = `diplomacy-${++state.sequence}`
  state.history.push({ id, round: state.round, kind, from, to, treaty, ...(subject ? { subject } : {}) })
  return id
}

const memory = recordDiplomaticMemory
const record = recordDiplomaticEvent

export function hasActiveCompact(state: DiplomacyState, from: number, to: number): boolean {
  return state.compacts?.some(({ status, parties }) => status === 'active' && parties.includes(from) && parties.includes(to)) ?? false
}

export function advanceDiplomacy(state: DiplomacyState, round: number, living: readonly number[] = state.factionIds): DiplomacyState {
  if (round < state.round) return state
  state.round = round
  clearLegacyIndependenceWars(state)
  state.factionIds = state.factionIds.filter((id) => living.includes(id))
  state.memories = state.memories.filter(({ through }) => through >= round)
  if (state.vassalages) state.vassalages = state.vassalages.filter(({ suzerain, vassal }) =>
    state.factionIds.includes(suzerain) && state.factionIds.includes(vassal))
  for (const pair of Object.values(state.pairs)) {
    const [a, b] = pair.parties
    const live = state.factionIds.includes(a) && state.factionIds.includes(b)
    pair.treaties = pair.treaties.filter((treaty) => live &&
      (treaty.kind !== 'alliance' || state.factionIds.length >= 3) && (treaty.terminatesAfter ?? Infinity) >= round)
    if (pair.status === 'truce' && (pair.truceThrough ?? Infinity) < round) {
      pair.status = 'peace'
      delete pair.truceThrough
    }
  }
  const pending = state.pending
  if (pending) {
    const parties = pending.kind === 'call' ? [pending.aggressor, pending.defender, pending.ally] : [pending.from, pending.to]
    if (parties.some((id) => !state.factionIds.includes(id)) || (pending.kind === 'call' && state.factionIds.length < 3)) state.pending = null
  }
  return state
}

export function agreementAvailability(state: DiplomacyState, from: number, to: number, treaty: Agreement): DiplomacyDecision {
  const pair = livePair(state, from, to)
  if (!pair) return denied('invalid-party')
  if (pair.offeredRound === state.round) return denied('already-offered')
  if (treaty === 'peace' || treaty === 'truce') return pair.status === 'war' ? { ok: true } : denied('wrong-status')
  if (pair.status !== 'peace') return denied('wrong-status')
  if (pair.treaties.some(({ kind }) => kind === treaty)) return denied('already-active')
  if (treaty === 'alliance' && state.factionIds.length < 3) return denied('too-few-factions')
  if (treaty === 'alliance' &&
      (treatyPartner(state, from, treaty) || treatyPartner(state, to, treaty))) return denied('partner-taken')
  return { ok: true }
}

export function offerAgreement(state: DiplomacyState, from: number, to: number, treaty: Agreement): DiplomacyDecision {
  if (state.pending || state.negotiation) return denied('pending')
  const availability = agreementAvailability(state, from, to, treaty)
  if (!availability.ok) return availability
  const id = record(state, 'offer', from, to, treaty)
  state.pending = { kind: 'offer', id, from, to, treaty }
  return { ok: true }
}

export function respondToAgreement(state: DiplomacyState, actor: number, id: string, accept: boolean): DiplomacyDecision {
  const proposal = state.pending
  if (proposal?.kind !== 'offer' || proposal.id !== id || actor !== proposal.to) return denied('stale-request')
  const { from, to, treaty } = proposal
  const pair = livePair(state, from, to)
  state.pending = null
  if (!pair) return denied('invalid-party')
  const available = agreementAvailability(state, from, to, treaty)
  pair.offeredRound = state.round
  if (!accept || !available.ok) {
    record(state, 'declined', to, from, treaty)
    return accept ? available : { ok: true }
  }
  const responseId = record(state, 'accepted', to, from, treaty)
  if (treaty === 'peace' || treaty === 'truce') {
    pair.status = treaty
    if (treaty === 'truce') pair.truceThrough = state.round + 2
    else pair.warAllowedRound = state.round + 1
    memory(state, `${responseId}/${to}`, from, to, 'peace', 10, 4)
    memory(state, `${responseId}/${from}`, to, from, 'peace', 10, 4)
    return { ok: true, peace: { from, to } }
  }
  pair.treaties.push({ kind: treaty, signedRound: state.round })
  return { ok: true }
}

export function treatyTerminationAvailability(state: DiplomacyState, from: number, to: number, kind: PeaceTreaty): DiplomacyDecision {
  if (state.pending || state.negotiation) return denied('pending')
  const pair = livePair(state, from, to)
  if (!pair) return denied('invalid-party')
  const treaty = pair.treaties.find((candidate) => candidate.kind === kind)
  if (!treaty) return denied('no-treaty')
  const compact = state.compacts?.find(({ id, status }) => id === treaty.compactId && status === 'active')
  if (treaty.noticeBy !== undefined || compact?.termination || (treaty.terminatesAfter ?? Infinity) <= state.round + 1) return denied('already-ending')
  return { ok: true }
}

export function notifyTreatyTermination(state: DiplomacyState, from: number, to: number, kind: PeaceTreaty): DiplomacyDecision {
  const available = treatyTerminationAvailability(state, from, to, kind)
  if (!available.ok) return available
  const treaty = getDiplomaticPair(state, from, to)!.treaties.find((candidate) => candidate.kind === kind)!
  const compact = state.compacts?.find(({ id, status }) => id === treaty.compactId && status === 'active')
  treaty.noticeBy = from
  treaty.terminatesAfter = state.round + 1
  const effectiveRound = treaty.terminatesAfter + 1
  if (compact) compact.termination = { by: from, effectiveRound }
  const id = record(state, 'termination', from, to, kind, compact?.id)
  memory(state, id, to, from, 'broken-agreement', compact ? -12 : kind === 'alliance' ? -9 : -4, 5)
  return { ok: true, termination: { from, to, treaty: kind, effectiveRound, ...(compact ? { compactId: compact.id } : {}) } }
}

function checkWarAvailability(state: DiplomacyState, from: number, to: number, confirmBreach: boolean, independence: boolean): DiplomacyDecision {
  const pair = livePair(state, from, to)
  if (!pair) return denied('invalid-party')
  if (!independence && vassalageBetween(state, from, to)) return denied('vassalage')
  if (pair.status === 'war') return denied('wrong-status')
  const protectedPeace = pair.status === 'truce' || state.round < (pair.warAllowedRound ?? 0)
  if (protectedPeace && !independence) return denied('war-protected')
  if ((protectedPeace || pair.treaties.length || hasActiveCompact(state, from, to)) && !confirmBreach) return denied('confirm-breach')
  return { ok: true }
}

export function warAvailability(state: DiplomacyState, from: number, to: number, confirmBreach = false): DiplomacyDecision {
  return checkWarAvailability(state, from, to, confirmBreach, false)
}

export function independenceAvailability(state: DiplomacyState, vassal: number, suzerain: number, confirmBreach = false): DiplomacyDecision {
  const relation = vassalageBetween(state, vassal, suzerain)
  if (relation?.vassal !== vassal || relation.independenceSince !== undefined) return denied('vassalage')
  if (state.pending || state.negotiation) return denied('pending')
  return checkWarAvailability(state, vassal, suzerain, confirmBreach, true)
}

export function declareIndependence(state: DiplomacyState, vassal: number, suzerain: number, confirmBreach = false): DiplomacyDecision {
  const available = independenceAvailability(state, vassal, suzerain, confirmBreach)
  if (!available.ok) return available
  state.vassalages = state.vassalages!.filter((relation) => relation.vassal !== vassal)
  record(state, 'independence-war', vassal, suzerain)
  return startWar(state, vassal, suzerain, true)
}

function startWar(state: DiplomacyState, from: number, to: number, allowCall: boolean): DiplomacyDecision {
  const pair = getDiplomaticPair(state, from, to)!
  const breachedPeace = pair.status === 'truce' || state.round < (pair.warAllowedRound ?? 0)
  delete pair.warAllowedRound
  delete pair.truceThrough
  const broken = pair.treaties.map(({ kind }) => kind)
  pair.treaties = []
  pair.status = 'war'
  const id = record(state, 'war', from, to)
  memory(state, `${id}/declaration`, to, from, 'declaration', -25, 6)
  if (breachedPeace || broken.length || hasActiveCompact(state, from, to)) {
    record(state, 'betrayal', from, to, undefined, id)
    memory(state, `${id}/broken`, to, from, 'broken-agreement', -30, 8)
    for (const observer of state.factionIds.filter((faction) => faction !== from && faction !== to)) {
      memory(state, `${id}/observer/${observer}`, observer, from, 'reputation', -10, 8)
    }
  }
  const result: DiplomacyDecision = { ok: true, war: { from, to, broken, ...(breachedPeace ? { breachedPeace: true } : {}) } }
  const ally = allowCall ? treatyPartner(state, to, 'alliance') : undefined
  if (ally === undefined) return result
  if (diplomaticStatus(state, ally, from) === 'war') return { ...result, alliance: 'already-at-war' }
  if (!warAvailability(state, ally, from, true).ok) return { ...result, alliance: 'war-protected' }
  state.pending = { kind: 'call', id, aggressor: from, defender: to, ally, stage: 'invite' }
  return { ...result, alliance: 'available' }
}

export function declareWar(state: DiplomacyState, from: number, to: number, { confirmBreach = false } = {}): DiplomacyDecision {
  if (state.pending || state.negotiation) return denied('pending')
  const available = warAvailability(state, from, to, confirmBreach)
  return available.ok ? startWar(state, from, to, true) : available
}

const foreignActionTreaty = { 'end-trade': 'trade', 'revoke-passage': 'passage', 'break-alliance': 'alliance' } as const

export function foreignActionAvailability(state: DiplomacyState, actor: number, target: number, action: ForeignAction): DiplomacyDecision {
  if (state.pending) return denied('pending')
  // The pending negotiation is the instrument authorizing the action.
  const council = { ...state, negotiation: undefined }
  if (action === 'declare-war') return warAvailability(council, actor, target)
  if (action === 'revoke-passage') {
    const passage = getDiplomaticPair(council, actor, target)?.treaties.find(({ kind }) => kind === 'passage')
    if (passage?.grantor !== undefined && passage.grantor !== actor) return denied('no-treaty')
  }
  return treatyTerminationAvailability(council, actor, target, foreignActionTreaty[action])
}

/** Execute an authorized term on a private diplomacy draft. The ordinary rules and notices still apply. */
export function applyForeignAction(state: DiplomacyState, actor: number, target: number, action: ForeignAction): DiplomacyDecision {
  const availability = foreignActionAvailability(state, actor, target, action)
  if (!availability.ok) return availability
  if (state.negotiation) return denied('pending')
  return action === 'declare-war' ? declareWar(state, actor, target)
    : notifyTreatyTermination(state, actor, target, foreignActionTreaty[action])
}

export function answerAllianceCall(state: DiplomacyState, actor: number, id: string, accept: boolean, confirmBreach = false): DiplomacyDecision {
  const call = state.pending
  if (call?.kind !== 'call' || call.id !== id || actor !== (call.stage === 'invite' ? call.defender : call.ally)) return denied('stale-request')
  if (call.stage === 'invite') {
    if (accept) {
      call.stage = 'answer'
      record(state, 'alliance-call', call.defender, call.ally, 'alliance')
    } else state.pending = null
    return { ok: true }
  }
  if (accept) {
    const available = warAvailability(state, call.ally, call.aggressor, confirmBreach)
    if (!available.ok) return available
    state.pending = null
    const outcome = startWar(state, call.ally, call.aggressor, false)
    const id = record(state, 'alliance-aid', call.ally, call.defender, 'alliance')
    memory(state, id, call.defender, call.ally, 'help', 30, 6)
    return outcome
  }
  state.pending = null
  const pair = getDiplomaticPair(state, call.defender, call.ally)!
  const alliance = pair.treaties.find(({ kind }) => kind === 'alliance')
  const compact = state.compacts?.find(({ id, status }) => id === alliance?.compactId && status === 'active')
  pair.treaties = pair.treaties.filter(({ kind }) => kind !== 'alliance')
  if (compact) compact.termination = { by: call.ally, effectiveRound: state.round }
  const response = record(state, 'alliance-refusal', call.ally, call.defender, 'alliance', compact?.id)
  memory(state, response, call.defender, call.ally, 'refusal', -35, 8)
  return { ok: true, termination: { from: call.ally, to: call.defender, treaty: 'alliance', effectiveRound: state.round,
    ...(compact ? { compactId: compact.id } : {}) } }
}

export function recordCapture(state: DiplomacyState, formerOwner: number | null, occupier: number, eventId: string) {
  if (formerOwner && formerOwner !== occupier) memory(state, `capture/${eventId}`, formerOwner, occupier, 'capture', -12, 4)
}

export function recordBlockade(state: DiplomacyState, owner: number, blockader: number, portId: string, eventId: string) {
  if (owner !== blockader) memory(state, `blockade/${eventId}`, owner, blockader, 'blockade', -8, 3, state.round, portId)
}

export function tradePayout(state: DiplomacyState, faction: number, openPortCount: Readonly<Record<number, number>>, round = state.round) {
  const partners = treatyPartners(state, faction, 'trade', round)
  const ports = openPortCount[faction] ?? 0
  const paidPartners = ports > 0 ? partners.filter((id) => (openPortCount[id] ?? 0) > 0) : []
  for (const id of paidPartners) memory(state, `trade/${round}/${faction}/${id}`, faction, id, 'trade', 4, 4, round)
  return { base: 25 * ports, bonus: 8 * paidPartners.length, partnerId: partners[0] }
}

export interface AgreementForecast {
  openPorts?: Readonly<Record<number, number>>
  shorterRoute?: boolean
  recentLoss?: boolean
  underSiege?: boolean
  otherCities?: number
  sharedEnemy?: boolean
}

export function evaluateAgreement(state: DiplomacyState, bot: number, other: number, treaty: Agreement, forecast: AgreementForecast = {}) {
  const { sharedEnemy = false } = forecast
  const predictedTrade = (forecast.openPorts?.[bot] ?? 0) > 0 && (forecast.openPorts?.[other] ?? 0) > 0
  const interests = {
    trade: predictedTrade ? 18 : -8,
    nonaggression: sharedEnemy ? 12 : 4,
    passage: forecast.shorterRoute ? 14 : -6,
    alliance: sharedEnemy ? 15 : -5,
    peace: forecast.recentLoss ? 30 : 5,
    truce: forecast.underSiege ? 35 : 10,
  }
  const attitude = Math.max(-20, Math.min(20, Math.trunc(relationship(state, bot, other) / 2)))
  const interest = interests[treaty]
  const leaderPenalty = (forecast.otherCities ?? 0) >= 10 ? -25 : 0
  const score = attitude + interest + leaderPenalty
  const availability = agreementAvailability(state, bot, other, treaty)
  return { attitude, interest, leaderPenalty, score, accepted: availability.ok && score >= 10, unavailable: availability.reason }
}

export function bestAgreement(state: DiplomacyState, bot: number, other: number, forecast: AgreementForecast = {}): Agreement | undefined {
  const candidates = AGREEMENTS.map((treaty) => ({ treaty, ...evaluateAgreement(state, bot, other, treaty, forecast) }))
  return candidates.filter(({ accepted }) => accepted).sort((a, b) => b.score - a.score)[0]?.treaty
}

export function evaluateAllianceCall(state: DiplomacyState, ally: number, defender: number, aggressor: number) {
  const attitude = relationship(state, ally, defender)
  const obligation = 20
  const breach = getDiplomaticPair(state, ally, aggressor)?.treaties.length ? -25 : 0
  const score = attitude + obligation + breach
  return { attitude, obligation, breach, score, accepted: warAvailability(state, ally, aggressor, true).ok && score >= 0 }
}
