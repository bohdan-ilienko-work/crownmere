import { useState } from "react";
import {
  commodityNames, heroForGroup, realmPassageWarAllowed, realmTradeRouteOptions, tradeInterceptRange,
} from "@crownmere/simulation";
import type { Point, RealmAction, RealmPassage, RealmState, RealmTradeRoute } from "@crownmere/simulation";
import { Icon } from "../icons";
import { translate } from "../locales/messages";
import type { Group } from "./Services";
import type { RealmSession } from "./useRealm";
import { Button, Crest, Dialog, factionName, provinceName } from "./ui";
import { CampaignArtwork } from "./CampaignArtwork";
import "./campaign-routes.css";

type Base = { realm: RealmState; session: RealmSession };
const commander = (realm: RealmState, id: string) => heroForGroup(realm.heroes, id)?.name ?? "No commander";

export function PassageDecision({ realm, session, incident }: Base & { incident: RealmPassage }) {
  const { stage, owner, visitor, provinceId, armyId, fleet } = incident;
  const answer = (choice: Extract<RealmAction, { type: "answer-passage" }>["choice"]) =>
    session.send({ type: "answer-passage", id: incident.id, choice });
  const title = stage === "ultimatum" ? "Ultimatum" : stage === "refused" ? "Troops refused to leave"
    : stage === "owner" ? "Foreign army on your land" : fleet ? "Dock closed" : "Passage closed";
  const guest = visitor === realm.player;
  const other = owner === realm.player ? visitor : owner;
  return <Dialog title={title} blocked>
    <div className="campaign-artwork-layout">
      <CampaignArtwork scene={fleet ? "harbor" : "council"} faction={other} variant="panel" />
      <div>
        <p><Crest id={other} /> {factionName(other)} · {commander(realm, armyId)}{provinceId && " · " + provinceName(provinceId)}</p>
        {stage === "notice" ? <>
          <p>{fleet ? "The fleet no longer has access to the dock." : "Right of passage along the route was lost."} The previous order has been canceled.</p>
          <Button primary onClick={() => answer("acknowledge")}>Got It</Button>
        </> : <>
          {stage === "visitor" && <p>Passage rights expired. Order cancelled. Staying costs 10 relations. The landowner may demand withdrawal.</p>}
          {stage === "owner" && <p>Passage rights were lost. Wait or demand withdrawal. Their commander decides whether to leave.</p>}
          {stage === "ultimatum" && <p>The ruler demands that the troops withdraw. If you refuse, the army will stay put and relations will fall by 15.{realmPassageWarAllowed(realm, incident) && " War is possible."}</p>}
          {stage === "refused" && <p>The foreign commander rejected the demand. Troops remain on your land.</p>}
          {guest && <p>{incident.exit ? "If accepted, the army withdraws to the border, continuing next turn if needed."
            : "No land exit. If accepted, troops wait off map for safe return."}</p>}
          <div className="action-stack">
            {guest ? <Button primary onClick={() => answer("withdraw")}>Withdraw to border</Button>
              : <Button primary onClick={() => answer("tolerate")}>Do nothing for now</Button>}
            {stage === "ultimatum" && <Button onClick={() => answer("refuse")}>Refuse and stay</Button>}
            {stage === "visitor" && <Button onClick={() => answer("ignore")}>Stay · relations −10</Button>}
            {stage === "owner" && <Button onClick={() => answer("ultimatum")}>Demand withdrawal</Button>}
            {stage === "refused" && (realmPassageWarAllowed(realm, incident)
              ? <Button onClick={() => answer("war")}>Declare war</Button>
              : <p>Active obligations prohibit war.</p>)}
          </div>
        </>}
        {session.notice && <p role="status">{session.notice}</p>}
      </div>
    </div>
  </Dialog>;
}

export function routeDistance(route: RealmTradeRoute, group: Group) {
  if ((group.type === "fleet") !== (route.mode === "sea")) return Infinity;
  const [x, y] = group.position;
  let nearest = Infinity;
  for (const line of route.segments) for (let i = 1; i < line.length; i++) {
    const [a, b] = line[i - 1];
    const dx = line[i][0] - a, dy = line[i][1] - b;
    const t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(x - a - t * dx, y - b - t * dy));
  }
  return nearest;
}

const name = (route: RealmTradeRoute) => {
  const from = route.fromCityId ? provinceName(route.fromCityId) : "Beyond the fog";
  const to = route.toCityId ? provinceName(route.toCityId) : route.mode === "sea" ? "Open sea" : "Beyond the fog";
  return `${translate(from)} → ${translate(to)}`;
};
const cargo = ({ flow }: RealmTradeRoute) => [
  flow.gold > 0 && flow.gold + " gold", flow.commodity && flow.amount && translate(commodityNames[flow.commodity]) + " " + flow.amount,
].filter(Boolean).join(" · ");

export function TradeRoutes({ realm, session, routes, groups, initial, groupId, close, locate, council, show, toggle }: Base & {
  show: boolean; toggle: () => void;
  routes: RealmTradeRoute[]; groups: Group[]; initial?: string; groupId?: string;
  close: () => void; locate: (route: RealmTradeRoute, point: Point) => void; council: (id: number) => void;
}) {
  const [id, setId] = useState(initial);
  const [commanderId, selectCommander] = useState(groupId);
  const route = routes.find((r) => id === r.id) ?? routes[0];
  if (!route) return <Dialog title={"Trade routes"} onClose={close}><p>No active routes in sight.</p></Dialog>;
  const claim = route.interception;
  const own = route.owner === realm.player || route.partnerId === realm.player;
  const available = groups.filter((g) => g.faction === realm.player && routeDistance(route, g) <= tradeInterceptRange[route.mode] + 0.00001);
  const group = available.find((g) => g.id === commanderId) ?? available[0];
  const options = realmTradeRouteOptions(realm, route, group?.id);
  const intercept = (method: "tribute" | "raid") => {
    if (group) session.send({ type: "intercept-trade-route", method, routeId: route.id, groupId: group.id });
  };
  const path = route.points;
  const canAct = realm.turn === realm.player && realm.phase === "orders";
  const protectedReason = options.tribute && options.tribute === options.raid ? options.tribute : undefined;
  return <Dialog title={"Trade routes"} wide onClose={close} headerActions={<Button aria-pressed={show} onClick={toggle}>
    <Icon name="map" /> {show ? "Hide routes" : "Show routes"}</Button>}>
    <div className="trade-atlas">
      <div className="trade-index">
        {routes.map((r) => <Button key={r.id} aria-pressed={route.id === r.id} onClick={() => { setId(r.id); session.message(""); }}>
          <Icon name={r.mode === "sea" ? "flag" : "boot"} />
          <span><b>{name(r)}</b><small>{factionName(r.owner)} · {r.interception ? "Controlled" : r.active ? cargo(r) : "Pause"}</small></span>
        </Button>)}
      </div>
      <div className="trade-sheet" key={route.id}>
        <h3>{name(route)}</h3>
        <p><Crest id={route.owner} /> {factionName(route.owner)} · {route.mode === "sea" ? "Sea route" : "Caravan"}
          {route.kind === "contract" ? " · contract" : ""}</p>
        <p className="trade-flow">{route.active ? cargo(route) : "Deliveries suspended"}</p>
        {claim ? <>
          <p>{factionName(claim.faction)} · {claim.method === "raid" ? `goods seized since round ${claim.sinceRound}` : `tribute collected since round ${claim.sinceRound}`}</p>
          {claim.faction === realm.player && <Button primary disabled={!canAct || !options.canRelease}
            onClick={() => session.send({ type: "lift-trade-interception", routeId: route.id })}>Stop interception</Button>}
          {claim.faction !== realm.player && <Button onClick={() => council(claim.faction)}>To negotiations</Button>}
        </> : !own && <>
          {available.length > 1 && <div className="trade-groups">{available.map((g) =>
            <Button key={g.id} aria-pressed={g.id === group?.id} onClick={() => selectCommander(g.id)}>{commander(realm, g.id)}</Button>)}</div>}
          {protectedReason ? <p>{protectedReason}</p> : group && <>
            <p>{commander(realm, group.id)} · interception costs 10 MP. Hold the route to collect. It may provoke war.</p>
            <div className="realm-segments">
              {!options.tribute && <Button primary disabled={!canAct} onClick={() => intercept("tribute")}>Tribute 25% · relations −18</Button>}
              {!options.raid && <Button disabled={!canAct} onClick={() => intercept("raid")}>Take 50% of cargo · relations −28</Button>}
            </div>
          </>}
          {!group && <p>{route.mode === "sea" ? `Move a fleet within ${tradeInterceptRange.sea} steps.`
            : `Move a field unit within ${tradeInterceptRange.land} steps.`}</p>}
        </>}
        {session.notice && <p role="status">{session.notice}</p>}
        <Button onClick={() => locate(route, claim?.point ?? path[Math.floor(path.length / 2)])}><Icon name="map" /> On map</Button>
      </div>
    </div>
  </Dialog>;
}
