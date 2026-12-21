import { useEffect, useMemo, useRef, useState } from "react";
import {
  atlas, availableSkills, BATTLE_TICK_MS, calculateTrade, cityDevelopment, cityGateCapacity, cityProduction, commodityNames,
  diplomaticStatus, forecastRealmIncome, forecastRealmTrade, heroForGroup, imperialCapitalId, LAND_UNITS,
  NAVAL_SHIPS, nextRealmOpener, planRealmFleet, planRealmMarch, planRealmUnitMarch, realmCityYield, realmDiplomacyActor,
  planRealmAgentMarch, REALM_AGENT_RULES, realmAgentList, realmArmyLoyalty, realmCityLoyalty,
  realmFleetCargo, realmFleetTransportCapacity, realmFleetTransportLoad, realmPorts,
  provinceCommodities, provinceSpecialty, provinceStock, realmCitiesIntel, realmSightAreas, realmVisibleLog,
  realmVictoryProvinces, realmVictoryRounds, tacticalToWorld, willowBridge, willowFord, worldIslands, worldTerrainVersion,
} from "@crownmere/simulation";
import type { BattleReinforcement, Point, RealmAction, RealmAgent, RealmState } from "@crownmere/simulation";
import toadWarlord from "../assets/toad-warlord.webp";
import { Icon } from "../icons";
import { UnitPortrait } from "./UnitPortrait";
import { BATTLE_APPROACH_MS, Board } from "../view/Board";
import type { BoardMarker, BoardSelection, CampaignCityProfile } from "../view/Board";
import { battleFaction, CombatView, friendlyBattleWaves, remainingTime } from "./CombatView";
import type { Combat, CombatLocation } from "./CombatView";
import { Commander, Council, IncomingCouncil } from "./Council";
import { ForeignRelations } from "./ForeignRelations";
import { Dynasty } from "./Dynasty";
import { CityServices, Deficit, GroupRoster } from "./Services";
import type { Group } from "./Services";
import { Forces } from "./Forces";
import { Button, Crest, Dialog, factionColor, factionName, GulkaPortrait, Preferences, provinceName } from "./ui";
import type { Settings } from "./settings";
import type { RealmSession } from "./useRealm";
import { BattleReplay } from "./Replay";
import { CargoTransfers, FleetPorts, TransportOrders } from "./Transport";
import { IntelCrest, intelOwnerName, intelSourceName } from "./Intel";
import { AgentsPanel, agentSigns, agentStatus, agentSupport } from "./Agents";
import { cue } from "./audio";
import "./campaign-hud.css";
import "./campaign-context.css";

type Focus = { kind: "city" | "friendly" | "enemy" | "bridge" | "ford" | "agent"; id: string };
type Overlay =
  | { kind: "menu" | "settings" | "ledger" | "journal" | "victory" | "turn" | "help" | "cities" | "dynasty" }
  | { kind: "forces"; type: Group["type"] }
  | { kind: "fleet-ports"; fleetId: string }
  | { kind: "fleet-cargo"; fleetId: string }
  | { kind: "embark"; portId: string; armyId: string }
  | { kind: "disembark"; portId: string; fleetId: string }
  | { kind: "agents"; agentId?: string; targetId?: string; armyId?: string }
  | { kind: "council"; id?: number }
  | { kind: "service" | "hero" | "roster"; id: string };
type Preview = { point: Point; title: string; group: Group; unitId?: string };
type AgentRoute = { id: string; target?: { point: Point; label: string } };
const numbers = new Intl.NumberFormat("ru", { maximumFractionDigits: 1 });
const fmt = (value: number) => numbers.format(value);
const cityLabel = { capital: "Столица-порт", settlement: "Слобода", marketTown: "Торг", hamlet: "Хутор" };
const battleReasons: Record<string, string> = {
  "attacker-routed": "Наступающие потеряли боеспособность", "defender-routed": "Защитники потеряли боеспособность",
  courtyard: "Двор удержан 10 секунд", timeout: "Истекло время боя", withdrawal: "Сторона отступила",
  "mutual-destruction": "Оба флота потеряли все суда", destroyed: "Противник потерял все суда", circle: "Круг удержан 20 секунд",
};
const pointDistance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const compass = ["Север", "Северо-восток", "Восток", "Юго-восток", "Юг", "Юго-запад", "Запад", "Северо-запад"];

function retreatHeading(from: Point, to: Point) {
  const angle = (Math.round(Math.atan2(to[0] - from[0], from[1] - to[1]) * 180 / Math.PI) + 360) % 360;
  return `${compass[Math.round(angle / 45) % compass.length]} · ${angle}°`;
}

function locationFor(encounter: NonNullable<RealmState["pending"]>, player: number): CombatLocation {
  const reliefSide = encounter.kind === "land" ? encounter.playerReliefSide : undefined;
  const playerSide: CombatLocation["playerSide"] = reliefSide ?? (encounter.attackerFaction === player ? "attacker" : "defender");
  const view = {
    attacker: encounter.attackerFaction,
    defender: encounter.defenderFaction,
    playerSide,
    playerFaction: player,
    reliefOnly: Boolean(reliefSide),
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
  const units = combat.kind === "land" ? [
    ...combat.state.spec.units.map((unit) => ({ unit, reserve: "", faction: unit.faction ?? battleFaction(unit.side, location), allied: !!unit.allied })),
    ...(combat.state.spec.reinforcements ?? []).flatMap((wave) => wave.units
      .filter(({ id }) => Object.hasOwn(remaining, id)).map((unit) => ({ unit, reserve: wave.name + " · ",
        faction: unit.faction ?? wave.faction ?? battleFaction(unit.side, location), allied: !!(unit.allied ?? wave.allied) }))),
  ].map(({ unit, reserve, faction, allied }) => ({
    id: unit.id, name: reserve + (unit.commander ? `Охрана · ${unit.commander.name}` : LAND_UNITS[unit.kind].name),
    side: unit.side, before: unit.strength, faction, allied,
  })) : combat.state.spec.ships.map((ship) => ({
    id: ship.id, name: NAVAL_SHIPS[ship.kind].name, side: ship.side, before: ship.condition,
    faction: battleFaction(ship.side, location), allied: false,
  }));
  const title = result.winner === null ? "Обе стороны потеряли флот" : location.reliefOnly
    ? won ? "Союзник победил" : "Союзник уступил поле" : won ? "Победа" : "Поле осталось за противником";
  return {
    won, title,
    reason: result.reason === "courtyard" && combat.kind === "land" && combat.state.spec.settlement
      ? "Цитадель удержана 10 секунд" : battleReasons[result.reason] ?? result.reason,
    elapsed: remainingTime(result.tick),
    units: units.map((unit) => ({ ...unit, remaining: remaining[unit.id] ?? 0 })),
  };
}

function resultFactionHeading(faction: number | null, allied: boolean, side: CombatLocation["playerSide"], location: CombatLocation) {
  if (!allied) return factionName(faction);
  if (location.reliefOnly && location.playerFaction === faction) return `${factionName(faction)} · Ваше подкрепление · ИИ`;
  return `${factionName(faction)} · ${side === location.playerSide ? "Союзники" : "Союзники противника"} · ИИ`;
}

function ReliefBriefingRow({ wave, location, from }: { wave: BattleReinforcement; location: CombatLocation; from: Point }) {
  const faction = wave.faction ?? battleFaction(wave.side, location);
  const names = new Map<string, number>();
  for (const unit of wave.units) {
    const name = unit.commander ? "Личная охрана" : LAND_UNITS[unit.kind].name;
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  return <div className="combat-relief-row" data-allied={wave.allied || undefined}>
    {wave.allied ? <Crest id={faction} /> : <Icon name="flag" />}
    <span><b>{wave.name}{wave.allied ? ` · ${factionName(faction)} · ИИ` : ""}</b>
      <small>{[...names].map(([name, count]) => `${name} ×${count}`).join(" · ")}</small>
      <small>{retreatHeading(from, tacticalToWorld(wave.units[0].position, location.field))}</small>
    </span><b>через {Math.ceil(wave.arrivalTick * BATTLE_TICK_MS / 1000)} с</b>
  </div>;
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
  const [contextOpen, setContextOpen] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [unitOrder, setUnitOrder] = useState<{ armyId: string; unitId: string } | null>(null);
  const [dispatched, setDispatched] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [agentRoute, setAgentRoute] = useState<AgentRoute | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const forcesTrigger = useRef<HTMLButtonElement | null>(null);
  const [citySearch, setCitySearch] = useState("");
  const [overview, setOverview] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [showOwnership, setShowOwnership] = useState(false);
  const [viewCenter, setCenter] = useState<Point>(home.gate);
  const [cameraKey, setCameraKey] = useState(0);
  const [replayOpen, setReplayOpen] = useState(false);
  const [hint, setHint] = useState<keyof typeof tutorialHints | null>(null);
  const [incomeView, setIncomeView] = useState<"forecast" | "previous">("forecast");
  const [retreatChoice, setRetreatChoice] = useState<{ battle: string; index: number } | null>(null);
  const [approachingBattle, setApproachingBattle] = useState(false);
  const approachTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(approachTimer.current), []);

  const cities = realm.cities.filter(({ owner }) => owner === realm.player);
  const canAct = realm.turn === realm.player && realm.phase === "orders";
  const visibility = realm.seen[realm.player] ?? [];
  const cityIntel = useMemo(() => realmCitiesIntel(realm, realm.player), [realm]);
  const cityProfiles = useMemo(() => realm.cities.flatMap((city): CampaignCityProfile[] => {
    const intel = cityIntel[city.id];
    if (intel?.status !== "live" || !intel.details) return [];
    const { level, districts, portLevel, marketLevel, uniqueLevel } = cityDevelopment(city);
    return [{ id: city.id, level, districts, portLevel, marketLevel, uniqueLevel }];
  }), [realm.cities, cityIntel]);
  const fog = useMemo(() => realmSightAreas(realm, realm.player), [realm]);
  const agents = useMemo(() => realmAgentList(realm, realm.player), [realm]);
  const focusedAgent = focus.kind === "agent" ? agents.find(({ id }) => id === focus.id) : undefined;
  const agentPlan = useMemo(() => agentRoute?.target && canAct
    ? planRealmAgentMarch(realm, agentRoute.id, agentRoute.target.point) : undefined, [agentRoute, canAct, realm]);
  const lastVisiblePositions = useRef(new Map<string, Point>());
  const groupList = useMemo<Group[]>(() => [
    ...realm.armies.map((army) => ({ ...army, type: "army" as const })),
    ...realm.fleets.map((fleet) => ({ ...fleet, type: "fleet" as const })),
  ], [realm.armies, realm.fleets]);
  const activeGroups = useMemo(() => groupList.filter((group) => !group.held && (group.type !== "army" || !group.embarkedOn)), [groupList]);
  const selected = activeGroups.find(({ id, faction }) => id === selectedId && faction === realm.player);
  const armies = groupList.filter(({ type, faction }) => type === "army" && faction === realm.player);
  const fleets = groupList.filter(({ type, faction }) => type === "fleet" && faction === realm.player);
  const ownArmy = armies.find((group) => activeGroups.includes(group));
  const ownFleet = fleets.find(({ held }) => !held);
  const visibleGroups = useMemo(() => {
    const observed = new Set(visibility.filter(({ visible }) => visible).map(({ id }) => id));
    return activeGroups.filter(({ id, faction }) => faction === realm.player || observed.has(id));
  }, [activeGroups, realm.player, visibility]);
  const focusedGroup = visibleGroups.find(({ id }) => id === focus.id && (focus.kind === "friendly" || focus.kind === "enemy"));
  const armyAgents = focusedGroup?.type === "army" && focusedGroup.faction === realm.player
    ? agents.filter(({ armyId }) => armyId === focusedGroup.id) : [];
  const city = realm.cities.find(({ id }) => id === focus.id && focus.kind === "city");
  const province = city && atlas.provinces.find(({ id }) => id === city.id);
  const intel = city ? cityIntel[city.id] : undefined;
  const cityDetails = intel?.status === "live" ? intel.details : undefined;
  const diplomaticOwner = intel?.status === "live" ? intel.owner : undefined;
  const development = city && cityDetails ? cityDevelopment(city) : undefined;
  const production = city && cityDetails ? cityProduction(city) : undefined;
  const specialty = city && provinceSpecialty(city.id);
  const hostile = diplomaticOwner !== undefined && diplomaticOwner !== realm.player
    && (diplomaticOwner === null || diplomaticStatus(realm.diplomacy, realm.player, diplomaticOwner) === "war");
  const victor = realm.factions.find(({ id }) => id === realm.winner);
  const palaceIntel = cityIntel[imperialCapitalId];
  const previewPlan = useMemo(() => {
    if (!preview || !selected || selected.id !== preview.group.id || !canAct) return null;
    if (selected.type === "fleet") return planRealmFleet(realm, selected.id, preview.point);
    return preview.unitId ? planRealmUnitMarch(realm, selected.id, preview.unitId, preview.point) : planRealmMarch(realm, selected.id, preview.point);
  }, [canAct, preview, realm, selected]);
  const marchTrails = useMemo(() => new Map(visibleGroups.map((group) => {
    const previous = lastVisiblePositions.current.get(group.id);
    const path = group.faction === realm.player ? group.marchPath : undefined;
    const start = previous ?? (group.faction === realm.player ? path?.[0] : undefined);
    const moved = start && pointDistance(start, group.position) > 0.1;
    const matchesPath = moved && path?.length && pointDistance(path[0], start) < 1;
    return [group.id, moved ? { previousPoint: start, movementPath: matchesPath ? path : undefined } : {}] as const;
  })), [visibleGroups, realm.player]);

  useEffect(() => {
    lastVisiblePositions.current = new Map(visibleGroups.map(({ id, position }) => [id, position]));
  }, [visibleGroups]);

  useEffect(() => {
    if (!dispatched) return;
    const army = realm.armies.find(({ units }) => units.length === 1 && units[0].id === dispatched);
    if (army) {
      setSelectedId(army.id);
      setFocus({ kind: "friendly", id: army.id });
      setContextOpen(true);
    }
    setDispatched(null);
  }, [dispatched, realm.armies]);

  const showingPort = !!city && !!province?.dock;
  const displayTrade = useMemo(() => {
    if (!city || !province?.dock || city.owner !== realm.player) return null;
    const ports = realmPorts(realm, realm.player);
    const atWar = (a: number, b: number) => diplomaticStatus(realm.diplomacy, a, b) === "war";
    const voyage = forecastRealmTrade(realm, city.owner, realm.player).voyages.find(({ portId }) => portId === city.id);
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
  const retreatIndex = match && retreatChoice?.battle === match.id ? retreatChoice.index : 0;
  const readyHero = canAct ? realm.heroes.heroes.find((hero) =>
    hero.factionId === realm.player && availableSkills(hero) > 0
    && activeGroups.some(({ id }) => id === hero.groupId)) : undefined;

  function setTutorial(value: keyof typeof tutorialHints) {
    if (tutorialActive && !session.snapshot?.tutorialMarks.includes(value)) setHint(value);
  }

  function closeHint() {
    if (hint) session.markHint(hint);
    setHint(null);
  }

  function selectGroup(group: Group) {
    setAgentRoute(null);
    setFocus({ kind: group.faction === realm.player ? "friendly" : "enemy", id: group.id });
    setContextOpen(true);
    setPreview(null);
    if (group.faction === realm.player) {
      setSelectedId(group.id);
      setUnitOrder(null);
      cue("selected", realm.player, group.id);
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

  function toggleForces(type: Group["type"], trigger: HTMLButtonElement | null) {
    forcesTrigger.current = trigger;
    setOverlay((current) => current?.kind === "forces" && current.type === type ? null : { kind: "forces", type });
  }

  function closeForces(restoreFocus: boolean) {
    setOverlay(null);
    if (restoreFocus) forcesTrigger.current?.focus({ preventScroll: true });
  }

  function plan(group: Group, point: Point, label: string) {
    if (!canAct || group.faction !== realm.player) return;
    if (group.movement <= 0) {
      session.message("У группы нет очков пути. Завершите ход.", false);
      return;
    }
    setOverlay((current) => current?.kind === "forces" ? null : current);
    setSelectedId(group.id);
    setPreview({ point, title: label, group, unitId: unitOrder?.armyId === group.id ? unitOrder.unitId : undefined });
    session.message("");
  }

  function planAgent(agent: RealmAgent, target?: { point: Point; label: string }) {
    setPreview(null);
    setUnitOrder(null);
    setSelectedId(null);
    setOverlay(null);
    setFocus({ kind: "agent", id: agent.id });
    setContextOpen(true);
    setAgentRoute({ id: agent.id, target });
    if (!target) recenter(agent.position);
    else if (pointDistance(agent.position, target.point) > 160) { setOverview(true); setCameraKey((key) => key + 1); }
    session.message("");
  }

  function pickMap({ point, markerId }: BoardSelection) {
    if (agentRoute) {
      const target = atlas.provinces.find(({ id }) => id === markerId);
      setAgentRoute({ ...agentRoute, target: { point: target?.gate ?? point, label: target?.name ?? "Точка на карте" } });
      return;
    }
    const agent = agents.find(({ id }) => id === markerId);
    if (agent) {
      setFocus({ kind: "agent", id: agent.id });
      setContextOpen(true);
      setPreview(null);
      setSelectedId(null);
      setUnitOrder(null);
      return;
    }
    if (unitOrder && selected?.type === "army") {
      plan(selected, point, "Точка на суше");
      return;
    }
    const group = visibleGroups.find(({ id }) => id === markerId);
    if (group) { selectGroup(group); return; }
    const nextCity = realm.cities.find(({ id }) => id === markerId);
    if (nextCity) {
      setFocus({ kind: "city", id: nextCity.id });
      setContextOpen(true);
      setPreview(null);
      if (nextCity.id === home.id) setTutorial("port");
      session.message("");
      return;
    }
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

  function transport(action: Extract<RealmAction, { type: "embark" | "disembark" | "transfer-cargo" }>) {
    if (!session.send(action)) return;
    const id = action.type === "embark" ? action.fleetId : action.type === "transfer-cargo" ? action.toFleetId : action.armyId;
    setSelectedId(id);
    setFocus({ kind: "friendly", id });
    setContextOpen(true);
    setPreview(null);
    setOverlay(null);
  }

  function openBattle(choice: "manual" | "auto") {
    if (approachTimer.current !== undefined) return;
    if (choice === "manual") closeHint();
    if (settings.reducedMotion) {
      session.send({ type: "answer-battle", choice });
      return;
    }
    setApproachingBattle(true);
    approachTimer.current = window.setTimeout(() => {
      approachTimer.current = undefined;
      setApproachingBattle(false);
      if (document.visibilityState === "visible") session.send({ type: "answer-battle", choice });
    }, BATTLE_APPROACH_MS);
  }

  function confirmMarch() {
    if (!preview || !previewPlan) return;
    const group = preview.group;
    const action: RealmAction = group.type === "fleet" ? { type: "fleet-march", fleetId: group.id, target: preview.point }
      : preview.unitId ? { type: "march-unit", armyId: group.id, unitId: preview.unitId, target: preview.point }
        : { type: "march", armyId: group.id, target: preview.point };
    if (!session.send(action)) return;
    setPreview(null);
    if (preview.unitId) {
      setDispatched(preview.unitId);
      setUnitOrder(null);
    }
    if (group.type === "army") closeHint();
  }

  const cityMarkers: BoardMarker[] = atlas.provinces.map((entry) => {
    const report = cityIntel[entry.id];
    const owner = report?.owner;
    return {
      id: entry.id, point: entry.gate, label: report?.status === "live" && report.details?.sieged ? `${entry.name} · осада` : entry.name,
      kind: "city", color: owner === undefined ? "#879F95" : factionColor(owner), faction: owner, imperial: entry.id === imperialCapitalId,
      selected: focus.id === entry.id, intel: report?.status === "live" ? undefined : report?.status ?? "unknown",
      prominent: Boolean(entry.dock) || worldIslands.some(({ id }) => id === entry.landmassId),
    };
  });
  const groupMarkers: BoardMarker[] = visibleGroups
    .map((group) => ({
      id: group.id, point: group.position, label: heroForGroup(realm.heroes, group.id)?.name ?? (group.type === "army" ? "Армия" : "Флот"),
      kind: group.type, color: factionColor(group.faction), faction: group.faction, selected: group.id === selectedId,
      count: group.type === "army" ? group.units.length : group.ships.length, ...marchTrails.get(group.id),
    }));
  const records = visibility.filter((entry) => !entry.visible && entry.kind !== "garrison");
  const markers: BoardMarker[] = [...cityMarkers, ...groupMarkers,
    ...agents.filter(({ armyId, transit, detainedBy }) => !armyId && !transit && detainedBy === undefined)
      .map((agent): BoardMarker => ({ id: agent.id, point: agent.position, kind: "agent", sign: agentSigns[agent.kind],
        label: REALM_AGENT_RULES[agent.kind].name, color: agent.faction === realm.player ? "#D5B8FF" : factionColor(agent.faction),
        selected: focusedAgent?.id === agent.id })),
    ...records.map((record): BoardMarker => ({ id: `echo-${record.id}`, point: record.position, label: `След · раунд ${record.round}`, kind: "landmark", color: "#AEB5A4" })),
    { id: "willow-bridge", point: willowBridge, label: "Ивовый мост", kind: "landmark", color: "#E2C283" },
    { id: "willow-ford", point: willowFord, label: "Брод", kind: "landmark", color: "#8DBCB2" },
  ];

  const activeOverlay = match || realmDiplomacyActor(realm) === realm.player
    ? null : overlay;
  const detailsTitle = province?.name ?? (focusedAgent ? REALM_AGENT_RULES[focusedAgent.kind].name : undefined)
    ?? (focusedGroup ? heroForGroup(realm.heroes, focusedGroup.id)?.name : undefined)
    ?? (focus.kind === "bridge" ? "Ивовый мост" : focus.kind === "ford" ? "Брод" : "Коронный плёс");
  const lastSaved = session.save.time ? new Date(session.save.time).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" }) : "";
  const saveLabel = session.save.error ? (lastSaved ? `Сохранено в ${lastSaved}` : "Ошибка сохранения") : session.save.time ? "Сохранено" : "Сохранение…";

  const treasury = activeOverlay?.kind === "ledger"
    ? incomeView === "previous" ? player.ledger : forecastRealmIncome(realm, realm.player) : null;
  const focusedHero = activeOverlay?.kind === "hero" ? realm.heroes.heroes.find(({ id }) => id === activeOverlay.id) : undefined;
  const serviceCity = activeOverlay?.kind === "service" ? realm.cities.find(({ id }) => id === activeOverlay.id) : undefined;
  const roster = activeOverlay?.kind === "roster" ? groupList.find(({ id }) => id === activeOverlay.id) : undefined;
  const portFleet = activeOverlay?.kind === "fleet-ports" || activeOverlay?.kind === "fleet-cargo"
    ? realm.fleets.find(({ id, held }) => id === activeOverlay.fleetId && !held) : undefined;
  const selectedCargo = selected?.type === "fleet" ? realmFleetCargo(realm, selected.id) : [];
  const queued = realm.queue.slice(realm.queue.indexOf(realm.turn));

  if (combat && location && match) {
    const usedTutorialReplay = realm.tutorial && !session.snapshot?.tutorialMarks.includes("battle-accepted");
    return <>
      <CombatView key={`${combat.state.id}-${Boolean(combat.state.result)}`} combat={combat} location={location} controls={session.controls}
        notice={session.notice} reducedMotion={settings.reducedMotion} highQuality={settings.highQuality} player={realm.player}
        campaignId={session.snapshot?.campaignId}
        tutorialHint={tutorialActive && !session.snapshot?.tutorialMarks.includes("battle") && !combat.auto && !combatOutcome ? {
          text: tutorialHints.battle,
          dismiss: () => session.markHint("battle"),
          disable: session.disableHints,
        } : undefined} />
      {combatOutcome && <Dialog title={combatOutcome.title} blocked wide>
        <p>{combatOutcome.reason} · {combatOutcome.elapsed}</p>
        <div className="outcome-columns">{(["attacker", "defender"] as const).map((side) => {
          const leader = battleFaction(side, location);
          const byFaction = new Map<number | null, typeof combatOutcome.units>([[leader, []]]);
          for (const unit of combatOutcome.units) {
            if (unit.side !== side) continue;
            const existing = byFaction.get(unit.faction);
            if (existing) existing.push(unit);
            else byFaction.set(unit.faction, [unit]);
          }
          return <section key={side} aria-label={side === "attacker" ? "Нападающие" : "Защитники"}>
            {[...byFaction].map(([faction, units]) => <div key={faction ?? "neutral"} className="combat-outcome-faction">
              <h3><Crest id={faction} /> {resultFactionHeading(faction, units.some(({ allied }) => allied), side, location)}</h3>
              <dl className="realm-data">{units.map((unit) => <div key={unit.id}><dt>{unit.name}</dt><dd>{unit.before} → {unit.remaining}</dd></div>)}</dl>
            </div>)}
          </section>;
        })}</div>
        <div className="action-stack">
          <Button primary onClick={() => { session.finish(); if (usedTutorialReplay) session.markHint("battle-accepted"); }}>Принять итог</Button>
          {usedTutorialReplay && <Button onClick={session.repeat}>Повторить с расстановки</Button>}
          {match.kind === "naval" && combatOutcome.won && match.portId && match.attackerFaction === realm.player
            && <Button onClick={() => session.finish(true)}>Остаться у причала и перекрыть рейс</Button>}
        </div>
      </Dialog>}
    </>;
  }

  const approach = approachingBattle && location ? {
    point: [location.field.origin[0] + location.field.size[0] / 2, location.field.origin[1] + location.field.size[1] / 2] as Point,
    bounds: {
      minX: location.field.origin[0], minY: location.field.origin[1],
      maxX: location.field.origin[0] + location.field.size[0], maxY: location.field.origin[1] + location.field.size[1],
    },
  } : undefined;

  const fieldCommander = ownArmy ? heroForGroup(realm.heroes, ownArmy.id) : undefined;
  const gulka = fieldCommander?.factionId === 1 && fieldCommander.name === "Гулка" ? fieldCommander : undefined;
  const insignia = realm.player === 1
    ? <img src={toadWarlord} alt="" width={54} height={54} draggable={false} />
    : <Crest id={realm.player} size="large" />;

  return <main className={`realm-shell${inspecting ? " realm-inspecting" : ""}`} inert={approachingBattle}>
    <header className="realm-hud">
      <div className="realm-hud-faction">
        {gulka ? <button type="button" className="campaign-insignia" aria-label="Полководец Гулка" title="Сведения о Гулке"
          onClick={() => setOverlay({ kind: "hero", id: gulka.id })}>{insignia}</button>
          : <span className="campaign-insignia" aria-hidden="true">{insignia}</span>}
        {realm.tutorial ? <span className="campaign-faction-name"><b>{factionName(realm.player)}</b><small>Раунд {realm.round}</small></span>
          : <button type="button" className="campaign-faction-name campaign-dynasty-button" aria-label="Правящий дом"
            onClick={() => setOverlay({ kind: "dynasty" })}><b>{factionName(realm.player)}</b><small>Раунд {realm.round}</small></button>}
      </div>
      <div className="campaign-ledger" role="group" aria-label="Положение державы">
        <button type="button" className="realm-stat realm-gold" onClick={() => { setIncomeView("forecast"); setOverlay({ kind: "ledger" }); }} aria-label={`Казна ${player.gold}`}>
          <Icon name="coin" /><span className="campaign-ledger-entry"><small>Казна</small><b>{player.gold}</b></span>
        </button>
        <div className="realm-stat" aria-label="Резервы">
          <Icon name="reserves" /><span className="campaign-ledger-entry"><small>Резервы</small><b>{player.reserves}</b></span>
        </div>
        <button type="button" className="realm-stat ownership-stat" aria-label="Владения на карте" title="Показать владения" aria-pressed={showOwnership} onClick={() => setShowOwnership(!showOwnership)}>
          <Icon name="city" /><span className="campaign-ledger-entry"><small>Владения</small><b>{cities.length}/{realmVictoryProvinces}</b></span>
        </button>
        <button type="button" className="realm-stat palace-meter" aria-label="Цель кампании" onClick={() => setOverlay({ kind: "victory" })}>
          <Icon name="guard" /><span className="campaign-ledger-entry"><small>Дворец</small><b>{player.streak}/{realmVictoryRounds}</b></span>
        </button>
      </div>
      <div className="realm-hud-actions">
        <button type="button" className="icon-button" aria-label="Осмотреть карту" title="Осмотреть карту"
          onClick={() => {
            setOverlay((current) => current?.kind === "forces" ? null : current);
            setInspecting(true);
          }}><Icon name="inspect" /></button>
        <button ref={menuButton} type="button" className="icon-button" aria-label="Меню" title="Меню"
          onClick={() => setOverlay({ kind: "menu" })}><Icon name="menu" /></button>
      </div>
    </header>
    {inspecting && <Button className="realm-show-controls" aria-label="Показать управление"
      onClick={() => setInspecting(false)}><Icon name="inspect" /> Управление</Button>}

    <div className="realm-theater">
      <section className="realm-campaign-map" aria-label="Карта кампании">
        <Board mode="campaign" viewKey={`realm/map/${worldTerrainVersion}/${realm.player}`} center={viewCenter} cameraKey={cameraKey} overview={overview} showZoomControls
          pickMode={inspecting ? "none" : unitOrder ? "point" : "markers"}
          battleApproach={approach}
          paused={settings.reducedMotion} renderProfile={settings.highQuality ? "high" : "basic"} adaptiveQuality markers={markers}
          route={inspecting ? undefined : agentPlan?.route?.points ?? previewPlan?.route.points} onSelect={pickMap}
          tradeRoute={inspecting ? undefined : displayTrade?.path} tradeRouteOpen={(displayTrade?.income ?? 0) > 0}
          fog={fog} cityProfiles={cityProfiles}
          ownership={showOwnership ? Object.entries(cityIntel).flatMap(([id, report]) =>
            report.status !== "live" || report.owner === null ? [] : [{ provinceId: id, color: factionColor(report.owner) }]) : undefined} />
        <nav className="realm-map-tools" aria-label="Разделы кампании">
          <Button onClick={() => setOverlay({ kind: "council" })}><Icon name="flag" /> <span>Отношения</span></Button>
          <Button aria-label={overview ? "Вернуться к берегу" : "Весь атлас"} aria-pressed={overview} onClick={() => {
            if (!overview) setContextOpen(false);
            setOverview(!overview);
            setCameraKey((key) => key + 1);
          }}><Icon name="map" /><span>{overview ? "Берег" : "Атлас"}</span></Button>
          <Button aria-label="Города" onClick={() => setOverlay({ kind: "cities" })}><Icon name="city" /><span>Города</span></Button>
          {!realm.tutorial && <Button onClick={() => { setAgentRoute(null); setOverlay({ kind: "agents" }); }}><Icon name="crosshair" /><span>Агенты</span></Button>}
        </nav>
        <nav className={`realm-map-bottom ${preview || agentRoute ? "under-route" : ""}`} aria-label="Команды карты">
          <Button title="Выбрать армию" onClick={(event) => armies.length !== 1 || !ownArmy ? toggleForces("army", event.currentTarget) : shortcut(ownArmy)}
            aria-controls={activeOverlay?.kind === "forces" && activeOverlay.type === "army" ? "realm-forces" : undefined}
            aria-expanded={armies.length !== 1 || !ownArmy ? activeOverlay?.kind === "forces" && activeOverlay.type === "army" : undefined}
            disabled={!armies.length}><Icon name="sword" /> <span>{armies.length > 1 ? `Армии · ${armies.length}` : "Армия"}</span></Button>
          <Button title="Выбрать флот" onClick={(event) => fleets.length !== 1 || !ownFleet ? toggleForces("fleet", event.currentTarget) : shortcut(ownFleet)}
            aria-controls={activeOverlay?.kind === "forces" && activeOverlay.type === "fleet" ? "realm-forces" : undefined}
            aria-expanded={fleets.length !== 1 || !ownFleet ? activeOverlay?.kind === "forces" && activeOverlay.type === "fleet" : undefined}
            disabled={!fleets.length}><Icon name="flag" /> <span>{fleets.length > 1 ? `Флоты · ${fleets.length}` : "Флот"}</span></Button>
          <Button title="Вернуться к столице" onClick={() => {
            setFocus({ kind: "city", id: home.id });
            setContextOpen(true);
            recenter(home.gate);
          }}><Icon name="city" /><span>Столица</span></Button>
          {readyHero && <Button aria-label={`Новая ступень: ${readyHero.name}`} onClick={() => setOverlay({ kind: "hero", id: readyHero.id })}><Icon name="guard" /><span>Новая ступень</span></Button>}
        </nav>
        {preview && <section className="realm-route-preview">
          <b>{preview.unitId ? `Отряд · ${preview.title}` : preview.title}</b><p>{previewPlan
            ? `${fmt(previewPlan.route.cost)} ОП · осталось ${fmt(previewPlan.movement)}${"contact" in previewPlan && previewPlan.contact ? " · контакт +10 ОП" : ""}`
            : "Доступного маршрута нет."}</p>
          {previewPlan && "parentMovement" in previewPlan && typeof previewPlan.parentMovement === "number" &&
            <small>У исходной армии останется {fmt(previewPlan.parentMovement)} ОП.</small>}
          {previewPlan && "explanation" in previewPlan && typeof previewPlan.explanation === "string" && <small>{previewPlan.explanation}</small>}
          <div className="realm-segments"><Button onClick={() => setPreview(null)}>Сбросить</Button>
            <Button primary disabled={!previewPlan || previewPlan.route.cost <= 0} onClick={confirmMarch}>Идти <Icon name="arrow" /></Button></div>
        </section>}
        {agentRoute && <section className="realm-route-preview">
          <b>{agentRoute.target?.label ?? "Маршрут агента"}</b>
          <p>{agentPlan?.error ?? (agentPlan?.route
            ? `${fmt(agentPlan.movement)} ОП · осталось ${fmt(Math.max(0, (focusedAgent?.movement ?? 0) - agentPlan.movement))}`
            : "Коснитесь цели на карте.")}</p>
          <div className="realm-segments">
            <Button onClick={() => setAgentRoute(null)}>Отмена</Button>
            <Button primary disabled={!agentRoute.target || !agentPlan?.route || Boolean(agentPlan.error)} onClick={() => {
              if (!agentRoute.target || !session.send({ type: "agent-march", agentId: agentRoute.id, target: agentRoute.target.point })) return;
              if (agentPlan?.stop) recenter(agentPlan.stop);
              setAgentRoute(null);
            }}>Отправить</Button>
          </div>
        </section>}
        {activeHint && <aside className="realm-hint"><b>Первый колокол</b><p>{tutorialHints[activeHint]}</p>
          <Button onClick={closeHint}>Понятно</Button><Button onClick={() => { session.disableHints(); setHint(null); }}>Без подсказок</Button></aside>}
        {realm.turn !== realm.player && !match && !realm.diplomacy.pending && !realm.diplomacy.negotiation && realm.phase !== "finished" && <div className="realm-map-wait" role="status"><Crest id={realm.turn} /> Ход державы «{factionName(realm.turn)}»</div>}
      </section>

      {!contextOpen ? <Button className="realm-show-context" aria-label="Развернуть карточку" onClick={() => setContextOpen(true)}>{detailsTitle}</Button>
        : <aside key={`${focus.kind}-${focus.id}`} className="realm-context campaign-context" aria-label={detailsTitle}>
        <header className="realm-context-header context-heading">
          <button type="button" className="icon-button realm-hide-context" aria-label="Свернуть карточку" onClick={() => setContextOpen(false)}><Icon name="close" /></button>
          <div className="context-type"><Icon name={province ? "city" : focusedAgent ? "crosshair"
            : focusedGroup?.type === "fleet" ? "flag" : focusedGroup ? "sword" : "bridge"} />
            <span>{province?.id === imperialCapitalId ? "Имперская столица"
            : province ? cityLabel[province.type] : focusedAgent ? "Агент" : focusedGroup?.type === "fleet" ? "Флот" : focusedGroup ? "Армия" : "На карте"}</span>
          </div>
          <h1 className="context-title">{detailsTitle}</h1>
          {city && <div className="context-ownership"><IntelCrest intel={intel} /> <span>{intelOwnerName(intel)}</span>
            {cityDetails?.sieged && <strong className="context-siege">Осада</strong>}</div>}
          {focusedGroup && <div className="context-ownership"><Crest id={focusedGroup.faction} /> <span>{factionName(focusedGroup.faction)}</span>
            <strong>{focusedGroup.faction === realm.player ? `${fmt(focusedGroup.movement)} ОП` : "В поле зрения"}</strong></div>}
          {focusedAgent && <div className="context-ownership"><Crest id={focusedAgent.faction} /> <span>{factionName(focusedAgent.faction)}</span></div>}
        </header>

        {unitOrder && selected?.type === "army" && <div className="realm-unit-order context-paper context-detachment">
          <b>{LAND_UNITS[selected.units.find(({ id }) => id === unitOrder.unitId)?.kind ?? "L"].name}</b>
          <span>Коснитесь цели на карте, чтобы отправить этот отряд.</span>
          <Button onClick={() => { setPreview(null); setUnitOrder(null); }}>Вернуться ко всей армии</Button>
        </div>}

        {city && province && specialty && <div className="realm-context-body">
          <div className="realm-context-actions">
            {selected?.type === "army" && canAct && pointDistance(selected.position, province.gate) >= 0.1
              && <Button primary onClick={() => plan(selected, province.gate, province.name)}>К воротам <Icon name="arrow" /></Button>}
            {selected?.type === "fleet" && province.dock && canAct && pointDistance(selected.position, province.dock) >= 0.1 && <Button primary
              onClick={() => plan(selected, province.dock!, `Причал · ${province.name}`)}>К причалу <Icon name="arrow" /></Button>}
            {selected?.type === "army" && province.dock && canAct && !unitOrder && <Button onClick={() => {
              setOverlay({ kind: "embark", portId: city.id, armyId: selected.id });
            }}>Посадить на корабли</Button>}
            {selected?.type === "fleet" && province.dock && canAct && selectedCargo.length > 0 && <Button onClick={() => {
              setOverlay({ kind: "disembark", portId: city.id, fleetId: selected.id });
            }}>Высадить армию</Button>}
            {city.owner === realm.player && <Button className="context-management" onClick={() => { setOverlay({ kind: "service", id: city.id }); closeHint(); }}>
              Город и кварталы <Icon name="city" />
            </Button>}
            {city.owner === realm.player && city.armyId && city.siegeArmyId && <Button disabled={!canAct} onClick={() => send({ type: "sortie", cityId: city.id })}>Вылазка</Button>}
            {hostile && selected?.type === "army" && <div className="realm-segments">
              <Button disabled={!canAct || pointDistance(selected.position, province.gate) > 8.00001 || selected.movement < 10}
                onClick={() => send({ type: "assault", cityId: city.id, armyId: selected.id })}>Штурм</Button>
              <Button disabled={!canAct || pointDistance(selected.position, province.gate) > 8.00001 || selected.movement < 10 || cityDetails?.sieged}
                onClick={() => send({ type: "siege", cityId: city.id, armyId: selected.id })}>Осада</Button>
            </div>}
            {hostile && selected?.type === "fleet" && province.dock && <Button
              disabled={!canAct || (selected.movement < 10 && !(realm.freeBlockade?.fleetId === selected.id && realm.freeBlockade.portId === city.id)) || pointDistance(selected.position, province.dock) > 8.00001}
              onClick={() => send({ type: "blockade", fleetId: selected.id, portId: city.id })}>Блокировать порт</Button>}
            {diplomaticOwner != null && diplomaticOwner !== realm.player &&
              <Button onClick={() => setOverlay({ kind: "council", id: diplomaticOwner })}>Переговоры</Button>}
            {!realm.tutorial && diplomaticOwner !== realm.player && <Button onClick={() => setOverlay({
              kind: "agents", targetId: city.id,
            })}>Разведка города</Button>}
            {showingPort && displayTrade?.income === 0 && <Button onClick={() => setTutorial("trade")}>Сведения о рейсе</Button>}
          </div>
          <div className="context-paper">
            {((!realm.tutorial && development) || cityDetails) && <dl className="context-fortification">
              {!realm.tutorial && development && <div><dt><Icon name="guard" /> Крепость</dt>
                <dd><b>{development.level}</b> <small>ур.</small></dd></div>}
              {cityDetails && <div><dt><Icon name="gate" /> Ворота</dt>
                <dd><b>{cityDetails.gate}</b> <small>/ {cityGateCapacity(city)}</small></dd>
                <meter className="context-meter" min={0} max={cityGateCapacity(city)} value={cityDetails.gate} aria-hidden="true" />
              </div>}
            </dl>}
            <dl className="context-facts">
              <div><dt>Гарнизон</dt><dd>{cityDetails?.garrison ?? "Вне обзора"}</dd></div>
              {!realm.tutorial && <div className="context-specialty"><dt>{specialty.landmark}</dt><dd>{commodityNames[specialty.commodity]}{production && ` +${production.amount}`}</dd></div>}
              {city.owner === realm.player && <><div><dt>Доход</dt><dd>{realmCityYield[province.type][0]} золота · {realmCityYield[province.type][1]} рез.</dd></div>
                {!realm.tutorial && <div><dt>Лояльность</dt><dd>{realmCityLoyalty(city)}/100</dd></div>}
                {dockStatus(displayTrade, showingPort)}</>}
            </dl>
            {!(intel?.status === "live" && intel.source === "own") && <small className="context-intel">{intelSourceName(intel)}</small>}
          </div>
        </div>}

        {focusedGroup && !unitOrder && <div className="realm-context-body">
          {focusedGroup.faction === realm.player ? <>
            <div className="context-paper">
              <div className="context-roster" role="group" aria-label="Состав">
                {focusedGroup.type === "army" ? focusedGroup.units.map((unit) => <span key={unit.id} title={LAND_UNITS[unit.kind].name}>
                  <UnitPortrait kind={unit.kind} faction={focusedGroup.faction} />{unit.strength}</span>)
                  : focusedGroup.ships.map((ship) => <span key={ship.id} title={NAVAL_SHIPS[ship.kind].name}><Icon name="flag" />{ship.condition}</span>)}
              </div>
              {!realm.tutorial && focusedGroup.type === "army" && <dl className="context-facts">
                <div><dt>Лояльность</dt><dd>{realmArmyLoyalty(focusedGroup)}/100</dd></div>
              </dl>}
              {focusedGroup.type === "fleet" && <dl className="context-facts">
                <div><dt>На борту</dt><dd>{realmFleetTransportLoad(realm, focusedGroup.id)}/{realmFleetTransportCapacity(focusedGroup)} отр.</dd></div>
              </dl>}
            </div>
            <div className="realm-context-actions">
              <Button className="context-management" onClick={() => setOverlay({ kind: "roster", id: focusedGroup.id })}>
                Состав и передача <Icon name="reserves" />
              </Button>
              {focusedGroup.type === "fleet" && <>
                <Button onClick={() => setOverlay({ kind: "fleet-ports", fleetId: focusedGroup.id })}>Порты и десант</Button>
                {canAct && realmFleetCargo(realm, focusedGroup.id).length > 0 && fleets.length > 1 &&
                  <Button onClick={() => setOverlay({ kind: "fleet-cargo", fleetId: focusedGroup.id })}>Перевести на другой флот</Button>}
              </>}
              <Button className="context-commander" onClick={() => setOverlay({ kind: "hero", id: focusedGroup.commanderId })}>
                {focusedGroup.type === "army" && focusedGroup.faction === 1 && detailsTitle === "Гулка"
                  && <GulkaPortrait className="context-commander-portrait" decorative />}
                Командир <Icon name="arrow" />
              </Button>
              {!realm.tutorial && focusedGroup.type === "army" && <div className="context-army-agents">
                {armyAgents.map((agent) => <Button key={agent.id} onClick={() => setOverlay({ kind: "agents", agentId: agent.id, armyId: focusedGroup.id })}>
                  <span className="agent-sign" aria-hidden="true">{agentSigns[agent.kind]}</span>
                  <span><b>{REALM_AGENT_RULES[agent.kind].name}</b><small>{agentSupport[agent.kind]}</small></span>
                </Button>)}
                <Button onClick={() => setOverlay({ kind: "agents", armyId: focusedGroup.id })}>Агенты при армии <Icon name="arrow" /></Button>
              </div>}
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

        {focusedAgent && <div className="realm-context-body">
          <p className="context-paper context-agent-status">{focusedAgent.faction === realm.player ? agentStatus(focusedAgent, realm) : "Обнаружен"}</p>
          {focusedAgent.faction === realm.player && <Button onClick={() => {
            setAgentRoute(null);
            setOverlay({ kind: "agents", agentId: focusedAgent.id });
          }}>{focusedAgent.armyId ? "Служба в армии" : "Действия агента"}</Button>}
        </div>}
        {!focusedGroup && !province && (focus.kind === "bridge" || focus.kind === "ford") && <div className="realm-context-body"><p>Переправа сохраняет положение на тактическом поле.</p>
          {ownArmy?.type === "army" && <Button disabled={!canAct} onClick={() => plan(ownArmy, focus.kind === "ford" ? willowFord : willowBridge, detailsTitle)}>Проложить путь</Button>}</div>}
        {!focusedGroup && focus.kind === "enemy" && <p className="context-intel">Отряд вышел из поля зрения.</p>}

        {session.notice && <p className="notice realm-notice" role="status">{session.notice}</p>}
      </aside>}
      {activeOverlay?.kind === "forces" && <Forces groups={groupList} realm={realm} selected={selectedId} type={activeOverlay.type}
        changeType={(type) => setOverlay({ kind: "forces", type })} close={closeForces}
        choose={(group) => { shortcut(group); closeForces(true); }} />}
    </div>

    <footer className="realm-footer">
      <div className="campaign-footer-report">
        <Button onClick={() => setOverlay({ kind: "journal" })}><Icon name="book" /><span>Журнал</span></Button>
        <div className="round-order" aria-label="Очередь хода">{queued.map((id) => <Crest key={id} id={id} />)}<span>Далее {factionName(nextRealmOpener(realm))}</span></div>
        <span className={`save-status ${session.save.error ? "save-error" : ""}`} role={session.save.error ? "status" : undefined}
          aria-label={session.save.error ? `Ошибка сохранения. ${saveLabel}` : saveLabel}><i />{saveLabel}</span>
      </div>
      <Button primary className="campaign-end-turn" disabled={!canAct} onClick={() => {
        if (activeGroups.some(({ faction, movement }) => faction === realm.player && movement > 0)) setOverlay({ kind: "turn" });
        else send({ type: "end-turn" });
      }}><span>Завершить ход</span><Icon name="arrow" /></Button>
    </footer>

    {match && location && !combat && !approachingBattle && (match.kind === "land" && match.playerReliefSide
      ? <Dialog title="Помочь союзнику?" blocked>
        <p><Crest id={battleFaction(location.playerSide, location)} /> {factionName(battleFaction(location.playerSide, location))} · {location.label}</p>
        <p>Командование возьмёт ИИ. Участвующие армии потратят оставшийся ход и могут понести потери.</p>
        {friendlyBattleWaves(match.battle, location).filter(({ faction }) => faction === realm.player).map((wave) =>
          <ReliefBriefingRow key={wave.armyId} wave={wave} location={location} from={match.point} />)}
        {session.notice && <p role="status">{session.notice}</p>}
        <div className="action-stack">
          <Button primary onClick={() => openBattle("auto")}>Отправить помощь <Icon name="flag" /></Button>
          <Button onClick={() => session.send({ type: "answer-battle", choice: "decline-relief" })}>Остаться на месте</Button>
        </div>
      </Dialog> : <Dialog title={location.label} blocked>
      <p><Crest id={location.attacker} /> {factionName(location.attacker)} · <Crest id={location.defender} /> {factionName(location.defender)}</p>
      <p>{match.kind === "naval" ? "Удержите перевес в круге 20 секунд или выведите из строя флот противника."
        : match.mode === "assault" ? match.battle.siege?.walls?.length
          ? location.playerSide === "attacker"
            ? "Коснитесь ворот для удара или выберите пехоту и коснитесь стены для установки лестницы. Инженеры рядом ускоряют работу вдвое. Удерживайте площадь 10 секунд."
            : match.battle.siege.wallPositions.length
              ? "Выберите лучников, мечников или копейщиков и коснитесь стены. Пехота сдерживает подъём, а лучники с высоты стреляют дальше. Защитите площадь у цитадели."
              : "Защищайте ворота и удерживайте площадь у цитадели."
          : match.battle.siege?.entries.some(({ kind }) => kind === "ladder")
          ? location.playerSide === "attacker" ? "Выберите ворота или лестницы. После прорыва удерживайте площадь у цитадели 10 секунд."
            : "Лучники, мечники и копейщики могут занять посты на стене. Коснитесь метки поста и защитите площадь у цитадели."
          : match.battle.settlement
          ? location.playerSide === "attacker" ? "Пробейте ворота и удерживайте площадку у цитадели 10 секунд."
            : "Защищайте ворота и площадку у цитадели."
          : "Ворота отделяют двор от поля. После входа удерживайте двор 10 секунд."
          : "Поле получает сторона, у которой остались боеспособные отряды."}</p>
      {match.kind === "land" && friendlyBattleWaves(match.battle, location).map((wave) =>
        <ReliefBriefingRow key={wave.armyId} wave={wave} location={location} from={match.point} />)}
      {session.notice && <p role="status">{session.notice}</p>}
      <div className="action-stack">
        <Button primary onClick={() => openBattle("manual")}>Ручной бой <Icon name="sword" /></Button>
        <Button onClick={() => openBattle("auto")}>Авторасчёт</Button>
        {match.defenderFaction === realm.player && match.canRetreat.length > 1 && <label className="retreat-picker">
          Направление отхода
          <select value={retreatIndex} onChange={(event) => setRetreatChoice({ battle: match.id, index: Number(event.target.value) })}>
            {match.canRetreat.map((point, index) => <option key={index} value={index}>{retreatHeading(match.defenderPosition, point)}{index === 0 ? " · по умолчанию" : ""}</option>)}
          </select>
        </label>}
        {match.defenderFaction === realm.player && <Button disabled={!match.canRetreat.length}
          title={match.canRetreat.length ? "Отход на 24 шага" : "Путь закрыт или право уже использовано"}
          onClick={() => session.send({ type: "answer-battle", choice: "retreat", target: match.canRetreat[retreatIndex] ?? match.canRetreat[0] })}>Отойти</Button>}
        {match.defenderFaction === realm.player && !match.canRetreat.length && <small>Путь закрыт или право отхода уже использовано.</small>}
      </div>
    </Dialog>)}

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

    {realm.phase === "finished" && !realm.report && <Dialog title={realm.winner === realm.player ? "Имперская столица удержана" : "Кампания завершена"} blocked>
      <p>{victor ? `Держава «${factionName(victor.id)}» победила в раунде ${realm.round}.` : "Ваша держава потеряла последнее владение."}</p>
      <div className="action-stack"><Button primary onClick={session.goToMenu}>В главное меню</Button>
        <Button onClick={() => setOverlay({ kind: "journal" })}>Журнал кампании</Button></div>
    </Dialog>}

    {activeOverlay?.kind === "council" && <Council realm={realm} send={session.send} close={() => setOverlay(null)} target={activeOverlay.id} notice={session.notice}
      renderRelations={(props) => <ForeignRelations realm={realm} {...props} />} />}
    {activeOverlay?.kind === "dynasty" && <Dynasty realm={realm} close={() => setOverlay(null)} />}
    {focusedHero && <Commander hero={focusedHero} realm={realm} send={session.send} close={() => setOverlay(null)} />}
    {serviceCity && <CityServices realm={realm} city={serviceCity} session={session} close={() => setOverlay(null)} />}
    {roster && <GroupRoster group={roster} realm={realm} session={session} close={() => setOverlay(null)}
      onHero={(id) => setOverlay({ kind: "hero", id })}
      onDispatch={(unitId) => {
        selectGroup(roster);
        setUnitOrder({ armyId: roster.id, unitId });
        setOverlay(null);
      }} />}
    {activeOverlay?.kind === "agents" && <AgentsPanel realm={realm} session={session} close={() => setOverlay(null)}
      startAgent={activeOverlay.agentId} startTarget={activeOverlay.targetId} startArmy={activeOverlay.armyId} onRoute={planAgent} />}
    {(activeOverlay?.kind === "embark" || activeOverlay?.kind === "disembark") && <TransportOrders realm={realm}
      selection={activeOverlay} notice={session.notice} close={() => setOverlay(null)} issue={transport} />}
    {portFleet && activeOverlay?.kind === "fleet-cargo" &&
      <CargoTransfers realm={realm} fleet={portFleet} notice={session.notice} close={() => setOverlay(null)} issue={transport} />}
    {portFleet && activeOverlay?.kind === "fleet-ports" && <FleetPorts realm={realm} fleet={portFleet} close={() => setOverlay(null)} choose={(port) => {
      const destination = atlas.provinces.find(({ id }) => id === port.id)!;
      setFocus({ kind: "city", id: port.id });
      setContextOpen(true);
      setOverlay(null);
      if (pointDistance(portFleet.position, port.dock) > 160) { setOverview(true); setCameraKey((key) => key + 1); }
      else recenter(destination.gate);
    }} />}
    {activeOverlay?.kind === "turn" && <Dialog title="Завершить ход?" onClose={() => setOverlay(null)}>
      <p>Оставшиеся очки пути сгорят. Следом ходят державы в очереди раунда.</p>
      <div className="setup-row"><Button onClick={() => setOverlay(null)}>К карте</Button><Button primary onClick={() => { send({ type: "end-turn" }); setOverlay(null); }}>Передать ход</Button></div>
    </Dialog>}
    {activeOverlay?.kind === "ledger" && treasury && <Dialog title="Казна" onClose={() => setOverlay(null)}>
      <div className="realm-segments">
        <Button aria-pressed={incomeView === "forecast"} onClick={() => setIncomeView("forecast")}>Следующий ход</Button>
        <Button disabled={!player.ledger} aria-pressed={incomeView === "previous"} onClick={() => setIncomeView("previous")}>Последняя ведомость</Button>
      </div>
      <p>{incomeView === "forecast" ? "Следующее начисление при текущих условиях." : `Начисление за раунд ${treasury.round ?? realm.round}.`}</p>
      <dl className="realm-data">
        <div><dt>Доход городов</dt><dd>+{treasury.gold - (treasury.levelIncome ?? 0)}</dd></div>
        {!!treasury.levelIncome && <div><dt>Развитие городов</dt><dd>+{treasury.levelIncome}</dd></div>}
        {!!treasury.supportGold && <div><dt>Поддержка малых держав</dt><dd>+{treasury.supportGold} золота · +{treasury.supportReserves ?? 0} рез.</dd></div>}
        <div><dt>Рейсы</dt><dd>+{treasury.portIncome}</dd></div>
        <div><dt>Торговый договор</dt><dd>+{treasury.treatyIncome}</dd></div><div><dt>Содержание армии</dt><dd>−{treasury.landUpkeep}</dd></div>
        {!!treasury.tributePaid && <div><dt>Выплаты по договорам</dt><dd>−{treasury.tributePaid}</dd></div>}
        <div><dt>Содержание флота</dt><dd>−{treasury.fleetUpkeep}</dd></div><div><dt>Золото</dt><dd>{treasury.net >= 0 ? "+" : ""}{treasury.net}</dd></div>
        <div><dt>Резервы</dt><dd>+{treasury.reserves}</dd></div>
      </dl>
      {!realm.tutorial && <dl className="realm-data" aria-label="Запасы и добыча">
        {provinceCommodities.map((commodity) => <div key={commodity}>
          <dt>{commodityNames[commodity]}</dt>
          <dd>{provinceStock(player)[commodity]}{treasury.production ? ` · +${treasury.production[commodity]} за ход` : ""}</dd>
        </div>)}
        {!!treasury.foodUse && <div><dt>Расход еды городами</dt><dd>−{treasury.foodUse}</dd></div>}
        {!!treasury.foodShortage && <div><dt>Нехватка еды</dt><dd>{treasury.foodShortage}</dd></div>}
      </dl>}
      {incomeView === "previous" && treasury.voyages?.map((voyage) => <p key={voyage.portId}>
        {provinceName(voyage.portId)} · {voyage.income ? `+${voyage.income} золота` : "Рейс не оплачен"}
      </p>)}
    </Dialog>}
    {activeOverlay?.kind === "victory" && <Dialog title="Имперская столица" onClose={() => setOverlay(null)} compact>
      <p>Удерживайте дворец и не менее {realmVictoryProvinces} провинций, считая столицу, {realmVictoryRounds} полных раундов подряд.</p>
      <Button onClick={() => {
        const destination = atlas.provinces.find(({ id }) => id === imperialCapitalId);
        if (!destination) return;
        setFocus({ kind: "city", id: destination.id });
        setContextOpen(true);
        recenter(destination.gate);
        setOverlay(null);
      }}><IntelCrest intel={palaceIntel} /> Показать дворец</Button>
      <dl className="realm-data">{realm.factions.filter(({ eliminated }) => !eliminated).map((faction) =>
        <div key={faction.id}><dt><Crest id={faction.id} /> {factionName(faction.id)}</dt>
          <dd>{faction.id === realm.player ? `${cities.length}/${realmVictoryProvinces} пров. · ${faction.streak}/${realmVictoryRounds} р.`
            : `${Object.values(cityIntel).filter((report) => report.status === "live" && report.owner === faction.id).length} известных пров.`}</dd></div>)}</dl>
    </Dialog>}
    {activeOverlay?.kind === "cities" && <Dialog title="Города Коронного плёса" onClose={() => setOverlay(null)} wide>
      <input className="realm-city-search" type="search" value={citySearch} placeholder="Поиск города"
        aria-label="Поиск города" onChange={(event) => setCitySearch(event.target.value)} />
      <div className="realm-buy-list">{atlas.provinces
        .filter(({ name }) => name.toLocaleLowerCase("ru").includes(citySearch.trim().toLocaleLowerCase("ru"))).map((entry) => {
        const report = cityIntel[entry.id];
        return <Button key={entry.id} onClick={() => {
          pickMap({ point: entry.gate, markerId: entry.id });
          recenter(entry.gate);
          setOverlay(null);
        }}><IntelCrest intel={report} /><span><b>{entry.name}</b><small>{entry.id === imperialCapitalId ? "Имперская столица" : cityLabel[entry.type]} · {intelOwnerName(report)}</small></span></Button>;
      })}</div>
    </Dialog>}
    {activeOverlay?.kind === "journal" && <Dialog title="Журнал кампании" onClose={() => setOverlay(null)} wide>
      <ul className="journal-list">{realmVisibleLog(realm, realm.player).reverse()
        .slice(0, 60).map((entry) => <li key={entry.sequence}><small>Раунд {entry.round}</small> · {entry.text}</li>)}</ul>
      {lastBattle && <Button onClick={() => { setOverlay(null); setReplayOpen(true); }}>Повтор последнего боя</Button>}
    </Dialog>}
    {activeOverlay?.kind === "menu" && <Dialog title="Коронный плёс" onClose={() => setOverlay(null)}>
      <div className="action-stack"><Button primary onClick={() => setOverlay(null)}>Продолжить</Button>
      <Button onClick={() => toggleForces("army", menuButton.current)}>Ваши войска</Button>
      {!realm.tutorial && <Button onClick={() => setOverlay({ kind: "agents" })}>Агентура</Button>}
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
  return <div><dt>Рейс</dt><dd>{voyage?.income ? `+${voyage.income} золота` : voyage?.reason === "blockade" ? "Блокада"
    : voyage?.reason === "damaged" ? "Причал повреждён" : "Путь закрыт"}</dd></div>;
}
