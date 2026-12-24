import { useState } from "react";
import { BATTLE_TICK_MS, LAND_UNITS, tacticalToWorld } from "@crownmere/simulation";
import type { BattleReinforcement, BattleSpec, BattleState, BattleUnit, Point } from "@crownmere/simulation";
import { Icon } from "../icons";
import type { BoardMarker } from "../view/Board";
import { UnitPortrait } from "./UnitPortrait";
import { battleUnitWallView } from "./battleSiege";
import { battleFaction, remainingTime } from "./combat-view-model";
import type { CombatLocation } from "./combat-view-model";
import { Crest, factionColor, factionName } from "./ui";

export function friendlyBattleWaves(spec: BattleSpec, location: CombatLocation): readonly BattleReinforcement[] {
  return spec.reinforcements?.filter((wave) => wave.side === location.playerSide && wave.units.length > 0) ?? [];
}

function reliefName(wave: BattleReinforcement, location: CombatLocation): string {
  if (location.reliefOnly && wave.faction === location.playerFaction) return "Your reinforcements";
  return wave.allied ? `${factionName(wave.faction ?? battleFaction(wave.side, location))} · Allies` : wave.name;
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
      label: `${reliefName(wave, location)} · AI`, elevation: battleUnitWallView(state, unit, land)?.elevation }];
  });
}

export function BattleReinforcements({ state, location, onFocus }: {
  state: BattleState; location: CombatLocation; onFocus: (point: Point, units: readonly BattleUnit[]) => void;
}) {
  const [roster, setRoster] = useState<string>();
  const relief = reliefAt(state, location);
  const latest = relief.filter(({ recent }) => recent).sort((a, b) => b.arrivalTick - a.arrivalTick)[0];
  if (!relief.length) return null;
  return <div className="combat-relief-stack" role="group" aria-label={"Reinforcements"}>
    {latest && <span className="combat-relief-announcement" role="status">{latest.wave.allied ? "Allies have arrived" : "Reinforcements have arrived"} · {latest.wave.name}</span>}
    {relief.map(({ wave, active, arrived, arrivalTick }) => {
      const faction = wave.faction ?? battleFaction(wave.side, location);
      const secondsLeft = Math.ceil((wave.arrivalTick - state.tick) * BATTLE_TICK_MS / 1000);
      const arrival = arrived ? `Arrived · ${remainingTime(arrivalTick)}` : secondsLeft > 0 ? `In ${secondsLeft} s` : "Approaching";
      const showRoster = wave.allied && active.length > 0;
      return <div className="combat-relief-group" data-allied={wave.allied || undefined} key={wave.armyId}>
        <button type="button" className="combat-objective combat-relief" data-allied={wave.allied || undefined}
          aria-label={`Camera: ${reliefName(wave, location)}${wave.allied ? ` · ${wave.name}` : ""}`}
          onClick={() => onFocus(active[0]?.position ?? wave.units[0].position, active)}>
          {wave.allied ? <Crest id={faction} /> : <Icon name="flag" />}
          <span><b>{reliefName(wave, location)}</b>
            <small>{arrival}{wave.allied ? " · AI" : ` · ${active.length || wave.units.length} units`}</small></span>
        </button>
        {showRoster && <button type="button" className="combat-relief-roster-toggle" aria-label={`Allied forces: ${wave.name}`}
          title={"Allied forces"} aria-expanded={roster === wave.armyId}
          onClick={() => setRoster((current) => current === wave.armyId ? undefined : wave.armyId)}>{active.length}</button>}
        {showRoster && roster === wave.armyId && <ul className="combat-relief-roster" aria-label={`Allied units: ${wave.name}`}>
          {active.map((unit) => <li key={unit.id}>
            <UnitPortrait kind={unit.kind} faction={unit.faction ?? faction} commander={unit.commander?.name} />
            <span><b>{unit.commander ? `Bodyguard · ${unit.commander.name}` : LAND_UNITS[unit.kind].name}</b>
              <small>{unit.routed ? "Routing" : `Strength ${unit.strength}%`} · AI</small></span>
          </li>)}
        </ul>}
      </div>;
    })}
  </div>;
}
