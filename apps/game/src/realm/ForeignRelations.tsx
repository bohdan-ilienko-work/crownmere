import { useState } from "react";
import type { CSSProperties } from "react";
import { getDiplomaticPair, vassalageBetween } from "@crownmere/simulation";
import type { Agreement, DiplomaticPair, DiplomacyState, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { factionColor, factionName } from "./ui";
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

function pointsFor(ids: number[]) {
  return ids.map((id, i) => {
    const angle = 2 * Math.PI * i / ids.length;
    return { id, x: 50 - Math.cos(angle) * 37, y: 47 - Math.sin(angle) * (ids.length === 6 ? 36 : 31) };
  });
}

export function ForeignRelations({ realm, target, openNegotiations }: {
  realm: RealmState; target: number; openNegotiations: (id: number) => void;
}) {
  const [picked, setPicked] = useState(target);
  const [history, setHistory] = useState(false);
  const nodes = pointsFor(realm.factions.filter(({ eliminated }) => !eliminated).map(({ id }) => id));
  const links = nodes.flatMap((a, i) => nodes.slice(i + 1).flatMap((b) => {
    const pair = getDiplomaticPair(realm.diplomacy, a.id, b.id);
    const relation = vassalageBetween(realm.diplomacy, a.id, b.id);
    const bond = relation && pair?.status !== "war" ? "vassalage" : pair && mainBond(pair);
    return pair && bond ? [{ a, b, pair, bond, relation, focus: a.id === picked || b.id === picked }] : [];
  })).sort((a, b) => rank.indexOf(b.bond) - rank.indexOf(a.bond));
  const reports = history ? dispatches(realm.diplomacy) : [];
  function focus(id: number) {
    setPicked(id);
    setHistory(false);
  }

  return <section className="foreign-relations" aria-label="Связи держав">
    <div className="fr-map">
      <div className="fr-chart">
        <svg aria-hidden="true" width="100%" height="100%">
          {links.map(({ a, b, bond, focus }) => <line key={a.id + "/" + b.id}
            x1={a.x + "%"} y1={a.y + "%"} x2={b.x + "%"} y2={b.y + "%"}
            stroke={bonds[bond].color} strokeWidth={bond === "alliance" ? 4 : bond === "peace" ? 1 : 2}
            strokeDasharray={bond === "war" ? "6 3" : bond === "peace" ? "2 4" : undefined}
            opacity={bond === "peace" ? (focus && !history ? .45 : .1) : focus || history ? 1 : .48} />)}
        </svg>
        {nodes.map(({ id, x, y }) => <button key={id} type="button" className="fr-node"
          aria-pressed={!history && id === picked} aria-label={`Связи державы «${factionName(id)}»`}
          style={{ left: x + "%", top: y + "%", "--faction": factionColor(id) } as CSSProperties}
          onClick={() => focus(id)}>
          <EnvoyPortrait id={id} /><span>{factionName(id)}</span>
        </button>)}
      </div>
      <div className="fr-legend">{(["war", "vassalage", "alliance", "trade", "truce"] as const).map((bond) =>
        <span key={bond} style={{ color: bonds[bond].color }}><i />{bond === "truce" ? "Пакт" : bonds[bond].label}</span>)}</div>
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
          {links.filter(({ focus }) => focus).reverse().map(({ a, b, pair, bond, relation }) => {
            const id = a.id === picked ? b.id : a.id;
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
