import { battleUnitFigureLimit } from './battle';
import type { BattleEndReason, BattleReinforcement, BattleSide, BattleState, BattleUnitSpec, LandUnitKind } from './battle';
import { landUnitIsHeavyEngine } from './battle-siege-weapons';
import type { NavalBattleResult, NavalBattleState, NavalEndReason } from './naval-battle';
import type { ShipKind } from './naval-navigation';

export interface BattleReportUnit {
  id: string;
  side: BattleSide;
  faction: number | null;
  allied: boolean;
  kind: LandUnitKind | ShipKind;
  commander?: string;
  wave?: string;
  engine: boolean;
  /** Strength or hull condition, in the simulation's original points. */
  before: number;
  remaining: number;
  /** Actual figures, individual siege engines or ships. */
  initial: number;
  survived: number;
  lost: number;
  /** Personnel killed on land or ships sunk at sea. */
  kills?: number;
  enginesDestroyed?: number;
  status?: 'routed' | 'destroyed' | 'present' | 'sunk' | 'afloat';
}

export interface BattleReportRecord {
  winner: BattleSide | null;
  reason: BattleEndReason | NavalEndReason;
  tick: number;
  courtyardIsCitadel?: boolean;
  units: BattleReportUnit[];
}

type BattleReportSides = Record<BattleSide, number | null>;

function openingCondition(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function battleLandReport(state: Pick<BattleState, 'spec' | 'result' | 'units'>, sides: BattleReportSides): BattleReportRecord | null {
  const { spec, result } = state;
  if (!result) return null;
  const finalUnits = new Map(state.units.map(unit => [unit.id, unit]));
  const included = new Set<string>();
  const units: BattleReportUnit[] = [];
  const add = (unit: BattleUnitSpec, wave?: BattleReinforcement) => {
    const before = openingCondition(unit.strength);
    const final = finalUnits.get(unit.id);
    // A reinforcement wave may arrive only partially. Do not count forces that never entered.
    if (!before || !Object.hasOwn(result.units, unit.id) || included.has(unit.id)
      || final?.reinforcementArmyId && final.reinforcementArmyId !== wave?.armyId) return;
    const remaining = result.units[unit.id];
    const record = result.unitStats?.[unit.id];
    const routed = record?.routed ?? (final && (!!final.routed || (final.strength > 0 && final.morale <= 0)));
    const side = final?.side ?? wave?.side ?? unit.side;
    const capacity = battleUnitFigureLimit(unit);
    const initial = Math.ceil(capacity * before / 100);
    const survived = Math.ceil(capacity * remaining / 100);
    included.add(unit.id);
    units.push({
      id: unit.id, commander: unit.commander?.name, kind: unit.kind, engine: !unit.commander && landUnitIsHeavyEngine(unit.kind), wave: wave?.name,
      side, faction: final?.faction ?? wave?.faction ?? unit.faction ?? sides[side], allied: !!(final?.allied ?? wave?.allied ?? unit.allied),
      before, remaining, initial, survived, lost: record?.losses ?? initial - survived,
      kills: record?.kills, enginesDestroyed: record?.enginesDestroyed,
      status: !survived ? 'destroyed' : routed === undefined ? undefined : routed ? 'routed' : 'present',
    });
  };
  for (const unit of spec.units) add(unit);
  for (const wave of spec.reinforcements ?? []) for (const unit of wave.units) add(unit, wave);
  const { winner, reason, tick } = result;
  return { winner, reason, tick, ...(reason === 'courtyard' && spec.settlement ? { courtyardIsCitadel: true } : {}), units };
}

export function battleNavalReport(spec: NavalBattleState['spec'], result: NavalBattleResult | null, sides: BattleReportSides): BattleReportRecord | null {
  if (!result) return null;
  const units: BattleReportUnit[] = [];
  for (const ship of spec.ships) {
    const before = openingCondition(ship.condition);
    if (!before || !Object.hasOwn(result.ships, ship.id)) continue;
    const remaining = result.ships[ship.id];
    const record = result.shipStats?.[ship.id];
    const sunk = record?.sunk ?? remaining <= 0;
    units.push({
      id: ship.id, kind: ship.kind, side: ship.side, faction: sides[ship.side],
      allied: false, engine: false, before, remaining, initial: 1, survived: sunk ? 0 : 1, lost: sunk ? 1 : 0,
      kills: record?.shipsSunk, status: sunk ? 'sunk' : 'afloat',
    });
  }
  const { winner, reason, tick } = result;
  return { winner, reason, tick, units };
}
