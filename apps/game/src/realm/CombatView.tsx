import { useEffect, useMemo, useRef, useState } from "react";
import {
  atlas, battleArcherInMelee, battleDeploymentZone, battleDurationTicks, battleLadderQuote, battleUnitCanAct, battleUnitCanChangeSpacing,
  battleUnitCanReceiveOrders, battleUnitCanRemount, battleUnitCombatKind, battleUnitFigureLimit, battleUnitFormation, battleUnitIsMounted,
  battleUnitMeleeOpponent, battleUnitPace, battleUnitSpacing, battleUnitVisibleTo, BATTLE_CONSTRUCTIONS,
  BATTLE_ENGINEER_SUPPLIES, BATTLE_TICK_MS, COURTYARD_RADIUS, deploymentZoneFits, isBattleConfigurationOrder, LAND_UNITS,
  landUnitCanAttackWallSection, landUnitCanClimb, landUnitCanDismount,
  navalBattleDurationTicks, navalDeploymentZone, NAVAL_SHIPS, settlementWallMaterial, settlementWallNames, tacticalSettlementTerrain, tacticalToWorld, worldToTactical,
} from "@crownmere/simulation";
import type {
  battleConstructionQuote, BattleConfigurationOrder, BattleOrder, BattleReinforcement, BattleSide, BattleSpec, BattleState, BattleUnit, BattleWindow,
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
  formation?: BattleUnit["formation"];
  pace?: BattleUnit["pace"];
  spacing?: BattleUnit["spacing"];
  canChangeSpacing?: boolean;
  hasMount?: boolean;
  canRemount?: boolean;
  fatigue?: number;
  dismounted?: boolean;
  closeCombat?: boolean;
  meleeTargetId?: string;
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

function pendingAction(state: BattleState, id: string) {
  return state.pending.find(({ unitId, order }) => unitId === id && !isBattleConfigurationOrder(order));
}

function unitList(combat: Combat, location: CombatLocation): UnitView[] {
  if (combat.kind === "land") {
    const { settlement, naturalRelief, fieldCamp } = combat.state.spec;
    const terrain = tacticalSettlementTerrain(location.field, { settlement, cityId: settlement?.cityId, gateOpen: !!location.gate, naturalRelief, fieldCamp });
    return combat.state.units.filter((unit) => battleUnitVisibleTo(combat.state, unit, location.playerSide, terrain)).map((unit) => {
      let formation = battleUnitFormation(unit);
      let pace = battleUnitPace(unit);
      let spacing = battleUnitSpacing(unit);
      let dismounted = unit.dismounted;
      for (const { unitId, order } of combat.state.pending) {
        if (unitId !== unit.id) continue;
        if (order.type === "formation") formation = order.formation;
        if (order.type === "pace") pace = order.pace;
        if (order.type === "spacing") spacing = order.spacing;
        if (order.type === "dismount") dismounted = true;
        if (order.type === "remount") dismounted = undefined;
      }
      const currentStance = dismounted === unit.dismounted ? unit : { ...unit, dismounted };
      const canChangeSpacing = battleUnitCanChangeSpacing(currentStance);
      const hasMount = landUnitCanDismount(unit.kind);
      return {
        id: unit.id, type: unit.kind,
        label: unit.commander ? "Личная охрана" : unit.kind === "L" ? "Мечники" : unit.kind === "H" ? "Тяж. мечники" : LAND_UNITS[unit.kind].name,
        side: unit.side, faction: unit.faction ?? battleFaction(unit.side, location), allied: unit.allied,
        point: unit.position, strength: unit.strength, morale: unit.morale,
        battles: unit.commander ? undefined : unit.battles ?? 0,
        canAct: unit.side === location.playerSide ? battleUnitCanReceiveOrders(unit) : battleUnitCanAct(unit),
        figures: battleUnitFigureLimit(unit), commander: unit.commander?.name, routed: unit.routed,
        cavalry: battleUnitIsMounted(currentStance),
        hasMount, canChangeSpacing,
        canRemount: !!(hasMount && dismounted && (!unit.dismounted || battleUnitCanRemount(combat.state, currentStance, terrain))),
        formation, pace, spacing: canChangeSpacing ? spacing : "close", fatigue: unit.fatigue, dismounted,
        closeCombat: combat.state.tick > 0 && battleArcherInMelee(combat.state, unit, terrain),
        meleeTargetId: combat.state.tick > 0 ? battleUnitMeleeOpponent(combat.state, unit, terrain) : undefined,
        wall: battleUnitWallView(combat.state, unit, terrain),
        path: pendingAction(combat.state, unit.id)?.path ?? unit.path,
        moving: unit.destination !== null, heading: Math.atan2(unit.facing[0], -unit.facing[1]),
        cover: unit.ambushReady ? "ambush" : terrain.forestAt?.(unit.position) ? "forest" : undefined,
      };
    });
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
  deployGroup: (ids: string[], point: Point) => number;
  deployWall: (id: string, stationId: string) => boolean;
  landOrder: (ids: string[], order: BattleOrder) => number;
  constructionQuote: (id: string, structure: Construction, point: Point) => ReturnType<typeof battleConstructionQuote> | undefined;
  navalOrder: (ids: string[], order: NavalOrder) => number;
  message: (value: string, ok?: boolean) => void;
}

const selectionPrefix = "crownmere.combat-selection";

function readSelection(key: string): string[] | null {
  try {
    const stored = JSON.parse(localStorage.getItem(selectionPrefix) ?? "{}");
    const selection = stored?.key === key ? stored.picked : null;
    return Array.isArray(selection) && selection.every((id) => typeof id === "string") ? selection : null;
  } catch {
    return null;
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
  const [picked, setPicked] = useState(() => readSelection(selectionKey));
  const [boxSelection, setBoxSelection] = useState(false);
  const [buildTool, setBuildTool] = useState<Construction>();
  const [confirm, setConfirm] = useState(false);
  const [wallAssignment, setWallAssignment] = useState<{ unitId: string; text: string }>();
  const [siegeTarget, setSiegeTarget] = useState<SiegeTarget>();
  const cardRail = useRef<HTMLDivElement>(null);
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
  const selectedViews = living.filter(({ id }) => selection.includes(id));
  const defenders = ownDefender ? selectedLandUnits.filter(canDefendWall) : [];
  const canTapWall = defenders.length > 0 && siegeSites.some((site) => site.kind === "wall");
  const seekingWall = canTapWall && defenders.some((unit) => !unit.wallStationId && unit.order.type !== "wall"
    && !landBattle?.pending.some(({ unitId, order }) => unitId === unit.id && order.type === "wall"));
  const availableSites = siegeSites.filter((site) => site.kind === "gate" || (ownDefender
    ? canTapWall && site.kind === "wall" && !site.occupant && !site.reservedBy
    : site.kind === "ladder"));
  const gateSites = siegeSites.filter((site) => site.kind === "gate");
  const gatesBreached = gateSites.filter(({ strength }) => !strength).length;
  const wallSections = landBattle ? battleWallSectionSites(landBattle) : [];
  const towers = landBattle ? battleTowerSites(landBattle) : [];
  const siegeAttackers = !deploying && !ownDefender && (wallSections.length || towers.length)
    ? selectedLandUnits.filter(({ kind, commander }) => !commander && landUnitCanAttackWallSection(kind)) : [];
  const activeSiegeOrder = landBattle && selectedLandUnits.map((unit) => pendingAction(landBattle, unit.id)?.order ?? unit.order)
    .find((order) => order.type === "wall-section" || order.type === "siege-tower");
  const aimed: SiegeTarget | undefined = siegeTarget ?? (activeSiegeOrder?.type === "wall-section" ? { kind: "wall", id: activeSiegeOrder.sectionId }
    : activeSiegeOrder?.type === "siege-tower" ? { kind: "tower", id: activeSiegeOrder.towerId } : undefined);
  const towerTarget = aimed?.kind === "tower";
  const aimedSite = aimed && (towerTarget ? towers : wallSections).find(({ id }) => id === aimed.id);
  const objectiveName = settlement ? "Цитадель" : "Двор";
  const engineer = deploying ? undefined : landBattle?.units.find((unit) => unit.kind === "ENG" && selection.includes(unit.id));
  const supplies = engineer?.supplies ?? BATTLE_ENGINEER_SUPPLIES;
  const nextFormation = selectedViews.every((unit) => unit.formation === "column") ? "line" : "column";
  const nextPace = selectedViews.every((unit) => unit.pace === "run") ? "walk" : "run";
  const infantry = selectedViews.filter(({ canChangeSpacing }) => canChangeSpacing);
  const nextSpacing = infantry.every((unit) => unit.spacing === "loose") ? "close" : "loose";
  const horsemen = selectedViews.filter(({ hasMount }) => hasMount);
  const mountOrder = horsemen.some(({ cavalry }) => cavalry) ? "dismount" : "remount";
  const mountIds = horsemen.filter((unit) => mountOrder === "remount" ? unit.canRemount : unit.cavalry && !unit.wall?.climbing && !unit.wall?.wallStationId)
    .map(({ id }) => id);
  const fatigue = selectedLandUnits.length
    ? Math.round(selectedLandUnits.reduce((total, unit) => total + (unit.fatigue ?? 0), 0) / selectedLandUnits.length) : 0;
  function pageRoster(direction: -1 | 1) {
    const rail = cardRail.current;
    if (rail) rail.scrollBy({ left: direction * rail.clientWidth * .85, behavior: reducedMotion ? "instant" : "smooth" });
  }
  const buildOrder = engineer && landBattle && pendingAction(landBattle, engineer.id)?.order;
  const construction = engineer?.construction;
  const duration = combat.kind === "naval" ? navalBattleDurationTicks(combat.state.spec) : battleDurationTicks(combat.state.spec);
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
    try { localStorage.setItem(selectionPrefix, JSON.stringify({ key: selectionKey, picked })); }
    catch { /* Selection can still be used during this session. */ }
  }, [selectionKey, picked]);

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
    setPicked([id]);
    setBoxSelection(false);
    setSiegeTarget(undefined);
    setBuildTool(undefined);
    cue("selected", player, id);
    const unit = landBattle?.units.find((candidate) => candidate.id === id);
    const canTargetWall = unit && !deploying && !ownDefender && !unit.commander && !unit.wallTraversal;
    const hint = canTargetWall && (wallSections.length || towers.length) && landUnitCanAttackWallSection(unit.kind)
      ? "Коснитесь стены или башни, чтобы атаковать."
      : canTargetWall && landBattle?.spec.siege?.walls?.length && landUnitCanClimb(battleUnitCombatKind(unit))
        ? "Коснитесь стены, чтобы приставить лестницу." : "";
    controls.message(hint);
  }

  function chooseBox(ids: readonly string[]) {
    const eligible = living.filter(({ id }) => ids.includes(id)).map(({ id }) => id);
    setPicked(eligible);
    setBoxSelection(false);
    setSiegeTarget(undefined);
    controls.message(eligible.length ? "" : "В рамке нет ваших отрядов.");
    if (eligible.length) cue("selected", player, eligible[0]);
  }

  function order(value: BattleOrder | NavalOrder, unitIds = selection) {
    const subjects = unitIds.filter((id) => living.some((unit) => unit.id === id));
    const accepted = !subjects.length ? 0 : water ? controls.navalOrder(subjects, value as NavalOrder)
      : controls.landOrder(subjects, value as BattleOrder);
    controls.message(accepted ? subjects.length > 1 ? `Приказ принят · ${accepted}/${subjects.length}.` : "Приказ принят."
      : "Приказ недоступен. Проверьте цель и путь.", accepted > 0);
    if (accepted) {
      setSiegeTarget(undefined);
      setBuildTool(undefined);
      tutorialHint?.dismiss();
    }
    return accepted;
  }

  function configure(value: BattleConfigurationOrder, ids = selection) {
    setBoxSelection(false);
    setBuildTool(undefined);
    const accepted = controls.landOrder(ids, value);
    if (!accepted) controls.message("Приказ недоступен для этого отряда.", false);
    else if (value.type === "dismount") controls.message(accepted > 1 ? "Всадники спешились." : "Отряд спешился.", true);
    else if (value.type === "remount") controls.message("Всадники снова в седле.", true);
    else if (value.type === "spacing") controls.message(value.spacing === "loose"
      ? "Рассредоточились · меньше потерь от обстрела, слабее в рукопашной."
      : "Сомкнули строй · сильнее в рукопашной, уязвимее под обстрелом.", true);
    else if (buildTool) controls.message("");
  }

  function manWall(posts: readonly WallPost[]) {
    for (const post of posts) {
      if (post.occupant || post.reservedBy) continue;
      const command: BattleOrder = { type: "wall", stationId: post.id };
      for (const unit of defenders) {
        const accepted = deploying ? controls.deployWall(unit.id, post.id) : controls.landOrder([unit.id], command) > 0;
        if (!accepted) continue;
        setBuildTool(undefined);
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
    const foot = selectedLandUnits.filter((unit) => !unit.commander && landUnitCanClimb(battleUnitCombatKind(unit)));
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
    if (accepted) tutorialHint?.dismiss();
  }

  function deployAt(id: string, point: Point) {
    const accepted = controls.deploy(id, point);
    controls.message(accepted ? "Расстановка подтверждена." : deployment && !deploymentZoneFits(deployment.friendly, point)
      ? "Ставьте войска только в своей зоне расстановки." : "Не хватает места или нет прохода к этой точке.", accepted);
    return accepted;
  }

  function deployGroupAt(point: Point) {
    const placed = controls.deployGroup(selection, point);
    controls.message(placed ? "Расстановка подтверждена." : "Для строя нужно свободное место внутри своей зоны расстановки.", placed > 0);
  }

  function mapSelect({ point, markerId, wallPoint, wallId, towerId }: BoardSelection) {
    if (combat.auto || boxSelection) return;
    const hit = units.find((unit) => unit.id === markerId);
    const site = markerId && availableSites.find(({ id }) => siegeMarkerId(id) === markerId);
    const tower = towerId && towers.find(({ id }) => id === towerId);
    const tactical = worldToTactical(point, field);
    if (engineer && buildTool) {
      const quote = controls.constructionQuote(engineer.id, buildTool, tactical);
      if (quote?.error) { controls.message(quote.error, false); return; }
      const accepted = controls.landOrder([engineer.id], { type: "build", structure: buildTool, to: tactical });
      controls.message(accepted ? "Позиция отмечена." : "Здесь нельзя поставить заграждение.", accepted > 0);
      if (accepted) setBuildTool(undefined);
    } else if (hit?.side === location.playerSide && hit.allied) {
      focusRelief(hit.point);
      controls.message(`${factionName(hit.faction)} · Союзный отряд под управлением ИИ.`);
    } else if (hit?.side === location.playerSide && hit.canAct) {
      choose(hit.id);
    } else if (!deploying && selected && hit && hit.side !== location.playerSide && hit.strength > 0) {
      order({ type: water ? "contest" : "attack", targetId: hit.id });
    } else if (site && orderAtSiegeSite(site)) {
      return;
    } else if (tower && siegeAttackers.length) {
      if (tower.strength) order({ type: "siege-tower", towerId: tower.id }, siegeAttackers.map(({ id }) => id));
      else controls.message("Башня уже разрушена.");
      setSiegeTarget({ id: tower.id, kind: "tower", preview: true });
    } else if (wallPoint && landBattle && canTapWall) {
      manWall(nearestBattleWallPosts(landBattle, siegeSites, worldToTactical(wallPoint, field)));
    } else if (!selected) {
      return;
    } else if (deploying) {
      if (selection.length === 1) deployAt(selected.id, tactical);
      else deployGroupAt(tactical);
    } else if (!ownDefender && markerId === "combat-gate" && gateStrength !== 0) {
      order({ type: "gate" });
    } else if (wallPoint && !ownDefender) {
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
    } else if (water && markerId === "combat-circle") {
      order({ type: "circle" });
    } else {
      order({ type: "move", to: tactical });
    }
  }

  function focusRelief(point: Point, arrivedUnits: readonly BattleUnit[] = []) {
    const ready = new Set(arrivedUnits.filter(battleUnitCanReceiveOrders).map(({ id }) => id));
    const ids = living.filter(({ id }) => ready.has(id)).map(({ id }) => id);
    if (ids.length && !combat.auto) {
      setBuildTool(undefined);
      setPicked(ids);
      setSiegeTarget(undefined);
      setBoxSelection(false);
    }
    setReliefView((prior) => ({ center: tacticalToWorld(point, field), key: (prior?.key ?? 0) + 1 }));
  }

  const markers: BoardMarker[] = units.filter(({ strength }) => strength > 0).map((unit) => ({
    id: unit.id, kind: water ? "fleet" : "unit", point: tacticalToWorld(unit.point, field), strength: unit.strength,
    side: unit.side === location.playerSide ? "friendly" : "enemy",
    color: factionColor(unit.faction), faction: unit.faction,
    label: unit.allied ? `${unit.label} · ${factionName(unit.faction)} · ${unit.side === location.playerSide ? "Союзники · ИИ" : "Противник"}` : undefined,
    selected: selection.includes(unit.id), unitType: unit.type, moving: unit.moving, heading: unit.heading,
    selectionEligible: unit.side === location.playerSide && !unit.allied && unit.canAct,
    figures: unit.figures, commander: Boolean(unit.commander), routed: unit.routed, closeCombat: unit.closeCombat, meleeTargetId: unit.meleeTargetId,
    formation: unit.formation, pace: unit.pace, spacing: unit.spacing, dismounted: unit.dismounted, ...unit.wall,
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
        fallen={landBattle && { batches: landBattle.fallen, attacker: location.attacker, defender: location.defender }}
        wallSectionStrengths={landBattle?.wallSectionStrengths} towerStrengths={landBattle?.towerStrengths}
        naturalRelief={naturalRelief} fieldCamp={fieldCamp}
        route={planned} deploymentZones={deployment?.onBoard} paused={!controls.playing || reducedMotion} showZoomControls onSelect={mapSelect}
        renderProfile={highQuality ? "high" : "basic"} adaptiveQuality
        pickMode={combat.auto ? "none" : buildTool && engineer ? "point" : siegeAttackers.length ? "siege" : "direct"}
        boxSelection={boxSelection && !combat.auto} onBoxSelection={chooseBox}
        dragDeployment={deploying && !combat.auto && !boxSelection}
        onDeploy={deploying && !boxSelection && !combat.auto ? ({ markerId, point }) => {
          const dragged = living.find(({ id }) => id === markerId);
          if (!dragged) return;
          const target = worldToTactical(point, field);
          if (selection.length > 1 && selection.includes(dragged.id)) {
            const center = selectedViews.reduce<Point>(([x, y], unit) => [
              x + unit.point[0] / selectedViews.length, y + unit.point[1] / selectedViews.length,
            ], [0, 0]);
            deployGroupAt([target[0] + center[0] - dragged.point[0], target[1] + center[1] - dragged.point[1]]);
          } else if (deployAt(dragged.id, target)) {
            setPicked([dragged.id]);
          }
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
        {deploying ? <Button primary aria-label="Начать бой" onClick={() => {
          setBoxSelection(false);
          controls.start();
        }}><Icon name="play" /><span>Начать</span></Button> : <>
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
      {boxSelection ? <span className="combat-message" role="status">Обведите войска на карте.</span>
        : tacticalNotice && <span className="combat-message" role={ladderNotice && !wallNotice ? undefined : "status"}>
        {tacticalNotice}
      </span>}
      {moraleNotice && <span className="combat-message combat-morale-message" role="status">{moraleNotice}</span>}
      {!boxSelection && !tacticalNotice && !moraleNotice && seekingWall && !buildTool
        && <span className="combat-message">Коснитесь стены или метки, чтобы занять пост.</span>}
      {!boxSelection && !tacticalNotice && !moraleNotice && !seekingWall && selected?.cover && <span className="combat-message">{selected.cavalry ? "В лесу конница медленнее и слабее."
        : selected.cover === "ambush" ? "Засада готова" : "Удерживайте отряд в лесу для засады."}</span>}
      {deploying && selected && !boxSelection && !tacticalNotice && !moraleNotice && !seekingWall && !selected.cover
        && <span className="combat-message">Коснитесь своей зоны, чтобы поставить войска.</span>}
      <div className="combat-order-rail">
        <div className="orders combat-orders" role="group" aria-label="Приказы">
          {!deploying && <button type="button" disabled={!selected} onClick={() => {
            setBoxSelection(false);
            setBuildTool(undefined);
            order({ type: "hold" });
          }}><span className="combat-stop-mark" aria-hidden="true" />Стоп</button>}
          <button type="button" aria-pressed={boxSelection} className={boxSelection ? "active" : ""}
            aria-label={water ? "Выделить суда рамкой" : "Выделить отряды рамкой"} onClick={() => {
              setBoxSelection(!boxSelection);
              setBuildTool(undefined);
              controls.message("");
            }}><span className="combat-box-mark" aria-hidden="true" />Выделить</button>
          {!water && selected && <>
            <button type="button" className="combat-formation-command" onClick={() => configure({ type: "formation", formation: nextFormation })}>
              <span className="combat-formation-mark" data-formation={nextFormation} aria-hidden="true" />
              {nextFormation === "line" ? "Шеренга" : "Колонна"}
            </button>
            <button type="button" className="combat-pace-command" onClick={() => configure({ type: "pace", pace: nextPace })}>
              <Icon name="boot" />{nextPace === "walk" ? "Шаг" : "Бег"}
            </button>
            {!!infantry.length && <button type="button" className="combat-spacing-command"
              onClick={() => configure({ type: "spacing", spacing: nextSpacing }, infantry.map(({ id }) => id))}>
              <span className="combat-spacing-mark" data-spacing={nextSpacing} aria-hidden="true" />
              {nextSpacing === "loose" ? "Рассредоточить" : "Сомкнуть строй"}
            </button>}
            {!!horsemen.length && <button type="button" className="combat-mount-command" disabled={!mountIds.length}
              title={mountOrder === "remount" ? "Сесть в седло на земле вне ближнего боя" : undefined}
              onClick={() => configure({ type: mountOrder }, mountIds)}>
              <Icon name="cavalry" />{mountOrder === "dismount" ? "Спешиться" : "В седло"}
            </button>}
          </>}
          {engineer && <div className="combat-engineering" role="group" aria-label="Укрепления">
            <div className="combat-construction-state">
              <strong>Материалы {supplies}</strong>
              {construction && <span>{BATTLE_CONSTRUCTIONS[construction.kind].name} · {Math.ceil((construction.completeTick - combat.state.tick) * BATTLE_TICK_MS / 1000)} с</span>}
              {!construction && buildOrder?.type === "build" && <span>Приказ на строительство</span>}
            </div>
            {constructionTools.map((kind) => <button type="button" key={kind} aria-pressed={buildTool === kind}
              className={buildTool === kind ? "active" : ""}
              disabled={!!construction || buildOrder?.type === "build" || supplies < BATTLE_CONSTRUCTIONS[kind].cost}
              onClick={() => {
                const next = buildTool === kind ? undefined : kind;
                setBuildTool(next);
                setBoxSelection(false);
                controls.message(next ? "Коснитесь свободного места для заграждения." : "");
              }}><Icon name={kind} />{BATTLE_CONSTRUCTIONS[kind].name}</button>)}
          </div>}
        </div>
      </div>
      <div className="combat-roster-rail" data-large={largeRoster || undefined}>
        {largeRoster && <Button className="combat-roster-page" aria-label="Предыдущие отряды" onClick={() => pageRoster(-1)}><Icon name="arrow" /></Button>}
        <div ref={cardRail} className="unit-cards combat-cards" aria-label={water ? "Ваши суда" : "Ваши отряды"}>
        {friendly.map((unit) => {
          const figures = unit.figures && unit.figures >= 20 ? Math.ceil(unit.figures * unit.strength / 100) : undefined;
          const selectedCard = selection.includes(unit.id);
          const daggers = selectedCard && unit.closeCombat;
          const experience = unit.battles === undefined ? undefined : unitExperienceLabel(unit.battles);
          return <button key={unit.id} data-unit-id={unit.id} className={`unit-card combat-card-portrait${selectedCard ? " active" : ""}${unit.routed ? " unit-rout" : ""}${unit.commander ? " unit-commander" : ""}`}
            aria-pressed={selectedCard} disabled={!unit.canAct} onClick={() => choose(unit.id)}
            aria-label={`${unit.label}${unit.commander ? ` · ${unit.commander}` : ""} · ${unit.strength}${figures === undefined ? "" : ` · бойцов ${figures} из ${unit.figures}`}${unit.morale === undefined ? ` · вес ${unit.shipWeight} · ${unit.shipTask}` : ` · мораль ${unit.morale}`}${unit.fatigue ? ` · усталость ${Math.round(unit.fatigue)}%` : ""}${unit.dismounted ? " · Спешились" : ""}${unit.routed ? " · Бежит" : ""}${daggers ? " · Кинжалы" : ""}${experience ? ` · ${experience.detail}` : ""}`}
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
      {(selection.length > 1 || fatigue > 0) && <div className="combat-selection-readout">
        {selection.length > 1 && <span className="combat-selection" role="status">Выбрано: {selection.length}</span>}
        {fatigue > 0 && <span className="combat-selection combat-fatigue">Усталость {fatigue}%</span>}
      </div>}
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
