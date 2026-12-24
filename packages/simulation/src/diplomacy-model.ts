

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

export interface AgreementForecast {
  openPorts?: Readonly<Record<number, number>>
  shorterRoute?: boolean
  recentLoss?: boolean
  underSiege?: boolean
  otherCities?: number
  sharedEnemy?: boolean
}
