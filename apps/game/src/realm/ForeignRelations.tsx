import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent, TouchEvent } from "react";
import { getDiplomaticPair, realmWarHeadline, vassalageBetween } from "@crownmere/simulation";
import type { Agreement, DiplomaticPair, DiplomacyState, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { diplomacyGraphHits } from "./diplomacy-graph-hit";
import { diplomacyGraphPath } from "./diplomacy-graph-routing";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { foreignRelationDetails, hasBilateralObligation } from "./foreign-relation-details";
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
  compact: { label: "Договор", icon: "book", color: "#a7cff7" },
  peace: { label: "Мир", icon: "flag", color: "#c5b89f" },
} as const;
type Bond = keyof typeof bonds;
type RelationEdge = { from: number; to: number; bond: Bond };
type Inspection = { edge: RelationEdge } | { choices: RelationEdge[] };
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

function relationBetween(realm: RealmState, from: number, to: number) {
  const { diplomacy } = realm;
  const pair = getDiplomaticPair(diplomacy, from, to);
  const vassalage = vassalageBetween(diplomacy, from, to);
  let bond: Bond = vassalage && pair?.status !== "war" ? "vassalage" : pair ? mainBond(pair) : "peace";
  if (bond === "peace" && hasBilateralObligation(realm, from, to)) bond = "compact";
  const vassalStatus = vassalage?.independenceSince !== undefined ? "Война за независимость"
    : bond === "vassalage" ? vassalage?.suzerain === to ? "Сюзерен" : "Вассал" : undefined;
  const detail = bond === "compact" ? "Действующие обязательства" : pair ? describeBond(pair) : "Мир";
  return { id: to, bond, detail: vassalStatus ?? detail };
}

const chartLegend = [
  { bond: "war", label: "Война" },
  { bond: "vassalage", label: "Вассалитет" },
  { bond: "alliance", label: "Союз" },
  { bond: "trade", label: "Торговля" },
  { bond: "truce", label: "Пакт" },
] as const;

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

function RelationDetails({ realm, edge }: { realm: RealmState; edge: RelationEdge }) {
  const { from, to, bond } = edge;
  const { status, summary, terms } = foreignRelationDetails(realm, from, to);
  return <div className="fr-relation-detail" aria-label="Условия связи" role="region">
    <div className="fr-pair-banner">
      <div><EnvoyPortrait id={from} /><strong>{factionName(from)}</strong></div>
      <Icon name={bonds[bond].icon} style={{ color: bonds[bond].color }} />
      <div><EnvoyPortrait id={to} /><strong>{factionName(to)}</strong></div>
    </div>
    <div className="fr-pair-status" data-status={status}>
      <strong>{bond === "vassalage" ? bonds.vassalage.label : bonds[status].label}</strong>
      {summary && <p>{summary}</p>}
    </div>
    {terms.length > 0 && <ul className="fr-terms">
      {terms.map(({ id, kind, title, description, remaining, note }) => <li key={id} data-term={kind}>
        <div><strong>{title}</strong>{remaining && <b>{remaining}</b>}</div>
        <p>{description}</p>
        {note && <small>{note}</small>}
      </li>)}
    </ul>}
  </div>;
}

export function ForeignRelations({ realm, target, openNegotiations }: {
  realm: RealmState; target: number; openNegotiations: (id: number) => void;
}) {
  const [selection, setPicked] = useState(target);
  const [history, setHistory] = useState(false);
  const [list, setList] = useState(false);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [chartWidth, setChartWidth] = useState(0);
  const chartPanel = useRef<HTMLDivElement>(null);
  const chartScroll = useRef<HTMLDivElement>(null);
  const chartSvg = useRef<SVGSVGElement>(null);
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef<number | null>(null);
  const chartTouch = useRef<{ id: number; x: number; y: number } | null>(null);
  const lineTouchTime = useRef(-Infinity);
  useEffect(() => {
    const panel = chartPanel.current;
    if (!panel) return;
    const observer = new ResizeObserver(([entry]) => setChartWidth(entry.contentRect.width));
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  const ids = useMemo(() => realm.factions.filter(({ eliminated, uprising }) => !eliminated &&
    (!uprising || uprising.foundedRound !== undefined)).map(({ id }) => id), [realm.factions]);
  const picked = ids.includes(selection) ? selection : ids[0] ?? realm.player;
  const columns = Math.min(Math.max(3, Math.floor(chartWidth / 69)), 6, Math.max(1, ids.length));
  const rows = Math.max(1, Math.ceil(ids.length / columns));
  const chartSize = { width: columns * 100, height: rows * 96 };
  const edges = useMemo(() => ids.flatMap((from, fromIndex) => {
    return ids.slice(fromIndex + 1).flatMap((to, offset) => {
      const { bond } = relationBetween(realm, from, to);
      if (bond === "peace") return [];
      const path = diplomacyGraphPath(fromIndex, fromIndex + 1 + offset, columns, rows);
      return [{ from, to, bond, path }];
    });
  }), [realm, ids, columns, rows]);
  const link = inspection && "edge" in inspection ? inspection.edge : null;
  const choices = inspection && "choices" in inspection ? inspection.choices : null;
  useEffect(() => {
    const heading = detailsHeading.current;
    if (!inspection || !heading) return;
    heading.focus({ preventScroll: true });
    if (heading.getBoundingClientRect().bottom > window.innerHeight - 24) {
      heading.scrollIntoView({ block: "nearest" });
    }
  }, [inspection]);
  const neighbors = ids.filter((id) => id !== picked).map((id) => relationBetween(realm, picked, id))
    .sort((a, b) => rank.indexOf(a.bond) - rank.indexOf(b.bond) || factionName(a.id).localeCompare(factionName(b.id), "ru"));
  const neighborsById = new Map(neighbors.map((relation) => [relation.id, relation]));
  const highlights = ({ from, to }: RelationEdge) => link
    ? (from === link.from && to === link.to) || (from === link.to && to === link.from)
    : from === picked || to === picked;
  const mutedEdges = edges.filter((edge) => !highlights(edge));
  const focusedEdges = edges.filter(highlights);
  const renderEdges = (items: typeof edges, highlighted: boolean) => items.map((edge) =>
    <path key={`${edge.from}/${edge.to}`} d={edge.path} stroke={bonds[edge.bond].color}
      data-bond={edge.bond} data-from={edge.from} data-to={edge.to} data-highlighted={highlighted}
      vectorEffect="non-scaling-stroke" />);
  const reports = history ? dispatches(realm.diplomacy) : [];

  function focus(id: number) {
    setPicked(id);
    setHistory(false);
    setInspection(null);
  }

  function inspectAt(x: number, y: number, target: EventTarget) {
    const node = target instanceof Element ? target.closest(".fr-node")?.getBoundingClientRect() : undefined;
    if (node && x >= node.left && x <= node.right && y >= node.top && y <= node.bottom) return false;
    const bounds = chartSvg.current?.getBoundingClientRect();
    if (!bounds || !bounds.width || !bounds.height) return false;
    const hits = diplomacyGraphHits([...focusedEdges, ...mutedEdges],
      { x: x - bounds.left, y: y - bounds.top },
      { x: bounds.width / chartSize.width, y: bounds.height / chartSize.height });
    const closest = hits[0];
    // Narrow the tolerance inside the extra touch area around a faction card.
    if (!closest || (node && closest.distance > 3)) return false;
    const closeHits = hits.filter(({ distance }) => distance - closest.distance <= 2.25);
    returnFocus.current = null;
    setInspection(closeHits.length > 1 ? { choices: closeHits.map(({ edge }) => edge) } : { edge: closest.edge });
    return true;
  }

  function startChartTouch(event: TouchEvent<HTMLDivElement>) {
    lineTouchTime.current = -Infinity;
    const touch = event.touches.length === 1 ? event.touches[0] : undefined;
    chartTouch.current = touch ? { id: touch.identifier, x: touch.clientX, y: touch.clientY } : null;
  }

  function endChartTouch(event: TouchEvent<HTMLDivElement>) {
    const start = chartTouch.current;
    chartTouch.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch || touch.identifier !== start.id || Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 8) return;
    // Touch coordinates precede WebKit's adjustment of the generated click toward nearby buttons.
    if (!inspectAt(touch.clientX, touch.clientY, event.target)) return;
    lineTouchTime.current = performance.now();
    if (event.cancelable) event.preventDefault();
  }

  function clickChart(event: MouseEvent<HTMLDivElement>) {
    if (!event.detail) return;
    if (performance.now() - lineTouchTime.current < 400 || inspectAt(event.clientX, event.clientY, event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function closeInspection() {
    setInspection(null);
    const neighbor = returnFocus.current;
    requestAnimationFrame(() => {
      const row = neighbor ? document.getElementById(`fr-inspect-${neighbor}`) : null;
      (row ?? chartScroll.current)?.focus({ preventScroll: true });
    });
  }

  return <section className="foreign-relations" aria-label="Связи держав">
    <div ref={chartPanel} className="fr-map" data-list={list}>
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
      </div> : <>
        <div ref={chartScroll} className="fr-chart-scroll" tabIndex={0} role="region" aria-label="Схема связей">
          <div className="fr-diagram" onClickCapture={clickChart} onTouchStartCapture={startChartTouch} onTouchEndCapture={endChartTouch}
            onTouchCancelCapture={() => { chartTouch.current = null; }}
            style={{ "--fr-columns": columns, "--fr-rows": rows } as CSSProperties}>
            <svg ref={chartSvg} className="fr-lines" viewBox={`0 0 ${chartSize.width} ${chartSize.height}`} preserveAspectRatio="none" aria-hidden="true">
              <g className="fr-muted-lines">{renderEdges(mutedEdges, false)}</g>
              <g>{renderEdges(focusedEdges, true)}</g>
            </svg>
            {ids.map((id) => {
              const { bond, detail } = neighborsById.get(id) ?? { bond: "peace", detail: "" };
              const isLinkParty = !!link && (link.from === id || link.to === id);
              return <div key={id} className="fr-node-cell">
                <button type="button" className="fr-node" aria-pressed={id === picked} data-faction={id}
                  data-related={link ? isLinkParty : bond !== "peace"} data-link-party={isLinkParty}
                  onClick={() => focus(id)} aria-label={detail ? `${factionName(id)} · ${detail}` : factionName(id)}
                  title={detail ? `${factionName(id)} · ${detail}` : factionName(id)}
                  style={{ "--fr-faction": factionColor(id), "--fr-bond": bonds[isLinkParty ? link.bond : bond].color } as CSSProperties}>
                  <EnvoyPortrait id={id} />
                  <strong>{factionName(id)}</strong>
                </button>
              </div>;
            })}
          </div>
        </div>
        <ul className="fr-legend" aria-label="Условные обозначения">
          {chartLegend.map(({ bond, label }) => <li key={bond} data-bond={bond} style={{ color: bonds[bond].color }}>{label}</li>)}
        </ul>
      </>}
    </div>
    <div className="fr-dossier">
      <header>
        <h3 ref={detailsHeading} tabIndex={inspection ? -1 : undefined}>
          {link ? "Связь держав" : choices ? "Выберите связь" : history ? "Летопись" : factionName(picked)}
          {!inspection && !history && picked === realm.player && <small> · Вы</small>}
        </h3>
        {inspection ? <button type="button" aria-label="Закрыть сведения о связи" onClick={closeInspection}>
          <Icon name="back" /> Назад
        </button> : <button type="button" onClick={() => setHistory(!history)}>
          <Icon name={history ? "back" : "book"} />{history ? "К связям" : "Летопись"}
        </button>}
      </header>
      {link ? <RelationDetails key={`${link.from}/${link.to}`} realm={realm} edge={link} />
        : choices ? <div className="fr-line-choices" role="group" aria-label="Линии под касанием">
          {choices.map((edge) => <button key={`${edge.from}/${edge.to}`} type="button" onClick={() => setInspection({ edge })}>
            <Icon name={bonds[edge.bond].icon} style={{ color: bonds[edge.bond].color }} />
            <span><strong>{factionName(edge.from)} · {factionName(edge.to)}</strong><small>{bonds[edge.bond].label}</small></span>
          </button>)}
        </div> : history ? <ol className="fr-log">
        {reports.length === 0 && <li>Пока нет известий. Здесь появятся объявления войны, договоры и разрывы союзов.</li>}
        {reports.map(({ id, label, round, bond, text }) => <li key={id}>
          <div className="fr-date">Раунд <b>{round}</b></div>
          <div><b style={{ color: bonds[bond].color }}>{label}</b>
            <div>{text}</div></div>
        </li>)}
      </ol> : <>
        <div className="fr-list" key={picked}>
          {neighbors.map(({ id, bond, detail }) =>
            <div className="fr-neighbor" key={id}>
              <button type="button" className="fr-neighbor-main" onClick={() => focus(id)}>
                <EnvoyPortrait id={id} /><strong>{factionName(id)}</strong>
                <span style={{ color: bonds[bond].color }}>{detail}</span>
              </button>
              {bond !== "peace" && <button type="button" className="fr-inspect-link" id={`fr-inspect-${id}`}
                aria-label={`Условия связи · ${factionName(picked)} и ${factionName(id)}`} onClick={() => {
                  returnFocus.current = id;
                  setInspection({ edge: { from: picked, to: id, bond } });
                }}>
                <Icon name={bonds[bond].icon} style={{ color: bonds[bond].color }} />
              </button>}
            </div>,
          )}
        </div>
        {picked !== realm.player && <button className="fr-open" type="button" onClick={() => openNegotiations(picked)}>
          К переговорам <Icon name="arrow" />
        </button>}
      </>}
    </div>
  </section>;
}
