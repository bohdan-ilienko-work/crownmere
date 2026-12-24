import { Camera } from '@babylonjs/core/Cameras/camera';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { Point } from '@crownmere/simulation';
import type { BoardProps } from './board-types';
import type { BoardBounds } from './geometry';

const tilt = 48 * Math.PI / 180;
export const BOARD_TILT_COS = Math.cos(tilt);
const cos = BOARD_TILT_COS;
export const BOARD_TILT_SIN = Math.sin(tilt);
const sin = BOARD_TILT_SIN;
const cameraDistance = 780;
const verticalModelClearance = 48;

export class BoardCamera {
  private readonly camera: FreeCamera;
  private width = 1;
  private height = 1;
  private viewWidth = 240;
  private viewCenter: Point = [360, 125];

  constructor(
    scene: Scene,
    private readonly mode: BoardProps['mode'],
    private readonly bounds: BoardBounds,
    private readonly groundHeight: (point: Point) => number,
    private readonly projectTerrain: boolean,
    private readonly onChange: (view: BoardBounds, pixelsPerStep: number) => void,
  ) {
    this.camera = new FreeCamera('Orthographic board camera', new Vector3(), scene);
    this.camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    scene.activeCamera = this.camera;
  }

  get center() { return this.viewCenter; }

  get worldWidth() { return this.viewWidth; }

  setView(center: Point, worldWidth: number) {
    this.viewCenter = center;
    this.viewWidth = worldWidth;
    this.applyCamera();
  }

  resize(width: number, height: number) {
    const fittedBefore = this.viewWidth >= this.maxWidth() * 0.98;
    this.width = width;
    this.height = height;
    this.viewWidth = fittedBefore ? this.maxWidth() : Math.min(this.maxWidth(), this.viewWidth);
    this.applyCamera();
  }

  clampWidth(width: number) {
    return Math.max(this.minWidth(), Math.min(this.maxWidth(), width));
  }

  aspect() {
    return this.width / this.height;
  }

  private minWidth() { return this.mode === 'battle' ? 12 : 96; }

  maxWidth(bounds = this.bounds) {
    const fitWidth = bounds.maxX - bounds.minX;
    const fitHeight = bounds.maxY - bounds.minY;
    return Math.max(fitWidth, fitHeight * this.aspect() * sin) * 1.08;
  }

  private applyCamera() {
    const halfWidth = this.viewWidth / 2;
    const halfHeight = halfWidth / this.aspect();
    const clampCenter = (value: number, min: number, max: number, halfSpan: number) => {
      // Allow the world edge to clear the controls during a campaign pan.
      const allowance = this.mode === 'battle' ? Math.min(halfSpan * 0.72, (max - min) * 0.42) :
        Math.min(halfSpan * 0.28, (max - min) * 0.5);
      return Math.max(min + allowance, Math.min(max - allowance, value));
    };
    this.viewCenter = [clampCenter(this.viewCenter[0], this.bounds.minX, this.bounds.maxX, halfWidth),
      clampCenter(this.viewCenter[1], this.bounds.minY, this.bounds.maxY, halfHeight / sin)];
    // Keep depth precision for nearby terrain layers even on 16-bit depth buffers.
    // Include the full visible ground span and the height of walls, roofs and terrain.
    const depthRadius = (halfHeight * cos + verticalModelClearance) / sin;
    this.camera.minZ = Math.max(1, cameraDistance - depthRadius);
    this.camera.maxZ = cameraDistance + depthRadius;
    this.camera.position.set(this.viewCenter[0], cameraDistance * sin, -this.viewCenter[1] - cameraDistance * cos);
    this.camera.setTarget(new Vector3(this.viewCenter[0], 0, -this.viewCenter[1]));
    this.camera.orthoLeft = -halfWidth;
    this.camera.orthoRight = halfWidth;
    this.camera.orthoTop = halfHeight;
    this.camera.orthoBottom = -halfHeight;
    const groundHalfDepth = halfHeight / sin;
    this.onChange({
      minX: this.viewCenter[0] - halfWidth, maxX: this.viewCenter[0] + halfWidth,
      minY: this.viewCenter[1] - groundHalfDepth - 1, maxY: this.viewCenter[1] + groundHalfDepth + 6,
    }, this.width / this.viewWidth);
  }

  pixelAt(point: Point, elevation = 0): Point {
    const scale = this.width / this.viewWidth;
    return [this.width / 2 + (point[0] - this.viewCenter[0]) * scale,
      this.height / 2 + ((point[1] - this.viewCenter[1]) * sin - elevation * cos) * scale];
  }

  worldAt(point: Point, onGround = false): Point {
    const scale = this.viewWidth / this.width;
    const x = this.viewCenter[0] + (point[0] - this.width / 2) * scale;
    const planeY = this.viewCenter[1] + (point[1] - this.height / 2) * scale / sin;
    let y = planeY;
    if (onGround && this.projectTerrain) {
      for (let pass = 0; pass < 7; pass++) {
        const next = planeY + this.groundHeight([x, y]) * cos / sin;
        if (Math.abs(next - y) < 0.002) return [x, next];
        y = next;
      }
    }
    return [x, y];
  }

  move(from: Point, to: Point, scale = 1) {
    const a = this.worldAt(from);
    this.viewWidth = Math.max(this.minWidth(), Math.min(this.maxWidth(), this.viewWidth * scale));
    const b = this.worldAt(to);
    this.viewCenter = [this.viewCenter[0] + a[0] - b[0], this.viewCenter[1] + a[1] - b[1]];
    this.applyCamera();
  }
}
