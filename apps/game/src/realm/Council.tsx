import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  AGREEMENTS, agreementAvailability, availableSkills, diplomaticStatus, realmCitiesIntel,
  getDiplomaticPair, HERO_TRAITS, heroAvailability, heroBattleEffects, heroRank, heroSight, LAND_UNITS,
  MAX_NEGOTIATION_COUNTERS, NAVAL_SHIPS, realmNegotiationQuote, realmRulerProfile, relationship, rulerTemperamentNames,
  realmIndependenceForecast, realmStartDisputes, realmVassalTradeLevy, realmVassalTradeRates, treatyTerminationAvailability,
  vassalageAvailability, vassalageBetween, warAvailability,
} from "@crownmere/simulation";
import type { Agreement, DiplomaticStatus, Hero, HeroBranch, NegotiationIntent, NegotiationOffer, NegotiationTerm,
  PeaceTreaty, RealmState, RealmVassalTradeRate } from "@crownmere/simulation";
import { Icon } from "../icons";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { Button, Crest, Dialog, factionColor, factionName, GulkaPortrait, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";
import { agreementIcons, agreementNames, pressureNames, TermsEditor, TermsList } from "./DiplomacyTerms";
import "./diplomacy-council.css";

const statusNames = { peace: "Мир", war: "Война", truce: "Перемирие" };
const statusIcons = { peace: "flag", war: "sword", truce: "guard" } as const;
const decisionText = {
  "invalid-party": "Держава выбыла или недоступна.",
  pending: "Совет ждёт ответа на другое предложение.",
  "already-offered": "В этом раунде вы уже обсуждали договор.",
  "wrong-status": "Договор недоступен при текущих отношениях.",
  "already-active": "Договор уже действует.",
  "partner-taken": "У одной из держав уже есть союзник.",
  "too-few-factions": "Для союза нужны хотя бы три державы.",
  "stale-request": "Предложение уже рассмотрено.",
  "war-protected": "Перемирие защищает от объявления войны.",
  vassalage: "Действующая вассальная связь препятствует этому действию.",
  "vassal-cycle": "Договор привёл бы к взаимному подчинению.",
  "suzerain-at-peace": "Нужны сведения о войне сюзерена с третьей державой.",
  "confirm-breach": "Война нарушит действующие обязательства.",
  "no-treaty": "У этой пары нет такого договора.",
  "already-ending": "Срок уже истекает или уведомление отправлено.",
};

const memoryNames: Record<string, string> = {
  history: "История держав",
  "trade-interception": "Перехват торговли",
  trade: "Торговая выплата", peace: "Подписание мира", declaration: "Объявление войны",
  "broken-agreement": "Нарушенное обязательство", reputation: "Репутация", capture: "Утраченный город",
  blockade: "Блокада", help: "Помощь союзника", refusal: "Отказ от предложения",
  negotiation: "Договорённость", threat: "Угроза", default: "Просроченная выплата", hostage: "Династический заложник",
};

const skillEffects = {
  general: ["+3 к начальной морали", "Ещё +2 к морали отрядов с составом ниже 75", "Ещё +3 к начальной морали"],
  admiral: ["Щит 2 каждому судну", "Ещё 2 щита судам в состоянии ниже 75", "Ещё 3 щита каждому судну"],
  logistics: ["+3 шага обзора", "Щит 3 при обороне города или причала", "Щит 3 действует во всех встречах"],
};

function attitudeName(value: number) {
  if (value <= -60) return "Враждебность";
  if (value <= -20) return "Неприязнь";
  if (value < 20) return "Нейтралитет";
  if (value < 60) return "Расположение";
  return "Дружба";
}

const signed = (value: number) => value > 0 ? `+${value}` : String(value);
const heraldry = (faction: number) => ({ "--diplomacy-faction": factionColor(faction) }) as CSSProperties;

function DiplomaticStatusSeal({ status, through }: { status: DiplomaticStatus; through?: number }) {
  return <span className="diplomacy-status" data-status={status}>
    <Icon name={statusIcons[status]} /> {statusNames[status]}{status === "truce" && through !== undefined && ` до раунда ${through}`}
  </span>;
}

function Envoy({ realm, faction, through, knownCities, compact = false }: {
  realm: RealmState; faction: number; through?: number; knownCities?: number; compact?: boolean;
}) {
  const ruler = realmRulerProfile(realm, faction);
  return <div className="diplomacy-envoy" data-compact={compact || undefined} style={heraldry(faction)}>
    <div className="diplomacy-portrait-frame">
      <EnvoyPortrait id={faction} />
      <Crest id={faction} />
    </div>
    <div className="diplomacy-envoy-details">
      <h3>{factionName(faction)}</h3>
      <DiplomaticStatusSeal status={diplomaticStatus(realm.diplomacy, realm.player, faction)} through={through} />
      {ruler && <div className="diplomacy-ruler">
        <p><strong>{ruler.name}</strong> · {ruler.regent ? "Регент" : "Правитель"}</p>
        <small>{rulerTemperamentNames[ruler.temperament]} · честь {ruler.honor}</small>
      </div>}
      {knownCities !== undefined && <small className="diplomacy-intel"><Icon name="city" /> Известных провинций {knownCities}</small>}
    </div>
  </div>;
}

function Attitude({ title, value }: { title: string; value: number }) {
  return <div className="diplomacy-attitude" data-attitude={value <= -20 ? "negative" : value >= 20 ? "positive" : "neutral"}>
    <div><dt>{title}</dt><dd>{attitudeName(value)} <b>{signed(value)}</b></dd></div>
    <span className="diplomacy-attitude-track" aria-hidden="true" style={{ "--score": `${(value + 100) / 2}%` } as CSSProperties} />
  </div>;
}

function DiplomaticNotice({ children, warning }: { children?: ReactNode; warning?: boolean }) {
  if (!children) return null;
  return <p className="diplomacy-notice" data-warning={warning || undefined} role="status">{children}</p>;
}

interface CouncilDraft {
  intent: NegotiationIntent;
  terms: NegotiationTerm[];
}

interface CouncilTermination {
  treaty: PeaceTreaty;
  compactId?: string;
}

export interface CouncilRelationsContext {
  target: number;
  openNegotiations: (factionId: number) => void;
}

export function Council({ realm, send, close, target, notice, renderRelations, onDispute }: {
  realm: RealmState; send: RealmSession["send"]; close: () => void; target?: number; notice: string;
  renderRelations?: (context: CouncilRelationsContext) => ReactNode;
  onDispute?: (provinceId: string) => void;
}) {
  const others = realm.factions.filter(({ id, eliminated, uprising }) => id !== realm.player && !eliminated
    && (!uprising || uprising.foundedRound !== undefined));
  const [pickedFaction, setPicked] = useState(target);
  const [section, setSection] = useState<"negotiations" | "relations">("negotiations");
  const [draft, setDraft] = useState<CouncilDraft | null>(null);
  const [war, setWar] = useState(false);
  const [termination, setTermination] = useState<CouncilTermination | null>(null);
  const picked = others.find(({ id }) => id === pickedFaction)?.id ?? others[0]?.id ?? 0;
  const player = realm.player;
  const pair = getDiplomaticPair(realm.diplomacy, player, picked);
  const canAct = realm.turn === player && realm.phase === "orders";
  const quote = draft ? realmNegotiationQuote(realm, player, picked, draft.terms, draft.intent) : null;
  const memories = realm.diplomacy.memories.filter(({ from, to }) => from === picked && to === player);
  const vassalage = vassalageBetween(realm.diplomacy, player, picked);
  const ourSuzerain = vassalage?.suzerain === picked;
  const ourVassal = vassalage?.vassal === picked;
  const independence = ourSuzerain && vassalage.independenceSince === undefined;
  const warOption = independence ? realmIndependenceForecast(realm, player, picked) : warAvailability(realm.diplomacy, player, picked);
  const targetStatus = diplomaticStatus(realm.diplomacy, player, picked);
  const knownCities = Object.values(realmCitiesIntel(realm, player)).filter((intel) => intel.status === "live" && intel.owner === picked).length;
  const compacts = (realm.diplomacy.compacts ?? []).filter(({ parties, status }) => status === "active" && parties.includes(player) && parties.includes(picked));
  const treaties = pair?.treaties.filter((treaty) => !treaty.compactId) ?? [];
  const offers = AGREEMENTS.filter((agreement) => targetStatus === "war"
    ? agreement === "peace" || agreement === "truce" : agreement !== "peace" && agreement !== "truce");
  const warClosed = !canAct || (!warOption.ok && warOption.reason !== "confirm-breach");
  const warRisk = warOption.reason === "confirm-breach" || compacts.length > 0;
  const terminationQuote = (treaty: PeaceTreaty) => treatyTerminationAvailability(realm.diplomacy, player, picked, treaty);
  const pendingCompact = compacts.find(({ id }) => id === termination?.compactId);
  const effectiveRound = realm.diplomacy.round + 2;
  const disputes = realmStartDisputes(realm.campaignStart, player, picked);
  const asSuzerain = vassalageAvailability(realm.diplomacy, player, picked);
  const asVassal = vassalageAvailability(realm.diplomacy, picked, player);
  const tradeLevy = realmVassalTradeLevy(realm, picked, player);

  function openNegotiations(factionId: number) {
    setPicked(factionId);
    setSection("negotiations");
  }

  function startDraft(intent: NegotiationIntent, treaty?: Agreement) {
    if (realm.tutorial && treaty) { if (send({ type: "offer", target: picked, treaty })) close(); return; }
    const selected = treaty ?? (targetStatus === "war" ? "truce" : undefined);
    const terms: NegotiationTerm[] = selected ? [{ kind: "treaty", treaty: selected, duration: selected === "peace" ? 1 : 3 }] : [];
    if (intent === "demand") terms.push({ kind: "tribute", from: picked, to: player, gold: 30, turns: 3 });
    setDraft({ intent, terms });
  }

  return <Dialog title={termination ? "Расторгнуть договор" : war ? (independence ? "Война за независимость" : "Объявление войны")
    : draft ? (draft.intent === "demand" ? "Ультиматум" : "Условия договора") : "Совет держав"}
    headerActions={!war && !draft && !termination && renderRelations
      ? <nav className="diplomacy-tabs" aria-label="Разделы Совета">
        <Button aria-pressed={section === "negotiations"} onClick={() => setSection("negotiations")}><Icon name="book" /> Переговоры</Button>
        <Button aria-pressed={section === "relations"} onClick={() => setSection("relations")}><Icon name="map" /> Связи</Button>
      </nav> : undefined}
    onClose={close} wide footer={war ? <>
      <Button onClick={() => setWar(false)}><Icon name="back" /> Назад</Button>
      <Button className="diplomacy-danger" primary onClick={() => {
        if (send({ type: independence ? "independence" : "war", target: picked, confirmBreach: true })) close();
      }}>
        <Icon name="sword" /> {independence ? "Начать восстание" : "Подтвердить войну"}
      </Button>
    </> : termination ? <>
      <Button onClick={() => setTermination(null)}><Icon name="back" /> Назад</Button>
      <Button primary disabled={!canAct || !terminationQuote(termination.treaty).ok}
        onClick={() => { if (send({ type: "terminate-treaty", target: picked, treaty: termination.treaty })) setTermination(null); }}>
        <Icon name="flag" /> Отправить уведомление
      </Button>
    </> : draft ? <>
      <Button onClick={() => setDraft(null)}><Icon name="back" /> Назад</Button>
      <Button primary disabled={!canAct || !quote?.ok}
        onClick={() => { if (send({ type: "negotiate", target: picked, terms: draft.terms, intent: draft.intent })) close(); }}>
        <Icon name={draft.intent === "demand" ? "flag" : "arrow"} />
        {draft.intent === "demand" ? "Выдвинуть ультиматум" : "Отправить предложение"}
      </Button>
    </> : undefined}>
    <div className="diplomacy-room">
      {!war && !draft && !termination && section === "relations" && renderRelations ? renderRelations({ target: picked, openNegotiations })
        : !picked ? <p className="diplomacy-empty">Другие державы выбыли.</p>
          : termination ? <div className="diplomacy-workspace">
            <Envoy realm={realm} faction={picked} through={pair?.truceThrough} compact />
            <div className="diplomacy-war-report">
              <h3><Icon name="flag" /> {pendingCompact ? "Досрочное прекращение пакета" : agreementNames[termination.treaty]}</h3>
              <ul>
                <li>Обязательства действуют до конца раунда {effectiveRound - 1}.</li>
                <li>{pendingCompact ? "Все условия пакета прекратятся" : "Договор прекратится"} с раунда {effectiveRound}.</li>
                {!!pendingCompact?.tribute.some(({ remaining }) => remaining > 0) && <li>Оставшиеся выплаты отменятся.</li>}
                {!!pendingCompact?.hostages?.length && <li>Заложники вернутся домой.</li>}
                <li>Отношение другой державы ухудшится при уведомлении.</li>
              </ul>
              <DiplomaticNotice warning>{notice}</DiplomaticNotice>
            </div>
          </div>
          : war ? <div className="diplomacy-workspace">
            <Envoy realm={realm} faction={picked} through={pair?.truceThrough} compact />
            <div className="diplomacy-war-report">
              <h3><Icon name="sword" /> Последствия войны</h3>
              <ul><li>Гостевые армии покинут чужие владения.</li>
                {independence && <li>Заключите мир или перемирие с сюзереном после начала войны, чтобы закрепить независимость.</li>}
                <li>Защитник сможет призвать союзника. Если тот вступит в войну, его ближайшие армии смогут прийти на помощь.</li>
                {!!(pair?.treaties.length || compacts.length) && <li>Договоры и выплаты прекратятся. Нарушение обязательств ухудшит отношения и снизит честь.</li>}
              </ul>
              <DiplomaticNotice warning>{notice}</DiplomaticNotice>
            </div>
          </div> : draft ? <div className="diplomacy-workspace">
            <aside className="diplomacy-brief">
              <Envoy realm={realm} faction={picked} through={pair?.truceThrough} compact />
              {draft.intent === "demand" && <div className="diplomacy-pressure">
                <strong><Icon name="flag" /> У границы</strong>
                <p>{pressureNames[quote?.pressure ?? "unknown"]}. Отказ оставляет решение о войне за вами.</p>
              </div>}
              <DiplomaticNotice warning={!!quote?.error}>{notice || (draft.terms.length > 0 && (quote?.error || quote?.warning))}</DiplomaticNotice>
            </aside>
            <TermsEditor realm={realm} other={picked} intent={draft.intent} terms={draft.terms} change={(terms) => setDraft({ ...draft, terms })} />
          </div> : <>
            {others.length > 1 && <nav className="diplomacy-factions" aria-label="Державы">
              {others.map((other) => {
                const relation = vassalageBetween(realm.diplomacy, player, other.id);
                const label = relation?.suzerain === other.id ? "Ваш сюзерен" : relation?.vassal === other.id ? "Ваш вассал"
                  : statusNames[diplomaticStatus(realm.diplomacy, player, other.id)];
                return <Button key={other.id} aria-pressed={picked === other.id} onClick={() => setPicked(other.id)} style={heraldry(other.id)}>
                  <Crest id={other.id} /><span><b>{factionName(other.id)}</b><small>{label}</small></span>
                </Button>;
              })}
            </nav>}
            <div className="diplomacy-overview">
              <section className="diplomacy-dossier" aria-label="Дипломатические отношения">
                <Envoy realm={realm} faction={picked} through={pair?.truceThrough} knownCities={knownCities} />
                {vassalage && <p className="diplomacy-vassal-seal"><Icon name="flag" /> {ourSuzerain ? "Ваш сюзерен" : "Ваш вассал"}
                  {vassalage.independenceSince !== undefined && " · Война за независимость"}</p>}
                {ourSuzerain && !!vassalage?.tradeLevy && vassalage.independenceSince === undefined
                  && <p>Дань с выручки от торговли · {vassalage.tradeLevy}%</p>}
                <dl className="diplomacy-attitudes">
                  <Attitude title="Их отношение к нам" value={relationship(realm.diplomacy, picked, player)} />
                  <Attitude title="Наше отношение к ним" value={relationship(realm.diplomacy, player, picked)} />
                </dl>
                {memories.length > 0 && <details className="diplomacy-fold">
                  <summary><Icon name="book" /> Что повлияло на отношения</summary>
                  <ul className="diplomacy-memory-list">{memories.map((entry) => <li key={entry.id}>
                    <span>{memoryNames[entry.kind]}<small>До раунда {entry.through}</small></span>
                    <b data-negative={entry.amount < 0 || undefined}>{signed(entry.amount)}</b>
                  </li>)}</ul>
                </details>}
                {disputes.length > 0 && <details className="diplomacy-fold">
                  <summary><Icon name="map" /> Нерешённые споры</summary>
                  <ul className="opening-dispute-list">{disputes.map(({ id, from, against, text, provinceId }) => <li key={id}>
                    <small>{factionName(from)} → {factionName(against)}</small><p>{text}</p>
                    {provinceId && onDispute && <Button onClick={() => onDispute(provinceId)}><Icon name="map" />{provinceName(provinceId)}</Button>}
                  </li>)}</ul>
                </details>}
              </section>
              <section className="diplomacy-actions" aria-label="Решения Совета">
                <div className="diplomacy-actions-heading">
                  <h3><Icon name="book" /> Договоры</h3>
                  <div className="diplomacy-war-entry">
                    <Button className="diplomacy-danger" disabled={warClosed} title={warOption.reason && decisionText[warOption.reason]}
                      onClick={() => setWar(true)}><Icon name="sword" /> {independence ? "Бороться за независимость" : "Объявить войну"}</Button>
                    <small>{targetStatus === "war" ? "Война уже идёт" : !canAct ? "Доступно в свой ход"
                      : warRisk ? "Нарушит обязательства" : warOption.reason && decisionText[warOption.reason]}</small>
                  </div>
                </div>
                <div className="diplomacy-treaties" aria-label="Доступные договоры">
                  {offers.map((agreement) => {
                    const available = agreementAvailability(realm.diplomacy, player, picked, agreement);
                    return <Button key={agreement} title={available.reason && decisionText[available.reason]} disabled={!canAct || !available.ok}
                      onClick={() => startDraft("offer", agreement)}><Icon name={agreementIcons[agreement]} />{agreementNames[agreement]}</Button>;
                  })}
                </div>
                {!realm.tutorial && <div className="diplomacy-primary-actions">
                  <Button primary disabled={!canAct} onClick={() => startDraft("offer")}><Icon name="book" /> Составить договор</Button>
                  <Button className="diplomacy-demand" disabled={!canAct} onClick={() => startDraft("demand")}><Icon name="flag" /> Выдвинуть требования</Button>
                </div>}
                {!realm.tutorial && (ourVassal && vassalage.independenceSince === undefined || !vassalage && targetStatus === "peace")
                  && <details className="diplomacy-fold diplomacy-vassal-actions">
                    <summary><Icon name="flag" /> Вассалитет</summary>
                    {ourVassal ? <>
                      <label className="diplomacy-levy-select">Дань с торговли
                        <select disabled={!canAct || !!tradeLevy.reason} value={tradeLevy.percent} onChange={(event) => {
                          send({ type: "set-vassal-trade-levy", target: picked, percent: Number(event.target.value) as RealmVassalTradeRate });
                        }}>
                          {realmVassalTradeRates.map((percent) => <option key={percent} value={percent}>{percent ? `${percent}% выручки` : "Без дани"}</option>)}
                        </select>
                      </label>
                      <small>Доля с морской и сухопутной выручки и продаж по контрактам.</small>
                      <Button disabled={!canAct} onClick={() => send({ type: "release-vassal", target: picked })}>Освободить вассала</Button>
                    </> : <>
                      <Button disabled={!canAct || realm.firstOrder || !asSuzerain.ok}
                        title={asSuzerain.reason && decisionText[asSuzerain.reason]} onClick={() => send({ type: "propose-vassalage", target: picked, as: "suzerain" })}>
                        Предложить стать вассалом
                      </Button>
                      <Button disabled={!canAct || realm.firstOrder || !asVassal.ok}
                        title={asVassal.reason && decisionText[asVassal.reason]} onClick={() => send({ type: "propose-vassalage", target: picked, as: "vassal" })}>
                        Признать их сюзеренитет
                      </Button>
                    </>}
                  </details>}
                {(compacts.length > 0 || treaties.length > 0) && <section className="diplomacy-obligations" aria-label="Действующие обязательства">
                  {compacts.map((compact) => {
                    const terminable = pair?.treaties.find(({ compactId, kind }) => compactId === compact.id && terminationQuote(kind).ok);
                    return <details className="diplomacy-fold" key={compact.id}>
                      <summary><Icon name="guard" /> Договор раунда {compact.signedRound}
                        {compact.termination && <small>Прекращается в раунде {compact.termination.effectiveRound}</small>}
                      </summary>
                      <TermsList realm={realm} terms={compact.terms} />
                      {compact.tribute.map((payment) => <p key={payment.index}>Осталось платежей {payment.remaining}</p>)}
                      {compact.termination && <p>Уведомление от державы «{factionName(compact.termination.by)}».</p>}
                      {terminable && <Button disabled={!canAct} onClick={() => setTermination({ treaty: terminable.kind, compactId: compact.id })}>
                        Расторгнуть пакет
                      </Button>}
                    </details>;
                  })}
                  {treaties.map((treaty) => {
                    const available = terminationQuote(treaty.kind);
                    return <div className="diplomacy-treaty-active" key={treaty.kind}>
                      <div><strong>{agreementNames[treaty.kind]}</strong><small>{treaty.terminatesAfter !== undefined
                        ? `Действует до конца раунда ${treaty.terminatesAfter}` : `Ратифицирован в раунде ${treaty.signedRound}`}</small></div>
                      <Button disabled={!canAct || !available.ok} title={available.reason && decisionText[available.reason]}
                        onClick={() => setTermination({ treaty: treaty.kind })}>Расторгнуть</Button>
                    </div>;
                  })}
                </section>}
                <DiplomaticNotice>{notice}</DiplomaticNotice>
              </section>
            </div>
          </>}
    </div>
  </Dialog>;
}

function IncomingNegotiation({ request, realm, send, notice }: {
  request: NegotiationOffer; realm: RealmState; send: RealmSession["send"]; notice: string;
}) {
  const [terms, setTerms] = useState<NegotiationTerm[] | null>(null);
  const quote = terms ? realmNegotiationQuote(realm, realm.player, request.from, terms) : null;
  const changed = terms && (JSON.stringify(terms) !== JSON.stringify(request.terms) || request.intent === "demand");
  const title = terms ? "Встречное предложение" : request.counterOf ? "Встречные условия"
    : request.intent === "demand" ? "Ультиматум" : "Предложение Совета";
  return <Dialog title={title} blocked wide footer={terms ? <>
    <Button onClick={() => setTerms(null)}><Icon name="back" /> Назад</Button>
    <Button primary disabled={!quote?.ok || !changed} onClick={() => send({
      type: "answer-negotiation", id: request.id, response: { kind: "counter", terms },
    })}><Icon name="arrow" /> Отправить встречное</Button>
  </> : <>
    <Button className="diplomacy-demand" onClick={() => send({ type: "answer-negotiation", id: request.id, response: { kind: "reject" } })}>
      <Icon name="close" /> Отклонить
    </Button>
    <Button disabled={request.exchange >= MAX_NEGOTIATION_COUNTERS} onClick={() => setTerms(request.terms)}><Icon name="book" /> Встречное</Button>
    <Button primary onClick={() => send({ type: "answer-negotiation", id: request.id, response: { kind: "accept" } })}>
      <Icon name="check" /> Принять
    </Button>
  </>}>
    <div className="diplomacy-room diplomacy-workspace">
      <aside className="diplomacy-brief">
        <Envoy realm={realm} faction={request.from} compact />
        {request.exchange > 0 && <small className="diplomacy-exchange">Встречные предложения {request.exchange} из {MAX_NEGOTIATION_COUNTERS}</small>}
        <DiplomaticNotice warning={!!quote?.error}>{notice || quote?.error || quote?.warning}</DiplomaticNotice>
      </aside>
      {terms ? <TermsEditor realm={realm} other={request.from} intent="offer" terms={terms} change={setTerms} />
        : <TermsList terms={request.terms} realm={realm} />}
    </div>
  </Dialog>;
}

export function IncomingCouncil({ realm, send, notice }: { realm: RealmState; send: RealmSession["send"]; notice: string }) {
  const packageOffer = realm.diplomacy.negotiation;
  if (packageOffer?.to === realm.player) return <IncomingNegotiation key={packageOffer.id} request={packageOffer} realm={realm} send={send} notice={notice} />;
  const request = realm.diplomacy.pending;
  if (!request) return null;
  if (request.kind === "vassalage" && request.to === realm.player) {
    return <Dialog title="Предложение о вассалитете" blocked wide footer={<>
      <Button onClick={() => send({ type: "answer-vassalage", id: request.id, accept: false })}><Icon name="close" /> Отклонить</Button>
      <Button primary onClick={() => send({ type: "answer-vassalage", id: request.id, accept: true })}><Icon name="check" /> Принять</Button>
    </>}>
      <div className="diplomacy-room diplomacy-workspace">
        <Envoy realm={realm} faction={request.from} compact />
        <div className="diplomacy-message"><h3><Icon name="flag" />Вассалитет</h3>
          <p>Держава «{factionName(request.vassal)}» признает державу «{factionName(request.suzerain)}» своим сюзереном. Вассал сохранит управление своими городами и войсками.</p>
          <DiplomaticNotice>{notice}</DiplomaticNotice>
        </div>
      </div>
    </Dialog>;
  }
  if (request.kind === "offer" && request.to === realm.player) {
    return <Dialog title="Предложение Совета" blocked wide footer={<>
      <Button onClick={() => send({ type: "answer-offer", id: request.id, accept: false })}><Icon name="close" /> Отклонить</Button>
      <Button primary onClick={() => send({ type: "answer-offer", id: request.id, accept: true })}><Icon name="check" /> Принять</Button>
    </>}>
      <div className="diplomacy-room diplomacy-workspace">
        <Envoy realm={realm} faction={request.from} compact />
        <div className="diplomacy-message"><h3><Icon name={agreementIcons[request.treaty]} />{agreementNames[request.treaty]}</h3>
          {request.treaty === "trade" && <p>Обе стороны получат по 8 золота при действующих торговых путях.</p>}
          <DiplomaticNotice>{notice}</DiplomaticNotice>
        </div>
      </div>
    </Dialog>;
  }
  if (request.kind === "call" && (request.stage === "invite" ? request.defender : request.ally) === realm.player) {
    const invite = request.stage === "invite";
    return <Dialog title={invite ? "Призвать союзника?" : "Оборонительный призыв"} blocked wide footer={<>
      <Button onClick={() => send({ type: "answer-call", id: request.id, accept: false })}>Отказаться</Button>
      <Button primary onClick={() => send({ type: "answer-call", id: request.id, accept: true, confirmBreach: true })}>
        <Icon name="guard" />{invite ? "Призвать" : "Вступить"}
      </Button>
    </>}>
      <div className="diplomacy-room diplomacy-workspace">
        <Envoy realm={realm} faction={invite ? request.ally : request.defender} compact />
        <div className="diplomacy-message"><h3><Icon name="sword" /> Объявлена война</h3>
          <p>Держава «{factionName(request.aggressor)}» объявила войну державе «{factionName(request.defender)}». {invite
            ? `Можно обратиться за помощью к державе «${factionName(request.ally)}».` : "Участие означает вступление в войну."}</p>
          <DiplomaticNotice>{notice}</DiplomaticNotice>
        </div>
      </div>
    </Dialog>;
  }
  return null;
}

export function Commander({ hero, realm, send, close }: {
  hero: Hero; realm: RealmState; send: RealmSession["send"]; close: () => void;
}) {
  const [planned, setPlanned] = useState<HeroBranch | null>(null);
  const canLearn = hero.factionId === realm.player && realm.turn === realm.player && realm.phase === "orders"
    && hero.groupId !== null && availableSkills(hero) > 0;
  const ownTurn = realm.factions.find(({ id }) => id === hero.factionId)?.turns ?? 0;
  const availability = heroAvailability(hero, ownTurn);
  const branchName = (branch: HeroBranch) => branch === "logistics" ? "Логистика" : hero.profession === "admiral" ? "Море" : "Командование";
  const army = realm.armies.find(({ id }) => id === hero.groupId);
  const fleet = realm.fleets.find(({ id }) => id === hero.groupId);
  const fieldUnit = army?.units[0];
  const ship = fleet?.ships[0];
  const name = fieldUnit ? LAND_UNITS[fieldUnit.kind].name : ship ? NAVAL_SHIPS[ship.kind].name : null;
  const previewHero = planned ? { ...hero, skills: { ...hero.skills, [planned]: hero.skills[planned] + 1 } } : null;
  const sample = { strength: fieldUnit?.strength ?? ship?.condition ?? 100, morale: fieldUnit && LAND_UNITS[fieldUnit.kind].morale, defendingHome: true };
  const currentEffects = heroBattleEffects(hero, sample);
  const nextEffects = heroBattleEffects(previewHero, sample);
  const baseSight = hero.profession === "admiral" ? 60 : hero.factionId === 4 ? 54 : 48;
  const isGulka = hero.factionId === 1 && hero.name === "Гулка";

  return <Dialog title={hero.name} onClose={close} compact>
    <div className="commander-sheet">
      <aside className="commander-identity">
        {isGulka ? <GulkaPortrait className="commander-portrait" /> : <Crest id={hero.factionId} size="large" />}
        <div>
          <strong>{hero.profession === "general" ? "Полководец" : "Адмирал"} · Ранг {heroRank(hero)}</strong>
          <small>{availability === "assigned" ? "В строю" : availability === "ready" ? "В резерве" : `Возвращение в ход ${hero.woundedUntil ?? hero.availableTurn}`}</small>
        </div>
        <dl className="realm-data">
          <div><dt>Опыт</dt><dd>{hero.experience} / 12</dd></div>
          <div><dt>{HERO_TRAITS[hero.trait]}</dt><dd>{hero.traitCompleted ? "Выполнено" : "Открыто"}</dd></div>
        </dl>
        <progress value={hero.experience} max={12} aria-label="Опыт командира" />
      </aside>
      <section className="commander-development">
        <header><h3>Развитие</h3><span>Свободные ступени <b>{availableSkills(hero)}</b></span></header>
        {(["profession", "logistics"] as const).map((branch) => <div className="skill-row" key={branch}>
          <strong>{branchName(branch)}</strong>
          <div className="skill-track">{[0, 1, 2].map((step) => <Button key={step}
            disabled={!canLearn || step !== hero.skills[branch]}
            aria-pressed={planned === branch && step === hero.skills[branch]}
            title={skillEffects[branch === "logistics" ? "logistics" : hero.profession][step]}
            onClick={() => setPlanned(branch)}>
            {step < hero.skills[branch] ? "✓ " : ""}{["I", "II", "III"][step]}</Button>)}</div>
        </div>)}
        {planned && <div className="council-preview"><p>{skillEffects[planned === "logistics" ? "logistics" : hero.profession][hero.skills[planned]]}</p>
          {previewHero && <dl className="realm-data">
            {name && currentEffects.morale !== nextEffects.morale && <div><dt>{name} · мораль</dt><dd>{currentEffects.morale} → {nextEffects.morale}</dd></div>}
            {name && currentEffects.shield !== nextEffects.shield && <div><dt>{name} · щит в обороне</dt><dd>{currentEffects.shield} → {nextEffects.shield}</dd></div>}
            {heroSight(hero, baseSight) !== heroSight(previewHero, baseSight) && <div><dt>Радиус обзора</dt><dd>{heroSight(hero, baseSight)} → {heroSight(previewHero, baseSight)}</dd></div>}
          </dl>}
          <Button primary disabled={!canLearn} onClick={() => { if (send({ type: "learn-skill", heroId: hero.id, branch: planned })) setPlanned(null); }}>Выучить ступень</Button></div>}
      </section>
    </div>
  </Dialog>;
}
