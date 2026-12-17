import type { Point } from "@crownmere/simulation";

export interface FogArea {
  point: Point;
  range: number;
}

const textureSize = 256;
const fogEdgeWidth = 12;
let mist: CanvasPattern | null = null;

function cloudTexture(context: CanvasRenderingContext2D) {
  const tile = document.createElement("canvas");
  tile.width = tile.height = textureSize;
  const painter = tile.getContext("2d");
  if (!painter) return null;
  const image = painter.createImageData(textureSize, textureSize);
  let seed = 193723;
  const layers = [[4, 6, 0.52], [9, 14, 0.27], [19, 27, 0.14], [39, 53, 0.07]].map(([columns, rows, weight]) => ({
    columns, rows, weight,
    samples: Float32Array.from({ length: columns * rows }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }),
  }));
  const smooth = (fraction: number) => fraction * fraction * (3 - 2 * fraction);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  for (let y = 0; y < textureSize; y++) {
    for (let x = 0; x < textureSize; x++) {
      let density = 0;
      for (const { columns, rows, samples, weight } of layers) {
        const gridX = x * columns / textureSize;
        const gridY = y * rows / textureSize;
        const i = Math.floor(gridX), j = Math.floor(gridY);
        const right = (i + 1) % columns, bottom = (j + 1) % rows;
        const u = smooth(gridX - i), v = smooth(gridY - j);
        const topValue = lerp(samples[j * columns + i], samples[j * columns + right], u);
        const bottomValue = lerp(samples[bottom * columns + i], samples[bottom * columns + right], u);
        density += lerp(topValue, bottomValue, v) * weight;
      }
      const cloud = Math.max(0, Math.min(1, (density - 0.23) / 0.55));
      const index = (y * textureSize + x) * 4;
      image.data[index] = 123 + cloud * 82;
      image.data[index + 1] = 146 + cloud * 76;
      image.data[index + 2] = 155 + cloud * 76;
      image.data[index + 3] = 162 + Math.pow(cloud, 1.2) * 78;
    }
  }
  painter.putImageData(image, 0, 0);
  return context.createPattern(tile, "repeat");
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
  mist ??= cloudTexture(context);
  const [originX, originY] = projection([0, 0]);
  mist?.setTransform(new DOMMatrix([
    horizontalScale * 450 / textureSize, 0, 0, verticalScale * 390 / textureSize, originX, originY,
  ]));
  context.fillStyle = mist ?? "rgba(166, 185, 193, .77)";
  context.fillRect(0, 0, width, height);
  context.globalCompositeOperation = "destination-out";
  for (const { point, range } of areas) {
    if (range <= 0) continue;
    const [x, y] = projection(point);
    // Keep the entire sight radius clear. The fog transition starts outside it.
    const outerRange = range + fogEdgeWidth;
    const radiusX = outerRange * horizontalScale;
    const radiusY = outerRange * verticalScale;
    if (radiusX <= 0 || radiusY <= 0 || x + radiusX < 0 || x - radiusX > width
      || y + radiusY < 0 || y - radiusY > height) continue;
    context.save();
    context.translate(x, y);
    context.scale(radiusX, radiusY);
    const edge = context.createRadialGradient(0, 0, range / outerRange, 0, 0, 1);
    edge.addColorStop(0, "black");
    edge.addColorStop(0.32, "rgba(0, 0, 0, .82)");
    edge.addColorStop(0.75, "rgba(0, 0, 0, .19)");
    edge.addColorStop(1, "transparent");
    context.fillStyle = edge;
    context.fillRect(-1, -1, 2, 2);
    context.restore();
  }
}
