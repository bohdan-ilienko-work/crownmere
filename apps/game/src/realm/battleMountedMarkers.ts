import {
  battleArcherInMelee, battleUnitFigureCount, battleUnitFootCohort, battleUnitMeleeOpponent, battleUnitMountedFigures, tacticalToWorld,
} from "@crownmere/simulation";
import type { BattleState, BattleTerrain, BattleWindow } from "@crownmere/simulation";
import type { BoardMarker } from "../view/Board";

/** Split only the visible formations, keeping a single roster entry and order target. */
export function splitMountedMarkers(markers: BoardMarker[], state: BattleState, field: BattleWindow, terrain: BattleTerrain): void {
  if (!state.units.some(unit => unit.footPosition)) return;
  const visible = new Map(markers.map(marker => [marker.id, marker]));
  for (const unit of state.units) {
    const foot = battleUnitFootCohort(unit);
    if (!foot) continue;
    const riders = visible.get(unit.id);
    if (!riders || riders.kind !== "unit") continue;
    const mounted = battleUnitMountedFigures(unit);
    const onFoot = battleUnitFigureCount(unit) - mounted;
    if (!mounted || onFoot <= 0) continue;

    // Keep the full buffer capacity and model scale as casualties change each group.
    riders.groupFigures = mounted;
    markers.push({
      ...riders, id: `foot/${unit.id}`, parentUnitId: unit.id, point: tacticalToWorld(foot.position, field),
      groupFigures: onFoot, dismounted: true, heading: Math.atan2(foot.facing[0], -foot.facing[1]),
      formation: riders.formation === "wedge" ? "line" : riders.formation,
      label: undefined, commander: false, yieldingTo: undefined,
      closeCombat: state.tick > 0 && battleArcherInMelee(state, foot, terrain),
      meleeTargetId: state.tick > 0 ? battleUnitMeleeOpponent(state, foot, terrain) : undefined,
    });
  }
}
