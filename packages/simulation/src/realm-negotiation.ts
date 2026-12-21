import { atlas } from './atlas';
import type { Point } from './atlas';
import { landUnitCanFight } from './battle';
import {
  AGREEMENTS, diplomaticStatus, evaluateAgreement, getDiplomaticPair, recordDiplomaticEvent, recordDiplomaticMemory, relationship, treatyPartner,
} from './diplomacy';
import type { DiplomaticCompact, NegotiationIntent, NegotiationOffer, NegotiationTerm } from './diplomacy';
import { cityFoodUpkeep, cityProvision, emptyProvinceStock } from './realm-development';
import { changeRealmHonor, quoteRealmHostage, realmRulerProfile, releaseRealmHostage, takeRealmHostage } from './realm-dynasty';
import { realmCitiesIntel } from './realm-intel';
import { realmFaction } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmState } from './realm-model';
import { realmAgreementForecast } from './realm-turn';

export type { DiplomaticCompact, NegotiationIntent, NegotiationOffer, NegotiationTerm } from './diplomacy';
export type RealmNegotiationTerms = readonly NegotiationTerm[];
export type NegotiationResponse = { kind: 'accept' | 'reject' } | { kind: 'counter'; terms: RealmNegotiationTerms; intent?: NegotiationIntent };
export type NegotiationPressure = 'unknown' | 'balanced' | 'ours' | 'theirs';
type Tribute = Extract<NegotiationTerm, { kind: 'tribute' }>;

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
  if (intent !== 'offer' && intent !== 'demand') return 'Выберите форму предложения.';
  if (!Array.isArray(terms) || terms.length < 1 || terms.length > MAX_NEGOTIATION_TERMS) return 'Добавьте от одного до шести условий.';
  const validDuration = (turns: number) => Number.isInteger(turns) && turns >= 1 && turns <= MAX_NEGOTIATION_TURNS;
  const participants = (a: number, b: number) => a === from && b === to || a === to && b === from;
  const distinct = new Set<string>();
  for (const term of terms) {
    if (!term || typeof term !== 'object') return 'Условие неизвестно.';
    let key: string;
    switch (term.kind) {
      case 'treaty':
        if (!AGREEMENTS.includes(term.treaty) || !validDuration(term.duration)) return 'Укажите вид договора и срок от одного до восьми раундов.';
        if (term.grantor !== undefined && (term.treaty !== 'passage' || ![from, to].includes(term.grantor))) return 'Право прохода даёт одна из сторон переговоров.';
        key = term.treaty === 'peace' || term.treaty === 'truce' ? 'cessation' : term.treaty;
        break;
      case 'tribute':
        if (!participants(term.from, term.to) || !validDuration(term.turns) || !Number.isInteger(term.gold)
          || term.gold < 1 || term.gold > MAX_NEGOTIATION_GOLD || term.resource !== undefined && term.resource !== 'food') {
          return 'Укажите обе стороны, от одного до восьми выплат и от 1 до 500 единиц золота или продовольствия за выплату.';
        }
        key = `tribute/${term.resource ?? 'gold'}`;
        break;
      case 'hostage':
        if (!participants(term.from, term.to) || !validDuration(term.turns) || typeof term.characterId !== 'string' || !term.characterId.trim())
          return 'Укажите члена династии, сторону и срок передачи.';
        key = `hostage/${term.from}`;
        break;
      default: return 'Условие неизвестно.';
    }
    if (distinct.has(key)) return 'Условия пакета повторяются или противоречат друг другу.';
    distinct.add(key);
  }
}

function termSignature(terms: RealmNegotiationTerms): string {
  return terms.map((term) => JSON.stringify(term.kind === 'treaty' ? [term.kind, term.treaty, term.duration, term.grantor]
    : term.kind === 'tribute' ? [term.kind, term.from, term.to, term.gold, term.turns, term.resource ?? 'gold']
      : [term.kind, term.from, term.to, term.characterId, term.turns])).sort().join('|');
}

function treatyConflict(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms): string | undefined {
  const pair = getDiplomaticPair(state.diplomacy, from, to)!;
  const cessation = terms.find((term) => term.kind === 'treaty' && (term.treaty === 'peace' || term.treaty === 'truce'));
  if (pair.status === 'war' && !cessation) return 'Во время войны пакет должен предусматривать мир или перемирие.';
  if (cessation && pair.status !== 'war') return 'Мир и перемирие заключают воюющие стороны.';
  const status = cessation?.kind === 'treaty' ? cessation.treaty : pair.status;
  for (const term of terms) {
    if (term.kind !== 'treaty' || term.treaty === 'peace' || term.treaty === 'truce') continue;
    const compatibleTruce = status === 'truce' && (term.treaty === 'passage' || term.treaty === 'nonaggression');
    if (status !== 'peace' && !compatibleTruce) return 'Для этого договора стороны должны заключить мир.';
    if (pair.treaties.some(({ kind, terminatesAfter }) => kind === term.treaty && (terminatesAfter ?? Infinity) >= state.round))
      return 'Один из договоров уже действует между этими сторонами.';
    if (term.treaty === 'alliance' && state.diplomacy.factionIds.length < 3) return 'Для союза нужны хотя бы три державы в кампании.';
    if (term.treaty === 'alliance' && [from, to].some((id) => treatyPartner(state.diplomacy, id, 'alliance')))
      return 'Один из участников уже связан договором с другой державой.';
  }
}

function tributeBalance(state: RealmState, term: Tribute): number {
  const payer = realmFaction(state, term.from);
  return term.resource === 'food' ? payer?.stock?.food ?? 0 : payer?.gold ?? 0;
}

export function realmNegotiationFood(state: RealmState, faction: number) {
  const house = realmFaction(state, faction);
  const cities = state.cities.filter(({ owner }) => owner === faction);
  const need = cities.reduce((total, city) => total + cityFoodUpkeep(city), 0);
  const food = house?.stock?.food ?? 0;
  const production = house?.ledger?.production?.food ?? 0;
  const shortage = cities.some((city) => cityProvision(city).hunger > 0) || food + production < need + 4;
  const surplus = shortage ? 0 : Math.max(0, Math.floor(Math.min(food - need, (food + production - need * 2) / 2)));
  return { food, need, shortage, surplus };
}

function resourceConflict(state: RealmState, terms: RealmNegotiationTerms, party?: number): string | undefined {
  for (const term of terms) {
    if (term.kind === 'treaty' || (party !== undefined && term.from !== party)) continue;
    if (term.kind === 'tribute' && tributeBalance(state, term) < term.gold) {
      if (party === undefined) return 'Одна из сторон не может внести первый платёж.';
      return term.resource === 'food' ? 'На складе не хватает продовольствия для первой поставки.' : 'В казне не хватает золота для первого взноса.';
    }
    if (term.kind === 'hostage') {
      const error = quoteRealmHostage(state, term.from, term.to, term.characterId);
      if (error) return party === undefined ? 'Одно из условий передачи члена династии недоступно.' : error;
    }
  }
}

function validParties(state: RealmState, from: number, to: number): boolean {
  return from !== to && live(state, from) && live(state, to) && !!getDiplomaticPair(state.diplomacy, from, to);
}

export function realmNegotiationQuote(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, intent: NegotiationIntent = 'offer'): RealmNegotiationQuote {
  const pressure = realmNegotiationPressure(state, from, to);
  if (!validParties(state, from, to)) return { ...failure('Другая сторона недоступна для переговоров.'), pressure };
  const pending = state.diplomacy.negotiation;
  const replying = pending?.to === from && pending.from === to;
  if (state.diplomacy.pending || pending && !replying) return { ...failure('Совет уже рассматривает другое предложение.'), pressure };
  if (replying ? pending.exchange >= MAX_NEGOTIATION_COUNTERS : getDiplomaticPair(state.diplomacy, from, to)?.offeredRound === state.round)
    return { ...failure(replying ? 'Лимит встречных предложений исчерпан.' : 'Эти стороны уже вели переговоры в этом раунде.'), pressure };
  const error = tractableTerms(from, to, terms, intent) ?? resourceConflict(state, terms, from);
  if (error) return { ...failure(error), pressure };
  const warning = treatyConflict(state, from, to, terms);
  return { ok: true, pressure, ...(warning ? { warning } : {}) };
}

function openNegotiation(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, intent: NegotiationIntent, parent?: NegotiationOffer) {
  const event = parent ? 'package-counter' : intent === 'demand' ? 'package-demand' : 'package-offer';
  const id = recordDiplomaticEvent(state.diplomacy, event, from, to, undefined, parent?.id);
  state.diplomacy.negotiation = { id, from, to, terms: terms.map((term) => ({ ...term })), intent,
    exchange: parent ? parent.exchange + 1 : 0, openedRound: parent?.openedRound ?? state.round,
    ...(parent ? { counterOf: parent.id } : {}) };
  if (intent === 'demand') recordDiplomaticMemory(state.diplomacy, id, to, from, 'threat', -7, 5);
}

export function proposeRealmNegotiation(state: RealmState, from: number, to: number, terms: RealmNegotiationTerms, intent: NegotiationIntent = 'offer'): RealmNegotiationDecision {
  if (state.diplomacy.negotiation) return failure('Совет уже рассматривает другое предложение.');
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
  if (term.resource === 'food') {
    (payer.stock ??= emptyProvinceStock()).food -= term.gold;
    (recipient.stock ??= emptyProvinceStock()).food += term.gold;
  } else {
    payer.gold -= term.gold;
    recipient.gold += term.gold;
  }
}

function ratify(state: RealmState, proposal: NegotiationOffer): RealmNegotiationDecision {
  const { from, to, terms } = proposal;
  const problem = tractableTerms(from, to, terms, proposal.intent) ?? treatyConflict(state, from, to, terms) ?? resourceConflict(state, terms);
  if (problem) return failure(problem);
  const hostages = terms.filter((term) => term.kind === 'hostage');
  if (hostages.length) {
    const dynasties = structuredClone(state.dynasties);
    const draft = { ...state, dynasties };
    if (!hostages.every((term) => takeRealmHostage(draft, term.from, term.to, term.characterId, state.round + term.turns)))
      return failure('Одно из условий передачи члена династии недоступно.');
    state.dynasties = draft.dynasties;
  }
  const id = recordDiplomaticEvent(state.diplomacy, 'package-accepted', to, from, undefined, proposal.id);
  const compact: DiplomaticCompact = { id, parties: [from, to], signedRound: state.round, terms, tribute: [], status: 'active' };
  let peace: RealmNegotiationDecision['peace'];
  for (const [index, term] of terms.entries()) {
    if (term.kind === 'treaty') {
      signTreaty(state, compact, term);
      if (term.treaty === 'peace' || term.treaty === 'truce') peace = { from, to };
    } else if (term.kind === 'tribute') {
      transferTribute(state, term);
      if (term.turns > 1) compact.tribute.push({ index, remaining: term.turns - 1, nextTurn: realmFaction(state, term.from)!.turns + 1 });
      recordDiplomaticEvent(state.diplomacy, 'tribute-paid', term.from, term.to, undefined, id);
    } else {
      (compact.hostages ??= []).push(index);
      recordDiplomaticEvent(state.diplomacy, 'hostage-delivered', term.from, term.to, undefined, id);
    }
  }
  (state.diplomacy.compacts ??= []).push(compact);
  delete state.diplomacy.negotiation;
  recordDiplomaticMemory(state.diplomacy, `${id}/${from}`, from, to, 'negotiation', peace ? 12 : 7, 6);
  recordDiplomaticMemory(state.diplomacy, `${id}/${to}`, to, from, 'negotiation', proposal.intent === 'demand' ? -4 : peace ? 12 : 7, 6);
  for (const term of hostages) recordDiplomaticMemory(state.diplomacy, `${id}/${term.characterId}`, term.to, term.from, 'hostage', 6, term.turns);
  if (!compactHasObligations(state, compact)) endCompact(state, compact, 'fulfilled');
  return { ok: true, outcome: 'accepted', ...(peace ? { peace } : {}) };
}

export function respondRealmNegotiation(state: RealmState, actor: number, id: string, response: NegotiationResponse): RealmNegotiationDecision {
  const proposal = state.diplomacy.negotiation;
  if (!proposal || proposal.id !== id || actor !== proposal.to || !validParties(state, proposal.from, actor))
    return failure('Это предложение больше не ожидает вашего ответа.');
  if (response.kind === 'accept') return ratify(state, proposal);
  if (response.kind === 'counter') {
    const quote = realmNegotiationQuote(state, actor, proposal.from, response.terms, response.intent ?? 'offer');
    if (!quote.ok) return failure(quote.error!);
    if (termSignature(proposal.terms) === termSignature(response.terms) && proposal.intent === (response.intent ?? 'offer'))
      return failure('Во встречном предложении нужно изменить условия.');
    openNegotiation(state, actor, proposal.from, response.terms, response.intent ?? 'offer', proposal);
    return { ok: true, outcome: 'countered' };
  }
  const event = recordDiplomaticEvent(state.diplomacy, 'package-rejected', actor, proposal.from, undefined, proposal.id);
  recordDiplomaticMemory(state.diplomacy, event, proposal.from, actor, 'refusal', proposal.intent === 'demand' ? -5 : -2, 4);
  delete state.diplomacy.negotiation;
  return { ok: true, outcome: 'rejected' };
}

function termExpires(compact: DiplomaticCompact, term: Extract<NegotiationTerm, { kind: 'treaty' | 'hostage' }>): number {
  return compact.signedRound + (term.kind === 'treaty' ? term.duration : term.turns);
}

function compactHasObligations(state: RealmState, compact: DiplomaticCompact): boolean {
  return compact.tribute.some(({ remaining }) => remaining > 0) || Boolean(compact.hostages?.length)
    || compact.terms.some((term) => term.kind === 'treaty' && state.round < termExpires(compact, term));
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
  compact.status = status;
  compact.endedRound = state.round;
  recordDiplomaticEvent(state.diplomacy, `compact-${status}`, from, to, undefined, compact.id);
}

export function advanceRealmNegotiations(state: RealmState): void {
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
  resource?: 'food';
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
      changeRealmHonor(state, unpaid.from, -8, 'Нарушена выплата по договору');
      endCompact(state, compact, 'breached');
      continue;
    }
    for (const { schedule, term } of due) {
      transferTribute(state, term);
      settled.push(payment(term, true));
      schedule.remaining--;
      schedule.nextTurn = treasury.turns + 1;
      recordDiplomaticEvent(state.diplomacy, 'tribute-paid', term.from, term.to, undefined, compact.id);
      if (!schedule.remaining) changeRealmHonor(state, term.from, 2, 'Дань выплачена полностью');
    }
    if (compact.status === 'active' && !compactHasObligations(state, compact)) endCompact(state, compact, 'fulfilled');
  }
  return settled;
}

export function scoreRealmNegotiation(state: RealmState, actor: number, other: number, terms: RealmNegotiationTerms, intent: NegotiationIntent = 'offer'): number {
  const pressure = realmNegotiationPressure(state, actor, other);
  const profile = realmRulerProfile(state, actor);
  const honor = clamp(profile?.honor ?? 50, 0, 100);
  const trust = relationship(state.diplomacy, actor, other);
  const food = terms.some((term) => term.kind === 'tribute' && term.resource === 'food') ? realmNegotiationFood(state, actor) : undefined;
  let score = 5 + clamp(trust / 4, -25, 25);
  for (const term of terms) {
    if (term.kind === 'tribute') {
      let rate = 1;
      if (term.resource === 'food' && food) {
        rate = term.to === actor ? (food.shortage ? 3.2 : 1.4) : (term.gold <= food.surplus ? 1.2 : 3.6);
      }
      const value = Math.min(42, term.gold * rate * (1 + (term.turns - 1) * 0.39) / 4);
      score += term.to === actor ? value : -value;
    } else if (term.kind === 'hostage') {
      score += term.from === actor ? -(22 + honor * 0.13 + term.turns * 2) : 14 + term.turns;
    } else {
      const forecast = realmAgreementForecast(state, actor, other, term.treaty);
      const { interest, leaderPenalty } = evaluateAgreement(state.diplomacy, actor, other, term.treaty, forecast);
      if (term.treaty === 'passage' && term.grantor !== undefined) score += term.grantor === actor ? -10 - term.duration : Math.max(12, interest);
      else score += interest + leaderPenalty / 2;
      if (term.treaty === 'peace' || term.treaty === 'truce') score += pressure === 'theirs' ? 18 : pressure === 'ours' ? -8 : 0;
    }
  }
  if (profile?.temperament === 'friendly') score += 5;
  if (profile?.temperament === 'honorable' && intent === 'offer') score += (honor - 50) / 10;
  if (profile?.temperament === 'deceitful' && terms.some((term) => term.kind === 'tribute' && term.to === actor)) score += 4;
  if (intent === 'demand') {
    const defiance = (profile?.temperament === 'hotheaded' ? 13 : 0) + honor / 10;
    score += (pressure === 'theirs' ? 33 : pressure === 'ours' ? -18 : pressure === 'balanced' ? -8 : -12) - defiance;
  }
  return score;
}

function counterPackages(state: RealmState, proposal: NegotiationOffer): RealmNegotiationTerms[] {
  const actor = proposal.to;
  const other = proposal.from;
  const status = diplomaticStatus(state.diplomacy, actor, other);
  const treasury = realmFaction(state, actor)?.gold ?? 0;
  const food = realmNegotiationFood(state, actor);
  const pressure = realmNegotiationPressure(state, actor, other);
  const paying = Math.max(0, Math.min(pressure === 'theirs' ? 24 : 12, Math.floor(treasury * 0.25)));
  const peace: NegotiationTerm = { kind: 'treaty', treaty: 'peace', duration: 2 };
  const clean: NegotiationTerm[] = [];
  for (const term of proposal.terms) {
    if (term.kind === 'tribute') {
      const available = term.resource === 'food' ? Math.min(pressure === 'theirs' ? 10 : 6, food.surplus) : paying;
      if (term.from === actor && available === 0) continue;
      clean.push({ ...term, gold: term.from === actor ? Math.min(available, Math.max(1, Math.floor(term.gold / 2))) : term.gold,
        turns: Math.min(term.turns, 2) });
    } else if (term.kind === 'hostage') {
      // Withdraw a family claim from a counter if its member cannot be offered or the bot would have to part with them.
      if (term.from !== actor && !quoteRealmHostage(state, term.from, term.to, term.characterId)) clean.push({ ...term, turns: Math.min(term.turns, 2) });
    } else {
      const shortened = { ...term, duration: Math.min(term.duration, 3) };
      const needsPeace = status === 'war' && term.treaty !== 'peace' && term.treaty !== 'truce';
      if (!treatyConflict(state, actor, other, needsPeace ? [peace, shortened] : [shortened])) clean.push(shortened);
    }
  }
  if (status === 'war' && !clean.some((term) => term.kind === 'treaty' && (term.treaty === 'peace' || term.treaty === 'truce')))
    clean.unshift({ kind: 'treaty', treaty: 'truce', duration: 2 });
  const withoutCost = clean.filter((term) => term.kind !== 'tribute' || term.from !== actor);
  const truce = clean.some((term) => term.kind === 'treaty' && term.treaty === 'truce');
  const concession = withoutCost.filter((term) => term.kind === 'hostage' || term.kind === 'treaty'
    && (!truce || term.treaty === 'truce' || term.treaty === 'passage' || term.treaty === 'nonaggression'));
  const requested: Tribute = food.shortage ? { kind: 'tribute', from: other, to: actor, gold: 8, turns: 2, resource: 'food' }
    : { kind: 'tribute', from: other, to: actor, gold: 24, turns: 2 };
  return [clean, withoutCost, [...concession, requested],
    [{ kind: 'treaty', treaty: status === 'war' ? 'truce' : 'nonaggression', duration: 2 }]];
}

export function resolveRealmBotNegotiation(state: RealmState, actor: number): RealmNegotiationDecision {
  const proposal = state.diplomacy.negotiation;
  if (!proposal || proposal.to !== actor || actor === state.player) return failure('Этот участник не может принять решение за другого.');
  const { from, terms, intent } = proposal;
  if (scoreRealmNegotiation(state, actor, from, terms, intent) >= 10) {
    const result = respondRealmNegotiation(state, actor, proposal.id, { kind: 'accept' });
    if (result.ok) return result;
  }
  if (proposal.exchange < MAX_NEGOTIATION_COUNTERS) {
    for (const alternative of counterPackages(state, proposal)) {
      if (termSignature(terms) === termSignature(alternative) || tractableTerms(actor, from, alternative, 'offer')
        || treatyConflict(state, actor, from, alternative) || resourceConflict(state, alternative, actor)
        || scoreRealmNegotiation(state, actor, from, alternative, 'offer') < 10) continue;
      return respondRealmNegotiation(state, actor, proposal.id, { kind: 'counter', terms: alternative });
    }
  }
  return respondRealmNegotiation(state, actor, proposal.id, { kind: 'reject' });
}
