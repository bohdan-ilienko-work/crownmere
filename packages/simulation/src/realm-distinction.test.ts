import { expect, it } from 'vitest';
import { availableSkills, heroForGroup } from './heroes';
import { createBattle, stepBattle, withdrawBattleSide } from './battle';
import { declareWar } from './diplomacy';
import { actRealm, createRealm } from './realm';
import { buildRealmArmy, leaveRealmCity } from './realm-turn';
import { nominateFighter } from './realm-distinction';
import { prepareRealmLandBattle, realmBattleTerrain } from './realm-land';
import type { RealmState } from './realm-model';

function victorious(forceLeader = false, won = true, eventSeed = 2, empty = false) {
  let state = createRealm({ player: 1, opponents: [2] });
  state.eventSeed = eventSeed;
  const first = state.armies.find(a => a.faction === 1)!;
  const rival = state.armies.find(a => a.faction === 2)!;
  const army = forceLeader ? first : buildRealmArmy(state, 1, [433, 66],
    [{ id: 'heroic', strength: 90, kind: 'P' }, { id: 'trained-bows', strength: 70, kind: 'B', battles: 2 }], null);
  leaveRealmCity(state, army);
  leaveRealmCity(state, rival);
  army.position = [433, 66];
  army.movement = 85;
  rival.position = [438, 66];
  declareWar(state.diplomacy, 1, 2);
  const started = actRealm(state, { type: 'engage', armyId: army.id, targetId: rival.id });
  if (started.error) throw new Error(started.error);
  const match = started.state.pending;
  if (match?.kind !== 'land') throw new Error('Expected a field battle');
  const manual = actRealm(started.state, { type: 'answer-battle', choice: 'manual' });
  if (manual.error) throw new Error(manual.error);
  const battle = createBattle(match.battle);
  const terrain = realmBattleTerrain(match);
  const losers = battle.units.filter(u => u.side === (won ? 'defender' : 'attacker') && !u.commander);
  const strength = () => losers.reduce((sum, unit) => sum + unit.strength, 0);
  const initial = strength();
  do { stepBattle(battle, terrain, ['attacker', 'defender']); }
  while (!empty && !battle.result && battle.tick < 1200 && initial - strength() < 15);
  withdrawBattleSide(battle, won ? 'defender' : 'attacker');
  const resolved = actRealm(manual.state, { type: 'apply-land-battle', battle });
  if (resolved.error) throw new Error(resolved.error);
  state = actRealm(resolved.state, { type: 'dismiss-report' }).state;
  return { state, army, battle };
}

it('nominates a surviving veteran after a victory, persists the offer and commissions a real general once', () => {
  const { state, army, battle } = victorious();
  const offer = state.fieldPromotions![0];
  expect(offer).toMatchObject({ armyId: army.id, trait: 'underdog', unitId: 'trained-bows' });
  expect(battle.units.some(u => u.side === 'attacker' && u.commander)).toBe(false);
  expect(actRealm(state, { type: 'end-turn' }).error).toBeDefined();
  const saved = JSON.parse(JSON.stringify(state)) as RealmState;
  expect(actRealm(saved, { type: 'apply-land-battle', battle }).state.fieldPromotions).toHaveLength(1);
  const gold = saved.factions.find(f => f.id === 1)!.gold;
  const action = { type: 'answer-field-promotion', choice: 'accept', id: offer.id } as const;
  const appointed = actRealm(saved, action);
  expect(appointed.error).toBeUndefined();
  const next = appointed.state;
  const hero = heroForGroup(next.heroes, army.id)!;
  expect(hero).toMatchObject({ name: offer.name, experience: 3, trait: offer.trait });
  expect(availableSkills(hero)).toBe(1);
  expect(next.factions.find(f => f.id === 1)!.gold).toBe(gold - offer.price);
  expect(next.armies.find(a => a.id === army.id)?.commanderId).toBe(hero.id);
  const promotedArmy = next.armies.find(a => a.id === army.id)!;
  const foe = buildRealmArmy(next, 2, [438, 66], [{ id: 'later-enemy', kind: 'L', strength: 100 }], null);
  const tactical = prepareRealmLandBattle(next, 'next-battle', promotedArmy, 'field', foe)!.battle.units;
  const guards = tactical.filter(u => u.side === 'attacker' && u.commander);
  expect(guards).toHaveLength(1);
  expect(guards[0]).toMatchObject({ kind: 'R', commander: { id: hero.id, name: hero.name } });
  expect(tactical.filter(u => u.id === offer.unitId)).toHaveLength(1);
  expect(actRealm(next, action).state).toBe(next);
  expect(actRealm(next, { type: 'learn-skill', heroId: hero.id, branch: 'profession' }).error).toBeUndefined();
});

it('does not charge for declining or an unaffordable commission, nor nominate on defeat or under a general', () => {
  const { state, army } = victorious();
  const offer = state.fieldPromotions![0];
  state.factions.find(f => f.id === 1)!.gold = offer.price - 1;
  expect(actRealm(state, { type: 'answer-field-promotion', choice: 'accept', id: offer.id }).state).toBe(state);
  const declined = actRealm(state, { type: 'answer-field-promotion', choice: 'decline', id: offer.id });
  expect(declined.error).toBeUndefined();
  expect(declined.state.factions).toEqual(state.factions);
  expect(heroForGroup(declined.state.heroes, army.id)).toBeUndefined();
  expect(declined.state.fieldPromotions).toHaveLength(0);
  expect(victorious(false, false).state.fieldPromotions?.length ?? 0).toBe(0);
  expect(victorious(true).state.fieldPromotions?.length ?? 0).toBe(0);
});

it('requires a contested victory, rarely nominates, and enforces a faction cooldown even after declining', () => {
  expect(victorious(false, true, 2, true).state.fieldPromotions).toBeUndefined();
  const state = createRealm({ player: 1, opponents: [2] });
  const a = buildRealmArmy(state, 1, [433, 66], [{ id: 'ranker', kind: 'P', strength: 60 }], null);
  const b = buildRealmArmy(state, 1, [430, 66], [{ id: 'friend', kind: 'B', strength: 70 }], null);
  const survivors = new Set(['ranker', 'friend']);
  const frequency = (hard: boolean) => {
    let count = 0;
    for (let i = 0; i < 1000; i++) {
      delete state.fieldPromotions;
      delete state.lastNominationTurn;
      nominateFighter(state, a, 'battle-' + i, survivors, false, hard, hard);
      if (state.fieldPromotions) count++;
    }
    return count;
  };
  expect(frequency(false)).toBeGreaterThan(30);
  expect(frequency(false)).toBeLessThan(90);
  expect(frequency(true)).toBeGreaterThan(160);
  expect(frequency(true)).toBeLessThan(240);
  state.log = [];
  delete state.fieldPromotions;
  delete state.lastNominationTurn;
  state.eventSeed = 2;
  nominateFighter(state, a, 'land-20', survivors, false, true, true);
  const offer = (state as RealmState).fieldPromotions![0];
  const refused = actRealm(state, { type: 'answer-field-promotion', id: offer.id, choice: 'decline' }).state;
  const player = refused.factions.find(f => f.id === 1)!;
  const other = refused.armies.find(candidate => candidate.id === b.id)!;
  player.turns += 5;
  nominateFighter(refused, other, 'land-20', survivors, false, true, true);
  expect(refused.fieldPromotions).toHaveLength(0);
  player.turns++;
  nominateFighter(refused, other, 'land-20', survivors, false, true, true);
  expect(refused.fieldPromotions).toHaveLength(1);
});
