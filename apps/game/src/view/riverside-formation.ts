import { atlas, crossings, landscape, tributaryWidth, type Point } from '@crownmere/simulation';

function segments(line: readonly Point[], halfWidth: number) {
  return line.slice(1).map(([x, y], i) => {
    const [ax, ay] = line[i];
    const dx = x - ax, dy = y - ay;
    return { ax, ay, dx, dy, square: dx * dx + dy * dy, halfWidth };
  }).filter(({ square }) => square > 0);
}
const banks = [
  ...atlas.water.tributaries.flatMap(river => segments(river.centerline, tributaryWidth * .5)),
  ...landscape.streams.flatMap(stream => segments(stream.centerline, stream.width * .5)),
];
const fords = crossings.filter(crossing => crossing.kind === 'ford');

// The simulation moves formation centres. Fit the outer ranks to the local
// bank, while preserving the file spacing along it and the far edge of the unit.
export function bankFit(x: number, y: number, width: number, depth: number, cos: number, sin: number) {
  const reach = Math.hypot(width, depth) + .18;
  let fit: { nx: number; ny: number; extent: number; fraction: number } | undefined;
  for (const { ax, ay, dx, dy, square, halfWidth } of banks) {
    const extent = halfWidth + reach;
    const px = x - ax, py = y - ay;
    if (px < Math.min(0, dx) - extent || px > Math.max(0, dx) + extent
      || py < Math.min(0, dy) - extent || py > Math.max(0, dy) + extent) continue;
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / square));
    const u = px - t * dx, v = py - t * dy;
    const distance = Math.hypot(u, v);
    if (distance > extent || distance < halfWidth - .05) continue;
    const nx = u / distance, ny = v / distance;
    const span = Math.abs(nx * cos + ny * sin) * width + Math.abs(ny * cos - nx * sin) * depth + .12;
    const overlap = span - Math.max(0, distance - halfWidth);
    if (overlap <= 0 || (fit && fit.fraction * fit.extent * 2 >= overlap)) continue;
    fit = { nx, ny, extent: span, fraction: overlap / (2 * span) };
  }
  if (fit && fords.some(({ center, width }) => Math.hypot(x - center[0], y - center[1]) < width * .5 + 2.5)) return;
  return fit;
}
