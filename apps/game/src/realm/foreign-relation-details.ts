import { commodityNames, realmFactionIdentity, realmHostages, realmWarHeadline, tributeAmount } from "@crownmere/simulation";
import type { Agreement, DiplomaticCompact, DiplomaticStatus, PeaceTreaty, RealmDiplomaticIntel, RealmState, Treaty } from "@crownmere/simulation";
import { translate } from "../locales/messages";

export interface ForeignRelationTerm {
  id: string;
  kind: Agreement | "vassalage" | "tribute" | "hostage" | "peace-protection";
  title: string;
  description: string;
  remaining?: string;
  note?: string;
}

export interface ForeignRelationDetails {
  status: DiplomaticStatus;
  summary?: string;
  terms: ForeignRelationTerm[];
}

const treatyNames: Record<PeaceTreaty, string> = {
  trade: "Trade agreement", nonaggression: "Non-aggression", passage: "Military access", alliance: "Defensive alliance",
};

const treatyDescriptions: Record<Exclude<PeaceTreaty, "passage">, string> = {
  trade: "The realms may trade with each other and earn income from operating ports.",
  nonaggression: "Both sides pledge to refrain from declaring war on each other.",
  alliance: "Either side can call on its ally for help if attacked.",
};

const factionName = (id: number) => realmFactionIdentity(id)?.name ?? String(id);

function amount(value: number, unit: "round" | "payment") {
  return `${value} ${unit}${value === 1 ? "" : "s"}`;
}

function remainingRounds(round: number, expires: number) {
  return Number.isFinite(expires) ? amount(expires - round, "round") : "Indefinite";
}

function samePair(from: number, to: number, a: number, b: number) {
  return (from === a && to === b) || (from === b && to === a);
}

export function independenceWar({ pair, vassalage: relation, history, historyQuality, quality }: RealmDiplomaticIntel) {
  if (pair.status !== "war" || quality !== "full") return;
  // Old saves held the dependency until peace. New wars release it immediately.
  if (relation?.independenceSince !== undefined) {
    return { from: relation.vassal, to: relation.suzerain, round: relation.independenceSince };
  }
  for (let index = history.length - 1; index >= 0; index--) {
    const active = history[index];
    if (active.kind === "uprising" || active.kind === "founding-war") return;
    if (active.kind !== "war") continue;
    if (historyQuality?.[active.id] === "partial") return;
    return history.find(({ kind, round, from, to, id }) => kind === "independence-war" && round === active.round
      && from === active.from && to === active.to && historyQuality?.[id] !== "partial");
  }
}

function warSummary(intel: RealmDiplomaticIntel, a: number, b: number) {
  const independence = independenceWar(intel);
  if (independence) return `The ${factionName(independence.from)} declared war on the ${factionName(independence.to)} for independence in round ${independence.round}.`;
  const { history, historyQuality } = intel;
  for (let index = history.length - 1; index >= 0; index--) {
    const { id, kind, from, to, round } = history[index];
    if (historyQuality?.[id] === "partial") continue;
    if (!samePair(from, to, a, b)) continue;
    if (kind === "founding-war") return "The realms have been at war since the start of the campaign.";
    if (kind === "uprising") return `The war began with an uprising in round ${round}.`;
    if (kind === "war") return `${translate(realmWarHeadline(from, to))} Round ${round}.`;
  }
}

function terminationNote(effectiveRound: number, by?: number) {
  return by === undefined ? `Ends at the beginning of round ${effectiveRound}.`
    : `${factionName(by)} is ending the agreement at the beginning of round ${effectiveRound}.`;
}

function termNote(expires: number, compact?: DiplomaticCompact) {
  const termination = compact?.termination;
  if (termination && termination.effectiveRound <= expires) return terminationNote(termination.effectiveRound, termination.by);
  return Number.isFinite(expires) ? `In force through round ${expires - 1}.` : undefined;
}

function peaceTreatyTerm(round: number, treaty: Treaty, a: number, b: number, compact?: DiplomaticCompact): ForeignRelationTerm | undefined {
  const expires = treaty.terminatesAfter === undefined ? Infinity : treaty.terminatesAfter + 1;
  const ends = Math.min(expires, compact?.termination?.effectiveRound ?? Infinity);
  if (ends <= round) return undefined;
  const { kind, grantor } = treaty;
  const other = grantor === a ? b : a;
  const description = kind !== "passage" ? treatyDescriptions[kind] : grantor === undefined
    ? "Both realms grant each other's troops passage through their territory."
    : `${factionName(grantor)} grants the troops of ${factionName(other)} passage through its territory.`;
  return { id: `${compact?.id ?? treaty.signedRound}/${kind}`, kind, title: treatyNames[kind], description,
    remaining: remainingRounds(round, ends),
    note: treaty.noticeBy !== undefined && Number.isFinite(expires) ? terminationNote(ends, treaty.noticeBy) : termNote(expires, compact) };
}

function cessationCompact(compacts: DiplomaticCompact[], kind: "peace" | "truce", expires: number) {
  return compacts.find(({ signedRound, terms }) => terms.some((term) => term.kind === "treaty" && term.treaty === kind
    && signedRound + term.duration === expires));
}

function tributeTerms(realm: RealmState, intel: RealmDiplomaticIntel, compact: DiplomaticCompact): ForeignRelationTerm[] {
  const isReport = intel.source === "report";
  const round = isReport ? intel.learnedRound : realm.round;
  return compact.tribute.flatMap(({ index, remaining, nextTurn }) => {
    const term = compact.terms[index];
    if (term?.kind !== "tribute" || remaining < 1) return [];
    const turns = isReport ? intel.payerTurns?.[term.from]
      : realm.factions.find(({ id, eliminated }) => id === term.from && !eliminated)?.turns;
    const queue = isReport ? intel.queue : realm.queue;
    const nextRound = turns === undefined || !queue ? undefined
      : round + Math.max(1, nextTurn - turns) - Number(queue.indexOf(term.from) > 0);
    const untilTermination = nextRound === undefined ? Infinity : (compact.termination?.effectiveRound ?? Infinity) - nextRound;
    const payments = Math.min(remaining, untilTermination);
    if (payments < 1) return [];
    const next = nextRound === undefined ? undefined : `Next payment at the start of the payer’s turn in round ${nextRound}.`;
    const termination = compact.termination && terminationNote(compact.termination.effectiveRound, compact.termination.by);
    const note = [next, termination].flatMap((sentence) => sentence ? [translate(sentence)] : []).join(" ");
    const payment = translate(tributeAmount(term.gold, term.resource));
    const from = factionName(term.from);
    const to = factionName(term.to);
    const description = term.resource ? `${from} delivers ${payment} to ${to} at the start of each of its turns.`
      : `${from} pays ${payment} to ${to} at the start of each of its turns.`;
    return [{ id: `${compact.id}/tribute/${index}`, kind: "tribute", title: term.resource ? `Deliveries · ${commodityNames[term.resource]}` : "Gold tribute",
      description,
      remaining: amount(payments, "payment"), note }];
  });
}

function hostageTerms(realm: RealmState, intel: RealmDiplomaticIntel, compact: DiplomaticCompact): ForeignRelationTerm[] {
  if (!compact.hostages?.length) return [];
  const isReport = intel.source === "report";
  const round = isReport ? intel.learnedRound : realm.round;
  const visible = isReport ? [] : realmHostages(realm, realm.player);
  return compact.hostages.flatMap((index) => {
    const term = compact.terms[index];
    if (term?.kind !== "hostage") return [];
    const custody = visible.find(({ id, factionId, holder, sinceRound, releaseRound }) => id === term.characterId
      && factionId === term.from && holder === term.to && sinceRound === compact.signedRound && releaseRound === sinceRound + term.turns);
    if (!isReport && !custody) return [];
    const ends = Math.min(custody?.releaseRound ?? compact.signedRound + term.turns, compact.termination?.effectiveRound ?? Infinity);
    if (ends <= round) return [];
    const name = custody?.name;
    return [{ id: `${compact.id}/hostage/${index}`, kind: "hostage", title: name ? `Hostage · ${name}` : "Dynastic hostage",
      description: `${factionName(term.from)} handed over a member of its dynasty to ${factionName(term.to)}.`,
      remaining: remainingRounds(round, ends),
      note: `Returns at the start of round ${ends}.` }];
  });
}

export function foreignRelationDetails(realm: RealmState, from: number, to: number, intel: RealmDiplomaticIntel): ForeignRelationDetails {
  const { pair, vassalage } = intel;
  const round = intel.source === "report" ? intel.learnedRound : realm.round;
  if (intel.quality === "partial") return { status: pair.status, terms: [] };
  if (pair.status === "war") return { status: "war", summary: warSummary(intel, from, to), terms: [] };

  const compacts = intel.compacts.filter(({ parties, status, termination }) => status === "active"
    && samePair(...parties, from, to) && (termination?.effectiveRound ?? Infinity) > round);
  const terms: ForeignRelationTerm[] = [];
  const truceExpires = pair.truceThrough === undefined ? Infinity : pair.truceThrough + 1;
  const truce = cessationCompact(compacts, "truce", truceExpires);
  const truceEnds = Math.min(truceExpires, truce?.termination?.effectiveRound ?? Infinity);
  const status = pair.status === "truce" && truceEnds > round ? "truce" : "peace";
  if (status === "truce") {
    terms.push({ id: "truce", kind: "truce", title: "Truce", description: vassalage
      ? "A vassal may break the truce to fight for independence." : "Both sides are barred from declaring war until the truce ends.",
      remaining: remainingRounds(round, truceEnds), note: termNote(truceExpires, truce) });
  } else if (pair.warAllowedRound !== undefined) {
    const peace = cessationCompact(compacts, "peace", pair.warAllowedRound);
    const ends = Math.min(pair.warAllowedRound, peace?.termination?.effectiveRound ?? Infinity);
    if (ends > round) terms.push({ id: "peace-protection", kind: "peace-protection", title: "Peace protection",
      description: vassalage ? "A vassal may break the peace to fight for independence."
        : "Both sides must wait for protection to expire before declaring war. Peace continues after protection ends.",
      remaining: remainingRounds(round, ends), note: termNote(pair.warAllowedRound, peace) });
  }

  if (vassalage && vassalage.independenceSince === undefined) {
    const { suzerain, vassal, tradeLevy, sinceRound } = vassalage;
    const levy = intel.source === "direct" && tradeLevy ? ` The vassal pays its suzerain ${tradeLevy}% of its trade revenue.` : "";
    terms.push({ id: "vassalage", kind: "vassalage", title: "Vassalage",
      description: `Suzerain: ${factionName(suzerain)}. Vassal: ${factionName(vassal)}.${levy}`,
      remaining: "Indefinite", note: `In effect since round ${sinceRound}.` });
  }

  for (const treaty of pair.treaties) {
    if (intel.source === "direct" && treaty.kind === "alliance" && realm.diplomacy.factionIds.length < 3) continue;
    const compact = compacts.find(({ id }) => id === treaty.compactId);
    if (treaty.compactId && !compact) continue;
    const term = peaceTreatyTerm(round, treaty, from, to, compact);
    if (term) terms.push(term);
  }
  for (const compact of compacts) terms.push(...tributeTerms(realm, intel, compact), ...hostageTerms(realm, intel, compact));
  return { status, terms };
}

export function hasBilateralObligation(realm: RealmState, from: number, to: number, intel: RealmDiplomaticIntel): boolean {
  return foreignRelationDetails(realm, from, to, intel).terms.some(({ kind }) => kind === "tribute" || kind === "hostage" || kind === "peace-protection");
}
