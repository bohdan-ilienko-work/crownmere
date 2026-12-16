import { useMemo, useState } from "react";
import {
  atlas, calculateTrade, cityCount, diplomaticStatus, heroForGroup, LAND_UNITS,
  NAVAL_SHIPS, nextRealmOpener, planRealmFleet, planRealmMarch, realmCityYield, realmDiplomacyActor, realmIncome, realmPorts,
  tacticalToWorld, willowBridge, willowFord,
} from "@crownmere/simulation";
import type { Point, RealmAction, RealmState } from "@crownmere/simulation";
import { Icon, unitIcon } from "../icons";
import { Board } from "../view/Board";
import type { BoardMarker, BoardSelection } from "../view/Board";
import { CombatView, remainingTime } from "./CombatView";
import type { Combat, CombatLocation } from "./CombatView";
import { Commander, Council, IncomingCouncil } from "./Council";
import { CityServices, Deficit, GroupRoster } from "./Services";
import type { Group } from "./Services";
import { Beacon, Button, Crest, Dialog, factionColor, factionName, Preferences, provinceName } from "./ui";
import type { Settings } from "./settings";
import type { RealmSession } from "./useRealm";
import { BattleReplay } from "./Replay";

type Focus = { kind: "city" | "friendly" | "enemy" | "bridge" | "ford" | "beacon"; id: string };
type Overlay =
  | { kind: "menu" | "settings" | "ledger" | "journal" | "beacon" | "turn" | "help" | "cities" }
  | { kind: "council"; id?: number }
  | { kind: "service" | "hero" | "roster"; id: string };
type Preview = { point: Point; title: string; group: Group };
const numbers = new Intl.NumberFormat("ru", { maximumFractionDigits: 1 });
const fmt = (value: number) => numbers.format(value);
const cityLabel = { capital: "Столица-порт", settlement: "Слобода", marketTown: "Торг", hamlet: "Хутор" };
const battleReasons: Record<string, string> = {
  "attacker-routed": "Наступающие потеряли боеспособность", "defender-routed": "Защитники потеряли боеспособность",
  courtyard: "Двор удержан 10 секунд", timeout: "Истекло время боя", withdrawal: "Сторона отступила",
  "mutual-destruction": "Оба флота потеряли все суда", destroyed: "Противник потерял все суда", circle: "Круг удержан 20 секунд",
};
const pointDistance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function locationFor(encounter: NonNullable<RealmState["pending"]>, player: number): CombatLocation {
  const view = {
    attacker: encounter.attackerFaction,
    defender: encounter.defenderFaction,
    playerSide: (encounter.attackerFaction === player ? "attacker" : "defender") as CombatLocation["playerSide"],
  };
  if (encounter.kind === "naval") return {
    ...view, field: encounter.spec.field,
    label: encounter.portId ? `Причал · ${provinceName(encounter.portId)}` : "Акватория плёса",
  };
  return {
    ...view, field: encounter.field, label: encounter.cityId ? provinceName(encounter.cityId)
      : pointDistance(encounter.point, willowBridge) < 14 ? "Ивовый мост" : "Поле сражения",
    gate: encounter.battle.gate ? { point: tacticalToWorld(encounter.battle.gate.position, encounter.field) } : undefined,
  };
}

function outcome(combat: Combat, location: CombatLocation) {
  const result = combat.state.result;
  if (!result) return null;
  const won = result.winner === location.playerSide;
  const remaining = combat.kind === "land" ? combat.state.result?.units ?? {} : combat.state.result?.ships ?? {};
  const units = combat.kind === "land" ? combat.state.spec.units.map((unit) => ({
    id: unit.id, name: LAND_UNITS[unit.kind].name, side: unit.side, before: unit.strength,
  })) : combat.state.spec.ships.map((ship) => ({
    id: ship.id, name: NAVAL_SHIPS[ship.kind].name, side: ship.side, before: ship.condition,
  }));
  return {
    won, title: result.winner === null ? "Обе стороны потеряли флот" : won ? "Победа" : "Поле осталось за противником",
    reason: battleReasons[result.reason] ?? result.reason,
    elapsed: remainingTime(result.tick),
    units: units.map((unit) => ({ ...unit, remaining: remaining[unit.id] ?? 0 })),
  };
}

const tutorialHints = {
  port: "Тинный Двор приносит 55 золота и 8 резервов. Открытый торговый рейс добавляет ещё 25 золота. Казна содержит отдельные строки доходов.",
  army: "Выберите знамя Гулки, затем мост или ворота Ивового брода. Проверьте стоимость и подтвердите маршрут.",
  crossing: "Мост и брод находятся на одних координатах на карте и в бою. Штурмуйте нейтральный торг после подхода к воротам.",
  battle: "Выберите отряд, переместите его в доступное место и начните бой. На паузе нажмите «Атаковать» и коснитесь ворот.",
  trade: "Закрытый рейс снимает 25 золота со следующей ведомости. Осмотрите причал, чтобы увидеть причину.",
};

export function RealmView({ realm, session, settings, toggle }: {
  realm: RealmState; session: RealmSession; settings: Settings; toggle: (key: keyof Settings) => void;
}) {
  const player = realm.factions.find(({ id }) => id === realm.player)!;
  const home = atlas.provinces.find(({ id }) => id === atlas.factions.find(({ id }) => id === realm.player)?.capital)!;
  const [focus, setFocus] = useState<Focus>({ kind: "city", id: home.id });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [overview, setOverview] = useState(false);
  const [showOwnership, setShowOwnership] = useState(false);
  const [viewCenter, setCenter] = useState<Point>(home.gate);
  const [cameraKey, setCameraKey] = useState(0);
  const [replayOpen, setReplayOpen] = useState(false);
  const [hint, setHint] = useState<keyof typeof tutorialHints | null>(null);

  const cities = realm.cities.filter(({ owner }) => owner === realm.player);
  const canAct = realm.turn === realm.player && realm.phase === "orders";
  const visibility = realm.seen[realm.player] ?? [];
  const groupList = useMemo<Group[]>(() => [
    ...realm.armies.map((army) => ({ ...army, type: "army" as const })),
    ...realm.fleets.map((fleet) => ({ ...fleet, type: "fleet" as const })),
  ], [realm.armies, realm.fleets]);
  const selected = groupList.find(({ id, faction }) => id === selectedId && faction === realm.player);
  const ownArmy = groupList.find(({ type, faction }) => type === "army" && faction === realm.player);
  const ownFleet = groupList.find(({ type, faction }) => type === "fleet" && faction === realm.player);
  const focusedGroup = groupList.find(({ id }) => id === focus.id && (focus.kind === "friendly" || focus.kind === "enemy"));
  const city = realm.cities.find(({ id }) => id === focus.id && focus.kind === "city");
  const province = city && atlas.provinces.find(({ id }) => id === city.id);
  const hostile = !!city && city.owner !== realm.player
    && (city.owner === null || diplomaticStatus(realm.diplomacy, realm.player, city.owner) === "war");
  const victor = realm.factions.find(({ id }) => id === realm.winner);
  const leader = [...realm.factions].filter(({ eliminated }) => !eliminated).sort((a, b) => b.streak - a.streak || a.id - b.id)[0];
  const previewPlan = useMemo(() => {
    if (!preview || !selected || selected.id !== preview.group.id || !canAct) return null;
    return selected.type === "army" ? planRealmMarch(realm, selected.id, preview.point) : planRealmFleet(realm, selected.id, preview.point);
  }, [canAct, preview, realm, selected]);

  const showingPort = !!city && !!province?.dock;
  const displayTrade = useMemo(() => {
    if (!city || !province?.dock || city.owner === null) return null;
    const ports = realmPorts(realm);
    const atWar = (a: number, b: number) => diplomaticStatus(realm.diplomacy, a, b) === "war";
    const voyage = calculateTrade(city.owner, ports, realm.fleets, atWar, realm.blockades).voyages.find(({ portId }) => portId === city.id);
    const neutralVoyage = voyage?.route ? undefined : calculateTrade(city.owner, ports, [], atWar, []).voyages.find(({ portId }) => portId === city.id);
    return voyage ? { ...voyage, path: (voyage.route ?? neutralVoyage?.route)?.points } : null;
  }, [city, province, realm]);

  const match = realm.pending;
  const combat = session.snapshot?.combat;
  const location = match ? locationFor(match, realm.player) : undefined;
  const combatOutcome = combat && location ? outcome(combat, location) : null;
  const lastBattle = session.snapshot?.lastBattle;
  const tutorialActive = realm.tutorial && session.snapshot?.hints;
  const activeHint = tutorialActive && hint && !session.snapshot?.tutorialMarks.includes(hint) ? hint : null;

  function setTutorial(value: keyof typeof tutorialHints) {
    if (tutorialActive && !session.snapshot?.tutorialMarks.includes(value)) setHint(value);
  }

  function closeHint() {
    if (hint) session.markHint(hint);
    setHint(null);
  }

  function selectGroup(group: Group) {
    setFocus({ kind: group.faction === realm.player ? "friendly" : "enemy", id: group.id });
    setPreview(null);
    if (group.faction === realm.player) {
      setSelectedId(group.id);
      if (group.type === "army") setTutorial("army");
    }
    session.message("");
  }

  function recenter(point: Point) {
    setCenter(point);
    setOverview(false);
    setCameraKey((key) => key + 1);
  }

  function shortcut(group: Group | undefined) {
    if (group) {
      selectGroup(group);
      recenter(group.position);
    }
  }

  function plan(group: Group, point: Point, label: string) {
    if (!canAct || group.faction !== realm.player) return;
    if (group.movement <= 0) {
      session.message("У группы нет очков пути. Завершите ход.", false);
      return;
    }
    setSelectedId(group.id);
    setPreview({ point, title: label, group });
    session.message("");
  }

  function pickMap({ point, markerId }: BoardSelection) {
    const group = groupList.find(({ id, faction }) => id === markerId && (faction === realm.player || visibility.some((echo) => echo.id === id && echo.visible)));
    if (group) { selectGroup(group); return; }
    const nextCity = realm.cities.find(({ id }) => id === markerId);
    if (nextCity) {
      setFocus({ kind: "city", id: nextCity.id });
      setPreview(null);
      if (nextCity.id === home.id) setTutorial("port");
      session.message("");
      return;
    }
    if (markerId === "beacon") { setOverlay({ kind: "beacon" }); return; }
    if (markerId === "willow-bridge" || markerId === "willow-ford") {
      const isBridge = markerId === "willow-bridge";
      setFocus({ kind: isBridge ? "bridge" : "ford", id: markerId });
      if (selected?.type === "army") plan(selected, point, isBridge ? "Ивовый мост" : "Ивовый брод");
      else setTutorial("crossing");
      return;
    }
    if (selected) plan(selected, point, selected.type === "army" ? "Точка на суше" : "Точка на воде");
    else session.message("Сначала выберите армию или флот.");
  }

  function send(action: RealmAction) {
    if (session.send(action)) setPreview(null);
  }

  function confirmMarch() {
    if (!preview || !previewPlan) return;
    const group = preview.group;
    send(group.type === "army" ? { type: "march", armyId: group.id, target: preview.point }
      : { type: "fleet-march", fleetId: group.id, target: preview.point });
    if (group.type === "army") closeHint();
  }

  const cityMarkers: BoardMarker[] = atlas.provinces.map((entry) => {
    const item = realm.cities.find(({ id }) => id === entry.id)!;
    return {
      id: entry.id, point: entry.gate, label: item.siegeArmyId ? `${entry.name} · осада` : entry.name,
      kind: "city", color: factionColor(item.owner), faction: item.owner, selected: focus.id === entry.id,
    };
  });
  const groupMarkers: BoardMarker[] = groupList.filter(({ id, faction }) => faction === realm.player || visibility.some((entry) => entry.id === id && entry.visible))
    .map((group) => ({
      id: group.id, point: group.position, label: heroForGroup(realm.heroes, group.id)?.name ?? (group.type === "army" ? "Армия" : "Флот"),
      kind: group.type, color: factionColor(group.faction), faction: group.faction, selected: group.id === selectedId,
    }));
  const records = visibility.filter((entry) => !entry.visible && entry.kind !== "garrison");
  const markers: BoardMarker[] = [...cityMarkers, ...groupMarkers,
    ...records.map((record): BoardMarker => ({ id: `echo-${record.id}`, point: record.position, label: `След · р. ${record.round}`, kind: "landmark", color: "#AEB5A4" })),
    { id: "willow-bridge", point: willowBridge, label: "Ивовый мост", kind: "landmark", color: "#E2C283" },
    { id: "willow-ford", point: willowFord, label: "Брод", kind: "landmark", color: "#8DBCB2" },
    { id: "beacon", point: atlas.water.beacon, label: "Маяк", kind: "beacon", color: factionColor(leader?.id), strength: leader?.streak ?? 0 },
  ];

  const activeOverlay = match || realmDiplomacyActor(realm) === realm.player
    ? null : overlay;
  const detailsTitle = province?.name ?? (focusedGroup ? heroForGroup(realm.heroes, focusedGroup.id)?.name : undefined)
    ?? (focus.kind === "bridge" ? "Ивовый мост" : focus.kind === "ford" ? "Брод" : "Коронный плёс");
  const saveLabel = session.save.error ? "Ошибка сохранения" : session.save.time ? "Сохранено" : "Сохранение…";

  const treasury = activeOverlay?.kind === "ledger" ? realmIncome(realm, realm.player) : null;
  const focusedHero = activeOverlay?.kind === "hero" ? realm.heroes.heroes.find(({ id }) => id === activeOverlay.id) : undefined;
  const serviceCity = activeOverlay?.kind === "service" ? realm.cities.find(({ id }) => id === activeOverlay.id) : undefined;
  const roster = activeOverlay?.kind === "roster" ? groupList.find(({ id }) => id === activeOverlay.id) : undefined;
  const queued = realm.queue.slice(realm.queue.indexOf(realm.turn));

  if (combat && location && match) {
    const usedTutorialReplay = realm.tutorial && !session.snapshot?.tutorialMarks.includes("battle-accepted");
    return <>
      <CombatView key={`${combat.state.id}-${Boolean(combat.state.result)}`} combat={combat} location={location} controls={session.controls} notice={session.notice} reducedMotion={settings.reducedMotion} highQuality={settings.highQuality} />
      {combatOutcome && <Dialog title={combatOutcome.title} blocked wide>
        <p>{combatOutcome.reason} · {combatOutcome.elapsed}</p>
        <div className="outcome-columns">{(["attacker", "defender"] as const).map((side) => <section key={side}>
          <h3><Crest id={side === "attacker" ? location.attacker : location.defender} /> {factionName(side === "attacker" ? location.attacker : location.defender)}</h3>
          <dl className="realm-data">{combatOutcome.units.filter((unit) => unit.side === side).map((unit) =>
            <div key={unit.id}><dt>{unit.name}</dt><dd>{unit.before} → {unit.remaining}</dd></div>)}</dl>
        </section>)}</div>
        <div className="action-stack">
          <Button primary onClick={() => { session.finish(); if (usedTutorialReplay) session.markHint("battle-accepted"); }}>Принять итог</Button>
          {usedTutorialReplay && <Button onClick={session.repeat}>Повторить с расстановки</Button>}
          {match.kind === "naval" && combatOutcome.won && match.portId && match.attackerFaction === realm.player
            && <Button onClick={() => session.finish(true)}>Остаться у причала и перекрыть рейс</Button>}
        </div>
      </Dialog>}
    </>;
  }

  return <main className="realm-shell">
    <header className="realm-hud">
      <div className="realm-hud-faction"><Crest id={realm.player} /><span><b>{factionName(realm.player)}</b><small>Раунд {realm.round}</small></span></div>
      <button className="realm-stat realm-gold" onClick={() => setOverlay({ kind: "ledger" })} aria-label={`Казна ${player.gold}`}><Icon name="coin" /><b>{player.gold}</b></button>
      <div className="realm-stat" aria-label="Резервы"><Icon name="reserves" /><b>{player.reserves}</b><span>рез.</span></div>
      <button className="realm-stat ownership-stat" aria-label="Владения на карте" title="Показать владения" aria-pressed={showOwnership} onClick={() => setShowOwnership(!showOwnership)}><Icon name="city" /><b>{cities.length}/10</b></button>
      <Beacon value={player.streak} owner={realm.player} onClick={() => setOverlay({ kind: "beacon" })} />
      <button className="icon-button" aria-label="Меню" onClick={() => setOverlay({ kind: "menu" })}><Icon name="menu" /></button>
    </header>

    <div className="realm-theater">
      <section className="realm-campaign-map" aria-label="Карта кампании">
        <Board mode="campaign" viewKey={`realm/map/${realm.player}`} center={viewCenter} cameraKey={cameraKey} overview={overview} showZoomControls
          paused={settings.reducedMotion} renderProfile={settings.highQuality ? "high" : "basic"} adaptiveQuality markers={markers} route={previewPlan?.route.points} onSelect={pickMap}
          tradeRoute={displayTrade?.path} tradeRouteOpen={displayTrade?.income === 25}
          ownership={showOwnership ? realm.cities.flatMap(({ id, owner }) => owner === null ? [] : [{ provinceId: id, color: factionColor(owner) }]) : undefined} />
        <div className="realm-map-tools">
          <Button onClick={() => setOverlay({ kind: "council" })}><Icon name="flag" /> <span>Отношения</span></Button>
          <Button aria-label={overview ? "Вернуться к берегу" : "Весь атлас"} onClick={() => { setOverview(!overview); setCameraKey((key) => key + 1); }}><Icon name="map" /><span>{overview ? "Берег" : "Атлас"}</span></Button>
          <Button aria-label="Города" onClick={() => setOverlay({ kind: "cities" })}><Icon name="city" /><span>Города</span></Button>
        </div>
        <div className={`realm-map-bottom ${preview ? "under-route" : ""}`}>
          <Button title="Выбрать армию" onClick={() => shortcut(ownArmy)} disabled={!ownArmy}><Icon name="sword" /> <span>Армия</span></Button>
          <Button title="Выбрать флот" onClick={() => shortcut(ownFleet)} disabled={!ownFleet}><Icon name="flag" /> <span>Флот</span></Button>
          <Button title="Вернуться к столице" onClick={() => { setFocus({ kind: "city", id: home.id }); recenter(home.gate); }}><Icon name="city" /><span>Столица</span></Button>
        </div>
        {preview && <section className="realm-route-preview">
          <b>{preview.title}</b><p>{previewPlan
            ? `${fmt(previewPlan.route.cost)} ОП · осталось ${fmt(previewPlan.movement)}${"contact" in previewPlan && previewPlan.contact ? " · контакт +10 ОП" : ""}`
            : "Доступного маршрута нет."}</p>
          {previewPlan && "explanation" in previewPlan && typeof previewPlan.explanation === "string" && <small>{previewPlan.explanation}</small>}
          <div className="realm-segments"><Button onClick={() => setPreview(null)}>Сбросить</Button>
            <Button primary disabled={!previewPlan || previewPlan.route.cost <= 0} onClick={confirmMarch}>Идти <Icon name="arrow" /></Button></div>
        </section>}
        {activeHint && <aside className="realm-hint"><b>Первый колокол</b><p>{tutorialHints[activeHint]}</p>
          <Button onClick={closeHint}>Понятно</Button><Button onClick={() => { session.disableHints(); setHint(null); }}>Без подсказок</Button></aside>}
        {realm.turn !== realm.player && !match && !realm.diplomacy.pending && realm.phase !== "finished" && <div className="realm-map-wait" role="status"><Crest id={realm.turn} /> Ход державы «{factionName(realm.turn)}»</div>}
      </section>

      <aside className="realm-context">
        <div className="realm-context-header"><span className="eyebrow">{province ? cityLabel[province.type] : focusedGroup?.type === "fleet" ? "Флот" : focusedGroup ? "Армия" : "Северный берег"}</span>
          <h1>{detailsTitle}</h1>
          {city && <p><Crest id={city.owner} /> {factionName(city.owner)}{city.siegeArmyId && " · Осада"}</p>}
          {focusedGroup && <p><Crest id={focusedGroup.faction} /> {factionName(focusedGroup.faction)} · {focusedGroup.faction === realm.player ? `${fmt(focusedGroup.movement)} ОП` : "В поле зрения"}</p>}
        </div>

        {city && province && <div className="realm-context-body">
          <dl className="realm-data compact">
            <div><dt>Ворота</dt><dd>{city.gate}/100</dd></div>
            {city.owner === realm.player && <><div><dt>Доход</dt><dd>{realmCityYield[province.type][0]} золота · {realmCityYield[province.type][1]} рез.</dd></div>
              {dockStatus(displayTrade, showingPort)}</>}
            <div><dt>Гарнизон</dt><dd>{visibility.find((entry) => entry.kind === "garrison" && entry.id === city.id)?.strength
              ?? (city.owner === realm.player ? city.garrison.reduce((sum, unit) => sum + unit.strength, 0) : "Вне обзора")}</dd></div>
          </dl>
          <div className="realm-context-actions">
            {selected?.type === "army" && canAct && <Button primary onClick={() => plan(selected, province.gate, province.name)}>К воротам <Icon name="arrow" /></Button>}
            {selected?.type === "fleet" && province.dock && canAct && <Button primary onClick={() => plan(selected, province.dock!, `Причал · ${province.name}`)}>К причалу <Icon name="arrow" /></Button>}
            {city.owner === realm.player && <Button onClick={() => { setOverlay({ kind: "service", id: city.id }); closeHint(); }}>Городские услуги</Button>}
            {city.owner === realm.player && city.armyId && city.siegeArmyId && <Button disabled={!canAct} onClick={() => send({ type: "sortie", cityId: city.id })}>Вылазка</Button>}
            {hostile && selected?.type === "army" && <div className="realm-segments">
              <Button disabled={!canAct || pointDistance(selected.position, province.gate) > 8.00001 || selected.movement < 10}
                onClick={() => send({ type: "assault", cityId: city.id, armyId: selected.id })}>Штурм</Button>
              <Button disabled={!canAct || pointDistance(selected.position, province.gate) > 8.00001 || selected.movement < 10 || !!city.siegeArmyId}
                onClick={() => send({ type: "siege", cityId: city.id, armyId: selected.id })}>Осада</Button>
            </div>}
            {hostile && selected?.type === "fleet" && province.dock && <Button
              disabled={!canAct || (selected.movement < 10 && !(realm.freeBlockade?.fleetId === selected.id && realm.freeBlockade.portId === city.id)) || pointDistance(selected.position, province.dock) > 8.00001}
              onClick={() => send({ type: "blockade", fleetId: selected.id, portId: city.id })}>Блокировать порт</Button>}
            {city.owner !== null && city.owner !== realm.player && <Button onClick={() => setOverlay({ kind: "council", id: city.owner! })}>Переговоры</Button>}
            {showingPort && displayTrade?.income === 0 && <Button onClick={() => setTutorial("trade")}>Сведения о рейсе</Button>}
          </div>
        </div>}

        {focusedGroup && <div className="realm-context-body">
          {focusedGroup.faction === realm.player ? <>
            <div className="realm-pieces">
              {focusedGroup.type === "army" ? focusedGroup.units.map((unit) => <span key={unit.id} title={LAND_UNITS[unit.kind].name}><Icon name={unitIcon(unit.kind)} />{unit.strength}</span>)
                : focusedGroup.ships.map((ship) => <span key={ship.id} title={NAVAL_SHIPS[ship.kind].name}><Icon name="flag" />{ship.condition}</span>)}
            </div>
            <div className="realm-context-actions">
              <Button onClick={() => setOverlay({ kind: "roster", id: focusedGroup.id })}>Состав и передача</Button>
              <Button onClick={() => setOverlay({ kind: "hero", id: focusedGroup.commanderId })}>Командир</Button>
              {tutorialActive && focusedGroup.type === "army" && realm.cities.find(({ id }) => id === "P03")?.owner === null &&
                <Button primary disabled={!canAct || focusedGroup.movement <= 0} onClick={() => {
                  const destination = atlas.provinces.find(({ id }) => id === "P03")!;
                  setFocus({ kind: "city", id: destination.id });
                  plan(focusedGroup, destination.gate, destination.name);
                }}>К Ивовому броду <Icon name="arrow" /></Button>}
              {focusedGroup.type === "army" && focusedGroup.siegeCityId && <Button onClick={() => send({ type: "lift-siege", armyId: focusedGroup.id })}>Снять свою осаду</Button>}
              {focusedGroup.type === "fleet" && realm.blockades.some(({ fleetId }) => fleetId === focusedGroup.id)
                && <Button onClick={() => send({ type: "lift-blockade", fleetId: focusedGroup.id })}>Снять блокаду</Button>}
            </div>
          </> : <div className="realm-context-actions">
            <Button onClick={() => setOverlay({ kind: "council", id: focusedGroup.faction })}>Отношения</Button>
            {selected && selected.type === focusedGroup.type && diplomaticStatus(realm.diplomacy, realm.player, focusedGroup.faction) === "war" && <>
              <Button disabled={!canAct || pointDistance(selected.position, focusedGroup.position) <= 8.00001}
                onClick={() => plan(selected, focusedGroup.position, "Сблизиться с противником")}>Сблизиться</Button>
              <Button primary disabled={!canAct || selected.movement < 10 || pointDistance(selected.position, focusedGroup.position) > 8.00001}
                onClick={() => send(selected.type === "army" ? { type: "engage", armyId: selected.id, targetId: focusedGroup.id }
                  : { type: "engage-fleet", fleetId: selected.id, targetId: focusedGroup.id })}>Начать бой</Button>
            </>}
          </div>}
        </div>}

        {!focusedGroup && !province && <div className="realm-context-body"><p>Переправа сохраняет положение на тактическом поле.</p>
          {ownArmy?.type === "army" && <Button disabled={!canAct} onClick={() => plan(ownArmy, focus.kind === "ford" ? willowFord : willowBridge, detailsTitle)}>Проложить путь</Button>}</div>}

        {session.notice && <p className="notice realm-notice" role="status">{session.notice}</p>}
      </aside>
    </div>

    <footer className="realm-footer">
      <Button onClick={() => setOverlay({ kind: "journal" })}><Icon name="book" /><span>Журнал</span></Button>
      <div className="round-order" aria-label="Очередь хода">{queued.map((id) => <Crest key={id} id={id} />)}<span>Далее {factionName(nextRealmOpener(realm))}</span></div>
      <span className={`save-status ${session.save.error ? "save-error" : ""}`}><i />{saveLabel}</span>
      <Button primary disabled={!canAct} onClick={() => {
        if (groupList.some(({ faction, movement }) => faction === realm.player && movement > 0)) setOverlay({ kind: "turn" });
        else send({ type: "end-turn" });
      }}>Завершить ход <Icon name="arrow" /></Button>
    </footer>

    {match && location && !combat && <Dialog title={location.label} blocked>
      <p><Crest id={location.attacker} /> {factionName(location.attacker)} · <Crest id={location.defender} /> {factionName(location.defender)}</p>
      <p>{match.kind === "naval" ? "Удержите перевес в круге 20 секунд или выведите из строя флот противника."
        : match.mode === "assault" ? "Ворота отделяют двор от поля. После входа удерживайте двор 10 секунд." : "Поле получает сторона, у которой остались боеспособные отряды."}</p>
      {session.notice && <p role="status">{session.notice}</p>}
      <div className="action-stack">
        <Button primary onClick={() => { closeHint(); session.send({ type: "answer-battle", choice: "manual" }); }}>Ручной бой <Icon name="sword" /></Button>
        <Button onClick={() => session.send({ type: "answer-battle", choice: "auto" })}>Авторасчёт</Button>
        {match.defenderFaction === realm.player && <Button disabled={!match.canRetreat.length}
          title={match.canRetreat.length ? "Отход на 24 шага" : "Путь закрыт или право уже использовано"}
          onClick={() => session.send({ type: "answer-battle", choice: "retreat", target: match.canRetreat[0] })}>Отойти</Button>}
      </div>
    </Dialog>}

    <IncomingCouncil realm={realm} send={session.send} notice={session.notice} />
    {realm.phase === "deficit" && realm.turn === realm.player && <Deficit realm={realm} session={session} />}

    {realm.report && !match && !replayOpen && <Dialog title="Итоги встречи" blocked>
      <p>{realm.report.winner === null ? "Обе стороны потеряли флот." : `Победитель · ${factionName(realm.report.winner)}`}</p>
      <p>{battleReasons[realm.report.reason] ?? realm.report.reason} · {remainingTime(realm.report.ticks)}</p>
      <div className="action-stack">
        <Button primary onClick={() => { send({ type: "dismiss-report" }); if (realm.report?.cityId) {
          const site = atlas.provinces.find(({ id }) => id === realm.report?.cityId);
          if (site) { setFocus({ kind: "city", id: site.id }); recenter(site.gate); }
        } }}>Вернуться к карте</Button>
        {lastBattle && <Button onClick={() => setReplayOpen(true)}>Смотреть повтор</Button>}
      </div>
    </Dialog>}

    {replayOpen && lastBattle && <BattleReplay opening={lastBattle.opening} ending={lastBattle.ending}
      location={locationFor(lastBattle.encounter, realm.player)} onClose={() => setReplayOpen(false)} reducedMotion={settings.reducedMotion} />}

    {realm.phase === "finished" && !realm.report && <Dialog title={realm.winner === realm.player ? "Все пять огней зажглись" : "Кампания завершена"} blocked>
      <p>{victor ? `Маяк у державы «${factionName(victor.id)}». Раунд ${realm.round}.` : "Ваша держава потеряла последнее владение."}</p>
      <div className="action-stack"><Button primary onClick={session.goToMenu}>В главное меню</Button>
        <Button onClick={() => setOverlay({ kind: "journal" })}>Журнал кампании</Button></div>
    </Dialog>}

    {activeOverlay?.kind === "council" && <Council realm={realm} send={session.send} close={() => setOverlay(null)} target={activeOverlay.id} />}
    {focusedHero && <Commander hero={focusedHero} realm={realm} send={session.send} close={() => setOverlay(null)} />}
    {serviceCity && <CityServices realm={realm} city={serviceCity} session={session} close={() => setOverlay(null)} />}
    {roster && <GroupRoster group={roster} realm={realm} session={session} close={() => setOverlay(null)} onHero={(id) => setOverlay({ kind: "hero", id })} />}
    {activeOverlay?.kind === "turn" && <Dialog title="Завершить ход?" onClose={() => setOverlay(null)}>
      <p>Оставшиеся очки пути сгорят. Следом ходят державы в очереди раунда.</p>
      <div className="setup-row"><Button onClick={() => setOverlay(null)}>К карте</Button><Button primary onClick={() => { send({ type: "end-turn" }); setOverlay(null); }}>Передать ход</Button></div>
    </Dialog>}
    {activeOverlay?.kind === "ledger" && treasury && <Dialog title="Казна" onClose={() => setOverlay(null)}>
      <p>Следующее начисление при текущих условиях.</p>
      <dl className="realm-data">
        <div><dt>Доход городов</dt><dd>+{treasury.gold}</dd></div><div><dt>Рейсы</dt><dd>+{treasury.portIncome}</dd></div>
        <div><dt>Торговый договор</dt><dd>+{treasury.treatyIncome}</dd></div><div><dt>Содержание армии</dt><dd>−{treasury.landUpkeep}</dd></div>
        <div><dt>Содержание флота</dt><dd>−{treasury.fleetUpkeep}</dd></div><div><dt>Золото</dt><dd>{treasury.net >= 0 ? "+" : ""}{treasury.net}</dd></div>
        <div><dt>Резервы</dt><dd>+{treasury.reserves}</dd></div>
      </dl>
    </Dialog>}
    {activeOverlay?.kind === "beacon" && <Dialog title="Огни Маяка" onClose={() => setOverlay(null)}>
      <p>Владейте десятью городами к концу пяти раундов подряд. Если городов станет меньше десяти, серия сгорит.</p>
      <dl className="realm-data">{realm.factions.filter(({ eliminated }) => !eliminated).map((faction) =>
        <div key={faction.id}><dt><Crest id={faction.id} /> {factionName(faction.id)}</dt><dd>{cityCount(realm, faction.id)} / 10 · {faction.streak}/5</dd></div>)}</dl>
    </Dialog>}
    {activeOverlay?.kind === "cities" && <Dialog title="Города Коронного плёса" onClose={() => setOverlay(null)} wide>
      <div className="realm-buy-list">{atlas.provinces.map((entry) => {
        const owner = realm.cities.find(({ id }) => id === entry.id)?.owner ?? null;
        return <Button key={entry.id} onClick={() => {
          pickMap({ point: entry.gate, markerId: entry.id });
          recenter(entry.gate);
          setOverlay(null);
        }}><Crest id={owner} /><span><b>{entry.name}</b><small>{cityLabel[entry.type]} · {factionName(owner)}</small></span></Button>;
      })}</div>
    </Dialog>}
    {activeOverlay?.kind === "journal" && <Dialog title="Журнал кампании" onClose={() => setOverlay(null)} wide>
      <ul className="journal-list">{[...realm.log].reverse().filter((entry) => !entry.visibleTo || entry.visibleTo.includes(realm.player))
        .slice(0, 60).map((entry) => <li key={entry.sequence}><small>Раунд {entry.round}</small> · {entry.text}</li>)}</ul>
      {lastBattle && <Button onClick={() => { setOverlay(null); setReplayOpen(true); }}>Повтор последнего боя</Button>}
    </Dialog>}
    {activeOverlay?.kind === "menu" && <Dialog title="Коронный плёс" onClose={() => setOverlay(null)}>
      <div className="action-stack"><Button primary onClick={() => setOverlay(null)}>Продолжить</Button>
      <Button onClick={() => setOverlay({ kind: "settings" })}>Настройки</Button><Button onClick={() => setOverlay({ kind: "help" })}>Справочник</Button>
      <Button onClick={session.goToMenu}>В главное меню</Button></div>
    </Dialog>}
    {activeOverlay?.kind === "settings" && <Dialog title="Настройки" onClose={() => setOverlay(null)}><Preferences settings={settings} toggle={toggle} /></Dialog>}
    {activeOverlay?.kind === "help" && <Dialog title="Первый колокол" onClose={() => setOverlay(null)}>
      <ul className="journal-list">{Object.entries(tutorialHints).filter(([id]) => !realm.tutorial || session.snapshot?.tutorialMarks.includes(id))
        .map(([id, text]) => <li key={id}>{text}</li>)}</ul>
      {realm.tutorial && session.snapshot?.hints && <Button onClick={() => { session.disableHints(); setOverlay(null); }}>Продолжить без подсказок</Button>}
    </Dialog>}
  </main>;
}

function dockStatus(voyage: { income: number; reason: string } | null, port: boolean) {
  if (!port) return null;
  return <div><dt>Рейс</dt><dd>{voyage?.income ? "+25 золота" : voyage?.reason === "blockade" ? "Блокада" : "Путь закрыт"}</dd></div>;
}
