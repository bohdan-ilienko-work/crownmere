import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import {
  atlas, battleArcherInMelee, battleDeploymentZone, battleLadderQuote, battleUnitCanAct, battleUnitCanReceiveOrders, battleUnitFigureLimit, battleUnitVisibleTo, BATTLE_CONSTRUCTIONS,
  BATTLE_ENGINEER_SUPPLIES, BATTLE_TICK_MS, COURTYARD_RADIUS, LAND_UNITS, landUnitCanAttackWallSection, landUnitCanClimb, landUnitIsCavalry,
  deploymentZoneFits, navalDeploymentZone, NAVAL_SHIPS, settlementWallMaterial, settlementWallNames, tacticalSettlementTerrain, tacticalToWorld, worldToTactical,
} from "@crownmere/simulation";
import type {
  battleConstructionQuote, BattleOrder, BattleReinforcement, BattleSide, BattleSpec, BattleState, BattleUnit, BattleWindow,
  NavalBattleState, NavalOrder, Point, RealmCityDamage, SettlementPlan,
} from "@crownmere/simulation";
import { Icon } from "../icons";
import { UnitPortrait } from "./UnitPortrait";
import { Board } from "../view/Board";
import type { BoardDeploymentZone, BoardMarker, BoardSelection } from "../view/Board";
import { Button, Crest, Dialog, factionColor, factionName } from "./ui";
import { landUnitRole } from "./landUnitRoles";
import { unitExperienceLabel } from "./unitExperienceLabel";
import { battleSiegeSites, battleTowerSites, battleUnitWallView, battleWallSectionSites, canDefendWall, nearestBattleWallPosts, nearestSiegeWallSection,
  siegeActionFor, siegeDamageNotice, siegeMarkerId, siegeSiteMarkers, wallRepulseNotice } from "./battleSiege";
import type { SiegeSite, WallPost } from "./battleSiege";
import { cue } from "./audio";
import { ManualSaveAction } from "./ManualSaveAction";

export type Combat =
  | { kind: "land"; state: BattleState; stage: "deployment" | "active"; auto: boolean }
  | { kind: "naval"; state: NavalBattleState; stage: "deployment" | "active"; auto: boolean };

type Construction = Extract<BattleOrder, { type: "build" }>["structure"];
type OrderTool = "move" | "attack" | "deploy" | Construction;
type SiegeTarget = { id: string; kind: "wall" | "tower"; preview?: boolean };
const constructionTools = ["stakes", "earthwork"] as const;
type UnitView = {
  id: string;
  type: string;
  label: string;
  side: BattleSide;
  faction: number | null;
  allied?: boolean;
  point: Point;
  strength: number;
  morale?: number;
  battles?: number;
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
  closeCombat?: boolean;
  wall?: ReturnType<typeof battleUnitWallView>;
};

export interface CombatLocation {
  field: BattleWindow;
  label: string;
  attacker: number | null;
  defender: number | null;
  playerSide: BattleSide;
  playerFaction?: number;
  reliefOnly?: boolean;
  gate?: { point: Point };
}


export function remainingTime(tick: number) {
  const seconds = Math.max(0, Math.ceil(tick * BATTLE_TICK_MS / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function battleFaction(side: BattleSide, location: CombatLocation): number | null {
  return side === "attacker" ? location.attacker : location.defender;
}

export function friendlyBattleWaves(spec: BattleSpec, location: CombatLocation): readonly BattleReinforcement[] {
  return spec.reinforcements?.filter((wave) => wave.side === location.playerSide && wave.units.length > 0) ?? [];
}

function reliefName(wave: BattleReinforcement, location: CombatLocation): string {
  if (location.reliefOnly && wave.faction === location.playerFaction) return "Ваше подкрепление";
  return wave.allied ? `${factionName(wave.faction ?? battleFaction(wave.side, location))} · Союзники` : wave.name;
}

const recentArrivalTicks = 120;

function reliefAt(state: BattleState, location: CombatLocation) {
  return friendlyBattleWaves(state.spec, location).flatMap((wave) => {
    if (state.unavailableReinforcements?.includes(wave.armyId)) return [];
    const units = state.units.filter((unit) => unit.reinforcementArmyId === wave.armyId);
    const arrived = Boolean(units.length || state.arrivedReinforcements?.includes(wave.armyId));
    const arrival = arrived ? state.logs.find((event) => event.type === "reinforcement-arrived" && event.armyId === wave.armyId) : undefined;
    const active = units.filter(({ strength }) => strength > 0);
    const recent = Boolean(arrival && state.tick - arrival.tick < recentArrivalTicks);
    if (arrived && !recent && !(wave.allied && active.length)) return [];
    return [{ wave, active, arrived, recent, arrivalTick: arrival?.tick ?? wave.arrivalTick }];
  });
}

export function alliedBattleAnnotations(state: BattleState, location: CombatLocation, land: Parameters<typeof battleUnitWallView>[2]): BoardMarker[] {
  return reliefAt(state, location).flatMap(({ wave, active, arrived }) => {
    const unit = active.find(({ commander }) => commander) ?? active[0];
    if (!wave.allied || !arrived || !unit) return [];
    const faction = unit.faction ?? wave.faction ?? battleFaction(wave.side, location);
    return [{ id: `allied/${wave.armyId}`, kind: "landmark", point: tacticalToWorld(unit.position, location.field),
      faction, color: factionColor(faction), annotation: true, prominent: true,
      label: `${reliefName(wave, location)} · ИИ`, elevation: battleUnitWallView(state, unit, land)?.elevation }];
  });
}

export function BattleReinforcements({ state, location, onFocus }: {
  state: BattleState; location: CombatLocation; onFocus: (point: Point, units: readonly BattleUnit[]) => void;
}) {
  const [roster, setRoster] = useState<string>();
  const relief = reliefAt(state, location);
  const latest = relief.filter(({ recent }) => recent).sort((a, b) => b.arrivalTick - a.arrivalTick)[0];
  if (!relief.length) return null;
  return <div className="combat-relief-stack" role="group" aria-label="Подкрепления">
    {latest && <span className="combat-relief-announcement" role="status">{latest.wave.allied ? "Союзники прибыли" : "Подкрепление прибыло"} · {latest.wave.name}</span>}
    {relief.map(({ wave, active, arrived, arrivalTick }) => {
      const faction = wave.faction ?? battleFaction(wave.side, location);
      const secondsLeft = Math.ceil((wave.arrivalTick - state.tick) * BATTLE_TICK_MS / 1000);
      const arrival = arrived ? `Прибыли · ${remainingTime(arrivalTick)}` : secondsLeft > 0 ? `Через ${secondsLeft} с` : "Подходят";
      const showRoster = wave.allied && active.length > 0;
      return <div className="combat-relief-group" data-allied={wave.allied || undefined} key={wave.armyId}>
        <button type="button" className="combat-objective combat-relief" data-allied={wave.allied || undefined}
          aria-label={`Камера: ${reliefName(wave, location)}${wave.allied ? ` · ${wave.name}` : ""}`}
          onClick={() => onFocus(active[0]?.position ?? wave.units[0].position, active)}>
          {wave.allied ? <Crest id={faction} /> : <Icon name="flag" />}
          <span><b>{reliefName(wave, location)}</b>
            <small>{arrival}{wave.allied ? " · ИИ" : ` · ${active.length || wave.units.length} отр.`}</small></span>
        </button>
        {showRoster && <button type="button" className="combat-relief-roster-toggle" aria-label={`Состав союзников: ${wave.name}`}
          title="Состав союзников" aria-expanded={roster === wave.armyId}
          onClick={() => setRoster((current) => current === wave.armyId ? undefined : wave.armyId)}>{active.length}</button>}
        {showRoster && roster === wave.armyId && <ul className="combat-relief-roster" aria-label={`Союзные отряды: ${wave.name}`}>
          {active.map((unit) => <li key={unit.id}>
            <UnitPortrait kind={unit.kind} faction={unit.faction ?? faction} commander={unit.commander?.name} />
            <span><b>{unit.commander ? `Охрана · ${unit.commander.name}` : LAND_UNITS[unit.kind].name}</b>
              <small>{unit.routed ? "Бежит" : `Состав ${unit.strength}%`} · ИИ</small></span>
          </li>)}
        </ul>}
      </div>;
    })}
  </div>;
}

export function battleStructureMarkers(state: BattleState, location: CombatLocation): BoardMarker[] {
  const structures = (state.structures ?? []).map<BoardMarker>(({ id, kind, side, position, facing, radius }) => {
    const point = tacticalToWorld(position, location.field);
    const edge = tacticalToWorld([position[0] + radius, position[1]], location.field);
    const diameter = 2 * Math.abs(edge[0] - point[0]);
    const faction = battleFaction(side, location);
    return { id: `fortification/${id}`, point, kind: "structure", structure: kind, structureWidth: diameter,
      structureDepth: diameter, heading: Math.atan2(facing[0], -facing[1]), faction, color: factionColor(faction) };
  });
  for (const { id, entry, progress, required } of state.ladders ?? []) {
    const point = tacticalToWorld(entry.outside, location.field);
    const top = tacticalToWorld(entry.position, location.field);
    const height = (entry.elevation ?? 3) + 0.42;
    structures.push({ id: `timber/${id}`, point, kind: "structure", structure: "ladder",
      ladder: { top, height, progress: progress / required }, color: "#b7834e",
      structureDepth: Math.hypot(top[0] - point[0], top[1] - point[1], height),
      heading: Math.atan2(top[0] - point[0], point[1] - top[1]) });
  }
  return structures;
}

export function battleSettlementMarkers(settlement?: SettlementPlan, breached = false, damage?: RealmCityDamage): BoardMarker[] {
  if (!settlement) return [];
  const { buildings, citadel, cityId, districts, level } = settlement;
  const damaged = (site: keyof RealmCityDamage) => damage?.[site] ? " · повреждён" : "";
  const annotations: BoardMarker[] = [{ id: `${cityId}/citadel`, kind: "landmark", point: citadel.origin,
    label: `Цитадель · ур. ${level}${damage?.keep ? " · повреждена" : ""}`,
    color: damage?.keep ? "#e6a180" : "#dcb472", annotation: true, prominent: true, labelAnchor: "above", elevation: buildings.find(({ kind }) => kind === "hall")?.height },
  ...districts.map(({ kind, name, center }): BoardMarker => ({ id: `${cityId}/${kind}`, kind: "landmark", point: center,
    label: damage?.[kind] ? `${name} · ущерб` : name, color: damage?.[kind] ? "#e6a180" : "#a88761", annotation: true }))];
  if (settlement.fortifications?.rank) {
    const { rank, layers } = settlement.fortifications;
    const material = layers?.find(({ id }) => id === "outer")?.material ?? settlementWallMaterial(cityId, level, rank, "outer");
    annotations.push({ id: `${cityId}/perimeter`, kind: "landmark", point: settlement.fortifications.label,
      label: `${settlementWallNames[material]} · ур. ${rank}${damage?.walls ? " · ущерб" : ""}`,
      color: damage?.walls ? "#e6a180" : "#c6a378", annotation: true });
  }
  const { port, unique } = settlement;
  if (port) annotations.push({ id: `${cityId}/port`, kind: "landmark", point: port.center,
    label: `${port.condition < 45 ? "Порт закрыт" : ["", "Пристань", "Порт", "Гавань"][port.level]} · ур. ${port.level}${damage?.port ? " · ущерб" : ""}`,
    color: damage?.port ? "#e6a180" : "#77beba", annotation: true });
  if (unique?.center && unique.level) annotations.push({ id: `${cityId}/unique`, kind: "landmark", point: unique.center,
    label: `${unique.name} · ур. ${unique.level}${damage?.unique ? " · ущерб" : ""}`,
    color: damage?.unique ? "#e6a180" : "#ecac55", annotation: true });
  const market = settlement.markets?.at(0);
  const stall = !market && buildings.find(({ kind }) => kind === "market");
  if (market) {
    annotations.push({ id: `${cityId}/market`, kind: "landmark", point: market.center,
      label: `Рынок · ур. ${settlement.marketLevel ?? 1}${damaged("market")}`,
      color: damage?.market ? "#e6a180" : "#a88761", annotation: true });
  } else if (stall) {
    const [a, , b] = stall.footprint;
    annotations.push({ id: `${cityId}/market`, kind: "landmark", point: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      label: "Рынок", color: "#a88761", annotation: true });
  }
  if (breached) annotations.push({ id: `${cityId}/objective`, kind: "landmark", point: settlement.objective,
    label: "Точка удержания", labelAnchor: "center", color: "#F0CB83", radius: COURTYARD_RADIUS / atlas.coordinates.tacticalUnitsPerStep });
  return annotations;
}

function unitList(combat: Combat, location: CombatLocation): UnitView[] {
  if (combat.kind === "land") {
    const { settlement, naturalRelief, fieldCamp } = combat.state.spec;
    const terrain = tacticalSettlementTerrain(location.field, { settlement, cityId: settlement?.cityId, gateOpen: !!location.gate, naturalRelief, fieldCamp });
    return combat.state.units.filter((unit) => battleUnitVisibleTo(combat.state, unit, location.playerSide, terrain)).map((unit) => ({
      id: unit.id, type: unit.kind,
      label: unit.commander ? "Личная охрана" : unit.kind === "L" ? "Мечники" : unit.kind === "H" ? "Тяж. мечники" : LAND_UNITS[unit.kind].name,
      side: unit.side, faction: unit.faction ?? battleFaction(unit.side, location), allied: unit.allied,
      point: unit.position, strength: unit.strength, morale: unit.morale,
      battles: unit.commander ? undefined : unit.battles ?? 0,
      canAct: unit.side === location.playerSide ? battleUnitCanReceiveOrders(unit) : battleUnitCanAct(unit),
      figures: battleUnitFigureLimit(unit), commander: unit.commander?.name, routed: unit.routed,
      cavalry: landUnitIsCavalry(unit.kind),
      closeCombat: combat.state.tick > 0 && battleArcherInMelee(combat.state, unit, terrain),
      wall: battleUnitWallView(combat.state, unit, terrain),
      path: combat.state.pending.find(({ unitId }) => unitId === unit.id)?.path ?? unit.path,
      moving: unit.destination !== null, heading: Math.atan2(unit.facing[0], -unit.facing[1]),
      cover: unit.ambushReady ? "ambush" : terrain.forestAt?.(unit.position) ? "forest" : undefined,
    }));
  }
  return combat.state.ships.map((ship) => ({
    id: ship.id, type: ship.kind, label: NAVAL_SHIPS[ship.kind].name, side: ship.side, faction: battleFaction(ship.side, location),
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

export function CombatView({ combat, location, controls, saveManual, notice, reducedMotion, highQuality, player, campaignId, tutorialHint }: {
  combat: Combat;
  location: CombatLocation;
  controls: CombatControls;
  saveManual?: () => Promise<boolean>;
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
  const [wallAssignment, setWallAssignment] = useState<{ unitId: string; text: string }>();
  const [siegeTarget, setSiegeTarget] = useState<SiegeTarget>();
  const cardRail = useRef<HTMLDivElement>(null);
  const cardGesture = useRef<{ pointer: number; x: number; y: number; ids: Set<string>; moved: boolean } | null>(null);
  const suppressCardClick = useRef(false);
  const units = unitList(combat, location);
  const friendly = units.filter((unit) => unit.side === location.playerSide && !unit.allied);
  const largeRoster = friendly.length > 10;
  const living = friendly.filter(({ canAct }) => canAct);
  const selection = picked?.filter((id) => living.some((unit) => unit.id === id)) ?? living.slice(0, 1).map(({ id }) => id);
  const selected = friendly.find((unit) => selection.includes(unit.id));
  const field = location.field;
  const deploying = combat.stage === "deployment";
  const water = combat.kind === "naval";
  const landBattle = combat.kind === "land" ? combat.state : undefined;
  const landSpec = landBattle?.spec;
  const navalSpec = combat.kind === "naval" ? combat.state.spec : undefined;
  const deployment = useMemo(() => {
    if (!deploying || combat.auto) return;
    const zones = (["attacker", "defender"] as const).map((side) => ({
      friendly: side === location.playerSide,
      outline: landSpec ? battleDeploymentZone(landSpec, side) : navalDeploymentZone(navalSpec!, side),
    }));
    return {
      friendly: zones.find(({ friendly }) => friendly)!.outline,
      onBoard: zones.map(({ friendly, outline }): BoardDeploymentZone => ({
        friendly, outline: outline.map((point) => tacticalToWorld(point, field)),
      })),
    };
  }, [combat.auto, deploying, field, landSpec, location.playerSide, navalSpec]);
  const settlement = landBattle?.spec.settlement;
  const settlementDamage = landBattle?.spec.settlementDamage;
  const naturalRelief = landBattle?.spec.naturalRelief;
  const fieldCamp = landBattle?.spec.fieldCamp;
  const [reliefView, setReliefView] = useState<{ center: Point; key: number }>();
  const siegeSites = landBattle ? battleSiegeSites(landBattle) : [];
  const ownDefender = location.playerSide === "defender";
  const selectedLandUnits = landBattle?.units.filter(({ id }) => selection.includes(id)) ?? [];
  const defenders = ownDefender ? selectedLandUnits.filter(canDefendWall) : [];
  const canTapWall = defenders.length > 0 && siegeSites.some((site) => site.kind === "wall");
  const seekingWall = canTapWall && defenders.some((unit) => !unit.wallStationId && unit.order.type !== "wall"
    && !landBattle?.pending.some(({ unitId, order }) => unitId === unit.id && order.type === "wall"));
  const availableSites = siegeSites.filter((site) => site.kind === "gate" || (ownDefender
    ? canTapWall && tool !== "attack" && site.kind === "wall" && !site.occupant && !site.reservedBy
    : site.kind === "ladder"));
  const gateSites = siegeSites.filter((site) => site.kind === "gate");
  const gatesBreached = gateSites.filter(({ strength }) => !strength).length;
  const wallSections = landBattle ? battleWallSectionSites(landBattle) : [];
  const towers = landBattle ? battleTowerSites(landBattle) : [];
  const siegeAttackers = !deploying && !ownDefender && (wallSections.length || towers.length)
    ? selectedLandUnits.filter(({ kind, commander }) => !commander && landUnitCanAttackWallSection(kind)) : [];
  const activeSiegeOrder = selectedLandUnits.map((unit) => landBattle?.pending.find(({ unitId }) => unitId === unit.id)?.order ?? unit.order)
    .find((order) => order.type === "wall-section" || order.type === "siege-tower");
  const aimed: SiegeTarget | undefined = siegeTarget ?? (activeSiegeOrder?.type === "wall-section" ? { kind: "wall", id: activeSiegeOrder.sectionId }
    : activeSiegeOrder?.type === "siege-tower" ? { kind: "tower", id: activeSiegeOrder.towerId } : undefined);
  const towerTarget = aimed?.kind === "tower";
  const aimedSite = aimed && (towerTarget ? towers : wallSections).find(({ id }) => id === aimed.id);
  const objectiveName = settlement ? "Цитадель" : "Двор";
  const engineer = deploying ? undefined : landBattle?.units.find((unit) => unit.kind === "ENG" && selection.includes(unit.id));
  const supplies = engineer?.supplies ?? BATTLE_ENGINEER_SUPPLIES;
  const buildTool = tool === "stakes" || tool === "earthwork" ? tool : undefined;
  function pageRoster(direction: -1 | 1) {
    const rail = cardRail.current;
    if (rail) rail.scrollBy({ left: direction * rail.clientWidth * .85, behavior: reducedMotion ? "instant" : "smooth" });
  }
  const buildOrder = engineer && landBattle?.pending.find(({ unitId }) => unitId === engineer.id)?.order;
  const construction = engineer?.construction;
  const duration = water ? 3000 : combat.state.spec.kind === "assault" ? 4800 : 3600;
  const stage = combat.auto ? "Авторасчёт" : deploying ? "Расстановка" : controls.playing ? "Бой" : "Пауза";
  const gateStrength = combat.kind === "land" && location.gate ? combat.state.gateStrength : null;
  const moraleNotice = recentMoraleNotice(combat, friendly);
  const ladder = landBattle?.ladders?.find((work) => work.progress < work.required && selection.includes(work.builderId));
  const ascent = selectedLandUnits.find((unit) => unit.wallTraversal?.direction === "assault")?.wallTraversal;
  const resisting = ownDefender && landBattle?.units.some(({ wallTraversal }) => wallTraversal?.contestedBy && selection.includes(wallTraversal.contestedBy));
  const repulsed = landBattle && wallRepulseNotice(landBattle, location.playerSide);
  const wallNotice = ascent?.repelled ? "Нас отбросили со стены."
    : ascent?.contestedBy || resisting ? "Схватка на гребне стены." : repulsed;
  const ladderNotice = ladder ? `Установка лестницы · ${Math.floor(100 * ladder.progress / ladder.required)}%`
    : ascent && !wallNotice ? "Подъём на стену" : undefined;
  const assignmentNotice = wallAssignment && selection.includes(wallAssignment.unitId) ? wallAssignment.text : undefined;
  const breachNotice = landBattle && siegeDamageNotice(landBattle);
  const tacticalNotice = wallNotice ?? breachNotice ?? ladderNotice ?? (notice || assignmentNotice);

  useEffect(() => {
    if (!picked) return;
    try { localStorage.setItem(selectionPrefix, JSON.stringify({ key: selectionKey, picked, grouping })); }
    catch { /* Selection can still be used during this session. */ }
  }, [selectionKey, picked, grouping]);

  useEffect(() => {
    if (!wallAssignment) return;
    const timer = window.setTimeout(() => setWallAssignment(undefined), 1800);
    return () => window.clearTimeout(timer);
  }, [wallAssignment]);

  useEffect(() => {
    if (!siegeTarget?.preview) return;
    const timer = window.setTimeout(() => setSiegeTarget({ id: siegeTarget.id, kind: siegeTarget.kind }), 1500);
    return () => window.clearTimeout(timer);
  }, [siegeTarget]);

  function choose(id: string) {
    if (!living.some((unit) => unit.id === id)) return;
    setPicked(grouping ? selection.includes(id) ? selection.filter((value) => value !== id) : [...selection, id] : [id]);
    setSiegeTarget(undefined);
    if (buildTool) setTool(null);
    cue("selected", player, id);
    const unit = landBattle?.units.find((candidate) => candidate.id === id);
    const canTargetWall = unit && !deploying && !ownDefender && !grouping && !unit.commander && !unit.wallTraversal;
    const hint = canTargetWall && (wallSections.length || towers.length) && landUnitCanAttackWallSection(unit.kind)
      ? "Коснитесь стены или башни, чтобы атаковать."
      : canTargetWall && landBattle?.spec.siege?.walls?.length && landUnitCanClimb(unit.kind)
        ? "Коснитесь стены, чтобы приставить лестницу." : "";
    controls.message(hint);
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
    setSiegeTarget(undefined);
  }

  function finishCardGesture() {
    cardGesture.current = null;
  }

  function order(value: BattleOrder | NavalOrder, unitIds = selection) {
    const subjects = unitIds.filter((id) => living.some((unit) => unit.id === id));
    const accepted = !subjects.length ? 0 : water ? controls.navalOrder(subjects, value as NavalOrder)
      : controls.landOrder(subjects, value as BattleOrder);
    controls.message(accepted ? subjects.length > 1 ? `Приказ принят · ${accepted}/${subjects.length}.` : "Приказ принят."
      : "Приказ недоступен. Проверьте цель и путь.", accepted > 0);
    if (accepted) {
      setSiegeTarget(undefined);
      setTool(null);
      tutorialHint?.dismiss();
    }
    return accepted;
  }

  function manWall(posts: readonly WallPost[]) {
    for (const post of posts) {
      if (post.occupant || post.reservedBy) continue;
      const command: BattleOrder = { type: "wall", stationId: post.id };
      for (const unit of defenders) {
        const accepted = deploying ? controls.deployWall(unit.id, post.id) : controls.landOrder([unit.id], command) > 0;
        if (!accepted) continue;
        if (!grouping) setPicked([unit.id]);
        setTool(null);
        tutorialHint?.dismiss();
        setWallAssignment({ unitId: unit.id, text: deploying ? "Отряд занял пост на стене." : "Отряд идёт к посту на стене." });
        controls.message("", true);
        return;
      }
    }
    controls.message(posts.length === 1 && (posts[0].occupant || posts[0].reservedBy)
      ? "На этот пост уже назначен отряд." : "Здесь нет доступного поста на стене.", false);
  }

  function orderAtSiegeSite(site: SiegeSite) {
    if (site.kind === "wall" && ownDefender) {
      manWall([site]);
      return true;
    }
    const action = siegeActionFor(site, selectedLandUnits, location.playerSide, deploying);
    if (!action) return false;
    if (!action.enabled) {
      controls.message(action.reason, false);
      return true;
    }
    order(action.order);
    return true;
  }

  function placeLadder(wallPoint: Point) {
    if (!landBattle) return;
    const foot = selectedLandUnits.filter((unit) => !unit.commander && landUnitCanClimb(unit.kind));
    if (!foot.length) { controls.message("Для штурма стены выберите пехоту или инженеров.", false); return; }
    const to = worldToTactical(wallPoint, field);
    const terrain = tacticalSettlementTerrain(field, { settlement, cityId: settlement?.cityId, gateOpen: true, naturalRelief });
    const quotes = foot.map((unit) => ({ unit, quote: battleLadderQuote(landBattle, unit.id, to, terrain) }));
    const eligible = quotes.filter(({ quote }) => quote.entry);
    if (!eligible.length) { controls.message(quotes[0].quote.error ?? "Участок недоступен.", false); return; }
    const accepted = controls.landOrder(eligible.map(({ unit }) => unit.id), { type: "deploy-ladder", to });
    const accelerated = eligible.some(({ quote }) => quote.accelerated);
    controls.message(accepted ? accelerated ? "К стене · инженеры ускоряют установку вдвое" : "К стене · установить лестницу и подняться"
      : "Для лестницы нужен свободный подход.", !!accepted);
    if (accepted) setTool(null);
  }

  function deployAt(id: string, point: Point) {
    const accepted = controls.deploy(id, point);
    controls.message(accepted ? "Расстановка подтверждена." : deployment && !deploymentZoneFits(deployment.friendly, point)
      ? "Ставьте войска только в своей зоне расстановки." : "Не хватает места или нет прохода к этой точке.", accepted);
    if (accepted) setTool(null);
    return accepted;
  }

  function mapSelect({ point, markerId, wallPoint, wallId, towerId }: BoardSelection) {
    if (combat.auto) return;
    const hit = units.find((unit) => unit.id === markerId);
    if (hit?.allied && hit.side === location.playerSide) {
      focusRelief(hit.point);
      controls.message(`${factionName(hit.faction)} · Союзный отряд под управлением ИИ.`);
      return;
    }
    const target = hit?.canAct ? hit : undefined;
    const site = markerId && availableSites.find(({ id }) => siegeMarkerId(id) === markerId);
    const tower = towerId && towers.find(({ id }) => id === towerId);
    const tactical = worldToTactical(point, field);
    if (engineer && buildTool) {
      const quote = controls.constructionQuote(engineer.id, buildTool, tactical);
      if (quote?.error) { controls.message(quote.error, false); return; }
      const accepted = controls.landOrder([engineer.id], { type: "build", structure: buildTool, to: tactical });
      controls.message(accepted ? "Позиция отмечена." : "Здесь нельзя поставить заграждение.", accepted > 0);
      if (accepted) setTool(null);
    } else if (site && orderAtSiegeSite(site)) {
      return;
    } else if (tower && siegeAttackers.length) {
      if (tower.strength) order({ type: "siege-tower", towerId: tower.id }, siegeAttackers.map(({ id }) => id));
      else controls.message("Башня уже разрушена.");
      setSiegeTarget({ id: tower.id, kind: "tower", preview: true });
    } else if (target?.side === location.playerSide && tool !== "move") {
      choose(target.id);
    } else if (wallPoint && landBattle && canTapWall && (tool === null || tool === "deploy")) {
      manWall(nearestBattleWallPosts(landBattle, siegeSites, worldToTactical(wallPoint, field)));
    } else if (deploying && selected && (tool === "deploy" || !water && !markerId)) {
      deployAt(selected.id, tactical);
    } else if (tool === "move") {
      order({ type: "move", to: tactical });
    } else if (!deploying && !ownDefender && markerId === "combat-gate" && gateStrength !== 0) {
      order({ type: "gate" });
    } else if (!deploying && target && target.side !== location.playerSide && (!water || tool === "attack")) {
      order({ type: water ? "contest" : "attack", targetId: target.id });
    } else if (wallPoint && !ownDefender && !deploying && selected) {
      const section = wallId && nearestSiegeWallSection(wallSections, wallId, worldToTactical(wallPoint, field));
      if (section && !section.strength) {
        order({ type: "move", to: section.inside, viaBreach: section.id });
        setSiegeTarget({ id: section.id, kind: "wall" });
      } else if (section && siegeAttackers.length) {
        order({ type: "wall-section", sectionId: section.id }, siegeAttackers.map(({ id }) => id));
        setSiegeTarget({ id: section.id, kind: "wall", preview: true });
      } else {
        placeLadder(wallPoint);
      }
    } else if (tool === "attack") {
      controls.message(water ? "Укажите вражеское судно." : siegeAttackers.length
        ? "Укажите отряд, ворота, стену или башню." : "Укажите вражеский отряд или ворота.", false);
    } else if (!water && !deploying && selected) {
      order({ type: "move", to: tactical });
    }
  }

  function arm(next: OrderTool) {
    setTool(next);
    controls.message(next === "move" ? "Коснитесь точки назначения."
      : next === "deploy" ? canTapWall ? "Выберите место в своей зоне или коснитесь стены." : "Выберите свободное место в зелёной зоне."
        : next === "stakes" || next === "earthwork" ? "Коснитесь свободного места рядом с инженерами." : "Выберите цель.");
  }

  function focusRelief(point: Point, arrivedUnits: readonly BattleUnit[] = []) {
    const ready = new Set(arrivedUnits.filter(battleUnitCanReceiveOrders).map(({ id }) => id));
    const ids = living.filter(({ id }) => ready.has(id)).map(({ id }) => id);
    if (ids.length && !combat.auto) { setTool(null); setPicked(ids); setSiegeTarget(undefined); }
    setReliefView((prior) => ({ center: tacticalToWorld(point, field), key: (prior?.key ?? 0) + 1 }));
  }

  const markers: BoardMarker[] = units.filter(({ strength }) => strength > 0).map((unit) => ({
    id: unit.id, kind: water ? "fleet" : "unit", point: tacticalToWorld(unit.point, field), strength: unit.strength,
    side: unit.side === location.playerSide ? "friendly" : "enemy",
    color: factionColor(unit.faction), faction: unit.faction,
    label: unit.allied ? `${unit.label} · ${factionName(unit.faction)} · ${unit.side === location.playerSide ? "Союзники · ИИ" : "Противник"}` : undefined,
    selected: selection.includes(unit.id), unitType: unit.type, moving: unit.moving, heading: unit.heading,
    figures: unit.figures, commander: Boolean(unit.commander), routed: unit.routed, closeCombat: unit.closeCombat, ...unit.wall,
  }));
  const land = landBattle && tacticalSettlementTerrain(field, { settlement, cityId: settlement?.cityId, gateOpen: !!location.gate, naturalRelief, fieldCamp });
  if (landBattle && land) markers.push(...battleStructureMarkers(landBattle, location), ...alliedBattleAnnotations(landBattle, location, land));
  markers.push(...battleSettlementMarkers(settlement, !!gateSites.length || gateStrength === 0, settlementDamage));
  if (landBattle && siegeSites.length) markers.push(...siegeSiteMarkers(availableSites, field, seekingWall));
  else if (location.gate) markers.push({ id: "combat-gate", kind: "gate", point: location.gate.point, label: "Ворота", color: "#F0C777", strength: gateStrength ?? 0 });
  if (aimedSite) {
    const damaged = aimedSite.strength < aimedSite.capacity;
    const label = !aimedSite.strength ? (towerTarget ? "Руины" : "Брешь")
      : damaged ? `${Math.ceil(aimedSite.strength)}/${aimedSite.capacity}` : aimed?.preview ? "Цель орудий" : undefined;
    if (label) markers.push({
      id: `siege-target/${aimedSite.id}`, kind: "landmark", point: tacticalToWorld(aimedSite.point, field),
      color: aimedSite.strength ? "#F0C777" : "#afcc8b", annotation: true, prominent: true,
      label, labelAnchor: "above", elevation: aimedSite.strength ? aimedSite.elevation : 0,
    });
  }
  if (water) markers.push({
    id: "combat-circle", kind: "landmark", point: tacticalToWorld(combat.state.spec.meeting, field), label: "Контроль круга", color: "#E6CF9B", radius: 6,
  });
  const planned = selected?.path?.length ? [selected.point, ...selected.path].map((point) => tacticalToWorld(point, field)) : undefined;
  const modeName = water ? "Морской бой" : gateStrength !== null ? "Штурм" : "Полевой бой";
  const courtTicks = combat.kind === "land" ? combat.state.courtyardTicks : 0;

  return <section className={`realm-combat${reducedMotion && !combat.state.result ? " realm-combat-dissolve" : ""}`} aria-label="Поле сражения">
    <div className="realm-combat-board">
      <Board mode="battle" center={reliefView?.center} cameraKey={reliefView?.key} viewKey={`realm/battle/${selectionKey}`}
        bounds={{ minX: field.origin[0], minY: field.origin[1], maxX: field.origin[0] + field.size[0], maxY: field.origin[1] + field.size[1] }}
        markers={markers} settlement={settlement} settlementDamage={settlementDamage}
        wallSectionStrengths={landBattle?.wallSectionStrengths} towerStrengths={landBattle?.towerStrengths}
        naturalRelief={naturalRelief} fieldCamp={fieldCamp}
        route={planned} deploymentZones={deployment?.onBoard} paused={!controls.playing || reducedMotion} showZoomControls onSelect={mapSelect}
        renderProfile={highQuality ? "high" : "basic"} adaptiveQuality
        pickMode={combat.auto ? "none" : tool === "move" || (tool === "deploy" && !canTapWall) || (buildTool && engineer) ? "point"
          : tool === "attack" && (water || ownDefender) ? "target" : siegeAttackers.length ? "siege" : !water ? "direct" : "markers"}
        dragDeployment={deploying && tool === "deploy"}
        onDeploy={deploying && tool === "deploy" && !combat.auto ? ({ markerId, point }) => {
          if (!markerId || !living.some(({ id }) => id === markerId)) return;
          if (deployAt(markerId, worldToTactical(point, field))) setPicked([markerId]);
        } : undefined} />
    </div>
    {tutorialHint && <aside className="realm-hint realm-battle-hint">
      <b>Обучение</b><p>{tutorialHint.text}</p>
      <Button onClick={tutorialHint.dismiss}>Понятно</Button><Button onClick={tutorialHint.disable}>Без подсказок</Button>
    </aside>}
    <div className="combat-top">
      <div className="combat-objective">
        <b>{location.label}</b><span>{modeName} · {stage}</span>
      </div>
      {water ? <div className="combat-objective"><b>Круг {(Math.max(combat.state.holdTicks.attacker, combat.state.holdTicks.defender) / 20).toFixed(1)} / 20 с</b>
        <span>Вес {combat.state.weight.attacker} : {combat.state.weight.defender}</span>
        {!controls.playing && !deploying && <span>Обмен через {((20 - combat.state.tick % 20) / 20).toFixed(1)} с</span>}</div>
        : gateSites.length ? <div className="combat-objective siege-overview" role="group" aria-label="Состояние укреплений">
          <b>Открыто ворот {gatesBreached}/{gateSites.length}</b>
          <span className="siege-overview-track" aria-hidden="true">{gateSites.map((gate) => <progress key={gate.id}
            data-breached={!gate.strength || undefined} value={gate.strength} max={gate.capacity} />)}</span>
          {courtTicks > 0 && <span>{objectiveName} {Math.floor(courtTicks / 20)}/10 с</span>}
        </div>
        : gateStrength !== null && <div className="combat-objective"><b>{gateStrength > 0 ? `Ворота ${gateStrength}/100` : `${objectiveName} ${Math.floor(courtTicks / 20)}/10 с`}</b>
          <progress aria-label={gateStrength > 0 ? "Прочность ворот" : settlement ? "Удержание цитадели" : "Удержание двора"}
            value={gateStrength || courtTicks / 2} max={100} /></div>}
      {landBattle && <BattleReinforcements state={landBattle} location={location} onFocus={focusRelief} />}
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
      {tacticalNotice && <span className="combat-message" role={ladderNotice && !wallNotice ? undefined : "status"}>
        {tacticalNotice}
      </span>}
      {moraleNotice && <span className="combat-message combat-morale-message" role="status">{moraleNotice}</span>}
      {!tacticalNotice && !moraleNotice && seekingWall && (tool === null || tool === "deploy")
        && <span className="combat-message">Коснитесь стены или метки, чтобы занять пост.</span>}
      {!tacticalNotice && !moraleNotice && !seekingWall && selected?.cover && <span className="combat-message">{selected.cavalry ? "В лесу конница медленнее и слабее."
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
      {selected?.battles !== undefined && selection.length === 1 && <span className="combat-message">
        {unitExperienceLabel(selected.battles).detail}
      </span>}
      <div className="combat-roster-rail" data-large={largeRoster || undefined}>
        {largeRoster && <Button className="combat-roster-page" aria-label="Предыдущие отряды" onClick={() => pageRoster(-1)}><Icon name="arrow" /></Button>}
        <div ref={cardRail} className="unit-cards combat-cards" data-grouping={grouping || undefined} aria-label={water ? "Ваши суда" : "Ваши отряды"}
        onPointerDown={startCardGesture} onPointerMove={extendCardGesture} onPointerUp={finishCardGesture}
        onPointerCancel={finishCardGesture} onPointerLeave={finishCardGesture}>
        {friendly.map((unit) => {
          const figures = unit.figures && unit.figures >= 20 ? Math.ceil(unit.figures * unit.strength / 100) : undefined;
          const selectedCard = selection.includes(unit.id);
          const daggers = selectedCard && unit.closeCombat;
          const experience = unit.battles === undefined ? undefined : unitExperienceLabel(unit.battles);
          return <button key={unit.id} data-unit-id={unit.id} className={`unit-card combat-card-portrait${selectedCard ? " active" : ""}${unit.routed ? " unit-rout" : ""}${unit.commander ? " unit-commander" : ""}`}
            aria-pressed={selectedCard} disabled={!unit.canAct} onClick={() => {
              if (suppressCardClick.current) { suppressCardClick.current = false; return; }
              choose(unit.id);
            }}
            aria-label={`${unit.label}${unit.commander ? ` · ${unit.commander}` : ""} · ${unit.strength}${figures === undefined ? "" : ` · бойцов ${figures} из ${unit.figures}`}${unit.morale === undefined ? ` · вес ${unit.shipWeight} · ${unit.shipTask}` : ` · мораль ${unit.morale}`}${unit.routed ? " · Бежит" : ""}${daggers ? " · Кинжалы" : ""}${experience ? ` · ${experience.detail}` : ""}`}
            title={daggers ? "Кинжалы в ближнем бою" : experience?.detail ?? (unit.shipTask ? `${unit.shipTask} · вес ${unit.shipWeight}` : unit.commander ?? landUnitRole(unit.type)?.detail)}>
            <UnitPortrait kind={unit.type} faction={unit.faction} commander={unit.commander} />
            {daggers && <span className="combat-card-daggers" aria-hidden="true"><Icon name="sword" /></span>}
            {figures !== undefined && <span className="combat-card-figures" aria-hidden="true">{figures}</span>}
            <span className="combat-card-readout"><b>{unit.routed ? "Бежит" : unit.commander ? "Охрана" : landUnitRole(unit.type)?.short ?? unit.label}</b>
              <progress aria-label="Состав" max={100} value={unit.strength} />
              {unit.morale !== undefined && <progress aria-label="Мораль" className="morale" max={100} value={unit.morale} />}
            </span>
          </button>;
        })}
        </div>
        {largeRoster && <Button className="combat-roster-page" aria-label="Следующие отряды" onClick={() => pageRoster(1)}><Icon name="arrow" /></Button>}
      </div>
      {grouping && <span className="combat-selection" role="status">Выбрано: {selection.length}</span>}
    </div>}
    {confirm && <Dialog title="Пауза" onClose={() => setConfirm(false)}>
      <p><Crest id={location.attacker} /> {factionName(location.attacker)} <span> — </span> <Crest id={location.defender} /> {factionName(location.defender)}</p>
      {saveManual && notice && <p role="status">{notice}</p>}
      <div className="action-stack">
        <Button primary onClick={() => setConfirm(false)}>Остаться на поле</Button>
        {saveManual && <ManualSaveAction save={saveManual} />}
        <Button onClick={controls.leave}>{saveManual ? "Сохранить бой и выйти в меню" : "В главное меню"}</Button>
        <Button onClick={() => { setConfirm(false); controls.withdraw(); }}>Уступить поле и отступить</Button>
      </div>
    </Dialog>}
  </section>;
}
