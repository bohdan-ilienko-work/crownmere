import type { BattleSpec, Point, SettlementPlan } from '@crownmere/simulation';
import type { BoardMarker } from './actors';
import type { ProjectileLog } from './battle-projectiles';
import type { BoardDeploymentZone } from './deployment-zones';
import type { RenderMetrics, RenderProfile } from './diagnostics';
import type { CityDamageVisual } from './district-damage';
import type { BoardFallenFigures } from './fallen-figures';
import type { FogArea } from './Fog';
import type { BoardBounds } from './geometry';
import type { BoardMarchLeg, BoardTradeRoute } from './map-routes';
import type { BoardShootingRanges } from './shooting-ranges';
import type { CampaignCityProfile, ProvinceColor } from './terrain';

export interface BoardSelection {
  point: Point;
  markerId?: string;
  tradeRouteId?: string;
  wallPoint?: Point;
  wallId?: string;
  towerId?: string;
}

export interface BattleApproach {
  point: Point;
  bounds: BoardBounds;
}

export interface BoardChoices {
  point: Point;
  options: readonly BoardMarker[];
}

export interface BoardProps {
  mode: 'campaign' | 'battle';
  center?: Point;
  bounds?: BoardBounds;
  markers: readonly BoardMarker[];
  settlement?: SettlementPlan;
  settlementDamage?: CityDamageVisual;
  wallSectionStrengths?: Readonly<Record<string, number>>;
  towerStrengths?: Readonly<Record<string, number>>;
  fallen?: BoardFallenFigures;
  projectiles?: ProjectileLog;
  weather?: BattleSpec['weather'];
  shootingRanges?: BoardShootingRanges;
  naturalRelief?: boolean;
  fieldCamp?: BattleSpec['fieldCamp'];
  deploymentZones?: readonly BoardDeploymentZone[];
  cityProfiles?: readonly CampaignCityProfile[];
  route?: readonly Point[];
  ownership?: readonly ProvinceColor[];
  tradeRoutes?: readonly BoardTradeRoute[];
  selectedTradeRoute?: string;
  pickTradeRoutes?: boolean;
  marchLegs?: readonly BoardMarchLeg[];
  fog?: readonly FogArea[];
  paused?: boolean;
  renderProfile?: RenderProfile;
  adaptiveQuality?: boolean;
  continuousRender?: boolean;
  onMetrics?: (metrics: RenderMetrics) => void;
  cameraKey?: string | number;
  viewKey?: string;
  overview?: boolean;
  battleApproach?: BattleApproach;
  showZoomControls?: boolean;
  zoomSide?: 'left' | 'right';
  pickMode?: 'markers' | 'point' | 'target' | 'direct' | 'siege' | 'none';
  onSelect: (selection: BoardSelection) => void;
  onDeploy?: (selection: BoardSelection) => void;
  dragDeployment?: boolean;
  boxSelection?: boolean;
  onBoxSelection?: (ids: readonly string[]) => void;
  registerMarchViewport?: (probe?: (path: readonly Point[]) => boolean) => void;
}
