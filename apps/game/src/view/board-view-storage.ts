export type SavedView = readonly [x: number, y: number, worldWidth: number];

const viewStorage = 'crownmere.board-views.v1';
const viewLimit = 24;
let savedViews: Map<string, SavedView> | undefined;
let viewWrite: number | undefined;

function boardViews() {
  if (savedViews) return savedViews;
  savedViews = new Map();
  try {
    const records: unknown = JSON.parse(window.localStorage.getItem(viewStorage) ?? '[]');
    if (Array.isArray(records)) {
      for (const entry of records.slice(-viewLimit)) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
        const view: unknown = entry[1];
        if (Array.isArray(view) && view.length === 3 && view.every(Number.isFinite) && view[2] > 0) {
          savedViews.set(entry[0], [view[0], view[1], view[2]]);
        }
      }
    }
  } catch { /* The in-memory view can still be restored while this page is open. */ }
  return savedViews;
}

export function flushViews() {
  if (viewWrite === undefined) return;
  window.clearTimeout(viewWrite);
  viewWrite = undefined;
  try { window.localStorage.setItem(viewStorage, JSON.stringify([...boardViews()])); }
  catch { /* Camera storage is optional. */ }
}

export function rememberView(key: string, value: SavedView) {
  const views = boardViews();
  const previous = views.get(key);
  if (previous?.every((entry, index) => entry === value[index])) return;
  views.delete(key);
  views.set(key, value);
  if (views.size > viewLimit) views.delete(views.keys().next().value!);
  if (viewWrite !== undefined) window.clearTimeout(viewWrite);
  viewWrite = window.setTimeout(flushViews, 200);
}

export function savedBoardView(key: string) {
  return boardViews().get(key);
}

export function clearBoardViews(prefix = '') {
  const views = boardViews();
  let removed = false;
  for (const key of views.keys()) {
    if (key.startsWith(prefix)) removed = views.delete(key) || removed;
  }
  if (!removed) return;
  viewWrite ??= window.setTimeout(flushViews, 0);
  flushViews();
}
