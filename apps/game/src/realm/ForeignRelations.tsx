import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent, TouchEvent } from "react";
import { realmDiplomaticIntel, realmWarHeadline } from "@crownmere/simulation";
import type { Agreement, DiplomaticPair, DiplomacyState, RealmDiplomaticIntel, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { translate } from "../locales/messages";
import { diplomacyGraphHits } from "./diplomacy-graph-hit";
import { diplomacyGraphPath } from "./diplomacy-graph-routing";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { foreignRelationDetails, hasBilateralObligation, independenceWar } from "./foreign-relation-details";
import { Crest, factionColor, factionName } from "./ui";
import "./foreign-relations.css";

const bonds = {
  war: { label: "War", icon: "sword", color: "#fc856b" },
  vassalage: { label: "Vassalage", icon: "flag", color: "#dbc1f4" },
  alliance: { label: "Alliance", icon: "guard", color: "#b7d985" },
  trade: { label: "Trade", icon: "coin", color: "#ecc16c" },
  truce: { label: "Truce", icon: "flag", color: "#a7cff7" },
  nonaggression: { label: "Non-aggression", icon: "flag", color: "#a7cff7" },
  passage: { label: "Passage", icon: "boot", color: "#a7cff7" },
  compact: { label: "Treaty", icon: "book", color: "#a7cff7" },
  peace: { label: "Peace", icon: "flag", color: "#c5b89f" },
  unknown: { label: "No intelligence", icon: "inspect", color: "#aa9b81" },
} as const;
type Bond = keyof typeof bonds;
type RelationEdge = { from: number; to: number; bond: Bond };
type Inspection = { edge: RelationEdge } | { choices: RelationEdge[] };
const rank = Object.keys(bonds) as Bond[];
const pairKey = (a: number, b: number) => a < b ? `${a}/${b}` : `${b}/${a}`;
const isEdge = (bond: Bond) => bond !== "peace" && bond !== "unknown";

function mainBond(pair: DiplomaticPair): Bond {
  return rank.find((kind) => pair.status === kind || pair.treaties.some((treaty) => treaty.kind === kind)) ?? "peace";
}

function describeBond(pair: DiplomaticPair) {
  if (pair.status === "truce" && pair.truceThrough) return `Truce until round ${pair.truceThrough}`;
  if (!pair.treaties.length) return bonds[pair.status].label;
  return pair.treaties.map(({ kind, grantor }) => grantor === undefined ? bonds[kind].label
    : `Passage through ${factionName(grantor)} territory`).join(" · ");
}

function relationBetween(realm: RealmState, from: number, to: number, intel?: RealmDiplomaticIntel) {
  if (!intel) return { id: to, bond: "unknown" as const, detail: bonds.unknown.label, canInspect: false };
  const { pair, vassalage } = intel;
  let bond: Bond = vassalage && pair.status !== "war" ? "vassalage" : mainBond(pair);
  if (bond === "peace" && hasBilateralObligation(realm, from, to, intel)) bond = "compact";
  if (intel.source === "report") {
    return { id: to, bond, detail: `${bonds[bond].label} · round ${intel.learnedRound} report`, canInspect: true };
  }
  const vassalStatus = independenceWar(intel) ? "War of independence"
    : bond === "vassalage" ? vassalage?.suzerain === to ? "Suzerain" : "Vassal" : undefined;
  const detail = bond === "compact" ? "Active obligations" : describeBond(pair);
  return { id: to, bond, detail: vassalStatus ?? detail, canInspect: isEdge(bond) };
}

const chartLegend = [
  { bond: "war", label: "War" },
  { bond: "vassalage", label: "Vassalage" },
  { bond: "alliance", label: "Alliance" },
  { bond: "trade", label: "Trade" },
  { bond: "truce", label: "Pact" },
] as const;

const announcements: Record<string, [string, Bond]> = {
  war: ["Declaration of war", "war"], betrayal: ["Betrayal", "war"],
  "alliance-aid": ["Aid to ally", "alliance"], "alliance-refusal": ["Refusal of defense and broken alliance", "war"],
  termination: ["Termination notice", "truce"],
  "package-demand": ["Ultimatum", "war"],
  "founding-war": ["Pre-campaign war", "war"],
  "founding-truce": ["Pre-campaign truce", "truce"],
  vassalage: ["Vassalage recognized", "vassalage"],
  "vassalage-released": ["Vassal freed", "vassalage"],
  "independence-war": ["War of independence", "war"],
  "independence-recognized": ["Independence recognized", "vassalage"],
  "rebel-independence": ["Community independence declared", "war"],
  surrender: ["Surrender accepted", "vassalage"],
  restoration: ["Realm restored", "vassalage"],
};

function dispatches({ history, compacts }: Pick<DiplomacyState, "history" | "compacts">) {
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
    const connector = mutual ? translate("and") : "→";
    const text = war ? realmWarHeadline(from, to) : `${translate(factionName(from))} ${connector} ${translate(factionName(to))}`;
    return [{ id, label: war && independence ? kind === "betrayal" ? "War of independence · obligations broken" : "War of independence" : label,
      bond, round, text }];
  }).reverse();
}

function RelationDetails({ realm, edge, intel, openNegotiations }: {
  realm: RealmState; edge: RelationEdge; intel: RealmDiplomaticIntel; openNegotiations: (id: number) => void;
}) {
  const { from, to, bond } = edge;
  const { status, summary, terms } = foreignRelationDetails(realm, from, to, intel);
  function party(id: number) {
    const portrait = <><EnvoyPortrait id={id} /><strong>{factionName(id)}</strong></>;
    if (id === realm.player) return <div className="fr-pair-party">{portrait}</div>;
    return <button type="button" className="fr-pair-party" aria-label={`Negotiations · ${factionName(id)}`}
      onClick={() => openNegotiations(id)}>
      {portrait}
    </button>;
  }
  return <div className="fr-relation-detail" aria-label={"Relationship terms"} role="region">
    <div className="fr-pair-banner">
      {party(from)}
      <Icon name={bonds[bond].icon} style={{ color: bonds[bond].color }} />
      {party(to)}
    </div>
    {intel.source === "report" && <div className="fr-report-source">
      {intel.quality === "partial" ? "Partial report" : "Agent report"}{` · round ${intel.learnedRound}`}
      {intel.quality === "full" && <small>Terms and duration at time of report.</small>}
    </div>}
    <div className="fr-pair-status" data-status={status}>
      <strong>{intel.quality === "partial" || bond === "vassalage" ? bonds[bond].label : bonds[status].label}</strong>
      {intel.quality === "partial" && <p>Terms and duration are unknown.</p>}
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
  const intelByPair = useMemo(() => {
    const known = new Map<string, RealmDiplomaticIntel>();
    for (const [index, from] of ids.entries()) {
      for (const to of ids.slice(index + 1)) {
        const intel = realmDiplomaticIntel(realm, realm.player, from, to);
        if (intel) known.set(pairKey(from, to), intel);
      }
    }
    return known;
  }, [realm, ids]);
  const edges = useMemo(() => ids.flatMap((from, fromIndex) => {
    return ids.slice(fromIndex + 1).flatMap((to, offset) => {
      const { bond } = relationBetween(realm, from, to, intelByPair.get(pairKey(from, to)));
      if (!isEdge(bond)) return [];
      const path = diplomacyGraphPath(fromIndex, fromIndex + 1 + offset, columns, rows);
      return [{ from, to, bond, path }];
    });
  }), [realm, ids, columns, rows, intelByPair]);
  const link = inspection && "edge" in inspection ? inspection.edge : null;
  const inspectedIntel = link ? intelByPair.get(pairKey(link.from, link.to)) : undefined;
  const choices = inspection && "choices" in inspection ? inspection.choices : null;
  useEffect(() => {
    const heading = detailsHeading.current;
    if (!inspection || !heading) return;
    heading.focus({ preventScroll: true });
    if (heading.getBoundingClientRect().bottom > window.innerHeight - 24) {
      heading.scrollIntoView({ block: "nearest" });
    }
  }, [inspection]);
  const neighbors = ids.filter((id) => id !== picked).map((id) => relationBetween(realm, picked, id, intelByPair.get(pairKey(picked, id))))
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
  const visibleEvents = new Map<string, DiplomacyState["history"][number]>();
  const visibleCompacts = new Map<string, NonNullable<DiplomacyState["compacts"]>[number]>();
  if (history) {
    for (const event of realm.diplomacy.history) {
      if (event.from === realm.player || event.to === realm.player) visibleEvents.set(event.id, event);
    }
    for (const compact of realm.diplomacy.compacts ?? []) {
      if (compact.parties.includes(realm.player)) visibleCompacts.set(compact.id, compact);
    }
    for (const intel of intelByPair.values()) {
      if (intel.source === "direct") continue;
      for (const event of intel.history) {
        if ((intel.historyQuality?.[event.id] ?? intel.quality) === "full") visibleEvents.set(event.id, event);
      }
      if (intel.quality === "full") {
        for (const compact of intel.compacts) visibleCompacts.set(compact.id, compact);
      }
    }
  }
  const reports = history ? dispatches({
    history: [...visibleEvents.values()].sort((a, b) => a.round - b.round || a.id.localeCompare(b.id, "en", { numeric: true })),
    compacts: [...visibleCompacts.values()],
  }) : [];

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

  return <section className="foreign-relations" aria-label={"Realm relations"}>
    <div ref={chartPanel} className="fr-map" data-list={list}>
      <header className="fr-chart-bar">
        <span>Realms <strong>{ids.length}</strong></span>
        <div className="fr-chart-tabs" role="group" aria-label={"Relationship view"}>
          <button type="button" aria-pressed={!list} onClick={() => setList(false)}>Diagram</button>
          <button type="button" aria-pressed={list} onClick={() => setList(true)}>List</button>
        </div>
      </header>
      {list ? <div className="fr-roster" role="group" aria-label={"Choose a faction"}>
        {ids.map((id) => <button key={id} type="button" aria-pressed={id === picked} onClick={() => focus(id)}>
          <Crest id={id} /><b>{factionName(id)}</b>
        </button>)}
      </div> : <>
        <div ref={chartScroll} className="fr-chart-scroll" tabIndex={0} role="region" aria-label={"Relations diagram"}>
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
                  data-related={link ? isLinkParty : isEdge(bond)} data-link-party={isLinkParty}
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
        <ul className="fr-legend" aria-label={"Legend"}>
          {chartLegend.map(({ bond, label }) => <li key={bond} data-bond={bond} style={{ color: bonds[bond].color }}>{label}</li>)}
        </ul>
      </>}
    </div>
    <div className="fr-dossier">
      <header>
        <h3 ref={detailsHeading} tabIndex={inspection ? -1 : undefined}>
          {link ? "Realm relationship" : choices ? "Select a relationship" : history ? "Chronicle" : factionName(picked)}
          {!inspection && !history && picked === realm.player && <small> · You</small>}
        </h3>
        {inspection ? <button type="button" aria-label={"Close relationship details"} onClick={closeInspection}>
          <Icon name="back" /> Back
        </button> : <button type="button" onClick={() => setHistory(!history)}>
          <Icon name={history ? "back" : "book"} />{history ? "To relations" : "Chronicle"}
        </button>}
      </header>
      {link && inspectedIntel ? <RelationDetails key={`${link.from}/${link.to}`} realm={realm} edge={link} intel={inspectedIntel}
        openNegotiations={openNegotiations} />
        : choices ? <div className="fr-line-choices" role="group" aria-label={"Lines at tap"}>
          {choices.map((edge) => <button key={`${edge.from}/${edge.to}`} type="button" onClick={() => setInspection({ edge })}>
            <Icon name={bonds[edge.bond].icon} style={{ color: bonds[edge.bond].color }} />
            <span><strong>{factionName(edge.from)} · {factionName(edge.to)}</strong><small>{bonds[edge.bond].label}</small></span>
          </button>)}
        </div> : history ? <ol className="fr-log">
        {reports.length === 0 && <li>Reports from your envoys and networks will appear here.</li>}
        {reports.map(({ id, label, round, bond, text }) => <li key={id}>
          <div className="fr-date">Round <b>{round}</b></div>
          <div><b style={{ color: bonds[bond].color }}>{label}</b>
            <div>{text}</div></div>
        </li>)}
      </ol> : <>
        <div className="fr-list" key={picked}>
          {neighbors.map(({ id, bond, detail, canInspect }) =>
            <div className="fr-neighbor" key={id}>
              <button type="button" className="fr-neighbor-main" onClick={() => focus(id)}>
                <EnvoyPortrait id={id} /><strong>{factionName(id)}</strong>
                <span style={{ color: bonds[bond].color }}>{detail}</span>
              </button>
              {canInspect && <button type="button" className="fr-inspect-link" id={`fr-inspect-${id}`}
                aria-label={`Relationship terms · ${factionName(picked)} and ${factionName(id)}`} onClick={() => {
                  returnFocus.current = id;
                  setInspection({ edge: { from: picked, to: id, bond } });
                }}>
                <Icon name={bonds[bond].icon} style={{ color: bonds[bond].color }} />
              </button>}
            </div>,
          )}
        </div>
        {picked !== realm.player && <button className="fr-open" type="button" onClick={() => openNegotiations(picked)}>
          To negotiations <Icon name="arrow" />
        </button>}
      </>}
    </div>
  </section>;
}
