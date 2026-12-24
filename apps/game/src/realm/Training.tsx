import { useMemo, useState } from "react";
import { translate, translateContext } from "../locales/messages";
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
const shipRoles = { boat: "Coastal transport", swift: "Fast scout", barge: "Heavy transport" };
const statuses = { waiting: "Queued", paused: "Paused", ready: "Done" };
const jobName = (request: CityTrainingRequest) => request.type === "ship" ? NAVAL_SHIPS[request.kind].name : LAND_UNITS[request.kind].name;
const slotName = ({ kind }: CityTrainingSlot) => kind === "general" ? "Fortress" : kind === "shipyard" ? "Shipyard" : districtNames[kind];
const cost = ({ gold, reserves, materials }: RealmTrainingPayment) => [
  gold + " gold", reserves + " res.", ...provinceCommodities.flatMap((id) => materials?.[id] ? [translate(commodityNames[id]) + " " + materials[id]] : []),
].join(" · ");
const armyName = (realm: RealmState, id: string) => heroForGroup(realm.heroes, id)?.name ?? "Field army";
const eta = (turns: number) => translate(turns === 0 ? "now" : `in ${turns} turns`);
function slotBreakdown(slots: CityTrainingSlot[]) {
  return [...new Set(slots.map(slotName))].map((name) => {
    const group = slots.filter((s) => slotName(s) === name);
    return translate(name) + " " + group.filter((s) => s.orderId).length + "/" + group.length;
  }).join("   ·   ");
}

function Details({ offer, field, project }: { offer: Offer; field: boolean; project?: Service["project"] }) {
  const { request, quote, city, travel } = offer;
  if (!quote || !city) return <p>No accessible city has the required district and an open land route.</p>;
  const { requirement, source } = quote;
  const ready = quote.readyTurn;
  const target = request.type !== "ship" && LAND_UNITS[request.kind];
  const upkeep = source ? `${realmRecruitOptions[source.kind].upkeep} → ${quote.upkeep}` : quote.upkeep;
  const activity = request.type === "ship" ? "Construction"
    : request.type === "retrain" ? "Retraining" : translateContext("recruitment.training");
  return <>
    <p className="training-date">{field ? provinceName(city.id) + " · " : ""}
      {ready && field ? `Joins the army ${eta(quote.turns + travel)} · Turn ${ready + travel}`
        : ready ? `Ready · turn ${ready}` : quote.status === "waiting" ? "Awaiting start" : "Recruitment closed"}</p>
    <p>{activity} · {`${quote.turns} turns`}
      {field && (travel ? ` + ${travel} turns to march` : " · near army")}
      {quote.slot && " · " + slotName(quote.slot)}</p>
    <p>{cost(quote)}{` · upkeep ${upkeep}`}</p>
    {quote.reason && <p className="training-reason">{quote.reason}{quote.status === "waiting" && " Paid when started."}</p>}
    {requirement && project && project(requirement.kind === "port" ? { kind: "port" } : { kind: "district", district: requirement.district })}
    {request.type === "ship" ? <p>{shipRoles[request.kind]}{` · port level ${realmShipyardRules[request.kind].level}`}
      <br />{`Capacity · ${NAVAL_SHIPS[request.kind].transport} units · Speed ${NAVAL_SHIPS[request.kind].speed}`}</p>
      : source && target ? <>
        <p>{`Militia → ${target.name} · Keeps its ${source.strength}% strength and experience.`} {unitExperienceLabel(source.battles).summary}</p>
        <p>{`Attack ${LAND_UNITS.M.attack} → ${target.attack} · Defense ${LAND_UNITS.M.defense} → ${target.defense}`}
          <br />{`Morale ${LAND_UNITS.M.morale} → ${target.morale} · Speed ${LAND_UNITS.M.speed} → ${target.speed}`}</p>
      </> : <p>{landUnitRole(request.kind)?.detail ?? (target && `Attack ${target.attack} · defense ${target.defense} · morale ${target.morale}`)}</p>}
  </>;
}

function QueueRow({ realm, session, order, city, army }: Base & { order: CityTrainingOrderView; city: RealmCity; army?: RealmArmy }) {
  const { request, refund } = order;
  const recipient = request.type === "recruit" && request.destinationArmyId;
  const target = army ?? (recipient ? realm.armies.find(({ id }) => id === recipient) : undefined);
  const gate = atlas.provinces.find(({ id }) => id === city.id)!.gate;
  const trip = target && dispatchTravel(realm, gate, target);
  const routeProblem = target && (dispatchTargetBlocked(realm, target) ?? (!trip ? "No route to army." : undefined));
  const status = order.status === "active" ? translateContext("recruitment.training") : statuses[order.status];
  return <article>
    <UnitPortrait kind={request.kind} faction={realm.player} />
    <div><b>{jobName(request)} · {status}</b>
      <p>{request.type === "retrain" ? "Retraining" : request.type === "ship" ? "Construction" : "Recruitment"} · {provinceName(city.id)}
        {order.slot && " · " + slotName(order.slot)}{` · ${order.remainingTurns} turns left`}</p>
      {order.reason && <p className="training-reason">{order.reason}</p>}
      {target && <p>{armyName(realm, target.id)} · {routeProblem ?? (trip && order.readyTurn
        ? `joins the army ${eta(order.remainingTurns + trip.turns)} · Turn ${order.readyTurn + trip.turns}`
        : "after training resumes")}</p>}
      <p>{order.paid ? `Canceling refunds ${translate(cost(refund))}` : "No charge"}</p>
    </div>
    <Button onClick={() => session.send({ type: "cancel-training", cityId: city.id, orderId: order.id })}>Cancel</Button>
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
  const blocked = army && (dispatchTargetBlocked(realm, army) ?? (room < 1 ? "All slots are occupied." : undefined));
  const owner = realm.factions.find((f) => f.id === realm.player)!;
  const setMode = (id?: string) => { setChoice(""); setUnit(id); setQueue(false); setNotice(""); };
  function order() {
    const { city, request, quote } = offer;
    if (!city || !quote || blocked) return;
    const base = { cityId: city.id, queue: quote.status === "waiting" };
    const accepted = session.send(request.type === "ship" ? { ...base, type: "recruit-ship", kind: request.kind } : { ...base, ...request });
    if (accepted) {
      if (request.type === "retrain") setMode();
      setNotice(jobName(request) + (quote.status === "waiting" ? " · queued" : " · order accepted"));
    }
  }
  return <section className="training">
    <div className="training-tools">
      <Button aria-pressed={!selected && !queue} onClick={() => setMode()}>{fleet ? "Construction" : "Recruitment"}</Button>
      {!!militia.length && <Button aria-pressed={!!selected && !queue} onClick={() => setMode(militia[0].id)}>Retrain</Button>}
      <Button aria-pressed={queue} onClick={() => { setQueue(true); setNotice(""); }}>{`Queue · ${count}`}</Button>
      <span>{capacity ? "Slots " + capacity.used + "/" + capacity.capacity : "Available " + Math.max(0, room)}
        {` · ${owner.gold} gold · ${owner.reserves} reserves`}</span>
    </div>
    {session.notice && <p className="training-reason" role="status">{session.notice}</p>}
    {queue ? <div className="training-orders">
      {capacity && <p className="training-date">{slotBreakdown(capacity.slots)}</p>}
      {!count && <p>No orders yet.</p>}
      {jobs.map((job) => <QueueRow key={job.order.id} {...job} army={army} realm={realm} session={session} />)}
      {army && moving.map((group) => {
        const trip = dispatchTravel(realm, group.position, army);
        return <article key={group.id}>
          <UnitPortrait kind={group.units[0].kind} faction={group.faction} />
          <div><b>{armyName(realm, group.id)} · {group.units.length} units</b>
            <p>{group.dispatch?.cityId ? provinceName(group.dispatch.cityId) : "In the field"} → {armyName(realm, army.id)}</p>
            <p>{dispatchTargetBlocked(realm, army) ?? (trip ? `Arrives ${eta(Math.max(1, trip.turns))}` : "No route to army.")}</p>
          </div>
          <Button onClick={() => session.send({ type: "stop-dispatch", armyId: group.id })}>Stop</Button>
        </article>;
      })}
    </div> : offer && <div className="training-main">
      <div className="training-picks">
        {offers.map(({ quote, request, city: origin, travel }) => <button key={request.kind} type="button" aria-pressed={request.kind === offer.request.kind}
          onClick={() => { setChoice(request.kind); setNotice(""); }}>
          <UnitPortrait kind={request.kind} faction={realm.player} />
          <span><b>{jobName(request)}</b>
            <small>{!origin || !quote ? "No route or district" : quote.status === "unavailable" ? quote.reason
              : (army ? provinceName(origin.id) + " · " : quote.gold + " gold · ") + (quote.status === "waiting" ? "queued" : (quote.turns + travel) + " turns")}</small>
          </span>
        </button>)}
      </div>
      <div className="training-detail">
        <div className="training-scroll" key={offer.request.kind}>
          {selected && militia.length > 1 && <div className="training-militia">{militia.map((u, i) => <Button key={u.id}
            aria-pressed={selected.id === u.id} onClick={() => setMode(u.id)}>№{i + 1} · {u.strength}%</Button>)}</div>}
          <h3>{selected ? "Militia → " : ""}{jobName(offer.request)}</h3>
          <Details offer={offer} field={!!army} project={"project" in props && !realm.tutorial ? props.project : undefined} />
          {capacity && <p>{slotBreakdown(capacity.slots)}</p>}
          {fleet && city && cityPortCondition(city) < 100 && "project" in props && !realm.tutorial && props.project({ kind: "repair-port" })}
          {blocked && <p className="training-reason">{blocked}</p>}
        </div>
        <Button primary disabled={!!blocked || !offer.quote || offer.quote.status === "unavailable"} onClick={order}>
          {offer.quote?.status === "waiting" ? "Queue" : fleet ? "Order ship" : selected ? "Start training" : "Recruit"}
          {offer.quote && " · " + offer.quote.gold + " gold"}
        </Button>
        {notice && <small role="status">{notice}</small>}
      </div>
    </div>}
  </section>;
}

export function ArmyRecruitment({ realm, session, armyId, close }: Base & { armyId: string; close: () => void }) {
  const army = realm.armies.find((a) => a.id === armyId && a.faction === realm.player);
  if (!army) return null;
  return <Dialog wide onClose={close} title={"Reinforcement · " + armyName(realm, army.id)}>
    <Training army={army} realm={realm} session={session} />
  </Dialog>;
}
