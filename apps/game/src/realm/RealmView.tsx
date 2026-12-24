import { useEffect, useMemo, useRef, useState } from "react";
import {
  atlas, availableSkills, cityDevelopment, diplomaticStatus, forecastRealmFleetMarch, forecastRealmMarch,
  planRealmAgentMarch, realmAgentList, realmCitiesIntel, realmCityDamage, realmDiplomacyActor, realmOccupationDecision, realmPassageDecision,
  realmProvinceEventChoices, realmSightAreas, realmTradeRoutes, worldTerrainVersion,
} from "@crownmere/simulation";
import type { Point, RealmAction, RealmAgent, RealmState } from "@crownmere/simulation";
import { BATTLE_APPROACH_MS } from "../view/Board";
import type { BoardSelection, CampaignCityProfile } from "../view/Board";
import { CombatView } from "./CombatView";
import { CampaignContextCard } from "./CampaignContextCard";
import { CampaignFooter, CampaignHeader } from "./CampaignHud";
import { CampaignMap } from "./CampaignMap";
import { CampaignOverlays } from "./CampaignOverlays";
import type { CampaignOverlay } from "./CampaignOverlays";
import { campaignCombatLocation } from "./CampaignBattleDecision";
import { BattleReport } from "./BattleReport";
import { outcome } from "./battle-report";
import { campaignBattleMonuments } from "./battle-monuments";
import { campaignMapMarkers } from "./campaign-map-markers";
import { cityLabel, pointDistance, tutorialHints } from "./campaign-view-state";
import type { AgentRoute, Focus, UnitOrder } from "./campaign-view-state";
import { Forces } from "./Forces";
import type { Group } from "./Services";
import { Button, factionColor, provinceName } from "./ui";
import type { Settings } from "./settings";
import type { RealmSession } from "./useRealm";
import { cue } from "./audio";
import "./campaign-hud.css";
import "./campaign-context.css";

export function RealmView({ realm, session, settings, toggle, onTraining, trainingPractice }: {
  realm: RealmState; session: RealmSession; settings: Settings; toggle: (key: keyof Settings) => void;
  onTraining: () => void; trainingPractice: boolean;
}) {
  const home = atlas.provinces.find(({ id }) => id === atlas.factions.find(({ id }) => id === realm.player)?.capital)!;
  const [focus, setFocus] = useState<Focus>({ kind: "city", id: home.id });
  const [contextOpen, setContextOpen] = useState(true);
  const [showTrade, setShowTrade] = useState(true);
  const [highlightedTrade, highlightTrade] = useState<string>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [unitOrder, setUnitOrder] = useState<UnitOrder | null>(null);
  const [agentRoute, setAgentRoute] = useState<AgentRoute | null>(null);
  const [overlay, setOverlay] = useState<CampaignOverlay | null>(null);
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

  const match = realm.pending;
  const incident = occupation ? undefined : realmPassageDecision(realm);
  const decisions = (realm.fieldPromotions?.length ?? 0) + realmProvinceEventChoices(realm, realm.player).length;
  const routes = useMemo(() => match ? [] : realmTradeRoutes(realm, realm.player), [realm, match]);
  const monuments = useMemo(() => campaignBattleMonuments(realm), [realm]);
  const plans = useMemo(() => match ? [] : activeGroups.flatMap(group => {
    if (group.faction !== realm.player || (!group.marchOrder && !(group.type === "army" && group.dispatch))) return [];
    const plan = group.type === "army" ? forecastRealmMarch(realm, group.id) : forecastRealmFleetMarch(realm, group.id);
    return plan ? [{ id: group.id, legs: plan.legs }] : [];
  }), [realm, activeGroups, match]);
  const marchLegs = useMemo(() => plans.filter(p => !selected || p.id === selected.id).flatMap(p => p.legs), [plans, selected]);
  const combat = session.snapshot?.combat;
  const tactical = session.snapshot?.tactical;
  const location = match ? campaignCombatLocation(match, realm.player) : undefined;
  if (location && tactical) location.label = tactical.title;
  const combatOutcome = combat && location ? outcome(combat, location) : null;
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

  const markers = campaignMapMarkers({
    realm, cityIntel, visibleGroups, marchTrails, botMarch: session.botMarch, monuments, agents,
    focus: {
      city: focus.id, group: selectedId, agent: focusedAgent?.id,
      monument: overlay?.kind === "battle-monument" ? overlay.id : undefined,
    },
  });

  const activeOverlay = match || incident || occupation || realmDiplomacyActor(realm) === realm.player
    ? null : overlay;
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

  return <main className={`realm-shell${inspecting ? " realm-inspecting" : ""}`} inert={approachingBattle}>
    <CampaignHeader realm={realm} ownArmy={ownArmy} showOwnership={showOwnership} inspecting={inspecting}
      trainingPractice={trainingPractice} menuButton={menuButton} onTraining={onTraining} setOverlay={setOverlay}
      openTreasury={() => { setIncomeView("forecast"); setOverlay({ kind: "ledger" }); }}
      toggleOwnership={() => setShowOwnership(!showOwnership)}
      inspectMap={() => { setOverlay(current => current?.kind === "forces" ? null : current); setInspecting(true); }}
      showControls={() => setInspecting(false)} />
    <div className="realm-theater">
      <CampaignMap realm={realm} session={session} activeOverlay={activeOverlay} overview={overview} selectedId={selected?.id}
        armies={armies} fleets={fleets} ownArmy={ownArmy} ownFleet={ownFleet} readyHero={readyHero}
        agentRoute={agentRoute} agentPlan={agentPlan} focusedAgentMovement={focusedAgent?.movement} activeHint={activeHint}
        setOverlay={setOverlay} toggleForces={toggleForces} shortcut={shortcut} recenter={recenter} closeHint={closeHint}
        toggleOverview={() => { if (!overview) setContextOpen(false); setOverview(!overview); setCameraKey(key => key + 1); }}
        focusCapital={() => { setFocus({ kind: "city", id: home.id }); setContextOpen(true); recenter(home.gate); }}
        clearAgentRoute={() => setAgentRoute(null)} disableHints={() => { session.disableHints(); setHint(null); }}
        board={{
          mode: "campaign", viewKey: `realm/map/${worldTerrainVersion}/${session.snapshot?.campaignId ?? realm.player}`,
          center: viewCenter, cameraKey, overview, showZoomControls: true, pickMode: inspecting ? "none" : selected ? "direct" : "markers",
          registerMarchViewport: activeOverlay ? undefined : session.registerMarchViewport, battleApproach: approach,
          paused: settings.reducedMotion, renderProfile: settings.highQuality ? "high" : "basic", adaptiveQuality: true, markers,
          route: inspecting ? undefined : agentPlan?.route?.points, onSelect: pickMap,
          tradeRoutes: showTrade && !inspecting ? routes : undefined, selectedTradeRoute: highlightedTrade,
          pickTradeRoutes: showTrade && !selected && !agentRoute && !inspecting, marchLegs: inspecting ? undefined : marchLegs,
          fog, cityProfiles, ownership: showOwnership ? Object.entries(cityIntel).flatMap(([id, report]) =>
            report.status !== "live" || report.owner === null ? [] : [{ provinceId: id, color: factionColor(report.owner) }]) : undefined,
        }} />
      <CampaignContextCard realm={realm} focus={focus} contextOpen={contextOpen} canAct={canAct} selected={selected}
        focusedGroup={focusedGroup} focusedAgent={focusedAgent} ownArmy={ownArmy} ownedFleetCount={fleets.length}
        agents={agents} cityIntel={cityIntel} routes={routes} marchLegs={marchLegs} unitOrder={unitOrder}
        tutorialActive={tutorialActive} notice={session.notice} setFocus={setFocus} setOverlay={setOverlay}
        send={send} plan={plan} closeHint={closeHint} setTutorial={setTutorial}
        clear={() => {
          setContextOpen(false);
          setSelectedId(null);
          setUnitOrder(null);
          setAgentRoute(null);
          setFocus({ kind: "none", id: "" });
          session.message("");
        }}
        expand={() => setContextOpen(true)} selectUnit={(armyId, unitId) => { setSelectedId(armyId); setUnitOrder({ armyId, unitId }); }}
        returnToArmy={() => setUnitOrder(null)} clearAgentRoute={() => setAgentRoute(null)} />
      {activeOverlay?.kind === "forces" && <Forces groups={groupList} realm={realm} selected={selectedId} type={activeOverlay.type}
        changeType={(type) => setOverlay({ kind: "forces", type })} close={closeForces}
        choose={(group) => { shortcut(group); closeForces(true); }} />}
    </div>

    <CampaignFooter realm={realm} session={session} decisions={decisions} canAct={canAct} activeGroups={activeGroups}
      setOverlay={setOverlay} send={send} />

    <CampaignOverlays realm={realm} session={session} settings={settings} activeOverlay={activeOverlay}
      occupation={occupation} incident={incident} canAct={canAct} location={location} approachingBattle={approachingBattle}
      retreatIndex={retreatIndex} replayOpen={replayOpen} trainingPractice={trainingPractice} incomeView={incomeView}
      citySearch={citySearch} cityIntel={cityIntel} cityLabels={cityLabel} activeGroups={activeGroups} groups={groupList}
      monuments={monuments} routes={routes} showTrade={showTrade}
      actions={{
        toggle, setOverlay, setFocus, setContextOpen, setReplayOpen, setIncomeView, setCitySearch, openBattle,
        onRetreatIndex: (battle, index) => setRetreatChoice({ battle, index }), showDisputedProvince, recenter,
        toggleTrade: () => setShowTrade(value => !value),
        locateTrade: (id, point) => {
          setShowTrade(true);
          highlightTrade(id);
          setSelectedId(null);
          setUnitOrder(null);
          setAgentRoute(null);
          setFocus({ kind: "none", id: "" });
          setContextOpen(false);
          setOverlay(null);
          recenter(point);
        },
        dispatchUnit: (roster, unitId) => {
          selectGroup(roster);
          setUnitOrder({ armyId: roster.id, unitId });
          setOverlay(null);
        },
        planAgent, transport,
        chooseFleetPort: (fleet, port) => {
          const destination = atlas.provinces.find(({ id }) => id === port.id)!;
          setFocus({ kind: "city", id: port.id });
          setContextOpen(true);
          setOverlay(null);
          if (pointDistance(fleet.position, port.dock) > 160) { setOverview(true); setCameraKey(key => key + 1); }
          else recenter(destination.gate);
        },
        pickMap, openForces: () => toggleForces("army", menuButton.current), onTraining,
      }} />
  </main>;
}
