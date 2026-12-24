import { Engine } from '@babylonjs/core/Engines/engine';
import '@babylonjs/core/Engines/Extensions/engine.query';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation';
import { Color4 } from '@babylonjs/core/Maths/math.color';
import { Scene } from '@babylonjs/core/scene';
import { planTacticalCamp, settlementElevation, whiteBraidCampCity,
  type BattleSpec, type Point, type SettlementPlan } from '@crownmere/simulation';
import { Actors, type BoardMarker } from './actors';
import { BattleProjectiles, type ProjectileLog } from './battle-projectiles';
import type { BoardDeploymentZone } from './deployment-zones';
import type { CityDamageVisual } from './district-damage';
import { RENDER_PROFILES, RenderMeter, type RenderProfile } from './diagnostics';
import { FallenFigures, type BoardFallenFigures } from './fallen-figures';
import { boardMaterial, distance, type BoardBounds } from './geometry';
import { CampaignRoutes, type BoardMarchLeg, type BoardTradeRoute } from './map-routes';
import type { BoardShootingRanges } from './shooting-ranges';
import { battleBackdrop, boardSurfaceHeight, drawTerrain,
  type CampaignCityProfile, type ProvinceColor } from './terrain';
import type { FogArea } from './Fog';
import { bakeShadows } from './tactical-shadows';
import { tacticalParticles } from './tactical-particles';
import { tacticalLight } from './tactical-light';
import { tacticalRelief } from './tactical-relief';

import { BoardCamera, BOARD_TILT_COS as cos, BOARD_TILT_SIN as sin } from './board-camera';
import { BoardInteraction } from './board-interaction';
import { BoardOverlays } from './board-overlays';
import type { BattleApproach, BoardChoices, BoardProps, BoardSelection } from './board-types';
import { flushViews } from './board-view-storage';

export { BATTLE_APPROACH_MS, selectionId } from './board-interaction';

const seaBackground = new Color4(35 / 255, 85 / 255, 98 / 255, 1);

export class BoardView {
  private readonly projectiles?: BattleProjectiles;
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
  private readonly vegetation: ReturnType<typeof drawTerrain>['vegetation'];
  private readonly groundHeight: (point: Point) => number;
  private readonly campaignRoutes?: CampaignRoutes;
  private markers: readonly BoardMarker[] = [];
  private dirty = true;
  private running = false;
  private animating = false;
  private paused = false;
  private readonly interaction: BoardInteraction;
  private readonly overlays: BoardOverlays;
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
    canvas: HTMLCanvasElement,
    private readonly mode: BoardProps['mode'],
    bounds: BoardBounds,
    labels: Map<string, HTMLElement>,
    select: (selection: BoardSelection) => void,
    deploy: (selection?: BoardSelection) => boolean,
    pickMode: () => BoardProps['pickMode'],
    selectionFrame: HTMLDivElement,
    boxAction: () => BoardProps['onBoxSelection'],
    showChoices: (choices: BoardChoices | null) => void,
    reportError: (message: string | null) => void,
    profile: RenderProfile,
    settlement?: SettlementPlan,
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
    const material = boardMaterial(this.scene);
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

    this.interaction = new BoardInteraction(canvas, mode, bounds, labels, select, deploy, pickMode, selectionFrame, boxAction, showChoices,
      this.viewport, this.actors, this.groundHeight, () => this.invalidate(), () => this.applyResolution(),
      (now) => this.meter.markInput(now), this.campaignRoutes, settlement);
    this.overlays = new BoardOverlays(mode, this.scene, bounds, material, this.groundHeight,
      () => this.invalidate(), settlement, this.light);
    this.resize = new ResizeObserver(this.interaction.resize);
    this.resize.observe(canvas);
    this.interaction.resize();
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
    this.interaction.connect();
    document.addEventListener('visibilitychange', this.visibility);
    window.addEventListener('pagehide', this.pageHide);
    window.addEventListener('pageshow', this.pageShow);
  }

  dispose() {
    this.resize.disconnect();
    document.removeEventListener('visibilitychange', this.visibility);
    window.removeEventListener('pagehide', this.pageHide);
    window.removeEventListener('pageshow', this.pageShow);
    this.interaction.dispose();
    flushViews();
    this.engine.stopRenderLoop();
    this.sceneInstrumentation?.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }

  setData(markers: readonly BoardMarker[], route: readonly Point[] | undefined, paused: boolean,
    wallSectionStrengths?: Readonly<Record<string, number>>, towerStrengths?: Readonly<Record<string, number>>,
    fallen?: BoardFallenFigures, projectiles?: ProjectileLog) {
    if (paused && !this.paused) this.interaction.pauseGesture();
    this.markers = markers;
    this.paused = paused;
    this.interaction.setData(markers, wallSectionStrengths, towerStrengths);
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
    this.interaction.setTradePicking(canPick);
    this.campaignRoutes.movement(marchLegs);
    this.campaignRoutes.trade(routes, selected);
    this.invalidate();
  }

  setShootingRanges(ranges?: BoardShootingRanges) { this.overlays.setShootingRanges(ranges); }
  setOwnership(ownership?: readonly ProvinceColor[]) { this.overlays.setOwnership(ownership); }
  setDeploymentZones(zones?: readonly BoardDeploymentZone[]) {
    this.overlays.setDeploymentZones(zones, this.markers, () => this.interaction.setDeploymentZones(zones));
  }
  setCityProfiles(profiles?: readonly CampaignCityProfile[]) { this.overlays.setCityProfiles(profiles); }
  setSettlementDamage(damage?: CityDamageVisual) { this.overlays.setSettlementDamage(damage); }
  setFog(areas: readonly FogArea[] | undefined) { this.overlays.setFog(areas); }

  configureCamera(center: Point | undefined, overview: boolean, viewKey?: string) {
    this.interaction.configureCamera(center, overview, viewKey);
  }
  setBattleApproach(value?: BattleApproach, outline?: HTMLDivElement | null) { this.interaction.setBattleApproach(value, outline); }
  reset(center?: Point, overview = false, restore = false) { this.interaction.reset(center, overview, restore); }
  zoom(factor: number, anchor?: Point) { this.interaction.zoom(factor, anchor); }
  showsMarch(path: readonly Point[]) { return this.interaction.showsMarch(path); }
  confirmSelection(selection: BoardSelection) { this.interaction.confirmSelection(selection); }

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
    const density = Math.min(window.devicePixelRatio || 1, 1920 / this.interaction.width, 1080 / this.interaction.height) * this.meter.scale;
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
    const active = this.continuous || this.animating || this.interaction.approachRunning ||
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
    this.interaction.advanceApproach(start);
    this.dirty ||= this.vegetation?.prepareFrame() ?? false;
    const pixelsPerStep = this.interaction.width / this.viewport.worldWidth;
    const frameDelta = Math.min(delta, 0.05);
    this.animating = this.actors.frame(frameDelta, this.paused, (point) => {
      const [x, y] = this.viewport.pixelAt(point, this.groundHeight(point));
      const margin = 6 * pixelsPerStep + 4;
      return x >= -margin && x <= this.interaction.width + margin && y >= -margin && y <= this.interaction.height + margin;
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
    this.interaction.projectLabels();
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


  interruptGesture() {
    this.interaction.interruptGesture();
  }
}
