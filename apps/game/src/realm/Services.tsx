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
  const name = request.kind === "level" ? "City and citadel" : cityProjectName(city.id, request);
  const quote = realmConstructionQuote(realm, city.id, request);
  const level = quote.current ?? cityProjectRank(city, request);
  const benefit = quote.effect;
  const unlocks = [...benefit?.landUnlocks.map((kind) => LAND_UNITS[kind].name) ?? [], ...benefit?.shipUnlocks.map((kind) => NAVAL_SHIPS[kind].name) ?? []];
  const nextWall = key === "walls" && request.kind !== "demolish" && quote.target !== undefined
    && settlementWallMaterial(city.id, development.level, quote.target, "outer");
  const tier = request.kind === "repair-port" || request.kind === "repair-irrigation" ? `${level}% → ${quote.target ?? 100}%` : request.kind === "demolish" ? `lv. ${level}`
    : quote.target !== undefined && level ? `${level} → ${quote.target}` : `lv. ${quote.target ?? level}`;
  const supplies = supplyLine(quote.supplies);
  const cost = [quote.gold ? `${quote.gold} gold` : "", supplies].filter(Boolean).join(" · ");
  return <Button disabled={quote.status === "unavailable"}
    onClick={() => session.send({ type: "build-city", cityId: city.id, project: request, ...(quote.status === "waiting" ? { queue: true } : {}) })}>
    <Icon name={key === "walls" ? "guard" : key === "repair-port" || key === "port" ? "flag" : key === "market" ? "coin" : key === "unique" ? "brand"
      : key === "irrigation" || key === "repair-irrigation" ? "reserves" : "city"} />
    <span><b>{name} · {tier}</b>
      {quote.status !== "unavailable" && <small>{quote.turns} turns · {cost || "No cost"}
        {quote.discount > 0 && !!quote.gold && `  · discount ${quote.discount}%`}</small>}
      {quote.reason && <small>{quote.reason}</small>}
      {quote.status === "waiting" && <small>Queue · pay on start</small>}
      {(quote.readyTurn || !!unlocks.length || benefit?.generalSlots || benefit?.specialtySlots || benefit?.shipyardSlots) ? <small>
        {[
          quote.readyTurn ? `Ready · turn ${quote.readyTurn}` : "",
          benefit?.generalSlots ? "+1 general slot" : benefit?.specialtySlots ? "+1 specialist slot" : benefit?.shipyardSlots ? "+1 shipyard slot" : "",
          unlocks.join(", "),
        ].filter(Boolean).join(" · ")}</small> : null}
      {request.kind === "unique" && <small>Unique district · {cityUniqueDistrict(city).detail}</small>}
      {request.kind === "market" && <small>Market upgrades increase income and trade volume.</small>}
      {nextWall && <small>After upgrade · {settlementWallNames[nextWall]}</small>}
      {request.kind === "port" && <small>Expands docks and increases income from open voyages.</small>}
      {request.kind === "level" && <small>Expands the citadel and unlocks new districts.</small>}
      {request.kind === "irrigation" && <small>Increases harvest and growth and mitigates drought.</small>}
      {request.kind === "demolish" && quote.status !== "unavailable" && <small>The district operates until demolition finishes.</small>}
    </span>
  </Button>;
}

function IrrigationDistrict({ city, realm, session }: { city: RealmCity; realm: RealmState; session: RealmSession }) {
  const level = cityProvision(city).irrigation;
  const condition = cityIrrigationCondition(city);
  return <section className="irrigation-district" aria-label={"Irrigation district"}>
    <h3><Icon name="reserves" /> Irrigation <small>Level {level} / 2</small></h3>
    {level ? <>
      <div className="irrigation-status">
        <span>Canal condition</span><meter aria-label={"Canal condition"} min={0} max={100} value={condition} /> <strong>{condition}%</strong>
      </div>
      {cityIrrigationActiveLevel(city) === 0 && <p>Irrigation stops working when canal condition falls below 50%.</p>}
    </> : <p>Building canals increases harvest and drought resilience.</p>}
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
    <nav className="construction-tools" aria-label={"City projects"}>
      <Button aria-pressed={section === "build"} onClick={() => setSection("build")}>Buildings</Button>
      <Button aria-pressed={section === "demolish"} onClick={() => setSection("demolish")}>District demolition</Button>
      <Button aria-pressed={section === "queue"} onClick={() => setSection("queue")}>Project queue · {orders.length}</Button>
      <Button aria-pressed={section === "summary"} onClick={() => setSection("summary")}>City overview</Button>
    </nav>
    {section === "summary" && <>
    <dl className="realm-data compact">
      <div><dt>City and citadel</dt><dd>{development.level} / 6</dd></div>
      <div><dt>{production.landmark}</dt><dd>+{production.amount} · {commodityNames[production.commodity]}</dd></div>
      <div><dt>Food per turn</dt><dd>+{cityHarvest(city)} harvest · −{cityFoodUpkeep(city, weather?.kind ?? null)} consumption</dd></div>
      <div><dt>Irrigation</dt><dd>{provision.irrigation ? `Lv. ${provision.irrigation} / 2 · canals ${cityIrrigationCondition(city)}%${cityIrrigationActiveLevel(city) === 0 ? " · inactive" : ""}` : "Canals not built"}</dd></div>
      <div><dt>Progress to next level</dt><dd>{development.level === 6 ? "Maximum level"
        : <><progress aria-label={"City growth"} value={provision.growth} max={100} /> {provision.growth}%</>}</dd></div>
      {dock && <div><dt>Port · lv. {cityPortLevel(city)}</dt><dd>Dock {cityPortCondition(city)}%</dd></div>}
      <div><dt>Garrison</dt><dd>{city.garrison.length} units{fort.garrisonShield ? `  · defense +${fort.garrisonShield} each` : ""}</dd></div>
      <div><dt>Outer fortifications</dt><dd>{settlementWallNames[outerWall]}</dd></div>
      {fort.gateProtection > 0 && <div><dt>Gate defense</dt><dd>−{fort.siegeResistance} damage per siege turn · −{Math.round(fort.gateProtection * 100)}% gate damage during assault</dd></div>}
    </dl>
    {!!city.garrison.length && <details>
      <summary>Local guard</summary>
      <ul>{city.garrison.map((unit) => <li key={unit.id}>
        <strong>{LAND_UNITS[unit.kind].name}</strong> · Strength {unit.strength}%<br />
        <small>{unitExperienceLabel(unit.battles).detail}</small>
      </li>)}</ul>
    </details>}
    {weather && <p><strong>{weather.title}</strong> · Until round {weather.throughRound} inclusive. {weather.description}</p>}
    {provision.hunger > 0 && <p role="status">Famine. Food stockpiles are needed.</p>}
    </>}
    {section === "build" && owner && <p className="work-supplies"><b>{owner.gold} gold</b> · {supplyLine(provinceStock(owner))}</p>}
    {section === "queue" && <section className="construction-queue" aria-label={"Project queue"}>
      {!orders.length && <p>No projects in this city yet.</p>}
      {orders.map((order) => {
        const status = order.status === "active" ? "In progress" : order.status === "paused" ? "Paused" : "Queued";
        const refund = [order.refund.gold ? `${order.refund.gold} gold` : "", supplyLine(order.refund.supplies)].filter(Boolean).join(" · ");
        return <article key={order.id}>
          <div><b>{cityProjectName(city.id, order.request)}{order.request.kind !== "demolish" && ` · ${cityProjectResultLabel(order.request, order.target)}`}</b>
            <p>{status}{order.readyTurn ? `  · ready on turn ${order.readyTurn}` : order.remainingTurns ? `  · ${order.remainingTurns} stages left` : ""}</p>
            {order.reason && <p>{order.reason}</p>}
            {refund && <small>Refund on cancellation · {refund}</small>}
          </div>
          <Button disabled={realm.turn !== realm.player || realm.phase !== "orders"} onClick={() => session.send({ type: "cancel-construction", cityId: city.id, orderId: order.id })}>Cancel</Button>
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
      {!removal.length && <p>No districts available for demolition. The port and citadel are protected.</p>}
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
    <nav className="city-services-nav" aria-label={"City services"}>
      <Button aria-pressed={tab === "army"} onClick={() => setTab("army")}>Recruitment</Button>
      {dock && <Button aria-pressed={tab === "fleet"} onClick={() => setTab("fleet")}>Shipyard</Button>}
      <Button aria-pressed={tab === "repair"} onClick={() => setTab("repair")}>Replenishment</Button>
      {!realm.tutorial && <Button aria-pressed={tab === "construction"} onClick={() => setTab("construction")}>Construction</Button>}
      {!realm.tutorial && dock && <Button aria-pressed={tab === "market"} onClick={() => setTab("market")}>Market</Button>}
    </nav>
    {(tab === "army" || tab === "fleet") && <Training key={tab} city={city} realm={realm} session={session}
      ships={tab === "fleet"} retrainId={tab === "army" ? retrainId : undefined}
      project={(request) => <div className="realm-buy-list">
        <ProjectChoice city={city} realm={realm} session={session} request={request} />
      </div>} />}
    {tab !== "army" && tab !== "fleet" && <>
    {city.siegeArmyId && <p>{tab === "market" && tradeBlockade?.closed === false
      ? "Siege suspends city services. Port trade continues under blockade terms."
      : "Siege has closed city services."}</p>}
    {damagedDock && (tab === "repair" || tab === "market") && <p role="status">
      Dock · {cityPortCondition(city)}%. {portClosed ? "Port closed until repaired." : cityPortCapacity(city) < 1 ? "Port trade income reduced." : "Dock open."}
      {repairingDock && " Repairs underway."}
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
          <UnitPortrait kind={unit.kind} faction={city.owner} /><span><b>{LAND_UNITS[unit.kind].name}</b><small>{unit.strength} → {Math.min(100, unit.strength + 20)} · 5 gold and 2 res.</small></span>
        </Button>)}
        {fleet?.ships.filter(({ condition }) => condition < 100).map((ship) => <Button key={ship.id}
          disabled={blocked || city.shipRefillUsed || city.marineBlocked || portClosed} onClick={() => session.send({ type: "repair-ship", cityId: city.id, shipId: ship.id })}>
          <UnitPortrait kind={ship.kind} faction={fleet.faction} />
          <span><b>{NAVAL_SHIPS[ship.kind].name}</b><small>{ship.condition} → {Math.min(100, ship.condition + 20)} · 5 gold</small></span>
        </Button>)}
        {!ownArmy?.units.some(({ strength }) => strength < 100) && !fleet?.ships.some(({ condition }) => condition < 100)
          && <p>No units in the garrison or at the dock need replenishment.</p>}
      </>}
    </div>
    </>}
  </Dialog>;
}

export type Group = ({ type: "army" } & RealmArmy) | ({ type: "fleet" } & Fleet);

type TransferDestination = { id: string; name: string; location: string; note: string; error?: string; journey?: boolean };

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
          const error = other.movement <= 0 ? "Fleet has no movement left." : other.ships.length + livePicked.length > 4 ? "Insufficient ship capacity."
            : realm.blockades.some(({ fleetId }) => fleetId === other.id) ? "Fleet is blockading." : undefined;
          return { id: other.id, name: commander?.name ?? "Fleet without admiral", location: `Ships ${other.ships.length}`, note: "Immediate transfer", error };
        }
        const location = other.held ? "Off map" : other.embarkedOn ? "Aboard transport" : other.cityId ? provinceName(other.cityId)
          : provinceAt(other.position)?.name ?? "Marching";
        const name = commander?.name ?? "Army without commander";
        if (!livePicked.length) return { id: other.id, name, location, note: "Select units to calculate" };
        const quote = realmTransferQuote(realm, group.id, livePicked, other.id);
        const note = quote.immediate ? "Immediate transfer" : quote.turns === undefined || quote.arrivalTurn === undefined ? "Arrival unknown"
          : `In ${quote.turns} ${quote.turns === 1 ? "turn" : "turns"} · Turn ${quote.arrivalTurn}`;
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

  return <Dialog title={group.type === "army" ? "Army composition" : "Fleet composition"} onClose={close} wide>
    {hero && <Button onClick={() => onHero(hero.id)}><Crest id={group.faction} /> {hero.name}</Button>}
    <div className="realm-roster" aria-label={"Select units"}>
      {units.map((unit) => <Button key={unit.id} className="roster-unit-card" aria-pressed={livePicked.includes(unit.id)}
        aria-label={unit.experience ? `${unit.name} · Strength ${unit.strength}% · ${unit.experience.detail}` : undefined}
        title={unit.experience?.detail} onClick={() =>
        setPicked(livePicked.includes(unit.id) ? livePicked.filter((id) => id !== unit.id) : [...livePicked, unit.id])}>
        <UnitPortrait kind={unit.kind} faction={group.faction} />
        <span className="roster-unit-info">
          <span className="roster-unit-name"><b>{unit.name}</b><small>{unit.strength}%</small></span>
          <progress aria-label={"Strength"} value={unit.strength} max={100} />
          {unit.experience && <small className="roster-unit-experience">
            <b>{unit.experience.summary}</b><span>{unit.experience.effects}</span><span>{unit.experience.progress}</span>
          </small>}
        </span>
      </Button>)}
    </div>
    {available && <fieldset className="roster-transfer">
      <legend>Transfer to</legend>
      <div className="roster-transfer-main">
        <button ref={transferTrigger} type="button" className="roster-transfer-pick" aria-expanded={choosingTransfer} aria-controls={transferListId}
          onClick={() => setChoosingTransfer(!choosingTransfer)}>
          <Icon name={group.type === "army" ? "sword" : "flag"} />
          <span><strong>{recipient?.name ?? (merge ? "Group unavailable" : "New group")}</strong>
            <small>{recipient?.error ?? recipient?.note ?? (merge ? "Select another destination" :
              livePicked.length === units.length ? "Select a commander to transfer the whole group" : "Will remain near the current group")}</small></span>
          <Icon className="roster-transfer-chevron" name="arrow" />
        </button>
        <Button primary disabled={!livePicked.length || !group.movement || (!merge && livePicked.length === units.length) || Boolean(merge && (!recipient || recipient.error))} onClick={moveUnits}>
          {recipient?.journey ? "Send selected" : merge ? "Transfer selected" : group.type === "fleet" ? "Split fleet" : "Split army"}
        </Button>
      </div>
      <div id={transferListId} className="roster-transfer-list" hidden={!choosingTransfer} role="group" aria-label={"Transfer destination"}>
        {choosingTransfer && <>
          <button type="button" aria-pressed={!merge} onClick={() => chooseRecipient()}>
            <Icon name="flag" /><span><strong>New group</strong><small>Will remain near the current group</small></span>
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
        onClick={() => onDispatch(livePicked[0])}>Send unit</Button>}
      {station && livePicked.length === 1 && units.some((unit) => unit.id === livePicked[0] && unit.kind === "M")
        && <Button onClick={() => setTraining(livePicked[0])}>Retrain</Button>}
      <Button disabled={!livePicked.length} onClick={() => setDisband(true)}>Disband selected</Button>
    </div>}
    {session.notice && <p role="status">{session.notice}</p>}
    {disband && <div className="council-preview">
      <p>Disband selected units ({livePicked.length})?</p>
      <div className="setup-row"><Button onClick={() => setDisband(false)}>Cancel</Button><Button primary onClick={() => {
        if (session.send({ type: "disband", unitIds: livePicked })) { setPicked([]); setDisband(false); }
      }}>Disband</Button></div>
    </div>}
    {!!candidates.length && <div className="realm-buy-list"><h3>{hero ? "Change commander" : "Appoint commander"}</h3>
      {candidates.map(({ hero: officer, profession, from }) => {
        const ruler = shogun && officer.id === (shogun.commanderId ?? `${shogun.id}/command`);
        const rank = ruler ? "Shogun" : `Rank ${heroRank(officer)}`;
        const assignment = ruler && !shogun?.commanderId ? "At court" : officer.profession === profession
          ? "From reserve"
          : profession === "general" ? "Transfer to army" : "Transfer to fleet";
        const source = from && ('units' in from ? "from garrison" : "from ships in port");
        return <Button key={officer.id} onClick={() => session.send({ type: "appoint", heroId: officer.id, groupId: group.id })}>
          <span><strong>{officer.name} · {rank}</strong><small>{assignment}{source ? ` ${source}` : ""}</small></span>
        </Button>;
      })}
    </div>}
    {"cityId" in group && group.cityId && <p>In garrison · {provinceName(group.cityId)}</p>}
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
  return <Dialog title={"Gold shortage"} blocked>
    <p>Disband units to cover upkeep and unlock orders. The amount is recalculated after each decision.</p>
    <div className="realm-buy-list">{[...armyUnits, ...fleetUnits].map((unit) => <Button key={unit.id}
      aria-pressed={picked.includes(unit.id)} onClick={() => setPicked(picked.includes(unit.id)
        ? picked.filter((id) => id !== unit.id) : [...picked, unit.id])}>{unit.label} · {unit.upkeep} gold</Button>)}</div>
    <Button className="deficit-confirm" primary disabled={!picked.length} onClick={() => {
      if (session.send({ type: "disband", unitIds: picked })) setPicked([]);
    }}>Disband selected</Button>
    {session.notice && <p role="status">{session.notice}</p>}
  </Dialog>;
}
