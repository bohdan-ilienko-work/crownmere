import {
  battleArcherInMelee, battleUnitCanAct, battleUnitCanChangeSpacing, battleUnitCanReceiveOrders, battleUnitCanRemount,
  battleUnitCanUseWedge, battleUnitFigureLimit, battleUnitFormation, battleUnitIsMounted, battleUnitMeleeOpponent,
  battleUnitMountedFigures, battleUnitPace, battleUnitSpacing, battleUnitVisibleTo, BATTLE_TICK_MS,
  isBattleConfigurationOrder, LAND_UNITS, landUnitCanDismount, NAVAL_SHIPS,
} from "@crownmere/simulation";
import type { BattleSide, BattleState, BattleTerrain, BattleUnit, BattleWindow, NavalBattleState, Point } from "@crownmere/simulation";
import { battleUnitWallView } from "./battleSiege";

export type Combat =
  | { kind: "land"; state: BattleState; stage: "deployment" | "active"; auto: boolean }
  | { kind: "naval"; state: NavalBattleState; stage: "deployment" | "active"; auto: boolean };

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
  yieldingTo?: string;
  path?: readonly Point[];
  shipWeight?: number;
  shipTask?: string;
  cover?: "forest" | "ambush";
  cavalry?: boolean;
  canUseWedge?: boolean;
  formation?: BattleUnit["formation"];
  pace?: BattleUnit["pace"];
  spacing?: BattleUnit["spacing"];
  canChangeSpacing?: boolean;
  hasMount?: boolean;
  canRemount?: boolean;
  riders?: number;
  onFoot?: number;
  availableMounts?: number;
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

export function pendingCombatAction(state: BattleState, id: string) {
  return state.pending.find(({ unitId, order }) => unitId === id && !isBattleConfigurationOrder(order));
}

export function combatUnits(combat: Combat, location: CombatLocation, terrain: BattleTerrain): UnitView[] {
  if (combat.kind === "land") {
    const mountsByUnit = new Map<string, number>();
    for (const { unitId, count } of combat.state.looseMounts ?? []) {
      mountsByUnit.set(unitId, (mountsByUnit.get(unitId) ?? 0) + count);
    }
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
      const figures = battleUnitFigureLimit(unit);
      const riders = hasMount ? battleUnitMountedFigures(unit) : 0;
      const onFoot = hasMount ? Math.ceil(figures * unit.strength / 100) - riders : undefined;
      return {
        id: unit.id, type: unit.kind,
        label: unit.commander ? "Bodyguard" : unit.kind === "L" ? "Swordsmen" : unit.kind === "H" ? "Heavy swordsmen" : LAND_UNITS[unit.kind].name,
        side: unit.side, faction: unit.faction ?? battleFaction(unit.side, location), allied: unit.allied,
        point: unit.position, strength: unit.strength, morale: unit.morale,
        battles: unit.commander ? undefined : unit.battles ?? 0,
        canAct: unit.side === location.playerSide ? battleUnitCanReceiveOrders(unit) : battleUnitCanAct(unit),
        figures, commander: unit.commander?.name, routed: unit.routed,
        cavalry: battleUnitIsMounted(currentStance), canUseWedge: battleUnitCanUseWedge(currentStance),
        hasMount, canChangeSpacing,
        canRemount: !!(dismounted && !unit.dismounted) || (!!onFoot && battleUnitCanRemount(combat.state, unit, terrain)),
        riders: hasMount ? riders : undefined, onFoot,
        availableMounts: mountsByUnit.get(unit.id),
        formation, pace, spacing: canChangeSpacing ? spacing : "close", fatigue: unit.fatigue, dismounted: unit.dismounted,
        closeCombat: combat.state.tick > 0 && battleArcherInMelee(combat.state, unit, terrain),
        meleeTargetId: combat.state.tick > 0 ? battleUnitMeleeOpponent(combat.state, unit, terrain) : undefined,
        wall: battleUnitWallView(combat.state, unit, terrain),
        path: pendingCombatAction(combat.state, unit.id)?.path ?? unit.path,
        moving: unit.destination !== null, heading: Math.atan2(unit.facing[0], -unit.facing[1]),
        yieldingTo: unit.trafficYield?.forUnitId,
        cover: unit.ambushReady ? "ambush" : terrain.forestAt?.(unit.position) ? "forest" : undefined,
      };
    });
  }
  return combat.state.ships.map((ship) => ({
    id: ship.id, type: ship.kind, label: NAVAL_SHIPS[ship.kind].name, side: ship.side, faction: battleFaction(ship.side, location),
    point: ship.position, strength: ship.condition, canAct: ship.condition > 0,
    moving: ship.destination !== null, path: ship.path, heading: Math.atan2(ship.facing[0], -ship.facing[1]),
    shipWeight: NAVAL_SHIPS[ship.kind].weight,
    shipTask: { hold: "Hold position", move: "Move", contest: "Contest", circle: "Hold the circle" }[ship.order.type],
  }));
}

export function recentMoraleNotice(combat: Combat, friendly: UnitView[]) {
  if (combat.kind !== "land" || !combat.state.spec.moraleRules) return;
  const { logs, tick } = combat.state;
  for (let index = logs.length - 1; index >= 0; index--) {
    const event = logs[index];
    if (tick - event.tick > 70) return;
    if (event.type !== "rout" && event.type !== "morale-shock") continue;
    const affected = friendly.find(({ id }) => id === event.unitId);
    if (!affected) continue;
    if (event.type === "rout") return `Unit “${affected.label}” is routing.`;
    return friendly.some(({ id, commander }) => commander && event.sources.includes(id))
      ? "The commander's loss shook morale." : "The loss of a nearby unit shook morale.";
  }
}
