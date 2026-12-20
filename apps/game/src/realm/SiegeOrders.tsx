import { battleGateStrength, battleUnitCanAct, battleUnitElevation, landUnitCanAttackGate, landUnitCanClimb,
  landUnitCanUseWall, tacticalToWorld } from "@crownmere/simulation";
import type { BattleOrder, BattleSide, BattleState, BattleTerrain, BattleUnit, BattleWall, BattleWindow, Point } from "@crownmere/simulation";
import { Icon } from "../icons";
import type { BoardMarker } from "../view/Board";
import { Button } from "./ui";
import "./siege.css";

const gateNames: Record<BattleWall, string> = {
  front: "Главные ворота", left: "Левые ворота", right: "Правые ворота", back: "Тыловые ворота",
};
const wallNames: Record<BattleWall, string> = {
  front: "Передняя стена", left: "Левая стена", right: "Правая стена", back: "Тыловая стена",
};
const flanks: Record<BattleWall, string> = {
  front: "центр", left: "левый фланг", right: "правый фланг", back: "тыл",
};

export type SiegeSite = {
  id: string;
  label: string;
  point: Point;
} & (
  | { kind: "gate"; strength: number; capacity: number; inside: Point }
  | { kind: "ladder" }
  | { kind: "wall"; elevation: number; occupied: boolean }
);

export type SiegeTab = SiegeSite["kind"];
export type SiegePanelSelection = { tab: SiegeTab; id?: string };
type SiegeAction = { label: string; enabled: boolean; reason?: string } & (
  { order: BattleOrder; unitId?: string } | { deployUnitId: string | undefined }
);

export function siegeActionFor(site: SiegeSite, units: readonly BattleUnit[], side: BattleSide, deploying: boolean): SiegeAction | undefined {
  if (side === "attacker" && !deploying && site.kind === "gate") {
    const enabled = site.strength ? units.some((unit) => !unit.commander && landUnitCanAttackGate(unit.kind)) : units.length > 0;
    return { label: site.strength ? "Атаковать ворота" : "Через пролом", enabled,
      reason: "Выберите подходящий отряд.", order: site.strength ? { type: "gate", gateId: site.id } : { type: "move", to: site.inside } };
  }
  if (side === "attacker" && !deploying && site.kind === "ladder") {
    return { label: "Взобраться", enabled: units.some((unit) => landUnitCanClimb(unit.kind)),
      reason: "Выберите пехоту для подъёма.", order: { type: "climb", entryId: site.id } };
  }
  if (side === "defender" && site.kind === "wall") {
    const archer = units.find((unit) => landUnitCanUseWall(unit.kind));
    const status = { label: "Занять пост", enabled: !!archer && !site.occupied,
      reason: site.occupied ? "На посту уже есть отряд." : "Выберите пеших лучников." };
    return deploying ? { ...status, deployUnitId: archer?.id }
      : { ...status, unitId: archer?.id, order: { type: "wall", stationId: site.id } };
  }
}

export function battleUnitWallView(state: BattleState, unit: BattleUnit, terrain: BattleTerrain) {
  if (!unit.wallStationId && !unit.wallTraversal) return undefined;
  const station = state.spec.siege?.wallPositions.find(({ id }) => id === unit.wallStationId);
  const elevation = Math.max(0, battleUnitElevation(state, unit, terrain) - (terrain.elevationAt?.(unit.position) ?? 0));
  return { elevation, climbing: !!unit.wallTraversal, wallHeading: station
    ? Math.atan2(station.position[0] - station.access[0], station.access[1] - station.position[1]) : undefined };
}

export function battleSiegeSites(state: BattleState): SiegeSite[] {
  const { siege } = state.spec;
  if (!siege) return [];
  const sites = siege.entries.map((entry): SiegeSite => entry.kind === "gate" ? {
    id: entry.id, kind: "gate", point: entry.position, label: gateNames[entry.wall], inside: entry.inside,
    strength: battleGateStrength(state, entry.id), capacity: entry.capacity ?? 100,
  } : {
    id: entry.id, kind: "ladder", point: entry.position, label: `Лестница · ${flanks[entry.wall]}`,
  });
  const occupied = new Set(state.units.filter(battleUnitCanAct).map((unit) => unit.wallStationId));
  for (const [index, station] of siege.wallPositions.entries()) {
    const peers = siege.wallPositions.filter(({ wall }) => wall === station.wall);
    const positionNumber = peers.length > 1 ? ` · ${siege.wallPositions.slice(0, index + 1).filter(({ wall }) => wall === station.wall).length}` : "";
    sites.push({ id: station.id, kind: "wall", point: station.position, label: wallNames[station.wall] + positionNumber,
      elevation: station.elevation, occupied: occupied.has(station.id) });
  }
  return sites;
}

export const siegeMarkerId = (id: string) => `siege/${id}`;

export function siegeSiteMarkers(sites: readonly SiegeSite[], field: BattleWindow, options: {
  groundElevation?: (point: Point) => number;
  showLadders?: boolean;
  showWalls?: boolean;
  selectedId?: string;
} = {}): BoardMarker[] {
  return sites.filter((site) => site.kind === "gate" || site.id === options.selectedId
    || (site.kind === "ladder" && options.showLadders) || (site.kind === "wall" && options.showWalls))
    .map((site) => ({
      id: siegeMarkerId(site.id), kind: site.kind === "gate" ? "gate" : "landmark", point: tacticalToWorld(site.point, field),
      label: site.kind === "gate" ? `${site.label} · ${site.strength ? `${site.strength}` : "пролом"}`
        : site.id === options.selectedId ? site.label : site.kind === "ladder" ? "Лестница" : undefined,
      color: site.kind === "gate" ? site.strength ? "#F0C777" : "#afcc8b" : site.kind === "ladder" ? "#dcbd83" : "#b0d7b6",
      selected: site.id === options.selectedId,
      ...(site.kind === "gate" ? { gateId: site.id, strength: site.strength } : {}),
      ...(site.kind === "wall" ? { elevation: Math.max(0, site.elevation - (options.groundElevation?.(site.point) ?? 0)) } : {}),
    }));
}

const tabLabels: Record<SiegeTab, string> = { gate: "Ворота", ladder: "Лестницы", wall: "Стрелковые посты" };

function SiteStatus({ site }: { site: SiegeSite }) {
  if (site.kind === "gate") return <span className={site.strength ? "" : "siege-site-breached"}>
    {site.strength ? `${site.strength}/${site.capacity}` : "Пролом"}
  </span>;
  if (site.kind === "wall") return <span>{site.occupied ? "Занято" : "Свободно"}</span>;
  return <Icon name="arrow" />;
}

export function SiegeOrders({ sites, selection, selected, title, action, onTab, onSelect, onFocus, onOrder, onClose }: {
  sites: readonly SiegeSite[];
  selection: SiegePanelSelection;
  selected: SiegeSite;
  title: string;
  action?: { label: string; enabled: boolean; reason?: string };
  onTab: (tab: SiegeTab) => void;
  onSelect: (id: string) => void;
  onFocus: () => void;
  onOrder: () => void;
  onClose: () => void;
}) {
  const tabs = (["gate", "ladder", "wall"] as const).filter((tab) => sites.some(({ kind }) => kind === tab));
  return <aside className="siege-orders" aria-label={title} data-siege-panel>
    <header className="siege-orders-header">
      <strong>{title}</strong>
      <Button aria-label="Закрыть список участков" onClick={onClose}><Icon name="close" /></Button>
    </header>
    {tabs.length > 1 && <div className="siege-orders-tabs" role="group" aria-label="Тип участка">
      {tabs.map((tab) => <Button key={tab} aria-pressed={tab === selection.tab} onClick={() => onTab(tab)}>{tabLabels[tab]}</Button>)}
    </div>}
    <div className="siege-site-list" role="group" aria-label={tabLabels[selection.tab]}>
      {sites.filter(({ kind }) => kind === selection.tab).map((site) => <button key={site.id} type="button"
        className="siege-site" aria-pressed={site.id === selected.id} onClick={() => onSelect(site.id)}>
        <Icon name={site.kind === "gate" ? "gate" : site.kind === "wall" ? "bow" : "boot"} />
        <b>{site.label}</b>
        <SiteStatus site={site} />
      </button>)}
    </div>
    <footer className="siege-orders-footer">
      {action?.reason && !action.enabled && <small>{action.reason}</small>}
      <div>
        <Button onClick={onFocus}><Icon name="crosshair" /> К участку</Button>
        {action && <Button primary disabled={!action.enabled} onClick={onOrder}>{action.label}</Button>}
      </div>
    </footer>
  </aside>;
}
