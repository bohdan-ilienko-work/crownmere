import { Forecast } from "./BattleWeather";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  atlas, availableSkills, BATTLE_COMMANDER_GUARD, BATTLE_TICK_MS, cityDevelopment, cityGateCapacity, cityIrrigationCondition, cityProduction, cityProvision, commodityNames,
  diplomaticStatus, forecastRealmIncome, forecastRealmTrade, heroForGroup, imperialCapitalId, LAND_UNITS,
  NAVAL_SHIPS, nextRealmOpener, realmAssaultProblem, realmSortieProblem, realmCityCanEnterWithoutBattle, realmCityDamage, realmCityKind, realmCityYield, realmDiplomacyActor,
  planRealmAgentMarch, REALM_AGENT_RULES, realmAgentList, realmArmyLoyalty, realmCityTaxes, realmTaxRateNames,
  realmIrrigationRaidProblem, realmPortBlockaders,
  realmFleetCargo, realmFleetTransportCapacity, realmFleetTransportLoad, realmPassageDecision, realmPassageLocked, realmOccupationDecision, realmRestorationCandidates, realmTradeRoutes, tradeInterceptRange,
  forecastRealmMarch, forecastRealmFleetMarch,
  provinceCommodities, provinceSpecialty, provinceStock, realmCitiesIntel, realmSightAreas, realmProvinceEventChoices,
  realmVictoryProvinces, realmVictoryRounds, tacticalToWorld, unitExperienceRanks, willowBridge, willowFord, worldIslands, worldTerrainVersion,
} from "@crownmere/simulation";
import type { BattleReinforcement, Point, RealmAction, RealmAgent, RealmState } from "@crownmere/simulation";
import toadWarlord from "../assets/toad-warlord.webp";
import { Icon } from "../icons";
import { currentLanguage } from "../locales/language";
import { translate } from "../locales/messages";
import { UnitPortrait } from "./UnitPortrait";
import { BATTLE_APPROACH_MS, Board } from "../view/Board";
import type { BoardMarker, BoardSelection, CampaignCityProfile } from "../view/Board";
import { battleFaction, CombatView, friendlyBattleWaves, remainingTime } from "./CombatView";
import type { CombatLocation } from "./CombatView";
import { ArchivedBattleReport, BattleReport } from "./BattleReport";
import { battleReasons, battleReportLabel, chronicleBattleLocation, outcome } from "./battle-report";
import { campaignBattleMonuments } from "./battle-monuments";
import { Commander, Council, IncomingCouncil } from "./Council";
import { PassageDecision, TradeRoutes, routeDistance } from "./CampaignRoutes";
import { CampaignArtwork } from "./CampaignArtwork";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { Chronicle, EventDecision } from "./Chronicle";
import { ConquestDecision, RestorationDecision } from "./ConquestDecision";
import { CampaignCodex } from "./CampaignCodex";
import { TaxPolicy } from "./TaxPolicy";
import { CampaignOpening } from "./CampaignOpening";
import { ForeignRelations } from "./ForeignRelations";
import { Dynasty } from "./Dynasty";
import { CityServices, Deficit, GroupRoster } from "./Services";
import type { Group } from "./Services";
import { CityDamage } from "./CityDamage";
import { ArmyRecruitment } from "./Training";
import { Forces } from "./Forces";
import { Button, Crest, Dialog, factionColor, factionName, GulkaPortrait, Preferences, provinceName } from "./ui";
import type { Settings } from "./settings";
import type { RealmSession } from "./useRealm";
import { BattleReplay } from "./Replay";
import { CargoTransfers, FleetPorts, TransportOrders } from "./Transport";
import { IntelCrest, intelOwnerName, intelSourceName } from "./Intel";
import { AgentsPanel, agentSigns, agentStatus, agentSupport } from "./Agents";
import { PortSecurity, portBlockadeLabel } from "./PortSecurity";
import { cue } from "./audio";
import { ManualSaveAction } from "./ManualSaveAction";
import "./campaign-hud.css";
import "./campaign-context.css";

type Focus = { kind: "none" | "city" | "friendly" | "enemy" | "bridge" | "ford" | "agent"; id: string };
type Overlay =
  | { kind: "menu" | "settings" | "ledger" | "journal" | "victory" | "turn" | "help" | "cities" | "dynasty" }
  | { kind: "taxes"; cityId?: string }
  | { kind: "forces"; type: Group["type"] }
  | { kind: "fleet-ports"; fleetId: string }
  | { kind: "fleet-cargo"; fleetId: string }
  | { kind: "embark"; portId: string; armyId: string }
  | { kind: "disembark"; portId: string; fleetId: string }
  | { kind: "agents"; agentId?: string; targetId?: string; armyId?: string }
  | { kind: "port-security"; portId: string; groupId?: string }
  | { kind: "trade-routes"; routeId?: string; groupId?: string }
  | { kind: "council"; id?: number }
  | { kind: "service" | "hero" | "roster" | "recruit-army" | "restoration" | "battle-monument"; id: string };
type AgentRoute = { id: string; target?: { point: Point; label: string } };
const numberStyle = { maximumFractionDigits: 1 };
const numbers = {
  ru: new Intl.NumberFormat("ru", numberStyle), en: new Intl.NumberFormat("en", numberStyle), uk: new Intl.NumberFormat("uk", numberStyle),
};
const fmt = (value: number) => numbers[currentLanguage()].format(value);
const cityLabel = { capital: "Capital port", settlement: "Free settlement", marketTown: "Trading town", hamlet: "Hamlet" };
const pointDistance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const compass = ["North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest"];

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
    label: battleReportLabel({ ...encounter, cityId: encounter.portId }),
  };
  return {
    ...view, field: encounter.field, label: battleReportLabel(encounter),
    gate: encounter.battle.gate ? { point: tacticalToWorld(encounter.battle.gate.position, encounter.field) } : undefined,
  };
}

function ReliefBriefingRow({ wave, location, from }: { wave: BattleReinforcement; location: CombatLocation; from: Point }) {
  const faction = wave.faction ?? battleFaction(wave.side, location);
  const names = new Map<string, number>();
  for (const unit of wave.units) {
    const name = unit.commander ? "Bodyguard" : LAND_UNITS[unit.kind].name;
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  return <div className="combat-relief-row" data-allied={wave.allied || undefined}>
    {wave.allied ? <Crest id={faction} /> : <Icon name="flag" />}
    <span><b>{wave.name}{wave.allied ? `  · ${factionName(faction)} · AI` : ""}</b>
      <small>{[...names].map(([name, count]) => `${translate(name)} ×${count}`).join(" · ")}</small>
      <small>{retreatHeading(from, tacticalToWorld(wave.units[0].position, location.field))}</small>
    </span><b>in {Math.ceil(wave.arrivalTick * BATTLE_TICK_MS / 1000)} s</b>
  </div>;
}

const tutorialHints = {
  port: "Silt Court provides 55 gold and 8 reserves. An open trade voyage adds 25 gold. The treasury lists income separately.",
  army: "Select Gulka's banner, then the bridge or gates of Willow Ford. One tap orders a march.",
  crossing: "The bridge and ford share coordinates on the map and in battle. Assault the neutral town after approaching its gates.",
  battle: "Select a unit and a location in your deployment zone. Once battle starts, tap the gates to attack.",
  trade: "A closed voyage removes 25 gold from the next ledger. Inspect the dock for the reason.",
};

export function RealmView({ realm, session, settings, toggle, onTraining, trainingPractice }: {
  realm: RealmState; session: RealmSession; settings: Settings; toggle: (key: keyof Settings) => void;
  onTraining: () => void; trainingPractice: boolean;
}) {
  const player = realm.factions.find(({ id }) => id === realm.player)!;
  const home = atlas.provinces.find(({ id }) => id === atlas.factions.find(({ id }) => id === realm.player)?.capital)!;
  const [focus, setFocus] = useState<Focus>({ kind: "city", id: home.id });
  const [contextOpen, setContextOpen] = useState(true);
  const [showTrade, setShowTrade] = useState(true);
  const [highlightedTrade, highlightTrade] = useState<string>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [unitOrder, setUnitOrder] = useState<{ armyId: string; unitId: string } | null>(null);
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
  const occupation = realmOccupationDecision(realm);
  const canAct = realm.turn === realm.player && realm.phase === "orders" && !occupation;
  const visibility = realm.seen[realm.player] ?? [];
  const cityIntel = useMemo(() => realmCitiesIntel(realm, realm.player), [realm]);
  const cityProfiles = useMemo(() => realm.cities.flatMap((city): CampaignCityProfile[] => {
    const intel = cityIntel[city.id];
    if (intel?.status !== "live" || !intel.details) return [];
    const { level, districts, portLevel, marketLevel, uniqueLevel } = cityDevelopment(city);
    return [{ id: city.id, level, districts, portLevel, marketLevel, uniqueLevel, damage: realmCityDamage(city) }];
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
  const guard = focusedGroup?.type === "army" && focusedGroup.faction === realm.player && !realm.tutorial
    ? heroForGroup(realm.heroes, focusedGroup.id) : undefined;
  const city = realm.cities.find(({ id }) => id === focus.id && focus.kind === "city");
  const cityTax = useMemo(() => city?.owner === realm.player && !realm.tutorial ? realmCityTaxes(realm, city) : null,
    [city, realm]);
  const province = city && atlas.provinces.find(({ id }) => id === city.id);
  const portBlockaders = province?.dock ? realmPortBlockaders(realm, province.id, realm.player) : [];
  const managedPort = focusedGroup?.faction === realm.player ? focusedGroup.type === "fleet"
    ? realm.blockades.find(({ fleetId }) => fleetId === focusedGroup.id)?.portId
    : focusedGroup.portBlockadeId ?? atlas.provinces.find(({ id, dock }) => id === focusedGroup.siegeCityId && dock)?.id : undefined;
  const cityKind = city && province ? realmCityKind(city, province.type) : undefined;
  const cityYield = cityKind ? realmCityYield[cityKind] : undefined;
  const intel = city ? cityIntel[city.id] : undefined;
  const cityDetails = intel?.status === "live" ? intel.details : undefined;
  const irrigationKnown = Boolean(city && cityDetails && cityProvision(city).irrigation > 0);
  const irrigationCondition = irrigationKnown && city ? cityIrrigationCondition(city) : 0;
  const irrigationRaidProblem = city && irrigationCondition > 0 && selected?.type === "army" && selected.siegeCityId === city.id
    ? realmIrrigationRaidProblem(realm, selected.id, city.id) : undefined;
  const diplomaticOwner = intel?.status === "live" ? intel.owner : undefined;
  const development = city && cityDetails ? cityDevelopment(city) : undefined;
  const production = city && cityDetails ? cityProduction(city) : undefined;
  const specialty = city && provinceSpecialty(city.id);
  const hostile = diplomaticOwner !== undefined && diplomaticOwner !== realm.player
    && (diplomaticOwner === null || diplomaticStatus(realm.diplomacy, realm.player, diplomaticOwner) === "war");
  const victor = realm.factions.find(({ id }) => id === realm.winner);
  const palaceIntel = cityIntel[imperialCapitalId];
  const assaultProblem = hostile && selected?.type === "army" && city && canAct ? realmAssaultProblem(realm, selected.id, city.id) : undefined;
  const sortieProblem = city?.owner === realm.player && city.siegeArmyId ? realmSortieProblem(realm, city.id) : undefined;
  const marchTrails = useMemo(() => new Map(visibleGroups.filter(({ faction }) => faction === realm.player).map((group) => {
    const previous = lastVisiblePositions.current.get(group.id);
    const path = group.marchPath;
    const start = previous ?? path?.[0];
    const moved = start && pointDistance(start, group.position) > 0.1;
    const matchesPath = moved && path?.length && pointDistance(path[0], start) < 1;
    return [group.id, moved ? { previousPoint: start, movementPath: matchesPath ? path : undefined } : {}] as const;
  })), [visibleGroups, realm.player]);

  useEffect(() => {
    lastVisiblePositions.current = new Map(visibleGroups.map(({ id, position }) => [id, position]));
  }, [visibleGroups]);

  const showingPort = !!city && !!province?.dock;
  const displayTrade = useMemo(() => {
    if (!city || !province?.dock || city.owner !== realm.player) return null;
    return forecastRealmTrade(realm, city.owner, realm.player).voyages.find(({ portId }) => portId === city.id) ?? null;
  }, [city, province, realm]);

  const match = realm.pending;
  const incident = occupation ? undefined : realmPassageDecision(realm);
  const decisions = (realm.fieldPromotions?.length ?? 0) + realmProvinceEventChoices(realm, realm.player).length;
  const routes = useMemo(() => match ? [] : realmTradeRoutes(realm, realm.player), [realm, match]);
  const monuments = useMemo(() => campaignBattleMonuments(realm), [realm]);
  const nearTrade = focusedGroup?.faction === realm.player && canAct
    ? routes.find(r => r.interception?.groupId === focusedGroup.id)
      ?? routes.find(r => r.active && r.owner !== realm.player && r.partnerId !== realm.player
        && routeDistance(r, focusedGroup) <= tradeInterceptRange[r.mode] + 0.00001)
    : undefined;
  const plans = useMemo(() => match ? [] : activeGroups.flatMap(group => {
    if (group.faction !== realm.player || (!group.marchOrder && !(group.type === "army" && group.dispatch))) return [];
    const plan = group.type === "army" ? forecastRealmMarch(realm, group.id) : forecastRealmFleetMarch(realm, group.id);
    return plan ? [{ id: group.id, legs: plan.legs }] : [];
  }), [realm, activeGroups, match]);
  const marchLegs = useMemo(() => plans.filter(p => !selected || p.id === selected.id).flatMap(p => p.legs), [plans, selected]);
  const combat = session.snapshot?.combat;
  const tactical = session.snapshot?.tactical;
  const location = match ? locationFor(match, realm.player) : undefined;
  if (location && tactical) location.label = tactical.title;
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

  function showDisputedProvince(id: string) {
    const disputed = atlas.provinces.find((site) => site.id === id);
    if (!disputed) return;
    setOverlay(null);
    setFocus({ kind: "city", id });
    setContextOpen(true);
    recenter(disputed.gate);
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

  function plan(group: Group, point: Point, destinationId?: string) {
    if (!canAct || group.faction !== realm.player) return;
    setOverlay((current) => current?.kind === "forces" ? null : current);
    setSelectedId(group.id);
    const unitId = unitOrder?.armyId === group.id ? unitOrder.unitId : undefined;
    const action: RealmAction = group.type === "fleet" ? { type: "fleet-march", fleetId: group.id, target: point }
      : unitId ? { type: "march-unit", armyId: group.id, unitId, target: point }
        : { type: "march", armyId: group.id, target: point };
    session.send(action, (next) => {
      setUnitOrder(null);
      const movingId = unitId ?? (group.type === "army" ? group.units[0]?.id : undefined);
      const moved = movingId ? next.armies.find(({ units }) => units.some(({ id }) => id === movingId))
        : next.fleets.find(({ id }) => id === group.id);
      if (moved) {
        setSelectedId(moved.id);
        setFocus(destinationId ? { kind: "city", id: destinationId } : { kind: "friendly", id: moved.id });
        setContextOpen(true);
        if (moved.marchOrder) session.message("The march continues next turn.");
        else if ("cityId" in moved && moved.cityId) session.message("In garrison · " + provinceName(moved.cityId));
        else if (pointDistance(moved.position, point) > 8.00001) {
          session.message("Passage is closed ahead.");
        }
      }
      if (group.type === "army") closeHint();
    });
  }

  function planAgent(agent: RealmAgent, target?: { point: Point; label: string }) {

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

  function pickMap({ point, markerId, tradeRouteId }: BoardSelection) {
    highlightTrade(undefined);
    if (markerId?.startsWith("battle-monument/") && monuments.some(({ id }) => id === markerId)) {
      setOverlay({ kind: "battle-monument", id: markerId });
      return;
    }
    if (tradeRouteId && !selected && !agentRoute) {
      setOverlay({ kind: "trade-routes", routeId: tradeRouteId });
      return;
    }
    if (agentRoute) {
      const target = atlas.provinces.find(({ id }) => id === markerId);
      setAgentRoute({ ...agentRoute, target: { point: target?.gate ?? point, label: target?.name ?? "Map location" } });
      return;
    }
    const agent = agents.find(({ id }) => id === markerId);
    if (agent) {
      setFocus({ kind: "agent", id: agent.id });
      setContextOpen(true);

      setSelectedId(null);
      setUnitOrder(null);
      return;
    }
    if (unitOrder && selected?.type === "army" && !realm.cities.some(({ id }) => id === markerId)) {
      plan(selected, point);
      return;
    }
    const group = visibleGroups.find(({ id }) => id === markerId);
    if (group) { selectGroup(group); return; }
    const nextCity = realm.cities.find(({ id }) => id === markerId);
    if (nextCity) {
      setFocus({ kind: "city", id: nextCity.id });
      setContextOpen(true);

      session.message("");
      const site = atlas.provinces.find(({ id }) => id === nextCity.id)!;
      const target = selected?.type === "fleet" ? site.dock : site.gate;
      const enemy = cityIntel[nextCity.id];
      const atEnemy = selected?.type === "army" && enemy?.status === "live" && enemy.owner !== realm.player
        && (enemy.owner === null || diplomaticStatus(realm.diplomacy, realm.player, enemy.owner) === "war")
        && pointDistance(selected.position, site.gate) <= 8.00001;
      if (selected && target && !atEnemy && pointDistance(selected.position, target) > 0.1) {
        plan(selected, target, nextCity.id);
      } else if (nextCity.id === home.id) setTutorial("port");
      return;
    }
    if (markerId === "willow-bridge" || markerId === "willow-ford") {
      const isBridge = markerId === "willow-bridge";
      setFocus({ kind: isBridge ? "bridge" : "ford", id: markerId });
      if (selected?.type === "army") plan(selected, point);
      else setTutorial("crossing");
      return;
    }
    if (selected) plan(selected, point);
    else session.message("Select an army or fleet first.");
  }

  function send(action: RealmAction) {
    session.send(action);
  }

  function transport(action: Extract<RealmAction, { type: "embark" | "disembark" | "transfer-cargo" }>) {
    session.send(action, () => {
      const id = action.type === "embark" ? action.fleetId : action.type === "transfer-cargo" ? action.toFleetId : action.armyId;
      setSelectedId(id);
      setFocus({ kind: "friendly", id });
      setContextOpen(true);
      setOverlay(null);
    });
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

  const cityMarkers: BoardMarker[] = atlas.provinces.map((entry) => {
    const report = cityIntel[entry.id];
    const owner = report?.owner;
    return {
      id: entry.id, point: entry.gate, label: report?.status === "live" && report.details?.sieged ? `${entry.name} · siege` : entry.name,
      kind: "city", color: owner === undefined ? "#879F95" : factionColor(owner), faction: owner, imperial: entry.id === imperialCapitalId,
      selected: focus.id === entry.id, intel: report?.status === "live" ? undefined : report?.status ?? "unknown",
      prominent: Boolean(entry.dock) || worldIslands.some(({ id }) => id === entry.landmassId),
    };
  });
  const rebelArmies = new Set(realm.factions.flatMap(({ uprising }) =>
    uprising && uprising.foundedRound === undefined ? [uprising.armyId] : []));
  const hiddenMarches = new Set(session.botMarch?.hidden);
  const groupMarkers: BoardMarker[] = visibleGroups
    .filter(({ id }) => !hiddenMarches.has(id))
    .map((group) => ({
      id: group.id, point: group.position, label: heroForGroup(realm.heroes, group.id)?.name ?? (rebelArmies.has(group.id) ? "Rebels" : group.type === "army" ? "Army" : "Fleet"),
      kind: group.type, color: factionColor(group.faction), faction: group.faction, selected: group.id === selectedId,
      count: group.type === "army" ? group.units.length : group.ships.length, ...marchTrails.get(group.id),
    }));
  const marchingMarkers: BoardMarker[] = (session.botMarch?.playback ?? []).map(({ id, faction, kind, path, durationMs }) => ({
    id: `observed-march-${id}`, point: path[path.length - 1], previousPoint: path[0], movementPath: path, observedMarchMs: durationMs,
    faction, kind, color: factionColor(faction), label: kind === "army" ? "Army marching" : "Fleet sailing",
  }));
  const records = visibility.filter((entry) => !entry.visible && entry.kind !== "garrison" && !hiddenMarches.has(entry.id));
  const monumentMarkers: BoardMarker[] = monuments.map(({ id, point, report, round }) => {
    const winner = report.winner === null ? null : report[report.winner];
    const place = chronicleBattleLocation(report, realm.player, round).label;
    const factions = translate(`${factionName(report.attacker)} against ${factionName(report.defender)}`);
    return {
      id, point, label: `Memorial · round ${round}`, kind: "battle-monument", monumentAtSea: report.kind === "naval",
      color: factionColor(winner), selected: overlay?.kind === "battle-monument" && overlay.id === id,
      tooltip: [translate(place), translate(`Round ${round}`), factions,
        translate(report.winner === null ? "Draw" : `Winner · ${factionName(winner)}`)].join("\n"),
    };
  });
  const markers: BoardMarker[] = [...cityMarkers, ...groupMarkers, ...marchingMarkers,
    ...monumentMarkers,
    ...agents.filter(({ armyId, transit, detainedBy }) => !armyId && !transit && detainedBy === undefined)
      .map((agent): BoardMarker => ({ id: agent.id, point: agent.position, kind: "agent", sign: agentSigns[agent.kind],
        label: REALM_AGENT_RULES[agent.kind].name, color: agent.faction === realm.player ? "#D5B8FF" : factionColor(agent.faction),
        selected: focusedAgent?.id === agent.id })),
    ...records.map((record): BoardMarker => ({ id: `echo-${record.id}`, point: record.position, label: `Trail · round ${record.round}`, kind: "landmark", color: "#AEB5A4" })),
    { id: "willow-bridge", point: willowBridge, label: "Willow Bridge", kind: "landmark", color: "#E2C283" },
    { id: "willow-ford", point: willowFord, label: "Ford", kind: "landmark", color: "#8DBCB2" },
  ];

  const activeOverlay = match || incident || occupation || realmDiplomacyActor(realm) === realm.player
    ? null : overlay;
  const selectedMonument = activeOverlay?.kind === "battle-monument" ? monuments.find(({ id }) => id === activeOverlay.id) : undefined;
  const detailsTitle = province?.name ?? (focusedAgent ? REALM_AGENT_RULES[focusedAgent.kind].name : undefined)
    ?? (focusedGroup ? heroForGroup(realm.heroes, focusedGroup.id)?.name ?? (focusedGroup.type === "army" ? "Unit " + focusedGroup.id.split("-").at(-1) : "Fleet") : undefined)
    ?? (focus.kind === "bridge" ? "Willow Bridge" : focus.kind === "ford" ? "Ford" : "Crownmere");
  const lastSaved = session.save.time ? new Date(session.save.time).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" }) : "";
  const saveLabel = session.save.error ? (lastSaved ? `Saved to ${lastSaved}` : "Save error") : session.save.time ? "Saved" : "Saving…";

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
        saveManual={session.snapshot?.campaign ? session.saveManual : undefined}
        onTraining={onTraining} trainingPractice={trainingPractice}
        notice={session.notice} reducedMotion={settings.reducedMotion} highQuality={settings.highQuality} player={realm.player}
        campaignId={session.snapshot?.campaignId ?? tactical?.id}
        tutorialHint={tutorialActive && !session.snapshot?.tutorialMarks.includes("battle") && !combat.auto && !combatOutcome ? {
          text: tutorialHints.battle,
          dismiss: () => session.markHint("battle"),
          disable: session.disableHints,
        } : undefined} />
      {combatOutcome && <BattleReport outcome={combatOutcome} location={location} footer={<>
          {(tactical || usedTutorialReplay) && <Button onClick={session.repeat}>Restart deployment</Button>}
          {!tactical && match.kind === "naval" && combatOutcome.won && match.portId && match.attackerFaction === realm.player
            && <Button onClick={() => session.finish(true)}>Stay at the dock and block the voyage</Button>}
          {tactical ? <Button primary onClick={session.goToMenu}>{trainingPractice ? "Back to lessons" : "Main menu"}</Button>
            : <Button primary onClick={() => { session.finish(); if (usedTutorialReplay) session.markHint("battle-accepted"); }}>Accept result</Button>}
      </>} />}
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
  const gulka = fieldCommander?.factionId === 1 && fieldCommander.name === "Gulka" ? fieldCommander : undefined;
  const insignia = realm.player === 1
    ? <img src={toadWarlord} alt="" width={54} height={54} draggable={false} />
    : <EnvoyPortrait id={realm.player} />;

  return <main className={`realm-shell${inspecting ? " realm-inspecting" : ""}`} inert={approachingBattle}>
    <header className="realm-hud">
      <div className="realm-hud-faction">
        {gulka ? <button type="button" className="campaign-insignia" aria-label={"Commander Gulka"} title={"Gulka's details"}
          onClick={() => setOverlay({ kind: "hero", id: gulka.id })}>{insignia}</button>
          : <span className="campaign-insignia" aria-hidden="true">{insignia}</span>}
        {realm.tutorial ? <span className="campaign-faction-name"><b>{factionName(realm.player)}</b><small>Round {realm.round}</small></span>
          : <button type="button" className="campaign-faction-name campaign-dynasty-button" aria-label={"Ruling house"}
            onClick={() => setOverlay({ kind: "dynasty" })}><b>{factionName(realm.player)}</b><small>Round {realm.round}</small></button>}
      </div>
      <div className="campaign-ledger" role="group" aria-label={"Realm status"}>
        <button type="button" className="realm-stat realm-gold" onClick={() => { setIncomeView("forecast"); setOverlay({ kind: "ledger" }); }} aria-label={`Treasury ${player.gold}`}>
          <Icon name="coin" /><span className="campaign-ledger-entry"><small>Treasury</small><b>{player.gold}</b></span>
        </button>
        <div className="realm-stat" aria-label={"Reserves"}>
          <Icon name="reserves" /><span className="campaign-ledger-entry"><small>Reserves</small><b>{player.reserves}</b></span>
        </div>
        <button type="button" className="realm-stat ownership-stat" aria-label={"Territories on map"} title={"Show territories"} aria-pressed={showOwnership} onClick={() => setShowOwnership(!showOwnership)}>
          <Icon name="city" /><span className="campaign-ledger-entry"><small>Territories</small><b>{cities.length}/{realmVictoryProvinces}</b></span>
        </button>
        <button type="button" className="realm-stat palace-meter" aria-label={"Campaign objective"} onClick={() => setOverlay({ kind: "victory" })}>
          <Icon name="guard" /><span className="campaign-ledger-entry"><small>Palace</small><b>{player.streak}/{realmVictoryRounds}</b></span>
        </button>
      </div>
      <div className="realm-hud-actions">
        {trainingPractice && <button type="button" className="icon-button" aria-label={"Training"} title={"Training"}
          onClick={onTraining}><Icon name="book" /></button>}
        <button type="button" className="icon-button" aria-label={"Inspect map"} title={"Inspect map"}
          onClick={() => {
            setOverlay((current) => current?.kind === "forces" ? null : current);
            setInspecting(true);
          }}><Icon name="inspect" /></button>
        <button ref={menuButton} type="button" className="icon-button" aria-label={"Menu"} title={"Menu"}
          onClick={() => setOverlay({ kind: "menu" })}><Icon name="menu" /></button>
      </div>
    </header>
    {inspecting && <Button className="realm-show-controls" aria-label={"Show controls"}
      onClick={() => setInspecting(false)}><Icon name="inspect" /> Controls</Button>}

    <div className="realm-theater">
      <section className="realm-campaign-map" aria-label={"Campaign map"}>
        <Board mode="campaign" viewKey={`realm/map/${worldTerrainVersion}/${session.snapshot?.campaignId ?? realm.player}`} center={viewCenter} cameraKey={cameraKey} overview={overview} showZoomControls
          pickMode={inspecting ? "none" : selected ? "direct" : "markers"}
          registerMarchViewport={activeOverlay ? undefined : session.registerMarchViewport}
          battleApproach={approach}
          paused={settings.reducedMotion} renderProfile={settings.highQuality ? "high" : "basic"} adaptiveQuality markers={markers}
          route={inspecting ? undefined : agentPlan?.route?.points} onSelect={pickMap}
          tradeRoutes={showTrade && !inspecting ? routes : undefined} selectedTradeRoute={highlightedTrade}
          pickTradeRoutes={showTrade && !selected && !agentRoute && !inspecting} marchLegs={inspecting ? undefined : marchLegs}
          fog={fog} cityProfiles={cityProfiles}
          ownership={showOwnership ? Object.entries(cityIntel).flatMap(([id, report]) =>
            report.status !== "live" || report.owner === null ? [] : [{ provinceId: id, color: factionColor(report.owner) }]) : undefined} />
        <nav className="realm-map-tools" aria-label={"Campaign sections"}>
          <Button onClick={() => setOverlay({ kind: "council" })}><Icon name="flag" /> <span>Relations</span></Button>
          <Button aria-label={overview ? "Return to coast" : "Full atlas"} aria-pressed={overview} onClick={() => {
            if (!overview) setContextOpen(false);
            setOverview(!overview);
            setCameraKey((key) => key + 1);
          }}><Icon name="map" /><span>{overview ? "Coast" : "Atlas"}</span></Button>
          <Button aria-label={"Cities"} onClick={() => setOverlay({ kind: "cities" })}><Icon name="city" /><span>Cities</span></Button>
          {!realm.tutorial && <Button onClick={() => { setAgentRoute(null); setOverlay({ kind: "agents" }); }}><Icon name="crosshair" /><span>Agents</span></Button>}
          {!realm.tutorial && <Button onClick={() => setOverlay({ kind: "trade-routes", groupId: selected?.id })}><Icon name="coin" /><span>Routes</span></Button>}
        </nav>
        <nav className={`realm-map-bottom ${agentRoute ? "under-route" : ""}`} aria-label={"Map commands"}>
          <Button title={"Select army"} onClick={(event) => armies.length !== 1 || !ownArmy ? toggleForces("army", event.currentTarget) : shortcut(ownArmy)}
            aria-controls={activeOverlay?.kind === "forces" && activeOverlay.type === "army" ? "realm-forces" : undefined}
            aria-expanded={armies.length !== 1 || !ownArmy ? activeOverlay?.kind === "forces" && activeOverlay.type === "army" : undefined}
            disabled={!armies.length}><Icon name="sword" /> <span>{armies.length > 1 ? `Armies · ${armies.length}` : "Army"}</span></Button>
          <Button title={"Select fleet"} onClick={(event) => fleets.length !== 1 || !ownFleet ? toggleForces("fleet", event.currentTarget) : shortcut(ownFleet)}
            aria-controls={activeOverlay?.kind === "forces" && activeOverlay.type === "fleet" ? "realm-forces" : undefined}
            aria-expanded={fleets.length !== 1 || !ownFleet ? activeOverlay?.kind === "forces" && activeOverlay.type === "fleet" : undefined}
            disabled={!fleets.length}><Icon name="flag" /> <span>{fleets.length > 1 ? `Fleets · ${fleets.length}` : "Fleet"}</span></Button>
          <Button title={"Return to capital"} onClick={() => {
            setFocus({ kind: "city", id: home.id });
            setContextOpen(true);
            recenter(home.gate);
          }}><Icon name="city" /><span>Capital</span></Button>
          {readyHero && <Button aria-label={`New rank: ${readyHero.name}`} onClick={() => setOverlay({ kind: "hero", id: readyHero.id })}><Icon name="guard" /><span>New rank</span></Button>}
        </nav>
        {agentRoute && <section className="realm-route-preview">
          <b>{agentRoute.target?.label ?? "Agent route"}</b>
          <p>{agentPlan?.error ?? (agentPlan?.route
            ? `${fmt(agentPlan.movement)} MP · ${fmt(Math.max(0, (focusedAgent?.movement ?? 0) - agentPlan.movement))} left`
            : "Tap a target on the map.")}</p>
          <div className="realm-segments">
            <Button onClick={() => setAgentRoute(null)}>Cancel</Button>
            <Button primary disabled={!agentRoute.target || !agentPlan?.route || Boolean(agentPlan.error)} onClick={() => {
              if (!agentRoute.target || !session.send({ type: "agent-march", agentId: agentRoute.id, target: agentRoute.target.point })) return;
              if (agentPlan?.stop) recenter(agentPlan.stop);
              setAgentRoute(null);
            }}>Send</Button>
          </div>
        </section>}
        {activeHint && <aside className="realm-hint"><b>Training</b><p>{tutorialHints[activeHint]}</p>
          <Button onClick={closeHint}>Got It</Button><Button onClick={() => { session.disableHints(); setHint(null); }}>Hide Tips</Button></aside>}
        {realm.turn !== realm.player && !match && !realm.diplomacy.pending && !realm.diplomacy.negotiation && realm.phase !== "finished" && <div className="realm-map-wait">
          <span role="status"><Crest id={realm.turn} /> {`${factionName(realm.turn)}'s turn`}</span>
          {session.canSkipBotMarches && <Button onClick={session.skipBotMarches}>Skip tour</Button>}
        </div>}
      </section>

      {focus.kind === "none" ? null : !contextOpen ? <Button className="realm-show-context" aria-label={"Expand card"} onClick={() => setContextOpen(true)}>{detailsTitle}</Button>
        : <aside key={`${focus.kind}-${focus.id}`} className="realm-context campaign-context" aria-label={detailsTitle}>
        <header className="realm-context-header context-heading">
          <button type="button" className="icon-button realm-hide-context" aria-label={"Clear selection"} onClick={() => {
            setContextOpen(false);
            setSelectedId(null);
            setUnitOrder(null);
            setAgentRoute(null);
            setFocus({ kind: "none", id: "" });
            session.message("");
          }}><Icon name="close" /></button>
          <div className="context-type"><Icon name={province ? "city" : focusedAgent ? "crosshair"
            : focusedGroup?.type === "fleet" ? "flag" : focusedGroup ? "sword" : "bridge"} />
            <span>{province?.id === imperialCapitalId ? "Imperial capital"
            : cityKind ? cityLabel[cityKind] : focusedAgent ? "Agent" : focusedGroup?.type === "fleet" ? "Fleet" : focusedGroup ? "Army" : "On map"}</span>
          </div>
          <h1 className="context-title">{detailsTitle}</h1>
          {city && <div className="context-ownership"><IntelCrest intel={intel} /> <span>{intelOwnerName(intel)}</span>
            {intel?.status === "remembered" && <small>Last known owner</small>}
            {cityDetails?.sieged && <strong className="context-siege">Siege</strong>}</div>}
          {focusedGroup && <div className="context-ownership"><Crest id={focusedGroup.faction} /> <span>{factionName(focusedGroup.faction)}</span>
            <strong>{focusedGroup.faction === realm.player ? `${fmt(focusedGroup.movement)} MP` : "In sight"}</strong></div>}
          {focusedAgent && <div className="context-ownership"><Crest id={focusedAgent.faction} /> <span>{factionName(focusedAgent.faction)}</span></div>}
        </header>

        {selected?.marchOrder && <div className="context-march">
          <span>En route · remaining {marchLegs.at(-1)?.turn || 1} turns</span>
          <Button disabled={!canAct} onClick={() => send({ type: "cancel-march", groupId: selected.id })}>Cancel march</Button>
        </div>}
        {focusedGroup?.faction === realm.player && realmPassageLocked(realm, focusedGroup.id) && <p>
          {realm.passages?.find(p => p.armyId === focusedGroup.id)?.stage === "withdrawing"
            ? "Troops are withdrawing to the border." : "Holding position. Passage dispute resumes next turn."}
        </p>}
        {nearTrade && focusedGroup && !unitOrder && <Button onClick={() => setOverlay({ kind: "trade-routes", routeId: nearTrade.id, groupId: focusedGroup.id })}>
          <Icon name="coin" /> {nearTrade.interception?.groupId === focusedGroup.id ? "Route control" : "Trade route nearby"}
        </Button>}
        {unitOrder && selected?.type === "army" && <div className="realm-unit-order context-paper context-detachment">
          <b>{LAND_UNITS[selected.units.find(({ id }) => id === unitOrder.unitId)?.kind ?? "L"].name}</b>
          <span>Tap a map target to send this unit.</span>
          <Button onClick={() => { setUnitOrder(null); }}>Return to army</Button>
        </div>}

        {city && province && specialty && <div className="realm-context-body">
          <div className="realm-context-actions">
            {selected?.type === "army" && canAct && pointDistance(selected.position, province.gate) > (hostile ? 8.00001 : 0.1)
              && <Button primary disabled={!selected.movement} onClick={() => plan(selected, province.gate, city.id)}>
                {city.owner === realm.player ? city.armyId ? "Reinforce garrison" : "Enter garrison" : "Approach city"} <Icon name="arrow" /></Button>}
            {city.owner === realm.player && city.siegeArmyId && (realm.tutorial || !portBlockaders.some(({ siege }) => siege)) && <>
              <Button primary disabled={!canAct || !!sortieProblem} onClick={() => send({ type: "sortie", cityId: city.id })}>Sortie · 10 MP <Icon name="sword" /></Button>
              {sortieProblem && <small>{sortieProblem}</small>}
            </>}
            {hostile && selected?.type === "army" && pointDistance(selected.position, province.gate) <= 8.00001 && <>
              <div className="realm-segments">
                <Button primary disabled={!canAct || !!assaultProblem}
                  onClick={() => send({ type: "assault", cityId: city.id, armyId: selected.id })}>
                  {cityDetails && realmCityCanEnterWithoutBattle(realm, city) ? "Occupy city" : "Assault"}
                </Button>
                {selected.siegeCityId === city.id
                  ? <Button disabled={!canAct} onClick={() => send({ type: "lift-siege", armyId: selected.id })}>Lift siege</Button>
                  : <Button disabled={!canAct || !!assaultProblem} onClick={() => send({ type: "siege", cityId: city.id, armyId: selected.id })}>Siege</Button>}
              </div>
              {assaultProblem && <small>{assaultProblem}</small>}
              {!realm.tutorial && selected.siegeCityId === city.id && irrigationCondition > 0 && <>
                <Button disabled={!canAct || Boolean(irrigationRaidProblem)} onClick={() => send({
                  type: "raid-irrigation", armyId: selected.id, cityId: city.id,
                })}>Raid irrigation · 10 MP</Button>
                {irrigationRaidProblem && <small>{irrigationRaidProblem}</small>}
              </>}
            </>}
            {selected?.type === "fleet" && province.dock && canAct && pointDistance(selected.position, province.dock) >= 0.1 && <Button primary
              onClick={() => plan(selected, province.dock!, city.id)}>To dock <Icon name="arrow" /></Button>}
            {selected?.type === "army" && province.dock && city.owner === realm.player && canAct && !unitOrder && <Button onClick={() => {
              setOverlay({ kind: "embark", portId: city.id, armyId: selected.id });
            }}>Embark</Button>}
            {selected?.type === "fleet" && province.dock && canAct && selectedCargo.length > 0 && <Button onClick={() => {
              setOverlay({ kind: "disembark", portId: city.id, fleetId: selected.id });
            }}>Disembark army</Button>}
            {city.owner === realm.player && <Button className="context-management" onClick={() => { setOverlay({ kind: "service", id: city.id }); closeHint(); }}>
              City and districts <Icon name="city" />
            </Button>}
            {city.owner === realm.player && !realm.tutorial && <Button onClick={() => setOverlay({ kind: "taxes", cityId: city.id })}>
              Province taxes <Icon name="coin" />
            </Button>}
            {city.owner === realm.player && canAct && realmRestorationCandidates(realm, realm.player, city.id).length > 0
              && <Button onClick={() => setOverlay({ kind: "restoration", id: city.id })}><Icon name="flag" /> Restore realm</Button>}
            {!realm.tutorial && province.dock && (portBlockaders.length > 0 || city.owner === realm.player || hostile && selected) &&
              <Button onClick={() => setOverlay({ kind: "port-security", portId: city.id, groupId: selected?.id })}>
                <Icon name="flag" /> {portBlockaders.length ? portBlockadeLabel(portBlockaders) : hostile ? "Blockade port" : "Port status"}
              </Button>}
            {realm.tutorial && hostile && selected?.type === "fleet" && province.dock && <Button
              disabled={!canAct || (selected.movement < 10 && !(realm.freeBlockade?.fleetId === selected.id && realm.freeBlockade.portId === city.id)) || pointDistance(selected.position, province.dock) > 8.00001}
              onClick={() => send({ type: "blockade", fleetId: selected.id, portId: city.id })}>Blockade port</Button>}
            {diplomaticOwner != null && diplomaticOwner !== realm.player &&
              <Button onClick={() => setOverlay({ kind: "council", id: diplomaticOwner })}>Negotiations</Button>}
            {!realm.tutorial && diplomaticOwner !== realm.player && <Button onClick={() => setOverlay({
              kind: "agents", targetId: city.id,
            })}>Scout city</Button>}
            {showingPort && displayTrade?.income === 0 && <Button onClick={() => setTutorial("trade")}>Voyage details</Button>}
          </div>
          <div className="context-paper">
            {cityDetails && <CityDamage cityId={city.id} damage={realmCityDamage(city)} />}
            {((!realm.tutorial && development) || cityDetails) && <dl className="context-fortification">
              {!realm.tutorial && development && <div><dt><Icon name="guard" /> Fortress</dt>
                <dd><b>{development.level}</b> <small>lv.</small></dd></div>}
              {cityDetails && <div><dt><Icon name="gate" /> Gate</dt>
                <dd><b>{cityDetails.gate}</b> <small>/ {cityGateCapacity(city)}</small></dd>
                <meter className="context-meter" min={0} max={cityGateCapacity(city)} value={cityDetails.gate} aria-hidden="true" />
              </div>}
            </dl>}
            <dl className="context-facts">
              <div><dt>Garrison</dt><dd>{cityDetails?.garrison ?? "Out of sight"}</dd></div>
              {!realm.tutorial && <div className="context-specialty"><dt>{specialty.landmark}</dt><dd>{commodityNames[specialty.commodity]}{production && ` +${production.amount}`}</dd></div>}
              {!realm.tutorial && irrigationKnown && <div><dt>Irrigation</dt><dd>{irrigationCondition}% condition</dd></div>}
              {city.owner === realm.player && cityYield && <><div><dt>Income</dt><dd>{`${cityYield[0]} gold · ${cityYield[1]} res.`}</dd></div>
                {cityTax && <><div><dt>Loyalty</dt><dd>{cityTax.loyalty}/100</dd></div>
                  <div><dt>Taxes</dt><dd>{realmTaxRateNames[cityTax.rate]}</dd></div>
                  <div><dt>Population</dt><dd>{fmt(cityTax.population)}</dd></div>
                  {!!cityTax.unrest && <div><dt>Unrest</dt><dd>{cityTax.unrest}/100</dd></div>}</>}
                {dockStatus(displayTrade, showingPort)}</>}
            </dl>
            {!(intel?.status === "live" && intel.source === "own") && <small className="context-intel">{intelSourceName(intel)}</small>}
          </div>
        </div>}

        {focusedGroup && !unitOrder && <div className="realm-context-body">
          {focusedGroup.faction === realm.player ? <>
            <div className="context-paper">
              <div className="context-roster" role="group" aria-label={"Strength"}>
                {guard && <button className="guard-card" type="button" aria-label={"Mounted guard · " + guard.name}
                  onClick={() => setOverlay({ kind: "hero", id: guard.id })}>
                  <UnitPortrait kind="R" faction={guard.factionId} commander={guard.name} />×{BATTLE_COMMANDER_GUARD.figures}
                </button>}
                {focusedGroup.type === "army" ? focusedGroup.units.map((unit) => <button key={unit.id} type="button" disabled={!canAct}
                  aria-label={`Select unit · ${LAND_UNITS[unit.kind].name} · ${unit.strength}`}
                  onClick={() => { setSelectedId(focusedGroup.id); setUnitOrder({ armyId: focusedGroup.id, unitId: unit.id }); }}>
                  <UnitPortrait kind={unit.kind} faction={focusedGroup.faction} />{unit.strength}</button>)
                  : focusedGroup.ships.map((ship) => <span key={ship.id} title={NAVAL_SHIPS[ship.kind].name}>
                    <UnitPortrait kind={ship.kind} faction={focusedGroup.faction} />{ship.condition}
                  </span>)}
              </div>
              {!realm.tutorial && focusedGroup.type === "army" && <dl className="context-facts">
                <div><dt>Loyalty</dt><dd>{realmArmyLoyalty(focusedGroup)}/100</dd></div>
              </dl>}
              {focusedGroup.type === "fleet" && <dl className="context-facts">
                <div><dt>On board</dt><dd>{realmFleetTransportLoad(realm, focusedGroup.id)}/{realmFleetTransportCapacity(focusedGroup)} units</dd></div>
              </dl>}
            </div>
            <div className="realm-context-actions">
              <div className="realm-segments context-recruit">
              {focusedGroup.type === "army" && !realm.tutorial && !focusedGroup.dispatch && <Button primary
                onClick={() => setOverlay({ kind: "recruit-army", id: focusedGroup.id })}>Recruit</Button>}
              {focusedGroup.type === "army" && focusedGroup.dispatch && <Button onClick={() => send({ type: "stop-dispatch", armyId: focusedGroup.id })}>Cancel reinforcement march</Button>}
              <Button className="context-management" onClick={() => setOverlay({ kind: "roster", id: focusedGroup.id })}>
                Composition and transfers
              </Button>
              </div>
              {focusedGroup.type === "fleet" && <>
                <Button onClick={() => setOverlay({ kind: "fleet-ports", fleetId: focusedGroup.id })}>Ports and landings</Button>
                {canAct && realmFleetCargo(realm, focusedGroup.id).length > 0 && fleets.length > 1 &&
                  <Button onClick={() => setOverlay({ kind: "fleet-cargo", fleetId: focusedGroup.id })}>Transfer to another fleet</Button>}
              </>}
              {focusedGroup.commanderId ? <Button className="context-commander" onClick={() => setOverlay({ kind: "hero", id: focusedGroup.commanderId })}>
                {focusedGroup.type === "army" && focusedGroup.faction === 1 && detailsTitle === "Gulka"
                  && <GulkaPortrait className="context-commander-portrait" decorative />}
                Commander <Icon name="arrow" />
              </Button> : <small>No commander</small>}
              {!realm.tutorial && focusedGroup.type === "army" && <div className="context-army-agents">
                {armyAgents.map((agent) => <Button key={agent.id} onClick={() => setOverlay({ kind: "agents", agentId: agent.id, armyId: focusedGroup.id })}>
                  <span className="agent-sign" aria-hidden="true">{agentSigns[agent.kind]}</span>
                  <span><b>{REALM_AGENT_RULES[agent.kind].name}</b><small>{agentSupport[agent.kind]}</small></span>
                </Button>)}
                <Button onClick={() => setOverlay({ kind: "agents", armyId: focusedGroup.id })}>Army agents <Icon name="arrow" /></Button>
              </div>}
              {tutorialActive && focusedGroup.type === "army" && realm.cities.find(({ id }) => id === "P03")?.owner === null &&
                <Button primary disabled={!canAct || focusedGroup.movement <= 0} onClick={() => {
                  const destination = atlas.provinces.find(({ id }) => id === "P03")!;
                  setFocus({ kind: "city", id: destination.id });
                  plan(focusedGroup, destination.gate, destination.id);
                }}>To Willow Ford <Icon name="arrow" /></Button>}
              {focusedGroup.type === "army" && focusedGroup.siegeCityId && <Button onClick={() => send({ type: "lift-siege", armyId: focusedGroup.id })}>Lift your siege</Button>}
              {!realm.tutorial && managedPort && <Button onClick={() => setOverlay({ kind: "port-security", portId: managedPort, groupId: focusedGroup.id })}>
                <Icon name="flag" /> Blockade mode
              </Button>}
              {focusedGroup.type === "fleet" && realm.blockades.some(({ fleetId }) => fleetId === focusedGroup.id)
                && <Button onClick={() => send({ type: "lift-blockade", fleetId: focusedGroup.id })}>Break blockade</Button>}
            </div>
          </> : <div className="realm-context-actions">
            <Button onClick={() => setOverlay({ kind: "council", id: focusedGroup.faction })}>Relations</Button>
            {selected && selected.type === focusedGroup.type && diplomaticStatus(realm.diplomacy, realm.player, focusedGroup.faction) === "war" && <>
              <Button disabled={!canAct || pointDistance(selected.position, focusedGroup.position) <= 8.00001}
                onClick={() => plan(selected, focusedGroup.position)}>Approach</Button>
              <Button primary disabled={!canAct || selected.movement < 10 || pointDistance(selected.position, focusedGroup.position) > 8.00001}
                onClick={() => send(selected.type === "army" ? { type: "engage", armyId: selected.id, targetId: focusedGroup.id }
                  : { type: "engage-fleet", fleetId: selected.id, targetId: focusedGroup.id })}>Start battle</Button>
            </>}
          </div>}
        </div>}

        {focusedAgent && <div className="realm-context-body">
          <p className="context-paper context-agent-status">{focusedAgent.faction === realm.player ? agentStatus(focusedAgent, realm) : "Detected"}</p>
          {focusedAgent.faction === realm.player && <Button onClick={() => {
            setAgentRoute(null);
            setOverlay({ kind: "agents", agentId: focusedAgent.id });
          }}>{focusedAgent.armyId ? "Army service" : "Agent actions"}</Button>}
          {focusedAgent.faction !== realm.player && canAct && agents.some((agent) => agent.faction === realm.player
            && !agent.armyId && !agent.transit && agent.detainedBy === undefined) && <Button onClick={() => {
            setAgentRoute(null);
            setOverlay({ kind: "agents", targetId: focusedAgent.id });
          }}><Icon name="crosshair" /> Counter-agent actions</Button>}
        </div>}
        {!focusedGroup && !province && (focus.kind === "bridge" || focus.kind === "ford") && <div className="realm-context-body"><p>The crossing keeps its position on the tactical map.</p>
          {ownArmy?.type === "army" && <Button disabled={!canAct} onClick={() => plan(ownArmy, focus.kind === "ford" ? willowFord : willowBridge)}>Plot route</Button>}</div>}
        {!focusedGroup && focus.kind === "enemy" && <p className="context-intel">Unit left your sight.</p>}

        {session.notice && <p className="notice realm-notice" role="status">{session.notice}</p>}
      </aside>}
      {activeOverlay?.kind === "forces" && <Forces groups={groupList} realm={realm} selected={selectedId} type={activeOverlay.type}
        changeType={(type) => setOverlay({ kind: "forces", type })} close={closeForces}
        choose={(group) => { shortcut(group); closeForces(true); }} />}
    </div>

    <footer className="realm-footer">
      <div className="campaign-footer-report">
        <Button onClick={() => setOverlay({ kind: "journal" })}><Icon name="book" /><span>Journal{decisions > 0 && <b className="pending-count"> {decisions}</b>}</span></Button>
        <div className="round-order" aria-label={`Turn order. ${queued.map(id => factionName(id)).join(", ")}`}
          title={queued.map(id => factionName(id)).join(" · ")}>
          {queued.slice(0, 6).map(id => <Crest key={id} id={id} />)}
          {queued.length > 6 && <b className="round-order-more">+{queued.length - 6}</b>}
          <span>Next {factionName(nextRealmOpener(realm))}</span>
        </div>
        <span className={`save-status ${session.save.error ? "save-error" : ""}`} role={session.save.error ? "status" : undefined}
          aria-label={session.save.error ? `Save error. ${saveLabel}` : saveLabel}><i />{saveLabel}</span>
      </div>
      <Button primary className="campaign-end-turn" disabled={!canAct} onClick={() => {
        if (decisions) setOverlay({ kind: "journal" });
        else if (activeGroups.some(({ faction, movement }) => faction === realm.player && movement > 0)) setOverlay({ kind: "turn" });
        else send({ type: "end-turn" });
      }}><span>End turn</span><Icon name="arrow" /></Button>
    </footer>

    {match && location && !combat && !approachingBattle && (match.kind === "land" && match.playerReliefSide
      ? <Dialog title={"Help ally?"} blocked>
        <p><Crest id={battleFaction(location.playerSide, location)} /> {factionName(battleFaction(location.playerSide, location))} · {location.label}</p>
        <Forecast weather={match.battle.weather} naval={false} />
        <p>AI will command. Participating armies spend their remaining movement and may suffer losses.</p>
        {friendlyBattleWaves(match.battle, location).filter(({ faction }) => faction === realm.player).map((wave) =>
          <ReliefBriefingRow key={wave.armyId} wave={wave} location={location} from={match.point} />)}
        {session.notice && <p role="status">{session.notice}</p>}
        <div className="action-stack">
          <Button primary onClick={() => openBattle("auto")}>Send help <Icon name="flag" /></Button>
          <Button onClick={() => session.send({ type: "answer-battle", choice: "decline-relief" })}>Stay put</Button>
        </div>
      </Dialog> : <Dialog title={location.label} blocked>
      <p><Crest id={location.attacker} /> {factionName(location.attacker)} · <Crest id={location.defender} /> {factionName(location.defender)}</p>
      <Forecast weather={match.kind === "naval" ? match.spec.weather : match.battle.weather} naval={match.kind === "naval"} />
      <p>{match.kind === "naval" ? "Hold the advantage in the circle for 20 seconds or disable the enemy fleet."
        : match.mode === "assault" ? match.battle.siege?.walls?.length
          ? location.playerSide === "attacker"
            ? "Tap gates to strike, or select infantry and tap a wall to deploy a ladder. Nearby engineers double the speed. Hold the square for 10 seconds."
            : match.battle.siege.wallPositions.length
              ? "Select infantry and tap the wall. Infantry delay climbers, while archers gain range from elevation. Defend the citadel square."
              : "Defend the gates and hold the citadel square."
          : match.battle.siege?.entries.some(({ kind }) => kind === "ladder")
          ? location.playerSide === "attacker" ? "Choose gates or ladders. After the breach, hold the citadel square for 10 seconds."
            : "Infantry can man wall posts. Tap a post marker and defend the citadel square."
          : match.battle.settlement
          ? location.playerSide === "attacker" ? "Break the gates and hold the citadel area for 10 seconds."
            : "Defend the gates and citadel area."
          : "Gates separate the courtyard from the field. Once inside, hold the courtyard for 10 seconds."
          : match.mode === "sortie" ? "Sortie. A garrison victory lifts the siege. Surviving defenders return to the city."
          : "The side with combat-ready units holds the field."}</p>
      {match.kind === "land" && friendlyBattleWaves(match.battle, location).map((wave) =>
        <ReliefBriefingRow key={wave.armyId} wave={wave} location={location} from={match.point} />)}
      {session.notice && <p role="status">{session.notice}</p>}
      <div className="action-stack">
        <div className="realm-segments">
          <Button primary onClick={() => openBattle("manual")}>Manual battle <Icon name="sword" /></Button>
          <Button onClick={() => openBattle("auto")}>Auto-resolve</Button>
        </div>
        {match.kind === "land" && match.mode === "assault" && match.attackerFaction === realm.player && <div className="realm-segments">
          <Button onClick={() => session.send({ type: "reconsider-assault", choice: "siege" })}>
            {realm.armies.find(({ id }) => id === match.attackerId)?.siegeCityId ? "Continue siege" : "Begin siege"}
          </Button>
          <Button onClick={() => session.send({ type: "reconsider-assault", choice: "withdraw" })}>Retreat</Button>
        </div>}
        {match.reliefPortId && match.attackerFaction === realm.player && <Button
          onClick={() => session.send({ type: "answer-battle", choice: "retreat" })}>Retreat from port</Button>}
        {match.defenderFaction === realm.player && match.canRetreat.length > 1 && <label className="retreat-picker">
          Withdrawal direction
          <select value={retreatIndex} onChange={(event) => setRetreatChoice({ battle: match.id, index: Number(event.target.value) })}>
            {match.canRetreat.map((point, index) => <option key={index} value={index}>{retreatHeading(match.defenderPosition, point)}{index === 0 ? " · default" : ""}</option>)}
          </select>
        </label>}
        {match.defenderFaction === realm.player && <Button disabled={!match.canRetreat.length}
          title={match.canRetreat.length ? "Withdraw 24 steps" : "Route closed or right already used"}
          onClick={() => session.send({ type: "answer-battle", choice: "retreat", target: match.canRetreat[retreatIndex] ?? match.canRetreat[0] })}>Withdraw</Button>}
        {match.defenderFaction === realm.player && !match.canRetreat.length && <small>Route closed or withdrawal right already used.</small>}
      </div>
    </Dialog>)}

    {!incident && realm.campaignStart && !realm.campaignStart.briefingRead && realm.round === 1 && canAct && !match && !realm.report
      && <CampaignOpening start={realm.campaignStart} diplomacy={realm.diplomacy} player={realm.player}
        proceed={() => session.send({ type: "acknowledge-campaign-start" })}
        onProvince={(id) => {
          if (session.send({ type: "acknowledge-campaign-start" })) showDisputedProvince(id);
        }} onFaction={(id) => {
          if (session.send({ type: "acknowledge-campaign-start" })) setOverlay({ kind: "council", id });
        }} />}
    <EventDecision realm={realm} session={session} enabled={!occupation && !incident && !match && !realm.report && !replayOpen && !activeOverlay
      && !realm.diplomacy.pending && !realm.diplomacy.negotiation && !session.trainingDecision
      && (!realm.campaignStart || realm.campaignStart.briefingRead || realm.round > 1)} />
    {incident && <PassageDecision realm={realm} session={session} incident={incident} />}
    {occupation && !realm.report && !match && !replayOpen && !incident && <ConquestDecision realm={realm} session={session} />}
    {!occupation && <IncomingCouncil realm={realm} send={session.send} notice={session.notice} />}
    {realm.phase === "deficit" && realm.turn === realm.player && <Deficit realm={realm} session={session} />}

    {realm.report && !match && !replayOpen && <Dialog title={"Encounter results"} blocked>
      <p>{realm.report.winner === null ? "Both sides lost their fleets." : `Winner · ${factionName(realm.report.winner)}`}</p>
      <p>{battleReasons[realm.report.reason] ?? realm.report.reason} · {remainingTime(realm.report.ticks)}</p>
      {!!realm.report.promotions?.length && <section aria-label={"Unit promotions"}>
        <h3>Unit promotions</h3>
        <ul>{realm.report.promotions.map((promotion) => <li key={promotion.unitId}>
          <strong>{LAND_UNITS[promotion.kind].name}</strong> · {factionName(promotion.faction)}{promotion.garrison ? " · Local guard" : ""}<br />
          {unitExperienceRanks.find(({ id }) => id === promotion.previousRank)?.label} →{" "}
          {unitExperienceRanks.find(({ id }) => id === promotion.rank)?.label} · Battles {promotion.battles}
        </li>)}</ul>
      </section>}
      <div className="action-stack">
        <Button primary onClick={() => { send({ type: "dismiss-report" }); if (realm.report?.cityId) {
          const site = atlas.provinces.find(({ id }) => id === realm.report?.cityId);
          if (site) { setFocus({ kind: "city", id: site.id }); recenter(site.gate); }
        } }}>{occupation ? "Decide city fate" : "Return to map"}</Button>
        {lastBattle && <Button onClick={() => setReplayOpen(true)}>Watch replay</Button>}
      </div>
    </Dialog>}

    {replayOpen && lastBattle && <BattleReplay opening={lastBattle.opening} ending={lastBattle.ending}
      location={locationFor(lastBattle.encounter, realm.player)} onClose={() => setReplayOpen(false)} reducedMotion={settings.reducedMotion} />}

    {realm.phase === "finished" && !realm.report && <Dialog title={realm.winner === realm.player ? "Imperial capital held" : "Campaign ended"} blocked>
      <p>{victor ? `${factionName(victor.id)} won in round ${realm.round}.` : "Your realm lost its last territory."}</p>
      <div className="action-stack"><Button primary onClick={session.goToMenu}>Main menu</Button>
        <Button onClick={() => setOverlay({ kind: "journal" })}>Campaign Journal</Button></div>
    </Dialog>}

    {activeOverlay?.kind === "restoration" && <RestorationDecision realm={realm} session={session}
      cityId={activeOverlay.id} close={() => setOverlay(null)} />}
    {activeOverlay?.kind === "trade-routes" && <TradeRoutes realm={realm} session={session} routes={routes} groups={activeGroups}
      initial={activeOverlay.routeId} groupId={activeOverlay.groupId} close={() => setOverlay(null)}
      show={showTrade} toggle={() => setShowTrade(value => !value)}
      locate={(route, point) => {
        setShowTrade(true); highlightTrade(route.id); setSelectedId(null); setUnitOrder(null); setAgentRoute(null);
        setFocus({ kind: "none", id: "" }); setContextOpen(false); setOverlay(null); recenter(point);
      }} council={id => setOverlay({ kind: "council", id })} />}
    {activeOverlay?.kind === "council" && <Council realm={realm} send={session.send} close={() => setOverlay(null)} target={activeOverlay.id} notice={session.notice}
      onDispute={showDisputedProvince} renderRelations={(props) => <ForeignRelations realm={realm} {...props} />} />}
    {activeOverlay?.kind === "dynasty" && <Dynasty realm={realm} close={() => setOverlay(null)} />}
    {focusedHero && <Commander hero={focusedHero} realm={realm} send={session.send} close={() => setOverlay(null)} />}
    {serviceCity && <CityServices realm={realm} city={serviceCity} session={session} close={() => setOverlay(null)} />}
    {activeOverlay?.kind === "recruit-army" && <ArmyRecruitment realm={realm} armyId={activeOverlay.id} session={session} close={() => setOverlay(null)} />}
    {roster && <GroupRoster group={roster} realm={realm} session={session} close={() => setOverlay(null)}
      onHero={(id) => setOverlay({ kind: "hero", id })}
      onDispatch={(unitId) => {
        selectGroup(roster);
        setUnitOrder({ armyId: roster.id, unitId });
        setOverlay(null);
      }} />}
    {activeOverlay?.kind === "agents" && <AgentsPanel realm={realm} session={session} close={() => setOverlay(null)}
      startAgent={activeOverlay.agentId} startTarget={activeOverlay.targetId} startArmy={activeOverlay.armyId} onRoute={planAgent} />}
    {activeOverlay?.kind === "port-security" && <PortSecurity realm={realm} session={session} portId={activeOverlay.portId}
      preferred={activeOverlay.groupId} close={() => setOverlay(null)} />}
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
    {activeOverlay?.kind === "turn" && <Dialog title={"End turn?"} onClose={() => setOverlay(null)}>
      <p>Unused movement will expire. Other realms then take their turns.</p>
      <div className="setup-row"><Button onClick={() => setOverlay(null)}>To map</Button><Button primary onClick={() => { send({ type: "end-turn" }); setOverlay(null); }}>End turn</Button></div>
    </Dialog>}
    {activeOverlay?.kind === "taxes" && <TaxPolicy realm={realm} session={session} initialCityId={activeOverlay.cityId} close={() => setOverlay(null)} />}
    {activeOverlay?.kind === "ledger" && treasury && <Dialog title={"Treasury"} onClose={() => setOverlay(null)}>
      {!realm.tutorial && <Button onClick={() => setOverlay({ kind: "taxes" })}><Icon name="coin" /> Taxes</Button>}
      <div className="realm-segments">
        <Button aria-pressed={incomeView === "forecast"} onClick={() => setIncomeView("forecast")}>Next turn</Button>
        <Button disabled={!player.ledger} aria-pressed={incomeView === "previous"} onClick={() => setIncomeView("previous")}>Last ledger</Button>
      </div>
      <p>{incomeView === "forecast" ? "Next payment under current conditions." : `Payment for round ${treasury.round ?? realm.round}.`}</p>
      <dl className="realm-data">
        <div><dt>City income</dt><dd>+{treasury.gold - (treasury.levelIncome ?? 0)}</dd></div>
        {!!treasury.levelIncome && <div><dt>City growth</dt><dd>+{treasury.levelIncome}</dd></div>}
        {!!treasury.supportGold && <div><dt>Support for small realms</dt><dd>{`+${treasury.supportGold} gold · +${treasury.supportReserves ?? 0} res.`}</dd></div>}
        <div><dt>Voyages</dt><dd>+{treasury.portIncome}</dd></div>
        <div><dt>Trade agreement</dt><dd>+{treasury.treatyIncome}</dd></div><div><dt>Army upkeep</dt><dd>−{treasury.landUpkeep}</dd></div>
        {!!treasury.tributePaid && <div><dt>Treaty payments</dt><dd>−{treasury.tributePaid}</dd></div>}
        <div><dt>Fleet upkeep</dt><dd>−{treasury.fleetUpkeep}</dd></div><div><dt>Gold</dt><dd>{treasury.net >= 0 ? "+" : ""}{treasury.net}</dd></div>
        <div><dt>Reserves</dt><dd>+{treasury.reserves}</dd></div>
      </dl>
      {!realm.tutorial && <dl className="realm-data" aria-label={"Stockpiles and production"}>
        {provinceCommodities.map((commodity) => <div key={commodity}>
          <dt>{commodityNames[commodity]}</dt>
          <dd>{provinceStock(player)[commodity]}{treasury.production ? `  · +${treasury.production[commodity]} per turn` : ""}</dd>
        </div>)}
        {!!treasury.foodUse && <div><dt>City food consumption</dt><dd>−{treasury.foodUse}</dd></div>}
        {!!treasury.foodTributePaid && <div><dt>Contract deliveries</dt><dd>−{treasury.foodTributePaid} units</dd></div>}
        {provinceCommodities.map((kind) => !!treasury.materialTributePaid?.[kind] && <div key={kind}>
          <dt>Contract deliveries · {commodityNames[kind]}</dt><dd>−{treasury.materialTributePaid[kind]} units</dd>
        </div>)}
        {!!treasury.foodShortage && <div><dt>Food shortage</dt><dd>{treasury.foodShortage}</dd></div>}
      </dl>}
      {incomeView === "previous" && treasury.voyages?.map((voyage) => <p key={voyage.portId}>
        {provinceName(voyage.portId)} · {voyage.income ? `+${voyage.income} gold` : "Voyage unpaid"}
      </p>)}
    </Dialog>}
    {activeOverlay?.kind === "victory" && <Dialog title={"Imperial capital"} onClose={() => setOverlay(null)} compact>
      <p>{`Hold the palace and at least ${realmVictoryProvinces} provinces, including the capital, for ${realmVictoryRounds} full rounds in a row.`}</p>
      <Button onClick={() => {
        const destination = atlas.provinces.find(({ id }) => id === imperialCapitalId);
        if (!destination) return;
        setFocus({ kind: "city", id: destination.id });
        setContextOpen(true);
        recenter(destination.gate);
        setOverlay(null);
      }}><IntelCrest intel={palaceIntel} /> Show palace</Button>
      <dl className="realm-data">{realm.factions.filter(({ eliminated }) => !eliminated).map((faction) =>
        <div key={faction.id}><dt><Crest id={faction.id} /> {factionName(faction.id)}</dt>
          <dd>{faction.id === realm.player ? `${cities.length}/${realmVictoryProvinces} prov. · ${faction.streak}/${realmVictoryRounds} r.`
            : `${Object.values(cityIntel).filter((report) => report.status === "live" && report.owner === faction.id).length} known provinces`}</dd></div>)}</dl>
    </Dialog>}
    {activeOverlay?.kind === "cities" && <Dialog title={"Cities of Crownmere"} onClose={() => setOverlay(null)} wide>
      <input className="realm-city-search" type="search" value={citySearch} placeholder={"Search cities"}
        aria-label={"Search cities"} onChange={(event) => setCitySearch(event.target.value)} />
      <div className="realm-buy-list">{atlas.provinces
        .filter(({ name }) => [name, translate(name)].some((label) => label.toLocaleLowerCase().includes(citySearch.trim().toLocaleLowerCase()))).map((entry) => {
        const report = cityIntel[entry.id];
        const capitalSeat = report?.status !== "unknown" && realm.cities.find(({ id }) => id === entry.id)?.capitalSeat;
        return <Button key={entry.id} onClick={() => {
          pickMap({ point: entry.gate, markerId: entry.id });
          recenter(entry.gate);
          setOverlay(null);
        }}><IntelCrest intel={report} /><span><b>{entry.name}</b><small>{entry.id === imperialCapitalId ? "Imperial capital" : cityLabel[realmCityKind({ capitalSeat: capitalSeat || undefined }, entry.type)]} · {intelOwnerName(report)}</small></span></Button>;
      })}</div>
    </Dialog>}
    {activeOverlay?.kind === "journal" && <Chronicle realm={realm} session={session} close={() => setOverlay(null)}
      replay={lastBattle ? () => { setOverlay(null); setReplayOpen(true); } : undefined} />}
    {selectedMonument && <ArchivedBattleReport key={selectedMonument.id} report={selectedMonument.report}
      round={selectedMonument.round} player={realm.player} close={() => setOverlay(null)} />}
    {activeOverlay?.kind === "menu" && <Dialog title={"Campaign paused"} onClose={() => setOverlay(null)}>
      <CampaignArtwork scene="kingdom" faction={realm.player} />
      {session.save.error && session.notice && <p role="status">{session.notice}</p>}
      <div className="campaign-menu-actions">
        <Button primary onClick={() => setOverlay(null)}>Continue</Button>
        {session.snapshot?.campaign && <ManualSaveAction save={session.saveManual} />}
        <Button onClick={() => toggleForces("army", menuButton.current)}>Your forces</Button>
        {!realm.tutorial && <Button onClick={() => setOverlay({ kind: "agents" })}>Intelligence</Button>}
        <Button onClick={() => setOverlay({ kind: "settings" })}>Settings</Button>
        <Button onClick={() => setOverlay({ kind: "help" })}>Codex</Button>
        <Button onClick={() => { setOverlay(null); onTraining(); }}>Training</Button>
        <Button className="campaign-menu-exit" onClick={session.goToMenu}>{trainingPractice ? "Back to lessons" : "Main menu"}</Button>
      </div>
    </Dialog>}
    {activeOverlay?.kind === "settings" && <Dialog title={"Settings"} onClose={() => setOverlay(null)}><Preferences settings={settings} toggle={toggle} /></Dialog>}
    {activeOverlay?.kind === "help" && <CampaignCodex atlas={atlas} realm={realm} close={() => setOverlay(null)} /> }
  </main>;
}

function dockStatus(voyage: { income: number; reason: string } | null, port: boolean) {
  if (!port) return null;
  return <div><dt>Voyage</dt><dd>{voyage?.income ? `+${voyage.income} gold` : voyage?.reason === "blockade" ? "Blockade"
    : voyage?.reason === "damaged" ? "Dock damaged" : "Route closed"}</dd></div>;
}
