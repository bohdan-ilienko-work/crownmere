import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';
import { LAND_UNITS, landUnitIsHeavyEngine, type Point, type TacticalCampPlan } from '@crownmere/simulation';
import { campCompression, compressionAt, contactFront, trailingFootPoint, updateGroundContact, updateYieldLane, yieldFigure } from './actor-contact';
import { bridgePassages, figureCapacity, formationFor, headingStep, mountedWedge, mountedWedgeCount, rankPoint,
  wallDeckPoint, wallReformShift, type WalkableWall } from './actor-formations';
import { updateDetail, updateLadderBatch } from './actor-instance-meshes';
import { atWall, climbsLadder, figureKind, hasDagger, markerPoint, mounted } from './actor-markers';
import { shipScale } from './actor-models';
import type { Actor, ContactFront, FormationPassage, VisibleFormation } from './actor-state';
import { travelPoint } from './actor-travel';
import { soldierPose, turnBetween } from './formation-motion';
import { FormationSlots } from './formation-slots';
import { distance, offset } from './geometry';
import { infantryGaitAttribute, infantryLegAttribute } from './infantry-gait';
import type { LooseMounts } from './loose-mounts';
import { bankFit } from './riverside-formation';
import type { contactShadows } from './tactical-contact';
import { boardSurfaceHeight } from './terrain-crossings';
import type { GroundWallCollision } from './wall-collision';
import { climbFooting, ladderFooting, unitInterval } from './wall-troops';

export class ActorFrames {
  private formationSlots = new FormationSlots(Math.max(...Object.values(LAND_UNITS).map(({ figures }) => figures)));
  private readonly matrix = new Matrix();
  private readonly rotation = new Quaternion();
  private readonly position = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);

  constructor(
    private readonly scene: Scene, private readonly models: Material,
    private readonly items: ReadonlyMap<string, Actor>, private readonly heightAt: (point: Point) => number,
    private readonly standingGround: (point: Point) => number, private readonly groundWalls: GroundWallCollision,
    private readonly looseMounts: LooseMounts, private readonly wallDecks: ReadonlyMap<string, WalkableWall>,
    private readonly contacts?: ReturnType<typeof contactShadows>, private readonly camp?: TacticalCampPlan,
  ) {}

  frame(delta: number, paused: boolean, inView: (point: Point) => boolean, pixels: number,
    openWalls: readonly FormationPassage[], openGates: readonly FormationPassage[], inFight: ReadonlyMap<string, string>) {
    let needsAnimation = false;
    const passages = [...openWalls, ...openGates, ...bridgePassages];
    const formations = new Map<Actor, VisibleFormation>();
    for (const actor of this.items.values()) {
      if (!actor.model) continue;
      if (actor.previousRanks) {
        actor.rankBlend = paused || !delta ? 1 : Math.min(1, actor.rankBlend + delta * 3.5);
        if (actor.rankBlend >= 1) actor.previousRanks = undefined;
      }
      const formation = formationFor(actor, this.heightAt(actor.point) + (actor.marker.elevation ?? 0), passages);
      if (formation) formations.set(actor, formation);
    }
    const deployed = [...formations];
    for (let index = 0; index < deployed.length; index += 1) {
      const [leftActor, left] = deployed[index];
      for (let other = index + 1; other < deployed.length; other += 1) {
        const [rightActor, right] = deployed[other];
        if (leftActor.marker.meleeTargetId || rightActor.marker.meleeTargetId) continue;
        const compression = compressionAt(left, right);
        left.compression = Math.min(left.compression, compression);
        right.compression = Math.min(right.compression, compression);
      }
    }
    for (const actor of this.items.values()) {
      const { marker, badge, matrices, wake, motion } = actor;
      const layout = formations.get(actor);
      const passage = layout?.passage;
      const equipment = landUnitIsHeavyEngine(marker.unitType);
      let point = markerPoint(marker);
      if (layout && marker.parentUnitId && !marker.meleeTargetId) {
        const leader = this.items.get(marker.parentUnitId);
        const riders = leader && formations.get(leader);
        if (leader && riders) point = trailingFootPoint(point, layout, leader, riders, this.groundWalls);
      }
      const opponent = inFight.get(marker.id);
      const opponentCrest = opponent ? this.items.get(opponent)?.climb?.crest : undefined;
      const engaged = !!opponent || !!marker.climbingContested || !!marker.climbingContestedBy;
      const moving = !!((actor.model || wake) && (marker.moving || marker.climbing || marker.yieldingTo || engaged) && !paused);
      const dagger = hasDagger(marker);
      if (actor.shot && !paused) {
        actor.shot.age += delta;
        if (actor.shot.age >= .48) actor.shot = undefined;
      }
      const shot = actor.shot;
      const archer = figureKind(marker);
      const drawBow = !!shot && !dagger && (archer === 'B' || archer === 'RB');
      const fighting = dagger && !paused;
      const elevated = atWall(marker);
      const groundUnit = !!actor.model && (!elevated || !!marker.wallWalk) && !marker.snapMotion;
      const previousPoint = actor.point;
      const toDestination = distance(previousPoint, point);
      const blend = groundUnit ? paused ? 0 : toDestination < 0.003 ? 1 : 1 - Math.exp(-delta * 23)
        : moving ? Math.min(1, delta * 28) : 1;
      actor.point = travelPoint(actor, delta, paused, point) ??
        [actor.point[0] + (point[0] - actor.point[0]) * blend, actor.point[1] + (point[1] - actor.point[1]) * blend];
      const heading = marker.heading ?? actor.heading;
      const turn = turnBetween(actor.heading, heading);
      const step = groundUnit && !paused ? headingStep(turn, delta) : turn * blend;
      const canReorientRanks = !!motion && groundUnit && !elevated && !passage;
      const axis = actor.rankHeading ?? actor.heading;
      const rankTurn = turnBetween(axis, heading);
      const sharpTurn = canReorientRanks && !paused && Math.abs(rankTurn) >= Math.PI / 3;
      if (!canReorientRanks) actor.rankHeading = undefined;
      else if (!paused) actor.rankHeading = sharpTurn ? heading : axis + headingStep(rankTurn, delta);
      actor.heading += step;
      const centerMoving = groundUnit && !paused && distance(previousPoint, actor.point) > 0.002;
      const centerSettling = groundUnit && !paused && (toDestination > 0.003 || Math.abs(turn - step) > 0.004
        || Math.abs(turnBetween(actor.rankHeading ?? heading, heading)) > 0.004);
      const lane = updateYieldLane(actor, !elevated && !equipment && marker.yieldingTo ? this.items.get(marker.yieldingTo) : undefined, delta, paused);
      const target = marker.meleeTargetId ? this.items.get(marker.meleeTargetId) : undefined;
      const contact = layout && !elevated && !passage && !equipment && !marker.routed
        ? updateGroundContact(actor, target && !atWall(target.marker) && (target.marker.strength ?? 100) > 0 ? target : undefined, delta, paused)
        : (actor.contact = undefined);
      const supportingHeight = elevated && !marker.climbing ? this.standingGround : this.heightAt;
      const deck = marker.wallWalk && this.wallDecks.get(marker.wallWalk.wallId);
      const nextDeck = marker.wallWalk?.joiningWallId ? this.wallDecks.get(marker.wallWalk.joiningWallId) : undefined;
      const crest = marker.elevation ?? actor.post?.station.elevation ?? 0;
      const elevation = marker.kind === 'fleet' || marker.monumentAtSea ? 0 : supportingHeight(actor.point) + crest;
      let settling = false;
      let spacing = 1;
      let front: ContactFront | undefined;
      const formationHeading = elevated ? actor.climb?.heading ?? actor.post?.heading ?? marker.wallHeading ?? actor.heading
        : passage?.heading ?? actor.rankHeading ?? actor.heading;
      const cos = Math.cos(formationHeading);
      const sin = Math.sin(formationHeading);
      const path = actor.climb;
      if (path) {
        const progress = unitInterval(marker.climbingProgress ?? (path.height ? crest / path.height : 0));
        const inward = (point[0] - path.crest[0]) * Math.sin(path.heading) - (point[1] - path.crest[1]) * Math.cos(path.heading);
        const target = path.ladder && inward > 0.0001 && !marker.climbingRepelled ? 2 - progress : progress;
        const previous = actor.visualClimb ?? target;
        actor.visualClimb = previous + (target - previous) * blend;
        const lead = climbFooting(path, actor.visualClimb, 0, this.heightAt);
        actor.displayPoint = lead.point;
        actor.displayElevation = this.heightAt(lead.point) + lead.height;
      } else {
        actor.displayPoint = undefined;
        actor.displayElevation = elevation;
      }
      const displayPoint = actor.displayPoint ?? actor.point;
      badge.position.set(displayPoint[0], actor.displayElevation, -displayPoint[1]);
      if ((marker.kind === 'fleet' || marker.kind === 'structure') && marker.heading !== undefined) badge.rotation.y = actor.heading;
      if (marker.ladder) {
        const { top, height, progress } = marker.ladder;
        const rise = this.heightAt(top) - elevation + height;
        const run = distance(actor.point, top);
        badge.scaling.z = Math.hypot(run, rise) / (marker.structureDepth ?? 4);
        const incline = Math.atan2(rise, run);
        // Swing from the ground on the attacking side towards the parapet.
        badge.rotation.x = -(Math.PI - 0.08 + (incline - Math.PI + 0.08) * progress);
      }
      if (layout) {
        if (this.camp && !elevated) layout.compression = campCompression(this.camp, layout);
        const compression = elevated ? 1 : layout.compression;
        const change = compression - actor.spacing;
        actor.spacing = paused || !delta || Math.abs(change) < 0.008 ? compression : actor.spacing + change * Math.min(1, delta * 9);
        spacing = elevated ? 1 : actor.spacing;
        settling = !paused && !elevated && Math.abs(spacing - compression) >= 0.008;
        if (contact) {
          front = contactFront(contact, layout, target ? formations.get(target) : undefined, cos, sin, spacing);
          const retreat = Math.min(0, front.shift) * front.blend;
          const center: Point = [actor.point[0] + front.x * retreat, actor.point[1] + front.y * retreat];
          actor.displayPoint = center;
          actor.displayElevation = this.heightAt(center);
          badge.position.set(center[0], actor.displayElevation, -center[1]);
        }
        if (passage) {
          badge.position.x += passage.shift[0];
          badge.position.z -= passage.shift[1];
        }
        badge.rotation.y = formationHeading;
        badge.scaling.x = elevated ? Math.min(layout.width, (actor.post?.tangentLimit ?? 1.16) + 0.14)
          : layout.figureWidth + (layout.width - layout.figureWidth) * spacing;
        badge.scaling.z = elevated ? 0.26 : layout.figureDepth + (layout.depth - layout.figureDepth) * spacing;
      }
      const alive = (marker.strength ?? 100) > 0 || (!actor.model && !wake);
      const visible = alive && ((!actor.model && !wake) || inView(actor.displayPoint ?? actor.point));
      badge.setEnabled(visible);
      const specialMarch = elevated && !marker.wallWalk || !actor.model ? moving : equipment && centerMoving;
      needsAnimation ||= ((specialMarch || centerSettling || fighting || settling || !paused &&
        (!!contact || !!actor.previousRanks || !!shot || !!lane || !!motion?.active)) && visible) || !!actor.travel;
      if (wake) {
        const strength = actor.wakeStrength ?? 0;
        actor.wakeStrength = paused ? strength : moving ? Math.min(0.82, strength + delta * 5) : Math.max(0, strength - delta * 2.9);
        wake.setEnabled(visible && actor.wakeStrength > 0);
        if (wake.isEnabled()) {
          wake.position.copyFrom(badge.position);
          wake.rotation.y = actor.heading;
          wake.visibility = actor.wakeStrength;
          needsAnimation ||= !paused;
        }
      }
      if (visible) updateDetail(this.scene, this.models, actor, pixels, drawBow);
      const model = actor.model;
      if (!model || !matrices) continue;
      const walking = marker.pace === 'walk';
      if (specialMarch || fighting || contact && !paused) actor.phase += delta * (walking && !engaged && !contact ? 8 : 12);
      model.setEnabled(visible && (actor.ladderBatch?.groundMesh !== model || model.thinInstanceCount > 0));
      if (!visible || !layout) {
        if (motion) motion.reset();
        actor.ladderBatch?.mesh.setEnabled(false);
        if (actor.ladderBatch) actor.ladderBatch.approach = undefined;
        actor.visibleCount = 0;
        actor.rejoinAfterLadder = undefined;
        actor.slots = undefined;
        actor.assignedRanks = undefined;
        actor.wasInPassage = undefined;
        actor.rankHeading = undefined;
        actor.reformNearWall = undefined;
        actor.wallShift = undefined;
        actor.lastPose = undefined;
        continue;
      }
      const ladderBatch = updateLadderBatch(this.scene, this.models, actor, model, !!path?.ladder);
      if (ladderBatch && !ladderBatch.approach && actor.visibleCount && actor.lastPose && actor.visualClimb !== undefined && actor.visualClimb < 0.3) {
        ladderBatch.approach = matrices.slice();
        ladderBatch.joining = 0;
      }
      if (ladderBatch && !paused) ladderBatch.joining = unitInterval(ladderBatch.joining + delta * 2.8);
      let onLadder = 0;
      let onGround = 0;
      const footsteps = groundUnit ? motion : undefined;
      if (motion && !footsteps) {
        motion.reset();
        actor.slots = undefined;
        actor.assignedRanks = undefined;
        actor.wasInPassage = undefined;
        actor.wallShift = undefined;
      }
      const { ranks, count } = layout;
      const previousCount = actor.visibleCount ?? 0;
      const rejoining = !!actor.rejoinAfterLadder;
      const leavingPassage = !!actor.wasInPassage && !passage;
      const reassign = !!footsteps && previousCount > 0 && (sharpTurn || rejoining || leavingPassage
        || actor.assignedRanks !== ranks || previousCount !== count);
      actor.assignedRanks = footsteps ? ranks : undefined;
      actor.wasInPassage = !!footsteps && !!passage;
      const limbMotion = model.isVerticesDataPresent(infantryLegAttribute) ? actor.gait : undefined;
      const pose = [actor.point[0], actor.point[1], actor.heading, actor.phase, count, specialMarch, elevation, formationHeading, elevated,
        !!marker.climbing, actor.visualClimb ?? -1, engaged, !!marker.climbingRepelled, spacing, !!opponent, dagger, walking,
        passage?.amount ?? 0, passage?.shift[0] ?? 0, passage?.shift[1] ?? 0, layout.width, layout.depth, actor.rankBlend,
        front?.x ?? 0, front?.y ?? 0, front?.shift ?? 0, front?.blend ?? 0, shot?.age ?? -1,
        lane?.strength ?? 0, lane?.point[0] ?? 0, lane?.point[1] ?? 0, lane?.across[0] ?? 0, lane?.across[1] ?? 0];
      if (!reassign && (!footsteps?.active || paused) && actor.lastPose?.every((value, index) => value === pose[index])) {
        if (actor.wallShift) this.displayWallShift(actor, actor.wallShift);
        continue;
      }
      actor.lastPose = pose;
      const marching = specialMarch && !front;
      const strideDelta = paused ? 0 : delta;
      if (sharpTurn) footsteps?.clearTrail();
      footsteps?.advance(actor.point, formationHeading, strideDelta);
      if (rejoining && footsteps) {
        for (let index = 0; index < Math.min(count, previousCount); index += 1) {
          const start = index * 16;
          footsteps.seed(index, matrices[start + 12], -matrices[start + 14], Math.atan2(matrices[start + 8], matrices[start + 10]));
        }
      }
      actor.rejoinAfterLadder = undefined;
      const loose = marker.spacing === 'loose';
      // The formation footprint can change without altering the figures' size.
      const modelScale = ranks.scale;
      this.scale.setAll(modelScale);
      const [originX, originY] = front ? actor.displayPoint ?? actor.point : actor.point;
      let x = originX + (passage?.shift[0] ?? 0);
      let y = originY + (passage?.shift[1] ?? 0);
      const bank = !passage && !elevated && !equipment && bankFit(x, y, layout.width, layout.depth, cos, sin);
      const fightColumn = opponentCrest ? (opponentCrest[0] - x) * cos + (opponentCrest[1] - y) * sin : 0;
      const riding = mounted(figureKind(marker));
      const clearance = (riding ? 0.39 : equipment ? 0.66 : 0.27) * Math.max(0.65, modelScale);
      const groundReach = layout.width + layout.depth + 2.8 + clearance;
      const groundClamp = elevated ? undefined : this.groundWalls.nearby(actor.point, groundReach, previousPoint);
      const ladderApproach = ladderBatch && path ? this.groundWalls.nearby(path.foot, 9) : undefined;
      const ladderLanding = ladderBatch && path ? this.groundWalls.nearby(path.exit, 9) : undefined;
      const slotOffset = (slot: number): Point => {
        const offset = ranks.offsets[slot];
        if (!passage) return offset;
        const [column, row] = offset;
        const [nextColumn, nextRow] = passage.ranks.offsets[slot];
        return [column + (nextColumn - column) * passage.amount, row + (nextRow - row) * passage.amount];
      };
      const targetAt = (slot: number) => {
        const [column, row] = slotOffset(slot);
        return rankPoint(x, y, column * spacing, row * spacing, cos, sin);
      };
      actor.reformNearWall = !!(footsteps && groundClamp && !passage && !front && (rejoining || sharpTurn || actor.reformNearWall));
      actor.wallShift = undefined;
      if (actor.reformNearWall && groundClamp && !bank) {
        const [dx, dy] = wallReformShift(groundClamp, targetAt, count, clearance);
        if (Math.hypot(dx, dy) > 0.01) {
          x += dx;
          y += dy;
          actor.wallShift = [dx, dy];
          this.displayWallShift(actor, actor.wallShift);
        }
      }
      if (reassign) {
        actor.slots ??= new Uint16Array(actor.capacity);
        if (count > this.formationSlots.capacity) this.formationSlots = new FormationSlots(count);
        this.formationSlots.match(matrices, previousCount, actor.slots, count, (slot) => {
          const point = targetAt(slot);
          return groundClamp?.(point, clearance) ?? point;
        });
      }
      for (let index = 0; index < count; index += 1) {
        const soldier = actor.soldiers?.[index];
        const individualPhase = soldier?.phase ?? index * 2.39;
        const rhythm = actor.phase * (soldier?.cadence ?? 1) + individualPhase;
        const [column, row] = marker.climbing ? [0, (index - (count - 1) / 2) * 0.23]
          : slotOffset(actor.slots?.[index] ?? index);
        const wave = Math.sin(rhythm);
        const softStep = Math.sin(rhythm * 0.48 + index * 0.11);
        let figure = rankPoint(x, y, column * spacing, row * spacing, cos, sin);
        if (groundClamp) figure = groundClamp(figure, clearance);
        let yaw = formationHeading;
        let gait = individualPhase;
        let effort = 0;
        let isClimbing = false;
        if (footsteps) {
          const slot = footsteps.place(index, figure[0], figure[1], yaw, column * spacing, row * spacing, strideDelta,
            riding, walking, modelScale, soldier?.cadence ?? 1, passage?.amount ?? 0, !passage && !front && !bank && !actor.wallShift);
          const poses = footsteps.poses;
          figure = [poses[slot + soldierPose.x], poses[slot + soldierPose.y]];
          yaw = poses[slot + soldierPose.heading];
          gait += poses[slot + soldierPose.phase];
          effort = poses[slot + soldierPose.effort];
        }
        let pitch = marching && equipment ? wave * 0.022 : 0.02 + effort * (walking ? 0.014 : 0.033);
        let roll = 0;
        if (shot && !dagger) {
          const direction = Math.atan2(shot.target[0] - x, y - shot.target[1]);
          const fade = 1 - unitInterval(shot.age / .48);
          if (drawBow && !passage) yaw += Math.atan2(Math.sin(direction - yaw), Math.cos(direction - yaw)) * (elevated ? .40 : .92);
          pitch -= fade * fade * (equipment ? .085 : .19);
        }
        let base = this.heightAt === boardSurfaceHeight && !passage && !front ? elevation : this.heightAt(figure);
        let lift = equipment ? 0.18 + (marching ? Math.abs(wave) * 0.03 : 0)
          : 0.075 + effort * Math.abs(Math.sin(gait)) * (riding ? 0.045 : 0.018);
        if (!elevated && !passage && !equipment && soldier) {
          yaw += soldier.lateral * (loose ? 0.24 : 0.095);
          roll = Math.cos(gait) * effort * (riding ? 0.036 : 0.019);
        }
        if (elevated) {
          // The figure origin is just below its boots. The boots rest on the real deck.
          lift = 0.01 - 0.055 * modelScale;
          base = supportingHeight(figure) + crest;
          pitch = 0;
          if (deck) {
            const first = wallDeckPoint(figure, deck);
            const second = nextDeck && wallDeckPoint(figure, nextDeck);
            const onNext = second && distance(figure, second) < distance(figure, first);
            figure = onNext ? second : first;
            base = supportingHeight(figure) + (onNext ? nextDeck.height : deck.height);
            roll = Math.cos(gait) * effort * 0.019;
          } else if (path?.ladder && actor.visualClimb !== undefined) {
            const step = ladderFooting(path, actor.visualClimb, index, count, this.heightAt, {
              groundOffsets: actor.groundRanks?.offsets,
              contested: engaged,
              repelled: marker.climbingRepelled,
              tangentLimit: actor.post?.tangentLimit,
            });
            isClimbing = step.phase === 'climbing' || step.phase === 'descending';
            const clamp = step.phase === 'waiting' ? ladderApproach : step.phase === 'landed' ? ladderLanding : undefined;
            const approach = ladderBatch?.approach;
            const joining = ladderBatch?.joining ?? 1;
            const start = index * 16;
            const spot: Point = step.phase === 'waiting' && approach && joining < 1
              ? [approach[start + 12] + (step.point[0] - approach[start + 12]) * joining,
                -approach[start + 14] + (step.point[1] + approach[start + 14]) * joining]
              : step.point;
            figure = clamp?.(spot, clearance) ?? spot;
            base = this.heightAt(figure) + step.height;
            yaw = step.yaw;
            if (!isClimbing && strideDelta && index < (actor.visibleCount ?? 0)) {
              effort = unitInterval(Math.hypot(figure[0] - matrices[start + 12], figure[1] + matrices[start + 14]) / (strideDelta * 2.5));
              gait += actor.phase;
            }
            if (isClimbing) {
              pitch = marker.climbingRepelled ? -0.08 : (engaged ? 0.30 : 0.20) + (moving ? wave * 0.037 : 0);
              roll = moving ? wave * (engaged ? 0.14 : 0.060) : 0;
              lift += 0.022;
            }
          } else if (path && actor.visualClimb !== undefined) {
            const step = climbFooting(path, actor.visualClimb, index, this.heightAt);
            figure = step.point;
            base = this.heightAt(figure) + step.height;
            if (marker.climbingDirection === 'down') yaw += Math.PI;
          } else if (marker.climbing) {
            pitch = climbsLadder(marker) ? 0.15 : 0;
          } else if (opponent && Math.abs(column - fightColumn) < 0.72) {
            // Fighters lean into the contest from the gallery, keeping their footing behind its edge.
            const strike = paused ? 0.38 : (Math.sin(actor.phase * 1.24 + index * 0.68) + 1) / 2;
            if (opponentCrest) yaw = Math.atan2(opponentCrest[0] - figure[0], figure[1] - opponentCrest[1]);
            pitch = strike * 0.31;
            roll = (strike - 0.5) * 0.18;
            lift += strike * 0.035;
          } else if (dagger) {
            pitch = 0.09 + (fighting ? wave * 0.055 : 0);
          }
        } else if (front && soldier) {
          const dx = figure[0] - x;
          const dy = figure[1] - y;
          const depth = Math.max(0, front.edge - (dx * front.x + dy * front.y));
          const across = dx * -front.y + dy * front.x;
          const frontage = front.blend * unitInterval((front.halfWidth + 0.5 - Math.abs(across)) / 0.62);
          const active = frontage * Math.sqrt(unitInterval(1 - depth / front.activeDepth));
          if (active > 0) {
            const cycle = Math.sin(rhythm * 0.58 + soldier.inward * 2.4);
            const strike = Math.max(0, cycle) ** 3;
            const recover = Math.max(0, -cycle) ** 2;
            const forward = active * (Math.max(0, front.shift) + strike * 0.23 - recover * 0.16 + soldier.inward * 0.09);
            const sidestep = active * (soldier.lateral * 0.18 + softStep * 0.09);
            figure = [figure[0] + front.x * forward - front.y * sidestep,
              figure[1] + front.y * forward + front.x * sidestep];
            const aim = Math.atan2(front.x, -front.y) + soldier.lateral * 0.33 + softStep * 0.16;
            yaw += Math.atan2(Math.sin(aim - yaw), Math.cos(aim - yaw)) * active;
            pitch += active * (0.10 + strike * 0.28 - recover * 0.13);
            roll += active * (softStep * 0.15 + soldier.lateral * strike * 0.22);
            lift += active * (strike * 0.08 + Math.abs(softStep) * 0.035);
            base = this.heightAt(figure);
          }
        } else if (dagger) {
          pitch += 0.09 + (fighting ? wave * 0.065 : 0);
          roll = fighting ? wave * 0.07 : 0;
        }
        if (lane && !elevated && !front) {
          figure = yieldFigure(figure, actor.point, lane, !!passage);
          base = this.heightAt(figure);
        }
        if (bank) {
          const { nx, ny, extent, fraction } = bank;
          const along = (figure[0] - x) * nx + (figure[1] - y) * ny;
          const shift = Math.max(0, fraction * (extent - along));
          figure = [figure[0] + nx * shift, figure[1] + ny * shift];
          base = this.heightAt(figure);
        }
        if (groundClamp) {
          figure = groundClamp(figure, clearance);
          base = this.heightAt(figure);
        }
        if (limbMotion && !isClimbing) {
          const amplitude = front ? effort * 0.34 : effort * (walking ? 0.78 : 1);
          const gaitIndex = (ladderBatch ? onGround : index) * 2;
          limbMotion[gaitIndex] = Math.sin(gait) * amplitude;
          limbMotion[gaitIndex + 1] = Math.cos(gait) * amplitude;
        }
        this.position.set(figure[0], lift + base, -figure[1]);
        Quaternion.RotationYawPitchRollToRef(yaw, pitch, roll, this.rotation);
        Matrix.ComposeToRef(this.scale, this.rotation, this.position, this.matrix);
        this.matrix.copyToArray(matrices, index * 16);
        if (ladderBatch) {
          if (isClimbing) this.matrix.copyToArray(ladderBatch.climbers, onLadder++ * 16);
          else this.matrix.copyToArray(ladderBatch.ground, onGround++ * 16);
        }
      }
      actor.visibleCount = count;
      if (ladderBatch) {
        model.setEnabled(onGround > 0);
        ladderBatch.mesh.setEnabled(onLadder > 0);
        ladderBatch.mesh.thinInstanceCount = onLadder;
        ladderBatch.mesh.thinInstanceBufferUpdated('matrix');
      }
      model.thinInstanceCount = ladderBatch ? onGround : count;
      model.thinInstanceBufferUpdated('matrix');
      if (limbMotion) model.thinInstanceBufferUpdated(infantryGaitAttribute);
      needsAnimation ||= !paused && !!footsteps?.active;
    }
    if (this.contacts) {
      for (const [actor, { ranks, count }] of formations) {
        if (actor.matrices && actor.model?.isEnabled() && !actor.marker.climbing) {
          const kind = figureKind(actor.marker);
          const base = mounted(kind) ? .65 : landUnitIsHeavyEngine(kind) ? .92 : .41;
          this.contacts.add(actor.matrices, count, ranks.scale * base);
        }
      }
      this.looseMounts.addContactShadows(this.contacts.add);
      this.contacts.finish();
    }
    return needsAnimation;
  }

  private displayWallShift(actor: Actor, shift: Point) {
    const point = offset(actor.point, shift[0], shift[1]);
    actor.displayPoint = point;
    actor.displayElevation = this.heightAt(point);
    actor.badge.position.set(point[0], actor.displayElevation, -point[1]);
  }
}
