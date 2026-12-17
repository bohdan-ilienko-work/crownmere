import { useMemo, useState } from "react";
import {
  AGREEMENTS, agreementAvailability, availableSkills, diplomaticStatus, realmCitiesIntel,
  evaluateAgreement, getDiplomaticPair, HERO_TRAITS, heroAvailability, heroBattleEffects, heroRank, heroSight, LAND_UNITS,
  NAVAL_SHIPS, relationship, realmAgreementForecast, warAvailability,
} from "@crownmere/simulation";
import type { Agreement, Hero, HeroBranch, RealmState } from "@crownmere/simulation";
import { Button, Crest, Dialog, factionName, GulkaPortrait } from "./ui";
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
  const forecast = useMemo(() => draft ? evaluateAgreement(realm.diplomacy, picked, player, draft,
    realmAgreementForecast(realm, picked, player, draft, player)) : null, [draft, picked, player, realm]);
  const memories = realm.diplomacy.memories.filter(({ from, to }) => from === picked && to === player);
  const warOption = warAvailability(realm.diplomacy, player, picked);

  const targetStatus = diplomaticStatus(realm.diplomacy, player, picked);
  const targetRealm = others.find(({ id }) => id === picked);
  const knownCities = Object.values(realmCitiesIntel(realm, player)).filter((intel) => intel.status === "live" && intel.owner === picked).length;
  const offers = AGREEMENTS.filter((agreement) => targetStatus === "war"
    ? agreement === "peace" || agreement === "truce" : agreement !== "peace" && agreement !== "truce");
  const warClosed = !canAct || (!warOption.ok && warOption.reason !== "confirm-breach");
  const terms: Partial<Record<Agreement, string>> = {
    trade: "Открывает сведения о городах партнёра. Доступный торговый путь даёт каждой стороне +8 золота.",
    nonaggression: "Враждебный приказ потребует отдельного объявления войны и разрыва договора.",
    passage: "Обе державы могут вести армии через земли друг друга и пользоваться портами для перевозки войск.",
    alliance: "Союзники делятся обзором городов, армий и флотов. При нападении можно призвать союзника на защиту.",
    peace: "Взаимные осады и блокады прекращаются сразу.",
    truce: "Взаимные осады и блокады прекращаются. Перемирие защищает стороны три раунда.",
  };

  return <Dialog title={war ? "Объявление войны" : draft ? agreementNames[draft] : "Совет держав"} onClose={close} compact
    footer={war ? <>
      <Button onClick={() => setWar(false)}>Назад</Button>
      <Button primary onClick={() => { if (send({ type: "war", target: picked, confirmBreach: true })) setWar(false); }}>Подтвердить войну</Button>
    </> : draft ? <>
      <Button onClick={() => setDraft(null)}>Назад</Button>
      <Button primary disabled={!canOffer} onClick={() => { if (send({ type: "offer", target: picked, treaty: draft })) setDraft(null); }}>Предложить</Button>
    </> : undefined}>
    {!targetRealm ? <p>Другие державы выбыли.</p> : <>
      {!draft && !war && others.length > 1 && <nav className="council-tabs" aria-label="Державы">
        {others.map((other) => <Button key={other.id} aria-pressed={picked === other.id}
          onClick={() => { setPicked(other.id); setDraft(null); setWar(false); }}>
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
        {pair?.treaties.length ? <ul>
          {pair.treaties.map(({ kind }) => <li key={kind}>Договор «{agreementNames[kind]}» будет расторгнут.</li>)}
        </ul> : <p>После подтверждения атака и блокада потребуют отдельных приказов.</p>}
      </div> : draft && forecast ? <div className="council-draft">
        <p>{terms[draft]}</p>
        <div className="council-score" role="status" aria-label={`Оценка ответа ${forecast.score}, порог 10`}>
          <b>{forecast.score}</b><span>{forecast.accepted ? "Вероятно согласятся" : "Вероятно откажут"}<small>Порог согласия · 10</small></span>
        </div>
        <dl className="council-stats">
          <div><dt>Отношение</dt><dd>{forecast.attitude}</dd></div><div><dt>Интерес</dt><dd>{forecast.interest}</dd></div>
          <div><dt>Поправка лидера</dt><dd>{forecast.leaderPenalty}</dd></div>
        </dl>
        {!canOffer && <p>Отправить предложение можно до первого приказа в свой ход.</p>}
      </div> : <>
        <dl className="council-stats">
          <div><dt>Отношение к нам</dt><dd>{relationship(realm.diplomacy, picked, player)}</dd></div>
          <div><dt>Наше отношение</dt><dd>{relationship(realm.diplomacy, player, picked)}</dd></div>
        </dl>
        {memories.length > 0 && <details className="council-memory"><summary>Память об обещаниях</summary>
          <ul className="journal-list">{memories.map((entry) => <li key={entry.id}>{memoryNames[entry.kind]} {entry.amount > 0 ? "+" : ""}{entry.amount} · до {entry.through}</li>)}</ul>
        </details>}
        {pair?.treaties.map((treaty) => <div className="treaty-row" key={treaty.kind}>
          <div>{agreementNames[treaty.kind]}<small>{treaty.terminatesAfter ? `Окончание после раунда ${treaty.terminatesAfter}` : `Ратифицирован в раунде ${treaty.signedRound}`}</small></div>
          <Button disabled={!canAct || treaty.terminatesAfter !== undefined}
            onClick={() => send({ type: "terminate-treaty", target: picked, treaty: treaty.kind })}>Уведомить</Button>
        </div>)}
        <div className="treaty-picks" aria-label="Договоры">
          {offers.map((agreement) => {
            const available = agreementAvailability(realm.diplomacy, player, picked, agreement);
            return <Button key={agreement} title={available.reason && decisionText[available.reason]} disabled={!available.ok}
              onClick={() => setDraft(agreement)}>{agreementNames[agreement]}</Button>;
          })}
        </div>
        <Button className="council-war" disabled={warClosed} title={warOption.reason && decisionText[warOption.reason]}
          onClick={() => setWar(true)}>Объявить войну</Button>
      </>}
    </>}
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
