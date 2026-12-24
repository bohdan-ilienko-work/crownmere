import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';
import { districtTypes, landCost, settlementObstructs, waterCost } from '@crownmere/simulation';
import type { Point, SettlementPlan } from '@crownmere/simulation';
import type { BoardMarker } from './actors';
import { BOARD_TILT_COS as cos, BOARD_TILT_SIN as sin } from './board-camera';
import type { BoardProps } from './board-types';
import { drawDeploymentZones, type BoardDeploymentZone } from './deployment-zones';
import { drawDistrictDamage, drawDistrictSmoke, tacticalDamageSites, type CityDamageVisual, type DistrictDamageSite } from './district-damage';
import { WorldFog, type FogArea } from './Fog';
import { boardMaterial, Surface, type BoardBounds } from './geometry';
import { ShootingRanges, type BoardShootingRanges } from './shooting-ranges';
import { drawCampaignCities, drawOwnership, type CampaignCityProfile, type ProvinceColor } from './terrain';

export class BoardOverlays {
  private shootingRanges?: ShootingRanges;
  private campaignCities?: ReturnType<typeof drawCampaignCities>;
  private cityProfileKey?: string;
  private districtSmoke?: ReturnType<typeof drawDistrictSmoke>;
  private tacticalScars?: ReturnType<Surface['mesh']>;
  private settlementDamageKey?: string;
  private ownershipOverlay?: ReturnType<typeof drawOwnership>;
  private ownershipMaterial?: ReturnType<typeof boardMaterial>;
  private ownershipKey?: string;
  private deploymentOverlay?: ReturnType<typeof drawDeploymentZones>;
  private deploymentKey?: string;
  private worldFog?: WorldFog;

  constructor(
    private readonly mode: BoardProps['mode'],
    private readonly scene: Scene,
    private readonly bounds: BoardBounds,
    private readonly terrainMaterial: Material,
    private readonly groundHeight: (point: Point) => number,
    private readonly invalidate: () => void,
    private readonly settlement?: SettlementPlan,
    private readonly light?: Material,
  ) {}

  setShootingRanges(ranges?: BoardShootingRanges) {
    if (ranges?.units.length && !this.shootingRanges) this.shootingRanges = new ShootingRanges(this.scene, this.bounds, this.groundHeight);
    if (this.shootingRanges?.set(ranges)) this.invalidate();
  }

  setOwnership(ownership?: readonly ProvinceColor[]) {
    if (this.mode !== 'campaign') return;
    const key = ownership?.length ? ownership.map((entry) => `${entry.provinceId}:${entry.color}`).join('/') : undefined;
    if (key === this.ownershipKey) return;
    this.ownershipOverlay?.dispose();
    this.ownershipOverlay = undefined;
    this.ownershipKey = key;
    if (key && ownership) {
      if (!this.ownershipMaterial) {
        this.ownershipMaterial = boardMaterial(this.scene);
        this.ownershipMaterial.alpha = 0.29;
        this.ownershipMaterial.disableDepthWrite = true;
      }
      this.ownershipOverlay = drawOwnership(this.scene, this.ownershipMaterial, this.bounds, ownership);
    }
    this.invalidate();
  }

  setDeploymentZones(zones: readonly BoardDeploymentZone[] | undefined, markers: readonly BoardMarker[], apply: () => void) {
    const key = zones?.length ? JSON.stringify(zones) : undefined;
    if (key === this.deploymentKey) return;
    apply();
    this.deploymentKey = key;
    this.deploymentOverlay?.dispose(false, true);
    this.deploymentOverlay = undefined;
    if (key && zones) {
      const naval = markers.some(({ kind, side }) => kind === 'fleet' && Boolean(side));
      this.deploymentOverlay = drawDeploymentZones(this.scene, this.bounds, zones, this.groundHeight, (point) =>
        Number.isFinite(naval ? waterCost(point) : landCost(point)) && (!this.settlement || !settlementObstructs(this.settlement, point)));
    }
    this.invalidate();
  }

  setCityProfiles(profiles: readonly CampaignCityProfile[] = []) {
    if (this.mode !== 'campaign') return;
    const key = profiles.map(({ id, level, districts, portLevel, marketLevel, uniqueLevel, damage }) =>
      [id, level, portLevel, marketLevel, uniqueLevel, JSON.stringify(damage), ...districtTypes.map((district) => districts[district] ?? 0)].join(':')).join('/');
    if (key === this.cityProfileKey) return;
    this.campaignCities?.dispose();
    this.districtSmoke?.dispose(false, true);
    const sites: DistrictDamageSite[] = [];
    this.campaignCities = drawCampaignCities(this.scene, this.terrainMaterial, this.bounds, profiles, sites);
    this.districtSmoke = drawDistrictSmoke(this.scene, sites, this.bounds, this.groundHeight, 1.14);
    this.cityProfileKey = key;
    this.invalidate();
  }

  setSettlementDamage(damage?: CityDamageVisual) {
    if (this.mode !== 'battle' || !this.settlement) return;
    const key = JSON.stringify(damage);
    if (key === this.settlementDamageKey) return;
    this.settlementDamageKey = key;
    this.tacticalScars?.dispose();
    this.tacticalScars = undefined;
    this.districtSmoke?.dispose(false, true);
    const sites = damage ? tacticalDamageSites(this.settlement, damage, this.bounds) : [];
    if (sites.length) {
      const surface = new Surface(this.bounds, this.groundHeight);
      for (const site of sites) drawDistrictDamage(surface, site, 1.3);
      this.tacticalScars = surface.mesh('Damaged-quarter rubble and scorch', this.scene, this.light ?? this.terrainMaterial);
      this.tacticalScars.freezeWorldMatrix();
    }
    this.districtSmoke = drawDistrictSmoke(this.scene, sites, this.bounds, this.groundHeight, 1.27);
    this.invalidate();
  }

  setFog(areas: readonly FogArea[] | undefined) {
    if (areas) this.worldFog ??= new WorldFog(this.scene, this.bounds, cos / sin);
    this.worldFog?.update(areas);
    this.invalidate();
  }
}
