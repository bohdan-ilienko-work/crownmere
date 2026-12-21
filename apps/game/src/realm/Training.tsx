import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  atlas, cityPortCondition, commodityNames, dispatchTargetBlocked, dispatchTravel, districtNames,
  heroForGroup, incomingCount, LAND_UNITS, NAVAL_SHIPS, provinceCommodities, realmArmyRoom, realmCityTraining,
  realmRecruitKinds, realmRecruitOptions, realmRecruitSources, realmRetrainKinds, realmShipyardRules,
  realmTrainingQuote, realmUnitTraining,
} from "@crownmere/simulation";
import type {
  CityProjectRequest, CityTrainingOrderView, CityTrainingQuote, CityTrainingRequest, CityTrainingSlot, RealmArmy,
  RealmCity, RealmState, RealmTrainingPayment, ShipKind,
} from "@crownmere/simulation";
import { Icon } from "../icons";
import { Button, Dialog, provinceName } from "./ui";
import { UnitPortrait } from "./UnitPortrait";
import { unitExperienceLabel } from "./unitExperienceLabel";
import { landUnitRole } from "./landUnitRoles";
import type { RealmSession } from "./useRealm";
import "./training.css";

type Base = { realm: RealmState; session: RealmSession };
type Service = { city: RealmCity; ships: boolean; retrainId?: string; project: (request: CityProjectRequest) => ReactNode };
type Destination = { army: RealmArmy };
type Offer = { request: CityTrainingRequest; city?: RealmCity; quote?: CityTrainingQuote; travel: number };
const ships = Object.keys(realmShipyardRules) as ShipKind[];
const shipRoles = { boat: "Прибрежный транспорт", swift: "Быстрая разведка", barge: "Тяжёлый транспорт" };
const statuses = { waiting: "В очереди", active: "Подготовка", paused: "Приостановлено", ready: "Готово" };
const jobName = (request: CityTrainingRequest) => request.type === "ship" ? NAVAL_SHIPS[request.kind].name : LAND_UNITS[request.kind].name;
const slotName = ({ kind }: CityTrainingSlot) => kind === "general" ? "Крепость" : kind === "shipyard" ? "Верфь" : districtNames[kind];
const cost = ({ gold, reserves, materials }: RealmTrainingPayment) => [
  gold + " зол.", reserves + " рез.", ...provinceCommodities.flatMap((id) => materials?.[id] ? [commodityNames[id] + " " + materials[id]] : []),
].join(" · ");
const armyName = (realm: RealmState, id: string) => heroForGroup(realm.heroes, id)?.name ?? "Полевая армия";
const eta = (turns: number) => turns === 0 ? "сейчас" : "через " + turns + " ход.";
function slotBreakdown(slots: CityTrainingSlot[]) {
  return [...new Set(slots.map(slotName))].map((name) => {
    const group = slots.filter((s) => slotName(s) === name);
    return name + " " + group.filter((s) => s.orderId).length + "/" + group.length;
  }).join("   ·   ");
}

function Portrait({ request, faction }: { request: CityTrainingRequest; faction: number }) {
  return request.type === "ship" ? <Icon name="flag" /> : <UnitPortrait kind={request.kind} faction={faction} />;
}

function Details({ offer, field, project }: { offer: Offer; field: boolean; project?: Service["project"] }) {
  const { request, quote, city, travel } = offer;
  if (!quote || !city) return <p>Нет доступного города с нужным районом и открытым сухопутным путём.</p>;
  const { requirement, source } = quote;
  const ready = quote.readyTurn;
  const target = request.type !== "ship" && LAND_UNITS[request.kind];
  return <>
    <p className="training-date">{field ? provinceName(city.id) + " · " : ""}
      {ready && field ? "В строю " + eta(quote.turns + travel) + " · ход " + (ready + travel)
        : ready ? "Готовность · ход " + ready : quote.status === "waiting" ? "Ожидает запуска" : "Набор закрыт"}</p>
    <p>{request.type === "ship" ? "Постройка" : request.type === "retrain" ? "Переобучение" : "Подготовка"} · {quote.turns} ход.
      {field && (travel ? " + марш " + travel + " ход." : " · рядом с армией")}
      {quote.slot && " · " + slotName(quote.slot)}</p>
    <p>{cost(quote)} · содержание {source ? realmRecruitOptions[source.kind].upkeep + " → " : ""}{quote.upkeep}</p>
    {quote.reason && <p className="training-reason">{quote.reason}{quote.status === "waiting" && " Оплата при запуске."}</p>}
    {requirement && project && project(requirement.kind === "port" ? { kind: "port" } : { kind: "district", district: requirement.district })}
    {request.type === "ship" ? <p>{shipRoles[request.kind]} · порт ур. {realmShipyardRules[request.kind].level}
      <br />Вместимость · {NAVAL_SHIPS[request.kind].transport} отр. · скорость {NAVAL_SHIPS[request.kind].speed}</p>
      : source && target ? <>
        <p>Ополчение → {target.name} · состав {source.strength}% и опыт сохранятся. {unitExperienceLabel(source.battles).summary}</p>
        <p>Атака {LAND_UNITS.M.attack} → {target.attack} · защита {LAND_UNITS.M.defense} → {target.defense}
          <br />Дух {LAND_UNITS.M.morale} → {target.morale} · скорость {LAND_UNITS.M.speed} → {target.speed}</p>
      </> : <p>{landUnitRole(request.kind)?.detail ?? (target && `Атака ${target.attack} · защита ${target.defense} · дух ${target.morale}`)}</p>}
  </>;
}

function QueueRow({ realm, session, order, city, army }: Base & { order: CityTrainingOrderView; city: RealmCity; army?: RealmArmy }) {
  const { request, refund } = order;
  const recipient = request.type === "recruit" && request.destinationArmyId;
  const target = army ?? (recipient ? realm.armies.find(({ id }) => id === recipient) : undefined);
  const gate = atlas.provinces.find(({ id }) => id === city.id)!.gate;
  const trip = target && dispatchTravel(realm, gate, target);
  const routeProblem = target && (dispatchTargetBlocked(realm, target) ?? (!trip ? "Нет пути к армии." : undefined));
  return <article>
    <Portrait request={request} faction={realm.player} />
    <div><b>{jobName(request)} · {statuses[order.status]}</b>
      <p>{request.type === "retrain" ? "Переобучение" : request.type === "ship" ? "Постройка" : "Наём"} · {provinceName(city.id)}
        {order.slot && " · " + slotName(order.slot)} · осталось {order.remainingTurns} ход.</p>
      {order.reason && <p className="training-reason">{order.reason}</p>}
      {target && <p>{armyName(realm, target.id)} · {routeProblem ?? (trip && order.readyTurn
        ? "в строю " + eta(order.remainingTurns + trip.turns) + " · ход " + (order.readyTurn + trip.turns)
        : "после возобновления подготовки")}</p>}
      <p>{order.paid ? "При отмене вернётся " + cost(refund) : "Без списания"}</p>
    </div>
    <Button onClick={() => session.send({ type: "cancel-training", cityId: city.id, orderId: order.id })}>Отменить</Button>
  </article>;
}

export function Training(props: Base & (Service | Destination)) {
  const { realm, session } = props;
  const city = "city" in props ? props.city : undefined;
  const army = "army" in props ? props.army : undefined;
  const fleet = "ships" in props && props.ships;
  const [unitId, setUnit] = useState("retrainId" in props ? props.retrainId : undefined);
  const [choice, setChoice] = useState("");
  const [queue, setQueue] = useState(false);
  const [notice, setNotice] = useState("");
  const militia = city && !fleet ? realm.armies.find((a) => a.id === city.armyId)?.units.filter((u) => u.kind === "M" && !realmUnitTraining(realm, u.id)) ?? [] : [];
  const selected = militia.find(({ id }) => id === unitId);
  const service = city && realmCityTraining(realm, city.id);
  const capacity = fleet ? service?.shipyard : service?.land;
  const jobs = (city ? [city] : realm.cities.filter((c) => c.owner === realm.player && c.training?.length))
    .flatMap((origin) => realmCityTraining(realm, origin.id).orders
      .filter(({ request }) => army ? request.type === "recruit" && request.destinationArmyId === army.id : (request.type === "ship") === fleet)
      .map((order) => ({ order, city: origin })));
  const moving = army ? realm.armies.filter((a) => a.dispatch?.destinationArmyId === army.id) : [];
  const offers = useMemo((): Offer[] => {
    const list: Omit<Offer, "quote">[] = army
      ? realmRecruitSources(realm, army.id).map(({ kind, source }) => ({ city: source?.city, travel: source?.turns ?? 0,
        request: { type: "recruit", kind, destinationArmyId: army.id } }))
      : fleet ? ships.map((kind) => ({ city, request: { type: "ship", kind }, travel: 0 }))
        : selected ? realmRetrainKinds.map((kind) => ({ city, request: { type: "retrain", kind, unitId: selected.id }, travel: 0 }))
          : realmRecruitKinds(realm.tutorial).map((kind) => ({ city, request: { type: "recruit", kind }, travel: 0 }));
    return list.map((o) => ({ ...o, quote: o.city && realmTrainingQuote(realm, o.city.id, o.request) }));
  }, [army, realm, city, fleet, selected]);
  const offer = offers.find((o) => o.request.kind === choice) ?? offers[0];
  const count = jobs.length + moving.length;
  const room = army ? realmArmyRoom(realm, army) - incomingCount(realm, army.id) : 0;
  const blocked = army && (dispatchTargetBlocked(realm, army) ?? (room < 1 ? "Места заняты заказами." : undefined));
  const owner = realm.factions.find((f) => f.id === realm.player)!;
  const setMode = (id?: string) => { setChoice(""); setUnit(id); setQueue(false); setNotice(""); };
  function order() {
    const { city, request, quote } = offer;
    if (!city || !quote || blocked) return;
    const base = { cityId: city.id, queue: quote.status === "waiting" };
    const accepted = session.send(request.type === "ship" ? { ...base, type: "recruit-ship", kind: request.kind } : { ...base, ...request });
    if (accepted) {
      if (request.type === "retrain") setMode();
      setNotice(jobName(request) + (quote.status === "waiting" ? " · в очереди" : " · заказ принят"));
    }
  }
  return <section className="training">
    <div className="training-tools">
      <Button aria-pressed={!selected && !queue} onClick={() => setMode()}>{fleet ? "Постройка" : "Наём"}</Button>
      {!!militia.length && <Button aria-pressed={!!selected && !queue} onClick={() => setMode(militia[0].id)}>Переобучить</Button>}
      <Button aria-pressed={queue} onClick={() => { setQueue(true); setNotice(""); }}>Очередь · {count}</Button>
      <span>{capacity ? "Места " + capacity.used + "/" + capacity.capacity : "Свободно " + Math.max(0, room)}
        {" · "}{owner.gold} зол. · {owner.reserves} рез.</span>
    </div>
    {session.notice && <p className="training-reason" role="status">{session.notice}</p>}
    {queue ? <div className="training-orders">
      {capacity && <p className="training-date">{slotBreakdown(capacity.slots)}</p>}
      {!count && <p>Заказов пока нет.</p>}
      {jobs.map((job) => <QueueRow key={job.order.id} {...job} army={army} realm={realm} session={session} />)}
      {army && moving.map((group) => {
        const trip = dispatchTravel(realm, group.position, army);
        return <article key={group.id}>
          <UnitPortrait kind={group.units[0].kind} faction={group.faction} />
          <div><b>{armyName(realm, group.id)} · {group.units.length} отр.</b>
            <p>{group.dispatch?.cityId ? provinceName(group.dispatch.cityId) : "В поле"} → {armyName(realm, army.id)}</p>
            <p>{dispatchTargetBlocked(realm, army) ?? (trip ? "Прибытие " + eta(Math.max(1, trip.turns)) : "Нет пути к армии.")}</p>
          </div>
          <Button onClick={() => session.send({ type: "stop-dispatch", armyId: group.id })}>Остановить</Button>
        </article>;
      })}
    </div> : offer && <div className="training-main">
      <div className="training-picks">
        {offers.map(({ quote, request, city: origin, travel }) => <button key={request.kind} type="button" aria-pressed={request.kind === offer.request.kind}
          onClick={() => { setChoice(request.kind); setNotice(""); }}>
          <Portrait request={request} faction={realm.player} />
          <span><b>{jobName(request)}</b>
            <small>{!origin || !quote ? "Нет пути или района" : quote.status === "unavailable" ? quote.reason
              : (army ? provinceName(origin.id) + " · " : quote.gold + " зол. · ") + (quote.status === "waiting" ? "очередь" : (quote.turns + travel) + " ход.")}</small>
          </span>
        </button>)}
      </div>
      <div className="training-detail">
        <div className="training-scroll" key={offer.request.kind}>
          {selected && militia.length > 1 && <div className="training-militia">{militia.map((u, i) => <Button key={u.id}
            aria-pressed={selected.id === u.id} onClick={() => setMode(u.id)}>№{i + 1} · {u.strength}%</Button>)}</div>}
          <h3>{selected ? "Ополчение → " : ""}{jobName(offer.request)}</h3>
          <Details offer={offer} field={!!army} project={"project" in props && !realm.tutorial ? props.project : undefined} />
          {capacity && <p>{slotBreakdown(capacity.slots)}</p>}
          {fleet && city && cityPortCondition(city) < 100 && "project" in props && !realm.tutorial && props.project({ kind: "repair-port" })}
          {blocked && <p className="training-reason">{blocked}</p>}
        </div>
        <Button primary disabled={!!blocked || !offer.quote || offer.quote.status === "unavailable"} onClick={order}>
          {offer.quote?.status === "waiting" ? "В очередь" : fleet ? "Заложить судно" : selected ? "Начать подготовку" : "Нанять"}
          {offer.quote && " · " + offer.quote.gold + " зол."}
        </Button>
        {notice && <small role="status">{notice}</small>}
      </div>
    </div>}
  </section>;
}

export function ArmyRecruitment({ realm, session, armyId, close }: Base & { armyId: string; close: () => void }) {
  const army = realm.armies.find((a) => a.id === armyId && a.faction === realm.player);
  if (!army) return null;
  return <Dialog wide onClose={close} title={"Подкрепление · " + armyName(realm, army.id)}>
    <Training army={army} realm={realm} session={session} />
  </Dialog>;
}
