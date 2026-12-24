import { realmProvinceEventCatalog } from './realm-event-catalog';
import type { RealmProvinceNotice } from './realm-events';
import type { RealmLogEntry, RealmState } from './realm-model';

export function noteRealm(state: RealmState, type: RealmLogEntry['type'], text: string,
  faction: number | null = state.turn, visibleTo?: number[], details?: string,
  context?: Pick<RealmLogEntry, 'provinceId' | 'capture' | 'battleReport'>): void {
  state.log.push({ sequence: state.log.length + 1, round: state.round, faction, type, text, visibleTo, ...(details ? { details } : {}), ...context });
}

export function noteRealmProvinceEvent(state: RealmState, event: RealmProvinceNotice, faction: number) {
  const entry = event.kind && realmProvinceEventCatalog.find(item => item.kind === event.kind);
  const details = event.details ?? (entry ? [entry.description, ...(entry.cost ? entry.effects.map(e => e.label) : [])].join(' · ') : undefined);
  state.log.push({ sequence: state.log.length + 1, round: state.round, faction, type: 'event', text: event.text,
    visibleTo: [faction], provinceId: event.cityId, eventKind: event.kind, details });
}
