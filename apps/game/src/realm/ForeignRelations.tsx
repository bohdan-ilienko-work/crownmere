import { useRef, useState } from "react";
import type { CSSProperties } from "react";
import { getDiplomaticPair, realmWarHeadline, vassalageBetween } from "@crownmere/simulation";
import type { Agreement, DiplomaticPair, DiplomacyState, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { Crest, factionColor, factionName } from "./ui";
import "./foreign-relations.css";

const bonds = {
  war: { label: "Война", icon: "sword", color: "#fc856b" },
  vassalage: { label: "Вассалитет", icon: "flag", color: "#dbc1f4" },
  alliance: { label: "Союз", icon: "guard", color: "#b7d985" },
  trade: { label: "Торговля", icon: "coin", color: "#ecc16c" },
  truce: { label: "Перемирие", icon: "flag", color: "#a7cff7" },
  nonaggression: { label: "Ненападение", icon: "flag", color: "#a7cff7" },
  passage: { label: "Проход", icon: "boot", color: "#a7cff7" },
  peace: { label: "Мир", icon: "flag", color: "#c5b89f" },
} as const;
type Bond = keyof typeof bonds;
const rank = Object.keys(bonds) as Bond[];

function mainBond(pair: DiplomaticPair): Bond {
  return rank.find((kind) => pair.status === kind || pair.treaties.some((treaty) => treaty.kind === kind)) ?? "peace";
}

function describeBond(pair: DiplomaticPair) {
  if (pair.status === "truce" && pair.truceThrough) return `Перемирие до раунда ${pair.truceThrough}`;
  if (!pair.treaties.length) return bonds[pair.status].label;
  return pair.treaties.map(({ kind, grantor }) => grantor === undefined ? bonds[kind].label
    : `Проход через земли державы «${factionName(grantor)}»`).join(" · ");
}

const announcements: Record<string, [string, Bond]> = {
  war: ["Объявление войны", "war"], betrayal: ["Вероломное нападение", "war"],
  "alliance-aid": ["Помощь союзнику", "alliance"], "alliance-refusal": ["Отказ в защите и разрыв союза", "war"],
  termination: ["Уведомление о разрыве", "truce"],
  "package-demand": ["Ультиматум", "war"],
  "founding-war": ["Война до начала кампании", "war"],
  "founding-truce": ["Перемирие до начала кампании", "truce"],
  vassalage: ["Признан вассалитет", "vassalage"],
  "vassalage-released": ["Вассал освобождён", "vassalage"],
  "independence-war": ["Война за независимость", "war"],
  "independence-recognized": ["Признана независимость", "vassalage"],
  "rebel-independence": ["Провозглашена независимость общины", "war"],
  surrender: ["Принята капитуляция", "vassalage"],
  restoration: ["Восстановлена держава", "vassalage"],
};

function dispatches({ history, compacts }: DiplomacyState) {
  // Public foreign affairs only. Keep private exchanges, tribute and hostages out of this feed.
  const packages = new Map(compacts?.map((item) => [item.id, item]));
  const betrayals = new Set(history.filter(({ kind }) => kind === "betrayal").map(({ subject }) => subject));
  const independenceWars = new Set(history.filter(({ kind }) => kind === "independence-war")
    .map(({ round, from, to }) => `${round}/${from}/${to}`));
  return history.flatMap(({ id, kind, from, to, treaty, round }) => {
    const independence = independenceWars.has(`${round}/${from}/${to}`);
    if (kind === "independence-war" && history.some((event) => event.kind === "war" && event.from === from && event.to === to && event.round === round)) return [];
    if (kind === "war" && betrayals.has(id)) return [];
    let item = announcements[kind];
    if (kind === "accepted" || kind === "package-accepted" || kind === "founding-treaty") {
      const signed: Agreement[] = treaty ? [treaty] : packages.get(id)?.terms.flatMap((term) =>
        term.kind === "treaty" ? [term.treaty] : []) ?? [];
      if (!signed.length) return [];
      item = [signed.map((key) => bonds[key].label).join(" · "), signed.includes("alliance") ? "alliance" : signed[0]];
    }
    if (!item) return [];
    const [label, bond] = item;
    const war = kind === "war" || kind === "betrayal" || kind === "independence-war";
    const mutual = kind === "accepted" || kind === "package-accepted" || kind.startsWith("founding-");
    return [{ id, label: war && independence ? kind === "betrayal" ? "Война за независимость · нарушены обязательства" : "Война за независимость" : label,
      bond, round, text: war ? realmWarHeadline(from, to) : `${factionName(from)} ${mutual ? "и" : "→"} ${factionName(to)}` }];
  }).reverse();
}

export function ForeignRelations({ realm, target, openNegotiations }: {
  realm: RealmState; target: number; openNegotiations: (id: number) => void;
}) {
  const [selection, setPicked] = useState(target);
  const [history, setHistory] = useState(false);
  const [list, setList] = useState(false);
  const graph = useRef<HTMLDivElement>(null);
  const ids = realm.factions.filter(({ eliminated, uprising }) => !eliminated &&
    (!uprising || uprising.foundedRound !== undefined)).map(({ id }) => id);
  const picked = ids.includes(selection) ? selection : ids[0] ?? realm.player;
  const neighbors = ids.filter((id) => id !== picked).map((id) => {
    const pair = getDiplomaticPair(realm.diplomacy, picked, id);
    const relation = vassalageBetween(realm.diplomacy, picked, id);
    const bond: Bond = relation && pair?.status !== "war" ? "vassalage" : pair ? mainBond(pair) : "peace";
    const vassalStatus = relation?.independenceSince !== undefined ? "Война за независимость"
      : bond === "vassalage" ? relation?.suzerain === id ? "Сюзерен" : "Вассал" : undefined;
    return { id, bond, status: vassalStatus ?? bonds[bond].label, detail: vassalStatus ?? (pair ? describeBond(pair) : "Мир") };
  }).sort((a, b) => rank.indexOf(a.bond) - rank.indexOf(b.bond) || factionName(a.id).localeCompare(factionName(b.id), "ru"));
  const links = neighbors.filter(({ bond }) => bond !== "peace");
  const peaceful = neighbors.filter(({ bond }) => bond === "peace");
  const reports = history ? dispatches(realm.diplomacy) : [];
  function focus(id: number) {
    setPicked(id);
    setHistory(false);
    graph.current?.scrollTo({ top: 0 });
  }

  return <section className="foreign-relations" aria-label="Связи держав">
    <div className="fr-map">
      <header className="fr-chart-bar">
        <span>Державы <strong>{ids.length}</strong></span>
        <div className="fr-chart-tabs" role="group" aria-label="Вид связей">
          <button type="button" aria-pressed={!list} onClick={() => setList(false)}>Схема</button>
          <button type="button" aria-pressed={list} onClick={() => setList(true)}>Список</button>
        </div>
      </header>
      {list ? <div className="fr-roster" role="group" aria-label="Выбрать державу">
        {ids.map((id) => <button key={id} type="button" aria-pressed={id === picked} onClick={() => focus(id)}>
          <Crest id={id} /><b>{factionName(id)}</b>
        </button>)}
      </div> : <div ref={graph} className="fr-chart-scroll" tabIndex={0} role="region" aria-label="Схема связей">
        <div className="fr-anchor" data-has-links={links.length > 0}>
          <div className="fr-anchor-card" style={{ "--fr-faction": factionColor(picked) } as CSSProperties}>
            <EnvoyPortrait id={picked} />
            <div><small>{picked === realm.player ? "Ваша держава" : "Выбранная держава"}</small><strong>{factionName(picked)}</strong></div>
          </div>
        </div>
        {links.length > 0 && <ol className="fr-route-list" aria-label="Действующие связи">
          {links.map(({ id, bond, status, detail }) => <li key={id} data-bond={bond} style={{ "--fr-bond": bonds[bond].color } as CSSProperties}>
            <span className="fr-branch-track" aria-hidden="true" />
            <button type="button" className="fr-peer" onClick={() => focus(id)}
              aria-label={`Связи державы «${factionName(id)}», ${detail.toLowerCase()}`} title={`${factionName(id)} · ${detail}`}>
              <EnvoyPortrait id={id} />
              <span><strong>{factionName(id)}</strong><small>{status}</small></span>
              <Icon name={bonds[bond].icon} />
            </button>
          </li>)}
        </ol>}
        {peaceful.length > 0 && <section className="fr-peace" aria-label="Державы без соглашений">
          <h4>Мир без соглашений <small>{peaceful.length}</small></h4>
          <div className="fr-peace-list">{peaceful.map(({ id }) => <button key={id} type="button" onClick={() => focus(id)}
            aria-label={`Связи державы «${factionName(id)}», мир без соглашений`} title={factionName(id)}>
            <Crest id={id} /><span>{factionName(id)}</span>
          </button>)}</div>
        </section>}
      </div>}
    </div>
    <div className="fr-dossier">
      <header>
        <h3>{history ? "Летопись" : factionName(picked)}{!history && picked === realm.player && <small> · Вы</small>}</h3>
        <button type="button" onClick={() => setHistory(!history)}>
          <Icon name={history ? "back" : "book"} />{history ? "К связям" : "Летопись"}
        </button>
      </header>
      {history ? <ol className="fr-log">
        {reports.length === 0 && <li>Пока нет известий. Здесь появятся объявления войны, договоры и разрывы союзов.</li>}
        {reports.map(({ id, label, round, bond, text }) => <li key={id}>
          <div className="fr-date">Раунд <b>{round}</b></div>
          <div><b style={{ color: bonds[bond].color }}>{label}</b>
            <div>{text}</div></div>
        </li>)}
      </ol> : <>
        <div className="fr-list" key={picked}>
          {neighbors.map(({ id, bond, detail }) =>
            <button key={id} type="button" onClick={() => focus(id)}>
              <EnvoyPortrait id={id} /><strong>{factionName(id)}</strong>
              <span style={{ color: bonds[bond].color }}>{detail}</span>
              <Icon name={bonds[bond].icon} style={{ color: bonds[bond].color }} />
            </button>,
          )}
        </div>
        {picked !== realm.player && <button className="fr-open" type="button" onClick={() => openNegotiations(picked)}>
          К переговорам <Icon name="arrow" />
        </button>}
      </>}
    </div>
  </section>;
}
