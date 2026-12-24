import { Board } from '../view/Board';
import type { BoardDeploymentZone, BoardMarker, BoardSelection } from '../view/Board';
import { cue } from './audio';
import { battleSettlementMarkers, battleStructureMarkers } from './battle-board-markers';
import { splitMountedMarkers } from './battleMountedMarkers';
import { battleMountMarkers } from './battleMountMarkers';
import { alliedBattleAnnotations } from './BattleReinforcements';
import {
  battleSiegeSites, battleTowerSites, battleWallSectionSites, canDefendWall, nearestBattleWallPosts,
  nearestSiegeWallSection, siegeActionFor, siegeMarkerId, siegeSiteMarkers,
} from './battleSiege';
import type { SiegeSite, WallPost } from './battleSiege';
import { readSelection, revealPickedCards, selectionPrefix } from './combat-selection';
import { combatUnits, pendingCombatAction } from './combat-view-model';
import type { Combat, CombatLocation } from './combat-view-model';
import { CombatHud } from './CombatHud';
import { factionColor, factionName } from './ui';
import {
  BATTLE_CONSTRUCTIONS, battleDeploymentZone, battleLadderQuote, battleUnitAttackRange,
  battleUnitCanReceiveOrders, battleUnitCombatKind, battleUnitElevation, battleUnitFootCohort,
  battleWeaponStructureRange, deploymentZoneFits, landUnitCanAttackWallSection, landUnitCanClimb,
  navalDeploymentZone, siegeWeaponProfile, tacticalSettlementTerrain, tacticalToWorld, worldToTactical,
} from '@crownmere/simulation';
import type {
  BattleConfigurationOrder, battleConstructionQuote, BattleOrder, BattleUnit, NavalOrder, Point,
} from '@crownmere/simulation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

export { alliedBattleAnnotations, BattleReinforcements, friendlyBattleWaves } from "./BattleReinforcements";
export { battleSettlementMarkers, battleStructureMarkers } from "./battle-board-markers";
export { battleFaction, remainingTime } from "./combat-view-model";
export type { Combat, CombatLocation } from "./combat-view-model";

type Construction = Extract<BattleOrder, { type: "build" }>["structure"];

type SiegeTarget = { id: string; kind: "wall" | "tower"; preview?: boolean };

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

export function CombatView({ combat, location, controls, saveManual, notice, reducedMotion, highQuality, player, campaignId, tutorialHint, onTraining, trainingPractice }: {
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
  onTraining?: () => void;
  trainingPractice?: boolean;
}) {
  const selectionKey = `${campaignId ?? "local"}/${combat.state.id}`;
  const [picked, setPicked] = useState(() => readSelection(selectionKey));
  const [boxSelection, setBoxSelection] = useState(false);
  const [buildTool, setBuildTool] = useState<Construction>();
  const [confirm, setConfirm] = useState(false);
  const [wallAssignment, setWallAssignment] = useState<{ unitId: string; text: string }>();
  const [siegeTarget, setSiegeTarget] = useState<SiegeTarget>();
  const cardRail = useRef<HTMLDivElement>(null);
  const field = location.field;
  const landBattle = combat.kind === "land" ? combat.state : undefined;
  const landSpec = landBattle?.spec;
  const { settlement, settlementDamage, naturalRelief, fieldCamp } = landSpec ?? {};
  const gateOpen = Boolean(location.gate);
  const land = useMemo(() => tacticalSettlementTerrain(field, { settlement, cityId: settlement?.cityId, gateOpen, naturalRelief, fieldCamp }),
    [field, settlement, gateOpen, naturalRelief, fieldCamp]);
  const rangeElevation = useMemo(() => {
    const heightAt = land.elevationAt;
    return heightAt && ((point: Point) => heightAt(worldToTactical(point, field)));
  }, [land, field]);
  const units = combatUnits(combat, location, land);
  const friendly = units.filter((unit) => unit.side === location.playerSide && !unit.allied);
  const living = friendly.filter(({ canAct }) => canAct);
  const selection = picked?.filter((id) => living.some((unit) => unit.id === id)) ?? living.slice(0, 1).map(({ id }) => id);
  const selected = friendly.find((unit) => selection.includes(unit.id));
  const deploying = combat.stage === "deployment";
  const water = combat.kind === "naval";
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
  const [reliefView, setReliefView] = useState<{ center: Point; key: number }>();
  const siegeSites = landBattle ? battleSiegeSites(landBattle) : [];
  const ownDefender = location.playerSide === "defender";
  const selectedLandUnits = landBattle?.units.filter(({ id }) => selection.includes(id)) ?? [];
  const shooters = selectedLandUnits.flatMap((unit) => {
    const foot = unit.kind === "RB" ? battleUnitFootCohort(unit) : undefined;
    return foot ? [unit, { ...foot, id: `foot/${unit.id}` }] : [unit];
  });
  const shootingUnits = landBattle && !combat.auto && !landBattle.result ? shooters.flatMap((unit) => {
    const kind = battleUnitCombatKind(unit);
    const weapon = siegeWeaponProfile(kind);
    if (kind !== "B" && kind !== "RB" && !weapon) return [];
    return [{
      id: unit.id, point: tacticalToWorld(unit.position, field), elevation: battleUnitElevation(landBattle, unit, land),
      kind: landBattle.ballistaRangeRules ? kind : undefined,
      maximum: battleUnitAttackRange(landBattle, unit), minimum: weapon?.minimumRange ?? 0,
      structures: battleWeaponStructureRange(landBattle, kind),
    }];
  }) : [];
  const selectedViews = living.filter(({ id }) => selection.includes(id));
  const defenders = ownDefender ? selectedLandUnits.filter(canDefendWall) : [];
  const canTapWall = defenders.length > 0 && siegeSites.some((site) => site.kind === "wall");
  const seekingWall = canTapWall && defenders.some((unit) => !unit.wallStationId && unit.order.type !== "wall"
    && !landBattle?.pending.some(({ unitId, order }) => unitId === unit.id && order.type === "wall"));
  const availableSites = siegeSites.filter((site) => site.kind === "gate" || (ownDefender
    ? canTapWall && site.kind === "wall" && !site.occupant && !site.reservedBy
    : site.kind === "ladder"));
  const gateSites = siegeSites.filter((site) => site.kind === "gate");
  const wallSections = landBattle ? battleWallSectionSites(landBattle) : [];
  const towers = landBattle ? battleTowerSites(landBattle) : [];
  const siegeAttackers = !deploying && !ownDefender && (wallSections.length || towers.length)
    ? selectedLandUnits.filter(({ kind, commander }) => !commander && landUnitCanAttackWallSection(kind)) : [];
  const activeSiegeOrder = landBattle && selectedLandUnits.map((unit) => pendingCombatAction(landBattle, unit.id)?.order ?? unit.order)
    .find((order) => order.type === "wall-section" || order.type === "siege-tower");
  const aimed: SiegeTarget | undefined = siegeTarget ?? (activeSiegeOrder?.type === "wall-section" ? { kind: "wall", id: activeSiegeOrder.sectionId }
    : activeSiegeOrder?.type === "siege-tower" ? { kind: "tower", id: activeSiegeOrder.towerId } : undefined);
  const towerTarget = aimed?.kind === "tower";
  const aimedSite = aimed && (towerTarget ? towers : wallSections).find(({ id }) => id === aimed.id);
  const engineer = deploying || combat.auto || landBattle?.result ? undefined
    : selectedLandUnits.find(({ kind }) => kind === "ENG");
  const pendingEngineerAction = engineer && landBattle && pendingCombatAction(landBattle, engineer.id);
  const engineerOrder = pendingEngineerAction?.order ?? engineer?.order;
  const buildOrder = engineerOrder?.type === "build" ? engineerOrder : undefined;
  const construction = pendingEngineerAction && !buildOrder ? undefined : engineer?.construction;
  const constructionSite = construction?.position ?? buildOrder?.to;
  const constructionKind = construction?.kind ?? buildOrder?.structure;
  const waitingToBuild = Boolean(pendingEngineerAction && !pendingEngineerAction.path.length);
  const gateStrength = combat.kind === "land" && location.gate ? combat.state.gateStrength : null;
  // Only an explicit pick changes this array. Simulation ticks must leave
  // the roster where the player scrolled it.
  useLayoutEffect(() => {
    if (picked?.length && cardRail.current) revealPickedCards(cardRail.current, reducedMotion);
  }, [picked, reducedMotion]);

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
      ? "Tap a wall or tower to attack."
      : canTargetWall && landBattle?.spec.siege?.walls?.length && landUnitCanClimb(battleUnitCombatKind(unit))
        ? "Tap a wall to place a ladder." : "";
    controls.message(hint);
  }

  function chooseBox(ids: readonly string[]) {
    const eligible = living.filter(({ id }) => ids.includes(id)).map(({ id }) => id);
    setPicked(eligible);
    setBoxSelection(false);
    setSiegeTarget(undefined);
    controls.message(eligible.length ? "" : "No friendly units in the selection.");
    if (eligible.length) cue("selected", player, eligible[0]);
  }

  function order(value: BattleOrder | NavalOrder, unitIds = selection) {
    const subjects = unitIds.filter((id) => living.some((unit) => unit.id === id));
    const accepted = !subjects.length ? 0 : water ? controls.navalOrder(subjects, value as NavalOrder)
      : controls.landOrder(subjects, value as BattleOrder);
    controls.message(accepted ? subjects.length > 1 ? `Order accepted · ${accepted}/${subjects.length}.` : "Order accepted."
      : "Order unavailable. Check the target and path.", accepted > 0);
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
    if (!accepted) controls.message("This unit cannot accept that order.", false);
    else if (value.type === "dismount") controls.message(accepted > 1 ? "Cavalry dismounted." : "Unit dismounted.", true);
    else if (value.type === "remount") controls.message("Cavalry remounted.", true);
    else if (value.type === "spacing") controls.message(value.spacing === "loose"
      ? "Open order · fewer missile losses, weaker in melee."
      : "Close ranks · stronger in melee, more vulnerable to missiles.", true);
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
        setWallAssignment({ unitId: unit.id, text: deploying ? "Unit manned the wall." : "Unit moving to its wall position." });
        controls.message("", true);
        return;
      }
    }
    controls.message(posts.length === 1 && (posts[0].occupant || posts[0].reservedBy)
      ? "A unit is already assigned here." : "No available wall position here.", false);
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
    if (!foot.length) { controls.message("Select infantry or engineers to assault the wall.", false); return; }
    const to = worldToTactical(wallPoint, field);
    const terrain = tacticalSettlementTerrain(field, { settlement, cityId: settlement?.cityId, gateOpen: true, naturalRelief });
    const quotes = foot.map((unit) => ({ unit, quote: battleLadderQuote(landBattle, unit.id, to, terrain) }));
    const eligible = quotes.filter(({ quote }) => quote.entry);
    if (!eligible.length) { controls.message(quotes[0].quote.error ?? "Section unavailable.", false); return; }
    const accepted = controls.landOrder(eligible.map(({ unit }) => unit.id), { type: "deploy-ladder", to });
    const accelerated = eligible.some(({ quote }) => quote.accelerated);
    controls.message(accepted ? accelerated ? "To the wall · engineers double deployment speed" : "To the wall · deploy ladder and climb"
      : "A clear approach is required for the ladder.", !!accepted);
    if (accepted) tutorialHint?.dismiss();
  }

  function deployAt(id: string, point: Point) {
    const accepted = controls.deploy(id, point);
    controls.message(accepted ? "Deployment confirmed." : deployment && !deploymentZoneFits(deployment.friendly, point)
      ? "Deploy troops only in your deployment zone." : "Not enough space or no path to this point.", accepted);
    return accepted;
  }

  function deployGroupAt(point: Point) {
    const placed = controls.deployGroup(selection, point);
    controls.message(placed ? "Deployment confirmed." : "Formation needs clear space inside your deployment zone.", placed > 0);
  }

  function mapSelect({ point, markerId, wallPoint, wallId, towerId }: BoardSelection) {
    if (combat.auto || boxSelection) return;
    const hit = units.find((unit) => unit.id === markerId);
    const mounts = landBattle?.looseMounts?.find((group) => group.id === markerId && group.count > 0);
    const site = markerId && availableSites.find(({ id }) => siegeMarkerId(id) === markerId);
    const tower = towerId && towers.find(({ id }) => id === towerId);
    const tactical = worldToTactical(point, field);
    if (engineer && buildTool) {
      const accepted = controls.landOrder([engineer.id], { type: "build", structure: buildTool, to: tactical });
      if (!accepted) {
        const quote = controls.constructionQuote(engineer.id, buildTool, tactical);
        controls.message(quote?.error ?? "Cannot place an obstacle here.", false);
        return;
      }
      setBuildTool(undefined);
      controls.message("Order accepted.", true);
      tutorialHint?.dismiss();
    } else if (mounts) {
      if (mounts.side !== location.playerSide) {
        if (!deploying && selected) order({ type: "attack", targetId: mounts.id });
        return;
      }
      const owner = living.find(({ id }) => id === mounts.unitId);
      if (!owner) {
        controls.message(`Riderless mounts · ${mounts.count}`);
      } else if (!selection.includes(owner.id)) {
        choose(owner.id);
        controls.message(`Unit mounts · ${mounts.count}`);
      } else if (owner.canRemount) {
        configure({ type: "remount" }, [owner.id]);
      } else if (!deploying && owner.onFoot) {
        if (order({ type: "move", to: mounts.position }, [owner.id])) controls.message("The unit is returning to its mounts.", true);
      }
    } else if (hit?.side === location.playerSide && hit.allied) {
      focusRelief(hit.point);
      controls.message(`${factionName(hit.faction)} · Allied unit controlled by AI.`);
    } else if (hit?.side === location.playerSide && hit.canAct) {
      choose(hit.id);
    } else if (!deploying && selected && hit && hit.side !== location.playerSide && hit.strength > 0) {
      order({ type: water ? "contest" : "attack", targetId: hit.id });
    } else if (site && orderAtSiegeSite(site)) {
      return;
    } else if (tower && siegeAttackers.length) {
      if (tower.strength) order({ type: "siege-tower", towerId: tower.id }, siegeAttackers.map(({ id }) => id));
      else controls.message("Tower already destroyed.");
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
    label: unit.allied ? `${unit.label} · ${factionName(unit.faction)} · ${unit.side === location.playerSide ? "Allies · AI" : "Enemy"}` : undefined,
    selected: selection.includes(unit.id), unitType: unit.type, moving: unit.moving, heading: unit.heading, yieldingTo: unit.yieldingTo,
    battleTick: landBattle?.tick, snapMotion: deploying || reducedMotion,
    selectionEligible: unit.side === location.playerSide && !unit.allied && unit.canAct,
    figures: unit.figures, commander: Boolean(unit.commander), routed: unit.routed, closeCombat: unit.closeCombat, meleeTargetId: unit.meleeTargetId,
    formation: unit.formation, pace: unit.pace, spacing: unit.spacing, dismounted: unit.dismounted, ...unit.wall,
  }));
  if (landBattle) {
    splitMountedMarkers(markers, landBattle, field, land);
    markers.push(...battleMountMarkers(landBattle, location, land, selection), ...battleStructureMarkers(landBattle, location),
      ...alliedBattleAnnotations(landBattle, location, land));
  }
  markers.push(...battleSettlementMarkers(settlement, !!gateSites.length || gateStrength === 0, settlementDamage));
  if (landBattle && siegeSites.length) markers.push(...siegeSiteMarkers(availableSites, field, seekingWall));
  else if (location.gate) markers.push({ id: "combat-gate", kind: "gate", point: location.gate.point, label: "Gate", color: "#F0C777", strength: gateStrength ?? 0 });
  if (aimedSite) {
    const damaged = aimedSite.strength < aimedSite.capacity;
    const label = !aimedSite.strength ? (towerTarget ? "Ruins" : "Breach")
      : damaged ? `${Math.ceil(aimedSite.strength)}/${aimedSite.capacity}` : aimed?.preview ? "Artillery target" : undefined;
    if (label) markers.push({
      id: `siege-target/${aimedSite.id}`, kind: "landmark", point: tacticalToWorld(aimedSite.point, field),
      color: aimedSite.strength ? "#F0C777" : "#afcc8b", annotation: true, prominent: true,
      label, labelAnchor: "above", elevation: aimedSite.strength ? aimedSite.elevation : 0,
    });
  }
  if (water) markers.push({
    id: "combat-circle", kind: "landmark", point: tacticalToWorld(combat.state.spec.meeting, field), label: "Circle control", color: "#E6CF9B", radius: 6,
  });
  if (engineer && constructionSite && constructionKind) markers.push({
    id: `construction-site/${engineer.id}`, kind: "landmark", point: tacticalToWorld(constructionSite, field),
    label: BATTLE_CONSTRUCTIONS[constructionKind].name, color: construction ? "#afcc8b" : "#F0C777",
    annotation: true, prominent: true, labelAnchor: "above",
  });
  const routeUnit = buildOrder && engineer ? selectedViews.find(({ id }) => id === engineer.id) : selected;
  const planned = routeUnit?.path?.length ? [routeUnit.point, ...routeUnit.path].map((point) => tacticalToWorld(point, field)) : undefined;
  return <section className={`realm-combat${reducedMotion && !combat.state.result ? " realm-combat-dissolve" : ""}`} aria-label={"Battlefield"}>
    <div className="realm-combat-board">
      <Board mode="battle" weather={combat.state.spec.weather} center={reliefView?.center} cameraKey={reliefView?.key} viewKey={`realm/battle/${selectionKey}`}
        bounds={{ minX: field.origin[0], minY: field.origin[1], maxX: field.origin[0] + field.size[0], maxY: field.origin[1] + field.size[1] }}
        markers={markers} settlement={settlement} settlementDamage={settlementDamage}
        fallen={landBattle && { batches: landBattle.fallen, attacker: location.attacker, defender: location.defender }}
        projectiles={landBattle && !reducedMotion && !landBattle.result ? landBattle : undefined}
        wallSectionStrengths={landBattle?.wallSectionStrengths} towerStrengths={landBattle?.towerStrengths}
        naturalRelief={naturalRelief} fieldCamp={fieldCamp}
        shootingRanges={shootingUnits.length ? { units: shootingUnits, layered: Boolean(landSpec?.siege?.walls?.length), elevationAt: rangeElevation } : undefined}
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
    <CombatHud combat={combat} location={location} controls={controls} tutorialHint={tutorialHint} trainingPractice={trainingPractice}
      onTraining={onTraining} saveManual={saveManual} notice={notice} reducedMotion={reducedMotion} settlement={settlement}
      selectedLandUnits={selectedLandUnits} selectedViews={selectedViews} friendly={friendly} selected={selected}
      selection={selection} shootingUnits={shootingUnits} gateSites={gateSites} gateStrength={gateStrength}
      hasWallTargets={wallSections.length > 0 || towers.length > 0} seekingWall={seekingWall} wallAssignment={wallAssignment}
      engineer={engineer} buildTool={buildTool} buildOrder={buildOrder} construction={construction} waitingToBuild={waitingToBuild}
      boxSelection={boxSelection} confirm={confirm} cardRail={cardRail} setBoxSelection={setBoxSelection} setBuildTool={setBuildTool}
      setConfirm={setConfirm} focusRelief={focusRelief} choose={choose} order={order} configure={configure} />
  </section>;
}
