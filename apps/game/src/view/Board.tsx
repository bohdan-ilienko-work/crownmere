import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Camera } from '@babylonjs/core/Cameras/camera';
import { Engine } from '@babylonjs/core/Engines/engine';
import '@babylonjs/core/Engines/Extensions/engine.query';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation';
import { Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Scene } from '@babylonjs/core/scene';
import { atlas, type Point } from '@crownmere/simulation';
import { Actors, markerPoint, type BoardMarker } from './actors';
import { RENDER_PROFILES, RenderMeter, type RenderMetrics, type RenderProfile } from './diagnostics';
import { boardMaterial, distance, isWithin, type BoardBounds } from './geometry';
import { battleBackdrop, drawOwnership, drawTerrain, WORLD_BOUNDS, type ProvinceColor } from './terrain';

export type { BoardBounds, BoardMarker };

export interface BoardSelection {
  point: Point;
  markerId?: string;
}

export interface BoardProps {
  mode: 'campaign' | 'battle';
  center?: Point;
  bounds?: BoardBounds;
  markers: readonly BoardMarker[];
  route?: readonly Point[];
  ownership?: readonly ProvinceColor[];
  tradeRoute?: readonly Point[];
  tradeRouteOpen?: boolean;
  paused?: boolean;
  renderProfile?: RenderProfile;
  adaptiveQuality?: boolean;
  continuousRender?: boolean;
  onMetrics?: (metrics: RenderMetrics) => void;
  cameraKey?: string | number;
  viewKey?: string;
  overview?: boolean;
  showZoomControls?: boolean;
  onSelect: (selection: BoardSelection) => void;
  onDeploy?: (selection: BoardSelection) => void;
  dragDeployment?: boolean;
}

const tilt = 48 * Math.PI / 180;
const cos = Math.cos(tilt);
const sin = Math.sin(tilt);
const customBackground = new Color4(0.085, 0.149, 0.133, 1);
const tacticalBackground = new Color4(0.53, 0.57, 0.40, 1);
const dragThreshold = 8;
const cityTypes = new Map(atlas.provinces.map(({ id, type }) => [id, type]));
const factionSigns = ['○', '◒', '⌄', '⊤', '◩', '◎', '≈'];

interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function labelPriority(marker: BoardMarker) {
  const priority = { city: 50, gate: 45, army: 40, beacon: 35, fleet: 30, landmark: 20, unit: 0 }[marker.kind];
  // The main crossing should stay legible if two landmarks share a row.
  return priority + (marker.selected ? 100 : 0) + (marker.id === 'bridge' ? 2 : 0);
}

function overlap(a: LabelBox, b: LabelBox) {
  return a.x < b.x + b.width + 4 && b.x < a.x + a.width + 4 && a.y < b.y + b.height + 3 && b.y < a.y + a.height + 3;
}

type SavedView = readonly [x: number, y: number, worldWidth: number];
const viewStorage = 'crownmere.board-views.v1';
const viewLimit = 24;
let savedViews: Map<string, SavedView> | undefined;
let viewWrite: number | undefined;

function boardViews() {
  if (savedViews) return savedViews;
  savedViews = new Map();
  try {
    const records: unknown = JSON.parse(window.localStorage.getItem(viewStorage) ?? '[]');
    if (Array.isArray(records)) {
      for (const entry of records.slice(-viewLimit)) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
        const view: unknown = entry[1];
        if (Array.isArray(view) && view.length === 3 && view.every(Number.isFinite) && view[2] > 0) {
          savedViews.set(entry[0], [view[0], view[1], view[2]]);
        }
      }
    }
  } catch { /* The in-memory view can still be restored while this page is open. */ }
  return savedViews;
}

function flushViews() {
  if (viewWrite === undefined) return;
  window.clearTimeout(viewWrite);
  viewWrite = undefined;
  try { window.localStorage.setItem(viewStorage, JSON.stringify([...boardViews()])); }
  catch { /* Camera storage is optional. */ }
}

function rememberView(key: string, value: SavedView) {
  const views = boardViews();
  const previous = views.get(key);
  if (previous?.every((entry, index) => entry === value[index])) return;
  views.delete(key);
  views.set(key, value);
  if (views.size > viewLimit) views.delete(views.keys().next().value!);
  if (viewWrite !== undefined) window.clearTimeout(viewWrite);
  viewWrite = window.setTimeout(flushViews, 200);
}

export function clearBoardViews(prefix = '') {
  const views = boardViews();
  let removed = false;
  for (const key of views.keys()) {
    if (key.startsWith(prefix)) removed = views.delete(key) || removed;
  }
  if (!removed) return;
  viewWrite ??= window.setTimeout(flushViews, 0);
  flushViews();
}

class BoardView {
  private engine: Engine;
  private scene: Scene;
  private camera: FreeCamera;
  private actors: Actors;
  private gates: ReturnType<typeof drawTerrain>;
  private ownershipOverlay?: ReturnType<typeof drawOwnership>;
  private ownershipMaterial?: ReturnType<typeof boardMaterial>;
  private ownershipKey?: string;
  private height = 1;
  private width = 1;
  private worldWidth = 240;
  private center: Point = [360, 125];
  private focus: Point | undefined;
  private overview = false;
  private viewKey?: string;
  private cameraConfigured = false;
  private markers: readonly BoardMarker[] = [];
  private drag: { pointerId: number; start: Point; last: Point; moved: boolean; formation?: string } | undefined;
  private pointers = new Map<number, Point>();
  private pinch: { middle: Point; gap: number } | undefined;
  private hadMultiplePointers = false;
  private dirty = true;
  private animating = false;
  private paused = false;
  private canvasBounds = { left: 0, top: 0 };
  private readonly placedLabels = new Map<string, LabelBox>();
  private readonly resize: ResizeObserver;
  private readonly meter: RenderMeter;
  private profile: RenderProfile;
  private adaptive = false;
  private continuous = false;
  private nextFrame = 0;
  private lastRendered: number | null = null;
  private warmUntil = Infinity;
  private onMetrics?: BoardProps['onMetrics'];
  private sceneInstrumentation?: SceneInstrumentation;
  private gpuQuery: ReturnType<Engine['startTimeQuery']> = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly mode: BoardProps['mode'],
    private readonly bounds: BoardBounds,
    private readonly labels: Map<string, HTMLSpanElement>,
    private readonly select: (selection: BoardSelection) => void,
    private readonly deploy: (selection?: BoardSelection) => boolean,
    reportError: (message: string | null) => void,
    profile: RenderProfile,
  ) {
    this.profile = profile;
    this.meter = new RenderMeter(profile, false, performance.now());
    this.engine = new Engine(canvas, true, { stencil: false, powerPreference: 'high-performance' });
    if (this.engine.version !== 2) {
      this.engine.dispose();
      throw new Error('WebGL 2');
    }
    this.scene = new Scene(this.engine);
    this.scene.clearColor = mode === 'campaign' ? customBackground : tacticalBackground;
    this.scene.skipPointerMovePicking = true;
    this.scene.detachControl();
    this.camera = new FreeCamera('Orthographic board camera', new Vector3(), this.scene);
    this.camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    this.camera.minZ = 1;
    this.camera.maxZ = 1500;
    this.scene.activeCamera = this.camera;
    const material = boardMaterial(this.scene);
    this.actors = new Actors(this.scene, material);
    const tactical = mode === 'battle';
    const aspect = canvas.clientWidth && canvas.clientHeight ? canvas.clientWidth / canvas.clientHeight : 1;
    const background = tactical ? battleBackdrop(bounds, aspect, sin) : bounds;
    this.gates = drawTerrain(this.scene, material, background, !tactical, tactical ? bounds : undefined);

    this.resize = new ResizeObserver(this.onResize);
    this.resize.observe(canvas);
    this.onResize();
    this.reset();

    this.engine.onContextLostObservable.add(() => {
      this.gpuQuery = null;
      reportError('Графический контекст потерян. Ожидаем восстановления…');
    });
    this.engine.onContextRestoredObservable.add(() => {
      reportError(null);
      this.resetFrameTiming();
      this.warmUntil = Infinity;
      this.dirty = true;
    });
    this.engine.runRenderLoop(this.renderFrame);
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.cancel);
    canvas.addEventListener('lostpointercapture', this.cancel);
    canvas.addEventListener('wheel', this.wheel, { passive: false });
    canvas.addEventListener('keydown', this.key);
    document.addEventListener('visibilitychange', this.visibility);
    window.addEventListener('pagehide', this.pageHide);
  }

  dispose() {
    this.resize.disconnect();
    this.canvas.removeEventListener('pointerdown', this.down);
    this.canvas.removeEventListener('pointermove', this.move);
    this.canvas.removeEventListener('pointerup', this.up);
    this.canvas.removeEventListener('pointercancel', this.cancel);
    this.canvas.removeEventListener('lostpointercapture', this.cancel);
    this.canvas.removeEventListener('wheel', this.wheel);
    this.canvas.removeEventListener('keydown', this.key);
    document.removeEventListener('visibilitychange', this.visibility);
    window.removeEventListener('pagehide', this.pageHide);
    flushViews();
    this.engine.stopRenderLoop();
    this.sceneInstrumentation?.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }

  setData(markers: readonly BoardMarker[], route: readonly Point[] | undefined, paused: boolean,
    tradeRoute?: readonly Point[], tradeRouteOpen = true) {
    if (paused && !this.paused) this.clearGesture();
    this.markers = markers;
    this.paused = paused;
    this.actors.setMarkers(markers);
    this.actors.setRoute(route, this.mode === 'campaign');
    this.actors.setTradeRoute(this.mode === 'campaign' ? tradeRoute : undefined, tradeRouteOpen);
    const activeGates = markers.filter((marker) => marker.kind === 'gate' && marker.strength !== undefined);
    for (const gate of this.gates) {
      const marker = activeGates.find(({ point }) => distance(point, gate.point) < 0.25);
      const open = marker?.strength === 0;
      gate.closed.setEnabled(!open);
      gate.opened.setEnabled(open);
    }
    this.dirty = true;
  }

  setOwnership(ownership?: readonly ProvinceColor[]) {
    if (this.mode !== 'campaign') return;
    const key = ownership?.length ? ownership.map((entry) => `${entry.provinceId}:${entry.color}`).join('/') : undefined;
    if (key === this.ownershipKey) return;
    this.ownershipOverlay?.dispose();
    this.ownershipOverlay = undefined;
    this.ownershipKey = key;
    if (key && ownership) {
      if (!this.ownershipMaterial) {
        this.ownershipMaterial = boardMaterial(this.scene);
        this.ownershipMaterial.alpha = 0.29;
        this.ownershipMaterial.disableDepthWrite = true;
      }
      this.ownershipOverlay = drawOwnership(this.scene, this.ownershipMaterial, this.bounds, ownership);
    }
    this.dirty = true;
  }

  setQuality(profile: RenderProfile, adaptive: boolean, continuous: boolean, onMetrics?: BoardProps['onMetrics']) {
    this.profile = profile;
    this.adaptive = adaptive;
    this.continuous = continuous;
    this.onMetrics = onMetrics;
    this.meter.configure(profile, adaptive);
    if (onMetrics && !this.sceneInstrumentation) {
      this.sceneInstrumentation = new SceneInstrumentation(this.scene);
    } else if (!onMetrics && this.sceneInstrumentation) {
      this.sceneInstrumentation.dispose();
      this.sceneInstrumentation = undefined;
    }
    this.resetFrameTiming();
    this.applyResolution();
  }

  resetMeasurements() {
    this.meter.reset();
    this.resetFrameTiming();
  }

  private applyResolution() {
    const density = Math.min(window.devicePixelRatio || 1, 1920 / this.width, 1080 / this.height) * this.meter.scale;
    this.engine.setHardwareScalingLevel(1 / density);
    this.dirty = true;
  }

  private resetFrameTiming = () => {
    this.nextFrame = 0;
    this.lastRendered = null;
    this.meter.interrupt();
  };

  private visibility = () => {
    this.resetFrameTiming();
    if (document.hidden) flushViews();
  };

  private pageHide = () => { flushViews(); };

  private pollGpu() {
    if (!this.gpuQuery) return null;
    const elapsed = this.engine.endTimeQuery(this.gpuQuery);
    if (elapsed < 0) return null;
    this.gpuQuery = null;
    return elapsed / 1e6;
  }

  private renderFrame = () => {
    if (document.hidden) return;
    const active = this.continuous || this.animating;
    if (!active && !this.dirty) {
      if (this.lastRendered !== null) this.resetFrameTiming();
      return;
    }
    const start = performance.now();
    if (start + 1 < this.nextFrame) return;
    const period = 1000 / RENDER_PROFILES[this.profile].fps;
    const delta = this.lastRendered === null ? 0 : (start - this.lastRendered) / 1000;
    this.lastRendered = start;
    this.nextFrame = Math.max(start + period - 1, this.nextFrame + period);
    this.dirty = false;
    this.animating = this.actors.frame(Math.min(delta, 0.05), this.paused);
    const measureGpu = !!this.onMetrics && !!this.engine.getCaps().timerQuery;
    let gpuMs = this.pollGpu();
    const startQuery = measureGpu && !this.gpuQuery;
    if (startQuery) this.gpuQuery = this.engine.startTimeQuery();
    const beforeRender = performance.now();
    this.scene.render();
    const afterRender = performance.now();
    if (startQuery) gpuMs = this.pollGpu() ?? gpuMs;
    // Some WebGL drivers compile a newly introduced material asynchronously.
    const ready = this.scene.isReady();
    this.dirty ||= !ready;
    this.projectLabels();
    if (!ready || (!this.adaptive && !this.onMetrics)) return;
    this.meter.firstFrame(afterRender);
    if (this.warmUntil === Infinity) this.warmUntil = afterRender + 250;
    if (!active || start < this.warmUntil) return;
    const scale = this.meter.scale;
    const sample = this.meter.add({ time: start, renderCpu: afterRender - beforeRender, matrixCpu: beforeRender - start,
      gpuMs, drawCalls: this.sceneInstrumentation?.drawCallsCounter.current ?? 0,
      width: this.engine.getRenderWidth(), height: this.engine.getRenderHeight() });
    if (sample) this.onMetrics?.(sample);
    if (scale !== this.meter.scale) {
      this.applyResolution();
      this.resetFrameTiming();
      this.warmUntil = afterRender + 200;
    }
  };

  configureCamera(center: Point | undefined, overview: boolean, viewKey?: string) {
    const restore = !this.cameraConfigured || this.viewKey !== viewKey;
    this.cameraConfigured = true;
    this.viewKey = viewKey;
    this.reset(center, overview, restore);
  }

  reset(center?: Point, overview = false, restore = false) {
    this.focus = center;
    this.overview = overview;
    this.center = overview || this.mode === 'battle' ? [
      (this.bounds.minX + this.bounds.maxX) / 2, (this.bounds.minY + this.bounds.maxY) / 2,
    ] : center ?? [360, 125];
    this.worldWidth = overview || this.mode === 'battle' ? this.maxWidth() : Math.max(212, Math.min(315, 171 * this.aspect()));
    const saved = restore && this.viewKey ? boardViews().get(this.viewKey) : undefined;
    if (saved) {
      this.center = [saved[0], saved[1]];
      this.worldWidth = Math.max(this.minWidth(), Math.min(this.maxWidth(), saved[2]));
    }
    this.applyCamera();
    if (!restore) this.rememberCamera();
  }

  zoom(factor: number, anchor: Point = [this.width / 2, this.height / 2]) {
    const worldAnchor = this.worldAt(anchor);
    this.worldWidth = Math.max(this.minWidth(), Math.min(this.maxWidth(), this.worldWidth * factor));
    const updated = this.worldAt(anchor);
    this.center = [this.center[0] + worldAnchor[0] - updated[0], this.center[1] + worldAnchor[1] - updated[1]];
    this.applyCamera();
    this.rememberCamera();
  }

  private onResize = () => {
    const rect = this.canvas.getBoundingClientRect();
    const fittedBefore = this.worldWidth >= this.maxWidth() * 0.98;
    this.canvasBounds = rect;
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.applyResolution();
    this.worldWidth = fittedBefore ? this.maxWidth() : Math.min(this.maxWidth(), this.worldWidth);
    this.applyCamera();
  };

  private aspect() {
    return this.width / this.height;
  }

  private minWidth() { return this.mode === 'battle' ? 45 : 96; }

  private rememberCamera() {
    if (this.viewKey) rememberView(this.viewKey, [this.center[0], this.center[1], this.worldWidth]);
  }

  private maxWidth() {
    const fitWidth = this.bounds.maxX - this.bounds.minX;
    const fitHeight = this.bounds.maxY - this.bounds.minY;
    return Math.max(fitWidth, fitHeight * this.aspect() * sin) * 1.08;
  }

  private applyCamera() {
    const halfWidth = this.worldWidth / 2;
    const halfHeight = halfWidth / this.aspect();
    const clampCenter = (value: number, min: number, max: number, halfSpan: number) => {
      const allowance = this.mode === 'battle' ? Math.min(halfSpan * 0.72, (max - min) * 0.42) :
        Math.min(halfSpan, (max - min) * 0.5);
      return Math.max(min + allowance, Math.min(max - allowance, value));
    };
    this.center = [clampCenter(this.center[0], this.bounds.minX, this.bounds.maxX, halfWidth),
      clampCenter(this.center[1], this.bounds.minY, this.bounds.maxY, halfHeight / sin)];
    this.camera.position.set(this.center[0], 780 * sin, -this.center[1] - 780 * cos);
    this.camera.setTarget(new Vector3(this.center[0], 0, -this.center[1]));
    this.camera.orthoLeft = -halfWidth;
    this.camera.orthoRight = halfWidth;
    this.camera.orthoTop = halfHeight;
    this.camera.orthoBottom = -halfHeight;
    this.dirty = true;
  }

  private relative(event: MouseEvent): Point {
    return [event.clientX - this.canvasBounds.left, event.clientY - this.canvasBounds.top];
  }

  private pixelAt(point: Point, elevation = 0): Point {
    const scale = this.width / this.worldWidth;
    return [this.width / 2 + (point[0] - this.center[0]) * scale,
      this.height / 2 + ((point[1] - this.center[1]) * sin - elevation * cos) * scale];
  }

  private worldAt(point: Point): Point {
    const scale = this.worldWidth / this.width;
    return [this.center[0] + (point[0] - this.width / 2) * scale,
      this.center[1] + (point[1] - this.height / 2) * scale / sin];
  }

  private labelPosition(marker: BoardMarker): Point {
    const point = this.pixelAt(markerPoint(marker), marker.kind === 'army' ? 6.5 : marker.kind === 'gate' ? 3.8 : 0);
    if (marker.kind === 'army' || marker.kind === 'gate') return [point[0], point[1] - 9];
    return [point[0], point[1] + 8];
  }

  private projectLabels() {
    this.placedLabels.clear();
    const labels = this.markers.flatMap((marker) => {
      const label = this.labels.get(marker.id);
      return label ? [{ marker, label, width: label.offsetWidth, height: label.offsetHeight }] : [];
    }).sort((a, b) => labelPriority(b.marker) - labelPriority(a.marker));
    for (const { marker, label, width, height } of labels) {
      const [x, y] = this.labelPosition(marker);
      const type = marker.kind === 'city' ? cityTypes.get(marker.id) : undefined;
      const hasDetail = this.worldWidth < 430 || !type || type === 'capital' || marker.selected;
      const inFrame = x >= 0 && x <= this.width && y >= -6 && y < this.height;
      const box = inFrame && hasDetail ? this.placeLabel(x, y, width, height, marker.kind) : undefined;
      label.style.visibility = box ? 'visible' : 'hidden';
      if (!box) continue;
      label.style.transform = `translate(${box.x}px, ${box.y}px)`;
      this.placedLabels.set(marker.id, box);
    }
  }

  private placeLabel(x: number, y: number, width: number, height: number, kind: BoardMarker['kind']) {
    if (width > this.width - 8 || height > this.height - 8) return undefined;
    const distance = height + 5;
    const offsets = kind === 'landmark' ? [0, distance, -distance] : [0, -distance, distance, -2 * distance];
    const left = Math.round(Math.max(4, Math.min(this.width - width - 4, x - width / 2)));
    const placed = [...this.placedLabels.values()];
    for (const offset of offsets) {
      const top = Math.round(Math.max(4, Math.min(this.height - height - 4, y + offset)));
      const box = { x: left, y: top, width, height };
      if (!placed.some((other) => overlap(box, other))) return box;
    }
    return undefined;
  }

  private pick(pixel: Point): BoardSelection | undefined {
    const point = this.worldAt(pixel);
    let score = Number.POSITIVE_INFINITY;
    let selected: BoardMarker | undefined;
    const scale = this.width / this.worldWidth;
    for (const marker of this.markers) {
      if (marker.kind === 'unit' && marker.strength === 0) continue;
      const base = this.pixelAt(markerPoint(marker), marker.kind === 'unit' ? 0.9 : 0.3);
      const box = this.placedLabels.get(marker.id);
      const clickedLabel = box && pixel[0] >= box.x && pixel[0] <= box.x + box.width && pixel[1] >= box.y && pixel[1] <= box.y + box.height;
      const markerRadius = marker.kind === 'unit' ? 3.7 * scale : marker.kind === 'city' ? 2 * scale : 3.0 * scale;
      const radius = Math.max(14, markerRadius + 3);
      const fromBase = distance(base, pixel);
      const fromFlag = marker.kind === 'army' ? distance(this.pixelAt(markerPoint(marker), 4.8), pixel) : fromBase;
      const markerScore = clickedLabel ? -1 : Math.min(fromBase, fromFlag) / radius;
      if (markerScore >= score || markerScore > 1) continue;
      score = markerScore;
      selected = marker;
    }
    if (selected) return { point: selected.point, markerId: selected.id };
    return isWithin(point, this.bounds) ? { point } : undefined;
  }

  private moveCamera(from: Point, to: Point) {
    const a = this.worldAt(from);
    const b = this.worldAt(to);
    this.center = [this.center[0] + a[0] - b[0], this.center[1] + a[1] - b[1]];
    this.applyCamera();
    this.rememberCamera();
  }

  private pinchState() {
    const [a, b] = this.pointers.values();
    return { middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Point, gap: Math.max(8, distance(a, b)) };
  }

  private down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    this.canvasBounds = this.canvas.getBoundingClientRect();
    const point = this.relative(event);
    this.canvas.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, point);
    if (this.pointers.size > 1) {
      this.pinch = this.pinchState();
      this.hadMultiplePointers = true;
      this.drag = undefined;
      return;
    }
    this.hadMultiplePointers = false;
    const picked = this.deploy() ? this.pick(point) : undefined;
    const formation = this.markers.find(({ id, kind, side }) =>
      id === picked?.markerId && side === 'friendly' && (kind === 'unit' || kind === 'fleet'))?.id;
    this.drag = { pointerId: event.pointerId, start: point, last: point, moved: false, formation };
  };

  private move = (event: PointerEvent) => {
    if (!this.pointers.has(event.pointerId)) return;
    const point = this.relative(event);
    this.pointers.set(event.pointerId, point);
    if (this.pinch && this.pointers.size > 1) {
      const now = this.pinchState();
      this.zoom(this.pinch.gap / now.gap, this.pinch.middle);
      this.moveCamera(this.pinch.middle, now.middle);
      this.pinch = now;
      return;
    }
    if (!this.drag || this.drag.pointerId !== event.pointerId) return;
    if (distance(this.drag.start, point) > dragThreshold) this.drag.moved = true;
    if (!this.drag.moved || this.drag.formation) return;
    this.moveCamera(this.drag.last, point);
    this.drag.last = point;
  };

  private up = (event: PointerEvent) => {
    const point = this.relative(event);
    if (!this.hadMultiplePointers && this.drag?.pointerId === event.pointerId) {
      const moved = this.drag.moved || distance(this.drag.start, point) > dragThreshold;
      if (!moved) {
        const picked = this.pick(point);
        if (picked) {
          this.meter.markInput(performance.now());
          this.select(picked);
        }
      } else if (this.drag.formation) {
        const world = this.worldAt(point);
        if (isWithin(world, this.bounds)) this.deploy({ point: world, markerId: this.drag.formation });
      }
    }
    this.pointers.delete(event.pointerId);
    if (this.pointers.size < 2) this.pinch = undefined;
    if (this.pointers.size === 0) this.clearGesture();
  };

  private clearGesture() {
    this.pointers.clear();
    this.drag = undefined;
    this.pinch = undefined;
    this.hadMultiplePointers = false;
  }

  private cancel = (event: PointerEvent) => {
    if (this.pointers.has(event.pointerId)) this.clearGesture();
  };

  private wheel = (event: WheelEvent) => {
    event.preventDefault();
    this.canvasBounds = this.canvas.getBoundingClientRect();
    this.zoom(Math.exp(Math.max(-150, Math.min(150, event.deltaY)) * 0.0028), this.relative(event));
  };

  private key = (event: KeyboardEvent) => {
    const delta = 40;
    const pan: Record<string, Point> = { ArrowLeft: [delta, 0], ArrowRight: [-delta, 0],
      ArrowUp: [0, delta], ArrowDown: [0, -delta] };
    if (pan[event.key]) this.moveCamera([0, 0], pan[event.key]);
    else if (event.key === '+' || event.key === '=') this.zoom(0.8);
    else if (event.key === '-') this.zoom(1.25);
    else if (event.key === 'Home') this.reset(this.focus, this.overview);
    else return;
    event.preventDefault();
  };
}

const fill: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' };
const labelsStyle: CSSProperties = { ...fill, pointerEvents: 'none', overflow: 'hidden' };
const zoomButton: CSSProperties = { width: 44, height: 44, borderRadius: 8, cursor: 'pointer', fontSize: 20,
  background: '#20322b', color: '#f5deb0', border: '1px solid #87916a' };

function markerStyle(marker: BoardMarker): CSSProperties {
  const selected = marker.selected;
  const landmark = marker.kind === 'landmark';
  return {
    position: 'absolute', whiteSpace: 'nowrap', fontSize: landmark ? 11 : 12, lineHeight: '16px',
    fontFamily: 'Manrope, sans-serif', fontWeight: 750, visibility: 'hidden', letterSpacing: '0.01em',
    background: selected ? '#f0d7a1' : landmark ? '#493d2d' : '#26382fe8',
    color: selected ? '#2b3728' : landmark ? '#f3d9a8' : '#fff3d4', display: 'flex', alignItems: 'center',
    gap: 5, padding: '1px 6px', borderRadius: 4, textShadow: selected ? undefined : '0 1px 1px #172b23',
    boxShadow: '0 1px 4px #10231d5c', border: `1px solid ${selected ? '#fbebc1' : '#e5cc8d42'}`,
  };
}

export function Board({ mode, center, bounds = WORLD_BOUNDS, markers, route, ownership, tradeRoute, tradeRouteOpen,
  paused = false, cameraKey, viewKey, renderProfile = 'basic', adaptiveQuality = false, continuousRender = false,
  overview = false, showZoomControls = false, onSelect, onDeploy, dragDeployment = false, onMetrics }: BoardProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<BoardView>(null);
  const labelNodes = useRef(new Map<string, HTMLSpanElement>());
  const onSelectRef = useRef(onSelect);
  const onDeployRef = useRef(onDeploy);
  const dragDeploymentRef = useRef(dragDeployment);
  const [message, setMessage] = useState<string | null>(null);
  const { minX, minY, maxX, maxY } = bounds;
  const [centerX, centerY] = center ?? [];
  const localMarkers = useMemo(() => mode === 'campaign' ? markers : markers.filter(({ point }) =>
    isWithin(point, { minX, minY, maxX, maxY })), [mode, markers, minX, minY, maxX, maxY]);

  useLayoutEffect(() => {
    onSelectRef.current = onSelect;
    onDeployRef.current = onDeploy;
    dragDeploymentRef.current = dragDeployment;
  }, [dragDeployment, onDeploy, onSelect]);

  useLayoutEffect(() => {
    if (!canvas.current) return;
    setMessage(null);
    try {
      view.current = new BoardView(canvas.current, mode, { minX, minY, maxX, maxY }, labelNodes.current,
        (selection) => onSelectRef.current(selection), (selection) => {
          if (!dragDeploymentRef.current) return false;
          if (selection) onDeployRef.current?.(selection);
          return Boolean(onDeployRef.current);
        }, setMessage, 'basic');
    } catch (error) {
      console.error('Crownmere board initialization failed', error);
      setMessage('Для карты нужен WebGL 2. Проверьте аппаратное ускорение браузера.');
    }
    return () => {
      view.current?.dispose();
      view.current = null;
    };
  }, [mode, minX, minY, maxX, maxY]);

  useLayoutEffect(() => {
    view.current?.configureCamera(centerX === undefined || centerY === undefined ? undefined : [centerX, centerY], overview, viewKey);
    view.current?.resetMeasurements();
  }, [mode, minX, minY, maxX, maxY, centerX, centerY, cameraKey, viewKey, overview]);

  useLayoutEffect(() => {
    view.current?.setQuality(renderProfile, adaptiveQuality, continuousRender, onMetrics);
  }, [mode, minX, minY, maxX, maxY, renderProfile, adaptiveQuality, continuousRender, onMetrics]);

  useLayoutEffect(() => {
    view.current?.setData(localMarkers, route, paused, tradeRoute, tradeRouteOpen);
  }, [mode, minX, minY, maxX, maxY, localMarkers, route, paused, tradeRoute, tradeRouteOpen]);

  useLayoutEffect(() => {
    view.current?.setOwnership(ownership);
  }, [mode, minX, minY, maxX, maxY, ownership]);

  return (
    <div style={{ ...fill, overflow: 'hidden', background: '#1d332b' }}>
      <canvas ref={canvas} tabIndex={0} style={{ ...fill, display: 'block', touchAction: 'none', cursor: 'crosshair' }}
        aria-label={mode === 'campaign' ? 'Карта плёса. Стрелки перемещают камеру, плюс и минус меняют масштаб.' :
          'Поле боя. Стрелки перемещают камеру, плюс и минус меняют масштаб.'} />
      <div style={labelsStyle} aria-hidden="true">
        {localMarkers.filter((marker) => marker.label && marker.kind !== 'unit').map((marker) => (
          <span key={marker.id} style={markerStyle(marker)} ref={(element) => {
            if (element) labelNodes.current.set(marker.id, element);
            else labelNodes.current.delete(marker.id);
          }}>
            {marker.kind === 'city' || marker.faction != null ? <span style={{ color: marker.selected ? '#334031' : marker.color,
              fontSize: 13, lineHeight: '12px', textShadow: 'none' }}>{factionSigns[marker.faction ?? 0] ?? factionSigns[0]}</span> :
              <span style={{ display: 'inline-block', width: 5, height: 5, background: marker.color, transform: 'rotate(45deg)' }} />}
            {marker.label}
          </span>
        ))}
      </div>
      {showZoomControls && !message && <div style={{ position: 'absolute', top: '50%', right: 'max(12px, env(safe-area-inset-right))',
        transform: 'translateY(-50%)', display: 'grid', gap: 4 }}>
        <button type="button" style={zoomButton} aria-label="Приблизить" onClick={() => view.current?.zoom(0.8)}>+</button>
        <button type="button" style={zoomButton} aria-label="Отдалить" onClick={() => view.current?.zoom(1.25)}>−</button>
      </div>}
      {message && <div role="status" style={{ ...fill, display: 'grid', placeContent: 'center', padding: 32,
        color: '#f5deb0', textAlign: 'center', background: '#1d332b' }}>{message}</div>}
    </div>
  );
}
