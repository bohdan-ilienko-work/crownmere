import {
  BATTLE_TICK_MS, battleLandReport, battleNavalReport, LAND_UNITS, NAVAL_SHIPS, provinceAt, willowBridge,
  type BattleEndReason, type BattleReportRecord, type BattleReportUnit, type BattleSide,
  type LandUnitKind, type NavalEndReason, type Point, type RealmChronicleBattleReport, type ShipKind,
} from "@crownmere/simulation";
import type { Combat, CombatLocation } from "./CombatView";
import { factionName, provinceName } from "./ui";

export type BattleReportLocation = Pick<CombatLocation, "label" | "attacker" | "defender" | "playerSide" | "playerFaction" | "reliefOnly"> & {
  observing?: boolean;
  round?: number;
};

export function battleReportLabel({ kind, cityId, reliefPortId, point }: {
  kind: "land" | "naval"; cityId?: string; reliefPortId?: string; point?: Point;
}) {
  if (reliefPortId) return `Relief · ${provinceName(reliefPortId)}`;
  if (kind === "naval") return cityId ? `Dock · ${provinceName(cityId)}` : "Open water";
  if (cityId) return provinceName(cityId);
  return point && Math.hypot(point[0] - willowBridge[0], point[1] - willowBridge[1]) < 14 ? "Willow Bridge" : "Battlefield";
}

export function chronicleBattleLocation(report: RealmChronicleBattleReport, playerFaction: number, round: number): BattleReportLocation {
  const personalSide = report.playerReliefSide ?? (report.attacker === playerFaction ? "attacker"
    : report.defender === playerFaction ? "defender" : undefined);
  const place = battleReportLabel(report);
  const province = place === "Battlefield" && report.point ? provinceAt(report.point) : undefined;
  return {
    attacker: report.attacker, defender: report.defender, playerFaction, round,
    label: province ? `Battle near ${province.name}` : place,
    playerSide: personalSide ?? report.winner ?? "attacker", observing: personalSide === undefined,
    reliefOnly: Boolean(report.playerReliefSide),
  };
}

export const battleReasons: Record<string, string> = {
  "attacker-routed": "Attackers are no longer combat-ready", "defender-routed": "Defenders are no longer combat-ready",
  courtyard: "Courtyard held for 10 seconds", timeout: "Battle time expired", withdrawal: "Side withdrew",
  "mutual-destruction": "Both fleets lost all ships", destroyed: "One fleet lost all its ships", circle: "Area held for 20 seconds",
};

export const battleGradeTitles = {
  heroic: "Heroic victory",
  decisive: "Decisive victory",
  close: "Close victory",
  pyrrhic: "Pyrrhic victory",
  victory: "Victory",
  "enemy-withdrawal": "Victory by enemy withdrawal",
  withdrawal: "Retreat",
  defeat: "Defeat",
  "valiant-defeat": "Valiant defeat",
  "narrow-defeat": "Close defeat",
  "decisive-defeat": "Decisive defeat",
  "crushing-defeat": "Crushing defeat",
  draw: "Draw",
} as const;
export type BattleGrade = keyof typeof battleGradeTitles;

export interface OutcomeUnit extends BattleReportUnit { name: string }

interface BattleCounts { before: number; remaining: number; lost: number }
export interface BattleSideSummary extends BattleCounts {
  personnel: BattleCounts;
  engines: BattleCounts;
  groups: number;
  destroyed: number;
  routed?: number;
  lossPercent: number;
  kills?: number;
  enginesDestroyed?: number;
  conditionBefore?: number;
  conditionLost?: number;
}

export interface BattleOutcome {
  won: boolean;
  naval: boolean;
  grade: BattleGrade;
  title: string;
  reason: string;
  summary?: string;
  elapsed: string;
  own: BattleSideSummary;
  enemy: BattleSideSummary;
  units: OutcomeUnit[];
}

function counts(rows: BattleReportUnit[]): BattleCounts {
  const sum = { before: 0, remaining: 0, lost: 0 };
  for (const row of rows) {
    sum.before += row.initial;
    sum.remaining += row.survived;
    sum.lost += row.lost;
  }
  return sum;
}

function summarize(rows: BattleReportUnit[], naval: boolean): BattleSideSummary {
  const total = counts(rows);
  const tracked = rows.length > 0 && rows.every(row => row.kills !== undefined);
  return {
    ...total, groups: rows.length, destroyed: rows.filter(row => row.initial && !row.survived).length,
    lossPercent: total.before ? Math.round(100 * total.lost / total.before) : 0,
    personnel: counts(rows.filter(row => !naval && !row.engine)), engines: counts(rows.filter(row => row.engine)),
    kills: tracked ? rows.reduce((sum, row) => sum + (row.kills ?? 0), 0) : undefined,
    enginesDestroyed: !naval && tracked ? rows.reduce((sum, row) => sum + (row.enginesDestroyed ?? 0), 0) : undefined,
    routed: !naval && rows.every(row => row.status) ? rows.filter(row => row.status === "routed").length : undefined,
    conditionBefore: naval ? rows.reduce((sum, row) => sum + row.before, 0) : undefined,
    conditionLost: naval ? rows.reduce((sum, row) => sum + row.before - row.remaining, 0) : undefined,
  };
}

// Grade the cost of the recorded outcome. No inferred casualties from routs, withdrawals or unreached reserves.
function lossShare(side: BattleSideSummary) {
  const losses = side.before ? side.lost / side.before : 0;
  // A disabled hull can survive the battle. Do not count it as a sinking in the totals.
  return side.conditionBefore ? Math.max(losses, (side.conditionLost ?? 0) / side.conditionBefore) : losses;
}

function gradeBattle(winner: BattleSide | null, won: boolean, reason: BattleEndReason | NavalEndReason,
  own: BattleSideSummary, enemy: BattleSideSummary): BattleGrade {
  if (winner === null) return "draw";
  if (reason === "withdrawal") return won ? "enemy-withdrawal" : "withdrawal";
  if (!own.before || !enemy.before) return won ? "victory" : "defeat";
  const paid = lossShare(own);
  const inflicted = lossShare(enemy);
  const outnumbered = enemy.before >= own.before * 1.5 && enemy.groups > own.groups;
  if (!won) {
    // A smaller force can lose every unit and still inflict comparable losses on a much larger one.
    if (outnumbered && inflicted >= 0.4 && inflicted * enemy.before >= paid * own.before * 0.75) return "valiant-defeat";
    if (paid >= 0.6 && paid >= inflicted + 0.25) return "crushing-defeat";
    if (paid >= 0.4 && paid >= inflicted + 0.2) return "decisive-defeat";
    if (inflicted >= 0.4 && paid <= inflicted + 0.15) return "narrow-defeat";
    return "defeat";
  }
  if (paid >= 0.6 || (paid >= 0.45 && paid >= inflicted + 0.15)) return "pyrrhic";
  if (outnumbered && paid <= 0.3 && inflicted >= 0.25) return "heroic";
  if (paid <= 0.2 && inflicted >= 0.5) return "decisive";
  if (paid >= 0.35 || (paid >= 0.15 && paid + 0.08 >= inflicted)) return "close";
  return "victory";
}

export function battleDeservesMonument(report: RealmChronicleBattleReport) {
  if (report.tick <= 0) return false;
  if (report.rulerFallen) return true;
  if (report.reason === "withdrawal") return false;

  // Use personnel or ship counts at the Crownmere scale, with a meaningful minimum on both sides.
  const naval = report.kind === "naval";
  const formations = report.units.filter(unit => !unit.engine);
  const attackers = summarize(formations.filter(unit => unit.side === "attacker"), naval);
  const defenders = summarize(formations.filter(unit => unit.side === "defender"), naval);
  const winner = report.winner === "defender" ? defenders : attackers;
  const loser = report.winner === "defender" ? attackers : defenders;
  if (Math.min(winner.before, loser.before) < (naval ? 3 : 85)) return false;
  const heroic = gradeBattle(report.winner, true, report.reason, winner, loser) === "heroic";
  const crushing = gradeBattle(report.winner, false, report.reason, loser, winner) === "crushing-defeat";
  const losses = winner.lost + loser.lost;
  const enoughLosses = losses >= (naval ? 2 : 65);
  const costly = Math.min(winner.before, loser.before) >= (naval ? 5 : 200)
    && losses >= (naval ? 4 : 180) && losses >= (winner.before + loser.before) * 0.3;
  return costly || (enoughLosses && (heroic || crushing));
}

export function battleReportOutcome(record: BattleReportRecord, naval: boolean, location: BattleReportLocation): BattleOutcome {
  const won = record.winner === location.playerSide;
  const units: OutcomeUnit[] = record.units.map((unit) => ({
    ...unit,
    name: naval ? NAVAL_SHIPS[unit.kind as ShipKind].name
      : unit.commander ? `Bodyguard · ${unit.commander}` : LAND_UNITS[unit.kind as LandUnitKind].name,
  }));
  const own = summarize(units.filter(unit => unit.side === location.playerSide), naval);
  const enemy = summarize(units.filter(unit => unit.side !== location.playerSide), naval);
  const grade = gradeBattle(record.winner, won, record.reason, own, enemy);
  const seconds = Math.ceil(record.tick * BATTLE_TICK_MS / 1000);
  let reason = battleReasons[record.reason] ?? record.reason;
  if (record.reason === "courtyard" && record.courtyardIsCitadel) reason = "Citadel held for 10 seconds";
  if (record.reason === "destroyed") reason = record.winner === "attacker" ? "The defending fleet was destroyed" : "The attacking fleet was destroyed";
  if (record.reason === "withdrawal") reason = record.winner === "attacker" ? "The defenders withdrew" : "The attackers withdrew";
  return {
    won, naval, grade, title: battleGradeTitles[grade], reason, units, own, enemy,
    summary: location.observing ? record.winner ? `Winner · ${factionName(location[record.winner])}` : undefined
      : location.reliefOnly ? won ? "Ally won" : "Ally withdrew"
      : grade === "heroic" || grade === "valiant-defeat" ? "The enemy fielded a force at least 50% larger." : undefined,
    elapsed: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`,
  };
}

export function outcome(combat: Combat, location: BattleReportLocation): BattleOutcome | null {
  const record = combat.kind === "land"
    ? battleLandReport(combat.state, location)
    : battleNavalReport(combat.state.spec, combat.state.result, location);
  return record && battleReportOutcome(record, combat.kind === "naval", location);
}
