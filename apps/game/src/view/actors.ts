import type { Material } from '@babylonjs/core/Materials/material';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { Scene } from '@babylonjs/core/scene';
import { landUnitIsHeavyEngine, settlementElevation, type Point, type SettlementPlan, type TacticalCampPlan } from '@crownmere/simulation';
import { ActorFrames } from './actor-frames';
import { bindFigureInstances } from './actor-instance-meshes';
import { deckRanks, figureCapacity, formationRanks, mountedWedge, mountedWedgeCount, soldierVariations, wallRanks, type WalkableWall } from './actor-formations';
import { atWall, climbsLadder, figureKind, glyphKey, hasDagger, markerPoint, type BoardMarker } from './actor-markers';
import { createActorBadge, createUnitModel, ivory, ring, shipScale, type Vertex } from './actor-models';
import type { Actor, FormationPassage } from './actor-state';
import { beginTravel } from './actor-travel';
import { FormationMotion } from './formation-motion';
import { Surface, distance, joinRing, offset } from './geometry';
import { LooseMounts } from './loose-mounts';
import { contactShadows } from './tactical-contact';
import { boardSurfaceHeight } from './terrain-crossings';
import { GroundWallCollision } from './wall-collision';
import { wallFootings, type WallFooting } from './wall-troops';

export { markerPoint, type BoardMarker } from './actor-markers';

function makeActor(marker: BoardMarker, scene: Scene, material: Material, models: Material): Actor {
  const actor: Actor = {
    marker, point: markerPoint(marker), badge: createActorBadge(marker, scene, marker.kind === 'fleet' && marker.unitType ? models : material),
    heading: marker.heading ?? 0, phase: 0, spacing: 1, rankBlend: 1, capacity: 0, visualKey: glyphKey(marker),
  };
  if (marker.kind === 'unit') {
    actor.capacity = figureCapacity(marker);
    actor.soldiers = soldierVariations(marker.id, actor.capacity);
    actor.groundRanks = formationRanks(marker, actor.capacity, actor.soldiers);
    actor.model = actor.distantModel = createUnitModel(marker, scene, models, false);
    actor.matrices = new Float32Array(actor.capacity * 16);
    bindFigureInstances(actor, actor.model);
    if (!landUnitIsHeavyEngine(marker.unitType)) actor.motion = new FormationMotion(actor.capacity);
  } else if (marker.kind === 'fleet' && marker.unitType) {
    const surface = new Surface();
    for (const sign of [-1, 1]) {
      surface.ribbon([[sign * 0.26, 1.53], [sign * 0.77, 2.93], [sign * 1.35, 3.78]], 0.18, 0.19, '#A6C6AD');
      surface.ribbon([[sign * 0.28, 2.10], [sign * 0.47, 2.76]], 0.11, 0.23, '#C1D0B8');
    }
    actor.wake = surface.mesh(`wake ${marker.id}`, scene, material);
    actor.wake.scaling.setAll(shipScale);
    actor.wake.setEnabled(false);
  }
  return actor;
}

export class Actors {
  private items = new Map<string, Actor>();
  private readonly posts: ReadonlyMap<string, WallFooting>;
  private readonly standingGround: (point: Point) => number;
  private readonly wallPassages: readonly FormationPassage[];
  private readonly groundWalls: GroundWallCollision;
  private readonly looseMounts: LooseMounts;
  private readonly wallDecks: ReadonlyMap<string, WalkableWall>;
  private readonly gatePassages: readonly FormationPassage[];
  private openWalls: readonly FormationPassage[] = [];
  private openGates: readonly FormationPassage[] = [];
  private inFight = new Map<string, string>();
  private route?: Mesh;
  private routeKey?: string;
  private deploymentGhost?: { preview: Mesh; blocked: Mesh };
  private readonly contacts?: ReturnType<typeof contactShadows>;
  private readonly frames: ActorFrames;

  constructor(private readonly scene: Scene, private readonly material: Material,
    private readonly heightAt: (point: Point) => number = boardSurfaceHeight, private readonly settlement?: SettlementPlan,
    camp?: TacticalCampPlan, private readonly models: Material = material) {
    if (models !== material) this.contacts = contactShadows(scene);
    this.posts = wallFootings(settlement);
    this.groundWalls = new GroundWallCollision(settlement);
    this.looseMounts = new LooseMounts(scene, models, heightAt, this.groundWalls);
    this.wallDecks = new Map((settlement?.siege?.walls ?? []).map((wall) => [wall.id, wall]));
    this.standingGround = settlement ? (point) => settlementElevation(settlement, point) : heightAt;
    this.wallPassages = settlement?.siege?.sections?.flatMap(({ id, from, to, strength }): FormationPassage[] => {
      const dx = to[0] - from[0];
      const dy = to[1] - from[1];
      const length = Math.hypot(dx, dy);
      return length > 0 ? [{
        id, strength, center: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2],
        tangent: [dx / length, dy / length], normal: [-dy / length, dx / length], halfWidth: length / 2,
      }] : [];
    }) ?? [];
    this.gatePassages = settlement?.siege?.entries.flatMap(({ id, kind, position, outside, inside, openingWidth }): FormationPassage[] => {
      const length = distance(outside, inside);
      if (kind !== 'gate' || !length || !openingWidth) return [];
      const normal: Point = [(inside[0] - outside[0]) / length, (inside[1] - outside[1]) / length];
      return [{ id, center: position, normal, tangent: [-normal[1], normal[0]], halfWidth: openingWidth / 2, strength: 0 }];
    }) ?? [];
    this.frames = new ActorFrames(scene, models, this.items, heightAt, this.standingGround, this.groundWalls,
      this.looseMounts, this.wallDecks, this.contacts, camp);
  }

  setWallSectionStrengths(strengths?: Readonly<Record<string, number>>) {
    this.groundWalls.setSections(strengths);
    if (this.wallPassages.length) this.openWalls = this.wallPassages.filter(({ id, strength }) => (strengths?.[id] ?? strength) <= 0);
  }

  positionOf(marker: BoardMarker) {
    const actor = this.items.get(marker.id);
    return actor?.displayPoint ?? actor?.point ?? markerPoint(marker);
  }

  elevationOf(marker: BoardMarker) {
    return this.items.get(marker.id)?.displayElevation ?? (marker.kind === 'fleet' || marker.monumentAtSea ? 0
      : this.heightAt(this.positionOf(marker)) + (marker.elevation ?? 0));
  }

  visibleFigureAnchors(id: string): Vertex[] {
    const mounts = this.looseMounts.anchors(id);
    if (mounts) return mounts;
    const actor = this.items.get(id);
    if (!actor?.matrices || !actor.lastPose || !actor.visibleCount) return [];
    const { matrices, visibleCount } = actor;
    const lift = (actor.groundRanks?.scale ?? 1) * 0.75;
    return Array.from({ length: visibleCount }, (_, figure) => {
      const position = figure * 16 + 12;
      return [matrices[position], -matrices[position + 2], matrices[position + 1] + lift];
    });
  }

  figureCasualtyPose(id: string, index: number): { point: Point; height: number; yaw: number; scale: number } | undefined {
    const actor = this.items.get(id);
    if (!actor?.matrices || !actor.lastPose || index < 0 || index >= (actor.visibleCount ?? 0)) return;
    const matrix = actor.matrices;
    const start = index * 16;
    return { point: [matrix[start + 12], -matrix[start + 14]], height: matrix[start + 13],
      yaw: Math.atan2(matrix[start + 8], matrix[start + 10]), scale: Math.hypot(matrix[start], matrix[start + 1], matrix[start + 2]) };
  }

  setMarkers(markers: readonly BoardMarker[]) {
    if (this.gatePassages.length) {
      const opened = new Set(markers.flatMap(({ gateId, strength }) => gateId && strength === 0 ? [gateId] : []));
      this.groundWalls.setGates(opened);
      this.openGates = this.gatePassages.filter(({ id }) => opened.has(id));
    }
    this.looseMounts.set(markers.filter(({ kind }) => kind === 'mount'));
    const liveIds = new Set(markers.map(({ id }) => id));
    const ladders = new Map(markers.flatMap((marker) => marker.ladder ? [[marker.id, marker] as const] : []));
    this.inFight = new Map(markers.flatMap(({ id, climbingContestedBy }) =>
      climbingContestedBy ? [[climbingContestedBy, id] as const] : []));
    for (const [id, actor] of this.items) {
      if (liveIds.has(id)) continue;
      actor.badge.dispose();
      actor.distantModel?.dispose();
      actor.nearModel?.dispose();
      actor.shootingModel?.dispose();
      actor.ladderBatch?.mesh.dispose();
      actor.wake?.dispose();
      this.items.delete(id);
    }
    for (const marker of markers) {
      if (marker.kind === 'mount') continue;
      const actor = this.items.get(marker.id);
      if (!actor || actor.marker.unitType !== marker.unitType || actor.marker.kind !== marker.kind ||
          actor.capacity !== figureCapacity(marker) || !!actor.marker.commander !== !!marker.commander ||
          actor.marker.color !== marker.color || actor.marker.side !== marker.side || actor.marker.faction !== marker.faction) {
        actor?.badge.dispose();
        actor?.distantModel?.dispose();
        actor?.nearModel?.dispose();
        actor?.shootingModel?.dispose();
        actor?.ladderBatch?.mesh.dispose();
        actor?.wake?.dispose();
        const opening = marker.observedMarchMs && marker.previousPoint ? { ...marker, point: marker.previousPoint } : marker;
        const next = makeActor(opening, this.scene, this.material, this.models);
        if (opening !== marker) beginTravel(next, marker);
        next.marker = marker;
        this.setWallPose(next, marker, ladders);
        this.items.set(marker.id, next);
        continue;
      }
      if (glyphKey(marker) !== actor.visualKey) {
        actor.badge.dispose();
        actor.badge = createActorBadge(marker, this.scene, marker.kind === 'fleet' && marker.unitType ? this.models : this.material);
        actor.visualKey = glyphKey(marker);
      }
      const mountChanged = !!actor.marker.dismounted !== !!marker.dismounted;
      if (actor.model && actor.matrices && (mountChanged || hasDagger(actor.marker) !== hasDagger(marker))) {
        actor.distantModel?.dispose();
        actor.nearModel?.dispose();
        actor.nearModel = undefined;
        actor.shootingModel?.dispose();
        actor.shootingModel = undefined;
        actor.shot = undefined;
        if (actor.ladderBatch) actor.ladderBatch.groundMesh = undefined;
        actor.model = actor.distantModel = createUnitModel(marker, this.scene, this.models, false);
        bindFigureInstances(actor, actor.model);
        actor.lastPose = undefined;
      }
      const wedgeChanged = (mountedWedge(marker) || mountedWedge(actor.marker))
        && mountedWedgeCount(marker, actor.capacity) !== mountedWedgeCount(actor.marker, actor.capacity);
      const groupChanged = actor.marker.groupFigures !== marker.groupFigures || wedgeChanged;
      if (actor.soldiers && (mountChanged || groupChanged || actor.marker.formation !== marker.formation || actor.marker.spacing !== marker.spacing)) {
        actor.previousRanks = mountChanged || groupChanged ? undefined : actor.groundRanks;
        actor.rankBlend = actor.previousRanks ? 0 : 1;
        actor.groundRanks = formationRanks(marker, actor.capacity, actor.soldiers);
        actor.passageRanks = undefined;
        actor.lastPose = undefined;
      }
      if (mountChanged) {
        actor.wallRanks = undefined;
        actor.deckRanks = undefined;
      }
      if (marker.battleTick !== undefined && actor.marker.battleTick !== undefined && marker.battleTick < actor.marker.battleTick) {
        actor.point = markerPoint(marker);
        actor.heading = marker.heading ?? actor.heading;
        actor.motion?.reset();
        actor.slots = undefined;
        actor.assignedRanks = undefined;
        actor.rankHeading = undefined;
        actor.reformNearWall = undefined;
        actor.wallShift = undefined;
        actor.rejoinAfterLadder = undefined;
        actor.visibleCount = 0;
        actor.lastPose = undefined;
      } else if (atWall(actor.marker) !== atWall(marker) || !!actor.marker.wallWalk !== !!marker.wallWalk) {
        actor.motion?.reset();
      }
      beginTravel(actor, marker);
      this.setWallPose(actor, marker, ladders);
      actor.marker = marker;
    }
  }

  private setWallPose(actor: Actor, marker: BoardMarker, ladders: ReadonlyMap<string, BoardMarker>) {
    if (!actor.model) return;
    const entryId = marker.climbingEntryId;
    const stationId = marker.wallStationId ?? (marker.climbingDirection !== 'assault' ? entryId : undefined);
    const post = stationId ? this.posts.get(stationId) : atWall(marker) && !marker.climbing && !marker.wallWalk
      ? [...this.posts.values()].find(({ station }) => distance(station.position, marker.point) < 0.13) : undefined;
    if (marker.wallWalk) actor.deckRanks ??= deckRanks(marker, actor.capacity);
    if (actor.post !== post || !actor.wallRanks) actor.wallRanks = wallRanks(marker, actor.capacity, post);
    actor.post = post;
    if (!marker.climbing || entryId !== actor.marker.climbingEntryId) actor.visualClimb = undefined;
    if (!marker.climbing) {
      if (actor.climb?.ladder && actor.visibleCount && !atWall(marker)) actor.rejoinAfterLadder = true;
      actor.climb = undefined;
      return;
    }
    if (!climbsLadder(marker) && post) {
      const { access: foot, position: crest, elevation: height } = post.station;
      actor.climb = { foot, crest, exit: crest, height, heading: post.heading, ladder: false };
      return;
    }
    const live = ladders.get(`timber/${entryId}`);
    const known = this.settlement?.siege?.entries.find(({ id, kind }) => kind === 'ladder' && id === entryId);
    const foot = live?.point ?? known?.outside;
    const crest = live?.ladder?.top ?? known?.position;
    if (!foot || !crest) {
      actor.climb = undefined;
      return;
    }
    const heading = Math.atan2(crest[0] - foot[0], foot[1] - crest[1]);
    const exit: Point = live?.ladder?.exit ?? known?.inside ?? [crest[0] + Math.sin(heading) * 1.7, crest[1] - Math.cos(heading) * 1.7];
    actor.climb = { foot, crest, exit, height: live?.ladder ? live.ladder.height - 0.42 : known?.elevation ?? 2.4, heading, ladder: true };
  }

  setDeploymentGhost(point?: Point, allowed = true) {
    if (!this.deploymentGhost && point) {
      const preview = new Surface();
      const blocked = new Surface();
      preview.ribbon(joinRing(ring(2.9, 14)), 0.22, 0.46, ivory);
      preview.ribbon(joinRing(ring(1.95, 4)), 0.08, 0.46, '#E2B56D');
      blocked.ribbon(joinRing(ring(2.9, 14)), 0.22, 0.46, '#F2A18F');
      for (let index = -3; index <= 3; index += 1) {
        const x = index * 0.55;
        blocked.ribbon([[x - 1.09, -1.02], [x + 1.09, 1.02]], 0.13, 0.46, '#D88D72');
      }
      this.deploymentGhost = { preview: preview.mesh('Tentative deployment', this.scene, this.material),
        blocked: blocked.mesh('Deployment outside accessible terrain', this.scene, this.material) };
    }
    if (!this.deploymentGhost) return;
    const { preview, blocked } = this.deploymentGhost;
    preview.setEnabled(!!point && allowed);
    blocked.setEnabled(!!point && !allowed);
    if (point) (allowed ? preview : blocked).position.set(point[0], this.heightAt(point), -point[1]);
  }

  setRoute(points: readonly Point[] | undefined, campaign: boolean) {
    const key = points?.join('/');
    if (key === this.routeKey) return;
    this.routeKey = key;
    this.route?.dispose();
    if (!points?.length) return;
    const surface = new Surface();
    const radius = campaign ? 0.52 : 0.33;
    let lastDot: Point | undefined;
    for (let index = 1; index < points.length; index += 1) {
      const from = points[index - 1];
      const to = points[index];
      const length = distance(from, to);
      const skips = Math.max(1, Math.ceil(length / (campaign ? 2.7 : 1.55)));
      for (let dot = 0; dot < skips; dot += 1) {
        const fraction = dot / skips;
        const point: Point = [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction];
        if (lastDot && distance(lastDot, point) < radius * 2.56) continue;
        const elevation = this.heightAt(point);
        surface.disc(point, radius * 1.28, elevation + 0.48, '#665436', 6);
        surface.disc(point, radius, elevation + 0.515, ivory, 6);
        lastDot = point;
      }
    }
    const target = points[points.length - 1];
    const height = this.heightAt(target) + 0.51;
    const marker = ring(radius * 3.5, 4).map(([x, y]) => offset(target, x, y));
    surface.ribbon(joinRing(marker), radius * 0.46, height, ivory);
    surface.disc(target, radius, height, '#E2B161', 6);
    this.route = surface.mesh('planned path', this.scene, this.material);
  }

  fire(id: string, target: Point) {
    const actor = this.items.get(id);
    if (actor?.model) actor.shot = { target, age: 0 };
  }

  frame(delta: number, paused: boolean, inView: (point: Point) => boolean, pixels: number) {
    return this.frames.frame(delta, paused, inView, pixels, this.openWalls, this.openGates, this.inFight);
  }
}
