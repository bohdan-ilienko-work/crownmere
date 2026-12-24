import { imperialCapitalId } from './atlas';
import { provinceSpecialty } from './realm-development';
import type { SettlementWallLayer, SettlementWallMaterial } from './settlement-fortifications';

export const settlementWallNames: Record<SettlementWallMaterial, string> = {
  palisade: 'Palisade', timber: 'Log wall', stone: 'Stone wall',
};

// Quarries can supply masonry earlier. Woodland towns keep their log rampart
// when the keep is rebuilt in stone. Neither conquest nor a new battle rerolls it.
export function settlementWallMaterial(cityId: string, level: number, walls: number, layer: SettlementWallLayer): SettlementWallMaterial {
  if (cityId === imperialCapitalId) return 'stone';
  const { commodity } = provinceSpecialty(cityId);
  if (layer === 'inner') return commodity === 'timber' && walls < 3 ? 'timber' : 'stone';
  if (commodity === 'stone' && (walls > 0 || level >= 3)) return 'stone';
  if (commodity === 'iron' && (walls >= 2 || level >= 5)) return 'stone';
  if (commodity !== 'timber' && walls >= 3 && level >= 6) return 'stone';
  if ((commodity === 'timber' && level >= 2) || walls > 0 || level >= 3) return 'timber';
  return 'palisade';
}

export function settlementWallHeight(level: number, rank: number, material: SettlementWallMaterial = 'stone'): number {
  const scale = 1 + (level - 1) * 0.065;
  const height = rank ? 1.52 + scale * 0.45 + rank * 0.43 : 1.87 * scale;
  return height * (material === 'palisade' ? 0.80 : material === 'timber' ? 0.93 : 1);
}

const sectionMaterials = {
  palisade: { strength: 49, resistance: 0.04 },
  timber: { strength: 64, resistance: 0.14 },
  stone: { strength: 82, resistance: 0.28 },
};

export function settlementWallSectionStrength(material: SettlementWallMaterial, level: number, rank: number): number {
  return sectionMaterials[material].strength + rank * 3 + (level - 1) * 2;
}

export function settlementWallSectionResistance(material: SettlementWallMaterial, rank: number, layer: SettlementWallLayer): number {
  return sectionMaterials[material].resistance + rank * 0.035 + (layer === 'inner' ? 0.04 : 0);
}

export function settlementTowerStrength(material: SettlementWallMaterial, level: number, rank: number, layer?: SettlementWallLayer): number {
  return (material === 'stone' ? 100 : 76) + rank * 6 + level * 2 + (layer === 'inner' ? 8 : 0);
}

export function settlementGateStrengthFactor(id: string): number {
  if (id === 'gate-front') return 1;
  if (id === 'gate-inner-front') return 0.91;
  if (id.startsWith('gate-inner-')) return 0.84;
  return id === 'gate-back' ? 0.65 : 0.78;
}
