import type { Point } from '@crownmere/simulation';
import type { BoardProps } from './board-types';
import { distance } from './geometry';

const dragThreshold = 8;
const doubleTapDelay = 330;
const doubleTapRadius = 32;
const doubleTapScale = 0.65;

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

interface BoardInputActions {
  cameraLocked(): boolean;
  dismissChoices(): void;
  pickMode(): BoardProps['pickMode'];
  tap(point: Point): void;
  canDoubleTapZoom(first: Point, second: Point): boolean;
  tacticalTapTarget(point: Point, mode: BoardProps['pickMode']): boolean;
  moveCamera(from: Point, to: Point, scale?: number): void;
  zoom(factor: number, anchor?: Point): void;
  resetCamera(): void;
  boxSelectionEnabled(): boolean;
  showBox(from?: Point, to?: Point): void;
  selectBox(start: Point, end: Point, moved: boolean): void;
  formationAt(point: Point): string | undefined;
  previewDeployment(point?: Point, formationId?: string): void;
  deployFormation(point: Point, formationId: string): void;
}

export class BoardInput {
  private canvasBounds = { left: 0, top: 0 };
  private drag?: PointerDrag;
  private pointers = new Map<number, Point>();
  private pinch: { middle: Point; gap: number } | undefined;
  private pinchFrame?: number;
  private pendingTouchTap?: { point: Point; time: number; timer: number };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly mode: BoardProps['mode'],
    private readonly actions: BoardInputActions,
  ) {}

  connect() {
    this.canvas.addEventListener('pointerdown', this.down);
    this.canvas.addEventListener('pointermove', this.move);
    this.canvas.addEventListener('pointerup', this.up);
    this.canvas.addEventListener('pointercancel', this.cancel);
    this.canvas.addEventListener('lostpointercapture', this.cancel);
    this.canvas.addEventListener('pointerleave', this.leave);
    this.canvas.addEventListener('wheel', this.wheel, { passive: false });
    this.canvas.addEventListener('keydown', this.key);
    window.addEventListener('blur', this.interruptGesture);
  }

  dispose() {
    this.canvas.removeEventListener('pointerdown', this.down);
    this.canvas.removeEventListener('pointermove', this.move);
    this.canvas.removeEventListener('pointerup', this.up);
    this.canvas.removeEventListener('pointercancel', this.cancel);
    this.canvas.removeEventListener('lostpointercapture', this.cancel);
    this.canvas.removeEventListener('pointerleave', this.leave);
    this.canvas.removeEventListener('wheel', this.wheel);
    this.canvas.removeEventListener('keydown', this.key);
    window.removeEventListener('blur', this.interruptGesture);
    this.clearGesture();
    this.takeTouchTap();
  }

  get active() {
    return this.pointers.size > 0 || this.pendingTouchTap !== undefined;
  }

  setCanvasBounds(bounds: { left: number; top: number }) {
    this.canvasBounds = bounds;
  }

  clearTouchTap() {
    this.takeTouchTap();
  }

  private relative(event: MouseEvent): Point {
    return [event.clientX - this.canvasBounds.left, event.clientY - this.canvasBounds.top];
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
    this.actions.moveCamera(previous.middle, now.middle, previous.gap / now.gap);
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
      this.actions.tap(point);
    }, doubleTapDelay) };
  }

  private down = (event: PointerEvent) => {
    if (event.button !== 0 || this.actions.cameraLocked()) return;
    this.actions.dismissChoices();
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
      this.actions.showBox();
      this.actions.previewDeployment();
      return;
    }
    const pending = this.takeTouchTap();
    if (this.mode === 'battle' && this.actions.boxSelectionEnabled()) {
      this.drag = { pointerId: event.pointerId, start: point, last: point, moved: false, box: true };
      return;
    }
    if (pending && event.pointerType === 'touch' && performance.now() - pending.time <= doubleTapDelay
      && distance(point, pending.point) <= doubleTapRadius
      && (this.mode !== 'battle' || this.actions.canDoubleTapZoom(pending.point, point))) {
      this.drag = { pointerId: event.pointerId, start: point, last: point, moved: false,
        firstTap: pending.point, quickZoom: 'waiting' };
      return;
    }
    if (pending) this.actions.tap(pending.point);
    const formation = this.actions.formationAt(point);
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
      this.actions.moveCamera(this.drag.start, this.drag.start, Math.exp(-delta * 0.008));
      return;
    }
    if (distance(this.drag.start, point) > dragThreshold) this.drag.moved = true;
    if (!this.drag.moved) return;
    if (this.drag.box) {
      this.actions.showBox(this.drag.start, point);
      return;
    }
    if (this.drag.formation) {
      this.actions.previewDeployment(point, this.drag.formation);
      return;
    }
    this.actions.moveCamera(this.drag.last, point);
    this.drag.last = point;
  };

  private up = (event: PointerEvent) => {
    if (!this.pointers.has(event.pointerId)) return;
    const point = this.relative(event);
    if (this.drag?.pointerId === event.pointerId) {
      const moved = this.drag.moved || distance(this.drag.start, point) > dragThreshold;
      if (this.drag.box) {
        this.actions.selectBox(this.drag.start, point, moved);
      } else if (!moved) {
        const mode = this.actions.pickMode();
        if (event.pointerType === 'touch' && !this.drag.quickZoom
          && ((mode !== 'direct' && mode !== 'siege') || !this.actions.tacticalTapTarget(point, mode))) this.queueTouchTap(point);
        else if (this.drag.firstTap && this.actions.canDoubleTapZoom(this.drag.firstTap, point)) this.actions.zoom(doubleTapScale, point);
        else this.actions.tap(point);
      } else if (this.drag.formation) {
        this.actions.deployFormation(point, this.drag.formation);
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

  clearGesture() {
    const captures = [...this.pointers.keys()];
    this.pointers.clear();
    const preview = this.drag?.formation && this.drag.moved;
    if (this.drag?.box) this.actions.showBox();
    this.drag = undefined;
    this.pinch = undefined;
    if (this.pinchFrame !== undefined) cancelAnimationFrame(this.pinchFrame);
    this.pinchFrame = undefined;
    for (const id of captures) if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    if (preview) {
      this.actions.previewDeployment();
    }
  }

  interruptGesture = () => {
    this.clearGesture();
    this.takeTouchTap();
    this.actions.dismissChoices();
  };

  private cancel = (event: PointerEvent) => {
    if (this.pointers.has(event.pointerId)) this.finishPointer(event.pointerId);
  };

  private leave = (event: PointerEvent) => {
    if (!this.canvas.hasPointerCapture(event.pointerId)) this.cancel(event);
  };

  private wheel = (event: WheelEvent) => {
    event.preventDefault();
    this.actions.dismissChoices();
    this.canvasBounds = this.canvas.getBoundingClientRect();
    this.actions.zoom(Math.exp(Math.max(-150, Math.min(150, event.deltaY)) * 0.0028), this.relative(event));
  };

  private key = (event: KeyboardEvent) => {
    if (this.actions.cameraLocked()) return;
    const delta = 40;
    const pan: Record<string, Point> = { ArrowLeft: [delta, 0], ArrowRight: [-delta, 0],
      ArrowUp: [0, delta], ArrowDown: [0, -delta] };
    if (pan[event.key]) this.actions.moveCamera([0, 0], pan[event.key]);
    else if (event.key === '+' || event.key === '=') this.actions.zoom(0.8);
    else if (event.key === '-') this.actions.zoom(1.25);
    else if (event.key === 'Home') this.actions.resetCamera();
    else if (event.key === 'Escape') this.actions.dismissChoices();
    else return;
    event.preventDefault();
  };
}
