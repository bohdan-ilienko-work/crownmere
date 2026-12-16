import { useMemo, useState } from "react";
import {
  AGREEMENTS, agreementAvailability, availableSkills, calculateTrade, cityCount, diplomaticStatus,
  evaluateAgreement, getDiplomaticPair, HERO_TRAITS, heroAvailability, heroRank, relationship, realmPorts, warAvailability,
} from "@crownmere/simulation";
import type { Agreement, Hero, HeroBranch, RealmState } from "@crownmere/simulation";
import { Button, Crest, Dialog, factionName } from "./ui";
import type { RealmSession } from "./useRealm";

const agreementNames: Record<Agreement, string> = {
  trade: "Торговый договор", nonaggression: "Ненападение", passage: "Право прохода",
  alliance: "Оборонительный союз", peace: "Мир", truce: "Перемирие",
};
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
  blockade: "Блокада", help: "Помощь союзника", refusal: "Отказ в помощи",
};

const skillEffects = {
  general: ["+3 к начальной морали", "Ещё +2 к морали отрядов с составом ниже 75", "Ещё +3 к начальной морали"],
  admiral: ["Щит 2 каждому судну", "Ещё 2 щита судам в состоянии ниже 75", "Ещё 3 щита каждому судну"],
  logistics: ["+3 шага обзора", "Щит 3 при обороне города или причала", "Щит 3 действует во всех встречах"],
};

export function Council({ realm, send, close, target }: {
  realm: RealmState; send: RealmSession["send"]; close: () => void; target?: number;
}) {
  const others = realm.factions.filter(({ id, eliminated }) => id !== realm.player && !eliminated);
  const [picked, setPicked] = useState(target ?? others[0]?.id ?? 0);
  const [draft, setDraft] = useState<Agreement | null>(null);
  const [war, setWar] = useState(false);
  const player = realm.player;
  const pair = getDiplomaticPair(realm.diplomacy, player, picked);
  const canAct = realm.turn === player && realm.phase === "orders";
  const canOffer = canAct && !realm.firstOrder;
  const openPorts = useMemo(() => {
    const ports = realmPorts(realm);
    const hostile = (a: number, b: number) => diplomaticStatus(realm.diplomacy, a, b) === "war";
    return Object.fromEntries(realm.factions.map(({ id }) => [
      id, calculateTrade(id, ports, realm.fleets, hostile, realm.blockades).voyages.filter(({ income }) => income > 0).length,
    ]));
  }, [realm]);
  const forecast = draft ? evaluateAgreement(realm.diplomacy, picked, player, draft, {
    openPorts, otherCities: cityCount(realm, player), underSiege: realm.cities.some((city) => city.owner === picked && city.siegeArmyId !== null),
  }) : null;
  const memories = realm.diplomacy.memories.filter(({ from, to }) => from === picked && to === player);
  const warOption = warAvailability(realm.diplomacy, player, picked);

  return <Dialog title="Совет у Маяка" onClose={close} wide>
    {!others.length ? <p>Другие державы выбыли. Удерживайте десять городов до пятого огня.</p> : <div className="council-grid">
      <nav className="council-nations" aria-label="Державы">
        {others.map((other) => <Button key={other.id} aria-pressed={picked === other.id} onClick={() => { setPicked(other.id); setDraft(null); setWar(false); }}>
          <Crest id={other.id} /><span><b>{factionName(other.id)}</b><small>{statusNames[diplomaticStatus(realm.diplomacy, player, other.id)]} · {cityCount(realm, other.id)} г. · {other.streak}/5</small></span>
        </Button>)}
      </nav>
      <section className="council-pane">
        <h3>{factionName(picked)}</h3>
        <dl className="realm-data">
          <div><dt>К нам</dt><dd>{relationship(realm.diplomacy, picked, player)}</dd></div>
          <div><dt>Наше отношение</dt><dd>{relationship(realm.diplomacy, player, picked)}</dd></div>
          {pair?.truceThrough !== undefined && <div><dt>Перемирие до раунда</dt><dd>{pair.truceThrough}</dd></div>}
        </dl>
        {memories.length > 0 && <details><summary>Память об обещаниях</summary>
          <ul className="journal-list">{memories.map((entry) => <li key={entry.id}>{memoryNames[entry.kind]} {entry.amount > 0 ? "+" : ""}{entry.amount} · до {entry.through}</li>)}</ul>
        </details>}
        {pair?.treaties.map((treaty) => <div className="treaty-row" key={treaty.kind}>
          <div>{agreementNames[treaty.kind]}<small>{treaty.terminatesAfter ? `Окончание после раунда ${treaty.terminatesAfter}` : `Ратифицирован в раунде ${treaty.signedRound}`}</small></div>
          <Button disabled={!canAct || treaty.terminatesAfter !== undefined} onClick={() => send({ type: "terminate-treaty", target: picked, treaty: treaty.kind })}>Уведомить</Button>
        </div>)}
        {!war && <div className="treaty-picks">
          {AGREEMENTS.filter((agreement) => pair?.status === "war" ? agreement === "peace" || agreement === "truce" : agreement !== "peace" && agreement !== "truce").map((agreement) => {
            const available = agreementAvailability(realm.diplomacy, player, picked, agreement);
            return <Button key={agreement} title={available.reason && decisionText[available.reason]} aria-pressed={draft === agreement}
              disabled={!available.ok} onClick={() => setDraft(agreement)}>{agreementNames[agreement]}</Button>;
          })}
        </div>}
        {draft && forecast && !war && <section className="council-preview">
          <b>{agreementNames[draft]}</b>
          <p>Расчёт ответа {forecast.score} из 10. Отношение {forecast.attitude}, интерес {forecast.interest}, поправка лидера {forecast.leaderPenalty}.</p>
          {draft === "trade" && <p>+8 золота каждой державе при открытом рейсе у обеих сторон. Первое возможное начисление — следующая ведомость каждой стороны.</p>}
          {!canOffer && <p>Предложение можно отправить до первого приказа в свой ход.</p>}
          <Button primary disabled={!canOffer} onClick={() => { if (send({ type: "offer", target: picked, treaty: draft })) setDraft(null); }}>Предложить</Button>
        </section>}
        {war ? <section className="council-preview">
          <b>Объявить войну державе «{factionName(picked)}»?</b>
          <p>{pair?.treaties.length ? `Прекратятся договоры: ${pair.treaties.map(({ kind }) => agreementNames[kind]).join(", ")}.`
            : "Полевые группы получат право начать враждебные действия. Возможен призыв оборонительного союза."}</p>
          <div className="setup-row"><Button onClick={() => setWar(false)}>Отменить</Button>
            <Button primary onClick={() => { if (send({ type: "war", target: picked, confirmBreach: true })) setWar(false); }}>Подтвердить войну</Button></div>
        </section> : <Button disabled={!canAct || (!warOption.ok && warOption.reason !== "confirm-breach")} title={warOption.reason && decisionText[warOption.reason]}
          onClick={() => { setWar(true); setDraft(null); }}>Объявить войну</Button>}
      </section>
    </div>}
  </Dialog>;
}

export function IncomingCouncil({ realm, send, notice }: { realm: RealmState; send: RealmSession["send"]; notice: string }) {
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

  return <Dialog title={hero.name} onClose={close}>
    <div className="hero-header"><Crest id={hero.factionId} size="large" /><div>
      <b>{hero.profession === "general" ? "Полководец" : "Адмирал"} · Ранг {heroRank(hero)}</b>
      <small>{availability === "assigned" ? "В строю" : availability === "ready" ? "В резерве" : `Возвращение в ход ${hero.woundedUntil ?? hero.availableTurn}`}</small>
    </div></div>
    <dl className="realm-data">
      <div><dt>Опыт</dt><dd>{hero.experience} / 12</dd></div>
      <div><dt>{HERO_TRAITS[hero.trait]}</dt><dd>{hero.traitCompleted ? "Выполнено" : "Открыто"}</dd></div>
      <div><dt>Свободные ступени</dt><dd>{availableSkills(hero)}</dd></div>
    </dl>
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
      <Button primary disabled={!canLearn} onClick={() => { if (send({ type: "learn-skill", heroId: hero.id, branch: planned })) setPlanned(null); }}>Выучить ступень</Button></div>}
  </Dialog>;
}
