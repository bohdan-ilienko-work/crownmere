import { useState } from "react";
import {
  AGREEMENTS, agreementAvailability, availableSkills, diplomaticStatus, realmCitiesIntel,
  getDiplomaticPair, HERO_TRAITS, heroAvailability, heroBattleEffects, heroRank, heroSight, LAND_UNITS,
  MAX_NEGOTIATION_COUNTERS, NAVAL_SHIPS, realmNegotiationQuote, realmRulerProfile, relationship, rulerTemperamentNames, warAvailability,
} from "@crownmere/simulation";
import type { Agreement, Hero, HeroBranch, NegotiationIntent, NegotiationOffer, NegotiationTerm, RealmState } from "@crownmere/simulation";
import { Button, Crest, Dialog, factionName, GulkaPortrait } from "./ui";
import type { RealmSession } from "./useRealm";

import { agreementNames, pressureNames, TermsEditor, TermsList } from "./DiplomacyTerms";

const statusNames = { peace: "Мир", war: "Война", truce: "Перемирие" };
const decisionText = {
  "invalid-party": "Держава выбыла или недоступна.",
  pending: "Совет ждёт ответа на другое предложение.",
  "already-offered": "В этом раунде вы уже обсуждали договор.",
  "wrong-status": "Договор недоступен при текущих отношениях.",
  "already-active": "Договор уже действует.",
  "partner-taken": "У одной из держав уже есть партнёр.",
  "too-few-factions": "Для союза нужны хотя бы три державы.",
  "stale-request": "Предложение уже рассмотрено.",
  "war-protected": "Перемирие защищает от объявления войны.",
  "confirm-breach": "Потребуется подтвердить нарушение обязательств.",
  "no-treaty": "У этой пары нет такого договора.",
  "already-ending": "Уведомление уже отправлено.",
};

const memoryNames: Record<string, string> = {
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

interface CouncilDraft {
  intent: NegotiationIntent;
  terms: NegotiationTerm[];
}

export function Council({ realm, send, close, target, notice }: {
  realm: RealmState; send: RealmSession["send"]; close: () => void; target?: number; notice: string;
}) {
  const others = realm.factions.filter(({ id, eliminated }) => id !== realm.player && !eliminated);
  const [picked, setPicked] = useState(target ?? others[0]?.id ?? 0);
  const [draft, setDraft] = useState<CouncilDraft | null>(null);
  const [war, setWar] = useState(false);
  const player = realm.player;
  const pair = getDiplomaticPair(realm.diplomacy, player, picked);
  const canAct = realm.turn === player && realm.phase === "orders";
  const quote = draft ? realmNegotiationQuote(realm, player, picked, draft.terms, draft.intent) : null;
  const memories = realm.diplomacy.memories.filter(({ from, to }) => from === picked && to === player);
  const warOption = warAvailability(realm.diplomacy, player, picked);
  const targetStatus = diplomaticStatus(realm.diplomacy, player, picked);
  const targetRealm = others.find(({ id }) => id === picked);
  const knownCities = Object.values(realmCitiesIntel(realm, player)).filter((intel) => intel.status === "live" && intel.owner === picked).length;
  const ruler = realmRulerProfile(realm, picked);
  const attitude = relationship(realm.diplomacy, picked, player);
  const ownAttitude = relationship(realm.diplomacy, player, picked);
  const compacts = (realm.diplomacy.compacts ?? []).filter(({ parties, status }) => status === "active" && parties.includes(player) && parties.includes(picked));
  const offers = AGREEMENTS.filter((agreement) => targetStatus === "war"
    ? agreement === "peace" || agreement === "truce" : agreement !== "peace" && agreement !== "truce");
  const warClosed = !canAct || (!warOption.ok && warOption.reason !== "confirm-breach");

  function startDraft(intent: NegotiationIntent, treaty?: Agreement) {
    if (realm.tutorial && treaty) { if (send({ type: "offer", target: picked, treaty })) close(); return; }
    const selected = treaty ?? (targetStatus === "war" ? "truce" : undefined);
    const terms: NegotiationTerm[] = selected ? [{ kind: "treaty", treaty: selected, duration: selected === "peace" ? 1 : 3 }] : [];
    if (intent === "demand") terms.push({ kind: "tribute", from: picked, to: player, gold: 30, turns: 3 });
    setDraft({ intent, terms });
  }

  return <Dialog title={war ? "Объявление войны" : draft ? (draft.intent === "demand" ? "Ультиматум" : "Условия договора") : "Совет держав"}
    onClose={close} compact footer={war ? <>
      <Button onClick={() => setWar(false)}>Назад</Button>
      <Button primary onClick={() => { if (send({ type: "war", target: picked, confirmBreach: true })) close(); }}>Подтвердить войну</Button>
    </> : draft ? <>
      <Button onClick={() => setDraft(null)}>Назад</Button>
      <Button primary disabled={!canAct || !quote?.ok}
        onClick={() => { if (send({ type: "negotiate", target: picked, terms: draft.terms, intent: draft.intent })) close(); }}>
        {draft.intent === "demand" ? "Выдвинуть ультиматум" : "Отправить предложение"}
      </Button>
    </> : undefined}>
    {!targetRealm ? <p>Другие державы выбыли.</p> : <>
      {!draft && !war && others.length > 1 && <nav className="council-tabs" aria-label="Державы">
        {others.map((other) => <Button key={other.id} aria-pressed={picked === other.id} onClick={() => setPicked(other.id)}>
          <Crest id={other.id} /><span>{factionName(other.id)}</span>
        </Button>)}
      </nav>}
      <div className="council-identity">
        <Crest id={picked} size="large" />
        <div><h3>{factionName(picked)}</h3><span>{statusNames[targetStatus]} · Известных провинций {knownCities}</span></div>
        {pair?.truceThrough !== undefined && <span className="council-truce">До раунда {pair.truceThrough}</span>}
      </div>
      {war ? <div className="council-confirm">
        <p>Гостевые армии покинут чужие владения. Защищающаяся держава получит право призвать союзника.</p>
        {!!(pair?.treaties.length || compacts.length) && <p>Договоры и выплаты прекратятся. Нарушение обязательств ухудшит отношения и снизит честь.</p>}
      </div> : draft ? <div className="council-draft">
        {draft.intent === "demand" && <p>{pressureNames[quote?.pressure ?? "unknown"]}. Отказ оставляет решение о войне за вами.</p>}
        <TermsEditor realm={realm} other={picked} intent={draft.intent} terms={draft.terms} change={(terms) => setDraft({ ...draft, terms })} />
        {draft.terms.length > 0 && (quote?.error || quote?.warning) && <p className="negotiation-notice" role="status">{quote.error ?? quote.warning}</p>}
      </div> : <>
        <dl className="council-stats">
          <div><dt>Отношение к нам</dt><dd>{attitudeName(attitude)} · {attitude}</dd></div>
          <div><dt>Наше отношение</dt><dd>{attitudeName(ownAttitude)} · {ownAttitude}</dd></div>
          {ruler && <div><dt>{ruler.regent ? "Регент" : "Правитель"}</dt><dd>{ruler.name} · {rulerTemperamentNames[ruler.temperament]} · честь {ruler.honor}</dd></div>}
        </dl>
        {memories.length > 0 && <details className="council-memory"><summary>Что повлияло на отношения</summary>
          <ul className="journal-list">{memories.map((entry) => <li key={entry.id}>
            {memoryNames[entry.kind]} {entry.amount > 0 ? "+" : ""}{entry.amount} · до раунда {entry.through}
          </li>)}</ul>
        </details>}
        {compacts.map((compact) => <details className="council-memory" key={compact.id}>
          <summary>Договор раунда {compact.signedRound}</summary>
          <TermsList realm={realm} terms={compact.terms} />
          {compact.tribute.map((payment) => <p key={payment.index}>Осталось платежей {payment.remaining}</p>)}
        </details>)}
        {pair?.treaties.filter((treaty) => !treaty.compactId).map((treaty) => <div className="treaty-row" key={treaty.kind}>
          <div>{agreementNames[treaty.kind]}<small>{treaty.terminatesAfter ? `Окончание после раунда ${treaty.terminatesAfter}` : `Ратифицирован в раунде ${treaty.signedRound}`}</small></div>
          <Button disabled={!canAct || treaty.terminatesAfter !== undefined}
            onClick={() => send({ type: "terminate-treaty", target: picked, treaty: treaty.kind })}>Уведомить</Button>
        </div>)}
        <div className="treaty-picks" aria-label="Договоры">
          {offers.map((agreement) => {
            const available = agreementAvailability(realm.diplomacy, player, picked, agreement);
            return <Button key={agreement} title={available.reason && decisionText[available.reason]} disabled={!canAct || !available.ok}
              onClick={() => startDraft("offer", agreement)}>{agreementNames[agreement]}</Button>;
          })}
        </div>
        {!realm.tutorial && <div className="negotiation-add">
          <Button disabled={!canAct} onClick={() => startDraft("offer")}>Составить договор</Button>
          <Button disabled={!canAct} onClick={() => startDraft("demand")}>Выдвинуть требования</Button>
        </div>}
        <Button className="council-war" disabled={warClosed} title={warOption.reason && decisionText[warOption.reason]}
          onClick={() => setWar(true)}>Объявить войну</Button>
      </>}
      {notice && <p className="negotiation-notice" role="status">{notice}</p>}
    </>}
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
  return <Dialog title={title} blocked compact footer={terms ? <>
    <Button onClick={() => setTerms(null)}>Назад</Button>
    <Button primary disabled={!quote?.ok || !changed} onClick={() => send({
      type: "answer-negotiation", id: request.id, response: { kind: "counter", terms },
    })}>Отправить встречное</Button>
  </> : <>
    <Button onClick={() => send({ type: "answer-negotiation", id: request.id, response: { kind: "reject" } })}>Отклонить</Button>
    <Button disabled={request.exchange >= MAX_NEGOTIATION_COUNTERS} onClick={() => setTerms(request.terms)}>Встречное</Button>
    <Button primary onClick={() => send({ type: "answer-negotiation", id: request.id, response: { kind: "accept" } })}>Принять</Button>
  </>}>
    <p>{factionName(request.from)}</p>
    {terms ? <TermsEditor realm={realm} other={request.from} intent="offer" terms={terms} change={setTerms} />
      : <TermsList terms={request.terms} realm={realm} />}
    {(notice || quote?.error || quote?.warning) && <p className="negotiation-notice" role="status">{notice || quote?.error || quote?.warning}</p>}
  </Dialog>;
}

export function IncomingCouncil({ realm, send, notice }: { realm: RealmState; send: RealmSession["send"]; notice: string }) {
  const packageOffer = realm.diplomacy.negotiation;
  if (packageOffer?.to === realm.player) return <IncomingNegotiation key={packageOffer.id} request={packageOffer} realm={realm} send={send} notice={notice} />;
  const request = realm.diplomacy.pending;
  if (!request) return null;
  if (request.kind === "offer" && request.to === realm.player) {
    return <Dialog title="Предложение Совета" blocked>
      <p>{factionName(request.from)} предлагает договор «{agreementNames[request.treaty]}».</p>
      {request.treaty === "trade" && <p>Обе стороны получат по 8 золота при действующих торговых путях.</p>}
      <div className="setup-row"><Button onClick={() => send({ type: "answer-offer", id: request.id, accept: false })}>Отклонить</Button>
        <Button primary onClick={() => send({ type: "answer-offer", id: request.id, accept: true })}>Принять</Button></div>
      {notice && <p role="status">{notice}</p>}
    </Dialog>;
  }
  if (request.kind === "call" && (request.stage === "invite" ? request.defender : request.ally) === realm.player) {
    const invite = request.stage === "invite";
    return <Dialog title={invite ? "Призвать союзника?" : "Оборонительный призыв"} blocked>
      <p>{factionName(request.aggressor)} объявили войну державе «{factionName(request.defender)}». {invite
        ? `Можно обратиться к державе «${factionName(request.ally)}».` : "Участие означает вступление в войну."}</p>
      <div className="setup-row"><Button onClick={() => send({ type: "answer-call", id: request.id, accept: false })}>Отказаться</Button>
        <Button primary onClick={() => send({ type: "answer-call", id: request.id, accept: true, confirmBreach: true })}>{invite ? "Призвать" : "Вступить"}</Button></div>
      {notice && <p role="status">{notice}</p>}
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
