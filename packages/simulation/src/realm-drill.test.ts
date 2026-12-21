import { expect, it } from 'vitest';
import { createBattle } from './battle';
import { declareWar } from './diplomacy';
import { actRealm, createRealm } from './realm';
import { realmProvinceEventCatalog } from './realm-event-catalog';
import { prepareRealmLandBattle } from './realm-land';
import { buildRealmArmy, leaveRealmCity } from './realm-turn';
import type { RealmState } from './realm-model';

it.each([
  ['master-infantry', ['L', 'P', 'H', 'M']],
  ['master-archery', ['B', 'RB']],
  ['master-cavalry', ['R', 'RS', 'RW']],
] as const)('applies %s to the correct deployed fighters and relief only, then expires', (school, kinds) => {
  let state = createRealm({ player: 1, opponents: [2] });
  const a = state.armies.find(g => g.faction === 1)!;
  const d = state.armies.find(g => g.faction === 2)!;
  leaveRealmCity(state, a);
  leaveRealmCity(state, d);
  a.position = [433, 66];
  d.position = [438, 66];
  a.units = (['L', 'P', 'H', 'M', 'R', 'RS', 'RB', 'RW', 'B', 'ENG'] as const).map(kind => ({ id: kind, kind, strength: 100 }));
  buildRealmArmy(state, 1, [421, 66], [{ id: 'help', kind: kinds[0], strength: 85 }], null);
  declareWar(state.diplomacy, 1, 2);
  const deployed = (s: RealmState) => {
    const battle = prepareRealmLandBattle(s, 'battle', s.armies.find(g => g.id === a.id)!, 'field',
      s.armies.find(g => g.id === d.id)!)!.battle;
    return [...createBattle(battle).units, ...(battle.reinforcements ?? []).flatMap(r => r.units)];
  };
  const without = deployed(state);
  expect(without.some(u => u.id === 'help')).toBe(true);
  const definition = realmProvinceEventCatalog.find(e => e.kind === school)!;
  state.eventsPending = [{ ...definition, cityId: 'P01', id: school, faction: 1, cost: definition.cost! }];
  const accepted = actRealm(state, { type: 'answer-province-event', eventId: school, choice: 'accept' });
  expect(accepted.error).toBeUndefined();
  state = JSON.parse(JSON.stringify(accepted.state));
  const owner = state.factions.find(f => f.id === 1)!;
  const activeUntil = owner.turns + definition.turns;
  for (const turn of [owner.turns, owner.turns + 1, activeUntil, activeUntil + 1]) {
    const active = turn > activeUntil - definition.turns && turn <= activeUntil;
    owner.turns = turn;
    const updated = deployed(state);
    for (const before of without) {
      const after = updated.find(u => u.id === before.id)!;
      const bonus = active && !before.commander && before.side === 'attacker' && kinds.some(kind => before.kind === kind);
      expect(after.shield ?? 0).toBe((before.shield ?? 0) + (bonus ? 2 : 0));
      expect(after.morale).toBe((before.morale ?? 0) + (bonus ? 7 : 0));
    }
  }
});
