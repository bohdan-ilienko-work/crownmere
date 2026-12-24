import { clipLineToWindow, deploymentZoneFits, landCost, settlementObstructs, waterCost } from '@crownmere/simulation';
import type { Point, SettlementPlan } from '@crownmere/simulation';
import type { Actors, BoardMarker } from './actors';
import { battleMonumentHeight } from './battle-monuments';
import { projectBoardLabels, type LabelBox } from './board-labels';
import { BOARD_TILT_COS as cos, BOARD_TILT_SIN as sin } from './board-camera';
import type { BoardCamera } from './board-camera';
import { BoardInput } from './board-input';
import type { BattleApproach, BoardChoices, BoardProps, BoardSelection } from './board-types';
import { rememberView, savedBoardView, type SavedView } from './board-view-storage';
import type { BoardDeploymentZone } from './deployment-zones';
import { distance, isWithin, type BoardBounds } from './geometry';
import type { CampaignRoutes } from './map-routes';

export const BATTLE_APPROACH_MS = 600;

interface MarkerHit {
  marker: BoardMarker;
  point: Point;
  score: number;
}

export function selectionId(marker: BoardMarker) {
  return marker.parentUnitId ?? marker.id;
}

interface ApproachAnimation extends BattleApproach {
  from: SavedView;
  restore: SavedView;
  startedAt: number;
  finished: boolean;
  outline: HTMLDivElement;
}

export class BoardInteraction {
  width = 1;
  height = 1;
  private focus: Point | undefined;
  private overview = false;
  private viewKey?: string;
  private cameraConfigured = false;
  private approach?: ApproachAnimation;
  private markers: readonly BoardMarker[] = [];
  private deploymentZones?: readonly BoardDeploymentZone[];
  private towerStrengths?: Readonly<Record<string, number>>;
  private wallSectionStrengths?: Readonly<Record<string, number>>;
  private pickTradeRoutes = false;
  private readonly placedLabels = new Map<string, LabelBox>();
  private readonly input: BoardInput;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly mode: BoardProps['mode'],
    private readonly bounds: BoardBounds,
    private readonly labels: Map<string, HTMLElement>,
    private readonly select: (selection: BoardSelection) => void,
    private readonly deploy: (selection?: BoardSelection) => boolean,
    private readonly pickMode: () => BoardProps['pickMode'],
    private readonly selectionFrame: HTMLDivElement,
    private readonly boxAction: () => BoardProps['onBoxSelection'],
    private readonly showChoices: (choices: BoardChoices | null) => void,
    private readonly viewport: BoardCamera,
    private readonly actors: Actors,
    private readonly groundHeight: (point: Point) => number,
    private readonly invalidate: () => void,
    private readonly applyResolution: () => void,
    private readonly markInput: (now: number) => void,
    private readonly campaignRoutes?: CampaignRoutes,
    private readonly settlement?: SettlementPlan,
  ) {
    this.input = new BoardInput(canvas, mode, {
      cameraLocked: () => Boolean(this.approach),
      dismissChoices: () => this.showChoices(null),
      pickMode: this.pickMode,
      tap: (point) => this.tap(point),
      canDoubleTapZoom: (first, second) => this.canDoubleTapZoom(first, second),
      tacticalTapTarget: (point, mode) => this.tacticalTapTarget(point, mode),
      moveCamera: (from, to, scale) => this.moveCamera(from, to, scale),
      zoom: (factor, anchor) => this.zoom(factor, anchor),
      resetCamera: () => this.reset(this.focus, this.overview),
      boxSelectionEnabled: () => Boolean(this.boxAction()),
      showBox: (from, to) => this.showBox(from && to ? this.boxBounds(from, to) : undefined),
      selectBox: (start, end, moved) => this.selectBox(start, end, moved),
      formationAt: (point) => this.formationAt(point),
      previewDeployment: (point, id) => this.previewDeployment(point, id),
      deployFormation: (point, id) => this.deployFormation(point, id),
    });
  }

  get approachRunning() {
    return Boolean(this.approach && !this.approach.finished);
  }

  setData(markers: readonly BoardMarker[], wallSectionStrengths?: Readonly<Record<string, number>>, towerStrengths?: Readonly<Record<string, number>>) {
    this.markers = markers;
    this.towerStrengths = towerStrengths;
    this.wallSectionStrengths = wallSectionStrengths;
  }

  setDeploymentZones(zones?: readonly BoardDeploymentZone[]) {
    this.deploymentZones = zones;
  }

  setTradePicking(canPick: boolean) {
    this.pickTradeRoutes = canPick;
  }

  connect() {
    this.input.connect();
  }

  dispose() {
    this.input.dispose();
  }

  pauseGesture() {
    this.input.clearGesture();
    this.input.clearTouchTap();
  }

  interruptGesture() {
    this.input.interruptGesture();
  }

  configureCamera(center: Point | undefined, overview: boolean, viewKey?: string) {
    if (this.approach) return;
    const restore = !this.cameraConfigured || this.viewKey !== viewKey;
    this.cameraConfigured = true;
    this.viewKey = viewKey;
    if (!restore && this.mode === 'battle' && center) {
      this.input.clearTouchTap();
      this.viewport.setView(center, Math.min(this.viewport.worldWidth, 57));
      this.rememberCamera();
      return;
    }
    this.reset(center, overview, restore);
  }

  setBattleApproach(value?: BattleApproach, outline?: HTMLDivElement | null) {
    if (this.mode !== 'campaign') return;
    if (!value || !outline) {
      if (!this.approach) return;
      const [x, y, width] = this.approach.restore;
      this.approach = undefined;
      this.viewport.setView([x, y], this.viewport.clampWidth(width));
      return;
    }
    const from = [this.viewport.center[0], this.viewport.center[1], this.viewport.worldWidth] as const;
    this.interruptGesture();
    if (!this.approach) this.rememberCamera();
    this.approach = { ...value, from, restore: this.approach?.restore ?? from,
      startedAt: performance.now(), finished: false, outline };
    this.advanceApproach(this.approach.startedAt);
    this.invalidate();
  }

  advanceApproach(now: number) {
    const approach = this.approach;
    if (!approach) return;
    const { bounds, from, point, outline } = approach;
    if (!approach.finished) {
      const progress = Math.min(1, (now - approach.startedAt) / BATTLE_APPROACH_MS);
      const fraction = progress * progress * (3 - 2 * progress);
      const width = this.viewport.clampWidth(this.viewport.maxWidth(bounds));
      const center: Point = [from[0] + (point[0] - from[0]) * fraction, from[1] + (point[1] - from[1]) * fraction];
      approach.finished = progress >= 1;
      this.viewport.setView(center, from[2] + (width - from[2]) * fraction);
    }
    const [left, top] = this.viewport.pixelAt([bounds.minX, bounds.minY]);
    const [right, bottom] = this.viewport.pixelAt([bounds.maxX, bounds.maxY]);
    outline.style.transform = `translate(${left}px, ${top}px)`;
    outline.style.width = `${right - left}px`;
    outline.style.height = `${bottom - top}px`;
  }

  reset(center?: Point, overview = false, restore = false) {
    this.input.clearTouchTap();
    this.focus = center;
    this.overview = overview;
    const refit = overview || this.mode === 'battle';
    const target: Point = refit ? [
      (this.bounds.minX + this.bounds.maxX) / 2, (this.bounds.minY + this.bounds.maxY) / 2,
    ] : center ?? [360, 125];
    const width = refit ? this.viewport.maxWidth() : Math.max(212, Math.min(315, 171 * this.viewport.aspect()));
    const saved = restore && this.viewKey ? savedBoardView(this.viewKey) : undefined;
    if (saved) this.viewport.setView([saved[0], saved[1]], this.viewport.clampWidth(saved[2]));
    else this.viewport.setView(target, width);
    if (!restore) this.rememberCamera();
  }

  zoom(factor: number, anchor: Point = [this.width / 2, this.height / 2]) {
    this.input.clearTouchTap();
    this.moveCamera(anchor, anchor, factor);
  }

  resize = () => {
    const rect = this.canvas.getBoundingClientRect();
    if (this.input.active && (rect.width !== this.width || rect.height !== this.height)) this.interruptGesture();
    this.input.setCanvasBounds(rect);
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.applyResolution();
    this.viewport.resize(this.width, this.height);
  };

  private rememberCamera() {
    if (this.viewKey) rememberView(this.viewKey, [this.viewport.center[0], this.viewport.center[1], this.viewport.worldWidth]);
  }

  showsMarch(path: readonly Point[]) {
    if (this.width <= 24 || this.height <= 24 || this.canvas.clientWidth === 0 || this.canvas.clientHeight === 0) return false;
    const window = { origin: [12, 12] as Point, size: [this.width - 24, this.height - 24] as Point };
    const projected = path.map((point) => this.viewport.pixelAt(point, this.groundHeight(point)));
    let visibleLength = 0;
    for (let index = 1; index < projected.length; index += 1) {
      const segment = clipLineToWindow(projected[index - 1], projected[index], window);
      if (segment) visibleLength += distance(segment[0], segment[1]);
      if (visibleLength >= 8) return true;
    }
    return false;
  }

  projectLabels() {
    projectBoardLabels(this.markers, this.labels, this.placedLabels, this.width, this.height, this.viewport, this.actors);
  }

  private markerHits(pixel: Point): MarkerHit[] {
    const hits: MarkerHit[] = [];
    const scale = this.width / this.viewport.worldWidth;
    for (const marker of this.markers) {
      if (marker.annotation || marker.observedMarchMs || marker.kind === 'structure'
        || (marker.kind === 'unit' && marker.strength === 0) || (marker.kind === 'mount' && (marker.count ?? marker.figures ?? 0) <= 0)) continue;
      const position = this.actors.positionOf(marker);
      const elevation = this.actors.elevationOf(marker);
      const base = this.viewport.pixelAt(position, elevation + (marker.kind === 'unit' ? 0.9 : 0.3));
      const box = this.placedLabels.get(marker.id);
      const clickedLabel = box && pixel[0] >= box.x && pixel[0] <= box.x + box.width && pixel[1] >= box.y && pixel[1] <= box.y + box.height;
      if (marker.kind === 'battle-monument') {
        const top = this.viewport.pixelAt(position, elevation + battleMonumentHeight(marker.monumentAtSea));
        const nearest: Point = [base[0], Math.max(top[1], Math.min(base[1], pixel[1]))];
        const radius = Math.max(14, scale * 2.7 + 4);
        const score = clickedLabel ? -1 : distance(nearest, pixel) / radius;
        if (score <= 1) hits.push({ marker, point: nearest, score });
        continue;
      }
      if ((marker.kind === 'unit' || marker.kind === 'mount') && this.mode === 'battle' && !clickedLabel) {
        const tolerance = Math.max(12, scale * 0.65 + 4);
        if (distance(base, pixel) > scale * 25 + tolerance) continue;
        const anchors = this.actors.visibleFigureAnchors(marker.id);
        let score = Infinity;
        for (const [x, y, level] of anchors) score = Math.min(score, distance(pixel, this.viewport.pixelAt([x, y], level)) / tolerance);
        if (score <= 1) hits.push({ marker, point: base, score });
        continue;
      }
      const markerRadius = marker.kind === 'unit' ? 3.7 * scale : marker.kind === 'city' ? 2 * scale : this.mode === 'battle' ? 1.65 * scale : 3.0 * scale;
      const radius = Math.max(14, markerRadius + 3);
      const fromBase = distance(base, pixel);
      const fromFlag = marker.kind === 'army' ? distance(this.viewport.pixelAt(position, elevation + 4.8), pixel) : fromBase;
      const score = clickedLabel ? -1 : Math.min(fromBase, fromFlag) / radius;
      if (score <= 1) hits.push({ marker, point: base, score });
    }
    return hits.sort((a, b) => a.score - b.score);
  }

  private boxBounds(from: Point, to: Point): LabelBox {
    const clamp = (point: Point): Point => [
      Math.max(0, Math.min(this.width, point[0])),
      Math.max(0, Math.min(this.height, point[1])),
    ];
    const a = clamp(from);
    const b = clamp(to);
    return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(a[0] - b[0]), height: Math.abs(a[1] - b[1]) };
  }

  private showBox(bounds?: LabelBox) {
    const frame = this.selectionFrame;
    frame.hidden = !bounds;
    if (!bounds) return;
    frame.style.transform = `translate(${bounds.x}px, ${bounds.y}px)`;
    frame.style.width = `${bounds.width}px`;
    frame.style.height = `${bounds.height}px`;
  }

  private selectBox(start: Point, end: Point, moved: boolean) {
    const eligible = (marker: BoardMarker) => marker.side === 'friendly' && (marker.kind === 'unit' || marker.kind === 'fleet')
      && marker.selectionEligible !== false && !marker.routed && (marker.strength ?? 100) > 0;
    const pick = this.boxAction();
    if (!pick) return;
    this.markInput(performance.now());
    if (!moved) {
      const hit = this.markerHits(end).find(({ marker }) => eligible(marker));
      pick(hit ? [selectionId(hit.marker)] : []);
      return;
    }
    const { x, y, width, height } = this.boxBounds(start, end);
    const contains = ([left, top]: Point) => left >= x && top >= y && left <= x + width && top <= y + height;
    pick([...new Set(this.markers.filter((marker) => {
      if (!eligible(marker)) return false;
      const anchors = this.actors.visibleFigureAnchors(marker.id);
      if (anchors.length) return anchors.some(([x, y, level]) => contains(this.viewport.pixelAt([x, y], level)));
      return marker.kind === 'fleet' && contains(this.viewport.pixelAt(this.actors.positionOf(marker), this.actors.elevationOf(marker) + 0.3));
    }).map(selectionId))]);
  }

  // A tap on the parapet projects to ground behind the wall. Intersect the screen
  // position with the raised face instead, even when it runs towards the camera.
  private wallAt(pixel: Point): { point: Point; id: string } | undefined {
    const walls = this.settlement?.siege?.walls;
    if (!walls?.length) return;
    const scale = this.width / this.viewport.worldWidth;
    const tolerance = Math.max(8, 0.8 * scale);
    let best = Infinity;
    let hit: { point: Point; id: string } | undefined;
    for (const { id, from, to, height } of walls) {
      const a = this.viewport.pixelAt(from, this.groundHeight(from));
      const b = this.viewport.pixelAt(to, this.groundHeight(to));
      const dx = b[0] - a[0], dy = b[1] - a[1];
      if (pixel[0] < Math.min(a[0], b[0]) - tolerance || pixel[0] > Math.max(a[0], b[0]) + tolerance) continue;
      const rise = (height + 0.42) * cos * scale;
      const length2 = Math.max(0.001, dx * dx + dy * dy);
      const worldAxis: Point = [to[0] - from[0], to[1] - from[1]];
      const worldLength2 = worldAxis[0] ** 2 + worldAxis[1] ** 2;
      const alongWall = ([x, y]: Point) => ((x - from[0]) * worldAxis[0] + (y - from[1]) * worldAxis[1]) / worldLength2;
      const gaps = this.settlement?.siege?.sections?.filter((section) => section.wallId === id
        && (this.wallSectionStrengths?.[section.id] ?? section.strength) <= 0)
        .map((section) => [alongWall(section.from), alongWall(section.to)] as const) ?? [];
      const project = (lift: number) => ((pixel[0] - a[0]) * dx + (pixel[1] + lift - a[1]) * dy) / length2;
      const face = Math.abs(dx) > 0.01 ? (pixel[0] - a[0]) / dx : project(rise / 2);
      for (const fraction of [face, project(rise), project(0)]) {
        const t = Math.max(0, Math.min(1, fraction));
        const candidate: Point = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
        const [x, y] = this.viewport.pixelAt(candidate, this.groundHeight(candidate));
        const faceRise = gaps.some(([start, end]) => t >= start && t <= end) ? 0.5 * cos * scale : rise;
        const delta = Math.hypot(x - pixel[0], Math.max(0, pixel[1] - y, y - faceRise - pixel[1]));
        if (delta <= tolerance && (delta < best || (hit && delta === best && candidate[1] > hit.point[1]))) {
          best = delta;
          hit = { point: candidate, id };
        }
      }
    }
    return hit;
  }

  private towerAt(pixel: Point): { point: Point; id: string } | undefined {
    const scale = this.width / this.viewport.worldWidth;
    let hit: { point: Point; id: string } | undefined;
    for (const { id, position, radius, height, strength } of this.settlement?.siege?.towers ?? []) {
      const base = this.groundHeight(position);
      const standing = (this.towerStrengths?.[id] ?? strength) > 0;
      const [x, bottom] = this.viewport.pixelAt(position, base);
      const rise = (standing ? height : 0.6) * cos * scale;
      const depth = radius * sin * scale;
      if (Math.abs(pixel[0] - x) > radius * scale || pixel[1] > bottom + depth || pixel[1] < bottom - rise - depth) continue;
      const cap = Math.max(0, pixel[1] - bottom, bottom - rise - pixel[1]);
      if (Math.hypot((pixel[0] - x) / scale, cap / (sin * scale)) > radius) continue;
      if (!hit || position[1] > hit.point[1]) hit = { point: position, id };
    }
    return hit;
  }

  private tradeRouteAt(pixel: Point, world = this.viewport.worldAt(pixel)) {
    if (!this.pickTradeRoutes) return;
    const worldPadding = 12 * this.viewport.worldWidth / this.width / sin + 1.4;
    return this.campaignRoutes?.hit(pixel, world, worldPadding, (point, height) => this.viewport.pixelAt(point, height));
  }

  private tap(pixel: Point) {
    const mode = this.pickMode();
    if (mode === 'none') return;
    const point = this.viewport.worldAt(pixel, true);
    const [closest, ...remaining] = mode === 'point' ? [] : this.markerHits(pixel);
    const direct = mode === 'direct' || mode === 'siege';
    const wall = direct ? this.wallAt(pixel) : undefined;
    const hasSections = wall && this.settlement?.siege?.sections?.some(({ wallId }) => wallId === wall.id);
    if (wall && (hasSections || mode === 'siege') && !(closest && closest.score < 0)) {
      const gate = this.settlement?.siege?.entries.find((entry) => entry.kind === 'gate' && entry.wallId === wall.id
        && distance(entry.position, wall.point) <= entry.openingWidth / 2);
      const marker = gate && this.markers.find(({ gateId }) => gateId === gate.id);
      if (marker) {
        this.confirmSelection({ point: marker.point, markerId: marker.id });
        return;
      }
    }
    const besideGate = hasSections && closest?.marker.kind === 'gate' && closest.score >= 0;
    const unobstructed = !closest || besideGate || closest.score > 0.75
      && (closest.marker.kind === 'unit' || closest.marker.kind === 'mount');
    const tower = mode === 'siege' && unobstructed ? this.towerAt(pixel) : undefined;
    if (tower) {
      this.confirmSelection({ point: tower.point, towerId: tower.id });
    } else if (wall && unobstructed) {
      this.confirmSelection({ point, wallPoint: wall.point, wallId: wall.id });
    } else if (closest) {
      const options = [closest.marker];
      if (!direct && closest.score >= 0) {
        const shown = new Set([selectionId(closest.marker)]);
        for (const hit of remaining) {
          if (hit.score - closest.score > 0.46 || distance(hit.point, closest.point) > 23) continue;
          const id = selectionId(hit.marker);
          if (shown.has(id)) continue;
          shown.add(id);
          options.push(hit.marker);
        }
      }
      if (options.length > 1) this.showChoices({ point: pixel, options });
      else this.confirmSelection({ markerId: selectionId(closest.marker), point: closest.marker.point });
    } else if (isWithin(point, this.bounds)) {
      const trade = mode === 'markers' ? this.tradeRouteAt(pixel, point) : undefined;
      this.confirmSelection(trade ? { point: trade.point, tradeRouteId: trade.id } : { point });
    }
  }

  confirmSelection(selection: BoardSelection) {
    this.showChoices(null);
    this.markInput(performance.now());
    this.select(selection);
  }

  private moveCamera(from: Point, to: Point, scale = 1) {
    if (this.approach) return;
    this.viewport.move(from, to, scale);
    this.rememberCamera();
  }

  private canDoubleTapZoom(first: Point, second: Point) {
    const mode = this.pickMode();
    return mode !== 'point' && mode !== 'target' && mode !== 'none'
      && !this.tacticalTapTarget(first, mode) && !this.tacticalTapTarget(second, mode)
      && !this.tradeRouteAt(first) && !this.tradeRouteAt(second);
  }

  private tacticalTapTarget(point: Point, mode = this.pickMode()) {
    return this.markerHits(point).length > 0
      || (mode === 'siege' || mode === 'direct') && !!this.wallAt(point)
      || mode === 'siege' && !!this.towerAt(point);
  }

  private formationAt(point: Point) {
    const picked = this.deploy() ? this.markerHits(point)[0]?.marker : undefined;
    return picked?.side === 'friendly' && picked.selectionEligible !== false
      && (picked.kind === 'unit' || picked.kind === 'fleet') ? picked.id : undefined;
  }

  private previewDeployment(point?: Point, formationId?: string) {
    if (point) {
      const world = this.viewport.worldAt(point, true);
      const naval = this.markers.find(({ id }) => id === formationId)?.kind === 'fleet';
      this.actors.setDeploymentGhost(world, isWithin(world, this.bounds) && Number.isFinite(naval ? waterCost(world) : landCost(world))
        && (!this.settlement || !settlementObstructs(this.settlement, world))
        && (!this.deploymentZones || this.deploymentZones.some((zone) => zone.friendly && deploymentZoneFits(zone.outline, world))));
    } else this.actors.setDeploymentGhost();
    this.invalidate();
  }

  private deployFormation(point: Point, formationId: string) {
    const world = this.viewport.worldAt(point, true);
    const formation = this.markers.find(({ id }) => id === formationId);
    if (formation && isWithin(world, this.bounds)) this.deploy({ point: world, markerId: selectionId(formation) });
  }
}
