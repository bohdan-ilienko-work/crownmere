import { useMemo, useState } from "react";
import { HERO_TRAITS, immediateProvinceEffects, LAND_UNITS, realmProvinceEventChoices, realmProvinceEventEffects, realmProvinceWeatherList } from "@crownmere/simulation";
import type { HeroTrait, RealmLogEntry, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { translate } from "../locales/messages";
import { UnitPortrait } from "./UnitPortrait";
import { Button, Crest, Dialog, factionName, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";
import { CampaignArtwork, chronicleArtwork, provinceArtwork } from "./CampaignArtwork";
import { chronicleEntries, chronicleStory } from "./chronicle-entry";
import type { ChronicleStory } from "./chronicle-entry";
import "./chronicle.css";

const filters = [
  ["all", "Все"], ["battle", "Сражения"], ["diplomacy", "Дипломатия"], ["city", "Провинции"],
  ["army", "Войска"], ["naval", "Флот и торговля"], ["income", "Казна"],
] as const;
type Filter = (typeof filters)[number][0];
type EntryStyle = { filter?: Exclude<Filter, "all">; label: string };

const entryStyles: Partial<Record<string, EntryStyle>> = {
  income: { filter: "income", label: "Казна" },
  march: { filter: "army", label: "Марш" },
  recruit: { filter: "army", label: "Набор" },
  refill: { filter: "army", label: "Пополнение" },
  disband: { filter: "army", label: "Роспуск" },
  promotion: { filter: "army", label: "Повышение" },
  battle: { filter: "battle", label: "Битва" },
  siege: { filter: "battle", label: "Осада" },
  capture: { filter: "battle", label: "Захват" },
  elimination: { filter: "battle", label: "Падение державы" },
  streak: { filter: "battle", label: "Удержание столицы" },
  victory: { filter: "battle", label: "Победа" },
  diplomacy: { filter: "diplomacy", label: "Дипломатия" },
  naval: { filter: "naval", label: "Флот и торговля" },
  trade: { filter: "naval", label: "Торговля" },
  construction: { filter: "city", label: "Строительство" },
  event: { filter: "city", label: "Событие в провинции" },
};
const pageSize = 24;
const turnForm = new Intl.PluralRules("ru");
const turnNames = { one: "ход", few: "хода", many: "ходов", other: "хода", zero: "ходов", two: "хода" };
const turnSpan = (turns: number) => `${turns} ${turnNames[turnForm.select(turns)]}`;
const roundSpan = (rounds: number) => `${rounds} ${rounds === 1 ? "раунд" : "раунда"}`;
const searchable = (text: string) => text.toLocaleLowerCase("ru").replaceAll("ё", "е");

function describe(entry: RealmLogEntry, story?: ChronicleStory): EntryStyle {
  if (story?.type === "weather" || entry.eventKind?.startsWith("weather-")) return { filter: "city", label: "Погода" };
  if (story?.type === "province") return { filter: "city", label: "Событие в провинции" };
  if (story?.type === "capture" && entry.capture?.cause === "restoration") return { filter: "diplomacy", label: "Восстановление державы" };
  if ((entry.type === "turn" || entry.type === "income") && entry.text.includes(" · ") && !entry.text.startsWith("Начался ход")) {
    return { filter: "city", label: "Провинции" };
  }
  return entryStyles[entry.type] ?? { label: "Ход кампании" };
}

const traitDescriptions: Record<HeroTrait, string> = {
  protector: "Дополнительный опыт за первую победу в роли защитника.",
  initiative: "Дополнительный опыт за первую победу в роли нападающего.",
  careful: "Дополнительный опыт за первую победу, в которой выжили все отряды.",
  underdog: "Дополнительный опыт за первую победу над более сильной армией.",
};

type ProvinceChoice = ReturnType<typeof realmProvinceEventChoices>[number];
type Promotion = NonNullable<RealmState["fieldPromotions"]>[number];
type Decision = { key: string; topic: "province"; data: ProvinceChoice } | { key: string; topic: "promotion"; data: Promotion };

function campaignDecisions(realm: RealmState): Decision[] {
  if (realm.phase === "finished") return [];
  return [
    ...realmProvinceEventChoices(realm, realm.player).map((data): Decision => ({ key: `province/${data.id}`, topic: "province", data })),
    ...(realm.fieldPromotions ?? []).filter(({ faction }) => faction === realm.player)
      .map((data): Decision => ({ key: `promotion/${data.id}`, topic: "promotion", data })),
  ];
}

function decisionTitle(choice: Decision) {
  return choice.topic === "province" ? choice.data.title : "Повышение в полководцы";
}

function decisionContext(choice: Decision) {
  if (choice.topic === "province") return provinceName(choice.data.cityId);
  return [choice.data.name, choice.data.cityId && provinceName(choice.data.cityId)].filter(Boolean).join(" · ");
}

function DecisionDialog({ choice, realm, session, close, answered }: {
  choice: Decision; realm: RealmState; session: RealmSession; close: () => void; answered?: () => void;
}) {
  const promotion = choice.topic === "promotion" ? choice.data : undefined;
  const province = choice.topic === "province" ? choice.data : undefined;
  const price = promotion?.price ?? province?.cost ?? 0;
  const gold = realm.factions.find(({ id }) => id === realm.player)?.gold ?? 0;
  const cannotPay = price > 0 && gold < price;
  const canAnswer = realm.turn === realm.player && realm.phase === "orders";
  function answer(value: "accept" | "decline") {
    session.send(choice.topic === "province" ? { type: "answer-province-event", eventId: choice.data.id, choice: value }
      : { type: "answer-field-promotion", id: choice.data.id, choice: value }, answered);
  }
  return <Dialog title={decisionTitle(choice)} onClose={close} footer={<div className="chronicle-decision-actions">
    <Button primary disabled={!canAnswer || cannotPay || province?.canAccept === false} onClick={() => answer("accept")}>
      {promotion ? "Повысить" : "Принять"}
    </Button>
    <Button disabled={!canAnswer} onClick={() => answer("decline")}>Отказаться</Button>
    <Button onClick={close}>Решить позже</Button>
  </div>}>
    <article className="chronicle-decision campaign-artwork-layout">
      <CampaignArtwork scene={promotion ? "commander" : provinceArtwork(province?.kind)} faction={choice.data.faction} variant="panel" />
      <div className="chronicle-detail">
        <p className="chronicle-detail-meta"><Crest id={choice.data.faction} /> {provinceName(choice.data.cityId)}
          {promotion ? ` · Раунд ${promotion.round}` : ""}</p>
        {province && <>
          <p>{province.description}</p>
          {province.effects.length > 0 && <ul className="chronicle-effects">{province.effects.map((effect, index) =>
            <li key={`${effect.kind}/${index}`}>{effect.label}{immediateProvinceEffects.includes(effect.kind) && <small>Сразу</small>}</li>)}</ul>}
          {province.turns > 0 && province.effects.some(({ kind }) => !immediateProvinceEffects.includes(kind))
            && <p className="chronicle-detail-note">Временные эффекты начнутся со следующего собственного хода и продлятся {turnSpan(province.turns)}.</p>}
        </>}
        {promotion && <>
          <div className="chronicle-promotion"><UnitPortrait kind={promotion.kind} faction={promotion.faction} />
            <div><h3>{promotion.name}</h3><span>{LAND_UNITS[promotion.kind].name} · 3 ед. опыта полководца</span></div>
          </div>
          <p>Возглавит свою армию и сразу сможет выучить первый навык.</p>
          <p><strong>{HERO_TRAITS[promotion.trait]}</strong> · {traitDescriptions[promotion.trait]}</p>
        </>}
        <p className="chronicle-price"><Icon name="coin" /> {price ? `${price} золота` : "Без расхода золота"}
          {price > 0 && <small>В казне {gold}</small>}</p>
        {canAnswer && (province?.reason || cannotPay) && <p className="chronicle-detail-note">{province?.reason ?? "В казне не хватает золота."}</p>}
        {!canAnswer && <p className="chronicle-detail-note">Решение доступно в ваш ход.</p>}
        {session.notice && <p className="chronicle-detail-note" role="status">{session.notice}</p>}
      </div>
    </article>
  </Dialog>;
}

export function EventDecision({ realm, session, enabled = true }: { realm: RealmState; session: RealmSession; enabled?: boolean }) {
  const [deferred, setDeferred] = useState<readonly string[]>([]);
  if (!enabled || realm.turn !== realm.player || realm.phase !== "orders") return null;
  const choices = campaignDecisions(realm);
  const next = choices.find(({ key }) => !deferred.includes(key));
  if (!next) return null;
  return <DecisionDialog key={next.key} choice={next} realm={realm} session={session}
    close={() => setDeferred(choices.map(({ key }) => key))} />;
}

export function Chronicle({ realm, session, close, replay }: { realm: RealmState; session: RealmSession; close: () => void; replay?: () => void }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [visible, setVisible] = useState(pageSize);
  const [entryId, setEntryId] = useState<string>();
  const [decisionKey, setDecisionKey] = useState<string>();
  const choices = campaignDecisions(realm);
  const effects = realmProvinceEventEffects(realm, realm.player);
  const weather = realmProvinceWeatherList(realm);
  const ownTurn = realm.factions.find(({ id }) => id === realm.player)?.turns ?? 0;
  const decision = choices.find(({ key }) => key === decisionKey);
  const news = useMemo(() => chronicleEntries(realm).map(({ id, entry }) => {
    const story = chronicleStory(entry, realm.player);
    const art = story?.artKind ? provinceArtwork(story.artKind) : chronicleArtwork(entry);
    const style: EntryStyle = id.startsWith("report/") ? { filter: "diplomacy", label: "Донесение" } : describe(entry, story);
    return { id, entry, story, art, text: story?.headline ?? entry.text, style };
  }), [realm]);
  const selected = news.find(({ id }) => id === entryId);
  const text = searchable(query.trim());
  const matching = news.filter(({ entry, style, story, text: headline }) => {
    if (filter !== "all" && filter !== style.filter) return false;
    if (!text) return true;
    const labels = [headline, entry.text, entry.details, story?.title, story?.lead, ...(story?.details ?? []), style.label,
      entry.faction === null ? "" : factionName(entry.faction), `раунд ${entry.round}`].filter((label): label is string => !!label);
    return searchable(labels.join(" ")).includes(text) || searchable(labels.map((label) => translate(label)).join(" ")).includes(text);
  });
  const entries = matching.slice(0, visible);

  return <>
    <Dialog title="Журнал кампании" onClose={close} wide footer={replay && <Button onClick={replay}><Icon name="play" /> Повтор последнего боя</Button>}>
      <div className="chronicle">
        {choices.length > 0 && <section className="chronicle-decisions" aria-label="Требуют решения">
          <h3>Требуют решения</h3>
          <ul>{choices.map((choice) => <li key={choice.key}>
            <button type="button" className="chronicle-entry" onClick={() => setDecisionKey(choice.key)}>
              <CampaignArtwork scene={choice.topic === "promotion" ? "commander" : provinceArtwork(choice.data.kind)} faction={choice.data.faction} variant="thumb" />
              <span><strong>{decisionTitle(choice)}</strong><small>{decisionContext(choice)}</small></span><Icon name="arrow" />
            </button>
          </li>)}</ul>
        </section>}
        {effects.length + weather.length > 0 && <details className="chronicle-active">
          <summary><Icon name="city" /> <strong>Действующие эффекты</strong><small>{effects.length + weather.length}</small></summary>
          <ul>{weather.map(item => <li key={`weather/${item.cityId}`} className="chronicle-illustrated-effect">
            <CampaignArtwork scene={provinceArtwork(item.kind)} faction={realm.player} variant="thumb" />
            <header><strong>{item.title}</strong><small>{provinceName(item.cityId)}</small></header>
            <p>{item.description}</p>
            <p className="chronicle-effect-turns">Осталось {roundSpan(item.remaining)} · До раунда {item.throughRound} включительно</p>
          </li>)}
          {effects.map((effect) => <li key={effect.id} className="chronicle-illustrated-effect">
            <CampaignArtwork scene={provinceArtwork(effect.kind)} faction={effect.faction} variant="thumb" />
            <header><strong>{effect.title}</strong><small>{provinceName(effect.cityId)}</small></header>
            <p>{effect.effects.map(({ label }) => label).join(" · ")}</p>
            <p className="chronicle-effect-turns">{effect.startsTurn > ownTurn
              ? `С хода ${effect.startsTurn} · На ${turnSpan(effect.throughTurn - effect.startsTurn + 1)}`
              : `Осталось ${turnSpan(effect.throughTurn - ownTurn + 1)} · До хода ${effect.throughTurn} включительно`}</p>
          </li>)}</ul>
        </details>}
        <div className="chronicle-controls">
          <div className="chronicle-filters" role="group" aria-label="Категория событий">{filters.map(([id, label]) =>
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => { setFilter(id); setVisible(pageSize); }}>{label}</button>,
          )}</div>
          <input type="search" value={query} placeholder="Поиск по событиям" aria-label="Поиск по событиям"
            onChange={(event) => { setQuery(event.target.value); setVisible(pageSize); }} />
        </div>
        {entries.length ? <ol className="chronicle-list" aria-label="События кампании">{entries.map(({ id, entry, style, art, text }, index) => <li key={id}>
          {(index === 0 || entries[index - 1].entry.round !== entry.round) && <h3 className="chronicle-round">Раунд {entry.round}</h3>}
          <button type="button" className="chronicle-entry" data-category={style.filter} onClick={() => setEntryId(id)}>
            <CampaignArtwork scene={art} faction={entry.faction} variant="thumb" />
            <span><small>{style.label}{entry.faction === null ? "" : ` · ${factionName(entry.faction)}`}</small><strong>{text}</strong></span>
            <Icon name="arrow" />
          </button>
        </li>)}</ol> : <p className="chronicle-empty">{news.length ? "По этим условиям событий нет." : "В журнале ещё нет событий."}</p>}
        {matching.length > visible && <Button className="chronicle-more" onClick={() => setVisible(visible + pageSize)}>Показать ещё</Button>}
      </div>
    </Dialog>
    {selected && <Dialog title={selected.story?.title ?? selected.style.label} onClose={() => setEntryId(undefined)}>
      <article className="campaign-artwork-layout">
        <CampaignArtwork scene={selected.art} faction={selected.entry.faction} variant="panel" />
        <div className="chronicle-detail">
          <p className="chronicle-detail-meta"><Crest id={selected.entry.faction} /> Раунд {selected.entry.round}
            {selected.entry.faction === null ? "" : ` · ${factionName(selected.entry.faction)}`}
            {selected.story?.city ? ` · ${selected.story.city}` : selected.entry.provinceId ? ` · ${provinceName(selected.entry.provinceId)}` : ""}</p>
          <p className="chronicle-detail-lead">{selected.story?.lead ?? selected.entry.text}</p>
          {selected.story ? selected.story.details.map((detail) => <p key={detail} className="chronicle-detail-copy">{detail}</p>)
            : selected.entry.details && <p className="chronicle-detail-copy">{selected.entry.details}</p>}
        </div>
      </article>
    </Dialog>}
    {decision && <DecisionDialog key={decision.key} choice={decision} realm={realm} session={session}
      close={() => setDecisionKey(undefined)} answered={() => setDecisionKey(undefined)} />}
  </>;
}
