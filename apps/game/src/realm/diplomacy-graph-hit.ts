type GraphHitPoint = { x: number; y: number };

const defaultTolerance = 10;
const curveError = 1 / 16;

function segmentDistanceSquared(point: GraphHitPoint, from: GraphHitPoint, to: GraphHitPoint): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  const fraction = length ? Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / length)) : 0;
  return (point.x - from.x - dx * fraction) ** 2 + (point.y - from.y - dy * fraction) ** 2;
}

function curveDistanceSquared(point: GraphHitPoint, from: GraphHitPoint, control: GraphHitPoint, to: GraphHitPoint): number {
  const curvature = Math.hypot(from.x - 2 * control.x + to.x, from.y - 2 * control.y + to.y);
  // The maximum chord error of each equal subdivision falls with the square of the step count.
  const steps = Math.max(1, Math.min(64, Math.ceil(Math.sqrt(curvature / (4 * curveError)))));
  let nearest = Infinity;
  let previous = from;
  for (let step = 1; step <= steps; step++) {
    const t = step / steps;
    const s = 1 - t;
    const next = {
      x: s * s * from.x + 2 * s * t * control.x + t * t * to.x,
      y: s * s * from.y + 2 * s * t * control.y + t * t * to.y,
    };
    nearest = Math.min(nearest, segmentDistanceSquared(point, previous, next));
    previous = next;
  }
  return nearest;
}

function pathDistanceSquared(path: string, point: GraphHitPoint, scale: GraphHitPoint): number {
  const source = path.trim();
  const commands = source.match(/[MLQ][^MLQ]*/g);
  if (!commands || !source.startsWith("M") || commands.join("") !== source) return Infinity;

  let nearest = Infinity;
  let previous: GraphHitPoint | undefined;
  for (const command of commands) {
    const kind = command[0];
    const values = command.slice(1).trim().split(/[\s,]+/)
      .map((text, index) => (text ? Number(text) : NaN) * (index % 2 ? scale.y : scale.x));
    if (values.length !== (kind === "Q" ? 4 : 2) || !values.every(Number.isFinite)) return Infinity;
    const first = { x: values[0], y: values[1] };
    if (kind === "M") {
      previous = first;
    } else if (previous && kind === "Q") {
      const end = { x: values[2], y: values[3] };
      nearest = Math.min(nearest, curveDistanceSquared(point, previous, first, end));
      previous = end;
    } else if (previous) {
      nearest = Math.min(nearest, segmentDistanceSquared(point, previous, first));
      previous = first;
    }
  }
  return nearest;
}

/** Find nearby rendered routes using local CSS pixels, including nonuniform SVG scaling. */
export function diplomacyGraphHits<T extends { path: string }>(edges: readonly T[], point: GraphHitPoint, scale: GraphHitPoint,
  tolerance = defaultTolerance): Array<{ edge: T; distance: number }> {
  if (![point.x, point.y, scale.x, scale.y, tolerance].every(Number.isFinite) || scale.x <= 0 || scale.y <= 0 || tolerance < 0) return [];

  const limit = tolerance ** 2;
  const hits: Array<{ edge: T; distance: number }> = [];
  for (const edge of edges) {
    const squared = pathDistanceSquared(edge.path, point, scale);
    if (Number.isFinite(squared) && squared <= limit) hits.push({ edge, distance: Math.sqrt(squared) });
  }
  return hits.sort((a, b) => a.distance - b.distance);
}
