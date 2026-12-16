import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Camera } from '@babylonjs/core/Cameras/camera';
import { Engine } from '@babylonjs/core/Engines/engine';
import { Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Scene } from '@babylonjs/core/scene';
import { atlas, type Point } from '@crownmere/simulation';
import { Actors, markerPoint, type BoardMarker } from './actors';
import { boardMaterial, distance, isWithin, type BoardBounds } from './geometry';
import { drawTerrain, WORLD_BOUNDS } from './terrain';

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
  paused?: boolean;
  cameraKey?: string | number;
  overview?: boolean;
  showZoomControls?: boolean;
  onSelect: (selection: BoardSelection) => void;
}

const tilt = 48 * Math.PI / 180;
const cos = Math.cos(tilt);
const sin = Math.sin(tilt);
const customBackground = new Color4(0.085, 0.149, 0.133, 1);
const dragThreshold = 8;

class BoardView {
  private engine: Engine;
  private scene: Scene;
  private camera: FreeCamera;
  private actors: Actors;
  private gates: ReturnType<typeof drawTerrain>;
  private height = 1;
  private width = 1;
  private worldWidth = 240;
  private center: Point = [360, 125];
  private focus: Point | undefined;
  private overview = false;
  private markers: readonly BoardMarker[] = [];
  private drag: { pointerId: number; start: Point; last: Point; moved: boolean } | undefined;
  private pointers = new Map<number, Point>();
  private pinch: { middle: Point; gap: number } | undefined;
  private hadMultiplePointers = false;
  private dirty = true;
  private animating = false;
  private paused = false;
  private canvasBounds = { left: 0, top: 0 };
  private readonly resize: ResizeObserver;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly mode: BoardProps['mode'],
    private readonly bounds: BoardBounds,
    private readonly labels: Map<string, HTMLSpanElement>,
    private readonly select: (selection: BoardSelection) => void,
    reportError: (message: string | null) => void,
  ) {
    this.engine = new Engine(canvas, true, { stencil: false, powerPreference: 'high-performance' });
    if (this.engine.version !== 2) {
      this.engine.dispose();
      throw new Error('WebGL 2');
    }
    this.engine.setHardwareScalingLevel(1 / Math.min(1.5, window.devicePixelRatio || 1));
    this.scene = new Scene(this.engine);
    this.scene.clearColor = customBackground;
    this.scene.skipPointerMovePicking = true;
    this.scene.detachControl();
    this.camera = new FreeCamera('Orthographic board camera', new Vector3(), this.scene);
    this.camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    this.camera.minZ = 1;
    this.camera.maxZ = 1500;
    this.scene.activeCamera = this.camera;
    const material = boardMaterial(this.scene);
    this.actors = new Actors(this.scene, material);
    this.gates = drawTerrain(this.scene, material, bounds, mode === 'campaign');

    this.resize = new ResizeObserver(this.onResize);
    this.resize.observe(canvas);
    this.onResize();
    this.reset();

    this.engine.onContextLostObservable.add(() => reportError('Графический контекст потерян. Ожидаем восстановления…'));
    this.engine.onContextRestoredObservable.add(() => {
      reportError(null);
      this.dirty = true;
    });
    this.engine.runRenderLoop(() => {
      if (!this.dirty && !this.animating) return;
      this.dirty = false;
      this.animating = this.actors.frame(Math.min(this.engine.getDeltaTime() / 1000, 0.05), this.paused);
      this.scene.render();
      // Some WebGL drivers compile a newly introduced material asynchronously.
      this.dirty ||= !this.scene.isReady();
      this.projectLabels();
    });
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.cancel);
    canvas.addEventListener('lostpointercapture', this.cancel);
    canvas.addEventListener('wheel', this.wheel, { passive: false });
    canvas.addEventListener('keydown', this.key);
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
    this.engine.stopRenderLoop();
    this.scene.dispose();
    this.engine.dispose();
  }

  setData(markers: readonly BoardMarker[], route: readonly Point[] | undefined, paused: boolean) {
    if (paused && !this.paused) this.clearGesture();
    this.markers = markers;
    this.paused = paused;
    this.actors.setMarkers(markers);
    this.actors.setRoute(route, this.mode === 'campaign');
    const activeGates = markers.filter((marker) => marker.kind === 'gate' && marker.strength !== undefined);
    for (const gate of this.gates) {
      const marker = activeGates.find(({ point }) => distance(point, gate.point) < 0.25);
      const open = marker?.strength === 0;
      gate.closed.setEnabled(!open);
      gate.opened.setEnabled(open);
    }
    this.dirty = true;
  }

  reset(center?: Point, overview = false) {
    this.focus = center;
    this.overview = overview;
    this.center = overview || this.mode === 'battle' ? [
      (this.bounds.minX + this.bounds.maxX) / 2, (this.bounds.minY + this.bounds.maxY) / 2,
    ] : center ?? [360, 125];
    this.worldWidth = overview || this.mode === 'battle' ? this.maxWidth() : Math.max(212, Math.min(315, 171 * this.aspect()));
    this.applyCamera();
  }

  zoom(factor: number, anchor: Point = [this.width / 2, this.height / 2]) {
    const worldAnchor = this.worldAt(anchor);
    const minWidth = this.mode === 'battle' ? 45 : 96;
    this.worldWidth = Math.max(minWidth, Math.min(this.maxWidth(), this.worldWidth * factor));
    const updated = this.worldAt(anchor);
    this.center = [this.center[0] + worldAnchor[0] - updated[0], this.center[1] + worldAnchor[1] - updated[1]];
    this.applyCamera();
  }

  private onResize = () => {
    const rect = this.canvas.getBoundingClientRect();
    const fittedBefore = this.worldWidth >= this.maxWidth() * 0.98;
    this.canvasBounds = rect;
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.engine.resize();
    this.worldWidth = fittedBefore ? this.maxWidth() : Math.min(this.maxWidth(), this.worldWidth);
    this.applyCamera();
  };

  private aspect() {
    return this.width / this.height;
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
      const allowance = Math.min(halfSpan, (max - min) * 0.5);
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
    const placed: { point: Point; width: number }[] = [];
    const sorted = [...this.markers].sort((a, b) => {
      const priority = (marker: BoardMarker) => Number(!!marker.selected) * 4 + (marker.kind === 'city' ? 1 : 2);
      return priority(b) - priority(a);
    });
    for (const marker of sorted) {
      const label = this.labels.get(marker.id);
      if (!label) continue;
      const point = this.labelPosition(marker);
      const province = marker.kind === 'city' ? atlas.provinces.find(({ id }) => id === marker.id) : undefined;
      const local = this.worldWidth < 430 || province?.type === 'capital' || !province;
      const width = label.offsetWidth;
      const overlaps = placed.some(({ point: other, width: otherWidth }) =>
        Math.abs(point[0] - other[0]) < (width + otherWidth) / 2 + 5 && Math.abs(point[1] - other[1]) < 22);
      const onBoard = point[0] > width / 2 && point[0] < this.width - width / 2 && point[1] > 4 && point[1] < this.height - 18;
      const visible = onBoard && (local || marker.selected) && (!overlaps || marker.selected);
      label.style.visibility = visible ? 'visible' : 'hidden';
      if (!visible) continue;
      label.style.transform = `translate(${Math.round(point[0] - width / 2)}px, ${Math.round(point[1])}px)`;
      placed.push({ point, width });
    }
  }

  private pick(pixel: Point) {
    const point = this.worldAt(pixel);
    if (!isWithin(point, this.bounds)) return;
    let score = Number.POSITIVE_INFINITY;
    let selected: BoardMarker | undefined;
    const scale = this.width / this.worldWidth;
    for (const marker of this.markers) {
      if (marker.kind === 'unit' && marker.strength === 0) continue;
      const base = this.pixelAt(markerPoint(marker), marker.kind === 'unit' ? 0.9 : 0.3);
      const label = this.labels.get(marker.id);
      const labelPoint = this.labelPosition(marker);
      const clickedLabel = label?.style.visibility === 'visible' &&
        Math.abs(labelPoint[0] - pixel[0]) <= label.offsetWidth / 2 && pixel[1] >= labelPoint[1] && pixel[1] <= labelPoint[1] + label.offsetHeight;
      const markerRadius = marker.kind === 'unit' ? 3.7 * scale : marker.kind === 'city' ? 2 * scale : 3.0 * scale;
      const radius = Math.max(14, markerRadius + 3);
      const fromBase = distance(base, pixel);
      const fromFlag = marker.kind === 'army' ? distance(this.pixelAt(markerPoint(marker), 4.8), pixel) : fromBase;
      const markerScore = clickedLabel ? -1 : Math.min(fromBase, fromFlag) / radius;
      if (markerScore >= score || markerScore > 1) continue;
      score = markerScore;
      selected = marker;
    }
    this.select(selected ? { point: selected.point, markerId: selected.id } : { point });
  }

  private moveCamera(from: Point, to: Point) {
    const a = this.worldAt(from);
    const b = this.worldAt(to);
    this.center = [this.center[0] + a[0] - b[0], this.center[1] + a[1] - b[1]];
    this.applyCamera();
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
    this.drag = { pointerId: event.pointerId, start: point, last: point, moved: false };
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
    if (!this.drag.moved) return;
    this.moveCamera(this.drag.last, point);
    this.drag.last = point;
  };

  private up = (event: PointerEvent) => {
    const point = this.relative(event);
    if (!this.hadMultiplePointers && this.drag?.pointerId === event.pointerId &&
        !this.drag.moved && distance(this.drag.start, point) <= dragThreshold) this.pick(point);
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

export function Board({ mode, center, bounds = WORLD_BOUNDS, markers, route, paused = false, cameraKey,
  overview = false, showZoomControls = false, onSelect }: BoardProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<BoardView>(null);
  const labelNodes = useRef(new Map<string, HTMLSpanElement>());
  const onSelectRef = useRef(onSelect);
  const [message, setMessage] = useState<string | null>(null);
  const { minX, minY, maxX, maxY } = bounds;
  const [centerX, centerY] = center ?? [];

  useLayoutEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);

  useLayoutEffect(() => {
    if (!canvas.current) return;
    setMessage(null);
    try {
      view.current = new BoardView(canvas.current, mode, { minX, minY, maxX, maxY }, labelNodes.current,
        (selection) => onSelectRef.current(selection), setMessage);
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
    view.current?.reset(centerX === undefined || centerY === undefined ? undefined : [centerX, centerY], overview);
  }, [mode, minX, minY, maxX, maxY, centerX, centerY, cameraKey, overview]);

  useLayoutEffect(() => { view.current?.setData(markers, route, paused); }, [mode, minX, minY, maxX, maxY, markers, route, paused]);

  return (
    <div style={{ ...fill, overflow: 'hidden', background: '#1d332b' }}>
      <canvas ref={canvas} tabIndex={0} style={{ ...fill, display: 'block', touchAction: 'none', cursor: 'crosshair' }}
        aria-label={mode === 'campaign' ? 'Карта плёса. Стрелки перемещают камеру, плюс и минус меняют масштаб.' :
          'Поле боя. Стрелки перемещают камеру, плюс и минус меняют масштаб.'} />
      <div style={labelsStyle} aria-hidden="true">
        {markers.filter((marker) => marker.label && marker.kind !== 'unit').map((marker) => (
          <span key={marker.id} style={markerStyle(marker)} ref={(element) => {
            if (element) labelNodes.current.set(marker.id, element);
            else labelNodes.current.delete(marker.id);
          }}>
            <span style={{ display: 'inline-block', width: 5, height: 5, background: marker.color, transform: 'rotate(45deg)' }} />
            {marker.label}
          </span>
        ))}
      </div>
      {showZoomControls && !message && <div style={{ position: 'absolute', top: '50%', right: 12,
        transform: 'translateY(-50%)', display: 'grid', gap: 4 }}>
        <button type="button" style={zoomButton} aria-label="Приблизить" onClick={() => view.current?.zoom(0.8)}>+</button>
        <button type="button" style={zoomButton} aria-label="Отдалить" onClick={() => view.current?.zoom(1.25)}>−</button>
      </div>}
      {message && <div role="status" style={{ ...fill, display: 'grid', placeContent: 'center', padding: 32,
        color: '#f5deb0', textAlign: 'center', background: '#1d332b' }}>{message}</div>}
    </div>
  );
}
