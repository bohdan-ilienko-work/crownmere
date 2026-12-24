import { useEffect, useMemo, useReducer, useState } from "react";
import {
  atlas, battleArcherInMelee, battleUnitFigureLimit, battleUnitMeleeOpponent, battleUnitSpacing, battleUnitVisibleTo, BATTLE_TICK_MS, createBattleReplay, NAVAL_CIRCLE_RADIUS, stepBattleReplay,
  tacticalSettlementTerrain, tacticalToWorld,
} from "@crownmere/simulation";
import type { BattleSide, Point, ReplayCombat } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Board } from "../view/Board";
import type { BoardMarker } from "../view/Board";
import { alliedBattleAnnotations, battleFaction, BattleReinforcements, battleSettlementMarkers, battleStructureMarkers } from "./CombatView";
import type { Combat, CombatLocation } from "./CombatView";
import { battleSiegeSites, battleUnitWallView, siegeDamageNotice, siegeSiteMarkers, wallRepulseNotice } from "./battleSiege";
import { battleMountMarkers } from "./battleMountMarkers";
import { splitMountedMarkers } from "./battleMountedMarkers";
import { Button, Dialog, factionColor, factionName } from "./ui";
import "./Replay.css";

interface BattleReplayProps {
  opening: Combat;
  ending: Combat;
  location: CombatLocation;
  onClose: () => void;
  reducedMotion?: boolean;
}

const ignoreBoardSelection = () => {};

function formatTick(tick: number): string {
  const seconds = Math.floor(tick * BATTLE_TICK_MS / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function replayMarkers(combat: ReplayCombat, location: CombatLocation, reducedMotion: boolean): BoardMarker[] {
  const factionOf = (side: BattleSide) => battleFaction(side, location);
  const alignment = (side: BattleSide) => side === location.playerSide ? "friendly" as const : "enemy" as const;
  const heading = (facing: readonly [number, number]) => Math.atan2(facing[0], -facing[1]);
  if (combat.kind === "naval") {
    const markers: BoardMarker[] = combat.state.ships.filter(({ condition }) => condition > 0).map((ship) => ({
      id: ship.id, kind: "fleet", point: tacticalToWorld(ship.position, location.field),
      faction: factionOf(ship.side), color: factionColor(factionOf(ship.side)), side: alignment(ship.side),
      unitType: ship.kind, strength: ship.condition, heading: heading(ship.facing), moving: ship.path.length > 0,
    }));
    markers.push({
      id: "replay-ring", kind: "landmark", point: tacticalToWorld(combat.state.spec.meeting, location.field),
      color: "#E6CF9B", label: "Circle", radius: NAVAL_CIRCLE_RADIUS / atlas.coordinates.tacticalUnitsPerStep,
    });
    return markers;
  }
  const { settlement, settlementDamage, naturalRelief, fieldCamp } = combat.state.spec;
  const terrain = tacticalSettlementTerrain(location.field, { settlement, cityId: settlement?.cityId, gateOpen: !!location.gate, naturalRelief, fieldCamp });
  const siege = battleSiegeSites(combat.state);
  const markers: BoardMarker[] = combat.state.units.filter((unit) => unit.strength > 0 && (unit.morale > 0 || unit.routed)
    && battleUnitVisibleTo(combat.state, unit, location.playerSide, terrain)).map((unit) => ({
    id: unit.id, kind: "unit", point: tacticalToWorld(unit.position, location.field),
    faction: unit.faction ?? factionOf(unit.side), color: factionColor(unit.faction ?? factionOf(unit.side)), side: alignment(unit.side),
    unitType: unit.kind, strength: unit.strength, heading: heading(unit.facing), moving: unit.path.length > 0,
    battleTick: combat.state.tick, snapMotion: reducedMotion,
    yieldingTo: unit.trafficYield?.forUnitId,
    formation: unit.formation, spacing: battleUnitSpacing(unit), pace: unit.pace, dismounted: unit.dismounted,
    closeCombat: combat.state.tick > 0 && battleArcherInMelee(combat.state, unit, terrain),
    meleeTargetId: combat.state.tick ? battleUnitMeleeOpponent(combat.state, unit, terrain) : undefined,
    figures: battleUnitFigureLimit(unit), commander: Boolean(unit.commander), routed: unit.routed, ...battleUnitWallView(combat.state, unit, terrain),
  }));
  splitMountedMarkers(markers, combat.state, location.field, terrain);
  markers.push(...battleMountMarkers(combat.state, location, terrain), ...battleStructureMarkers(combat.state, location),
    ...alliedBattleAnnotations(combat.state, location, terrain),
    ...battleSettlementMarkers(settlement, siege.length > 0 || combat.state.gateStrength === 0, settlementDamage));
  if (siege.length) markers.push(...siegeSiteMarkers(siege.filter(({ kind }) => kind !== "wall"), location.field));
  else if (location.gate) markers.push({
    id: "replay-gate", kind: "gate", point: location.gate.point, label: "Gate", color: "#F0C777", strength: combat.state.gateStrength,
  });
  return markers;
}

export function BattleReplay({ opening, ending, location, onClose, reducedMotion = false }: BattleReplayProps) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [restart, setRestart] = useState(0);
  const [reliefView, setReliefView] = useState<{ center: Point; key: number }>();
  const [, refresh] = useReducer((version: number) => version + 1, 0);
  const field = location.field;
  const gate = location.gate?.point;
  const settlement = opening.kind === "land" ? opening.state.spec.settlement : undefined;
  const settlementDamage = opening.kind === "land" ? opening.state.spec.settlementDamage : undefined;
  const naturalRelief = opening.kind === "land" ? opening.state.spec.naturalRelief : undefined;
  const fieldCamp = opening.kind === "land" ? opening.state.spec.fieldCamp : undefined;
  const cursor = useMemo(() => {
    const cityId = settlement?.cityId ?? (gate && atlas.provinces.find(({ gate: point }) => Math.hypot(point[0] - gate[0], point[1] - gate[1]) < 0.0001)?.id);
    const terrain = opening.kind === "land"
      ? tacticalSettlementTerrain(field, { cityId, settlement, gateOpen: Boolean(opening.state.spec.gate), naturalRelief, fieldCamp })
      : undefined;
    return createBattleReplay(opening, ending, terrain);
  }, [opening, ending, field, gate, settlement, naturalRelief, fieldCamp, restart]);

  useEffect(() => {
    const pauseOnBackground = () => { if (document.visibilityState === "hidden") setPlaying(false); };
    document.addEventListener("visibilitychange", pauseOnBackground);
    return () => document.removeEventListener("visibilitychange", pauseOnBackground);
  }, []);

  useEffect(() => {
    if (!playing || !cursor || cursor.status !== "running") return;
    let last = performance.now();
    let accrued = 0;
    let frame = 0;
    function draw(now: number) {
      if (!cursor) return;
      accrued += Math.min(120, now - last) * speed;
      last = now;
      const previousTick = cursor.state.tick;
      for (let count = 0; count < 8 && accrued >= BATTLE_TICK_MS && cursor.status === "running"; count++) {
        stepBattleReplay(cursor);
        accrued -= BATTLE_TICK_MS;
      }
      if (cursor.state.tick !== previousTick) refresh();
      if (cursor.status === "running") frame = requestAnimationFrame(draw);
      else setPlaying(false);
    }
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [cursor, playing, speed]);

  if (!cursor) return <Dialog title={"Battle replay"} onClose={onClose}><p>Initial deployment for this battle was not saved.</p></Dialog>;

  const finished = cursor.status !== "running";
  const current = cursor.status === "mismatch" ? ending : cursor;
  const center: Point = opening.state.spec.meeting ?? [opening.state.spec.size[0] / 2, opening.state.spec.size[1] / 2];
  const result = ending.state.result!;
  const outcome = result.winner === null ? "Both fleets lost."
    : `Victory · ${factionName(result.winner === "attacker" ? location.attacker : location.defender)}`;
  const summary = cursor.status === "mismatch" ? "Replay diverged from the recording. Showing the saved battle state."
    : result.reason === "withdrawal" ? "One side retreated." : outcome;
  const siegeNotice = current.kind === "land" && !finished
    ? wallRepulseNotice(current.state, location.playerSide) ?? siegeDamageNotice(current.state) : undefined;
  return <Dialog title={"Battle replay"} onClose={onClose} wide>
    <div className="battle-replay">
      <div className="battle-replay-summary">
        <span>{location.label}</span>
        {siegeNotice && <span className="battle-replay-repulse" role="status">{siegeNotice}</span>}
        <time>{formatTick(current.state.tick)} / {formatTick(result.tick)}</time>
      </div>
      <div className="battle-replay-board">
        <Board mode="battle" weather={opening.state.spec.weather} center={reliefView?.center ?? tacticalToWorld(center, field)} cameraKey={reliefView?.key}
          bounds={{ minX: field.origin[0], minY: field.origin[1], maxX: field.origin[0] + field.size[0], maxY: field.origin[1] + field.size[1] }}
          markers={replayMarkers(current, location, reducedMotion)} settlement={settlement} settlementDamage={settlementDamage}
          wallSectionStrengths={current.kind === "land" ? current.state.wallSectionStrengths : undefined}
          towerStrengths={current.kind === "land" ? current.state.towerStrengths : undefined}
          fallen={current.kind === "land" ? { batches: current.state.fallen, attacker: location.attacker, defender: location.defender } : undefined}
          projectiles={current.kind === "land" && !reducedMotion && !finished ? current.state : undefined}
          naturalRelief={naturalRelief} fieldCamp={fieldCamp} paused={!playing || reducedMotion}
          showZoomControls pickMode="none" onSelect={ignoreBoardSelection} />
        {current.kind === "land" && <BattleReinforcements state={current.state} location={location}
          onFocus={(point) => setReliefView((prior) => ({ center: tacticalToWorld(point, field), key: (prior?.key ?? 0) + 1 }))} />}
      </div>
      <progress aria-label={"Replay time"} value={finished ? Math.max(1, result.tick) : current.state.tick} max={Math.max(1, result.tick)} />
      <div className="battle-replay-controls">
        <Button primary disabled={finished} onClick={() => setPlaying(!playing)}>
          <Icon name={playing ? "pause" : "play"} />{playing ? "Pause" : "Play"}
        </Button>
        <Button aria-label={`Replay speed ${speed}×`} onClick={() => setSpeed(speed === 1 ? 2 : 1)}>{speed}×</Button>
        <Button onClick={() => { setPlaying(false); setReliefView(undefined); setRestart((value) => value + 1); }}><Icon name="back" />Restart</Button>
        {finished && <span className="battle-replay-result" role="status">{summary}</span>}
      </div>
    </div>
  </Dialog>;
}
