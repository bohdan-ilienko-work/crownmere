import type { LandUnitKind } from './battle';
import type { RealmState } from './realm-model';
import { drillKinds, realmProvinceEventEffects } from './realm-events';

const school = new Map<LandUnitKind, string>(Object.entries(drillKinds).flatMap(([skill, units]) => units.map(kind => [kind, skill] as const)));

const untrained = { morale: 0, shield: 0 };

/** A school trains the faction. A second invitation can extend the term, never double the bonus. */
export function battlefieldDrill(state: RealmState, faction: number | null, kind: LandUnitKind) {
  const skill = school.get(kind);
  if (!faction || !skill || !state.provinceEffects?.length) return untrained;
  const turn = state.factions.find(f => f.id === faction)?.turns ?? 0;
  for (const event of realmProvinceEventEffects(state, faction)) {
    if (event.startsTurn > turn) continue;
    const drill = event.effects.find(e => e.kind === skill);
    if (drill) return { morale: drill.amount, shield: 2 };
  }
  return untrained;
}
