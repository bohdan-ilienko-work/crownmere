import { Engine } from '@babylonjs/core/Engines/engine';
import '@babylonjs/core/Engines/Extensions/engine.query';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation';
import { Color4 } from '@babylonjs/core/Maths/math.color';
import { Scene } from '@babylonjs/core/scene';
import { atlas, clipLineToWindow, deploymentZoneFits, districtTypes, landCost, planTacticalCamp, settlementElevation,
  settlementObstructs, waterCost, whiteBraidCampCity,
  type BattleSpec, type Point, type SettlementPlan } from '@crownmere/simulation';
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
import { battleBackdrop, boardSurfaceHeight, drawCampaignCities, drawOwnership, drawTerrain,
  type CampaignCityProfile, type ProvinceColor } from './terrain';
import { WorldFog, type FogArea } from './Fog';
import { bakeShadows } from './tactical-shadows';
import { tacticalParticles } from './tactical-particles';
import { tacticalLight } from './tactical-light';
import { tacticalRelief } from './tactical-relief';

import { BoardCamera, BOARD_TILT_COS as cos, BOARD_TILT_SIN as sin } from './board-camera';
import { BoardInput } from './board-input';
import type { BattleApproach, BoardChoices, BoardProps, BoardSelection } from './board-types';
import { flushViews, rememberView, savedBoardView, type SavedView } from './board-view-storage';

export const BATTLE_APPROACH_MS = 600;

const seaBackground = new Color4(35 / 255, 85 / 255, 98 / 255, 1);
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

function labelPriority(marker: BoardMarker) {
  const priority = { city: 50, gate: 45, army: 40, fleet: 30, agent: 29, 'battle-monument': 24, landmark: 20, unit: 0, mount: 0, structure: 0 }[marker.kind];
  // The main crossing should stay legible if two landmarks share a row.
  return priority + (marker.selected ? 100 : 0) + (marker.imperial ? 14 : marker.prominent ? 9 : 0)
    + (marker.observedMarchMs ? 35 : 0) + (marker.id.startsWith('siege/') ? 25 : marker.id === 'bridge' ? 2 : 0);
}

function overlap(a: LabelBox, b: LabelBox) {
  return a.x < b.x + b.width + 4 && b.x < a.x + a.width + 4 && a.y < b.y + b.height + 3 && b.y < a.y + a.height + 3;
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

export class BoardView {
  private readonly projectiles?: BattleProjectiles;
  private shootingRanges?: ShootingRanges;
  private readonly precipitation?: ReturnType<typeof tacticalParticles>;
  private readonly light?: ReturnType<typeof tacticalLight>;
  private readonly refreshShadows?: () => void;
  private elapsed = 0;
  private readonly fallen?: FallenFigures;
  private engine: Engine;
  private scene: Scene;
  private readonly viewport: BoardCamera;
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
  private focus: Point | undefined;
  private overview = false;
  private viewKey?: string;
  private cameraConfigured = false;
  private approach?: ApproachAnimation;
  private worldFog?: WorldFog;
  private markers: readonly BoardMarker[] = [];
  private readonly input: BoardInput;
  private dirty = true;
  private running = false;
  private animating = false;
  private paused = false;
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
    this.viewport = new BoardCamera(this.scene, mode, bounds, (point) => this.groundHeight(point), mode === 'battle' || Boolean(settlement),
      (view, pixelsPerStep) => {
        this.vegetation?.setView(view, pixelsPerStep);
        this.invalidate();
      });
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
    this.input.connect();
    document.addEventListener('visibilitychange', this.visibility);
    window.addEventListener('pagehide', this.pageHide);
    window.addEventListener('pageshow', this.pageShow);
  }

  dispose() {
    this.resize.disconnect();
    document.removeEventListener('visibilitychange', this.visibility);
    window.removeEventListener('pagehide', this.pageHide);
    window.removeEventListener('pageshow', this.pageShow);
    this.input.dispose();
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
      this.input.clearGesture();
      this.input.clearTouchTap();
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
    const pixelsPerStep = this.width / this.viewport.worldWidth;
    const frameDelta = Math.min(delta, 0.05);
    this.animating = this.actors.frame(frameDelta, this.paused, (point) => {
      const [x, y] = this.viewport.pixelAt(point, this.groundHeight(point));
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
    this.precipitation?.(this.elapsed, this.viewport.center, this.viewport.worldWidth, this.viewport.worldWidth / this.viewport.aspect(), sin);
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

  private advanceApproach(now: number) {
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

  private onResize = () => {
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

  private labelPosition(marker: BoardMarker, labelHeight: number): Point {
    const position = this.actors.positionOf(marker);
    const level = this.actors.elevationOf(marker);
    if (marker.kind === 'battle-monument') {
      const top = this.viewport.pixelAt(position, level + battleMonumentHeight(marker.monumentAtSea));
      return [top[0], top[1] - labelHeight - 4];
    }
    if (marker.labelAnchor) {
      const [x, y] = this.viewport.pixelAt(position, level);
      return [x, marker.labelAnchor === 'above' ? y - labelHeight - 6 : y - labelHeight / 2];
    }
    const height = marker.kind === 'army' ? 6.5 : marker.kind === 'gate' ? 3.8 : marker.annotation && marker.prominent ? 5 : 0;
    const point = this.viewport.pixelAt(position, level + height);
    if (marker.kind === 'army' || marker.kind === 'gate') return [point[0], point[1] - 9];
    if (marker.imperial) return [point[0] - Math.min(48, this.width * 17 / this.viewport.worldWidth), point[1] + 14];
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
      const hasDetail = marker.kind === 'battle-monument' ? this.viewport.worldWidth < 430 || marker.selected
        : marker.annotation ? this.viewport.worldWidth < 158 || marker.prominent
          : this.viewport.worldWidth < 430 || !type || type === 'capital' || marker.imperial || marker.prominent || marker.selected;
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
    this.meter.markInput(performance.now());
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

  interruptGesture() {
    this.input.interruptGesture();
  }
}
