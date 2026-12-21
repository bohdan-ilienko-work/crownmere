import { useLayoutEffect, useRef } from "react";
import { atlas, imperialCapitalId, landscape, riverMouths, tributaryWidth, worldLandmasses } from "@crownmere/simulation";
import type { Point } from "@crownmere/simulation";

type Province = (typeof atlas.provinces)[number];
type Bounds = { left: number; top: number; right: number; bottom: number };

function boundsOf(points: readonly Point[]): Bounds {
  const [x, y] = points[0];
  const bounds = { left: x, top: y, right: x, bottom: y };
  for (const [px, py] of points) {
    bounds.left = Math.min(bounds.left, px);
    bounds.top = Math.min(bounds.top, py);
    bounds.right = Math.max(bounds.right, px);
    bounds.bottom = Math.max(bounds.bottom, py);
  }
  return bounds;
}

function overlaps(a: Bounds, b: Bounds) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

function outline(points: readonly Point[], closed = true) {
  const path = new Path2D();
  path.moveTo(...points[0]);
  for (const point of points.slice(1)) path.lineTo(...point);
  if (closed) path.closePath();
  return path;
}

const coasts = worldLandmasses.map((item) => ({ ...item, bounds: boundsOf(item.ring) }));
const territories = atlas.provinces.map((site) => ({ site, bounds: boundsOf(site.unclippedLandCell) }));
const roads = atlas.roads.map(({ centerline, width }) => ({ centerline, width, bounds: boundsOf(centerline) }));
const waterways = [...landscape.streams, ...atlas.water.tributaries.map(({ centerline }) => ({ centerline, width: tributaryWidth }))]
  .map(({ centerline, width }) => ({ centerline, width, bounds: boundsOf(centerline) }));
const estuaries = riverMouths.flatMap(({ channels }) => channels.map(({ ring }) => ({ ring, bounds: boundsOf(ring) })));
const woods = landscape.forests.map((forest) => ({ ...forest, bounds: boundsOf(forest.ring) }));
const crags = landscape.crags.map((crag) => ({ ...crag, bounds: boundsOf(crag.ring) }));

const forestInk = {
  pine: ["#64734e", "#435640"],
  mixed: ["#758254", "#526448"],
  wetland: ["#687d65", "#4d6956"],
};

function localView(province: Province, width: number, height: number) {
  const [gx, gy] = province.gate;
  const [dx, dy] = province.dock ?? province.gate;
  const nearest = atlas.provinces.reduce((distance, other) => other.id === province.id || other.landmassId !== province.landmassId
    ? distance : Math.min(distance, Math.hypot(gx - other.gate[0], gy - other.gate[1])), Number.POSITIVE_INFINITY);
  const radius = Math.max(34, Math.min(60, nearest * 0.63), Math.hypot(dx - gx, dy - gy) * 0.66);
  const scale = Math.min(height, width) / (radius * 2);
  const center: Point = [gx + (dx - gx) * 0.30, gy + (dy - gy) * 0.30];
  const halfWidth = width / (2 * scale);
  const halfHeight = height / (2 * scale);
  return { scale, center, bounds: {
    left: center[0] - halfWidth, right: center[0] + halfWidth,
    top: center[1] - halfHeight, bottom: center[1] + halfHeight,
  } };
}

function paintForest(ctx: CanvasRenderingContext2D, wood: typeof woods[number], view: Bounds) {
  const path = outline(wood.ring);
  const [ground, shade] = forestInk[wood.palette];
  ctx.fillStyle = ground;
  ctx.fill(path);
  ctx.save();
  ctx.clip(path);
  ctx.fillStyle = shade;
  const step = wood.palette === "pine" ? 9 : 11;
  const firstX = Math.floor(Math.max(view.left, wood.bounds.left) / step) * step;
  const firstY = Math.floor(Math.max(view.top, wood.bounds.top) / step) * step;
  for (let y = firstY; y <= Math.min(view.bottom, wood.bounds.bottom); y += step) {
    for (let x = firstX; x <= Math.min(view.right, wood.bounds.right); x += step) {
      const offset = Math.sin(x * 3.19 + y * 1.53) * 2;
      const tx = x + offset;
      const ty = y - offset;
      ctx.beginPath();
      ctx.moveTo(tx, ty - 2.3);
      ctx.lineTo(tx + 1.8, ty + 1.4);
      ctx.lineTo(tx - 1.8, ty + 1.4);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

function paintLand(ctx: CanvasRenderingContext2D, province: Province, view: Bounds, scale: number) {
  const coastPaths = coasts.filter(({ bounds }) => overlaps(bounds, view))
    .map(({ id, ring }) => ({ id, path: outline(ring) }));
  for (const { path } of coastPaths) {
    ctx.strokeStyle = "#48716a";
    ctx.lineWidth = 6 / scale;
    ctx.stroke(path);
  }
  for (const { id, path } of coastPaths) {
    ctx.save();
    ctx.clip(path);
    ctx.fillStyle = "#8b9474";
    ctx.fill(path);
    const cells = territories.filter(({ site, bounds }) => site.landmassId === id && overlaps(bounds, view));
    const selected = cells.find(({ site }) => site.id === province.id);
    if (selected) {
      ctx.fillStyle = "#aaa882";
      ctx.fill(outline(selected.site.unclippedLandCell));
    }
    for (const wood of woods) if (overlaps(wood.bounds, view)) paintForest(ctx, wood, view);
    for (const { ring, ridgeline, bounds } of crags) {
      if (!overlaps(bounds, view)) continue;
      ctx.fillStyle = "#77796b";
      ctx.fill(outline(ring));
      ctx.strokeStyle = "#a9a28d";
      ctx.lineWidth = 1.2 / scale;
      ctx.stroke(outline(ridgeline.map(({ point }) => point), false));
    }
    for (const { site } of cells) {
      ctx.strokeStyle = site.id === province.id ? "#e5cd93a6" : "#59634e89";
      ctx.lineWidth = (site.id === province.id ? 1.2 : 0.65) / scale;
      ctx.stroke(outline(site.unclippedLandCell));
    }
    for (const { centerline, width, bounds } of waterways) {
      if (!overlaps(bounds, view)) continue;
      const river = outline(centerline, false);
      ctx.lineWidth = width + 0.7 / scale;
      ctx.strokeStyle = "#647e71";
      ctx.stroke(river);
      ctx.lineWidth = Math.max(width, 0.75 / scale);
      ctx.strokeStyle = "#406e70";
      ctx.stroke(river);
    }
    for (const { centerline, width, bounds } of roads) {
      if (!overlaps(bounds, view)) continue;
      ctx.lineWidth = Math.max(0.75 / scale, width * 0.24);
      ctx.strokeStyle = "#dac69b";
      ctx.stroke(outline(centerline, false));
    }
    ctx.restore();
    ctx.strokeStyle = "#c2b992";
    ctx.lineWidth = 0.8 / scale;
    ctx.stroke(path);
  }
  ctx.fillStyle = "#487678";
  for (const { bounds, ring } of estuaries) if (overlaps(bounds, view)) ctx.fill(outline(ring));
}

function paintPlaces(ctx: CanvasRenderingContext2D, province: Province, view: Bounds, scale: number) {
  for (const { id, gate: [x, y], type } of atlas.provinces) {
    if (x < view.left || x > view.right || y < view.top || y > view.bottom) continue;
    if (id === province.id) continue;
    ctx.beginPath();
    ctx.arc(x, y, (type === "capital" ? 2.5 : 1.55) / scale, 0, Math.PI * 2);
    ctx.fillStyle = "#3e4737";
    ctx.fill();
  }
  if (province.dock) {
    const [x, y] = province.dock;
    const size = 3.25 / scale;
    ctx.fillStyle = "#28454a";
    ctx.strokeStyle = "#c2ddd3";
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    ctx.arc(x, y, size * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    ctx.lineTo(x, y + size);
    ctx.moveTo(x - size, y + size * 0.15);
    ctx.quadraticCurveTo(x, y + size * 1.6, x + size, y + size * 0.15);
    ctx.stroke();
  }
  const [x, y] = province.gate;
  const size = (province.type === "capital" || province.id === imperialCapitalId ? 5.2 : 4.5) / scale;
  ctx.fillStyle = "#2c392f";
  ctx.strokeStyle = "#ffde94";
  ctx.lineWidth = 1.45 / scale;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function drawMap(ctx: CanvasRenderingContext2D, province: Province, width: number, height: number) {
  const water = ctx.createLinearGradient(0, 0, width, height);
  water.addColorStop(0, "#35575a");
  water.addColorStop(1, "#1c393f");
  ctx.fillStyle = water;
  ctx.fillRect(0, 0, width, height);
  const { scale, center, bounds } = localView(province, width, height);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(scale, scale);
  ctx.translate(-center[0], -center[1]);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  paintLand(ctx, province, bounds, scale);
  paintPlaces(ctx, province, bounds, scale);
  ctx.restore();

  const northX = width - 18;
  ctx.fillStyle = "#273b34de";
  ctx.beginPath();
  ctx.arc(northX, 20, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#f3db9f";
  ctx.textAlign = "center";
  ctx.font = "700 9px Manrope, sans-serif";
  ctx.fillText("С", northX, 20);
  ctx.beginPath();
  ctx.moveTo(northX, 22);
  ctx.lineTo(northX + 3, 28);
  ctx.lineTo(northX - 3, 28);
  ctx.closePath();
  ctx.fill();
}

export function CodexProvinceArt({ province }: { province: Province }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const ctx = element.getContext("2d");
    if (!ctx) return;
    const render = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (!width || !height) return;
      const density = Math.min(2, window.devicePixelRatio || 1);
      element.width = Math.round(width * density);
      element.height = Math.round(height * density);
      ctx.setTransform(density, 0, 0, density, 0, 0);
      drawMap(ctx, province, width, height);
    };
    const observer = new ResizeObserver(render);
    observer.observe(element);
    render();
    return () => observer.disconnect();
  }, [province]);
  return <canvas ref={canvas} className="codex-province-map" width={480} height={210} role="img"
    aria-label={`Карта провинции «${province.name}»`} />;
}
