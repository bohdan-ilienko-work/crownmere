import type { Point } from "@crownmere/simulation";

export interface FogArea {
  point: Point;
  range: number;
}

export function paintFog(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  areas: readonly FogArea[],
  projection: (point: Point) => Point,
  horizontalScale: number,
  verticalScale: number,
) {
  const { canvas } = context;
  const resolution = Math.min(1, 960 / width);
  const pixelsX = Math.max(1, Math.round(width * resolution));
  const pixelsY = Math.max(1, Math.round(height * resolution));
  if (canvas.width !== pixelsX || canvas.height !== pixelsY) {
    canvas.width = pixelsX;
    canvas.height = pixelsY;
  }
  context.setTransform(pixelsX / width, 0, 0, pixelsY / height, 0, 0);
  context.globalCompositeOperation = "source-over";
  context.clearRect(0, 0, width, height);
  context.fillStyle = "rgba(12, 27, 38, .48)";
  context.fillRect(0, 0, width, height);
  context.globalCompositeOperation = "destination-out";
  for (const { point, range } of areas) {
    const [x, y] = projection(point);
    const radiusX = range * horizontalScale;
    const radiusY = range * verticalScale;
    if (radiusX <= 0 || radiusY <= 0 || x + radiusX < 0 || x - radiusX > width
      || y + radiusY < 0 || y - radiusY > height) continue;
    context.save();
    context.translate(x, y);
    context.scale(radiusX, radiusY);
    const edge = context.createRadialGradient(0, 0, 0.72, 0, 0, 1);
    edge.addColorStop(0, "black");
    edge.addColorStop(1, "transparent");
    context.fillStyle = edge;
    context.fillRect(-1, -1, 2, 2);
    context.restore();
  }
}
