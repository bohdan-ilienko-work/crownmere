import { useState } from "react";
import {
  atlas, canAffordCityProject, cityCommodityQuotes, cityDevelopment, cityFieldCapacity, cityFortification, cityProduction,
  cityProjectName, cityProjectQuote, cityRecruitQuote, cityRecruitmentRequirement, commodityNames, districtTypes, fleetDockedAt,
  heroAvailability, heroForGroup, LAND_UNITS, NAVAL_SHIPS, provinceCommodities, provinceStock, realmRecruitOptions,
} from "@crownmere/simulation";
import type { CityProjectRequest, Fleet, LandUnitKind, ProvinceStock, RealmArmy, RealmCity, RealmFaction, RealmState, ShipKind, TradeDirection } from "@crownmere/simulation";
import { Icon, unitIcon } from "../icons";
import { Button, Crest, Dialog, factionName, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";

const kinds = Object.keys(realmRecruitOptions) as LandUnitKind[];
const ships = Object.keys(NAVAL_SHIPS) as ShipKind[];
const dist = (a: readonly [number, number], b: readonly [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const cityProjects: readonly CityProjectRequest[] = [{ kind: "level" }, ...districtTypes.map((district) => ({ kind: "district" as const, district }))];

function supplyLine(stock: Partial<ProvinceStock>) {
  return provinceCommodities.flatMap((item) => stock[item] === undefined ? [] : [`${commodityNames[item]} ${stock[item]}`]).join(" · ");
}

function ConstructionServices({ city, owner, session, blocked }: {
  city: RealmCity; owner?: RealmFaction; session: RealmSession; blocked: boolean;
}) {
  const development = cityDevelopment(city);
  const { project } = development;
  const production = cityProduction(city);
  const fort = cityFortification(city);
  return <>
    <dl className="realm-data compact">
      <div><dt>Уровень города</dt><dd>{development.level} / 6</dd></div>
      <div><dt>{production.landmark}</dt><dd>+{production.amount} · {commodityNames[production.commodity]}</dd></div>
      <div><dt>Гарнизон</dt><dd>{city.garrison.length} отр.{fort.garrisonShield ? ` · защита +${fort.garrisonShield} каждому` : ""}</dd></div>
      {fort.gateProtection > 0 && <div><dt>Стены</dt><dd>−{fort.siegeResistance} урона за ход осады · −{Math.round(fort.gateProtection * 100)}% урона воротам при штурме</dd></div>}
    </dl>
    {owner && <p>{supplyLine(provinceStock(owner))}</p>}
    {project && <div className="council-preview" role="status">
      <strong>{cityProjectName(city.id, project.request)} · ур. {project.target}</strong>
      <p>{city.siegeArmyId ? "Строительство приостановлено осадой." : `Осталось ходов: ${project.remainingTurns}.`}</p>
    </div>}
    <div className="realm-buy-list">
      {cityProjects.map((request) => {
        const key = request.kind === "level" ? request.kind : request.district;
        const level = request.kind === "level" ? development.level : development.districts[request.district] ?? 0;
        const name = cityProjectName(city.id, request);
        const quote = cityProjectQuote(city, request);
        const missing = quote && owner && !canAffordCityProject(owner, quote);
        return <Button key={key} disabled={!quote || !!quote.reason || !!missing || blocked || !owner || !!project}
          onClick={() => session.send({ type: "build-city", cityId: city.id, project: request })}>
          <Icon name={key === "walls" ? "guard" : "city"} />
          <span><b>{name} · {quote ? (level ? `${level} → ${quote.target}` : `ур. ${quote.target}`) : `ур. ${level}`}</b>
            <small>{quote ? quote.reason ?? `${quote.gold} золота · ${quote.turns} ход. · ${supplyLine(quote.supplies)}` : "Достигнут максимальный уровень."}</small>
            {missing && !quote?.reason && <small>Недостаточно золота или материалов.</small>}
          </span>
        </Button>;
      })}
    </div>
  </>;
}

function MarketServices({ city, realm, session }: { city: RealmCity; realm: RealmState; session: RealmSession }) {
  const partners = realm.factions.filter(({ id, eliminated }) => !eliminated && id !== city.owner);
  const [partnerId, setPartner] = useState<number>();
  const [direction, setDirection] = useState<TradeDirection>("buy");
  const selected = partners.find(({ id }) => id === partnerId)?.id ?? partners[0]?.id;
  const quotes = selected === undefined ? [] : cityCommodityQuotes(realm, city.id, selected, direction);
  const quote = quotes[0];
  return <>
    {!!partners.length && <div className="setup-row">
      <label>Торговый партнёр<select value={selected} onChange={(event) => setPartner(Number(event.target.value))}>
        {partners.map(({ id }) => <option key={id} value={id}>{factionName(id)}</option>)}
      </select></label>
      <label>Сделка<select value={direction} onChange={(event) => setDirection(event.target.value as TradeDirection)}>
        <option value="buy">Купить</option><option value="sell">Продать</option>
      </select></label>
    </div>}
    {quote ? <p>{quote.voyage.market === "local" ? "Прибрежная торговля" : "Заморская торговля"} · {provinceName(quote.voyage.portId)} — {provinceName(quote.voyage.partnerPortId)}.</p>
      : <p>Для обмена нужны открытые рейсы из обоих портов и мир с партнёром.</p>}
    <div className="realm-buy-list">
      {quotes.map(({ order, amount, payment, shipping, reason }) => <Button key={order.commodity} disabled={!!reason}
        onClick={() => session.send({ type: "trade-commodity", ...order })}>
        <Icon name="coin" /><span><b>{commodityNames[order.commodity]} · {amount} ед.</b>
          <small>{reason ?? (direction === "buy" ? `${payment + shipping} золота, включая перевозку` : `Доход ${payment} золота`)}</small></span>
      </Button>)}
    </div>
  </>;
}

export function CityServices({ realm, city, session, close }: {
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
  const recruitClosed = blocked || city.recruitUsed;
  return <Dialog title={province.name} onClose={close} wide>
    <div className="realm-segments" aria-label="Городские услуги">
      <Button aria-pressed={tab === "army"} onClick={() => setTab("army")}>Набор</Button>
      {dock && <Button aria-pressed={tab === "fleet"} onClick={() => setTab("fleet")}>Верфь</Button>}
      <Button aria-pressed={tab === "repair"} onClick={() => setTab("repair")}>Пополнение</Button>
      {!realm.tutorial && <Button aria-pressed={tab === "construction"} onClick={() => setTab("construction")}>Строительство</Button>}
      {!realm.tutorial && dock && <Button aria-pressed={tab === "market"} onClick={() => setTab("market")}>Рынок</Button>}
    </div>
    {city.siegeArmyId && <p>Осада закрыла городские услуги.</p>}
    {city.recruitUsed && (tab === "army" || tab === "fleet") && <p>Город уже выполнил заказ в этом ходу.</p>}
    {tab === "fleet" && city.marineBlocked && <p>Блокада закрыла верфь и ремонт судов.</p>}
    {session.notice && <p role="status">{session.notice}</p>}
    {tab === "construction" && <ConstructionServices city={city} owner={owner} session={session} blocked={blocked} />}
    {tab === "market" && <MarketServices city={city} realm={realm} session={session} />}
    <div className="realm-buy-list">
      {tab === "army" && kinds.map((kind) => {
        const price = cityRecruitQuote(city, kind, realm.tutorial);
        const requirement = cityRecruitmentRequirement(city, kind, realm.tutorial);
        const full = !!ownArmy && ownArmy.units.length >= cityFieldCapacity(city);
        const unavailable = recruitClosed || full || !!requirement || !owner || owner.gold < price.gold || owner.reserves < price.reserves;
        return <Button key={kind} disabled={unavailable} onClick={() => session.send({ type: "recruit", cityId: city.id, kind })}>
          <Icon name={unitIcon(kind)} /><span><b>{LAND_UNITS[kind].name}</b>
            <small>{requirement ? `Нужен квартал «${requirement}».` : full ? "Нет свободного места для полевого отряда."
              : `${price.gold} золота · ${price.reserves} рез. · содержание ${price.upkeep}`}</small></span></Button>;
      })}
      {tab === "fleet" && ships.map((kind) => {
        const price = NAVAL_SHIPS[kind];
        const unavailable = recruitClosed || city.marineBlocked || !owner || owner.gold < price.gold || owner.reserves < price.reserves;
        return <Button key={kind} disabled={unavailable} onClick={() => session.send({ type: "recruit-ship", cityId: city.id, kind })}>
          <Icon name="flag" /><span><b>{price.name}</b><small>{price.gold} золота · {price.reserves} рез. · содержание {price.upkeep}</small></span></Button>;
      })}
      {tab === "repair" && <>
        {ownArmy?.units.filter(({ strength }) => strength < 100).map((unit) => <Button key={unit.id}
          disabled={blocked || city.refillUsed} onClick={() => session.send({ type: "refill", cityId: city.id, unitId: unit.id })}>
          <Icon name={unitIcon(unit.kind)} /><span><b>{LAND_UNITS[unit.kind].name}</b><small>{unit.strength} → {Math.min(100, unit.strength + 20)} · 5 золота и 2 рез.</small></span>
        </Button>)}
        {fleet?.ships.filter(({ condition }) => condition < 100).map((ship) => <Button key={ship.id}
          disabled={blocked || city.shipRefillUsed || city.marineBlocked} onClick={() => session.send({ type: "repair-ship", cityId: city.id, shipId: ship.id })}>
          <Icon name="flag" /><span><b>{NAVAL_SHIPS[ship.kind].name}</b><small>{ship.condition} → {Math.min(100, ship.condition + 20)} · 5 золота</small></span>
        </Button>)}
        {!ownArmy?.units.some(({ strength }) => strength < 100) && !fleet?.ships.some(({ condition }) => condition < 100)
          && <p>У ворот и причала нет частей, нуждающихся в пополнении.</p>}
      </>}
    </div>
  </Dialog>;
}

export type Group = ({ type: "army" } & RealmArmy) | ({ type: "fleet" } & Fleet);

export function GroupRoster({ group, realm, session, close, onHero, onDispatch }: {
  group: Group; realm: RealmState; session: RealmSession; close: () => void; onHero: (id: string) => void;
  onDispatch: (unitId: string) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [merge, setMerge] = useState<string | undefined>();
  const [disband, setDisband] = useState(false);
  const hero = heroForGroup(realm.heroes, group.id);
  const ownTurn = realm.factions.find(({ id }) => id === group.faction)?.turns ?? 0;
  const available = realm.turn === realm.player && realm.phase === "orders" && group.faction === realm.player;
  const others = (group.type === "army" ? realm.armies : realm.fleets)
    .filter((other) => !other.held && !("embarkedOn" in other && other.embarkedOn)
      && other.id !== group.id && other.faction === group.faction && dist(group.position, other.position) <= 8);
  const units = group.type === "army" ? group.units.map((unit) => ({ id: unit.id, name: LAND_UNITS[unit.kind].name, strength: unit.strength, icon: unitIcon(unit.kind) }))
    : group.ships.map((ship) => ({ id: ship.id, name: NAVAL_SHIPS[ship.kind].name, strength: ship.condition, icon: "flag" as const }));
  const livePicked = picked.filter((id) => units.some((unit) => unit.id === id));
  const candidates = realm.heroes.heroes.filter((other) => other.factionId === group.faction && other.profession === hero?.profession
    && heroAvailability(other, ownTurn) === "ready");

  function moveUnits() {
    if (!livePicked.length) return;
    const ok = group.type === "army"
      ? session.send({ type: "transfer", armyId: group.id, unitIds: livePicked, targetArmyId: merge })
      : session.send({ type: "transfer-ships", fleetId: group.id, shipIds: livePicked, targetFleetId: merge });
    if (ok) { setPicked([]); setMerge(undefined); }
  }

  return <Dialog title={group.type === "army" ? "Состав армии" : "Состав флота"} onClose={close} wide>
    {hero && <Button onClick={() => onHero(hero.id)}><Crest id={group.faction} /> {hero.name}</Button>}
    <div className="realm-roster" aria-label="Выберите части">
      {units.map((unit) => <Button key={unit.id} aria-pressed={livePicked.includes(unit.id)} onClick={() =>
        setPicked(livePicked.includes(unit.id) ? livePicked.filter((id) => id !== unit.id) : [...livePicked, unit.id])}>
        <Icon name={unit.icon} /><span><b>{unit.name}</b><progress aria-label="Состав" value={unit.strength} max={100} /></span><small>{unit.strength}</small>
      </Button>)}
    </div>
    {available && <div className="roster-actions">
      <label>Передача<select value={merge ?? ""} onChange={(event) => setMerge(event.target.value || undefined)}>
        <option value="">Новая группа</option>
        {others.map((other) => <option key={other.id} value={other.id}>{heroForGroup(realm.heroes, other.id)?.name ?? "Соседняя группа"}</option>)}
      </select></label>
      <Button disabled={!livePicked.length || !group.movement} onClick={moveUnits}>
        {merge ? "Передать выбранные" : group.type === "fleet" ? "Разделить флот" : "Разделить армию"}
      </Button>
      {group.type === "army" && <Button primary disabled={livePicked.length !== 1 || !group.movement}
        onClick={() => onDispatch(livePicked[0])}>Послать отряд</Button>}
      <Button disabled={!livePicked.length} onClick={() => setDisband(true)}>Распустить выбранные</Button>
    </div>}
    {session.notice && <p role="status">{session.notice}</p>}
    {disband && <div className="council-preview">
      <p>Распустить выбранные части ({livePicked.length})?</p>
      <div className="setup-row"><Button onClick={() => setDisband(false)}>Отменить</Button><Button primary onClick={() => {
        if (session.send({ type: "disband", unitIds: livePicked })) { setPicked([]); setDisband(false); }
      }}>Распустить</Button></div>
    </div>}
    {available && candidates.length > 0 && <div className="realm-buy-list"><h3>Готовы принять назначение</h3>
      {candidates.map((candidate) => <Button key={candidate.id} onClick={() => session.send({ type: "appoint", heroId: candidate.id, groupId: group.id })}>{candidate.name}</Button>)}
    </div>}
    {"cityId" in group && group.cityId && <p>У ворот · {provinceName(group.cityId)}</p>}
  </Dialog>;
}

export function Forces({ groups, realm, selected, close, choose, kind }: {
  groups: Group[]; realm: RealmState; selected: string | null; close: () => void;
  choose: (group: Group) => void; kind: Group["type"];
}) {
  const [type, setType] = useState(kind);
  const own = groups.filter((group) => group.faction === realm.player && group.type === type);
  return <Dialog title="Ваши войска" onClose={close} compact>
    <div className="realm-segments">
      <Button aria-pressed={type === "army"} onClick={() => setType("army")}>Армии</Button>
      <Button aria-pressed={type === "fleet"} onClick={() => setType("fleet")}>Флоты</Button>
    </div>
    <div className="force-picker">
      {own.map((group) => {
        const commander = heroForGroup(realm.heroes, group.id);
        const count = group.type === "army" ? group.units.length : group.ships.length;
        const carrier = group.type === "army" && group.embarkedOn ? heroForGroup(realm.heroes, group.embarkedOn) : undefined;
        const embarked = group.type === "army" && Boolean(group.embarkedOn);
        const location = embarked ? (carrier ? `На борту · ${carrier.name}` : "На борту") : group.held ? "Ожидает возвращения" : group.type === "army" && group.cityId ? provinceName(group.cityId)
          : group.type === "army" && group.siegeCityId ? `Осада · ${provinceName(group.siegeCityId)}`
          : group.type === "army" ? "В поле" : "На воде";
        return <Button key={group.id} disabled={group.held || embarked} aria-pressed={selected === group.id} onClick={() => choose(group)}>
          <Icon name={group.type === "army" ? "sword" : "flag"} /><span><b>{commander?.name ?? group.commanderId}</b>
            <small>{location} · {count} {group.type === "army" ? "отр." : "суд."}</small></span><strong>{Math.floor(group.movement)} ОП</strong>
        </Button>;
      })}
      {!own.length && <p>{type === "army" ? "Полевых армий пока нет." : "Флотилий пока нет."}</p>}
    </div>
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
