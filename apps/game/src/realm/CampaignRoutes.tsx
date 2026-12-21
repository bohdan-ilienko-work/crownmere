import { useState } from "react";
import {
  commodityNames, heroForGroup, realmPassageWarAllowed, realmTradeRouteOptions, tradeInterceptRange,
} from "@crownmere/simulation";
import type { Point, RealmAction, RealmPassage, RealmState, RealmTradeRoute } from "@crownmere/simulation";
import { Icon } from "../icons";
import type { Group } from "./Services";
import type { RealmSession } from "./useRealm";
import { Button, Crest, Dialog, factionName, provinceName } from "./ui";
import { CampaignArtwork } from "./CampaignArtwork";
import "./campaign-routes.css";

type Base = { realm: RealmState; session: RealmSession };
const commander = (realm: RealmState, id: string) => heroForGroup(realm.heroes, id)?.name ?? "Без командира";

export function PassageDecision({ realm, session, incident }: Base & { incident: RealmPassage }) {
  const { stage, owner, visitor, provinceId, armyId, fleet } = incident;
  const answer = (choice: Extract<RealmAction, { type: "answer-passage" }>["choice"]) =>
    session.send({ type: "answer-passage", id: incident.id, choice });
  const title = stage === "ultimatum" ? "Ультиматум" : stage === "refused" ? "Войска отказались уйти"
    : stage === "owner" ? "Чужая армия на вашей земле" : fleet ? "Причал закрыт" : "Проход закрыт";
  const guest = visitor === realm.player;
  const other = owner === realm.player ? visitor : owner;
  return <Dialog title={title} blocked>
    <div className="campaign-artwork-layout">
      <CampaignArtwork scene={fleet ? "harbor" : "council"} faction={other} variant="panel" />
      <div>
        <p><Crest id={other} /> {factionName(other)} · {commander(realm, armyId)}{provinceId && " · " + provinceName(provinceId)}</p>
        {stage === "notice" ? <>
          <p>{fleet ? "У флота больше нет доступа к причалу." : "Право прохода по пути следования утрачено."} Прежний приказ отменён.</p>
          <Button primary onClick={() => answer("acknowledge")}>Понятно</Button>
        </> : <>
          {stage === "visitor" && <p>Права прохода больше нет. Приказ отменён. Если остаться, отношения ухудшатся на 10. Хозяин земли может потребовать вывода войск.</p>}
          {stage === "owner" && <p>Право прохода утрачено. Можно подождать или потребовать вывода войск. Решение об отходе принимает их полководец.</p>}
          {stage === "ultimatum" && <p>Правитель требует вывести войска. При отказе армия останется на месте, отношения ухудшатся на 15.{realmPassageWarAllowed(realm, incident) && " Возможна война."}</p>}
          {stage === "refused" && <p>Чужой полководец отверг требование. Войска остаются на вашей земле.</p>}
          {guest && <p>{incident.exit ? "При согласии армия отойдёт до границы. Если хода не хватит, продолжит на следующем."
            : "Выхода по суше нет. При согласии войска будут ждать безопасного возвращения вне карты."}</p>}
          <div className="action-stack">
            {guest ? <Button primary onClick={() => answer("withdraw")}>Отойти к границе</Button>
              : <Button primary onClick={() => answer("tolerate")}>Пока не вмешиваться</Button>}
            {stage === "ultimatum" && <Button onClick={() => answer("refuse")}>Отказаться и остаться</Button>}
            {stage === "visitor" && <Button onClick={() => answer("ignore")}>Остаться · отношения −10</Button>}
            {stage === "owner" && <Button onClick={() => answer("ultimatum")}>Потребовать вывода войск</Button>}
            {stage === "refused" && (realmPassageWarAllowed(realm, incident)
              ? <Button onClick={() => answer("war")}>Объявить войну</Button>
              : <p>Действующие обязательства запрещают войну.</p>)}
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

const name = (route: RealmTradeRoute) => (route.fromCityId ? provinceName(route.fromCityId) : "За туманом")
  + " → " + (route.toCityId ? provinceName(route.toCityId) : route.mode === "sea" ? "Открытое море" : "За туманом");
const cargo = ({ flow }: RealmTradeRoute) => [
  flow.gold > 0 && flow.gold + " зол.", flow.commodity && flow.amount && commodityNames[flow.commodity] + " " + flow.amount,
].filter(Boolean).join(" · ");

export function TradeRoutes({ realm, session, routes, groups, initial, groupId, close, locate, council, show, toggle }: Base & {
  show: boolean; toggle: () => void;
  routes: RealmTradeRoute[]; groups: Group[]; initial?: string; groupId?: string;
  close: () => void; locate: (route: RealmTradeRoute, point: Point) => void; council: (id: number) => void;
}) {
  const [id, setId] = useState(initial);
  const [commanderId, selectCommander] = useState(groupId);
  const route = routes.find((r) => id === r.id) ?? routes[0];
  if (!route) return <Dialog title="Торговые пути" onClose={close}><p>В пределах обзора нет действующих путей.</p></Dialog>;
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
  return <Dialog title="Торговые пути" wide onClose={close} headerActions={<Button aria-pressed={show} onClick={toggle}>
    <Icon name="map" /> {show ? "Скрыть пути" : "Показать пути"}</Button>}>
    <div className="trade-atlas">
      <div className="trade-index">
        {routes.map((r) => <Button key={r.id} aria-pressed={route.id === r.id} onClick={() => { setId(r.id); session.message(""); }}>
          <Icon name={r.mode === "sea" ? "flag" : "boot"} />
          <span><b>{name(r)}</b><small>{factionName(r.owner)} · {r.interception ? "Под контролем" : r.active ? cargo(r) : "Пауза"}</small></span>
        </Button>)}
      </div>
      <div className="trade-sheet" key={route.id}>
        <h3>{name(route)}</h3>
        <p><Crest id={route.owner} /> {factionName(route.owner)} · {route.mode === "sea" ? "Морской путь" : "Караван"}
          {route.kind === "contract" ? " · контракт" : ""}</p>
        <p className="trade-flow">{route.active ? cargo(route) : "Поставки приостановлены"}</p>
        {claim ? <>
          <p>{factionName(claim.faction)} · {claim.method === "raid" ? "перехват товаров" : "сбор дани"} с раунда {claim.sinceRound}</p>
          {claim.faction === realm.player && <Button primary disabled={!canAct || !options.canRelease}
            onClick={() => session.send({ type: "lift-trade-interception", routeId: route.id })}>Прекратить перехват</Button>}
          {claim.faction !== realm.player && <Button onClick={() => council(claim.faction)}>К переговорам</Button>}
        </> : !own && <>
          {available.length > 1 && <div className="trade-groups">{available.map((g) =>
            <Button key={g.id} aria-pressed={g.id === group?.id} onClick={() => selectCommander(g.id)}>{commander(realm, g.id)}</Button>)}</div>}
          {protectedReason ? <p>{protectedReason}</p> : group && <>
            <p>{commander(realm, group.id)} · перехват за 10 ОП. Для сбора удерживайте путь. Есть риск войны.</p>
            <div className="realm-segments">
              {!options.tribute && <Button primary disabled={!canAct} onClick={() => intercept("tribute")}>Дань 25% · отношения −18</Button>}
              {!options.raid && <Button disabled={!canAct} onClick={() => intercept("raid")}>Забрать 50% груза · отношения −28</Button>}
            </div>
          </>}
          {!group && <p>Нужен {route.mode === "sea" ? "флот" : "полевой отряд"} в пределах {tradeInterceptRange[route.mode]} шагов.</p>}
        </>}
        {session.notice && <p role="status">{session.notice}</p>}
        <Button onClick={() => locate(route, claim?.point ?? path[Math.floor(path.length / 2)])}><Icon name="map" /> На карте</Button>
      </div>
    </div>
  </Dialog>;
}
