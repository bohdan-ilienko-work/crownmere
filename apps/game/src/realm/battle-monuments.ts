import { atlas, landCost, nearestWorldPosition, realmVisibleLog, waterCost, willowBridge, willowFord } from "@crownmere/simulation";
import type { Point, RealmChronicleBattleReport, RealmState } from "@crownmere/simulation";
import { battleDeservesMonument } from "./battle-report";

export interface BattleMonument {
  id: string;
  point: Point;
  round: number;
  report: RealmChronicleBattleReport;
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const landLandmarks = [...atlas.provinces.map(({ gate }) => gate), willowBridge, willowFord];
const seaLandmarks = atlas.provinces.flatMap(({ dock }) => dock ? [dock] : []);
const searchRadius = 48;
const landmarkClearance = 14;

export function campaignBattleMonuments(realm: RealmState) {
  const monuments: BattleMonument[] = [];
  for (const { sequence, round, battleReport: report } of realmVisibleLog(realm, realm.player)) {
    if (!report?.point || !battleDeservesMonument(report)) continue;
    const naval = report.kind === "naval";
    const terrainCost = naval ? waterCost : landCost;
    const origin = report.point;
    const landmarks = (naval ? seaLandmarks : landLandmarks).filter(point => distance(origin, point) < searchRadius + landmarkClearance);
    const point = nearestWorldPosition(report.point, (candidate) => Number.isFinite(terrainCost(candidate))
      && landmarks.every((landmark) => distance(landmark, candidate) >= landmarkClearance)
      && monuments.every((marker) => distance(marker.point, candidate) >= 15), searchRadius);
    if (point) monuments.push({ id: `battle-monument/${sequence}`, point, round, report });
  }
  return monuments;
}
