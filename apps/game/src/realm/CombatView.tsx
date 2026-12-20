import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import {
  atlas, battleUnitCanAct, battleUnitFigureLimit, battleUnitVisibleTo, BATTLE_CONSTRUCTIONS, BATTLE_ENGINEER_SUPPLIES,
  BATTLE_TICK_MS, COURTYARD_RADIUS, LAND_UNITS, landUnitCanUseWall, landUnitIsCavalry, NAVAL_SHIPS, tacticalSettlementTerrain, tacticalToWorld, worldToTactical,
} from "@crownmere/simulation";
import type {
  battleConstructionQuote, BattleOrder, BattleSide, BattleState, BattleWindow, NavalBattleState, NavalOrder, Point, SettlementPlan,
} from "@crownmere/simulation";
import { Icon, unitIcon } from "../icons";
import { Board } from "../view/Board";
import type { BoardMarker, BoardSelection } from "../view/Board";
import { Button, Crest, Dialog, factionColor, factionName, GulkaPortrait } from "./ui";
import { landUnitRole } from "./landUnitRoles";
import { battleSiegeSites, battleUnitWallView, siegeActionFor, siegeMarkerId, siegeSiteMarkers, SiegeOrders } from "./SiegeOrders";
import type { SiegePanelSelection, SiegeTab } from "./SiegeOrders";
import { cue } from "./audio";

export type Combat =
  | { kind: "land"; state: BattleState; stage: "deployment" | "active"; auto: boolean }
  | { kind: "naval"; state: NavalBattleState; stage: "deployment" | "active"; auto: boolean };

type Construction = Extract<BattleOrder, { type: "build" }>["structure"];
type OrderTool = "move" | "attack" | "deploy" | Construction;
const constructionTools = ["stakes", "earthwork"] as const;
const portraitGrid = ["L", "P", "H", "B", "R", "S", "RS", "RB", "RW", "ENG", "RAM", "BAL", "commander"];
type UnitView = {
  id: string;
  type: string;
  label: string;
  side: BattleSide;
  point: Point;
  strength: number;
  morale?: number;
  canAct: boolean;
  figures?: number;
  commander?: string;
  routed?: boolean;
  heading?: number;
  moving?: boolean;
  path?: readonly Point[];
  shipWeight?: number;
  shipTask?: string;
  cover?: "forest" | "ambush";
  cavalry?: boolean;
  wall?: ReturnType<typeof battleUnitWallView>;
};

export interface CombatLocation {
  field: BattleWindow;
  label: string;
  attacker: number | null;
  defender: number | null;
  playerSide: BattleSide;
  gate?: { point: Point };
}

function UnitPortrait({ unit, player }: { unit: UnitView; player: number }) {
  if (player === 1 && unit.commander === "Гулка") {
    return <GulkaPortrait className="tactical-unit-avatar" decorative />;
  }
  const index = portraitGrid.indexOf(unit.commander ? "commander" : unit.type);
  if (index < 0) return <Icon name={unitIcon(unit.type)} />;
  const column = index % 4;
  const row = Math.floor(index / 4);
  return <span aria-hidden="true" className="tactical-unit-avatar tactical-unit-sprite"
    style={{ backgroundPosition: `${column * 100 / 3}% ${row * 100 / 3}%` }} />;
}

export function remainingTime(tick: number) {
  const seconds = Math.max(0, Math.ceil(tick * BATTLE_TICK_MS / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function battleStructureMarkers(state: BattleState, location: CombatLocation): BoardMarker[] {
  return (state.structures ?? []).map(({ id, kind, side, position, facing, radius }) => {
    const point = tacticalToWorld(position, location.field);
    const edge = tacticalToWorld([position[0] + radius, position[1]], location.field);
    const diameter = 2 * Math.abs(edge[0] - point[0]);
    const faction = side === "attacker" ? location.attacker : location.defender;
    return { id: `fortification/${id}`, point, kind: "structure", structure: kind, structureWidth: diameter,
      structureDepth: diameter, heading: Math.atan2(facing[0], -facing[1]), faction, color: factionColor(faction) };
  });
}

export function battleSettlementMarkers(settlement?: SettlementPlan, breached = false): BoardMarker[] {
  if (!settlement) return [];
  const { buildings, citadel, cityId, districts, level } = settlement;
  const annotations: BoardMarker[] = [{ id: `${cityId}/citadel`, kind: "landmark", point: citadel.origin, label: `Цитадель · ур. ${level}`,
    color: "#dcb472", annotation: true, prominent: true },
  ...districts.map(({ kind, name, center }): BoardMarker => ({ id: `${cityId}/${kind}`, kind: "landmark", point: center,
    label: name, color: "#a88761", annotation: true }))];
  if (settlement.fortifications?.rank) {
    annotations.push({ id: `${cityId}/perimeter`, kind: "landmark", point: settlement.fortifications.label,
      label: `Стены · ур. ${settlement.fortifications.rank}`, color: "#c6a378", annotation: true });
  }
  const market = settlement.markets?.at(0);
  const stall = !market && buildings.find(({ kind }) => kind === "market");
  if (market) {
    annotations.push({ id: `${cityId}/market`, kind: "landmark", point: market.center,
      label: "Рыночный квартал", color: "#a88761", annotation: true });
  } else if (stall) {
    const [a, , b] = stall.footprint;
    annotations.push({ id: `${cityId}/market`, kind: "landmark", point: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      label: "Рынок", color: "#a88761", annotation: true });
  }
  if (breached) annotations.push({ id: `${cityId}/objective`, kind: "landmark", point: settlement.objective,
    label: "Точка удержания", color: "#F0CB83", radius: COURTYARD_RADIUS / atlas.coordinates.tacticalUnitsPerStep });
  return annotations;
}

function unitList(combat: Combat, location: CombatLocation): UnitView[] {
  if (combat.kind === "land") {
    const settlement = combat.state.spec.settlement;
    const terrain = tacticalSettlementTerrain(location.field, { settlement, cityId: settlement?.cityId, gateOpen: !!location.gate });
    return combat.state.units.filter((unit) => battleUnitVisibleTo(combat.state, unit, location.playerSide, terrain)).map((unit) => ({
      id: unit.id, type: unit.kind,
      label: unit.commander ? "Личная охрана" : unit.kind === "L" ? "Мечники" : unit.kind === "H" ? "Тяж. мечники" : LAND_UNITS[unit.kind].name,
      side: unit.side, point: unit.position, strength: unit.strength, morale: unit.morale,
      canAct: battleUnitCanAct(unit), figures: battleUnitFigureLimit(unit), commander: unit.commander?.name, routed: unit.routed,
      cavalry: landUnitIsCavalry(unit.kind),
      wall: battleUnitWallView(combat.state, unit, terrain),
      path: combat.state.pending.find(({ unitId }) => unitId === unit.id)?.path ?? unit.path,
      moving: unit.destination !== null, heading: Math.atan2(unit.facing[0], -unit.facing[1]),
      cover: unit.ambushReady ? "ambush" : terrain.forestAt?.(unit.position) ? "forest" : undefined,
    }));
  }
  return combat.state.ships.map((ship) => ({
    id: ship.id, type: ship.kind, label: NAVAL_SHIPS[ship.kind].name, side: ship.side,
    point: ship.position, strength: ship.condition, canAct: ship.condition > 0,
    moving: ship.destination !== null, path: ship.path, heading: Math.atan2(ship.facing[0], -ship.facing[1]),
    shipWeight: NAVAL_SHIPS[ship.kind].weight,
    shipTask: { hold: "Стоять", move: "Идти", contest: "Состязаться", circle: "Держать круг" }[ship.order.type],
  }));
}

function recentMoraleNotice(combat: Combat, friendly: UnitView[]) {
  if (combat.kind !== "land" || !combat.state.spec.moraleRules) return;
  const { logs, tick } = combat.state;
  for (let index = logs.length - 1; index >= 0; index--) {
    const event = logs[index];
    if (tick - event.tick > 70) return;
    if (event.type !== "rout" && event.type !== "morale-shock") continue;
    const affected = friendly.find(({ id }) => id === event.unitId);
    if (!affected) continue;
    if (event.type === "rout") return `Отряд «${affected.label}» покидает строй.`;
    return friendly.some(({ id, commander }) => commander && event.sources.includes(id))
      ? "Потеря командира пошатнула строй." : "Потеря соседнего отряда пошатнула строй.";
  }
}

export interface CombatControls {
  playing: boolean;
  speed: 1 | 2;
  pause: () => void;
  tempo: () => void;
  start: () => void;
  withdraw: () => void;
  leave: () => void;
  deploy: (id: string, point: Point) => boolean;
  deployWall: (id: string, stationId: string) => boolean;
  landOrder: (ids: string[], order: BattleOrder) => number;
  constructionQuote: (id: string, structure: Construction, point: Point) => ReturnType<typeof battleConstructionQuote> | undefined;
  navalOrder: (ids: string[], order: NavalOrder) => number;
  message: (value: string, ok?: boolean) => void;
}

const selectionPrefix = "crownmere.combat-selection";

function readSelection(key: string) {
  try {
    const stored = JSON.parse(localStorage.getItem(selectionPrefix) ?? "{}");
    const selection = stored?.key === key ? stored.picked : null;
    return Array.isArray(selection) && selection.every((id) => typeof id === "string")
      ? { picked: selection as string[], grouping: stored.grouping === true }
      : { picked: null, grouping: false };
  } catch {
    return { picked: null, grouping: false };
  }
}

export function CombatView({ combat, location, controls, notice, reducedMotion, highQuality, player, campaignId, tutorialHint }: {
  combat: Combat;
  location: CombatLocation;
  controls: CombatControls;
  notice: string;
  reducedMotion: boolean;
  highQuality: boolean;
  player: number;
  campaignId?: string;
  tutorialHint?: { text: string; dismiss(): void; disable(): void };
}) {
  const selectionKey = `${campaignId ?? "local"}/${combat.state.id}`;
  const [remembered] = useState(() => readSelection(selectionKey));
  const [picked, setPicked] = useState<string[] | null>(remembered.picked);
  const [grouping, setGrouping] = useState(remembered.grouping);
  const [tool, setTool] = useState<OrderTool | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [siegePanel, setSiegePanel] = useState<SiegePanelSelection | null>(null);
  const [targetFocus, setTargetFocus] = useState<Point>();
  const cardGesture = useRef<{ pointer: number; x: number; y: number; ids: Set<string>; moved: boolean } | null>(null);
  const suppressCardClick = useRef(false);
  const units = unitList(combat, location);
  const friendly = units.filter((unit) => unit.side === location.playerSide);
  const living = friendly.filter(({ canAct }) => canAct);
  const selection = picked?.filter((id) => living.some((unit) => unit.id === id)) ?? living.slice(0, 1).map(({ id }) => id);
  const selected = friendly.find((unit) => selection.includes(unit.id));
  const field = location.field;
  const deploying = combat.stage === "deployment";
  const water = combat.kind === "naval";
  const landBattle = combat.kind === "land" ? combat.state : undefined;
  const settlement = landBattle?.spec.settlement;
  const siegeSites = landBattle ? battleSiegeSites(landBattle) : [];
  const ownDefender = location.playerSide === "defender";
  const availableSites = siegeSites.filter(({ kind }) => kind !== "wall" || ownDefender);
  const gateSites = siegeSites.filter((site) => site.kind === "gate");
  const gatesBreached = gateSites.filter(({ strength }) => !strength).length;
  const siegeTitle = ownDefender ? "Оборона крепости" : "Направления штурма";
  const panelSite = siegePanel && (availableSites.find((site) => site.id === siegePanel.id && site.kind === siegePanel.tab)
    ?? availableSites.find(({ kind }) => kind === siegePanel.tab));
  const selectedLandUnits = landBattle?.units.filter(({ id }) => selection.includes(id)) ?? [];
  const siegeAction = panelSite ? siegeActionFor(panelSite, selectedLandUnits, location.playerSide, deploying) : undefined;
  const objectiveName = settlement ? "Цитадель" : "Двор";
  const engineer = deploying ? undefined : landBattle?.units.find((unit) => unit.kind === "ENG" && selection.includes(unit.id));
  const supplies = engineer?.supplies ?? BATTLE_ENGINEER_SUPPLIES;
  const buildTool = tool === "stakes" || tool === "earthwork" ? tool : undefined;
  const buildOrder = engineer && landBattle?.pending.find(({ unitId }) => unitId === engineer.id)?.order;
  const construction = engineer?.construction;
  const canBreach = !deploying && !ownDefender && (gateSites.length ? gatesBreached < gateSites.length : Boolean(landBattle?.gateStrength))
    && (selected?.type === "RAM" || selected?.type === "BAL");
  const duration = water ? 3000 : combat.state.spec.kind === "assault" ? 4800 : 3600;
  const stage = combat.auto ? "Авторасчёт" : deploying ? "Расстановка" : controls.playing ? "Бой" : "Пауза";
  const gateStrength = combat.kind === "land" && location.gate ? combat.state.gateStrength : null;
  const moraleNotice = recentMoraleNotice(combat, friendly);

  useEffect(() => {
    if (!picked) return;
    try { localStorage.setItem(selectionPrefix, JSON.stringify({ key: selectionKey, picked, grouping })); }
    catch { /* Selection can still be used during this session. */ }
  }, [selectionKey, picked, grouping]);

  function choose(id: string) {
    setPicked(grouping ? selection.includes(id) ? selection.filter((value) => value !== id) : [...selection, id] : [id]);
    if (buildTool) setTool(null);
    cue("selected", player, id);
    controls.message("");
  }

  function startCardGesture(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const card = event.target.closest<HTMLButtonElement>("[data-unit-id]");
    const id = card?.dataset.unitId;
    if (!id || card?.disabled) return;
    suppressCardClick.current = false;
    const strip = event.currentTarget;
    if (event.pointerType === "touch" && !grouping && strip.scrollWidth > strip.clientWidth) return;
    cardGesture.current = {
      pointer: event.pointerId, x: event.clientX, y: event.clientY,
      ids: new Set(grouping ? [...selection, id] : [id]), moved: false,
    };
  }

  function extendCardGesture(event: PointerEvent<HTMLDivElement>) {
    const gesture = cardGesture.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    if (!gesture.moved && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 8) return;
    gesture.moved = true;
    suppressCardClick.current = true;
    const card = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>("[data-unit-id]");
    if (card && !card.disabled && card.dataset.unitId) gesture.ids.add(card.dataset.unitId);
    setGrouping(true);
    setPicked([...gesture.ids]);
  }

  function finishCardGesture() {
    cardGesture.current = null;
  }

  function order(value: BattleOrder | NavalOrder, units = selection) {
    const accepted = water ? controls.navalOrder(units, value as NavalOrder)
      : controls.landOrder(units, value as BattleOrder);
    controls.message(accepted ? units.length > 1 ? `Приказ принят · ${accepted}/${units.length}.` : "Приказ принят."
      : "Приказ недоступен. Проверьте цель и путь.", accepted > 0);
    if (accepted) {
      setTool(null);
      tutorialHint?.dismiss();
    }
    return accepted;
  }

  function openSiege(tab?: SiegeTab) {
    if (combat.auto || !availableSites.length) return;
    setTool(null);
    setSiegePanel({ tab: tab ?? (ownDefender && availableSites.some(({ kind }) => kind === "wall") ? "wall" : "gate") });
  }

  function issueSiegeOrder() {
    if (!siegeAction?.enabled || !panelSite) return;
    if ("deployUnitId" in siegeAction) {
      const { deployUnitId } = siegeAction;
      const placed = !!deployUnitId && controls.deployWall(deployUnitId, panelSite.id);
      if (placed) { setPicked([deployUnitId]); setSiegePanel(null); }
      controls.message(placed ? "Лучники заняли пост на стене." : "Этот пост сейчас недоступен.", placed);
    } else if (order(siegeAction.order, siegeAction.unitId ? [siegeAction.unitId] : selection)) {
      setSiegePanel(null);
    }
  }

  function mapSelect({ point, markerId }: BoardSelection) {
    if (combat.auto) return;
    const target = units.find((unit) => unit.id === markerId && unit.canAct);
    const site = markerId && availableSites.find(({ id }) => siegeMarkerId(id) === markerId);
    const tactical = worldToTactical(point, field);
    if (engineer && buildTool) {
      const quote = controls.constructionQuote(engineer.id, buildTool, tactical);
      if (quote?.error) { controls.message(quote.error, false); return; }
      const accepted = controls.landOrder([engineer.id], { type: "build", structure: buildTool, to: tactical });
      controls.message(accepted ? "Позиция отмечена." : "Здесь нельзя поставить заграждение.", accepted > 0);
      if (accepted) setTool(null);
    } else if (deploying && tool === "deploy" && selected) {
      const accepted = controls.deploy(selected.id, tactical);
      controls.message(accepted ? "Расстановка подтверждена." : "Не хватает места или нет прохода к этой точке.", accepted);
      if (accepted) setTool(null);
    } else if (tool === "move") {
      order({ type: "move", to: tactical });
    } else if (tool === "attack" && (site && site.kind === "gate" || markerId === "combat-gate") && !water) {
      if (!site || site.kind === "gate" && site.strength) order({ type: "gate", gateId: site ? site.id : undefined });
      else if (site.kind === "gate") order({ type: "move", to: site.inside });
    } else if (site) {
      setTool(null);
      setSiegePanel({ tab: site.kind, id: site.id });
    } else if (tool === "attack" && target && target.side !== location.playerSide) {
      order({ type: water ? "contest" : "attack", targetId: target.id });
    } else if (target?.side === location.playerSide) {
      choose(target.id);
    } else if (tool === "attack") {
      controls.message(water ? "Укажите вражеское судно." : "Укажите вражеский отряд или ворота.", false);
    }
  }

  function arm(next: OrderTool) {
    setTool(next);
    controls.message(next === "move" ? "Коснитесь точки назначения."
      : next === "deploy" ? "Выберите свободное место на доступной местности."
        : next === "stakes" || next === "earthwork" ? "Коснитесь свободного места рядом с инженерами." : "Выберите цель.");
  }

  const markers: BoardMarker[] = units.filter(({ strength }) => strength > 0).map((unit) => ({
    id: unit.id, kind: water ? "fleet" : "unit", point: tacticalToWorld(unit.point, field), strength: unit.strength,
    side: unit.side === location.playerSide ? "friendly" : "enemy",
    color: factionColor(unit.side === "attacker" ? location.attacker : location.defender),
    faction: unit.side === "attacker" ? location.attacker : location.defender,
    selected: selection.includes(unit.id), unitType: unit.type, moving: unit.moving, heading: unit.heading,
    figures: unit.figures, commander: Boolean(unit.commander), routed: unit.routed, ...unit.wall,
  }));
  if (landBattle) markers.push(...battleStructureMarkers(landBattle, location));
  markers.push(...battleSettlementMarkers(settlement, !!gateSites.length || gateStrength === 0));
  if (landBattle && siegeSites.length) {
    const terrain = tacticalSettlementTerrain(field, { settlement, cityId: settlement?.cityId, gateOpen: true });
    markers.push(...siegeSiteMarkers(siegeSites, field, { showLadders: !ownDefender || siegePanel?.tab === "ladder",
      showWalls: ownDefender && siegePanel?.tab === "wall", selectedId: panelSite ? panelSite.id : undefined, groundElevation: terrain.elevationAt }));
  } else if (location.gate) markers.push({ id: "combat-gate", kind: "gate", point: location.gate.point, label: "Ворота", color: "#F0C777", strength: gateStrength ?? 0 });
  if (water) markers.push({
    id: "combat-circle", kind: "landmark", point: tacticalToWorld(combat.state.spec.meeting, field), label: "Контроль круга", color: "#E6CF9B", radius: 6,
  });
  const planned = selected?.path?.length ? [selected.point, ...selected.path].map((point) => tacticalToWorld(point, field)) : undefined;
  const modeName = water ? "Морской бой" : gateStrength !== null ? "Штурм" : "Полевой бой";
  const courtTicks = combat.kind === "land" ? combat.state.courtyardTicks : 0;

  return <section className={`realm-combat${reducedMotion && !combat.state.result ? " realm-combat-dissolve" : ""}`} aria-label="Поле сражения">
    <div className="realm-combat-board">
      <Board mode="battle" viewKey={`realm/battle/${selectionKey}`} targetFocus={targetFocus}
        bounds={{ minX: field.origin[0], minY: field.origin[1], maxX: field.origin[0] + field.size[0], maxY: field.origin[1] + field.size[1] }}
        markers={markers} settlement={settlement} route={planned} paused={!controls.playing || reducedMotion} showZoomControls onSelect={mapSelect}
        renderProfile={highQuality ? "high" : "basic"} adaptiveQuality
        pickMode={tool === "move" || tool === "deploy" || (buildTool && engineer) ? "point" : tool === "attack" ? "target" : "markers"}
        dragDeployment={deploying && tool === "deploy"}
        onDeploy={deploying && tool === "deploy" && !combat.auto ? ({ markerId, point }) => {
          if (!markerId || !living.some(({ id }) => id === markerId)) return;
          const placed = controls.deploy(markerId, worldToTactical(point, field));
          if (placed) { setPicked([markerId]); setTool(null); }
          controls.message(placed ? "Расстановка подтверждена." : "Не хватает места или нет прохода к этой точке.", placed);
        } : undefined} />
    </div>
    {tutorialHint && <aside className="realm-hint realm-battle-hint">
      <b>Первый колокол</b><p>{tutorialHint.text}</p>
      <Button onClick={tutorialHint.dismiss}>Понятно</Button><Button onClick={tutorialHint.disable}>Без подсказок</Button>
    </aside>}
    <div className="combat-top">
      <div className="combat-objective">
        <b>{location.label}</b><span>{modeName} · {stage}</span>
      </div>
      {water ? <div className="combat-objective"><b>Круг {(Math.max(combat.state.holdTicks.attacker, combat.state.holdTicks.defender) / 20).toFixed(1)} / 20 с</b>
        <span>Вес {combat.state.weight.attacker} : {combat.state.weight.defender}</span>
        {!controls.playing && !deploying && <span>Обмен через {((20 - combat.state.tick % 20) / 20).toFixed(1)} с</span>}</div>
        : gateSites.length ? <button type="button" className="combat-objective siege-overview" aria-label={siegeTitle}
          disabled={combat.auto} aria-expanded={!!siegePanel} onClick={() => siegePanel ? setSiegePanel(null) : openSiege()}>
          <b>{courtTicks ? `${objectiveName} ${Math.floor(courtTicks / 20)}/10 с` : `Проломы ${gatesBreached}/${gateSites.length}`}</b>
          <span className="siege-overview-track" aria-hidden="true">{gateSites.map((gate) => <progress key={gate.id}
            data-breached={!gate.strength || undefined} value={gate.strength} max={gate.capacity} />)}</span>
        </button>
        : gateStrength !== null && <div className="combat-objective"><b>{gateStrength > 0 ? `Ворота ${gateStrength}/100` : `${objectiveName} ${Math.floor(courtTicks / 20)}/10 с`}</b>
          <progress aria-label={gateStrength > 0 ? "Прочность ворот" : settlement ? "Удержание цитадели" : "Удержание двора"}
            value={gateStrength || courtTicks / 2} max={100} /></div>}
      <div className="combat-tools">
        <span className="battle-clock-digits">{remainingTime(duration - combat.state.tick)}</span>
        {deploying ? <Button primary aria-label="Начать бой" onClick={() => { setTool(null); setSiegePanel(null); controls.start(); }}><Icon name="play" /><span>Начать</span></Button> : <>
          {!combat.auto && <Button aria-label="Скорость боя" onClick={controls.tempo}>{controls.speed}×</Button>}
          <Button primary onClick={controls.pause} aria-label={controls.playing ? "Пауза" : "Продолжить"}>
            <Icon name={controls.playing ? "pause" : "play"} /><span>{controls.playing ? "Пауза" : "Дальше"}</span>
          </Button>
        </>}
        {!combat.auto && <Button aria-label="Меню боя" onClick={() => {
          if (controls.playing) controls.pause();
          setConfirm(true);
        }}><Icon name="menu" /></Button>}
      </div>
    </div>
    {siegePanel && panelSite && !combat.auto && <SiegeOrders sites={availableSites} selection={siegePanel} selected={panelSite}
      title={siegeTitle} action={siegeAction} onTab={(tab) => setSiegePanel({ tab })}
      onSelect={(id) => setSiegePanel({ tab: siegePanel.tab, id })} onOrder={issueSiegeOrder} onClose={() => setSiegePanel(null)}
      onFocus={() => setTargetFocus(tacticalToWorld(panelSite.point, field))} />}
    {!combat.auto && <div className="combat-touch">
      {notice && <span className="combat-message" role="status">{notice}</span>}
      {moraleNotice && <span className="combat-message combat-morale-message" role="status">{moraleNotice}</span>}
      {!notice && !moraleNotice && selected?.cover && <span className="combat-message">{selected.cavalry ? "В лесу конница медленнее и слабее."
        : selected.cover === "ambush" ? "Засада готова" : "Удерживайте отряд в лесу для засады."}</span>}
      <div className="combat-order-rail">
        {engineer && <div className="orders combat-engineering" aria-label="Укрепления">
          <div className="combat-construction-state">
            <strong>{`Материалы ${supplies}`}</strong>
            {construction && <span>{BATTLE_CONSTRUCTIONS[construction.kind].name} · {Math.ceil((construction.completeTick - combat.state.tick) * BATTLE_TICK_MS / 1000)} с</span>}
            {!construction && buildOrder?.type === "build" && <span>Приказ на строительство</span>}
          </div>
          {constructionTools.map((kind) => <button key={kind} aria-pressed={tool === kind} className={tool === kind ? "active" : ""}
            disabled={!!construction || buildOrder?.type === "build" || supplies < BATTLE_CONSTRUCTIONS[kind].cost}
            onClick={() => arm(kind)}><Icon name={kind} /> {BATTLE_CONSTRUCTIONS[kind].name}</button>)}
        </div>}
        {canBreach && <div className="orders combat-engineering">
          <button onClick={() => gateSites.length ? openSiege("gate") : order({ type: "gate" })}><Icon name="gate" />
            {gateSites.length ? "Выбрать ворота" : selected.type === "RAM" ? "Таранить ворота" : "Обстрелять ворота"}</button>
        </div>}
        {ownDefender && availableSites.some(({ kind }) => kind === "wall") && selectedLandUnits.some(({ kind }) => landUnitCanUseWall(kind))
          && <div className="orders combat-engineering"><button onClick={() => openSiege("wall")}><Icon name="bow" /> На стену</button></div>}
        <div className="orders combat-orders" aria-label="Приказы">
          <button className={tool === null ? "active camera-command" : "camera-command"} aria-label="Камера" title="Перетащите поле, чтобы двигать камеру"
            onClick={() => { setTool(null); controls.message("Перетащите поле, чтобы двигать камеру."); }}><Icon name="map" /></button>
          {deploying ? <button className={tool === "deploy" ? "active" : ""} onClick={() => arm("deploy")}><Icon name="crosshair" /> Расставить</button> : <>
            <button className={tool === "move" ? "active" : ""} onClick={() => arm("move")}><Icon name="boot" /> Идти</button>
            <button className={tool === "attack" ? "active" : ""} onClick={() => arm("attack")}><Icon name="sword" /> {water ? "Состязаться" : "Атаковать"}</button>
            <button onClick={() => order({ type: water ? "circle" : "hold" })}><Icon name="guard" /> {water ? "Держать круг" : "Держать"}</button>
            {!water && <button onClick={() => order({ type: "back" })}><Icon name="back" /> Назад</button>}
          </>}
          <button aria-pressed={grouping} className={grouping ? "active" : ""} onClick={() => setGrouping(!grouping)}>Группа</button>
        </div>
      </div>
      <div className="unit-cards combat-cards" data-grouping={grouping || undefined} aria-label={water ? "Ваши суда" : "Ваши отряды"}
        onPointerDown={startCardGesture} onPointerMove={extendCardGesture} onPointerUp={finishCardGesture}
        onPointerCancel={finishCardGesture} onPointerLeave={finishCardGesture}>
        {friendly.map((unit) => {
          const figures = unit.figures && unit.figures >= 20 ? Math.ceil(unit.figures * unit.strength / 100) : undefined;
          return <button key={unit.id} data-unit-id={unit.id} className={`unit-card${water ? "" : " combat-card-portrait"}${selection.includes(unit.id) ? " active" : ""}${unit.routed ? " unit-rout" : ""}${unit.commander ? " unit-commander" : ""}`}
            aria-pressed={selection.includes(unit.id)} disabled={!unit.canAct} onClick={() => {
              if (suppressCardClick.current) { suppressCardClick.current = false; return; }
              choose(unit.id);
            }}
            aria-label={`${unit.label}${unit.commander ? ` · ${unit.commander}` : ""} · ${unit.strength}${figures === undefined ? "" : ` · бойцов ${figures} из ${unit.figures}`}${unit.morale === undefined ? ` · вес ${unit.shipWeight} · ${unit.shipTask}` : ` · мораль ${unit.morale}`}${unit.routed ? " · Бежит" : ""}`}
            title={unit.shipTask ? `${unit.shipTask} · вес ${unit.shipWeight}` : unit.commander ?? landUnitRole(unit.type)?.detail}>
            {water ? <Icon name="flag" /> : <UnitPortrait unit={unit} player={player} />}
            {figures !== undefined && <span className="combat-card-figures" aria-hidden="true">{figures}</span>}
            <span className="combat-card-readout"><b>{unit.routed ? "Бежит" : unit.commander ? "Охрана" : landUnitRole(unit.type)?.short ?? unit.label}</b>
              <progress aria-label="Состав" max={100} value={unit.strength} />
              {unit.morale !== undefined && <progress aria-label="Мораль" className="morale" max={100} value={unit.morale} />}
            </span>
          </button>;
        })}
      </div>
      {grouping && <span className="combat-selection" role="status">Выбрано: {selection.length}</span>}
    </div>}
    {confirm && <Dialog title="Пауза" onClose={() => setConfirm(false)}>
      <p><Crest id={location.attacker} /> {factionName(location.attacker)} <span> — </span> <Crest id={location.defender} /> {factionName(location.defender)}</p>
      <div className="action-stack">
        <Button primary onClick={() => setConfirm(false)}>Остаться на поле</Button>
        <Button onClick={controls.leave}>Сохранить бой и выйти в меню</Button>
        <Button onClick={() => { setConfirm(false); controls.withdraw(); }}>Уступить поле и отступить</Button>
      </div>
    </Dialog>}
  </section>;
}
