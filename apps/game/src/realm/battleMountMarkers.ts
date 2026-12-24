import { battleMountGroupVisibleTo, tacticalToWorld } from "@crownmere/simulation";
import type { BattleState, BattleTerrain } from "@crownmere/simulation";
import type { BoardMarker } from "../view/Board";
import type { CombatLocation } from "./CombatView";
import { factionColor } from "./ui";

export function battleMountMarkers(state: BattleState, location: CombatLocation, terrain: BattleTerrain, selected: readonly string[] = []): BoardMarker[] {
  return (state.looseMounts ?? []).filter((group) => battleMountGroupVisibleTo(state, group, location.playerSide, terrain))
    .map((group) => {
      const faction = group.faction ?? location[group.side];
      return {
        id: group.id, kind: "mount", point: tacticalToWorld(group.position, location.field), faction, color: factionColor(faction),
        label: group.count ? "Mounts" : undefined, selected: group.count > 0 && selected.includes(group.unitId),
        side: group.side === location.playerSide ? "friendly" : "enemy", count: group.count, figures: group.initialCount, fallenMounts: group.fallen,
        heading: Math.atan2(group.facing[0], -group.facing[1]), selectionEligible: false,
      };
    });
}
