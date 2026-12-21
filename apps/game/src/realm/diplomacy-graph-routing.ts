type GraphPoint = readonly [x: number, y: number];
type Side = -1 | 1;

const cellWidth = 100;
const cellHeight = 96;
const cardHalfWidth = 43;
const cardTop = 18;
const cardBottom = 75;
const cardMiddle = (cardTop + cardBottom) / 2;

function cell(index: number, columns: number) {
  const column = index % columns;
  const row = Math.floor(index / columns);
  return { index, column, row, x: (column + 0.5) * cellWidth, y: row * cellHeight };
}

type Cell = ReturnType<typeof cell>;

function horizontalPort(site: Cell, side: Side, offset: number): GraphPoint {
  return [site.x + side * cardHalfWidth, site.y + cardMiddle + offset];
}

function verticalPort(site: Cell, side: Side, offset: number): GraphPoint {
  return [site.x + offset, site.y + (side < 0 ? cardTop : cardBottom)];
}

function columnGap(site: Cell, side: Side, offset: number, width: number): number {
  const boundary = (site.column + Number(side > 0)) * cellWidth;
  return Math.max(3, Math.min(width - 3, boundary + offset));
}

function rowGap(site: Cell, side: Side, offset: number): number {
  return site.y + (side < 0 ? 9 : 85) + offset;
}

function laneOffset(lane: number, limit: number): number {
  const slots = 2 * limit + 1;
  return (((lane + limit) % slots + slots) % slots - limit) * 0.95;
}

function position([x, y]: GraphPoint): string {
  return `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;
}

function toward(from: GraphPoint, to: GraphPoint, distance: number): GraphPoint {
  const length = Math.abs(to[0] - from[0]) + Math.abs(to[1] - from[1]);
  return [from[0] + (to[0] - from[0]) * distance / length, from[1] + (to[1] - from[1]) * distance / length];
}

function roundedPath(points: GraphPoint[]): string {
  let path = `M${position(points[0])}`;
  for (let index = 1; index < points.length - 1; index++) {
    const prior = points[index - 1];
    const bend = points[index];
    const next = points[index + 1];
    const radius = Math.min(3, Math.hypot(bend[0] - prior[0], bend[1] - prior[1]) / 2,
      Math.hypot(bend[0] - next[0], bend[1] - next[1]) / 2);
    path += ` L${position(toward(bend, prior, radius))} Q${position(bend)} ${position(toward(bend, next, radius))}`;
  }
  return `${path} L${position(points[points.length - 1])}`;
}

/** Route between row-major card indexes in a grid of 100 by 96 cells. The optional lane distinguishes parallel corridors. */
export function diplomacyGraphPath(from: number, to: number, columns: number, rowCount: number, lane?: number): string {
  const count = columns * rowCount;
  if (![from, to, columns, rowCount].every(Number.isInteger) || columns < 1 || rowCount < 1
    || from < 0 || to < 0 || from >= count || to >= count || from === to) return '';

  const [first, second] = from < to ? [from, to] : [to, from];
  const a = cell(first, columns);
  const b = cell(second, columns);
  const seed = (Math.imul(first + 1, 0x9e3779b1) ^ Math.imul(second + 1, 0x85ebca77)) >>> 0;
  const variant = typeof lane === 'number' && Number.isFinite(lane) ? Math.trunc(lane) : seed;
  const xLane = laneOffset(variant, 4);
  const yLane = laneOffset(variant, 5);
  const sharedPort = ((Math.floor(seed / 11) % 9) - 4) * 3.25;
  const portOffset = (other: Cell) => (2 * other.index / (count - 1) - 1) * 15;
  const width = columns * cellWidth;
  const outerSide: Side = variant % 2 ? -1 : 1;
  let points: GraphPoint[];

  if (a.row === b.row && b.column - a.column === 1) {
    points = [horizontalPort(a, 1, sharedPort), horizontalPort(b, -1, sharedPort)];
  } else if (a.column === b.column && b.row - a.row === 1) {
    points = [verticalPort(a, 1, sharedPort), verticalPort(b, -1, sharedPort)];
  } else if (a.row === b.row) {
    const start = verticalPort(a, outerSide, portOffset(b));
    const end = verticalPort(b, outerSide, portOffset(a));
    const y = rowGap(a, outerSide, yLane);
    points = [start, [start[0], y], [end[0], y], end];
  } else if (a.column === b.column) {
    const start = horizontalPort(a, outerSide, portOffset(b));
    const end = horizontalPort(b, outerSide, portOffset(a));
    const x = columnGap(a, outerSide, xLane, width);
    points = [start, [x, start[1]], [x, end[1]], end];
  } else {
    const [sideCard, endCard] = outerSide === 1 ? [a, b] : [b, a];
    const xSide: Side = sideCard.column < endCard.column ? 1 : -1;
    const ySide: Side = sideCard.row < endCard.row ? -1 : 1;
    const start = horizontalPort(sideCard, xSide, portOffset(endCard));
    const end = verticalPort(endCard, ySide, portOffset(sideCard));
    const x = columnGap(sideCard, xSide, xLane, width);
    const y = rowGap(endCard, ySide, yLane);
    points = [start, [x, start[1]], [x, y], [end[0], y], end];
    if (sideCard === b) points.reverse();
  }

  return roundedPath(from === first ? points : points.reverse());
}
