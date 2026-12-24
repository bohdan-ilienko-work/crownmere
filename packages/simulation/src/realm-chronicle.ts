import { realmFactionIdentity, realmUprisingIdentity } from './realm-faction-identity';
import type { RealmLogEntry, RealmState } from './realm-model';
import legacyRussian from './locales/ru-legacy.json';

const name = (id: number) => realmFactionIdentity(id)?.name ?? String(id);

export function realmWarHeadline(from: number, to: number): string {
  return `${name(from)} declared war on ${name(to)}.`;
}

export function realmCaptureHeadline(city: string, { to, cause }: Pick<NonNullable<RealmLogEntry['capture']>, 'to' | 'cause'>): string {
  if (cause === 'restoration') return `The realm of ${name(to)} was restored in ${city}.`;
  if (cause === 'bribery') return `${name(to)} acquired ${city} through bribery.`;
  if (cause === 'assault') return `${name(to)} took ${city} by assault.`;
  if (cause === 'surrender') return `${name(to)} occupied ${city} after the garrison surrendered.`;
  if (cause === 'unopposed') return `${name(to)} occupied ${city} without a fight.`;
  return `${city} passed under the rule of ${name(to)}.`;
}

const legacyRealmNames: Readonly<Record<string, string>> = legacyRussian.realmNames;
const legacyProvinceNames: Readonly<Record<string, string>> = legacyRussian.provinceNames;
const warSuffix = ' · ' + legacyRussian.warAnnouncement;
const breachedTreatySuffix = ' · ' + legacyRussian.brokenCommitments + legacyRussian.warAnnouncement;

function legacyRealmName(id: number): string {
  const uprising = realmUprisingIdentity(id);
  const province = uprising && legacyProvinceNames[uprising.province.id];
  return province ? legacyRussian.uprisingName.replace('{0}', province) : legacyRealmNames[id] ?? String(id);
}

/** Recover only actual announcements. The two parties in a founding war have no recorded direction. */
export function realmChronicleWarEntry(state: Pick<RealmState, 'diplomacy' | 'factions'>, entry: RealmLogEntry): RealmLogEntry {
  if (entry.type !== 'diplomacy') return entry;
  const breach = entry.text.endsWith(breachedTreatySuffix);
  if (!breach && !entry.text.endsWith(warSuffix)) return entry;
  const pair = entry.text.slice(0, -(breach ? breachedTreatySuffix : warSuffix).length);
  const sameNamedPair = (from: number, to: number) => {
    const first = legacyRealmName(from);
    const second = legacyRealmName(to);
    return from !== to
      && (pair === first + legacyRussian.conjunction + second || pair === second + legacyRussian.conjunction + first);
  };
  const history = state.diplomacy.history.filter(({ kind, round, from, to }) => kind === 'war' && round === entry.round && sameNamedPair(from, to));
  const author = entry.faction;
  const matchingHistory = author === null ? history : history.filter(({ from }) => from === author);
  const otherParties = author === null ? [] : state.factions.filter(({ id }) => sameNamedPair(author, id));
  const direction = matchingHistory.length === 1 ? matchingHistory[0]
    : history.length === 0 && author !== null && otherParties.length === 1 ? { from: author, to: otherParties[0].id } : undefined;
  if (!direction) return entry;
  return { ...entry, faction: direction.from, text: realmWarHeadline(direction.from, direction.to),
    ...(breach ? { details: ['The declaration of war violated existing commitments.', entry.details].filter(Boolean).join('\n') } : {}) };
}
