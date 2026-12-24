import type { Point } from '@crownmere/simulation';

const trailSize = 96;
const trailInterval = 0.2;
const sampleInterval = 0.16;
const maxSamples = 96;
const poseSize = 5;

export const soldierPose = { x: 0, y: 1, heading: 2, phase: 3, effort: 4 } as const;

export function turnBetween(from: number, to: number) {
  const turn = to - from;
  return Math.atan2(Math.sin(turn), Math.cos(turn));
}

export class FormationMotion {
  // The trace is indexed by distance so a slow column still uses the same corner as its lead rank.
  private readonly trace = new Float64Array(trailSize * 3);
  private readonly samples = new Float64Array(maxSamples * 3);
  private readonly sampledAt = new Uint32Array(maxSamples);
  private readonly placed: Uint8Array;
  readonly poses: Float64Array;
  private frame = 0;
  private end = 0;
  private size = 0;
  private traveled = 0;
  private point: Point = [0, 0];
  private heading = 0;
  private forward = 0;
  private speed = 0;
  private turn = 0;
  active = false;

  constructor(capacity: number) {
    this.placed = new Uint8Array(capacity);
    this.poses = new Float64Array(capacity * poseSize);
  }

  reset() {
    if (!this.size) return;
    this.clearTrail();
    this.active = false;
    this.placed.fill(0);
  }

  clearTrail() {
    this.size = 0;
    this.traveled = 0;
    this.speed = 0;
    this.forward = 0;
    this.turn = 0;
  }

  advance(point: Point, heading: number, delta: number) {
    this.frame += 1;
    this.active = false;
    this.heading = heading;
    if (!this.size) {
      this.end = 0;
      this.size = 1;
      this.trace.set([point[0], point[1], 0], 0);
    } else if (delta > 0) {
      const dx = point[0] - this.point[0];
      const dy = point[1] - this.point[1];
      const length = Math.hypot(dx, dy);
      this.traveled += length;
      const response = 1 - Math.exp(-delta * 9);
      this.speed += (length / delta - this.speed) * response;
      if (length > 0.0001) {
        const alignment = (dx * Math.sin(heading) - dy * Math.cos(heading)) / length;
        this.forward += (alignment - this.forward) * response;
      }
      if (this.traveled - this.trace[this.end * 3 + 2] >= trailInterval) {
        this.end = (this.end + 1) % trailSize;
        this.size = Math.min(trailSize, this.size + 1);
        this.trace.set([point[0], point[1], this.traveled], this.end * 3);
      }
    }
    this.point = point;
    if (delta > 0) {
      const recentTurn = this.traveled > 0.7 ? turnBetween(this.samples[this.sample(0.7) + 2], heading) : 0;
      this.turn += (recentTurn - this.turn) * (1 - Math.exp(-delta * 9));
    }
  }

  seed(index: number, x: number, y: number, heading: number) {
    const slot = index * poseSize;
    this.placed[index] = 1;
    this.poses[slot] = x;
    this.poses[slot + 1] = y;
    this.poses[slot + 2] = heading;
    this.poses[slot + 3] = 0;
    this.poses[slot + 4] = 0;
    return slot;
  }

  private sample(depth: number) {
    const bucket = Math.min(maxSamples - 1, Math.max(1, Math.round(depth / sampleInterval)));
    const slot = bucket * 3;
    if (this.sampledAt[bucket] === this.frame) return slot;
    this.sampledAt[bucket] = this.frame;
    const along = this.traveled - bucket * sampleInterval;
    const oldest = (this.end - this.size + 1 + trailSize) % trailSize;
    const at = (index: number) => ((oldest + index) % trailSize) * 3;
    let low = 0;
    let high = this.size;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.trace[at(middle) + 2] < along) low = middle + 1;
      else high = middle;
    }
    const start = at(Math.max(0, low - 1));
    const end = at(low);
    const [currentX, currentY] = this.point;
    const from = this.trace[start + 2];
    const to = low === this.size ? this.traveled : this.trace[end + 2];
    const fraction = Math.min(1, Math.max(0, (along - from) / Math.max(0.001, to - from)));
    const x = this.trace[start] + ((low === this.size ? currentX : this.trace[end]) - this.trace[start]) * fraction;
    const y = this.trace[start + 1] + ((low === this.size ? currentY : this.trace[end + 1]) - this.trace[start + 1]) * fraction;
    // A longer chord rounds off steering jitter between simulation ticks.
    const before = at(Math.max(0, low - 3));
    const ahead = at(low + 2);
    const dx = (low + 2 >= this.size ? currentX : this.trace[ahead]) - this.trace[before];
    const dy = (low + 2 >= this.size ? currentY : this.trace[ahead + 1]) - this.trace[before + 1];
    this.samples[slot] = x;
    this.samples[slot + 1] = y;
    this.samples[slot + 2] = dx * dx + dy * dy > 0.0001 ? Math.atan2(dx, -dy) : this.heading;
    return slot;
  }

  place(index: number, x: number, y: number, yaw: number, column: number, row: number, delta: number,
    mounted: boolean, walking: boolean, scale: number, cadence: number, passage: number, bend: boolean) {
    const slot = index * poseSize;
    const pose = this.poses;
    if (!this.placed[index]) return this.seed(index, x, y, yaw);
    if (!delta) return slot;
    // Soldiers in the outside file cover a longer arc, so their turn starts
    // later. Small persistent differences also stagger soldiers in the same file.
    const delay = 0.2 + (cadence - 0.88) * 1.7 + Math.max(0, -column * Math.max(-1, Math.min(1, this.turn * 2))) * 0.3;
    const lookBack = Math.max(0, row) + delay;
    const guide = bend && this.size > 2
      ? Math.min(1, this.speed * 1.4) * Math.max(0, this.forward) * Math.max(0, Math.min(1, (this.traveled - lookBack) / 0.5))
      : 0;
    if (guide > 0.02) {
      const sample = this.sample(lookBack);
      const tangent = this.samples[sample + 2];
      const turn = turnBetween(yaw, tangent);
      // Outside files on a wide line wheel gradually. Turning every file fully at
      // a tight corner would make the inner files cross the ranks behind them.
      const localYaw = yaw + turn / (1 + Math.abs(column) * 0.33);
      const forward = sample / 3 * sampleInterval - row;
      const targetX = this.samples[sample] + column * Math.cos(localYaw) + forward * Math.sin(localYaw);
      const targetY = this.samples[sample + 1] + column * Math.sin(localYaw) - forward * Math.cos(localYaw);
      const dx = targetX - x, dy = targetY - y;
      const amount = guide * Math.min(1, 2.2 / Math.max(0.001, Math.hypot(dx, dy)));
      x += dx * amount;
      y += dy * amount;
      yaw += turn * guide;
    }
    const dx = x - pose[slot];
    const dy = y - pose[slot + 1];
    const distance = Math.hypot(dx, dy);
    const maxSpeed = mounted ? 6.8 : 4.2;
    const stride = delta * Math.min(maxSpeed + this.speed * 0.3, maxSpeed * 1.75);
    const response = distance * (1 - Math.exp(-delta * cadence * 15));
    const limit = stride + passage * passage * Math.max(0, distance - 0.2 - stride);
    const moved = distance < 0.005 ? distance : Math.min(limit, response);
    const amount = distance ? moved / distance : 0;
    pose[slot] += dx * amount;
    pose[slot + 1] += dy * amount;
    if (moved > 0.002) {
      const stepHeading = Math.atan2(dx, -dy);
      const towardStep = turnBetween(yaw, stepHeading);
      yaw += Math.max(-0.77, Math.min(0.77, towardStep)) * 0.52 * Math.min(1, moved / (delta * 0.75));
    }
    const turn = turnBetween(pose[slot + 2], yaw);
    const yawStep = Math.abs(turn) < 0.008 ? turn : Math.max(-delta * 5, Math.min(delta * 5, turn * Math.min(1, delta * cadence * 13)));
    pose[slot + 2] += yawStep;
    const effort = Math.min(1, moved / (delta * (walking ? 1.6 : 2.7)));
    pose[slot + 4] += (effort - pose[slot + 4]) * Math.min(1, delta * 16);
    if (pose[slot + 4] < 0.008) pose[slot + 4] = 0;
    pose[slot + 3] = (pose[slot + 3] + moved * (walking ? 5.2 : 4.6) / Math.max(scale, 0.55) * cadence) % (2 * Math.PI);
    this.active ||= distance - moved > 0.006 || Math.abs(turn - yawStep) > 0.01 || pose[slot + 4] > 0;
    return slot;
  }
}
