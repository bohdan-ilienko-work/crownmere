import { getDiplomaticPair, realmFactionIdentity, realmHostages, realmWarHeadline, vassalageBetween } from "@crownmere/simulation";
import type { Agreement, DiplomaticCompact, DiplomaticStatus, PeaceTreaty, RealmState, Treaty } from "@crownmere/simulation";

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
  trade: "Торговый договор", nonaggression: "Ненападение", passage: "Право прохода", alliance: "Оборонительный союз",
};

const treatyDescriptions: Record<Exclude<PeaceTreaty, "passage">, string> = {
  trade: "Державы могут торговать друг с другом и получать доход от работающих портов.",
  nonaggression: "Стороны обязуются не объявлять друг другу войну.",
  alliance: "В случае нападения сторона может призвать союзника на помощь.",
};

const russianPlural = new Intl.PluralRules("ru");
const factionName = (id: number) => realmFactionIdentity(id)?.name ?? String(id);

function amount(value: number, forms: [string, string, string]) {
  const form = russianPlural.select(value);
  return `${value} ${forms[form === "one" ? 0 : form === "few" ? 1 : 2]}`;
}

function remainingRounds(round: number, expires: number) {
  return Number.isFinite(expires) ? amount(expires - round, ["раунд", "раунда", "раундов"]) : "Бессрочно";
}

function samePair(from: number, to: number, a: number, b: number) {
  return (from === a && to === b) || (from === b && to === a);
}

function warSummary(realm: RealmState, a: number, b: number) {
  const relation = vassalageBetween(realm.diplomacy, a, b);
  if (relation?.independenceSince !== undefined) {
    const { suzerain, vassal, independenceSince } = relation;
    return `Вассал «${factionName(vassal)}» начал войну за независимость от державы «${factionName(suzerain)}» в раунде ${independenceSince}.`;
  }
  const { history } = realm.diplomacy;
  for (let index = history.length - 1; index >= 0; index--) {
    const { kind, from, to, round } = history[index];
    if (!samePair(from, to, a, b)) continue;
    if (kind === "founding-war") return "Державы воюют с начала кампании.";
    if (kind === "uprising") return `Война началась с восстания в раунде ${round}.`;
    if (kind === "war") return `${realmWarHeadline(from, to)} Раунд ${round}.`;
  }
}

function terminationNote(effectiveRound: number, by?: number) {
  return by === undefined ? `Прекращается с начала раунда ${effectiveRound}.`
    : `Держава «${factionName(by)}» расторгает соглашение с начала раунда ${effectiveRound}.`;
}

function termNote(expires: number, compact?: DiplomaticCompact) {
  const termination = compact?.termination;
  if (termination && termination.effectiveRound <= expires) return terminationNote(termination.effectiveRound, termination.by);
  return Number.isFinite(expires) ? `Действует по раунд ${expires - 1} включительно.` : undefined;
}

function peaceTreatyTerm(realm: RealmState, treaty: Treaty, a: number, b: number, compact?: DiplomaticCompact): ForeignRelationTerm | undefined {
  const expires = treaty.terminatesAfter === undefined ? Infinity : treaty.terminatesAfter + 1;
  const ends = Math.min(expires, compact?.termination?.effectiveRound ?? Infinity);
  if (ends <= realm.round || (treaty.kind === "alliance" && realm.diplomacy.factionIds.length < 3)) return undefined;
  const { kind, grantor } = treaty;
  const other = grantor === a ? b : a;
  const description = kind !== "passage" ? treatyDescriptions[kind] : grantor === undefined
    ? "Обе державы пропускают войска друг друга через свои земли."
    : `Держава «${factionName(grantor)}» пропускает войска державы «${factionName(other)}» через свои земли.`;
  return { id: `${compact?.id ?? treaty.signedRound}/${kind}`, kind, title: treatyNames[kind], description,
    remaining: remainingRounds(realm.round, ends),
    note: treaty.noticeBy !== undefined && Number.isFinite(expires) ? terminationNote(ends, treaty.noticeBy) : termNote(expires, compact) };
}

function cessationCompact(compacts: DiplomaticCompact[], kind: "peace" | "truce", expires: number) {
  return compacts.find(({ signedRound, terms }) => terms.some((term) => term.kind === "treaty" && term.treaty === kind
    && signedRound + term.duration === expires));
}

function tributeTerms(realm: RealmState, compact: DiplomaticCompact): ForeignRelationTerm[] {
  return compact.tribute.flatMap(({ index, remaining, nextTurn }) => {
    const term = compact.terms[index];
    if (term?.kind !== "tribute" || remaining < 1) return [];
    const payer = realm.factions.find(({ id }) => id === term.from);
    if (!payer || payer.eliminated) return [];
    const getsTurnThisRound = realm.queue.indexOf(term.from) > 0;
    const nextRound = realm.round + Math.max(1, nextTurn - payer.turns) - Number(getsTurnThisRound);
    const untilTermination = (compact.termination?.effectiveRound ?? Infinity) - nextRound;
    const payments = Math.min(remaining, untilTermination);
    if (payments < 1) return [];
    const next = `Следующая выплата в начале хода плательщика в раунде ${nextRound}.`;
    const note = compact.termination ? `${next} ${terminationNote(compact.termination.effectiveRound, compact.termination.by)}` : next;
    return [{ id: `${compact.id}/tribute/${index}`, kind: "tribute", title: "Дань",
      description: `Держава «${factionName(term.from)}» платит державе «${factionName(term.to)}» ${term.gold} золота в начале каждого своего хода.`,
      remaining: amount(payments, ["платёж", "платежа", "платежей"]), note }];
  });
}

function hostageTerms(realm: RealmState, compact: DiplomaticCompact, maySeeNames: boolean): ForeignRelationTerm[] {
  if (!compact.hostages?.length) return [];
  const visible = maySeeNames ? realmHostages(realm, realm.player) : [];
  return compact.hostages.flatMap((index) => {
    const term = compact.terms[index];
    if (term?.kind !== "hostage") return [];
    const member = realm.dynasties?.find(({ factionId }) => factionId === term.from)?.members.find(({ id }) => id === term.characterId);
    const custody = member?.hostage;
    if (!custody || member.death || custody.holder !== term.to || custody.sinceRound !== compact.signedRound
      || custody.releaseRound !== compact.signedRound + term.turns) return [];
    const ends = Math.min(custody.releaseRound, compact.termination?.effectiveRound ?? Infinity);
    if (ends <= realm.round) return [];
    const name = visible.find(({ id, factionId, holder }) => id === term.characterId && factionId === term.from && holder === term.to)?.name;
    return [{ id: `${compact.id}/hostage/${index}`, kind: "hostage", title: name ? `Заложник · ${name}` : "Династический заложник",
      description: `Держава «${factionName(term.from)}» передала члена своей династии державе «${factionName(term.to)}».`,
      remaining: remainingRounds(realm.round, ends),
      note: `Возвращение в начале раунда ${ends}.` }];
  });
}

export function foreignRelationDetails(realm: RealmState, from: number, to: number): ForeignRelationDetails {
  const { diplomacy, round } = realm;
  const isLive = (id: number) => diplomacy.factionIds.includes(id) && realm.factions.some((faction) => faction.id === id
    && !faction.eliminated && (!faction.uprising || faction.uprising.foundedRound !== undefined));
  const pair = from !== to && isLive(from) && isLive(to) ? getDiplomaticPair(diplomacy, from, to) : undefined;
  if (!pair) return { status: "peace", terms: [] };
  if (pair.status === "war") return { status: "war", summary: warSummary(realm, from, to), terms: [] };

  const compacts = (diplomacy.compacts ?? []).filter(({ parties, status, termination }) => status === "active"
    && samePair(...parties, from, to) && (termination?.effectiveRound ?? Infinity) > round);
  const terms: ForeignRelationTerm[] = [];
  const truceExpires = pair.truceThrough === undefined ? Infinity : pair.truceThrough + 1;
  const truce = cessationCompact(compacts, "truce", truceExpires);
  const truceEnds = Math.min(truceExpires, truce?.termination?.effectiveRound ?? Infinity);
  const status = pair.status === "truce" && truceEnds > round ? "truce" : "peace";
  if (status === "truce") {
    terms.push({ id: "truce", kind: "truce", title: "Перемирие", description: "Ни одна из сторон не может объявить войну до окончания перемирия.",
      remaining: remainingRounds(round, truceEnds), note: termNote(truceExpires, truce) });
  } else if (pair.warAllowedRound !== undefined) {
    const peace = cessationCompact(compacts, "peace", pair.warAllowedRound);
    const ends = Math.min(pair.warAllowedRound, peace?.termination?.effectiveRound ?? Infinity);
    if (ends > round) terms.push({ id: "peace-protection", kind: "peace-protection", title: "Защита мира",
      description: "Стороны не могут объявлять войну до окончания срока защиты. После этого сохраняется мир.",
      remaining: remainingRounds(round, ends), note: termNote(pair.warAllowedRound, peace) });
  }

  const vassalage = vassalageBetween(diplomacy, from, to);
  const playerParticipates = realm.player === from || realm.player === to;
  if (vassalage && vassalage.independenceSince === undefined) {
    const { suzerain, vassal, tradeLevy, sinceRound } = vassalage;
    const levy = playerParticipates && tradeLevy ? ` Вассал перечисляет сюзерену ${tradeLevy}% торговой выручки.` : "";
    terms.push({ id: "vassalage", kind: "vassalage", title: "Вассалитет",
      description: `Сюзерен — «${factionName(suzerain)}». Вассал — «${factionName(vassal)}».${levy}`,
      remaining: "Бессрочно", note: `Действует с раунда ${sinceRound}.` });
  }

  for (const treaty of pair.treaties) {
    const compact = compacts.find(({ id }) => id === treaty.compactId);
    if (treaty.compactId && !compact) continue;
    const term = peaceTreatyTerm(realm, treaty, from, to, compact);
    if (term) terms.push(term);
  }
  for (const compact of compacts) terms.push(...tributeTerms(realm, compact), ...hostageTerms(realm, compact, playerParticipates));
  return { status, terms };
}

export function hasBilateralObligation(realm: RealmState, from: number, to: number): boolean {
  return foreignRelationDetails(realm, from, to).terms.some(({ kind }) => kind === "tribute" || kind === "hostage" || kind === "peace-protection");
}
