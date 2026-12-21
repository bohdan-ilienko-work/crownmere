import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  atlas, cityDevelopment, cityFoodUpkeep, cityFortification, cityHarvest, cityIrrigationActiveLevel, cityIrrigationCondition,
  cityPortCapacity, cityPortCondition, cityPortLevel, cityUniqueDistrict, cityProduction, cityProjectName, cityProjectRank, cityProjectResultLabel, cityProvision,
  commodityNames, districtTypes, fleetDockedAt, realmProvinceWeatherStatus,
  heroForGroup, heroRank, LAND_UNITS, NAVAL_SHIPS, portTradeBlockade, provinceAt, provinceCommodities, provinceStock, realmCommanderAssignments, realmDynastyView, realmRecruitOptions, realmTransferQuote,
  realmCityConstruction, realmCityDamage, realmConstructionQuote, settlementWallMaterial, settlementWallNames,
} from "@crownmere/simulation";
import type { CityProjectRequest, Fleet, ProvinceStock, RealmArmy, RealmCity, RealmFaction, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { UnitPortrait } from "./UnitPortrait";
import { Button, Crest, Dialog, factionName, provinceName } from "./ui";
import { Training } from "./Training";
import { CityDamage } from "./CityDamage";
import { MarketServices } from "./Market";
import { unitExperienceLabel } from "./unitExperienceLabel";
import type { RealmSession } from "./useRealm";
import "./roster-transfer.css";
import "./construction.css";

const dist = (a: readonly [number, number], b: readonly [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const cityProjects: readonly CityProjectRequest[] = [
  { kind: "level" }, { kind: "unique" }, { kind: "market" }, ...districtTypes.map((district) => ({ kind: "district" as const, district })),
];
const repairPort = { kind: "repair-port" } as const;
const irrigation = { kind: "irrigation" } as const;
const repairIrrigation = { kind: "repair-irrigation" } as const;

function supplyLine(stock: Partial<ProvinceStock>) {
  return provinceCommodities.flatMap((item) => stock[item] === undefined ? [] : [`${commodityNames[item]} ${stock[item]}`]).join(" · ");
}

function ProjectChoice({ city, realm, session, request }: {
  city: RealmCity; realm: RealmState; session: RealmSession; request: CityProjectRequest;
}) {
  const development = cityDevelopment(city);
  const key = request.kind === "district" || request.kind === "demolish" ? request.district : request.kind;
  const name = request.kind === "level" ? "Город и цитадель" : cityProjectName(city.id, request);
  const quote = realmConstructionQuote(realm, city.id, request);
  const level = quote.current ?? cityProjectRank(city, request);
  const benefit = quote.effect;
  const unlocks = [...benefit?.landUnlocks.map((kind) => LAND_UNITS[kind].name) ?? [], ...benefit?.shipUnlocks.map((kind) => NAVAL_SHIPS[kind].name) ?? []];
  const nextWall = key === "walls" && request.kind !== "demolish" && quote.target !== undefined
    && settlementWallMaterial(city.id, development.level, quote.target, "outer");
  const tier = request.kind === "repair-port" || request.kind === "repair-irrigation" ? `${level}% → ${quote.target ?? 100}%` : request.kind === "demolish" ? `ур. ${level}`
    : quote.target !== undefined && level ? `${level} → ${quote.target}` : `ур. ${quote.target ?? level}`;
  const supplies = supplyLine(quote.supplies);
  const cost = [quote.gold ? `${quote.gold} золота` : "", supplies].filter(Boolean).join(" · ");
  return <Button disabled={quote.status === "unavailable"}
    onClick={() => session.send({ type: "build-city", cityId: city.id, project: request, ...(quote.status === "waiting" ? { queue: true } : {}) })}>
    <Icon name={key === "walls" ? "guard" : key === "repair-port" || key === "port" ? "flag" : key === "market" ? "coin" : key === "unique" ? "brand"
      : key === "irrigation" || key === "repair-irrigation" ? "reserves" : "city"} />
    <span><b>{name} · {tier}</b>
      {quote.status !== "unavailable" && <small>{quote.turns} ход. · {cost || "Без затрат"}
        {quote.discount > 0 && !!quote.gold && ` · скидка ${quote.discount}%`}</small>}
      {quote.reason && <small>{quote.reason}</small>}
      {quote.status === "waiting" && <small>В очередь · оплата при запуске</small>}
      {(quote.readyTurn || !!unlocks.length || benefit?.generalSlots || benefit?.specialtySlots || benefit?.shipyardSlots) ? <small>
        {[
          quote.readyTurn ? `Готовность · ход ${quote.readyTurn}` : "",
          benefit?.generalSlots ? "+1 общее место" : benefit?.specialtySlots ? "+1 профильное место" : benefit?.shipyardSlots ? "+1 место верфи" : "",
          unlocks.join(", "),
        ].filter(Boolean).join(" · ")}</small> : null}
      {request.kind === "unique" && <small>Особый район · {cityUniqueDistrict(city).detail}</small>}
      {request.kind === "market" && <small>Доход и объём торговых сделок растут с уровнем рынка.</small>}
      {nextWall && <small>После улучшения · {settlementWallNames[nextWall]}</small>}
      {request.kind === "port" && <small>Расширяет причалы и увеличивает доход от открытых рейсов.</small>}
      {request.kind === "level" && <small>Расширяет цитадель и открывает новые кварталы.</small>}
      {request.kind === "irrigation" && <small>Повышает урожай, ускоряет рост и смягчает засуху.</small>}
      {request.kind === "demolish" && quote.status !== "unavailable" && <small>До завершения сноса район работает.</small>}
    </span>
  </Button>;
}

function IrrigationDistrict({ city, realm, session }: { city: RealmCity; realm: RealmState; session: RealmSession }) {
  const level = cityProvision(city).irrigation;
  const condition = cityIrrigationCondition(city);
  return <section className="irrigation-district" aria-label="Район орошения">
    <h3><Icon name="reserves" /> Орошение <small>Уровень {level} / 2</small></h3>
    {level ? <>
      <div className="irrigation-status">
        <span>Состояние каналов</span><meter aria-label="Состояние каналов" min={0} max={100} value={condition} /> <strong>{condition}%</strong>
      </div>
      {cityIrrigationActiveLevel(city) === 0 && <p>Орошение не действует при состоянии каналов ниже 50%.</p>}
    </> : <p>Строительство каналов повысит урожай и устойчивость к засухе.</p>}
    {(level < 2 || condition < 100) && <div className="realm-buy-list">
      {level > 0 && condition < 100 && <ProjectChoice request={repairIrrigation} city={city} realm={realm} session={session} />}
      {level < 2 && <ProjectChoice request={irrigation} city={city} realm={realm} session={session} />}
    </div>}
  </section>;
}

function ConstructionServices({ city, realm, owner, session }: {
  city: RealmCity; realm: RealmState; owner?: RealmFaction; session: RealmSession;
}) {
  const development = cityDevelopment(city);
  const orders = realmCityConstruction(realm, city.id);
  const [section, setSection] = useState<"build" | "demolish" | "queue" | "summary">("build");
  const production = cityProduction(city);
  const fort = cityFortification(city);
  const outerWall = settlementWallMaterial(city.id, development.level, development.districts.walls ?? 0, "outer");
  const provision = cityProvision(city);
  const weather = realmProvinceWeatherStatus(realm, city.id);
  const dock = atlas.provinces.find(({ id }) => id === city.id)?.dock;
  const projects = [...cityProjects];
  const removal = ([...districtTypes, "unique", "market"] as const).map((district) => ({ kind: "demolish", district } as const))
    .filter((request) => cityProjectRank(city, request) > 0);
  if (dock) projects.splice(1, 0, { kind: "port" });
  if (dock && cityPortCondition(city) < 100) projects.unshift(repairPort);
  return <section className="city-works">
    <CityDamage cityId={city.id} damage={realmCityDamage(city)} expanded />
    <nav className="construction-tools" aria-label="Городские работы">
      <Button aria-pressed={section === "build"} onClick={() => setSection("build")}>Постройки</Button>
      <Button aria-pressed={section === "demolish"} onClick={() => setSection("demolish")}>Снос районов</Button>
      <Button aria-pressed={section === "queue"} onClick={() => setSection("queue")}>Очередь работ · {orders.length}</Button>
      <Button aria-pressed={section === "summary"} onClick={() => setSection("summary")}>Обзор города</Button>
    </nav>
    {section === "summary" && <>
    <dl className="realm-data compact">
      <div><dt>Город и цитадель</dt><dd>{development.level} / 6</dd></div>
      <div><dt>{production.landmark}</dt><dd>+{production.amount} · {commodityNames[production.commodity]}</dd></div>
      <div><dt>Еда за ход</dt><dd>+{cityHarvest(city)} урожай · −{cityFoodUpkeep(city, weather?.kind ?? null)} расход</dd></div>
      <div><dt>Орошение</dt><dd>{provision.irrigation ? `Ур. ${provision.irrigation} / 2 · каналы ${cityIrrigationCondition(city)}%${cityIrrigationActiveLevel(city) === 0 ? " · не действует" : ""}` : "Каналы не построены"}</dd></div>
      <div><dt>Рост до нового уровня</dt><dd>{development.level === 6 ? "Максимальный уровень"
        : <><progress aria-label="Рост города" value={provision.growth} max={100} /> {provision.growth}%</>}</dd></div>
      {dock && <div><dt>Порт · ур. {cityPortLevel(city)}</dt><dd>Причал {cityPortCondition(city)}%</dd></div>}
      <div><dt>Гарнизон</dt><dd>{city.garrison.length} отр.{fort.garrisonShield ? ` · защита +${fort.garrisonShield} каждому` : ""}</dd></div>
      <div><dt>Внешние укрепления</dt><dd>{settlementWallNames[outerWall]}</dd></div>
      {fort.gateProtection > 0 && <div><dt>Защита ворот</dt><dd>−{fort.siegeResistance} урона за ход осады · −{Math.round(fort.gateProtection * 100)}% урона воротам при штурме</dd></div>}
    </dl>
    {!!city.garrison.length && <details>
      <summary>Местная охрана</summary>
      <ul>{city.garrison.map((unit) => <li key={unit.id}>
        <strong>{LAND_UNITS[unit.kind].name}</strong> · Состав {unit.strength}%<br />
        <small>{unitExperienceLabel(unit.battles).detail}</small>
      </li>)}</ul>
    </details>}
    {weather && <p><strong>{weather.title}</strong> · До раунда {weather.throughRound} включительно. {weather.description}</p>}
    {provision.hunger > 0 && <p role="status">Голод. Нужны запасы продовольствия.</p>}
    </>}
    {section === "build" && owner && <p className="work-supplies"><b>{owner.gold} зол.</b> · {supplyLine(provinceStock(owner))}</p>}
    {section === "queue" && <section className="construction-queue" aria-label="Очередь работ">
      {!orders.length && <p>В этом городе пока нет заявок.</p>}
      {orders.map((order) => {
        const status = order.status === "active" ? "В работе" : order.status === "paused" ? "Приостановлено" : "В очереди";
        const refund = [order.refund.gold ? `${order.refund.gold} золота` : "", supplyLine(order.refund.supplies)].filter(Boolean).join(" · ");
        return <article key={order.id}>
          <div><b>{cityProjectName(city.id, order.request)}{order.request.kind !== "demolish" && ` · ${cityProjectResultLabel(order.request, order.target)}`}</b>
            <p>{status}{order.readyTurn ? ` · готовность в ход ${order.readyTurn}` : order.remainingTurns ? ` · осталось ${order.remainingTurns} этап.` : ""}</p>
            {order.reason && <p>{order.reason}</p>}
            {refund && <small>Возврат при отмене · {refund}</small>}
          </div>
          <Button disabled={realm.turn !== realm.player || realm.phase !== "orders"} onClick={() => session.send({ type: "cancel-construction", cityId: city.id, orderId: order.id })}>Отменить</Button>
        </article>;
      })}
    </section>}
    {section === "build" && <>
      <IrrigationDistrict city={city} realm={realm} session={session} />
      <div className="realm-buy-list">
      {projects.map((request) => <ProjectChoice key={request.kind === "district" ? request.district : request.kind}
        city={city} realm={realm} session={session} request={request} />)}
      </div>
    </>}
    {section === "demolish" && <section className="construction-demolition">
      {!removal.length && <p>Нет районов для сноса. Порт и цитадель защищены.</p>}
      <div className="realm-buy-list">
        {removal.map((request) => <ProjectChoice key={request.district} city={city} realm={realm} session={session} request={request} />)}
      </div>
    </section>}
  </section>;
}

export function CityServices({ realm, city, session, close, retrainId }: {
  retrainId?: string;
  realm: RealmState; city: RealmCity; session: RealmSession; close: () => void;
}) {
  const province = atlas.provinces.find(({ id }) => id === city.id)!;
  const [tab, setTab] = useState<"army" | "fleet" | "repair" | "construction" | "market">("army");
  const owner = realm.factions.find(({ id }) => id === city.owner);
  const ownArmy = realm.armies.find(({ id }) => id === city.armyId);
  const dock = province.dock;
  const fleet = dock ? realm.fleets.find((candidate) => candidate.faction === city.owner && fleetDockedAt(candidate, dock)) : undefined;
  const available = city.owner === realm.player && realm.turn === realm.player && realm.phase === "orders" && !city.siegeArmyId;
  const blocked = city.servicesBlocked || !available;
  const portClosed = cityPortCapacity(city) === 0;
  const tradeBlockade = dock ? portTradeBlockade(realm, city.id, realm.player) : undefined;
  const damagedDock = dock && !realm.tutorial && cityPortCondition(city) < 100;
  const repairingDock = cityDevelopment(city).project?.request.kind === "repair-port";
  return <Dialog title={province.name} onClose={close} wide>
    <nav className="city-services-nav" aria-label="Городские услуги">
      <Button aria-pressed={tab === "army"} onClick={() => setTab("army")}>Набор</Button>
      {dock && <Button aria-pressed={tab === "fleet"} onClick={() => setTab("fleet")}>Верфь</Button>}
      <Button aria-pressed={tab === "repair"} onClick={() => setTab("repair")}>Пополнение</Button>
      {!realm.tutorial && <Button aria-pressed={tab === "construction"} onClick={() => setTab("construction")}>Строительство</Button>}
      {!realm.tutorial && dock && <Button aria-pressed={tab === "market"} onClick={() => setTab("market")}>Рынок</Button>}
    </nav>
    {(tab === "army" || tab === "fleet") && <Training key={tab} city={city} realm={realm} session={session}
      ships={tab === "fleet"} retrainId={tab === "army" ? retrainId : undefined}
      project={(request) => <div className="realm-buy-list">
        <ProjectChoice city={city} realm={realm} session={session} request={request} />
      </div>} />}
    {tab !== "army" && tab !== "fleet" && <>
    {city.siegeArmyId && <p>{tab === "market" && tradeBlockade?.closed === false
      ? "Осада приостановила городские услуги. Порт продолжает торговлю на условиях блокады."
      : "Осада закрыла городские услуги."}</p>}
    {damagedDock && (tab === "repair" || tab === "market") && <p role="status">
      Причал · {cityPortCondition(city)}%. {portClosed ? "Порт закрыт до ремонта." : cityPortCapacity(city) < 1 ? "Торговый доход порта снижен." : "Причал открыт."}
      {repairingDock && " Идёт ремонт."}
    </p>}
    {session.notice && <p role="status">{session.notice}</p>}
    {tab === "construction" && <ConstructionServices city={city} realm={realm} owner={owner} session={session} />}
    {tab === "market" && <MarketServices city={city} realm={realm} session={session} />}
    <div className="realm-buy-list">
      {damagedDock && !repairingDock && tab === "repair" &&
        <ProjectChoice city={city} realm={realm} session={session} request={repairPort} />}
      {tab === "repair" && <>
        {ownArmy?.units.filter(({ strength }) => strength < 100).map((unit) => <Button key={unit.id}
          disabled={blocked || city.refillUsed} onClick={() => session.send({ type: "refill", cityId: city.id, unitId: unit.id })}>
          <UnitPortrait kind={unit.kind} faction={city.owner} /><span><b>{LAND_UNITS[unit.kind].name}</b><small>{unit.strength} → {Math.min(100, unit.strength + 20)} · 5 золота и 2 рез.</small></span>
        </Button>)}
        {fleet?.ships.filter(({ condition }) => condition < 100).map((ship) => <Button key={ship.id}
          disabled={blocked || city.shipRefillUsed || city.marineBlocked || portClosed} onClick={() => session.send({ type: "repair-ship", cityId: city.id, shipId: ship.id })}>
          <UnitPortrait kind={ship.kind} faction={fleet.faction} />
          <span><b>{NAVAL_SHIPS[ship.kind].name}</b><small>{ship.condition} → {Math.min(100, ship.condition + 20)} · 5 золота</small></span>
        </Button>)}
        {!ownArmy?.units.some(({ strength }) => strength < 100) && !fleet?.ships.some(({ condition }) => condition < 100)
          && <p>В гарнизоне и у причала нет частей, нуждающихся в пополнении.</p>}
      </>}
    </div>
    </>}
  </Dialog>;
}

export type Group = ({ type: "army" } & RealmArmy) | ({ type: "fleet" } & Fleet);

type TransferDestination = { id: string; name: string; location: string; note: string; error?: string; journey?: boolean };
const transferTurnForm = new Intl.PluralRules("ru");
const transferTurnNames = { one: "ход", few: "хода", many: "ходов", other: "хода", zero: "ходов", two: "хода" };

export function GroupRoster({ group, realm, session, close, onHero, onDispatch }: {
  group: Group; realm: RealmState; session: RealmSession; close: () => void; onHero: (id: string) => void;
  onDispatch: (unitId: string) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [merge, setMerge] = useState<string | undefined>();
  const [choosingTransfer, setChoosingTransfer] = useState(false);
  const [disband, setDisband] = useState(false);
  const [training, setTraining] = useState<string>();
  const transferTrigger = useRef<HTMLButtonElement>(null);
  const transferListId = useId();
  useLayoutEffect(() => {
    if (choosingTransfer) transferTrigger.current?.closest("fieldset")?.scrollIntoView({ block: "nearest" });
  }, [choosingTransfer]);
  const hero = heroForGroup(realm.heroes, group.id);
  const available = realm.turn === realm.player && realm.phase === "orders" && group.faction === realm.player;
  const units = group.type === "army" ? group.units.map((unit) => ({
    id: unit.id, name: LAND_UNITS[unit.kind].name, strength: unit.strength, kind: unit.kind, experience: unitExperienceLabel(unit.battles),
  })) : group.ships.map((ship) => ({ id: ship.id, name: NAVAL_SHIPS[ship.kind].name, strength: ship.condition, kind: ship.kind, experience: undefined }));
  const livePicked = useMemo(() => {
    const roster = group.type === "army" ? group.units : group.ships;
    return picked.filter((id) => roster.some((unit) => unit.id === id));
  }, [group, picked]);
  const destinations = useMemo((): TransferDestination[] => {
    const others = group.type === "army" ? realm.armies : realm.fleets;
    return others.filter((other) => other.id !== group.id && other.faction === group.faction
      && (choosingTransfer || other.id === merge) && (group.type === "army" || (!other.held && dist(group.position, other.position) <= 8)))
      .map((other) => {
        const commander = heroForGroup(realm.heroes, other.id);
        if (!("units" in other)) {
          const error = other.movement <= 0 ? "Флот исчерпал ОП." : other.ships.length + livePicked.length > 4 ? "Не хватает мест для судов."
            : realm.blockades.some(({ fleetId }) => fleetId === other.id) ? "Флот ведёт блокаду." : undefined;
          return { id: other.id, name: commander?.name ?? "Флот без адмирала", location: `Судов ${other.ships.length}`, note: "Передача сразу", error };
        }
        const location = other.held ? "Вне карты" : other.embarkedOn ? "На транспорте" : other.cityId ? provinceName(other.cityId)
          : provinceAt(other.position)?.name ?? "В походе";
        const name = commander?.name ?? "Армия без полководца";
        if (!livePicked.length) return { id: other.id, name, location, note: "Выберите отряды для расчёта" };
        const quote = realmTransferQuote(realm, group.id, livePicked, other.id);
        const note = quote.immediate ? "Передача сразу" : quote.turns === undefined || quote.arrivalTurn === undefined ? "Срок не определён"
          : `Через ${quote.turns} ${transferTurnNames[transferTurnForm.select(quote.turns)]} · Ход ${quote.arrivalTurn}`;
        return { id: other.id, name, location, note, error: quote.error, journey: !quote.immediate && !quote.error };
      });
  }, [choosingTransfer, group, livePicked, merge, realm]);
  const recipient = destinations.find(({ id }) => id === merge);
  const candidates = available ? realmCommanderAssignments(realm, group.id) : [];
  const dynasty = candidates.length ? realmDynastyView(realm, realm.player, realm.player) : undefined;
  const shogun = dynasty?.members?.find(({ id }) => id === dynasty.ruler.id);

  const station = group.type === "army" && !realm.tutorial ? realm.cities.find(({ id, owner }) => id === group.cityId && owner === realm.player) : undefined;
  if (training && station) return <CityServices realm={realm} city={station} retrainId={training} session={session} close={() => setTraining(undefined)} />;

  function moveUnits() {
    if (!livePicked.length || !group.movement || (merge && (!recipient || recipient.error))) return;
    session.send(group.type === "army"
      ? { type: "transfer", armyId: group.id, unitIds: livePicked, targetArmyId: merge }
      : { type: "transfer-ships", fleetId: group.id, shipIds: livePicked, targetFleetId: merge },
      () => { setPicked([]); setMerge(undefined); setChoosingTransfer(false); });
  }

  function chooseRecipient(id?: string) {
    setMerge(id);
    setChoosingTransfer(false);
    transferTrigger.current?.focus({ preventScroll: true });
  }

  return <Dialog title={group.type === "army" ? "Состав армии" : "Состав флота"} onClose={close} wide>
    {hero && <Button onClick={() => onHero(hero.id)}><Crest id={group.faction} /> {hero.name}</Button>}
    <div className="realm-roster" aria-label="Выберите части">
      {units.map((unit) => <Button key={unit.id} className="roster-unit-card" aria-pressed={livePicked.includes(unit.id)}
        aria-label={unit.experience ? `${unit.name} · Состав ${unit.strength}% · ${unit.experience.detail}` : undefined}
        title={unit.experience?.detail} onClick={() =>
        setPicked(livePicked.includes(unit.id) ? livePicked.filter((id) => id !== unit.id) : [...livePicked, unit.id])}>
        <UnitPortrait kind={unit.kind} faction={group.faction} />
        <span className="roster-unit-info">
          <span className="roster-unit-name"><b>{unit.name}</b><small>{unit.strength}%</small></span>
          <progress aria-label="Состав" value={unit.strength} max={100} />
          {unit.experience && <small className="roster-unit-experience">
            <b>{unit.experience.summary}</b><span>{unit.experience.effects}</span><span>{unit.experience.progress}</span>
          </small>}
        </span>
      </Button>)}
    </div>
    {available && <fieldset className="roster-transfer">
      <legend>Куда передать</legend>
      <div className="roster-transfer-main">
        <button ref={transferTrigger} type="button" className="roster-transfer-pick" aria-expanded={choosingTransfer} aria-controls={transferListId}
          onClick={() => setChoosingTransfer(!choosingTransfer)}>
          <Icon name={group.type === "army" ? "sword" : "flag"} />
          <span><strong>{recipient?.name ?? (merge ? "Группа недоступна" : "Новая группа")}</strong>
            <small>{recipient?.error ?? recipient?.note ?? (merge ? "Выберите другое назначение" :
              livePicked.length === units.length ? "Для передачи всей группы выберите командира" : "Останется рядом с текущей группой")}</small></span>
          <Icon className="roster-transfer-chevron" name="arrow" />
        </button>
        <Button primary disabled={!livePicked.length || !group.movement || (!merge && livePicked.length === units.length) || Boolean(merge && (!recipient || recipient.error))} onClick={moveUnits}>
          {recipient?.journey ? "Отправить выбранные" : merge ? "Передать выбранные" : group.type === "fleet" ? "Разделить флот" : "Разделить армию"}
        </Button>
      </div>
      <div id={transferListId} className="roster-transfer-list" hidden={!choosingTransfer} role="group" aria-label="Назначение передачи">
        {choosingTransfer && <>
          <button type="button" aria-pressed={!merge} onClick={() => chooseRecipient()}>
            <Icon name="flag" /><span><strong>Новая группа</strong><small>Останется рядом с текущей группой</small></span>
          </button>
          {destinations.map((other) => <button key={other.id} type="button" aria-pressed={merge === other.id} data-unavailable={!!other.error || undefined}
            onClick={() => chooseRecipient(other.id)}>
            <Crest id={group.faction} />
            <span><strong>{other.name}</strong><small>{other.location} · {other.error ?? other.note}</small></span>
            {merge === other.id && <Icon name="check" />}
          </button>)}
        </>}
      </div>
    </fieldset>}
    {available && <div className="roster-actions">
      {group.type === "army" && <Button primary disabled={livePicked.length !== 1 || !group.movement}
        onClick={() => onDispatch(livePicked[0])}>Послать отряд</Button>}
      {station && livePicked.length === 1 && units.some((unit) => unit.id === livePicked[0] && unit.kind === "M")
        && <Button onClick={() => setTraining(livePicked[0])}>Переобучить</Button>}
      <Button disabled={!livePicked.length} onClick={() => setDisband(true)}>Распустить выбранные</Button>
    </div>}
    {session.notice && <p role="status">{session.notice}</p>}
    {disband && <div className="council-preview">
      <p>Распустить выбранные части ({livePicked.length})?</p>
      <div className="setup-row"><Button onClick={() => setDisband(false)}>Отменить</Button><Button primary onClick={() => {
        if (session.send({ type: "disband", unitIds: livePicked })) { setPicked([]); setDisband(false); }
      }}>Распустить</Button></div>
    </div>}
    {!!candidates.length && <div className="realm-buy-list"><h3>{hero ? "Сменить командира" : "Назначить командира"}</h3>
      {candidates.map(({ hero: officer, profession, from }) => {
        const ruler = shogun && officer.id === (shogun.commanderId ?? `${shogun.id}/command`);
        const rank = ruler ? "Сёгун" : `Ранг ${heroRank(officer)}`;
        const assignment = ruler && !shogun?.commanderId ? "При дворе" : officer.profession === profession
          ? "Из резерва"
          : profession === "general" ? "Перевод в армию" : "Перевод во флот";
        const source = from && ('units' in from ? "из гарнизона" : "с кораблей в порту");
        return <Button key={officer.id} onClick={() => session.send({ type: "appoint", heroId: officer.id, groupId: group.id })}>
          <span><strong>{officer.name} · {rank}</strong><small>{assignment}{source ? ` ${source}` : ""}</small></span>
        </Button>;
      })}
    </div>}
    {"cityId" in group && group.cityId && <p>В гарнизоне · {provinceName(group.cityId)}</p>}
  </Dialog>;
}

export function Deficit({ realm, session }: { realm: RealmState; session: RealmSession }) {
  const [picked, setPicked] = useState<string[]>([]);
  const armyUnits = realm.armies.filter(({ faction }) => faction === realm.player).flatMap(({ units }) => units).map((unit) => ({
    id: unit.id, label: LAND_UNITS[unit.kind].name, upkeep: realmRecruitOptions[unit.kind].upkeep,
  }));
  const fleetUnits = realm.fleets.filter(({ faction }) => faction === realm.player).flatMap(({ ships }) => ships).map((ship) => ({
    id: ship.id, label: NAVAL_SHIPS[ship.kind].name, upkeep: NAVAL_SHIPS[ship.kind].upkeep,
  }));
  return <Dialog title="Нехватка золота" blocked>
    <p>Распустите части, чтобы оплатить содержание и открыть приказы. Сумма пересчитывается после каждого решения.</p>
    <div className="realm-buy-list">{[...armyUnits, ...fleetUnits].map((unit) => <Button key={unit.id}
      aria-pressed={picked.includes(unit.id)} onClick={() => setPicked(picked.includes(unit.id)
        ? picked.filter((id) => id !== unit.id) : [...picked, unit.id])}>{unit.label} · {unit.upkeep} золота</Button>)}</div>
    <Button className="deficit-confirm" primary disabled={!picked.length} onClick={() => {
      if (session.send({ type: "disband", unitIds: picked })) setPicked([]);
    }}>Распустить выбранные</Button>
    {session.notice && <p role="status">{session.notice}</p>}
  </Dialog>;
}
