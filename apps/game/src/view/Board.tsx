import { factionSign } from "../faction-visuals";
import { translate } from "../locales/messages";
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Camera } from '@babylonjs/core/Cameras/camera';
import { Engine } from '@babylonjs/core/Engines/engine';
import '@babylonjs/core/Engines/Extensions/engine.query';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation';
import { Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Scene } from '@babylonjs/core/scene';
import { atlas, clipLineToWindow, deploymentZoneFits, districtTypes, LAND_UNITS, NAVAL_SHIPS, landCost, planTacticalCamp, settlementElevation,
  settlementObstructs, waterCost, whiteBraidCampCity,
  type BattleSpec, type LandUnitKind, type Point, type SettlementPlan } from '@crownmere/simulation';
import { Actors, type BoardMarker } from './actors';
import { battleMonumentHeight } from './battle-monuments';
import { BattleProjectiles, type ProjectileLog } from './battle-projectiles';
import { drawDeploymentZones, type BoardDeploymentZone } from './deployment-zones';
import { drawDistrictDamage, drawDistrictSmoke, tacticalDamageSites, type CityDamageVisual, type DistrictDamageSite } from './district-damage';
import { RENDER_PROFILES, RenderMeter, type RenderMetrics, type RenderProfile } from './diagnostics';
import { FallenFigures, type BoardFallenFigures } from './fallen-figures';
import { boardMaterial, distance, isWithin, Surface, type BoardBounds } from './geometry';
import { CampaignRoutes, type BoardMarchLeg, type BoardTradeRoute } from './map-routes';
import { ShootingRanges, type BoardShootingRanges } from './shooting-ranges';
import { battleBackdrop, boardSurfaceHeight, drawCampaignCities, drawOwnership, drawTerrain, WORLD_BOUNDS,
  type CampaignCityProfile, type ProvinceColor } from './terrain';
import { WorldFog, type FogArea } from './Fog';
import { bakeShadows } from './tactical-shadows';
import { tacticalParticles } from './tactical-particles';
import { tacticalLight } from './tactical-light';
import { tacticalRelief } from './tactical-relief';

export type { BoardBounds, BoardDeploymentZone, BoardMarker, BoardMarchLeg, BoardTradeRoute, CampaignCityProfile, CityDamageVisual };

export interface BoardSelection {
  point: Point;
  markerId?: string;
  tradeRouteId?: string;
  wallPoint?: Point;
  wallId?: string;
  towerId?: string;
}

export interface BattleApproach {
  point: Point;
  bounds: BoardBounds;
}

export const BATTLE_APPROACH_MS = 600;

export interface BoardProps {
  mode: 'campaign' | 'battle';
  center?: Point;
  bounds?: BoardBounds;
  markers: readonly BoardMarker[];
  settlement?: SettlementPlan;
  settlementDamage?: CityDamageVisual;
  wallSectionStrengths?: Readonly<Record<string, number>>;
  towerStrengths?: Readonly<Record<string, number>>;
  fallen?: BoardFallenFigures;
  projectiles?: ProjectileLog;
  weather?: BattleSpec['weather'];
  shootingRanges?: BoardShootingRanges;
  naturalRelief?: boolean;
  fieldCamp?: BattleSpec['fieldCamp'];
  deploymentZones?: readonly BoardDeploymentZone[];
  cityProfiles?: readonly CampaignCityProfile[];
  route?: readonly Point[];
  ownership?: readonly ProvinceColor[];
  tradeRoutes?: readonly BoardTradeRoute[];
  selectedTradeRoute?: string;
  pickTradeRoutes?: boolean;
  marchLegs?: readonly BoardMarchLeg[];
  fog?: readonly FogArea[];
  paused?: boolean;
  renderProfile?: RenderProfile;
  adaptiveQuality?: boolean;
  continuousRender?: boolean;
  onMetrics?: (metrics: RenderMetrics) => void;
  cameraKey?: string | number;
  viewKey?: string;
  overview?: boolean;
  battleApproach?: BattleApproach;
  showZoomControls?: boolean;
  zoomSide?: 'left' | 'right';
  pickMode?: 'markers' | 'point' | 'target' | 'direct' | 'siege' | 'none';
  onSelect: (selection: BoardSelection) => void;
  onDeploy?: (selection: BoardSelection) => void;
  dragDeployment?: boolean;
  boxSelection?: boolean;
  onBoxSelection?: (ids: readonly string[]) => void;
  registerMarchViewport?: (probe?: (path: readonly Point[]) => boolean) => void;
}

const tilt = 48 * Math.PI / 180;
const cos = Math.cos(tilt);
const sin = Math.sin(tilt);
const cameraDistance = 780;
const verticalModelClearance = 48;
const seaBackground = new Color4(35 / 255, 85 / 255, 98 / 255, 1);
const dragThreshold = 8;
const doubleTapDelay = 330;
const doubleTapRadius = 32;
const doubleTapScale = 0.65;
const cityTypes = new Map(atlas.provinces.map(({ id, type }) => [id, type]));

interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface MarkerHit {
  marker: BoardMarker;
  point: Point;
  score: number;
}

interface BoardChoices {
  point: Point;
  options: readonly BoardMarker[];
}

interface PointerDrag {
  pointerId: number;
  start: Point;
  last: Point;
  moved: boolean;
  formation?: string;
  box?: boolean;
  firstTap?: Point;
  quickZoom?: 'waiting' | 'active';
}

function labelPriority(marker: BoardMarker) {
  const priority = { city: 50, gate: 45, army: 40, fleet: 30, agent: 29, 'battle-monument': 24, landmark: 20, unit: 0, mount: 0, structure: 0 }[marker.kind];
  // The main crossing should stay legible if two landmarks share a row.
  return priority + (marker.selected ? 100 : 0) + (marker.imperial ? 14 : marker.prominent ? 9 : 0)
    + (marker.observedMarchMs ? 35 : 0) + (marker.id.startsWith('siege/') ? 25 : marker.id === 'bridge' ? 2 : 0);
}

function overlap(a: LabelBox, b: LabelBox) {
  return a.x < b.x + b.width + 4 && b.x < a.x + a.width + 4 && a.y < b.y + b.height + 3 && b.y < a.y + a.height + 3;
}

function selectionId(marker: BoardMarker) {
  return marker.parentUnitId ?? marker.id;
}

type SavedView = readonly [x: number, y: number, worldWidth: number];
interface ApproachAnimation extends BattleApproach {
  from: SavedView;
  restore: SavedView;
  startedAt: number;
  finished: boolean;
  outline: HTMLDivElement;
}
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
  private readonly projectiles?: BattleProjectiles;
  private shootingRanges?: ShootingRanges;
  private readonly precipitation?: ReturnType<typeof tacticalParticles>;
  private readonly light?: ReturnType<typeof tacticalLight>;
  private readonly refreshShadows?: () => void;
  private elapsed = 0;
  private readonly fallen?: FallenFigures;
  private engine: Engine;
  private scene: Scene;
  private camera: FreeCamera;
  private actors: Actors;
  private readonly gates: ReturnType<typeof drawTerrain>['gates'];
  private readonly wallSections: ReturnType<typeof drawTerrain>['wallSections'];
  private readonly towers: ReturnType<typeof drawTerrain>['towers'];
  private towerStrengths?: Readonly<Record<string, number>>;
  private wallSectionStrengths?: Readonly<Record<string, number>>;
  private readonly vegetation: ReturnType<typeof drawTerrain>['vegetation'];
  private readonly groundHeight: (point: Point) => number;
  private readonly terrainMaterial: ReturnType<typeof boardMaterial>;
  private readonly campaignRoutes?: CampaignRoutes;
  private pickTradeRoutes = false;
  private campaignCities?: ReturnType<typeof drawCampaignCities>;
  private cityProfileKey?: string;
  private districtSmoke?: ReturnType<typeof drawDistrictSmoke>;
  private tacticalScars?: ReturnType<Surface['mesh']>;
  private settlementDamageKey?: string;
  private ownershipOverlay?: ReturnType<typeof drawOwnership>;
  private ownershipMaterial?: ReturnType<typeof boardMaterial>;
  private ownershipKey?: string;
  private deploymentZones?: readonly BoardDeploymentZone[];
  private deploymentOverlay?: ReturnType<typeof drawDeploymentZones>;
  private deploymentKey?: string;
  private height = 1;
  private width = 1;
  private worldWidth = 240;
  private center: Point = [360, 125];
  private focus: Point | undefined;
  private overview = false;
  private viewKey?: string;
  private cameraConfigured = false;
  private approach?: ApproachAnimation;
  private worldFog?: WorldFog;
  private markers: readonly BoardMarker[] = [];
  private drag?: PointerDrag;
  private pointers = new Map<number, Point>();
  private pinch: { middle: Point; gap: number } | undefined;
  private pinchFrame?: number;
  private pendingTouchTap?: { point: Point; time: number; timer: number };
  private dirty = true;
  private running = false;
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
  private waitingForMaterials = true;
  private onMetrics?: BoardProps['onMetrics'];
  private sceneInstrumentation?: SceneInstrumentation;
  private gpuQuery: ReturnType<Engine['startTimeQuery']> = null;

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
    reportError: (message: string | null) => void,
    profile: RenderProfile,
    private readonly settlement?: SettlementPlan,
    naturalRelief?: boolean,
    fieldCamp?: BattleSpec['fieldCamp'],
    weather: BattleSpec['weather'] = 'clear',
  ) {
    this.profile = profile;
    this.meter = new RenderMeter(profile, false, performance.now());
    this.engine = new Engine(canvas, true, { stencil: false, powerPreference: 'high-performance' });
    if (this.engine.version !== 2) {
      this.engine.dispose();
      throw new Error('WebGL 2');
    }
    this.scene = new Scene(this.engine);
    this.scene.clearColor = seaBackground;
    this.scene.skipPointerMovePicking = true;
    this.scene.detachControl();
    this.camera = new FreeCamera('Orthographic board camera', new Vector3(), this.scene);
    this.camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    this.scene.activeCamera = this.camera;
    const tactical = mode === 'battle';
    const relief = tactical ? tacticalRelief(bounds, settlement, naturalRelief) : undefined;
    const camp = tactical && fieldCamp ? planTacticalCamp({
      origin: [bounds.minX, bounds.minY], size: [bounds.maxX - bounds.minX, bounds.maxY - bounds.minY],
    }, whiteBraidCampCity, fieldCamp === true ? 'original' : 'populated') : undefined;
    const material = this.terrainMaterial = boardMaterial(this.scene);
    this.groundHeight = relief || settlement
      ? (point) => boardSurfaceHeight(point) + (relief?.height(point) ?? 0) + (settlement ? settlementElevation(settlement, point) : 0)
      : boardSurfaceHeight;
    if (tactical) this.light = tacticalLight(this.scene, weather, profile);
    this.actors = new Actors(this.scene, material, this.groundHeight, settlement, camp, this.light);
    if (tactical) {
      const { minX, minY, maxX, maxY } = bounds;
      this.fallen = new FallenFigures(this.scene, material, { origin: [minX, minY], size: [maxX - minX, maxY - minY] }, this.groundHeight);
      this.projectiles = new BattleProjectiles(this.scene, material, { origin: [minX, minY], size: [maxX - minX, maxY - minY] });
    } else this.campaignRoutes = new CampaignRoutes(this.scene, material, bounds, this.groundHeight);
    const aspect = canvas.clientWidth && canvas.clientHeight ? canvas.clientWidth / canvas.clientHeight : 1;
    const background = tactical ? battleBackdrop(bounds, aspect, sin) : bounds;
    const terrain = drawTerrain(this.scene, this.light ?? material, background, !tactical, tactical ? bounds : undefined, settlement, !tactical, relief, camp);
    this.gates = terrain.gates;
    this.wallSections = terrain.wallSections;
    this.towers = terrain.towers;
    this.vegetation = terrain.vegetation;
    if (this.light) {
      this.precipitation = tacticalParticles(this.scene, weather);
      this.refreshShadows = bakeShadows(this.scene, bounds, this.light, [
        ...terrain.gates.flatMap(({ closed, opened }) => [closed, opened]),
        ...terrain.wallSections.map(({ intactMesh }) => intactMesh),
        ...terrain.towers.map(({ intactMesh }) => intactMesh),
      ], profile);
    }

    this.resize = new ResizeObserver(this.onResize);
    this.resize.observe(canvas);
    this.onResize();
    this.reset();

    this.engine.onContextLostObservable.add(() => {
      this.gpuQuery = null;
      this.interruptGesture();
      this.park();
      reportError("Graphics context lost. Waiting for recovery…");
    });
    this.engine.onContextRestoredObservable.add(() => {
      reportError(null);
      this.waitingForMaterials = true;
      this.resetFrameTiming();
      this.warmUntil = Infinity;
      this.invalidate();
    });
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.cancel);
    canvas.addEventListener('lostpointercapture', this.cancel);
    canvas.addEventListener('pointerleave', this.leave);
    canvas.addEventListener('wheel', this.wheel, { passive: false });
    canvas.addEventListener('keydown', this.key);
    document.addEventListener('visibilitychange', this.visibility);
    window.addEventListener('pagehide', this.pageHide);
    window.addEventListener('pageshow', this.pageShow);
    window.addEventListener('blur', this.interruptGesture);
  }

  dispose() {
    this.resize.disconnect();
    this.canvas.removeEventListener('pointerdown', this.down);
    this.canvas.removeEventListener('pointermove', this.move);
    this.canvas.removeEventListener('pointerup', this.up);
    this.canvas.removeEventListener('pointercancel', this.cancel);
    this.canvas.removeEventListener('lostpointercapture', this.cancel);
    this.canvas.removeEventListener('pointerleave', this.leave);
    this.canvas.removeEventListener('wheel', this.wheel);
    this.canvas.removeEventListener('keydown', this.key);
    document.removeEventListener('visibilitychange', this.visibility);
    window.removeEventListener('pagehide', this.pageHide);
    window.removeEventListener('pageshow', this.pageShow);
    window.removeEventListener('blur', this.interruptGesture);
    this.clearGesture();
    this.takeTouchTap();
    flushViews();
    this.engine.stopRenderLoop();
    this.sceneInstrumentation?.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }

  setData(markers: readonly BoardMarker[], route: readonly Point[] | undefined, paused: boolean,
    wallSectionStrengths?: Readonly<Record<string, number>>, towerStrengths?: Readonly<Record<string, number>>,
    fallen?: BoardFallenFigures, projectiles?: ProjectileLog) {
    if (paused && !this.paused) {
      this.clearGesture();
      this.takeTouchTap();
    }
    this.markers = markers;
    this.paused = paused;
    this.towerStrengths = towerStrengths;
    this.wallSectionStrengths = wallSectionStrengths;
    this.actors.setWallSectionStrengths(wallSectionStrengths);
    this.fallen?.set(fallen, (id, index) => this.actors.figureCasualtyPose(id, index));
    this.actors.setMarkers(markers.filter(({ annotation }) => !annotation));
    this.projectiles?.set(projectiles, (id) => markers.some((marker) => marker.id === id), (id, aim) => {
      this.actors.fire(id, aim);
      return this.actors.visibleFigureAnchors(id);
    });
    this.actors.setRoute(route, this.mode === 'campaign');
    const activeGates = markers.filter((marker) => marker.kind === 'gate' && marker.strength !== undefined);
    for (const gate of this.gates) {
      const marker = gate.id ? activeGates.find(({ gateId }) => gateId === gate.id)
        : activeGates.find(({ point }) => distance(point, gate.point) < 0.25);
      const open = marker?.strength === 0;
      gate.closed.setEnabled(!open);
      gate.opened.setEnabled(open);
    }
    for (const section of this.wallSections) section.setStrength(wallSectionStrengths?.[section.id]);
    for (const tower of this.towers) tower.setStrength(towerStrengths?.[tower.id]);
    this.invalidate();
  }

  setCampaignRoutes(routes: readonly BoardTradeRoute[] | undefined, selected: string | undefined,
    marchLegs: readonly BoardMarchLeg[] | undefined, canPick: boolean) {
    if (!this.campaignRoutes) return;
    this.pickTradeRoutes = canPick;
    this.campaignRoutes.movement(marchLegs);
    this.campaignRoutes.trade(routes, selected);
    this.invalidate();
  }

  setShootingRanges(ranges?: BoardShootingRanges) {
    if (ranges?.units.length && !this.shootingRanges) this.shootingRanges = new ShootingRanges(this.scene, this.bounds, this.groundHeight);
    if (this.shootingRanges?.set(ranges)) this.invalidate();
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
    this.invalidate();
  }

  setDeploymentZones(zones?: readonly BoardDeploymentZone[]) {
    const key = zones?.length ? JSON.stringify(zones) : undefined;
    if (key === this.deploymentKey) return;
    this.deploymentZones = zones;
    this.deploymentKey = key;
    this.deploymentOverlay?.dispose(false, true);
    this.deploymentOverlay = undefined;
    if (key && zones) {
      const naval = this.markers.some(({ kind, side }) => kind === 'fleet' && Boolean(side));
      this.deploymentOverlay = drawDeploymentZones(this.scene, this.bounds, zones, this.groundHeight, (point) =>
        Number.isFinite(naval ? waterCost(point) : landCost(point)) && (!this.settlement || !settlementObstructs(this.settlement, point)));
    }
    this.invalidate();
  }

  setCityProfiles(profiles: readonly CampaignCityProfile[] = []) {
    if (this.mode !== 'campaign') return;
    const key = profiles.map(({ id, level, districts, portLevel, marketLevel, uniqueLevel, damage }) =>
      [id, level, portLevel, marketLevel, uniqueLevel, JSON.stringify(damage), ...districtTypes.map((district) => districts[district] ?? 0)].join(':')).join('/');
    if (key === this.cityProfileKey) return;
    this.campaignCities?.dispose();
    this.districtSmoke?.dispose(false, true);
    const sites: DistrictDamageSite[] = [];
    this.campaignCities = drawCampaignCities(this.scene, this.terrainMaterial, this.bounds, profiles, sites);
    this.districtSmoke = drawDistrictSmoke(this.scene, sites, this.bounds, this.groundHeight, 1.14);
    this.cityProfileKey = key;
    this.invalidate();
  }

  setSettlementDamage(damage?: CityDamageVisual) {
    if (this.mode !== 'battle' || !this.settlement) return;
    const key = JSON.stringify(damage);
    if (key === this.settlementDamageKey) return;
    this.settlementDamageKey = key;
    this.tacticalScars?.dispose();
    this.tacticalScars = undefined;
    this.districtSmoke?.dispose(false, true);
    const sites = damage ? tacticalDamageSites(this.settlement, damage, this.bounds) : [];
    if (sites.length) {
      const surface = new Surface(this.bounds, this.groundHeight);
      for (const site of sites) drawDistrictDamage(surface, site, 1.3);
      this.tacticalScars = surface.mesh('Damaged-quarter rubble and scorch', this.scene, this.light ?? this.terrainMaterial);
      this.tacticalScars.freezeWorldMatrix();
    }
    this.districtSmoke = drawDistrictSmoke(this.scene, sites, this.bounds, this.groundHeight, 1.27);
    this.invalidate();
  }

  setFog(areas: readonly FogArea[] | undefined) {
    if (areas) this.worldFog ??= new WorldFog(this.scene, this.bounds, cos / sin);
    this.worldFog?.update(areas);
    this.invalidate();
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
    this.invalidate();
  }

  private invalidate() {
    this.dirty = true;
    if (this.running || document.hidden) return;
    this.running = true;
    this.engine.runRenderLoop(this.renderFrame);
  }

  private park() {
    if (!this.running) return;
    this.running = false;
    this.engine.stopRenderLoop(this.renderFrame);
    this.resetFrameTiming();
  }

  private resetFrameTiming = () => {
    this.nextFrame = 0;
    this.lastRendered = null;
    this.meter.interrupt();
  };

  private visibility = () => {
    this.resetFrameTiming();
    if (document.hidden) {
      this.interruptGesture();
      this.park();
      flushViews();
    } else this.invalidate();
  };

  private pageHide = () => {
    this.interruptGesture();
    this.park();
    flushViews();
  };

  private pageShow = () => { this.invalidate(); };

  private pollGpu() {
    if (!this.gpuQuery) return null;
    const elapsed = this.engine.endTimeQuery(this.gpuQuery);
    if (elapsed < 0) return null;
    this.gpuQuery = null;
    return elapsed / 1e6;
  }

  private renderFrame = () => {
    if (document.hidden) { this.park(); return; }
    const active = this.continuous || this.animating || (this.approach && !this.approach.finished) ||
      (this.mode === 'battle' && this.adaptive && !this.paused);
    if (!active && !this.dirty) {
      this.park();
      return;
    }
    const start = performance.now();
    if (start + 1 < this.nextFrame) return;
    const period = 1000 / RENDER_PROFILES[this.profile].fps;
    const delta = this.lastRendered === null ? 0 : (start - this.lastRendered) / 1000;
    this.lastRendered = start;
    this.nextFrame = Math.max(start + period - 1, this.nextFrame + period);
    this.dirty = false;
    this.advanceApproach(start);
    this.dirty ||= this.vegetation?.prepareFrame() ?? false;
    const pixelsPerStep = this.width / this.worldWidth;
    const frameDelta = Math.min(delta, 0.05);
    this.animating = this.actors.frame(frameDelta, this.paused, (point) => {
      const [x, y] = this.pixelAt(point, this.groundHeight(point));
      const margin = 6 * pixelsPerStep + 4;
      return x >= -margin && x <= this.width + margin && y >= -margin && y <= this.height + margin;
    }, 1.8 * cos * pixelsPerStep);
    this.animating = (this.fallen?.frame(frameDelta, this.paused) ?? false) || this.animating;
    if (!this.paused && this.projectiles?.frame(frameDelta)) this.animating = true;
    const measureGpu = !!this.onMetrics && !!this.engine.getCaps().timerQuery;
    let gpuMs = this.pollGpu();
    const startQuery = measureGpu && !this.gpuQuery;
    if (startQuery) this.gpuQuery = this.engine.startTimeQuery();
    const beforeRender = performance.now();
    this.refreshShadows?.();
    if (!this.paused) this.elapsed += frameDelta;
    this.light?.setFloat('seconds', this.elapsed);
    this.precipitation?.(this.elapsed, this.center, this.worldWidth, this.worldWidth / this.aspect(), sin);
    this.scene.render();
    const afterRender = performance.now();
    if (startQuery) gpuMs = this.pollGpu() ?? gpuMs;
    // Readiness can change after render skips a mesh, so draw once more when
    // async compilation finishes even if the battlefield is paused.
    const ready = this.scene.isReady();
    this.dirty ||= !ready || this.waitingForMaterials;
    this.waitingForMaterials = !ready;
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
    if (this.approach) return;
    const restore = !this.cameraConfigured || this.viewKey !== viewKey;
    this.cameraConfigured = true;
    this.viewKey = viewKey;
    if (!restore && this.mode === 'battle' && center) {
      this.takeTouchTap();
      this.center = center;
      this.worldWidth = Math.min(this.worldWidth, 57);
      this.applyCamera();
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
      this.center = [x, y];
      this.worldWidth = Math.max(this.minWidth(), Math.min(this.maxWidth(), width));
      this.applyCamera();
      return;
    }
    const from = [this.center[0], this.center[1], this.worldWidth] as const;
    this.interruptGesture();
    if (!this.approach) this.rememberCamera();
    this.approach = { ...value, from, restore: this.approach?.restore ?? from,
      startedAt: performance.now(), finished: false, outline };
    this.advanceApproach(this.approach.startedAt);
    this.invalidate();
  }

  private advanceApproach(now: number) {
    const approach = this.approach;
    if (!approach) return;
    const { bounds, from, point, outline } = approach;
    if (!approach.finished) {
      const progress = Math.min(1, (now - approach.startedAt) / BATTLE_APPROACH_MS);
      const fraction = progress * progress * (3 - 2 * progress);
      const width = Math.max(this.minWidth(), Math.min(this.maxWidth(), this.maxWidth(bounds)));
      this.center = [from[0] + (point[0] - from[0]) * fraction, from[1] + (point[1] - from[1]) * fraction];
      this.worldWidth = from[2] + (width - from[2]) * fraction;
      approach.finished = progress >= 1;
      this.applyCamera();
    }
    const [left, top] = this.pixelAt([bounds.minX, bounds.minY]);
    const [right, bottom] = this.pixelAt([bounds.maxX, bounds.maxY]);
    outline.style.transform = `translate(${left}px, ${top}px)`;
    outline.style.width = `${right - left}px`;
    outline.style.height = `${bottom - top}px`;
  }

  reset(center?: Point, overview = false, restore = false) {
    this.takeTouchTap();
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
    this.takeTouchTap();
    this.moveCamera(anchor, anchor, factor);
  }

  private onResize = () => {
    const rect = this.canvas.getBoundingClientRect();
    const fittedBefore = this.worldWidth >= this.maxWidth() * 0.98;
    if ((this.pointers.size || this.pendingTouchTap) && (rect.width !== this.width || rect.height !== this.height)) this.interruptGesture();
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

  private minWidth() { return this.mode === 'battle' ? 12 : 96; }

  private rememberCamera() {
    if (this.viewKey) rememberView(this.viewKey, [this.center[0], this.center[1], this.worldWidth]);
  }

  private maxWidth(bounds = this.bounds) {
    const fitWidth = bounds.maxX - bounds.minX;
    const fitHeight = bounds.maxY - bounds.minY;
    return Math.max(fitWidth, fitHeight * this.aspect() * sin) * 1.08;
  }

  private applyCamera() {
    const halfWidth = this.worldWidth / 2;
    const halfHeight = halfWidth / this.aspect();
    const clampCenter = (value: number, min: number, max: number, halfSpan: number) => {
      // Allow the world edge to clear the controls during a campaign pan.
      const allowance = this.mode === 'battle' ? Math.min(halfSpan * 0.72, (max - min) * 0.42) :
        Math.min(halfSpan * 0.28, (max - min) * 0.5);
      return Math.max(min + allowance, Math.min(max - allowance, value));
    };
    this.center = [clampCenter(this.center[0], this.bounds.minX, this.bounds.maxX, halfWidth),
      clampCenter(this.center[1], this.bounds.minY, this.bounds.maxY, halfHeight / sin)];
    // Keep depth precision for nearby terrain layers even on 16-bit depth buffers.
    // Include the full visible ground span and the height of walls, roofs and terrain.
    const depthRadius = (halfHeight * cos + verticalModelClearance) / sin;
    this.camera.minZ = Math.max(1, cameraDistance - depthRadius);
    this.camera.maxZ = cameraDistance + depthRadius;
    this.camera.position.set(this.center[0], cameraDistance * sin, -this.center[1] - cameraDistance * cos);
    this.camera.setTarget(new Vector3(this.center[0], 0, -this.center[1]));
    this.camera.orthoLeft = -halfWidth;
    this.camera.orthoRight = halfWidth;
    this.camera.orthoTop = halfHeight;
    this.camera.orthoBottom = -halfHeight;
    const groundHalfDepth = halfHeight / sin;
    this.vegetation?.setView({
      minX: this.center[0] - halfWidth, maxX: this.center[0] + halfWidth,
      minY: this.center[1] - groundHalfDepth - 1, maxY: this.center[1] + groundHalfDepth + 6,
    }, this.width / this.worldWidth);
    this.invalidate();
  }

  private relative(event: MouseEvent): Point {
    return [event.clientX - this.canvasBounds.left, event.clientY - this.canvasBounds.top];
  }

  private pixelAt(point: Point, elevation = 0): Point {
    const scale = this.width / this.worldWidth;
    return [this.width / 2 + (point[0] - this.center[0]) * scale,
      this.height / 2 + ((point[1] - this.center[1]) * sin - elevation * cos) * scale];
  }

  showsMarch(path: readonly Point[]) {
    if (this.width <= 24 || this.height <= 24 || this.canvas.clientWidth === 0 || this.canvas.clientHeight === 0) return false;
    const window = { origin: [12, 12] as Point, size: [this.width - 24, this.height - 24] as Point };
    const projected = path.map((point) => this.pixelAt(point, this.groundHeight(point)));
    let visibleLength = 0;
    for (let index = 1; index < projected.length; index += 1) {
      const segment = clipLineToWindow(projected[index - 1], projected[index], window);
      if (segment) visibleLength += distance(segment[0], segment[1]);
      if (visibleLength >= 8) return true;
    }
    return false;
  }

  private worldAt(point: Point, onGround = false): Point {
    const scale = this.worldWidth / this.width;
    const x = this.center[0] + (point[0] - this.width / 2) * scale;
    const planeY = this.center[1] + (point[1] - this.height / 2) * scale / sin;
    let y = planeY;
    if (onGround && (this.mode === 'battle' || this.settlement)) {
      for (let pass = 0; pass < 7; pass++) {
        const next = planeY + this.groundHeight([x, y]) * cos / sin;
        if (Math.abs(next - y) < 0.002) return [x, next];
        y = next;
      }
    }
    return [x, y];
  }

  private labelPosition(marker: BoardMarker, labelHeight: number): Point {
    const position = this.actors.positionOf(marker);
    const level = this.actors.elevationOf(marker);
    if (marker.kind === 'battle-monument') {
      const top = this.pixelAt(position, level + battleMonumentHeight(marker.monumentAtSea));
      return [top[0], top[1] - labelHeight - 4];
    }
    if (marker.labelAnchor) {
      const [x, y] = this.pixelAt(position, level);
      return [x, marker.labelAnchor === 'above' ? y - labelHeight - 6 : y - labelHeight / 2];
    }
    const height = marker.kind === 'army' ? 6.5 : marker.kind === 'gate' ? 3.8 : marker.annotation && marker.prominent ? 5 : 0;
    const point = this.pixelAt(position, level + height);
    if (marker.kind === 'army' || marker.kind === 'gate') return [point[0], point[1] - 9];
    if (marker.imperial) return [point[0] - Math.min(48, this.width * 17 / this.worldWidth), point[1] + 14];
    return [point[0], point[1] + 8];
  }

  private projectLabels() {
    this.placedLabels.clear();
    const labels = this.markers.flatMap((marker) => {
      const label = this.labels.get(marker.id);
      return label ? [{ marker, label, width: label.offsetWidth, height: label.offsetHeight }] : [];
    }).sort((a, b) => labelPriority(b.marker) - labelPriority(a.marker));
    for (const { marker, label, width, height } of labels) {
      const [x, y] = this.labelPosition(marker, height);
      const type = marker.kind === 'city' ? cityTypes.get(marker.id) : undefined;
      const hasDetail = marker.kind === 'battle-monument' ? this.worldWidth < 430 || marker.selected
        : marker.annotation ? this.worldWidth < 158 || marker.prominent
          : this.worldWidth < 430 || !type || type === 'capital' || marker.imperial || marker.prominent || marker.selected;
      const inFrame = x >= 0 && x <= this.width && y >= -6 && y < this.height;
      const box = inFrame && hasDetail ? this.placeLabel(x, y, width, height, marker) : undefined;
      label.style.visibility = box ? 'visible' : 'hidden';
      if (!box) continue;
      label.style.transform = `translate(${box.x}px, ${box.y}px)`;
      this.placedLabels.set(marker.id, box);
    }
  }

  private placeLabel(x: number, y: number, width: number, height: number, marker: BoardMarker) {
    if (width > this.width - 8 || height > this.height - 8) return undefined;
    const distance = height + 5;
    const offsets = marker.labelAnchor ? [0] : marker.kind === 'landmark' ? [0, distance, -distance] : [0, -distance, distance, -2 * distance];
    const left = Math.round(Math.max(4, Math.min(this.width - width - 4, x - width / 2)));
    const placed = [...this.placedLabels.values()];
    for (const offset of offsets) {
      const top = Math.round(Math.max(4, Math.min(this.height - height - 4, y + offset)));
      const box = { x: left, y: top, width, height };
      if (!placed.some((other) => overlap(box, other))) return box;
    }
    return undefined;
  }

  private markerHits(pixel: Point): MarkerHit[] {
    const hits: MarkerHit[] = [];
    const scale = this.width / this.worldWidth;
    for (const marker of this.markers) {
      if (marker.annotation || marker.observedMarchMs || marker.kind === 'structure'
        || (marker.kind === 'unit' && marker.strength === 0) || (marker.kind === 'mount' && (marker.count ?? marker.figures ?? 0) <= 0)) continue;
      const position = this.actors.positionOf(marker);
      const elevation = this.actors.elevationOf(marker);
      const base = this.pixelAt(position, elevation + (marker.kind === 'unit' ? 0.9 : 0.3));
      const box = this.placedLabels.get(marker.id);
      const clickedLabel = box && pixel[0] >= box.x && pixel[0] <= box.x + box.width && pixel[1] >= box.y && pixel[1] <= box.y + box.height;
      if (marker.kind === 'battle-monument') {
        const top = this.pixelAt(position, elevation + battleMonumentHeight(marker.monumentAtSea));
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
        for (const [x, y, level] of anchors) score = Math.min(score, distance(pixel, this.pixelAt([x, y], level)) / tolerance);
        if (score <= 1) hits.push({ marker, point: base, score });
        continue;
      }
      const markerRadius = marker.kind === 'unit' ? 3.7 * scale : marker.kind === 'city' ? 2 * scale : this.mode === 'battle' ? 1.65 * scale : 3.0 * scale;
      const radius = Math.max(14, markerRadius + 3);
      const fromBase = distance(base, pixel);
      const fromFlag = marker.kind === 'army' ? distance(this.pixelAt(position, elevation + 4.8), pixel) : fromBase;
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
    this.meter.markInput(performance.now());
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
      if (anchors.length) return anchors.some(([x, y, level]) => contains(this.pixelAt([x, y], level)));
      return marker.kind === 'fleet' && contains(this.pixelAt(this.actors.positionOf(marker), this.actors.elevationOf(marker) + 0.3));
    }).map(selectionId))]);
  }

  // A tap on the parapet projects to ground behind the wall. Intersect the screen
  // position with the raised face instead, even when it runs towards the camera.
  private wallAt(pixel: Point): { point: Point; id: string } | undefined {
    const walls = this.settlement?.siege?.walls;
    if (!walls?.length) return;
    const scale = this.width / this.worldWidth;
    const tolerance = Math.max(8, 0.8 * scale);
    let best = Infinity;
    let hit: { point: Point; id: string } | undefined;
    for (const { id, from, to, height } of walls) {
      const a = this.pixelAt(from, this.groundHeight(from));
      const b = this.pixelAt(to, this.groundHeight(to));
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
        const [x, y] = this.pixelAt(candidate, this.groundHeight(candidate));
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
    const scale = this.width / this.worldWidth;
    let hit: { point: Point; id: string } | undefined;
    for (const { id, position, radius, height, strength } of this.settlement?.siege?.towers ?? []) {
      const base = this.groundHeight(position);
      const standing = (this.towerStrengths?.[id] ?? strength) > 0;
      const [x, bottom] = this.pixelAt(position, base);
      const rise = (standing ? height : 0.6) * cos * scale;
      const depth = radius * sin * scale;
      if (Math.abs(pixel[0] - x) > radius * scale || pixel[1] > bottom + depth || pixel[1] < bottom - rise - depth) continue;
      const cap = Math.max(0, pixel[1] - bottom, bottom - rise - pixel[1]);
      if (Math.hypot((pixel[0] - x) / scale, cap / (sin * scale)) > radius) continue;
      if (!hit || position[1] > hit.point[1]) hit = { point: position, id };
    }
    return hit;
  }

  private tradeRouteAt(pixel: Point, world = this.worldAt(pixel)) {
    if (!this.pickTradeRoutes) return;
    const worldPadding = 12 * this.worldWidth / this.width / sin + 1.4;
    return this.campaignRoutes?.hit(pixel, world, worldPadding, (point, height) => this.pixelAt(point, height));
  }

  private tap(pixel: Point) {
    const mode = this.pickMode();
    if (mode === 'none') return;
    const point = this.worldAt(pixel, true);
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
    this.meter.markInput(performance.now());
    this.select(selection);
  }

  private moveCamera(from: Point, to: Point, scale = 1) {
    if (this.approach) return;
    const a = this.worldAt(from);
    this.worldWidth = Math.max(this.minWidth(), Math.min(this.maxWidth(), this.worldWidth * scale));
    const b = this.worldAt(to);
    this.center = [this.center[0] + a[0] - b[0], this.center[1] + a[1] - b[1]];
    this.applyCamera();
    this.rememberCamera();
  }

  private pinchState() {
    const [a, b] = this.pointers.values();
    return { middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Point, gap: Math.max(8, distance(a, b)) };
  }

  private applyPinch = () => {
    this.pinchFrame = undefined;
    if (!this.pinch) return;
    const previous = this.pinch;
    const now = this.pinchState();
    this.pinch = now;
    if (now.gap === previous.gap && distance(now.middle, previous.middle) === 0) return;
    this.moveCamera(previous.middle, now.middle, previous.gap / now.gap);
  };

  private takeTouchTap() {
    const pending = this.pendingTouchTap;
    if (pending) window.clearTimeout(pending.timer);
    this.pendingTouchTap = undefined;
    return pending;
  }

  private queueTouchTap(point: Point) {
    this.takeTouchTap();
    this.pendingTouchTap = { point, time: performance.now(), timer: window.setTimeout(() => {
      this.pendingTouchTap = undefined;
      this.tap(point);
    }, doubleTapDelay) };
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

  private down = (event: PointerEvent) => {
    if (event.button !== 0 || this.approach) return;
    this.showChoices(null);
    this.canvasBounds = this.canvas.getBoundingClientRect();
    const point = this.relative(event);
    try { this.canvas.setPointerCapture(event.pointerId); }
    catch { /* Safari may cancel a gesture before capture. */ }
    this.pointers.set(event.pointerId, point);
    if (this.pointers.size > 1) {
      if (this.pinch) return;
      this.takeTouchTap();
      this.pinch = this.pinchState();
      this.drag = undefined;
      this.showBox();
      this.actors.setDeploymentGhost();
      this.invalidate();
      return;
    }
    const pending = this.takeTouchTap();
    if (this.mode === 'battle' && this.boxAction()) {
      this.drag = { pointerId: event.pointerId, start: point, last: point, moved: false, box: true };
      return;
    }
    if (pending && event.pointerType === 'touch' && performance.now() - pending.time <= doubleTapDelay
      && distance(point, pending.point) <= doubleTapRadius
      && (this.mode !== 'battle' || this.canDoubleTapZoom(pending.point, point))) {
      this.drag = { pointerId: event.pointerId, start: point, last: point, moved: false,
        firstTap: pending.point, quickZoom: 'waiting' };
      return;
    }
    if (pending) this.tap(pending.point);
    const picked = this.deploy() ? this.markerHits(point)[0]?.marker : undefined;
    const formation = picked?.side === 'friendly' && picked.selectionEligible !== false
      && (picked.kind === 'unit' || picked.kind === 'fleet') ? picked.id : undefined;
    this.drag = { pointerId: event.pointerId, start: point, last: point, moved: false, formation };
  };

  private move = (event: PointerEvent) => {
    if (!this.pointers.has(event.pointerId)) return;
    const point = this.relative(event);
    this.pointers.set(event.pointerId, point);
    if (this.pinch) {
      // The browser delivers a separate pointer event for each finger in the same frame.
      this.pinchFrame ??= requestAnimationFrame(this.applyPinch);
      return;
    }
    if (!this.drag || this.drag.pointerId !== event.pointerId) return;
    if (this.drag.quickZoom === 'waiting') {
      const dx = Math.abs(point[0] - this.drag.start[0]);
      const dy = Math.abs(point[1] - this.drag.start[1]);
      if (Math.max(dx, dy) <= dragThreshold) return;
      this.drag.quickZoom = dy >= dx ? 'active' : undefined;
    }
    if (this.drag.quickZoom === 'active') {
      const delta = point[1] - this.drag.last[1];
      this.drag.moved = true;
      this.drag.last = point;
      this.moveCamera(this.drag.start, this.drag.start, Math.exp(-delta * 0.008));
      return;
    }
    if (distance(this.drag.start, point) > dragThreshold) this.drag.moved = true;
    if (!this.drag.moved) return;
    if (this.drag.box) {
      this.showBox(this.boxBounds(this.drag.start, point));
      return;
    }
    if (this.drag.formation) {
      const world = this.worldAt(point, true);
      const naval = this.markers.find(({ id }) => id === this.drag?.formation)?.kind === 'fleet';
      this.actors.setDeploymentGhost(world, isWithin(world, this.bounds) && Number.isFinite(naval ? waterCost(world) : landCost(world))
        && (!this.settlement || !settlementObstructs(this.settlement, world))
        && (!this.deploymentZones || this.deploymentZones.some((zone) => zone.friendly && deploymentZoneFits(zone.outline, world))));
      this.invalidate();
      return;
    }
    this.moveCamera(this.drag.last, point);
    this.drag.last = point;
  };

  private up = (event: PointerEvent) => {
    if (!this.pointers.has(event.pointerId)) return;
    const point = this.relative(event);
    if (this.drag?.pointerId === event.pointerId) {
      const moved = this.drag.moved || distance(this.drag.start, point) > dragThreshold;
      if (this.drag.box) {
        this.selectBox(this.drag.start, point, moved);
      } else if (!moved) {
        const mode = this.pickMode();
        if (event.pointerType === 'touch' && !this.drag.quickZoom
          && ((mode !== 'direct' && mode !== 'siege') || !this.tacticalTapTarget(point, mode))) this.queueTouchTap(point);
        else if (this.drag.firstTap && this.canDoubleTapZoom(this.drag.firstTap, point)) this.zoom(doubleTapScale, point);
        else this.tap(point);
      } else if (this.drag.formation) {
        const world = this.worldAt(point, true);
        const formation = this.markers.find(({ id }) => id === this.drag?.formation);
        if (formation && isWithin(world, this.bounds)) this.deploy({ point: world, markerId: selectionId(formation) });
      }
    }
    this.pointers.set(event.pointerId, point);
    this.finishPointer(event.pointerId);
  };

  private finishPointer(id: number) {
    const wasPinching = this.pinch !== undefined;
    if (this.pinchFrame !== undefined) cancelAnimationFrame(this.pinchFrame);
    if (wasPinching) this.applyPinch();
    this.pointers.delete(id);
    if (this.pointers.size > 1) {
      this.pinch = this.pinchState();
    } else if (wasPinching && this.pointers.size === 1) {
      this.pinch = undefined;
      const [[pointerId, point]] = this.pointers;
      // The remaining finger continues the gesture as a pan, including in deployment mode.
      this.drag = { pointerId, start: point, last: point, moved: true };
    } else this.clearGesture();
  }

  private clearGesture() {
    const captures = [...this.pointers.keys()];
    this.pointers.clear();
    const preview = this.drag?.formation && this.drag.moved;
    if (this.drag?.box) this.showBox();
    this.drag = undefined;
    this.pinch = undefined;
    if (this.pinchFrame !== undefined) cancelAnimationFrame(this.pinchFrame);
    this.pinchFrame = undefined;
    for (const id of captures) if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    if (preview) {
      this.actors.setDeploymentGhost();
      this.invalidate();
    }
  }

  interruptGesture = () => {
    this.clearGesture();
    this.takeTouchTap();
    this.showChoices(null);
  };

  private cancel = (event: PointerEvent) => {
    if (this.pointers.has(event.pointerId)) this.finishPointer(event.pointerId);
  };

  private leave = (event: PointerEvent) => {
    if (!this.canvas.hasPointerCapture(event.pointerId)) this.cancel(event);
  };

  private wheel = (event: WheelEvent) => {
    event.preventDefault();
    this.showChoices(null);
    this.canvasBounds = this.canvas.getBoundingClientRect();
    this.zoom(Math.exp(Math.max(-150, Math.min(150, event.deltaY)) * 0.0028), this.relative(event));
  };

  private key = (event: KeyboardEvent) => {
    if (this.approach) return;
    const delta = 40;
    const pan: Record<string, Point> = { ArrowLeft: [delta, 0], ArrowRight: [-delta, 0],
      ArrowUp: [0, delta], ArrowDown: [0, -delta] };
    if (pan[event.key]) this.moveCamera([0, 0], pan[event.key]);
    else if (event.key === '+' || event.key === '=') this.zoom(0.8);
    else if (event.key === '-') this.zoom(1.25);
    else if (event.key === 'Home') this.reset(this.focus, this.overview);
    else if (event.key === 'Escape') this.showChoices(null);
    else return;
    event.preventDefault();
  };
}

const fill: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' };
const labelsStyle: CSSProperties = { ...fill, pointerEvents: 'none', overflow: 'hidden' };
const zoomButton: CSSProperties = { width: 44, height: 44, padding: 0, border: 0, cursor: 'pointer', fontSize: 19,
  background: 'transparent', color: '#f2d6a5' };

function choiceName(marker: BoardMarker, options: readonly BoardMarker[]) {
  if (marker.label) return marker.label;
  const land = LAND_UNITS[marker.unitType as LandUnitKind];
  const fleet = NAVAL_SHIPS[marker.unitType as keyof typeof NAVAL_SHIPS];
  const name = land?.name ?? fleet?.name ?? (marker.kind === 'fleet' ? "Fleet" : marker.kind === 'unit' ? "Unit" : "Target");
  const similar = options.filter((other) => other.unitType === marker.unitType && other.side === marker.side);
  const number = similar.length > 1 ? ` ${similar.indexOf(marker) + 1}` : '';
  const side = marker.side === 'friendly' ? " · friendly" : marker.side === 'enemy' ? " · enemy" : '';
  return `${translate(name)}${number}${side}`;
}

function markerStyle(marker: BoardMarker): CSSProperties {
  const selected = marker.selected;
  const landmark = marker.kind === 'landmark';
  const agent = marker.kind === 'agent';
  const monument = marker.kind === 'battle-monument';
  const accent = selected ? '#98672e' : marker.intel === 'unknown' ? '#9a8d75' : marker.color;
  return {
    position: 'absolute', whiteSpace: 'nowrap', fontSize: landmark ? 11 : 12, lineHeight: '16px',
    fontFamily: 'Manrope, sans-serif', fontWeight: 700, visibility: 'hidden', letterSpacing: '0.01em',
    background: selected ? '#ead3a5' : monument ? '#34372df5' : agent ? '#382d40f5' : landmark ? '#453526f5' : '#26231df5',
    color: selected ? '#322116' : landmark || monument ? '#f4d7a3' : '#fff0d4', display: 'flex', alignItems: 'center',
    gap: 5, padding: '1px 6px', borderRadius: 2, textShadow: selected ? undefined : '0 1px 1px #15110c',
    boxShadow: '0 2px 3px #20160e75', border: `1px solid ${selected ? '#f2dbb0' : '#c9a6777a'}`,
    borderInlineStart: `2px solid ${accent}`,
  };
}

export function Board({ mode, center, bounds = WORLD_BOUNDS, markers, settlement, settlementDamage, wallSectionStrengths, towerStrengths, fallen, projectiles, naturalRelief, fieldCamp, weather, shootingRanges, deploymentZones, cityProfiles, route, ownership, tradeRoutes, selectedTradeRoute, marchLegs,
  pickTradeRoutes = false, fog,
  paused = false, cameraKey, viewKey, renderProfile = 'basic', adaptiveQuality = false, continuousRender = false,
  overview = false, battleApproach, showZoomControls = false, zoomSide = mode === 'campaign' ? 'left' : 'right',
  pickMode = 'markers', onSelect, onDeploy, dragDeployment = false, boxSelection = false, onBoxSelection, onMetrics, registerMarchViewport }: BoardProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const approachOutline = useRef<HTMLDivElement>(null);
  const selectionFrame = useRef<HTMLDivElement>(null);
  const view = useRef<BoardView>(null);
  const labelNodes = useRef(new Map<string, HTMLElement>());
  const onSelectRef = useRef(onSelect);
  const onDeployRef = useRef(onDeploy);
  const dragDeploymentRef = useRef(dragDeployment);
  const boxActionRef = useRef(boxSelection ? onBoxSelection : undefined);
  const pickModeRef = useRef(pickMode);
  const [message, setMessage] = useState<string | null>(null);
  const [choices, setChoices] = useState<BoardChoices | null>(null);
  const { minX, minY, maxX, maxY } = bounds;
  const [centerX, centerY] = center ?? [];
  const [approachX, approachY] = battleApproach?.point ?? [];
  const { minX: fieldMinX, minY: fieldMinY, maxX: fieldMaxX, maxY: fieldMaxY } = battleApproach?.bounds ?? {};
  const approach = useMemo((): BattleApproach | undefined => {
    if (approachX === undefined || approachY === undefined || fieldMinX === undefined || fieldMinY === undefined ||
        fieldMaxX === undefined || fieldMaxY === undefined) return undefined;
    return { point: [approachX, approachY], bounds: { minX: fieldMinX, minY: fieldMinY, maxX: fieldMaxX, maxY: fieldMaxY } };
  }, [approachX, approachY, fieldMinX, fieldMinY, fieldMaxX, fieldMaxY]);
  const approaching = mode === 'campaign' && !!approach;
  const localMarkers = useMemo(() => mode === 'campaign' ? markers : markers.filter(({ point }) =>
    isWithin(point, { minX, minY, maxX, maxY })), [mode, markers, minX, minY, maxX, maxY]);

  useLayoutEffect(() => {
    onSelectRef.current = onSelect;
    onDeployRef.current = onDeploy;
    dragDeploymentRef.current = dragDeployment;
    boxActionRef.current = boxSelection ? onBoxSelection : undefined;
    pickModeRef.current = pickMode;
  }, [boxSelection, dragDeployment, onBoxSelection, onDeploy, onSelect, pickMode]);

  useLayoutEffect(() => {
    if (view.current) view.current.interruptGesture();
    else setChoices(null);
  }, [mode, cameraKey, viewKey, pickMode, dragDeployment, boxSelection, pickTradeRoutes]);

  useLayoutEffect(() => {
    if (!canvas.current || !selectionFrame.current) return;
    setMessage(null);
    try {
      view.current = new BoardView(canvas.current, mode, { minX, minY, maxX, maxY }, labelNodes.current,
        (selection) => onSelectRef.current(selection), (selection) => {
          if (!dragDeploymentRef.current) return false;
          if (selection) onDeployRef.current?.(selection);
          return Boolean(onDeployRef.current);
        }, () => pickModeRef.current, selectionFrame.current, () => boxActionRef.current, setChoices, setMessage, renderProfile,
        settlement, naturalRelief, fieldCamp, weather);
    } catch (error) {
      console.error('Crownmere board initialization failed', error);
      setMessage("The map requires WebGL 2. Check browser hardware acceleration.");
    }
    return () => {
      view.current?.dispose();
      view.current = null;
    };
  }, [mode, minX, minY, maxX, maxY, settlement, naturalRelief, fieldCamp, weather]);

  useLayoutEffect(() => {
    if (!approachOutline.current) view.current?.setBattleApproach();
    view.current?.configureCamera(centerX === undefined || centerY === undefined ? undefined : [centerX, centerY], overview, viewKey);
    view.current?.resetMeasurements();
  }, [mode, minX, minY, maxX, maxY, centerX, centerY, cameraKey, viewKey, overview, settlement, naturalRelief, fieldCamp, weather]);

  useLayoutEffect(() => {
    if (!registerMarchViewport) return;
    registerMarchViewport((path) => view.current?.showsMarch(path) ?? false);
    return () => registerMarchViewport();
  }, [registerMarchViewport]);

  useLayoutEffect(() => {
    view.current?.setQuality(renderProfile, adaptiveQuality, continuousRender, onMetrics);
  }, [mode, minX, minY, maxX, maxY, renderProfile, adaptiveQuality, continuousRender, onMetrics, settlement, naturalRelief, fieldCamp, weather]);

  useLayoutEffect(() => {
    view.current?.setData(localMarkers, route, paused, wallSectionStrengths, towerStrengths, fallen, projectiles);
  }, [mode, minX, minY, maxX, maxY, localMarkers, route, paused, settlement, wallSectionStrengths, towerStrengths, fallen, projectiles, naturalRelief, fieldCamp, weather]);

  useLayoutEffect(() => {
    view.current?.setDeploymentZones(deploymentZones);
  }, [mode, minX, minY, maxX, maxY, settlement, naturalRelief, fieldCamp, weather, deploymentZones]);

  useLayoutEffect(() => {
    view.current?.setShootingRanges(shootingRanges);
  }, [mode, minX, minY, maxX, maxY, settlement, naturalRelief, fieldCamp, weather, shootingRanges]);

  useLayoutEffect(() => {
    view.current?.setCampaignRoutes(tradeRoutes, selectedTradeRoute, marchLegs, pickTradeRoutes);
  }, [mode, minX, minY, maxX, maxY, tradeRoutes, selectedTradeRoute, marchLegs, pickTradeRoutes, settlement]);

  useLayoutEffect(() => {
    view.current?.setOwnership(ownership);
  }, [mode, minX, minY, maxX, maxY, ownership]);

  useLayoutEffect(() => {
    view.current?.setCityProfiles(cityProfiles);
  }, [mode, minX, minY, maxX, maxY, cityProfiles, settlement]);

  useLayoutEffect(() => {
    view.current?.setSettlementDamage(settlementDamage);
  }, [mode, minX, minY, maxX, maxY, settlement, naturalRelief, fieldCamp, weather, settlementDamage]);

  useLayoutEffect(() => {
    view.current?.setFog(fog);
  }, [mode, minX, minY, maxX, maxY, fog]);

  useLayoutEffect(() => {
    view.current?.setBattleApproach(approach, approachOutline.current);
  }, [mode, minX, minY, maxX, maxY, approach]);

  return (
    <div style={{ ...fill, overflow: 'hidden', background: '#1d332b' }}>
      <canvas ref={canvas} tabIndex={0} onContextMenu={(event) => event.preventDefault()}
        style={{ ...fill, display: 'block', touchAction: 'none', cursor: 'crosshair' }}
        aria-label={mode === 'campaign' ? "Realm map. Arrow keys move the camera; plus and minus zoom." :
          "Battlefield. Arrow keys move the camera; plus and minus zoom."} />
      {approaching && <div ref={approachOutline} aria-hidden="true" data-battle-approach-frame=""
        style={{ position: 'absolute', top: 0, left: 0, width: 0, height: 0, pointerEvents: 'none',
          border: '2px dashed #F0DBA8', boxShadow: '0 0 0 1px #423b2a7f, inset 0 0 52px #f0dbab29' }} />}
      <div style={labelsStyle}>
        {localMarkers.filter((marker) => marker.kind === 'mount' ? marker.selected && marker.label
          : marker.kind !== 'unit' && (marker.label || marker.count !== undefined)).map((marker) => {
          const labelRef = (element: HTMLElement | null) => {
            if (element) labelNodes.current.set(marker.id, element);
            else labelNodes.current.delete(marker.id);
          };
          if (marker.kind === 'battle-monument') {
            const selectable = pickMode !== 'none' && pickMode !== 'point';
            return <button key={marker.id} type="button" data-marker-id={marker.id} ref={labelRef} aria-haspopup="dialog"
              style={{ ...markerStyle(marker), minHeight: 24, pointerEvents: selectable ? 'auto' : 'none' }}
              aria-disabled={selectable ? undefined : true} tabIndex={selectable ? undefined : -1} title={marker.tooltip} onClick={() => {
                if (selectable) view.current?.confirmSelection({ point: marker.point, markerId: marker.id });
              }}>
              <span aria-hidden="true" style={{ color: marker.selected ? '#503319' : '#D9B66D' }}>♜</span>
              {marker.label}
            </button>;
          }
          return <span key={marker.id} aria-hidden="true" data-marker-id={marker.id} style={markerStyle(marker)} ref={labelRef}>
            {marker.annotation ? null : marker.sign ? <span style={{ color: marker.selected ? '#334031' : marker.color }}>{marker.sign}</span>
              : marker.intel === 'unknown' ? <span style={{ color: marker.selected ? '#503319' : '#cfc0a4' }}>?</span>
              : marker.imperial ? <span style={{ color: marker.selected ? '#334031' : '#F3CC79' }}>♜</span>
              : marker.kind === 'city' || marker.faction != null ? <span style={{ color: marker.selected ? '#334031' : marker.color,
              fontSize: 13, lineHeight: '12px', textShadow: 'none' }}>{factionSign(marker.faction ?? 0)}</span> :
              <span style={{ display: 'inline-block', width: 5, height: 5, background: marker.color, transform: 'rotate(45deg)' }} />}
            {marker.label}
            {marker.intel === 'remembered' && <span style={{ opacity: 0.7, fontSize: 10 }}>◷</span>}
            {marker.count !== undefined && <span style={{ background: marker.selected ? '#503a23' : '#e5c688',
              color: marker.selected ? '#fff0d4' : '#302418', minWidth: 13, padding: '0 3px', borderRadius: 1,
              fontSize: 10, lineHeight: '13px', textAlign: 'center', textShadow: 'none' }}>{marker.count}</span>}
          </span>;
        })}
      </div>
      <div ref={selectionFrame} hidden aria-hidden="true" data-battle-selection-box=""
        style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none', boxSizing: 'border-box',
          border: '2px dashed #fff0b8', background: '#c4e7a033', boxShadow: '0 0 0 1px #28211690' }} />
      {showZoomControls && !message && <div style={{ position: 'absolute', top: '50%', [zoomSide]: `max(12px, env(safe-area-inset-${zoomSide}))`,
        transform: 'translateY(-50%)', display: 'grid', background: '#231e17f5', border: '1px solid #aa8c61',
        borderRadius: 2, boxShadow: '0 3px 8px #1a120b60' }}>
        <div aria-label={"North up"} style={{ position: 'absolute', bottom: 'calc(100% + 7px)', justifySelf: 'center',
          color: '#f2d6a5', fontSize: 10, lineHeight: '13px', display: 'grid', justifyItems: 'center',
          width: 28, height: 28, padding: '1px 0', border: '1px solid #aa8c61', borderRadius: '50%', background: '#231e17ee' }}>
          N <span aria-hidden="true" style={{ fontSize: 8 }}>▲</span>
        </div>
        <button type="button" style={zoomButton} aria-label={"Zoom in"} disabled={approaching} onClick={() => view.current?.zoom(0.8)}>+</button>
        <button type="button" style={{ ...zoomButton, borderTop: '1px solid #8a7352' }} aria-label={"Zoom out"} disabled={approaching} onClick={() => view.current?.zoom(1.25)}>−</button>
      </div>}
      {choices && <div role="group" aria-label={"Targets under touch"} onKeyDown={(event) => {
        if (event.key === 'Escape') { setChoices(null); canvas.current?.focus(); }
      }} style={{ position: 'absolute', top: `clamp(8px, ${choices.point[1] + 8}px, calc(100% - ${Math.min(3, choices.options.length) * 44 + 12}px))`,
        left: `clamp(8px, ${choices.point[0] - 82}px, calc(100% - 216px))`, width: 'min(208px, calc(100% - 16px))',
        maxHeight: 'min(180px, calc(100% - 24px))', overflow: 'auto', border: '1px solid #a68b60',
        borderRadius: 2, background: '#282219', boxShadow: '0 4px 16px #1c130eaa', color: '#fff0d4' }}>
        {choices.options.map((marker) => <button key={marker.id} type="button" onClick={() =>
          view.current?.confirmSelection({ point: marker.point, markerId: selectionId(marker) })} style={{ minHeight: 44, padding: '4px 9px',
          width: '100%', display: 'flex', alignItems: 'center', gap: 7, textAlign: 'left', background: 'transparent', border: 0,
          color: 'inherit', font: '700 12px Manrope, sans-serif', cursor: 'pointer' }}>
          <span aria-hidden="true" style={{ color: marker.color }}>{marker.side === 'enemy' ? '◆' : '●'}</span>
          {choiceName(marker, choices.options)}
        </button>)}
      </div>}
      {message && <div role="status" style={{ ...fill, display: 'grid', placeContent: 'center', padding: 32,
        color: '#f5deb0', textAlign: 'center', background: '#1d332b' }}>{message}</div>}
    </div>
  );
}
