import { realmFactionIdentity } from './realm-faction-identity';
import type { RealmLogEntry, RealmState } from './realm-model';

const name = (id: number) => realmFactionIdentity(id)?.name ?? String(id);

export function realmWarHeadline(from: number, to: number): string {
  return `Держава «${name(from)}» объявила войну державе «${name(to)}».`;
}

export function realmCaptureHeadline(city: string, { to, cause }: Pick<NonNullable<RealmLogEntry['capture']>, 'to' | 'cause'>): string {
  if (cause === 'restoration') return `В провинции «${city}» восстановлена держава «${name(to)}».`;
  if (cause === 'bribery') return `Провинция «${city}» перешла к державе «${name(to)}» после подкупа.`;
  if (cause === 'assault') return `Держава «${name(to)}» взяла провинцию «${city}» штурмом.`;
  if (cause === 'surrender') return `Держава «${name(to)}» заняла провинцию «${city}» после сдачи гарнизона.`;
  if (cause === 'unopposed') return `Держава «${name(to)}» заняла провинцию «${city}» без боя.`;
  return `Провинция «${city}» перешла под власть державы «${name(to)}».`;
}

const oldDeclaration = /^(.+) · (обязательства нарушены, )?объявлена война\.$/;

/** Recover only actual announcements. The two parties in a founding war have no recorded direction. */
export function realmChronicleWarEntry(state: Pick<RealmState, 'diplomacy' | 'factions'>, entry: RealmLogEntry): RealmLogEntry {
  if (entry.type !== 'diplomacy') return entry;
  const legacy = oldDeclaration.exec(entry.text);
  if (!legacy) return entry;
  const [, pair, breach] = legacy;
  const sameNamedPair = (from: number, to: number) => from !== to
    && (pair === `${name(from)} и ${name(to)}` || pair === `${name(to)} и ${name(from)}`);
  const history = state.diplomacy.history.filter(({ kind, round, from, to }) => kind === 'war' && round === entry.round && sameNamedPair(from, to));
  const author = entry.faction;
  const matchingHistory = author === null ? history : history.filter(({ from }) => from === author);
  const otherParties = author === null ? [] : state.factions.filter(({ id }) => sameNamedPair(author, id));
  const direction = matchingHistory.length === 1 ? matchingHistory[0]
    : history.length === 0 && author !== null && otherParties.length === 1 ? { from: author, to: otherParties[0].id } : undefined;
  if (!direction) return entry;
  return { ...entry, faction: direction.from, text: realmWarHeadline(direction.from, direction.to),
    ...(breach ? { details: ['При объявлении войны действующие обязательства были нарушены.', entry.details].filter(Boolean).join('\n') } : {}) };
}
