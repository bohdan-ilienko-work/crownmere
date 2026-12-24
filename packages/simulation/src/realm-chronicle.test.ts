import { expect, it } from 'vitest';
import { getDiplomaticPair, recordDiplomaticEvent } from './diplomacy';
import { actRealm, createRealm } from './realm';
import { realmChronicleWarEntry } from './realm-chronicle';
import { realmCommunityId } from './realm-faction-identity';
import type { RealmAction, RealmLogEntry, RealmState } from './realm-model';
import legacyRussian from './locales/ru-legacy.json';

function send(state: RealmState, action: RealmAction) {
  const next = actRealm(state, action);
  expect(next.error).toBeUndefined();
  return next.state;
}

const declarations = (state: RealmState) => state.log.filter(({ type, text }) => type === 'diplomacy' && text.includes(' declared war on '));

it('records the actual declaring faction in player and bot-only wars and preserves breach details', () => {
  let state = createRealm({ player: 1, opponents: [5, 6] });
  getDiplomaticPair(state.diplomacy, 1, 5)!.treaties.push({ kind: 'nonaggression', signedRound: state.round });
  expect(actRealm(state, { type: 'war', target: 5 }).state).toBe(state);
  state = send(state, { type: 'war', target: 5, confirmBreach: true });
  expect(declarations(state)).toContainEqual(expect.objectContaining({ faction: 1,
    text: 'Toads declared war on Newts.', details: expect.stringContaining('violated existing commitments') }));

  state = send(state, { type: 'end-turn' });
  expect(state.turn).toBe(5);
  state = send(state, { type: 'war', target: 6 });
  expect(declarations(state).at(-1)).toMatchObject({ faction: 5, text: 'Newts declared war on Otters.' });
});

it('credits the responding ally with the second declaration, regardless of the active turn', () => {
  let state = createRealm({ player: 1, opponents: [5, 6] });
  getDiplomaticPair(state.diplomacy, 1, 5)!.treaties.push({ kind: 'alliance', signedRound: state.round });
  state = send(state, { type: 'end-turn' });
  state = send(state, { type: 'end-turn' });
  expect(state.turn).toBe(6);
  state = send(state, { type: 'war', target: 5 });
  const call = state.diplomacy.pending!;
  expect(call).toMatchObject({ kind: 'call', aggressor: 6, defender: 5, ally: 1, stage: 'answer' });
  const refusal = send(state, { type: 'answer-call', id: call.id, accept: false });
  expect(declarations(refusal)).toHaveLength(1);

  state = send(state, { type: 'answer-call', id: call.id, accept: true });
  expect(declarations(state)).toMatchObject([
    { faction: 6, text: 'Otters declared war on Newts.' },
    { faction: 1, text: 'Toads declared war on Otters.', details: expect.stringContaining('ally') },
  ]);
});

it('reconstructs an old headline only from its logged actor or a matching actual declaration', () => {
  const state = createRealm({ player: 1, opponents: [5, 6] });
  const pair = legacyRussian.realmNames[5] + legacyRussian.conjunction + legacyRussian.realmNames[6];
  const entry: RealmLogEntry = { sequence: 10, round: 1, faction: 6, type: 'diplomacy', text: pair + ' · ' + legacyRussian.warAnnouncement };
  const unknownActor = { ...entry, faction: null };
  expect(realmChronicleWarEntry(state, unknownActor)).toBe(unknownActor);
  recordDiplomaticEvent(state.diplomacy, 'founding-war', 5, 6);
  expect(realmChronicleWarEntry(state, unknownActor)).toBe(unknownActor);
  expect(realmChronicleWarEntry(state, entry)).toMatchObject({ faction: 6, text: 'Otters declared war on Newts.' });
  recordDiplomaticEvent(state.diplomacy, 'war', 6, 5);
  expect(realmChronicleWarEntry(state, unknownActor)).toMatchObject({ faction: 6, text: 'Otters declared war on Newts.' });
  const conflicting = { ...entry, faction: 5 };
  expect(realmChronicleWarEntry(state, conflicting)).toBe(conflicting);
  const broken = { ...entry, text: pair + ' · ' + legacyRussian.brokenCommitments + legacyRussian.warAnnouncement, details: legacyRussian.priorEntry };
  expect(realmChronicleWarEntry(state, broken)).toMatchObject({ details: 'The declaration of war violated existing commitments.\n' + legacyRussian.priorEntry });
});

it('preserves the direction of historical declarations against a commune', () => {
  const state = createRealm({ player: 1, opponents: [5] });
  const commune = realmCommunityId('P01', 1);
  recordDiplomaticEvent(state.diplomacy, 'war', commune, 5);
  const pair = legacyRussian.realmNames[5] + legacyRussian.conjunction
    + legacyRussian.uprisingName.replace('{0}', legacyRussian.provinceNames.P01);
  const entry: RealmLogEntry = { sequence: 10, round: 1, faction: null, type: 'diplomacy', text: pair + ' · ' + legacyRussian.warAnnouncement };
  expect(realmChronicleWarEntry(state, entry)).toMatchObject({ faction: commune, text: 'Silt Court Commune declared war on Newts.' });
});
