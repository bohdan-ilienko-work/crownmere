import { useState } from "react";
import type { CSSProperties } from "react";
import { getDiplomaticPair, vassalageBetween } from "@crownmere/simulation";
import type { Agreement, DiplomaticPair, DiplomacyState, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { Crest, factionColor, factionName } from "./ui";
import "./foreign-relations.css";

const bonds = {
  war: { label: "Война", icon: "sword", color: "#fc856b" },
  vassalage: { label: "Вассалитет", icon: "flag", color: "#dbc1f4" },
  alliance: { label: "Союз", icon: "guard", color: "#b7d985" },
  truce: { label: "Перемирие", icon: "flag", color: "#a7cff7" },
  trade: { label: "Торговля", icon: "coin", color: "#ecc16c" },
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
  return history.flatMap(({ id, kind, from, to, treaty, round }) => {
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
    return [{ id, label, bond, round, from, to, mutual: kind === "accepted" || kind === "package-accepted" || kind === "founding-treaty" }];
  }).reverse();
}

function pointsFor(ids: number[], columns: number, rows: number) {
  if (columns > 1) {
    return ids.map((id, i) => {
      const row = Math.floor(i / columns);
      const width = Math.min(columns, ids.length - row * columns);
      return { id, x: (50 + 100 * (i % columns + (columns - width) / 2)) / columns, y: (50 + 100 * row) / rows };
    });
  }
  return ids.map((id, i) => {
    const angle = 2 * Math.PI * i / ids.length;
    return { id, x: ids.length === 1 ? 50 : 50 + Math.cos(angle) * 36, y: 50 + Math.sin(angle) * 35 };
  });
}

export function ForeignRelations({ realm, target, openNegotiations }: {
  realm: RealmState; target: number; openNegotiations: (id: number) => void;
}) {
  const [selection, setPicked] = useState(target);
  const [history, setHistory] = useState(false);
  const [list, setList] = useState(false);
  const ids = realm.factions.filter(({ eliminated, uprising }) => !eliminated &&
    (!uprising || uprising.foundedRound !== undefined)).map(({ id }) => id);
  const picked = ids.includes(selection) ? selection : ids[0] ?? realm.player;
  const manyNations = ids.length > 6;
  const columns = manyNations ? Math.min(6, Math.ceil(Math.sqrt(ids.length * 1.5))) : 1;
  const rows = Math.ceil(ids.length / columns);
  const nodes = pointsFor(ids, columns, rows);
  const locations = new Map(nodes.map((node) => [node.id, node]));
  const links = ids.flatMap((id) => {
    if (id === picked) return [];
    const pair = getDiplomaticPair(realm.diplomacy, picked, id);
    const relation = vassalageBetween(realm.diplomacy, picked, id);
    const bond = relation && pair?.status !== "war" ? "vassalage" : pair && mainBond(pair);
    return pair && bond ? [{ id, pair, bond, relation }] : [];
  }).sort((a, b) => rank.indexOf(a.bond) - rank.indexOf(b.bond));
  const start = locations.get(picked);
  const lines = [...links].reverse().flatMap(({ id, pair, bond, relation }) => {
    const end = locations.get(id);
    return start && end && (!manyNations || relation || pair.status !== "peace" || pair.treaties.length)
      ? [{ start, end, bond }] : [];
  });
  const reports = history ? dispatches(realm.diplomacy) : [];
  function focus(id: number) {
    setPicked(id);
    setHistory(false);
  }

  return <section className="foreign-relations" aria-label="Связи держав" data-many-nations={manyNations || undefined}>
    <div className="fr-map">
      <header className="fr-chart-bar">
        <span>Державы <strong>{ids.length}</strong></span>
        <div className="fr-chart-tabs" role="group" aria-label="Вид связей">
          <button type="button" aria-pressed={!list} onClick={() => setList(false)}>Схема</button>
          <button type="button" aria-pressed={list} onClick={() => setList(true)}>Список</button>
        </div>
      </header>
      {list ? <div className="fr-roster" role="group" aria-label="Выбрать державу">
        {ids.map((id) => <button key={id} type="button" aria-pressed={!history && id === picked} onClick={() => focus(id)}>
          <Crest id={id} /><b>{factionName(id)}</b>
        </button>)}
      </div> : <div className="fr-chart-scroll" tabIndex={manyNations ? 0 : undefined} role="region" aria-label="Схема связей"><div className="fr-chart"
        style={{ "--fr-rows": rows } as CSSProperties}>
        <svg aria-hidden="true" width="100%" height="100%">
          {lines.map(({ start, end, bond }) => <line key={end.id}
            x1={start.x + "%"} y1={start.y + "%"} x2={end.x + "%"} y2={end.y + "%"}
            stroke={bonds[bond].color} strokeWidth={bond === "alliance" ? 4 : bond === "peace" ? 1 : 2}
            strokeDasharray={bond === "war" ? "6 3" : bond === "peace" ? "2 4" : undefined}
            opacity={bond === "peace" ? .5 : 1} />)}
        </svg>
        {nodes.map(({ id, x, y }) => <button key={id} type="button" className="fr-node"
          aria-pressed={!history && id === picked} aria-label={`Связи державы «${factionName(id)}»`}
          title={factionName(id)}
          style={{ left: x + "%", top: y + "%", "--faction": factionColor(id) } as CSSProperties}
          onClick={() => focus(id)}>
          <EnvoyPortrait id={id} /><span>{factionName(id)}</span>
        </button>)}
      </div></div>}
      {!list && <div className="fr-legend">{(["war", "vassalage", "alliance", "trade", "truce"] as const).map((bond) =>
        <span key={bond} style={{ color: bonds[bond].color }}><i />{bond === "truce" ? "Пакт" : bonds[bond].label}</span>)}</div>}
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
        {reports.map(({ id, label, round, bond, from, to, mutual }) => <li key={id}>
          <div className="fr-date">Раунд <b>{round}</b></div>
          <div><b style={{ color: bonds[bond].color }}>{label}</b>
            <div>{factionName(from)} {mutual ? "и" : "→"} {factionName(to)}</div></div>
        </li>)}
      </ol> : <>
        <div className="fr-list" key={picked}>
          {links.map(({ id, pair, bond, relation }) => {
            const label = relation?.independenceSince !== undefined ? "Война за независимость"
              : relation?.suzerain === id ? "Сюзерен" : relation?.vassal === id ? "Вассал" : describeBond(pair);
            return <button key={id} type="button" onClick={() => focus(id)}>
              <EnvoyPortrait id={id} /><strong>{factionName(id)}</strong>
              <span style={{ color: bonds[bond].color }}>{label}</span>
              <Icon name={bonds[bond].icon} style={{ color: bonds[bond].color }} />
            </button>;
          })}
        </div>
        {picked !== realm.player && <button className="fr-open" type="button" onClick={() => openNegotiations(picked)}>
          К переговорам <Icon name="arrow" />
        </button>}
      </>}
    </div>
  </section>;
}
