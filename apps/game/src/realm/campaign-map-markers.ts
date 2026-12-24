import { atlas, heroForGroup, imperialCapitalId, REALM_AGENT_RULES, willowBridge, willowFord, worldIslands } from "@crownmere/simulation";
import type { RealmAgent, RealmCityIntel, RealmState } from "@crownmere/simulation";
import { translate } from "../locales/messages";
import type { BoardMarker } from "../view/Board";
import { agentSigns } from "./Agents";
import type { Group } from "./Services";
import type { BattleMonument } from "./battle-monuments";
import { chronicleBattleLocation } from "./battle-report";
import type { MarchPlayback } from "./observed-marches";
import { factionColor, factionName } from "./ui";

type MarchTrail = Pick<BoardMarker, "previousPoint" | "movementPath">;

export function campaignMapMarkers({ realm, cityIntel, visibleGroups, marchTrails, botMarch, monuments, agents, focus }: {
  realm: RealmState;
  cityIntel: Readonly<Record<string, RealmCityIntel>>;
  visibleGroups: readonly Group[];
  marchTrails: ReadonlyMap<string, MarchTrail>;
  botMarch?: { hidden: readonly string[]; playback: readonly MarchPlayback[] };
  monuments: readonly BattleMonument[];
  agents: readonly RealmAgent[];
  focus: { city: string; group: string | null; monument?: string; agent?: string };
}): BoardMarker[] {
  const cityMarkers: BoardMarker[] = atlas.provinces.map((entry) => {
    const report = cityIntel[entry.id];
    const owner = report?.owner;
    return {
      id: entry.id, point: entry.gate, label: report?.status === "live" && report.details?.sieged ? `${entry.name} · siege` : entry.name,
      kind: "city", color: owner === undefined ? "#879F95" : factionColor(owner), faction: owner, imperial: entry.id === imperialCapitalId,
      selected: focus.city === entry.id, intel: report?.status === "live" ? undefined : report?.status ?? "unknown",
      prominent: Boolean(entry.dock) || worldIslands.some(({ id }) => id === entry.landmassId),
    };
  });
  const rebelArmies = new Set(realm.factions.flatMap(({ uprising }) =>
    uprising && uprising.foundedRound === undefined ? [uprising.armyId] : []));
  const hiddenMarches = new Set(botMarch?.hidden);
  const groupMarkers: BoardMarker[] = visibleGroups
    .filter(({ id }) => !hiddenMarches.has(id))
    .map((group) => ({
      id: group.id, point: group.position, label: heroForGroup(realm.heroes, group.id)?.name ?? (rebelArmies.has(group.id) ? "Rebels" : group.type === "army" ? "Army" : "Fleet"),
      kind: group.type, color: factionColor(group.faction), faction: group.faction, selected: group.id === focus.group,
      count: group.type === "army" ? group.units.length : group.ships.length, ...marchTrails.get(group.id),
    }));
  const marchingMarkers: BoardMarker[] = (botMarch?.playback ?? []).map(({ id, faction, kind, path, durationMs }) => ({
    id: `observed-march-${id}`, point: path[path.length - 1], previousPoint: path[0], movementPath: path, observedMarchMs: durationMs,
    faction, kind, color: factionColor(faction), label: kind === "army" ? "Army marching" : "Fleet sailing",
  }));
  const records = (realm.seen[realm.player] ?? []).filter((entry) => !entry.visible && entry.kind !== "garrison" && !hiddenMarches.has(entry.id));
  const monumentMarkers: BoardMarker[] = monuments.map(({ id, point, report, round }) => {
    const winner = report.winner === null ? null : report[report.winner];
    const place = chronicleBattleLocation(report, realm.player, round).label;
    const factions = translate(`${factionName(report.attacker)} against ${factionName(report.defender)}`);
    return {
      id, point, label: `Memorial · round ${round}`, kind: "battle-monument", monumentAtSea: report.kind === "naval",
      color: factionColor(winner), selected: focus.monument === id,
      tooltip: [translate(place), translate(`Round ${round}`), factions,
        translate(report.winner === null ? "Draw" : `Winner · ${factionName(winner)}`)].join("\n"),
    };
  });
  return [...cityMarkers, ...groupMarkers, ...marchingMarkers,
    ...monumentMarkers,
    ...agents.filter(({ armyId, transit, detainedBy }) => !armyId && !transit && detainedBy === undefined)
      .map((agent): BoardMarker => ({ id: agent.id, point: agent.position, kind: "agent", sign: agentSigns[agent.kind],
        label: REALM_AGENT_RULES[agent.kind].name, color: agent.faction === realm.player ? "#D5B8FF" : factionColor(agent.faction),
        selected: focus.agent === agent.id })),
    ...records.map((record): BoardMarker => ({ id: `echo-${record.id}`, point: record.position, label: `Trail · round ${record.round}`, kind: "landmark", color: "#AEB5A4" })),
    { id: "willow-bridge", point: willowBridge, label: "Willow Bridge", kind: "landmark", color: "#E2C283" },
    { id: "willow-ford", point: willowFord, label: "Ford", kind: "landmark", color: "#8DBCB2" },
  ];
}
