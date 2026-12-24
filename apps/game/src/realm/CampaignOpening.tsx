import { useLayoutEffect, useRef } from "react";
import { atlas, getDiplomaticPair, imperialCapitalId, provinceAt, realmStartDisputes, realmStartRole, relationship,
  vassalageBetween, worldLandmasses } from "@crownmere/simulation";
import type { DiplomacyState, Point, RealmStartPlan, RealmStartRecord, RealmStartRole } from "@crownmere/simulation";
import { Icon } from "../icons";
import { CampaignArtwork } from "./CampaignArtwork";
import { agreementNames } from "./DiplomacyTerms";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { Button, Crest, Dialog, factionColor, factionName, provinceName } from "./ui";
import "./campaign-opening.css";

const statusNames = { peace: "Peace", war: "War", truce: "Truce" };
const disputeNames = { border: "Border", port: "Trade route", history: "Long-standing dispute" };
export const realmStartRoleNames = { major: "Major", minor: "Minor" };

export function StartingRanks({ ids, roles }: { ids: readonly number[]; roles?: Readonly<Record<number, RealmStartRole>> }) {
  const majors = ids.filter((id) => (roles?.[id] ?? realmStartRole(id)) === "major").length;
  return <span className="starting-ranks" aria-label={"Starting ranks"}>
    <span><i data-start-rank="major" />Majors <b>{majors}</b></span>
    <span><i data-start-rank="minor" />Minors <b>{ids.length - majors}</b></span>
  </span>;
}

function mapTransform(width: number, height: number) {
  const [worldWidth, worldHeight] = atlas.coordinates.dimensions;
  const scale = Math.max(0.01, Math.min((width - 16) / worldWidth, (height - 16) / worldHeight));
  return { scale, x: (width - worldWidth * scale) / 2, y: (height - worldHeight * scale) / 2 };
}

function outline(ring: readonly Point[], closed = true) {
  const path = new Path2D();
  path.moveTo(...ring[0]);
  for (const point of ring.slice(1)) path.lineTo(...point);
  if (closed) path.closePath();
  return path;
}

export function CampaignTerritoryMap({ plan, selected, onProvince }: {
  plan: RealmStartPlan; selected: number; onProvince: (id: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    const land = worldLandmasses.map((item) => ({ ...item, path: outline(item.ring) }));
    const cells = atlas.provinces.map((site) => ({ ...site, path: outline(site.unclippedLandCell) }));
    const rivers = atlas.water.tributaries.map(({ centerline }) => outline(centerline, false));
    const capitals = new Map(atlas.factions.filter(({ id }) => plan.roster.includes(id))
      .map(({ id, capital }) => [capital, plan.start.roles[id] ?? realmStartRole(id)]));
    function render() {
      if (!element || !ctx) return;
      const { clientWidth: width, clientHeight: height } = element;
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const sea = ctx.createLinearGradient(0, 0, width, height);
      sea.addColorStop(0, "#263e43");
      sea.addColorStop(1, "#142d34");
      ctx.fillStyle = sea;
      ctx.fillRect(0, 0, width, height);
      const { scale, x, y } = mapTransform(width, height);
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.lineJoin = "round";
      for (const coast of land) {
        ctx.save();
        ctx.clip(coast.path);
        ctx.fillStyle = "#77735b";
        ctx.fill(coast.path);
        for (const { id, landmassId, path } of cells) {
          if (coast.id !== landmassId) continue;
          const owner = plan.owners[id];
          ctx.globalAlpha = owner === selected ? 0.9 : owner === null ? 1 : 0.55;
          ctx.fillStyle = owner === null ? "#89836a" : factionColor(owner);
          ctx.fill(path);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = "#2f2c23bb";
          ctx.lineWidth = 0.65 / scale;
          ctx.stroke(path);
        }
        ctx.strokeStyle = "#294e57bd";
        ctx.lineWidth = 0.85 / scale;
        rivers.forEach((river) => ctx.stroke(river));
        ctx.restore();
        ctx.strokeStyle = "#c3ae7888";
        ctx.lineWidth = 0.8 / scale;
        ctx.stroke(coast.path);
      }
      for (const { id, gate } of cells) {
        const role = capitals.get(id);
        const imperial = id === imperialCapitalId;
        const important = role || imperial;
        const radius = (imperial ? 3.25 : role === "major" ? 3.0 : role ? 2.65 : 1.15) / scale;
        ctx.beginPath();
        if (role === "major") {
          ctx.moveTo(gate[0], gate[1] - radius);
          ctx.lineTo(gate[0] + radius, gate[1]);
          ctx.lineTo(gate[0], gate[1] + radius);
          ctx.lineTo(gate[0] - radius, gate[1]);
          ctx.closePath();
        } else ctx.arc(gate[0], gate[1], radius, 0, 2 * Math.PI);
        ctx.fillStyle = imperial || role === "major" ? "#ffe8a6" : important ? "#e5d7b4" : "#332b20bb";
        ctx.fill();
        if (important) {
          ctx.lineWidth = 1 / scale;
          ctx.strokeStyle = "#322b22";
          ctx.stroke();
        }
      }
    }
    const resized = new ResizeObserver(render);
    resized.observe(element);
    render();
    return () => resized.disconnect();
  }, [plan, selected]);
  return <><canvas ref={canvas} className="opening-territory-map" aria-label={"Starting borders"}
    onClick={(event) => {
      const rect = event.currentTarget.getBoundingClientRect();
      const { scale, x, y } = mapTransform(rect.width, rect.height);
      const site = provinceAt([(event.clientX - rect.left - x) / scale, (event.clientY - rect.top - y) / scale]);
      if (site) onProvince(site.id);
    }} /><div className="opening-map-legend" aria-label={"Capitals on map"}>
      <span><i data-start-rank="major" />Major capital</span><span><i data-start-rank="minor" />Minor capital</span>
    </div></>;
}

function relationsFor(diplomacy: DiplomacyState, faction: number) {
  return diplomacy.factionIds.flatMap((id) => {
    const pair = getDiplomaticPair(diplomacy, faction, id);
    return pair ? [{ id, pair, vassalage: vassalageBetween(diplomacy, faction, id) }] : [];
  });
}

type OpeningRelation = ReturnType<typeof relationsFor>[number];

function relationPriority({ pair, vassalage }: OpeningRelation) {
  if (pair.status === "war") return 0;
  if (vassalage) return 1;
  if (pair.status === "truce") return 2;
  return 3;
}

function hasObligation({ pair, vassalage }: OpeningRelation) {
  return pair.status !== "peace" || pair.treaties.length > 0 || vassalage !== undefined;
}

function RelationsList({ diplomacy, faction, relations, preview = false, onFaction }: {
  diplomacy: DiplomacyState; faction: number; relations: OpeningRelation[]; preview?: boolean; onFaction?: (id: number) => void;
}) {
  if (!relations.length) return <p>No active wars or obligations.</p>;
  return <ul className="opening-relation-list">{relations.map(({ id, pair, vassalage }) => {
    const treaties = pair.treaties.map(({ kind }) => agreementNames[kind]);
    if (vassalage) {
      const role = vassalage.suzerain === id ? (preview ? "Suzerain" : "Your suzerain") : (preview ? "Vassal" : "Your vassal");
      treaties.unshift(role);
    }
    const status = pair.status === "truce" && pair.truceThrough !== undefined
      ? `Truce until round ${pair.truceThrough}` : statusNames[pair.status];
    return <li key={id}>
      <div><Crest id={id} /><strong>{factionName(id)}</strong><span data-status={pair.status}>{status}</span></div>
      {treaties.length > 0 && <small>{treaties.join(" · ")}</small>}
      {preview && <small className="opening-relation-attitudes">
        <span>{`Attitude of «${factionName(faction)}» toward «${factionName(id)}» ${relationship(diplomacy, faction, id)}`}</span>
        <span>{`Attitude of «${factionName(id)}» toward «${factionName(faction)}» ${relationship(diplomacy, id, faction)}`}</span>
      </small>}
      {onFaction && <Button onClick={() => onFaction(id)}>To council</Button>}
    </li>;
  })}</ul>;
}

function OpeningDisputes({ start, faction, onProvince }: {
  start: RealmStartRecord; faction: number; onProvince?: (province: string) => void;
}) {
  const disputes = realmStartDisputes(start, faction);
  return disputes.length ? <ul className="opening-dispute-list">{disputes.map(({ id, from, against, kind, provinceId, text }) => <li key={id}>
    <div><strong>{disputeNames[kind]}</strong><small>{factionName(from)} → {factionName(against)}</small></div>
    <p>{text}</p>
    {provinceId && (onProvince ? <Button onClick={() => onProvince(provinceId)}><Icon name="map" />{provinceName(provinceId)}</Button>
      : <small>{provinceName(provinceId)}</small>)}
  </li>)}</ul> : <p>No unresolved disputes.</p>;
}

export function WorldStartPreview({ plan, selected, onFaction }: {
  plan: RealmStartPlan; selected: number; onFaction: (id: number) => void;
}) {
  const relations = relationsFor(plan.diplomacy, selected);
  const obligations = relations.filter(hasObligation).sort((a, b) => relationPriority(a) - relationPriority(b));
  const otherRelations = relations.filter((relation) => !hasObligation(relation));
  const counts = Object.values(plan.owners).reduce<Record<number, number>>((totals, owner) => {
    if (owner !== null) totals[owner] = (totals[owner] ?? 0) + 1;
    return totals;
  }, {});
  return <section className="opening-preview" aria-label={"Starting territory preview"}>
    <div><StartingRanks ids={plan.roster} roles={plan.start.roles} />
      <nav aria-label={"Realms on map"} className="opening-preview-factions">{plan.roster.map((id) => {
        const rank = plan.start.roles[id] ?? realmStartRole(id);
        return <Button key={id} aria-pressed={id === selected} data-start-rank={rank}
          aria-label={`${factionName(id)}, ${realmStartRoleNames[rank]} at start, provinces ${counts[id] ?? 0}`}
          title={factionName(id)} onClick={() => onFaction(id)} style={{ borderColor: factionColor(id) }}>
          <EnvoyPortrait id={id} className="opening-faction-portrait" /><span>{counts[id] ?? 0}</span>
        </Button>;
      })}</nav></div>
    <div className="opening-preview-notes" key={selected}>
      <div className="opening-preview-art"><CampaignArtwork scene="kingdom" faction={selected} variant="full" /></div>
      <div>
        <h2>{factionName(selected)} <small>{realmStartRoleNames[plan.start.roles[selected] ?? realmStartRole(selected)]} at the start</small></h2>
        <div className="opening-preview-diplomacy">
          <section><h3>Wars and obligations</h3>
            <RelationsList diplomacy={plan.diplomacy} faction={selected} relations={obligations} preview />
          </section>
          <section><h3>Sources of tension</h3>
            <OpeningDisputes start={plan.start} faction={selected} />
          </section>
        </div>
        {otherRelations.length > 0 && <details className="opening-preview-other-relations">
          <summary>Relations with other realms</summary>
          <RelationsList diplomacy={plan.diplomacy} faction={selected} relations={otherRelations} preview />
        </details>}
      </div>
    </div>
  </section>;
}

export function CampaignOpening({ start, diplomacy, player, proceed, onProvince, onFaction }: {
  start: RealmStartRecord; diplomacy: DiplomacyState; player: number; proceed: () => void;
  onProvince: (id: string) => void; onFaction: (id: number) => void;
}) {
  const capital = atlas.factions.find(({ id }) => id === player)?.capital;
  const obligations = relationsFor(diplomacy, player).filter(hasObligation).sort((a, b) => relationPriority(a) - relationPriority(b));
  return <Dialog title={"First turn"} blocked wide footer={<Button primary autoFocus onClick={proceed}><Icon name="arrow" /> To map</Button>}>
    <div className="opening-briefing">
      <div className="opening-banner"><EnvoyPortrait id={player} className="opening-faction-portrait" /><div><h3>{factionName(player)}</h3>
        <p>{capital && provinceName(capital)}</p></div></div>
      <div className="opening-briefing-columns">
        <section><h3><Icon name="flag" /> Wars and obligations</h3>
          <RelationsList diplomacy={diplomacy} faction={player} relations={obligations} onFaction={onFaction} /></section>
        <section><h3><Icon name="book" /> Unresolved disputes</h3>
          <OpeningDisputes start={start} faction={player} onProvince={onProvince} /></section>
      </div>
    </div>
  </Dialog>;
}
