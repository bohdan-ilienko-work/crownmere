import { expect, it } from 'vitest';
import { provinceAt } from './atlas';
import { canEnterLand, diplomaticStatus, getDiplomaticPair, relationship } from './diplomacy';
import { actRealm, createRealm } from './realm';
import { settleBotPassages, advanceRealmDepartures, interruptRealmPassage, realmPassageDecision, realmPassageLocked } from './realm-passage';
import { leaveRealmCity } from './realm-turn';
import { realmTradeRoutes } from './realm-trade-routes';
import type { RealmState } from './realm-model';

function closedBorder() {
  const state = createRealm({ player: 1, opponents: [3, 5] });
  const guest = state.armies.find(a => a.faction === state.player)!;
  leaveRealmCity(state, guest);
  guest.position = realmTradeRoutes(state).find(r => r.mode === 'land' && r.owner === 5)!.points[1];
  guest.movement = 2;
  interruptRealmPassage(state, guest, 5);
  const incident = realmPassageDecision(state)!;
  expect(incident.stage).toBe('visitor');
  return { state, guest, id: incident.id };
}

it('evacuates with actual movement over multiple turns, stops just across the border, and clears the old order', () => {
  const { state, guest, id } = closedBorder();
  const start = guest.position;
  const answer = actRealm(state, { type: 'answer-passage', id, choice: 'withdraw' });
  expect(answer.error).toBeUndefined();
  const next = JSON.parse(JSON.stringify(answer.state)) as RealmState;
  const army = next.armies.find(a => a.id === guest.id)!;
  expect(army.position).not.toEqual(start);
  expect(army.movement).toEqual(0);
  expect(realmPassageLocked(next, army.id)).toBe(true);
  expect(actRealm(next, { type: 'march', armyId: army.id, target: start }).state).toBe(next);
  army.movement = 100;
  advanceRealmDepartures(next, guest.faction);
  expect(realmPassageLocked(next, army.id)).toBe(false);
  const owner = next.cities.find(c => c.id === provinceAt(army.position)?.id)!.owner;
  expect(canEnterLand(next.diplomacy, 1, owner)).toBe(true);
  expect(army.marchOrder).toBeUndefined();
  expect(army.movement).toBe(0);
});

function ultimatum() {
  const { state, id, guest } = closedBorder();
  const initial = relationship(state.diplomacy, 5, 1);
  const next = actRealm(state, { type: 'answer-passage', id, choice: 'ignore' }).state;
  expect(relationship(next.diplomacy, 5, 1)).toBe(initial - 10);
  expect(realmPassageDecision(next)?.stage).toBe('ultimatum');
  expect(next.armies.find(a => a.id === guest.id)?.position).toEqual(guest.position);
  return { next, guest, id };
}

it('keeps the army in place after refusal and lets the owner independently weigh war', () => {
  const { next, guest, id } = ultimatum();
  const refusal = { type: 'answer-passage', id, choice: 'refuse' } as const;
  expect(actRealm(next, { ...refusal, choice: 'war' }).state).toBe(next);
  const owner = next.armies.find(a => a.faction === 5)!;
  leaveRealmCity(next, owner);
  owner.position = [900, 400];
  const peaceful = actRealm(next, refusal);
  expect(peaceful.error).toBeUndefined();
  expect(peaceful.state.passages?.[0].stage).toBe('standing');
  expect(peaceful.state.armies.find(a => a.id === guest.id)).toMatchObject({ movement: guest.movement, position: guest.position });
  expect(diplomaticStatus(peaceful.state.diplomacy, 1, 5)).toBe('peace');
  advanceRealmDepartures(peaceful.state, 1);
  expect(realmPassageDecision(peaceful.state)?.stage).toBe('visitor');
  expect(peaceful.state.armies.find(a => a.id === guest.id)?.position).toEqual(guest.position);

  owner.position = guest.position;
  owner.units.push({ id: 'strong', kind: 'P', strength: 100 });
  const war = actRealm(next, refusal);
  expect(war.error).toBeUndefined();
  expect(diplomaticStatus(war.state.diplomacy, 1, 5)).toBe('war');
  expect(war.state.log).toContainEqual(expect.objectContaining({ faction: 5,
    text: 'Держава «Тритоны» объявила войну державе «Жабы».', details: expect.stringContaining('после отказа вывести войска') }));
  expect(war.state.armies.find(a => a.id === guest.id)?.position).toEqual(guest.position);
  expect(realmPassageDecision(war.state)).toBeUndefined();
  const pair = getDiplomaticPair(next.diplomacy, 5, 1)!;
  pair.status = 'truce';
  pair.truceThrough = next.round + 2;
  const protectedGuest = actRealm(next, refusal).state;
  expect(diplomaticStatus(protectedGuest.diplomacy, 1, 5)).toBe('truce');
  expect(protectedGuest.armies.find(a => a.id === guest.id)?.position).toEqual(guest.position);
});

it('lets a stronger visiting bot refuse a human demand and lets the owner tolerate it without moving either side', () => {
  const state = createRealm({ player: 1, opponents: [2] });
  const guest = state.armies.find(a => a.faction === 2)!;
  leaveRealmCity(state, guest);
  guest.position = [349, 132];
  guest.units.push({ id: 'extra', kind: 'H', strength: 100 });
  interruptRealmPassage(state, guest, 1);
  const id = realmPassageDecision(state)!.id;
  expect(actRealm(state, { type: 'answer-passage', id, choice: 'withdraw' }).state).toBe(state);
  const response = actRealm(state, { type: 'answer-passage', id, choice: 'ultimatum' }).state;
  expect(realmPassageDecision(response)?.stage).toBe('refused');
  const peace = actRealm(response, { type: 'answer-passage', id, choice: 'tolerate' }).state;
  expect(peace.armies.find(a => a.id === guest.id)?.position).toEqual(guest.position);
  expect(peace.passages?.[0].stage).toBe('standing');
  const war = actRealm(response, { type: 'answer-passage', id, choice: 'war' }).state;
  expect(diplomaticStatus(war.diplomacy, 1, 2)).toBe('war');
  expect(war.log).toContainEqual(expect.objectContaining({ faction: 1,
    text: 'Держава «Жабы» объявила войну державе «Карпы».', details: expect.stringContaining('после отказа вывести войска') }));
  expect(war.armies.find(a => a.id === guest.id)?.position).toEqual(guest.position);
});

it('resolves bot against bot demands by consent, without involving an unrelated player', () => {
  const state = createRealm({ player: 3, opponents: [1, 2] });
  const guest = state.armies.find(a => a.faction === 2)!;
  leaveRealmCity(state, guest);
  guest.position = [349, 132];
  guest.units.push({ id: 'extra', kind: 'H', strength: 100 });
  interruptRealmPassage(state, guest, 1);
  settleBotPassages(state);
  expect(realmPassageDecision(state)).toBeUndefined();
  expect(state.passages?.[0].stage).toBe('standing');
  expect(guest.position).toEqual([349, 132]);
  guest.units.length = 1;
  advanceRealmDepartures(state, 2);
  settleBotPassages(state);
  expect(state.passages?.[0].stage).toBe('withdrawing');
});

it('logs the landowner as the aggressor when two bots escalate a rejected ultimatum', () => {
  const state = createRealm({ player: 3, opponents: [1, 2] });
  for (const [factionId, strength] of [[1, 74], [2, 90]] as const) {
    const dynasty = state.dynasties!.find((item) => item.factionId === factionId)!;
    dynasty.members.find(({ id }) => id === dynasty.rulerId)!.temperament = 'hotheaded';
    const army = state.armies.find(({ faction }) => faction === factionId)!;
    leaveRealmCity(state, army);
    army.position = [349, 132];
    army.units = (['M', 'L', 'P'] as const).map((kind, index) => ({ id: `border-${factionId}-${index}`, kind, strength }));
  }
  interruptRealmPassage(state, state.armies.find(({ faction }) => faction === 2)!, 1);
  const result = actRealm(state, { type: 'set-tax-policy', rate: 'normal' });
  expect(result.error).toBeUndefined();
  expect(result.state.log).toContainEqual(expect.objectContaining({ faction: 2, text: 'Держава «Карпы» отклонила ультиматум.' }));
  expect(result.state.log).toContainEqual(expect.objectContaining({ faction: 1,
    text: 'Держава «Жабы» объявила войну державе «Карпы».', details: expect.stringContaining('после отказа вывести войска') }));
});
