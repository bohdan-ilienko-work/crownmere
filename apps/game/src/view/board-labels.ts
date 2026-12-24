import { atlas, type Point } from '@crownmere/simulation';
import type { Actors, BoardMarker } from './actors';
import { battleMonumentHeight } from './battle-monuments';
import type { BoardCamera } from './board-camera';

const cityTypes = new Map(atlas.provinces.map(({ id, type }) => [id, type]));

export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function labelPriority(marker: BoardMarker) {
  const priority = { city: 50, gate: 45, army: 40, fleet: 30, agent: 29, 'battle-monument': 24, landmark: 20, unit: 0, mount: 0, structure: 0 }[marker.kind];
  // The main crossing should stay legible if two landmarks share a row.
  return priority + (marker.selected ? 100 : 0) + (marker.imperial ? 14 : marker.prominent ? 9 : 0)
    + (marker.observedMarchMs ? 35 : 0) + (marker.id.startsWith('siege/') ? 25 : marker.id === 'bridge' ? 2 : 0);
}

function overlap(a: LabelBox, b: LabelBox) {
  return a.x < b.x + b.width + 4 && b.x < a.x + a.width + 4 && a.y < b.y + b.height + 3 && b.y < a.y + a.height + 3;
}

function labelPosition(marker: BoardMarker, labelHeight: number, viewportWidth: number, viewport: BoardCamera, actors: Actors): Point {
  const position = actors.positionOf(marker);
  const level = actors.elevationOf(marker);
  if (marker.kind === 'battle-monument') {
    const top = viewport.pixelAt(position, level + battleMonumentHeight(marker.monumentAtSea));
    return [top[0], top[1] - labelHeight - 4];
  }
  if (marker.labelAnchor) {
    const [x, y] = viewport.pixelAt(position, level);
    return [x, marker.labelAnchor === 'above' ? y - labelHeight - 6 : y - labelHeight / 2];
  }
  const height = marker.kind === 'army' ? 6.5 : marker.kind === 'gate' ? 3.8 : marker.annotation && marker.prominent ? 5 : 0;
  const point = viewport.pixelAt(position, level + height);
  if (marker.kind === 'army' || marker.kind === 'gate') return [point[0], point[1] - 9];
  if (marker.imperial) return [point[0] - Math.min(48, viewportWidth * 17 / viewport.worldWidth), point[1] + 14];
  return [point[0], point[1] + 8];
}

function placeLabel(x: number, y: number, width: number, height: number, marker: BoardMarker,
  viewportWidth: number, viewportHeight: number, placedLabels: ReadonlyMap<string, LabelBox>) {
  if (width > viewportWidth - 8 || height > viewportHeight - 8) return undefined;
  const distance = height + 5;
  const offsets = marker.labelAnchor ? [0] : marker.kind === 'landmark' ? [0, distance, -distance] : [0, -distance, distance, -2 * distance];
  const left = Math.round(Math.max(4, Math.min(viewportWidth - width - 4, x - width / 2)));
  const placed = [...placedLabels.values()];
  for (const offset of offsets) {
    const top = Math.round(Math.max(4, Math.min(viewportHeight - height - 4, y + offset)));
    const box = { x: left, y: top, width, height };
    if (!placed.some((other) => overlap(box, other))) return box;
  }
  return undefined;
}

export function projectBoardLabels(markers: readonly BoardMarker[], labelsById: ReadonlyMap<string, HTMLElement>,
  placedLabels: Map<string, LabelBox>, viewportWidth: number, viewportHeight: number, viewport: BoardCamera, actors: Actors) {
  placedLabels.clear();
  const labels = markers.flatMap((marker) => {
    const label = labelsById.get(marker.id);
    return label ? [{ marker, label, width: label.offsetWidth, height: label.offsetHeight }] : [];
  }).sort((a, b) => labelPriority(b.marker) - labelPriority(a.marker));
  for (const { marker, label, width, height } of labels) {
    const [x, y] = labelPosition(marker, height, viewportWidth, viewport, actors);
    const type = marker.kind === 'city' ? cityTypes.get(marker.id) : undefined;
    const hasDetail = marker.kind === 'battle-monument' ? viewport.worldWidth < 430 || marker.selected
      : marker.annotation ? viewport.worldWidth < 158 || marker.prominent
        : viewport.worldWidth < 430 || !type || type === 'capital' || marker.imperial || marker.prominent || marker.selected;
    const inFrame = x >= 0 && x <= viewportWidth && y >= -6 && y < viewportHeight;
    const box = inFrame && hasDetail ? placeLabel(x, y, width, height, marker, viewportWidth, viewportHeight, placedLabels) : undefined;
    label.style.visibility = box ? 'visible' : 'hidden';
    if (!box) continue;
    label.style.transform = `translate(${box.x}px, ${box.y}px)`;
    placedLabels.set(marker.id, box);
  }
}
