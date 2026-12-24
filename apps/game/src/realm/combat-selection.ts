export const selectionPrefix = "crownmere.combat-selection";

export function revealPickedCards(rail: HTMLDivElement, reducedMotion: boolean) {
  const width = rail.clientWidth;
  if (!width || rail.scrollWidth <= width) return;
  const cards = Array.from(rail.querySelectorAll('button[aria-pressed="true"]'), card => card.getBoundingClientRect());
  if (!cards.length) return;
  const left = rail.getBoundingClientRect().left + rail.clientLeft;
  const center = left + width / 2;
  // A box selection can be scattered across pages. Show the largest subset
  // that fits, preferring the nearest one over scrolling to an empty gap.
  let start = 0, end = 0, distance = Infinity;
  for (let first = 0, last = 0; last < cards.length; last++) {
    while (first < last && cards[last].right - cards[first].left > width) first++;
    const offset = (cards[first].left + cards[last].right) / 2 - center;
    if (last - first > end - start || (last - first === end - start && Math.abs(offset) < Math.abs(distance))) {
      start = first;
      end = last;
      distance = offset;
    }
  }
  // A second quick pick may still be visible while the previous smooth
  // scroll is in flight. Cancel that scroll at the current position.
  const visible = cards[start].left >= left && cards[end].right <= left + width;
  const instant = visible || reducedMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  rail.scrollTo({ left: rail.scrollLeft + (visible ? 0 : distance), behavior: instant ? "instant" : "smooth" });
}

export function readSelection(key: string): string[] | null {
  try {
    const stored = JSON.parse(localStorage.getItem(selectionPrefix) ?? "{}");
    const selection = stored?.key === key ? stored.picked : null;
    return Array.isArray(selection) && selection.every((id) => typeof id === "string") ? selection : null;
  } catch {
    return null;
  }
}
