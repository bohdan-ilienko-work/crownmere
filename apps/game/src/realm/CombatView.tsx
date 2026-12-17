import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import {
  battleUnitCanAct, battleUnitFigureLimit, battleUnitVisibleTo, BATTLE_TICK_MS, LAND_UNITS, NAVAL_SHIPS, tacticalToWorld,
  terrainBlocksSight, worldForestAt, worldToTactical,
} from "@crownmere/simulation";
import type {
  BattleOrder, BattleSide, BattleState, BattleWindow, NavalBattleState, NavalOrder, Point,
} from "@crownmere/simulation";
import { Icon, unitIcon } from "../icons";
import { Board } from "../view/Board";
import type { BoardMarker, BoardSelection } from "../view/Board";
import { Button, Crest, Dialog, factionColor, factionName } from "./ui";
import { cue } from "./audio";

export type Combat =
  | { kind: "land"; state: BattleState; stage: "deployment" | "active"; auto: boolean }
  | { kind: "naval"; state: NavalBattleState; stage: "deployment" | "active"; auto: boolean };

type OrderTool = "move" | "attack" | "deploy";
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
};

export interface CombatLocation {
  field: BattleWindow;
  label: string;
  attacker: number | null;
  defender: number | null;
  playerSide: BattleSide;
  gate?: { point: Point };
}

export function remainingTime(tick: number) {
  const seconds = Math.max(0, Math.ceil(tick * BATTLE_TICK_MS / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function unitList(combat: Combat, location: CombatLocation): UnitView[] {
  if (combat.kind === "land") {
    const world = (point: Point) => tacticalToWorld(point, location.field);
    const terrain = {
      costAt: () => 1,
      forestAt: (point: Point) => worldForestAt(world(point)),
      blocksSight: (from: Point, to: Point) => terrainBlocksSight(world(from), world(to)),
    };
    return combat.state.units.filter((unit) => battleUnitVisibleTo(combat.state, unit, location.playerSide, terrain)).map((unit) => ({
      id: unit.id, type: unit.kind,
      label: unit.commander ? "Личная охрана" : unit.kind === "L" ? "Мечники" : unit.kind === "H" ? "Тяж. мечники" : LAND_UNITS[unit.kind].name,
      side: unit.side, point: unit.position, strength: unit.strength, morale: unit.morale,
      canAct: battleUnitCanAct(unit), figures: battleUnitFigureLimit(unit), commander: unit.commander?.name, routed: unit.routed,
      path: combat.state.pending.find(({ unitId }) => unitId === unit.id)?.path ?? unit.path,
      moving: unit.destination !== null, heading: Math.atan2(unit.facing[0], -unit.facing[1]),
      cover: unit.ambushReady ? "ambush" : terrain.forestAt(unit.position) ? "forest" : undefined,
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
  landOrder: (ids: string[], order: BattleOrder) => number;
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
    cue("selected", player, id);
    controls.message("");
  }

  function startCardGesture(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const card = event.target.closest<HTMLButtonElement>("[data-unit-id]");
    const id = card?.dataset.unitId;
    if (!id || card?.disabled) return;
    suppressCardClick.current = false;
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

  function order(value: BattleOrder | NavalOrder) {
    const accepted = water ? controls.navalOrder(selection, value as NavalOrder)
      : controls.landOrder(selection, value as BattleOrder);
    controls.message(accepted ? selection.length > 1 ? `Приказ принят · ${accepted}/${selection.length}.` : "Приказ принят."
      : "Приказ недоступен. Проверьте цель и путь.", accepted > 0);
    if (accepted) {
      setTool(null);
      tutorialHint?.dismiss();
    }
  }

  function mapSelect({ point, markerId }: BoardSelection) {
    if (combat.auto) return;
    const target = units.find((unit) => unit.id === markerId && unit.canAct);
    const tactical = worldToTactical(point, field);
    if (deploying && tool === "deploy" && selected) {
      const accepted = controls.deploy(selected.id, tactical);
      controls.message(accepted ? "Расстановка подтверждена." : "Не хватает места или нет прохода к этой точке.", accepted);
      if (accepted) setTool(null);
    } else if (tool === "move") {
      order({ type: "move", to: tactical });
    } else if (tool === "attack" && markerId === "combat-gate" && !water) {
      order({ type: "gate" });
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
      : next === "deploy" ? "Выберите свободное место на доступной местности." : "Выберите цель.");
  }

  const markers: BoardMarker[] = units.filter(({ strength }) => strength > 0).map((unit) => ({
    id: unit.id, kind: water ? "fleet" : "unit", point: tacticalToWorld(unit.point, field), strength: unit.strength,
    side: unit.side === location.playerSide ? "friendly" : "enemy",
    color: factionColor(unit.side === "attacker" ? location.attacker : location.defender),
    faction: unit.side === "attacker" ? location.attacker : location.defender,
    selected: selection.includes(unit.id), unitType: unit.type, moving: unit.moving, heading: unit.heading,
    figures: unit.figures, commander: Boolean(unit.commander), routed: unit.routed,
  }));
  if (location.gate) markers.push({ id: "combat-gate", kind: "gate", point: location.gate.point, label: "Ворота", color: "#F0C777", strength: gateStrength ?? 0 });
  if (water) markers.push({
    id: "combat-circle", kind: "landmark", point: tacticalToWorld(combat.state.spec.meeting, field), label: "Контроль круга", color: "#E6CF9B", radius: 6,
  });
  const planned = selected?.path?.length ? [selected.point, ...selected.path].map((point) => tacticalToWorld(point, field)) : undefined;
  const modeName = water ? "Морской бой" : gateStrength !== null ? "Штурм" : "Полевой бой";
  const courtTicks = combat.kind === "land" ? combat.state.courtyardTicks : 0;

  return <section className={`realm-combat${reducedMotion && !combat.state.result ? " realm-combat-dissolve" : ""}`} aria-label="Поле сражения">
    <div className="realm-combat-board">
      <Board mode="battle" viewKey={`realm/battle/${combat.state.id}`} bounds={{ minX: field.origin[0], minY: field.origin[1], maxX: field.origin[0] + field.size[0], maxY: field.origin[1] + field.size[1] }}
        markers={markers} route={planned} paused={!controls.playing || reducedMotion} showZoomControls onSelect={mapSelect}
        renderProfile={highQuality ? "high" : "basic"} adaptiveQuality
        pickMode={tool === "move" || tool === "deploy" ? "point" : tool === "attack" ? "target" : "markers"}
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
        : gateStrength !== null && <div className="combat-objective"><b>{gateStrength > 0 ? `Ворота ${gateStrength}/100` : `Двор ${Math.floor(courtTicks / 20)}/10 с`}</b>
          <progress aria-label={gateStrength > 0 ? "Прочность ворот" : "Удержание двора"} value={gateStrength || courtTicks / 2} max={100} /></div>}
      <div className="combat-tools">
        <span className="battle-clock-digits">{remainingTime(duration - combat.state.tick)}</span>
        {deploying ? <Button primary aria-label="Начать бой" onClick={() => { setTool(null); controls.start(); }}><Icon name="play" /><span>Начать</span></Button> : <>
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
    {!combat.auto && <div className="combat-touch">
      {notice && <span className="combat-message" role="status">{notice}</span>}
      {moraleNotice && <span className="combat-message combat-morale-message" role="status">{moraleNotice}</span>}
      {!notice && !moraleNotice && selected?.cover && <span className="combat-message">{selected.type === "R" ? "В лесу конница медленнее и слабее."
        : selected.cover === "ambush" ? "Засада готова" : "Удерживайте отряд в лесу для засады."}</span>}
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
      <div className="unit-cards combat-cards" aria-label={water ? "Ваши суда" : "Ваши отряды"}
        onPointerDown={startCardGesture} onPointerMove={extendCardGesture} onPointerUp={finishCardGesture}
        onPointerCancel={finishCardGesture} onPointerLeave={finishCardGesture}>
        {friendly.map((unit) => <button key={unit.id} data-unit-id={unit.id} className={`unit-card${selection.includes(unit.id) ? " active" : ""}${unit.routed ? " unit-rout" : ""}${unit.commander ? " unit-commander" : ""}`}
          aria-pressed={selection.includes(unit.id)} disabled={!unit.canAct} onClick={() => {
            if (suppressCardClick.current) { suppressCardClick.current = false; return; }
            choose(unit.id);
          }}
          aria-label={`${unit.label}${unit.commander ? ` · ${unit.commander}` : ""} · ${unit.strength}${unit.morale === undefined ? ` · вес ${unit.shipWeight} · ${unit.shipTask}` : ` · мораль ${unit.morale}`}${unit.routed ? " · Бежит" : ""}`}
          title={unit.shipTask ? `${unit.shipTask} · вес ${unit.shipWeight}` : unit.commander}>
          <Icon name={water || unit.commander ? "flag" : unitIcon(unit.type)} /><span><b>{unit.routed ? "Бежит" : unit.commander ? "Охрана" : unit.label}</b>
          <progress aria-label="Состав" max={100} value={unit.strength} />
          {unit.morale !== undefined && <progress aria-label="Мораль" className="morale" max={100} value={unit.morale} />}</span>
        </button>)}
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
