import { atlas } from './atlas';
import { getDiplomaticPair, vassalageBetween } from './diplomacy';
import type { DiplomaticCompact, DiplomaticPair, DiplomacyState, RealmVassalage } from './diplomacy';
import { realmFactionIdentity } from './realm-faction-identity';
import type { RealmAgentDiplomaticMission, RealmCity, RealmState } from './realm-model';
import { noteRealm } from './realm-turn';

type History = DiplomacyState['history'];
type Parties = readonly [number, number];

export interface RealmDiplomaticIntel {
  source: 'direct' | 'report';
  quality: 'full' | 'partial';
  /** The round of the source records. Reports retain this date even when obtained later. */
  learnedRound: number;
  pair: DiplomaticPair;
  compacts: DiplomaticCompact[];
  vassalage?: RealmVassalage;
  history: History;
  historyQuality?: Partial<Record<string, 'full' | 'partial'>>;
  payerTurns?: Record<number, number>;
  queue?: number[];
}

export interface RealmDiplomaticLead {
  id: string;
  cityId: string;
  parties: Parties;
  observedRound: number;
  throughRound: number;
}

export interface RealmDiplomaticOperationResult {
  id: string;
  agentId: string;
  mission: RealmAgentDiplomaticMission;
  leadId: string;
  cityId: string;
  parties: Parties;
  outcome: 'full' | 'partial' | 'escape' | 'death' | 'failed';
  round: number;
}

interface Meeting {
  id: string;
  order: number;
  host: number;
  cityId: string;
  parties: Parties;
  throughRound: number;
  security: number;
  snapshot: RealmDiplomaticIntel;
}

interface Lead extends RealmDiplomaticLead {
  meeting: Meeting;
  spent?: true;
}

interface Observer {
  leads: Lead[];
  reports: Record<string, { order: number; intel: RealmDiplomaticIntel }>;
  results: RealmDiplomaticOperationResult[];
}

export interface RealmDiplomaticIntelligence {
  meetings: Meeting[];
  observers: Partial<Record<number, Observer>>;
}

const meetingDuration = 4;
const resultLimit = 12;
const historyLimit = 24;
const openingEvents = new Set(['offer', 'package-offer', 'package-demand', 'vassalage-offer']);
const replyEvents = new Set(['accepted', 'declined', 'package-accepted', 'package-rejected', 'package-counter', 'vassalage-declined']);
const officialContacts = new Set(['war', 'termination', 'vassalage', 'vassalage-released', 'independence-recognized', 'alliance-aid']);
const reportEvents = new Set(['accepted', 'package-accepted', 'founding-treaty', 'founding-war', 'founding-truce', 'war', 'betrayal',
  'termination', 'vassalage', 'vassalage-released', 'independence-war', 'independence-recognized', 'uprising', 'alliance-aid', 'alliance-refusal']);
const townNames = new Map(atlas.provinces.map(({ id, name }) => [id, name]));

const pairKey = (a: number, b: number) => a < b ? `${a}/${b}` : `${b}/${a}`;
const includesPair = (pair: Parties, a: number, b: number) => a !== b && pair.includes(a) && pair.includes(b);

function established(state: RealmState, id: number): boolean {
  return state.factions.some((faction) => faction.id === id && !faction.eliminated
    && (!faction.uprising || faction.uprising.foundedRound !== undefined));
}

function meetingCity(state: RealmState, host: number): RealmCity | undefined {
  const capital = realmFactionIdentity(host)?.capital;
  const owned = state.cities.filter(({ owner }) => owner === host);
  return owned.find(({ id, siegeArmyId }) => id === capital && !siegeArmyId)
    ?? owned.find(({ capitalSeat, siegeArmyId }) => capitalSeat && !siegeArmyId)
    ?? owned.filter(({ siegeArmyId }) => !siegeArmyId).sort((a, b) => (b.development?.level ?? 1) - (a.development?.level ?? 1)
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
}

function isHeldHostage(state: RealmState, compact: DiplomaticCompact, index: number): boolean {
  const term = compact.terms[index];
  if (term?.kind !== 'hostage') return false;
  const member = state.dynasties?.find(({ factionId }) => factionId === term.from)?.members.find(({ id }) => id === term.characterId);
  const custody = member?.hostage;
  return Boolean(custody && !member?.death && custody.holder === term.to && custody.sinceRound === compact.signedRound
    && custody.releaseRound === compact.signedRound + term.turns && custody.releaseRound > state.round);
}

function snapshotCompacts(state: RealmState, parties: Parties, foreign: boolean): DiplomaticCompact[] {
  const active = (state.diplomacy.compacts ?? []).filter((compact) => compact.status === 'active' && includesPair(compact.parties, ...parties));
  if (!foreign) return active;
  return active.map((compact) => ({ ...compact, parties: [...compact.parties], termination: compact.termination && { ...compact.termination },
    terms: compact.terms.map((term) => term.kind === 'hostage' ? { ...term, characterId: '' } : { ...term }),
    tribute: compact.tribute.filter(({ remaining }) => remaining > 0).map((payment) => ({ ...payment })),
    hostages: compact.hostages?.filter((index) => isHeldHostage(state, compact, index)) }));
}

function snapshot(state: RealmState, parties: Parties, foreign: boolean): RealmDiplomaticIntel | undefined {
  const pair = getDiplomaticPair(state.diplomacy, ...parties);
  if (!pair) return undefined;
  const vassalage = vassalageBetween(state.diplomacy, ...parties);
  const history = state.diplomacy.history.filter((event) => includesPair(parties, event.from, event.to));
  const compacts = snapshotCompacts(state, parties, foreign);
  if (!foreign) return { source: 'direct', quality: 'full', learnedRound: state.round, pair, compacts, vassalage, history };

  const activeWar = pair.status === 'war' ? [...history].reverse().find(({ kind }) => kind === 'war' || kind === 'founding-war' || kind === 'uprising') : undefined;
  const compactIds = new Set(compacts.map(({ id }) => id));
  const relevantHistory = history.filter((event) => reportEvents.has(event.kind)
    && (event.round === state.round || event.id === activeWar?.id || compactIds.has(event.id))).slice(-historyLimit);
  const publicVassalage = vassalage && { suzerain: vassalage.suzerain, vassal: vassalage.vassal, sinceRound: vassalage.sinceRound,
    independenceSince: vassalage.independenceSince };
  const { status, truceThrough, warAllowedRound } = pair;
  return { source: 'report', quality: 'full', learnedRound: state.round,
    pair: { parties: [...pair.parties], status, truceThrough, warAllowedRound, treaties: pair.treaties.map((treaty) => ({ ...treaty })) },
    compacts, vassalage: publicVassalage,
    history: relevantHistory.map((event) => ({ ...event, subject: event.kind === 'betrayal' ? event.subject : undefined })),
    payerTurns: Object.fromEntries(state.factions.filter(({ id }) => parties.includes(id)).map(({ id, turns }) => [id, turns])),
    queue: [...state.queue] };
}

export function realmDiplomaticIntel(state: RealmState, viewer: number, a: number, b: number): RealmDiplomaticIntel | undefined {
  if (a === b) return undefined;
  if (viewer === a || viewer === b) return snapshot(state, [a, b], false);
  return state.diplomaticIntel?.observers[viewer]?.reports[pairKey(a, b)]?.intel;
}

function publicLead({ id, cityId, parties, observedRound, throughRound }: Lead): RealmDiplomaticLead {
  return { id, cityId, parties, observedRound, throughRound };
}

export function realmDiplomaticLeads(state: RealmState, viewer = state.player): RealmDiplomaticLead[] {
  return (state.diplomaticIntel?.observers[viewer]?.leads ?? [])
    .filter((lead) => !lead.spent && lead.throughRound >= state.round).map(publicLead).reverse();
}

export function realmDiplomaticOperationResults(state: RealmState, viewer = state.player): RealmDiplomaticOperationResult[] {
  return [...(state.diplomaticIntel?.observers[viewer]?.results ?? [])].reverse();
}

function usableLead(state: RealmState, faction: number, id: string): Lead | undefined {
  return state.diplomaticIntel?.observers[faction]?.leads.find((lead) => lead.id === id && !lead.spent && lead.throughRound >= state.round);
}

export function realmDiplomaticOperationTarget(state: RealmState, faction: number, id: string) {
  const lead = usableLead(state, faction, id);
  if (!lead) return undefined;
  return { ...publicLead(lead), host: lead.meeting.host, security: lead.meeting.security, sourceRound: lead.meeting.snapshot.learnedRound };
}

function partialIntel(intel: RealmDiplomaticIntel): RealmDiplomaticIntel {
  const { parties, status, treaties } = intel.pair;
  const main = treaties.find(({ kind }) => kind === 'alliance') ?? treaties[0];
  const relevantHistory = intel.history.filter(({ kind }) => kind === 'war' || kind === 'founding-war' || kind === 'uprising').slice(-1)
    .map(({ id, round, kind }) => ({ id, round, kind, from: parties[0], to: parties[1] }));
  return { source: 'report', quality: 'partial', learnedRound: intel.learnedRound,
    pair: { parties, status, treaties: main ? [{ kind: main.kind, signedRound: intel.learnedRound }] : [] },
    vassalage: intel.vassalage && { ...intel.vassalage, sinceRound: intel.learnedRound }, compacts: [], history: relevantHistory };
}

export function recordRealmDiplomaticOperation(state: RealmState, faction: number, agentId: string, mission: RealmAgentDiplomaticMission,
  leadId: string, outcome: RealmDiplomaticOperationResult['outcome']): RealmDiplomaticOperationResult {
  const lead = usableLead(state, faction, leadId)!;
  const observer = state.diplomaticIntel!.observers[faction]!;
  lead.spent = true;
  const result = { id: `${lead.id}/${agentId}`, agentId, mission, leadId, cityId: lead.cityId, parties: lead.parties, outcome, round: state.round };
  observer.results = [...observer.results, result].slice(-resultLimit);
  if (outcome === 'full' || outcome === 'partial') {
    const key = pairKey(...lead.parties);
    const previous = observer.reports[key];
    const source = lead.meeting;
    const intel = outcome === 'full' ? source.snapshot : partialIntel(source.snapshot);
    const learned = new Map(previous?.intel.history.map((event) => [event.id,
      { event, quality: previous.intel.historyQuality?.[event.id] ?? previous.intel.quality }]));
    for (const event of intel.history) if (intel.quality === 'full' || !learned.has(event.id)) learned.set(event.id, { event, quality: intel.quality });
    const latest = previous && (previous.order > source.order
      || previous.order === source.order && previous.intel.quality === 'full') ? previous : { order: source.order, intel };
    const entries = [...learned.values()].slice(-historyLimit);
    observer.reports[key] = { order: latest.order, intel: { ...latest.intel, history: entries.map(({ event }) => event),
      historyQuality: Object.fromEntries(entries.map(({ event, quality }) => [event.id, quality])) } };
  }
  return result;
}

export function observeRealmDiplomaticLeads(state: RealmState, previousSequence: number): void {
  if (state.tutorial) return;
  const { diplomacy, round } = state;
  let ledger = state.diplomaticIntel;
  if (ledger) ledger.meetings = ledger.meetings.filter(({ throughRound }) => throughRound >= round);
  // The diplomacy sequence and the history advance together, including during automatic council responses.
  const newEvents = diplomacy.history.slice(Math.max(0, diplomacy.history.length - Math.max(0, diplomacy.sequence - previousSequence)));
  for (const [index, event] of newEvents.entries()) {
    const { kind, from, to } = event;
    if (!openingEvents.has(kind) && !replyEvents.has(kind) && !officialContacts.has(kind)) continue;
    const snapshotState = snapshot(state, [from, to], true);
    if (!snapshotState || !established(state, from) || !established(state, to)) continue;
    const earlier = replyEvents.has(kind) || kind === 'vassalage' ? ledger?.meetings.find((meeting) => includesPair(meeting.parties, from, to)
      && meeting.snapshot.learnedRound === event.round) : undefined;
    const host = earlier?.host ?? to;
    const city = earlier ? state.cities.find(({ id, owner }) => id === earlier.cityId && owner === host) : meetingCity(state, host);
    if (!city) continue;
    ledger ??= state.diplomaticIntel = { meetings: [], observers: {} };
    const parties = snapshotState.pair.parties;
    const meeting = { id: event.id, order: diplomacy.sequence - newEvents.length + index + 1, host, cityId: city.id, parties,
      throughRound: event.round + meetingDuration, security: ((city.agentProtectedThrough ?? 0) >= round ? 14 : 0)
        + ((city.development?.level ?? 1) >= 4 ? 8 : 0), snapshot: snapshotState };
    ledger.meetings = [meeting, ...ledger.meetings.filter((other) => other.cityId !== city.id || !includesPair(other.parties, from, to))];
  }
  if (!ledger) return;

  for (const observer of Object.values(ledger.observers)) if (observer) {
    observer.leads = observer.leads.filter(({ throughRound }) => throughRound >= round);
  }
  for (const network of state.agentNetworks ?? []) {
    if (network.kind !== 'network' || network.throughRound < round) continue;
    for (const meeting of ledger.meetings) {
      if (meeting.cityId !== network.cityId || meeting.parties.includes(network.faction)) continue;
      const observer = ledger.observers[network.faction] ??= { leads: [], reports: {}, results: [] };
      const id = `lead/${network.faction}/${meeting.id}`;
      if (observer.leads.some((lead) => lead.id === id)) continue;
      observer.leads = observer.leads.filter((lead) => lead.cityId !== meeting.cityId || !includesPair(lead.parties, ...meeting.parties));
      observer.leads.push({ id, cityId: meeting.cityId, parties: meeting.parties, observedRound: round, throughRound: meeting.throughRound, meeting });
      noteRealm(state, 'event', `Слух о дипломатических переговорах · ${townNames.get(meeting.cityId) ?? meeting.cityId}.`,
        network.faction, [network.faction], undefined, { provinceId: meeting.cityId });
    }
  }
}
