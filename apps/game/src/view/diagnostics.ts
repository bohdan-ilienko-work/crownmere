export type RenderProfile = 'basic' | 'high';

export const RENDER_PROFILES = {
  basic: { fps: 30, scale: 0.85, p95: 35 },
  high: { fps: 60, scale: 1, p95: 18 },
} as const;

export interface RenderMetrics {
  frames: number;
  fps: number;
  p50: number;
  p95: number;
  pauses: number;
  renderCpuP95: number;
  matrixCpuP95: number;
  gpuP95: number | null;
  drawCalls: number;
  width: number;
  height: number;
  scale: number;
  firstFrameMs: number | null;
  inputMs: number | null;
}

interface FrameSample {
  time: number;
  renderCpu: number;
  matrixCpu: number;
  gpuMs: number | null;
  drawCalls: number;
  width: number;
  height: number;
}

export function percentile(samples: readonly number[], fraction: number): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1))];
}

export class RenderMeter {
  private intervals: number[] = [];
  private render: number[] = [];
  private matrix: number[] = [];
  private gpu: number[] = [];
  private elapsed = 0;
  private lastFrame: number | null = null;
  private firstFrameMs: number | null = null;
  private pendingInput: number | null = null;
  private inputMs: number | null = null;
  private frames = 0;
  private pauses = 0;
  private overBudget = 0;
  private spareSince: number | null = null;
  private scaleIndex = 0;
  private scales: readonly number[];

  constructor(private profile: RenderProfile, private adaptive: boolean, private readonly loadStarted: number) {
    this.scales = this.profileScales(profile);
  }

  get scale() { return this.scales[this.scaleIndex]; }

  configure(profile: RenderProfile, adaptive: boolean) {
    if (profile === this.profile && adaptive === this.adaptive) return;
    this.profile = profile;
    this.adaptive = adaptive;
    this.scales = this.profileScales(profile);
    this.reset(true);
  }

  reset(resetScale = false) {
    this.frames = 0;
    this.pauses = 0;
    this.overBudget = 0;
    this.spareSince = null;
    this.pendingInput = null;
    this.inputMs = null;
    if (resetScale) this.scaleIndex = 0;
    this.clearWindow();
  }

  firstFrame(time: number) {
    if (this.firstFrameMs === null) this.firstFrameMs = time - this.loadStarted;
  }

  markInput(time: number) { this.pendingInput = time; }
  interrupt() { this.clearWindow(); }

  add(frame: FrameSample): RenderMetrics | null {
    if (this.pendingInput !== null) {
      this.inputMs = frame.time - this.pendingInput;
      this.pendingInput = null;
    }
    this.frames += 1;
    if (this.lastFrame !== null) {
      const interval = frame.time - this.lastFrame;
      this.intervals.push(interval);
      this.elapsed += interval;
      if (interval > 100) this.pauses += 1;
    }
    this.lastFrame = frame.time;
    this.render.push(frame.renderCpu);
    this.matrix.push(frame.matrixCpu);
    if (frame.gpuMs !== null) this.gpu.push(frame.gpuMs);
    if (this.elapsed < 2000) return null;
    const p95 = percentile(this.intervals, 0.95);
    const result = {
      frames: this.frames, fps: this.intervals.length * 1000 / this.elapsed,
      p50: percentile(this.intervals, 0.5), p95, pauses: this.pauses,
      renderCpuP95: percentile(this.render, 0.95), matrixCpuP95: percentile(this.matrix, 0.95),
      gpuP95: this.gpu.length ? percentile(this.gpu, 0.95) : null, drawCalls: frame.drawCalls,
      width: frame.width, height: frame.height, scale: this.scale,
      firstFrameMs: this.firstFrameMs, inputMs: this.inputMs,
    };
    if (this.adaptive) this.adapt(frame.time, p95, result.renderCpuP95 + result.matrixCpuP95, result.gpuP95);
    this.clearWindow(frame.time);
    return result;
  }

  private profileScales(profile: RenderProfile): readonly number[] {
    return profile === 'high' ? [1, 0.85, 0.75, 0.65] : [0.85, 0.75, 0.65];
  }

  private clearWindow(lastFrame: number | null = null) {
    this.intervals = [];
    this.render = [];
    this.matrix = [];
    this.gpu = [];
    this.elapsed = 0;
    this.lastFrame = lastFrame;
  }

  private adapt(time: number, p95: number, cpuP95: number, gpuP95: number | null) {
    const profile = RENDER_PROFILES[this.profile];
    const frameBudget = 1000 / profile.fps;
    if (p95 > profile.p95) {
      this.spareSince = null;
      if (++this.overBudget >= 3 && this.scaleIndex < this.scales.length - 1) {
        this.scaleIndex += 1;
        this.overBudget = 0;
      }
      return;
    }
    this.overBudget = 0;
    if (Math.max(cpuP95, gpuP95 ?? 0) > frameBudget * 0.7) {
      this.spareSince = null;
      return;
    }
    this.spareSince ??= time;
    if (this.scaleIndex > 0 && time - this.spareSince >= 15_000) {
      this.scaleIndex -= 1;
      this.spareSince = null;
    }
  }
}
