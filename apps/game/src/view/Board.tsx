import { factionSign } from '../faction-visuals';
import { translate } from '../locales/messages';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { LAND_UNITS, NAVAL_SHIPS, type LandUnitKind } from '@crownmere/simulation';
import type { BoardMarker } from './actors';
import { BoardView, selectionId } from './board-scene';
import type { BattleApproach, BoardChoices, BoardProps } from './board-types';
import { isWithin } from './geometry';
import { WORLD_BOUNDS } from './terrain';

export type { BoardMarker } from './actors';
export { BATTLE_APPROACH_MS } from './board-scene';
export type { BattleApproach, BoardProps, BoardSelection } from './board-types';
export { clearBoardViews } from './board-view-storage';
export type { BoardDeploymentZone } from './deployment-zones';
export type { CityDamageVisual } from './district-damage';
export type { BoardBounds } from './geometry';
export type { BoardMarchLeg, BoardTradeRoute } from './map-routes';
export type { CampaignCityProfile } from './terrain';

const fill: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' };
const labelsStyle: CSSProperties = { ...fill, pointerEvents: 'none', overflow: 'hidden' };
const zoomButton: CSSProperties = { width: 44, height: 44, padding: 0, border: 0, cursor: 'pointer', fontSize: 19,
  background: 'transparent', color: '#f2d6a5' };

function choiceName(marker: BoardMarker, options: readonly BoardMarker[]) {
  if (marker.label) return marker.label;
  const land = LAND_UNITS[marker.unitType as LandUnitKind];
  const fleet = NAVAL_SHIPS[marker.unitType as keyof typeof NAVAL_SHIPS];
  const name = land?.name ?? fleet?.name ?? (marker.kind === 'fleet' ? "Fleet" : marker.kind === 'unit' ? "Unit" : "Target");
  const similar = options.filter((other) => other.unitType === marker.unitType && other.side === marker.side);
  const number = similar.length > 1 ? ` ${similar.indexOf(marker) + 1}` : '';
  const side = marker.side === 'friendly' ? " · friendly" : marker.side === 'enemy' ? " · enemy" : '';
  return `${translate(name)}${number}${side}`;
}

function markerStyle(marker: BoardMarker): CSSProperties {
  const selected = marker.selected;
  const landmark = marker.kind === 'landmark';
  const agent = marker.kind === 'agent';
  const monument = marker.kind === 'battle-monument';
  const accent = selected ? '#98672e' : marker.intel === 'unknown' ? '#9a8d75' : marker.color;
  return {
    position: 'absolute', whiteSpace: 'nowrap', fontSize: landmark ? 11 : 12, lineHeight: '16px',
    fontFamily: 'Manrope, sans-serif', fontWeight: 700, visibility: 'hidden', letterSpacing: '0.01em',
    background: selected ? '#ead3a5' : monument ? '#34372df5' : agent ? '#382d40f5' : landmark ? '#453526f5' : '#26231df5',
    color: selected ? '#322116' : landmark || monument ? '#f4d7a3' : '#fff0d4', display: 'flex', alignItems: 'center',
    gap: 5, padding: '1px 6px', borderRadius: 2, textShadow: selected ? undefined : '0 1px 1px #15110c',
    boxShadow: '0 2px 3px #20160e75', border: `1px solid ${selected ? '#f2dbb0' : '#c9a6777a'}`,
    borderInlineStart: `2px solid ${accent}`,
  };
}

export function Board({ mode, center, bounds = WORLD_BOUNDS, markers, settlement, settlementDamage, wallSectionStrengths, towerStrengths, fallen, projectiles, naturalRelief, fieldCamp, weather, shootingRanges, deploymentZones, cityProfiles, route, ownership, tradeRoutes, selectedTradeRoute, marchLegs,
  pickTradeRoutes = false, fog,
  paused = false, cameraKey, viewKey, renderProfile = 'basic', adaptiveQuality = false, continuousRender = false,
  overview = false, battleApproach, showZoomControls = false, zoomSide = mode === 'campaign' ? 'left' : 'right',
  pickMode = 'markers', onSelect, onDeploy, dragDeployment = false, boxSelection = false, onBoxSelection, onMetrics, registerMarchViewport }: BoardProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const approachOutline = useRef<HTMLDivElement>(null);
  const selectionFrame = useRef<HTMLDivElement>(null);
  const view = useRef<BoardView>(null);
  const labelNodes = useRef(new Map<string, HTMLElement>());
  const onSelectRef = useRef(onSelect);
  const onDeployRef = useRef(onDeploy);
  const dragDeploymentRef = useRef(dragDeployment);
  const boxActionRef = useRef(boxSelection ? onBoxSelection : undefined);
  const pickModeRef = useRef(pickMode);
  const [message, setMessage] = useState<string | null>(null);
  const [choices, setChoices] = useState<BoardChoices | null>(null);
  const { minX, minY, maxX, maxY } = bounds;
  const [centerX, centerY] = center ?? [];
  const [approachX, approachY] = battleApproach?.point ?? [];
  const { minX: fieldMinX, minY: fieldMinY, maxX: fieldMaxX, maxY: fieldMaxY } = battleApproach?.bounds ?? {};
  const approach = useMemo((): BattleApproach | undefined => {
    if (approachX === undefined || approachY === undefined || fieldMinX === undefined || fieldMinY === undefined ||
        fieldMaxX === undefined || fieldMaxY === undefined) return undefined;
    return { point: [approachX, approachY], bounds: { minX: fieldMinX, minY: fieldMinY, maxX: fieldMaxX, maxY: fieldMaxY } };
  }, [approachX, approachY, fieldMinX, fieldMinY, fieldMaxX, fieldMaxY]);
  const approaching = mode === 'campaign' && !!approach;
  const localMarkers = useMemo(() => mode === 'campaign' ? markers : markers.filter(({ point }) =>
    isWithin(point, { minX, minY, maxX, maxY })), [mode, markers, minX, minY, maxX, maxY]);

  useLayoutEffect(() => {
    onSelectRef.current = onSelect;
    onDeployRef.current = onDeploy;
    dragDeploymentRef.current = dragDeployment;
    boxActionRef.current = boxSelection ? onBoxSelection : undefined;
    pickModeRef.current = pickMode;
  }, [boxSelection, dragDeployment, onBoxSelection, onDeploy, onSelect, pickMode]);

  useLayoutEffect(() => {
    if (view.current) view.current.interruptGesture();
    else setChoices(null);
  }, [mode, cameraKey, viewKey, pickMode, dragDeployment, boxSelection, pickTradeRoutes]);

  useLayoutEffect(() => {
    if (!canvas.current || !selectionFrame.current) return;
    setMessage(null);
    try {
      view.current = new BoardView(canvas.current, mode, { minX, minY, maxX, maxY }, labelNodes.current,
        (selection) => onSelectRef.current(selection), (selection) => {
          if (!dragDeploymentRef.current) return false;
          if (selection) onDeployRef.current?.(selection);
          return Boolean(onDeployRef.current);
        }, () => pickModeRef.current, selectionFrame.current, () => boxActionRef.current, setChoices, setMessage, renderProfile,
        settlement, naturalRelief, fieldCamp, weather);
    } catch (error) {
      console.error('Crownmere board initialization failed', error);
      setMessage("The map requires WebGL 2. Check browser hardware acceleration.");
    }
    return () => {
      view.current?.dispose();
      view.current = null;
    };
  }, [mode, minX, minY, maxX, maxY, settlement, naturalRelief, fieldCamp, weather]);

  useLayoutEffect(() => {
    if (!approachOutline.current) view.current?.setBattleApproach();
    view.current?.configureCamera(centerX === undefined || centerY === undefined ? undefined : [centerX, centerY], overview, viewKey);
    view.current?.resetMeasurements();
  }, [mode, minX, minY, maxX, maxY, centerX, centerY, cameraKey, viewKey, overview, settlement, naturalRelief, fieldCamp, weather]);

  useLayoutEffect(() => {
    if (!registerMarchViewport) return;
    registerMarchViewport((path) => view.current?.showsMarch(path) ?? false);
    return () => registerMarchViewport();
  }, [registerMarchViewport]);

  useLayoutEffect(() => {
    view.current?.setQuality(renderProfile, adaptiveQuality, continuousRender, onMetrics);
  }, [mode, minX, minY, maxX, maxY, renderProfile, adaptiveQuality, continuousRender, onMetrics, settlement, naturalRelief, fieldCamp, weather]);

  useLayoutEffect(() => {
    view.current?.setData(localMarkers, route, paused, wallSectionStrengths, towerStrengths, fallen, projectiles);
  }, [mode, minX, minY, maxX, maxY, localMarkers, route, paused, settlement, wallSectionStrengths, towerStrengths, fallen, projectiles, naturalRelief, fieldCamp, weather]);

  useLayoutEffect(() => {
    view.current?.setDeploymentZones(deploymentZones);
  }, [mode, minX, minY, maxX, maxY, settlement, naturalRelief, fieldCamp, weather, deploymentZones]);

  useLayoutEffect(() => {
    view.current?.setShootingRanges(shootingRanges);
  }, [mode, minX, minY, maxX, maxY, settlement, naturalRelief, fieldCamp, weather, shootingRanges]);

  useLayoutEffect(() => {
    view.current?.setCampaignRoutes(tradeRoutes, selectedTradeRoute, marchLegs, pickTradeRoutes);
  }, [mode, minX, minY, maxX, maxY, tradeRoutes, selectedTradeRoute, marchLegs, pickTradeRoutes, settlement]);

  useLayoutEffect(() => {
    view.current?.setOwnership(ownership);
  }, [mode, minX, minY, maxX, maxY, ownership]);

  useLayoutEffect(() => {
    view.current?.setCityProfiles(cityProfiles);
  }, [mode, minX, minY, maxX, maxY, cityProfiles, settlement]);

  useLayoutEffect(() => {
    view.current?.setSettlementDamage(settlementDamage);
  }, [mode, minX, minY, maxX, maxY, settlement, naturalRelief, fieldCamp, weather, settlementDamage]);

  useLayoutEffect(() => {
    view.current?.setFog(fog);
  }, [mode, minX, minY, maxX, maxY, fog]);

  useLayoutEffect(() => {
    view.current?.setBattleApproach(approach, approachOutline.current);
  }, [mode, minX, minY, maxX, maxY, approach]);

  return (
    <div style={{ ...fill, overflow: 'hidden', background: '#1d332b' }}>
      <canvas ref={canvas} tabIndex={0} onContextMenu={(event) => event.preventDefault()}
        style={{ ...fill, display: 'block', touchAction: 'none', cursor: 'crosshair' }}
        aria-label={mode === 'campaign' ? "Realm map. Arrow keys move the camera; plus and minus zoom." :
          "Battlefield. Arrow keys move the camera; plus and minus zoom."} />
      {approaching && <div ref={approachOutline} aria-hidden="true" data-battle-approach-frame=""
        style={{ position: 'absolute', top: 0, left: 0, width: 0, height: 0, pointerEvents: 'none',
          border: '2px dashed #F0DBA8', boxShadow: '0 0 0 1px #423b2a7f, inset 0 0 52px #f0dbab29' }} />}
      <div style={labelsStyle}>
        {localMarkers.filter((marker) => marker.kind === 'mount' ? marker.selected && marker.label
          : marker.kind !== 'unit' && (marker.label || marker.count !== undefined)).map((marker) => {
          const labelRef = (element: HTMLElement | null) => {
            if (element) labelNodes.current.set(marker.id, element);
            else labelNodes.current.delete(marker.id);
          };
          if (marker.kind === 'battle-monument') {
            const selectable = pickMode !== 'none' && pickMode !== 'point';
            return <button key={marker.id} type="button" data-marker-id={marker.id} ref={labelRef} aria-haspopup="dialog"
              style={{ ...markerStyle(marker), minHeight: 24, pointerEvents: selectable ? 'auto' : 'none' }}
              aria-disabled={selectable ? undefined : true} tabIndex={selectable ? undefined : -1} title={marker.tooltip} onClick={() => {
                if (selectable) view.current?.confirmSelection({ point: marker.point, markerId: marker.id });
              }}>
              <span aria-hidden="true" style={{ color: marker.selected ? '#503319' : '#D9B66D' }}>♜</span>
              {marker.label}
            </button>;
          }
          return <span key={marker.id} aria-hidden="true" data-marker-id={marker.id} style={markerStyle(marker)} ref={labelRef}>
            {marker.annotation ? null : marker.sign ? <span style={{ color: marker.selected ? '#334031' : marker.color }}>{marker.sign}</span>
              : marker.intel === 'unknown' ? <span style={{ color: marker.selected ? '#503319' : '#cfc0a4' }}>?</span>
              : marker.imperial ? <span style={{ color: marker.selected ? '#334031' : '#F3CC79' }}>♜</span>
              : marker.kind === 'city' || marker.faction != null ? <span style={{ color: marker.selected ? '#334031' : marker.color,
              fontSize: 13, lineHeight: '12px', textShadow: 'none' }}>{factionSign(marker.faction ?? 0)}</span> :
              <span style={{ display: 'inline-block', width: 5, height: 5, background: marker.color, transform: 'rotate(45deg)' }} />}
            {marker.label}
            {marker.intel === 'remembered' && <span style={{ opacity: 0.7, fontSize: 10 }}>◷</span>}
            {marker.count !== undefined && <span style={{ background: marker.selected ? '#503a23' : '#e5c688',
              color: marker.selected ? '#fff0d4' : '#302418', minWidth: 13, padding: '0 3px', borderRadius: 1,
              fontSize: 10, lineHeight: '13px', textAlign: 'center', textShadow: 'none' }}>{marker.count}</span>}
          </span>;
        })}
      </div>
      <div ref={selectionFrame} hidden aria-hidden="true" data-battle-selection-box=""
        style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none', boxSizing: 'border-box',
          border: '2px dashed #fff0b8', background: '#c4e7a033', boxShadow: '0 0 0 1px #28211690' }} />
      {showZoomControls && !message && <div style={{ position: 'absolute', top: '50%', [zoomSide]: `max(12px, env(safe-area-inset-${zoomSide}))`,
        transform: 'translateY(-50%)', display: 'grid', background: '#231e17f5', border: '1px solid #aa8c61',
        borderRadius: 2, boxShadow: '0 3px 8px #1a120b60' }}>
        <div aria-label={"North up"} style={{ position: 'absolute', bottom: 'calc(100% + 7px)', justifySelf: 'center',
          color: '#f2d6a5', fontSize: 10, lineHeight: '13px', display: 'grid', justifyItems: 'center',
          width: 28, height: 28, padding: '1px 0', border: '1px solid #aa8c61', borderRadius: '50%', background: '#231e17ee' }}>
          N <span aria-hidden="true" style={{ fontSize: 8 }}>▲</span>
        </div>
        <button type="button" style={zoomButton} aria-label={"Zoom in"} disabled={approaching} onClick={() => view.current?.zoom(0.8)}>+</button>
        <button type="button" style={{ ...zoomButton, borderTop: '1px solid #8a7352' }} aria-label={"Zoom out"} disabled={approaching} onClick={() => view.current?.zoom(1.25)}>−</button>
      </div>}
      {choices && <div role="group" aria-label={"Targets under touch"} onKeyDown={(event) => {
        if (event.key === 'Escape') { setChoices(null); canvas.current?.focus(); }
      }} style={{ position: 'absolute', top: `clamp(8px, ${choices.point[1] + 8}px, calc(100% - ${Math.min(3, choices.options.length) * 44 + 12}px))`,
        left: `clamp(8px, ${choices.point[0] - 82}px, calc(100% - 216px))`, width: 'min(208px, calc(100% - 16px))',
        maxHeight: 'min(180px, calc(100% - 24px))', overflow: 'auto', border: '1px solid #a68b60',
        borderRadius: 2, background: '#282219', boxShadow: '0 4px 16px #1c130eaa', color: '#fff0d4' }}>
        {choices.options.map((marker) => <button key={marker.id} type="button" onClick={() =>
          view.current?.confirmSelection({ point: marker.point, markerId: selectionId(marker) })} style={{ minHeight: 44, padding: '4px 9px',
          width: '100%', display: 'flex', alignItems: 'center', gap: 7, textAlign: 'left', background: 'transparent', border: 0,
          color: 'inherit', font: '700 12px Manrope, sans-serif', cursor: 'pointer' }}>
          <span aria-hidden="true" style={{ color: marker.color }}>{marker.side === 'enemy' ? '◆' : '●'}</span>
          {choiceName(marker, choices.options)}
        </button>)}
      </div>}
      {message && <div role="status" style={{ ...fill, display: 'grid', placeContent: 'center', padding: 32,
        color: '#f5deb0', textAlign: 'center', background: '#1d332b' }}>{message}</div>}
    </div>
  );
}
