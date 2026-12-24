import { expect, it } from 'vitest';
import { atlas, imperialCapitalId, provinceAt, relocateEasternPoint } from './atlas';
import { autoResolveBattle, battleBaseAttackRange, createBattle } from './battle';
import { battleReachability, dot } from './battle-navigation';
import { declareWar, getDiplomaticPair } from './diplomacy';
import { autoResolveNavalBattle } from './naval';
import { prepareRealmLandBattle, refreshRealmSight } from './realm-land';
import { captureRealmCity } from './realm-combat';
import { buildRealmArmy, buildRealmFleet, evictRealmGuests } from './realm-turn';
import { realmProvinceEventChoices } from './realm-events';
import { createRealm, actRealm, advanceRealmBot, forecastRealmTrade, nextRealmOpener, planRealmMarch,
  realmAgreementForecast, realmBattleTerrain, realmIncome, realmVisibleTo, selectRealmOpponents } from './realm';
import type { RealmAction, RealmState } from './realm';

function act(realm: RealmState, action: RealmAction) {
  if (action.type === 'end-turn' && realm.turn === realm.player) {
    for (const { id } of realmProvinceEventChoices(realm)) realm = act(realm, { type: 'answer-province-event', eventId: id, choice: 'decline' });
  }
  const result = actRealm(realm, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

it('starts the authored factions and pays an opening ledger once', () => {
  expect(selectRealmOpponents(1, [], 1)).toEqual([4]);
  expect(selectRealmOpponents(1, [2], 2)).toEqual([2, 4]);
  const duel = createRealm({ player: 1, opponentCount: 1 });
  expect(duel.cities.filter(({ owner }) => owner === null)).toHaveLength(atlas.provinces.length - 6);
  expect(duel.queue).toEqual([1, 4]);
  expect(duel.factions[0]).toMatchObject({ gold: 382, reserves: 101, turns: 1, ledger: { portIncome: 50 } });
  expect(duel.factions[1]).toMatchObject({ gold: 260, reserves: 55, turns: 0 });
  expect(nextRealmOpener(duel)).toBe(4);
  const tutorial = createRealm({ player: 1, tutorial: true });
  expect(tutorial.cities.filter(({ owner }) => owner === null)).toHaveLength(atlas.provinces.length - 4);
  expect(tutorial.factions[0]).toMatchObject({ gold: 338, reserves: 79, turns: 1 });
  const all = createRealm({ player: 6 });
  expect(all.cities.filter(({ owner }) => owner === null)).toHaveLength(atlas.provinces.length - 21);
  expect(all.armies).toHaveLength(6);
  expect(all.fleets).toHaveLength(6);
});

it('rotates the first faction even when the last actor receives consecutive turns', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  duel = act(duel, { type: 'end-turn' });
  expect([duel.turn, duel.round]).toEqual([4, 1]);
  duel = act(duel, { type: 'end-turn' });
  expect([duel.turn, duel.round, duel.queue]).toEqual([4, 2, [4, 1]]);
  expect(duel.factions[1].turns).toBe(2);
});

it('queues land and naval training separately in First Bell and delivers neither that turn', () => {
  let duel = createRealm({ player: 1, tutorial: true });
  const capital = duel.armies.find(({ faction }) => faction === 1)!;
  const starting = duel.factions[0];
  duel = act(duel, { type: 'recruit-ship', cityId: 'P01', kind: 'boat' });
  duel = act(duel, { type: 'recruit', cityId: 'P01', kind: 'L' });
  expect(duel.factions[0]).toMatchObject({ gold: starting.gold - 120, reserves: starting.reserves - 18 });
  expect(duel.armies.find(({ id }) => id === capital.id)?.movement).toBe(100);
  expect(duel.fleets[0].ships).toHaveLength(2);
  expect(duel.armies.find(({ id }) => id === capital.id)?.units).toHaveLength(4);
  expect(actRealm(duel, { type: 'recruit', cityId: 'P01', kind: 'L' }).state).toBe(duel);
  do duel = act(duel, { type: 'end-turn' }); while (duel.turn !== 1);
  expect(duel.fleets[0].ships).toHaveLength(3);
  expect(duel.armies.find(({ id }) => id === capital.id)?.units).toHaveLength(5);
});

it('returns losses from the authored Willow Ford assault, applying capture once', () => {
  let duel = createRealm({ player: 1, tutorial: true });
  const army = duel.armies[0];
  const city = atlas.provinces[2];
  const plan = planRealmMarch(duel, army.id, city.gate)!;
  expect(plan.contact).toEqual({ kind: 'city', id: 'P03' });
  expect(Math.hypot(plan.stop[0] - city.gate[0], plan.stop[1] - city.gate[1])).toBeCloseTo(8);
  duel = act(duel, { type: 'march', armyId: army.id, target: city.gate });
  duel = act(duel, { type: 'assault', armyId: army.id, cityId: city.id });
  expect(duel.pending?.kind).toBe('land');
  duel = act(duel, { type: 'answer-battle', choice: 'auto' });
  const encounter = duel.pending;
  if (encounter?.kind !== 'land') throw new Error('Expected land battle');
  const battle = autoResolveBattle(encounter.battle, realmBattleTerrain(encounter));
  expect(battle.result?.winner).toBe('attacker');
  duel = act(duel, { type: 'apply-land-battle', battle });
  expect(duel.cities[2]).toMatchObject({ owner: 1, armyId: army.id, garrison: [{ strength: 50 }] });
  expect(duel.report?.remaining).toEqual(battle.result?.units);
  const once = act(duel, { type: 'apply-land-battle', battle });
  expect(once.applied).toEqual([battle.id]);
  expect(once.log).toEqual(duel.log);
});

it('keeps new services closed and updates siege strength for the besieger only', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  const army = duel.armies[0];
  duel = act(duel, { type: 'march', armyId: army.id, target: atlas.provinces[2].gate });
  duel = act(duel, { type: 'siege', armyId: army.id, cityId: 'P03' });
  expect(duel.cities[2].gate).toBe(100);
  for (let i = 0; i < 3; i++) duel = act(duel, { type: 'end-turn' });
  expect(duel.turn).toBe(1);
  expect(duel.cities[2].gate).toBe(75);
  expect(duel.cities[2].owner).toBeNull();
});

it('runs the deterministic bot and preserves its progress through a JSON round trip', () => {
  const duel = act(createRealm({ player: 1, opponentCount: 1 }), { type: 'end-turn' });
  const restored = JSON.parse(JSON.stringify(duel)) as RealmState;
  expect(advanceRealmBot(restored)).toEqual(advanceRealmBot(duel));
  expect(advanceRealmBot(duel)).not.toEqual(duel);
});

it('pays a deficit only after disbanding enough parts and never repeats revenue', () => {
  let duel = createRealm({ player: 1, tutorial: true });
  const faction = duel.factions[0];
  const farm = duel.cities.find(({ id }) => id === 'P08')!;
  for (const city of duel.cities) if (city.owner === 1) city.owner = null;
  farm.owner = 1;
  faction.gold = 2;
  duel.armies[0].units = [
    { id: 'mounted', kind: 'R', strength: 100 }, { id: 'heavy', kind: 'H', strength: 100 }, { id: 'light', kind: 'L', strength: 100 },
  ];
  duel.fleets = duel.fleets.filter(({ faction }) => faction !== 1);
  for (let i = 0; i < 3; i++) duel = act(duel, { type: 'end-turn' });
  expect(duel.phase).toBe('deficit');
  expect(duel.factions[0]).toMatchObject({ gold: 17, reserves: 101, turns: 2 });
  duel = act(duel, { type: 'disband', unitIds: ['light'] });
  expect(duel.phase).toBe('orders');
  expect(duel.factions[0]).toMatchObject({ gold: 0, reserves: 101, turns: 2 });
  expect(duel.factions[0].ledger?.landUpkeep).toBe(17);
});

it('requires the mainland palace and five full round checks even if only one faction remains', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  duel.factions[1].eliminated = true;
  duel.armies = duel.armies.filter(({ faction }) => faction === 1);
  duel.fleets = duel.fleets.filter(({ faction }) => faction === 1);
  duel.cities.forEach((city, index) => { city.owner = index < 10 ? 1 : null; });
  duel = act(duel, { type: 'end-turn' });
  expect(duel.factions[0].streak).toBe(0);
  duel.cities[0].owner = null;
  duel.cities.find(({ id }) => id === imperialCapitalId)!.owner = 1;
  for (let round = 1; round <= 4; round++) {
    duel = act(duel, { type: 'end-turn' });
    expect(duel.phase).toBe('orders');
    expect(duel.factions[0].streak).toBe(round);
    expect(duel.winner).toBeNull();
  }
  duel = act(duel, { type: 'end-turn' });
  expect(duel.phase).toBe('finished');
  expect(duel.winner).toBe(1);
});

it('resets the victory run when the palace falls even if ten other provinces are held', () => {
  const duel = createRealm({ player: 1, opponents: [4] });
  const palace = duel.cities.find(({ id }) => id === imperialCapitalId)!;
  duel.cities.slice(0, 10).forEach((city) => { city.owner = 1; });
  palace.owner = 1;
  const faction = duel.factions[0];
  faction.streak = 4;
  faction.streakSince = 1;
  captureRealmCity(duel, palace, duel.armies.find(({ faction }) => faction === 4)!, 'palace-test');
  expect(duel.cities.filter(({ owner }) => owner === 1)).toHaveLength(10);
  expect(faction).toMatchObject({ streak: 0, streakSince: null });
});

it('keeps a neutral port blockade through a round boundary', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  const neutralPort = atlas.provinces.find(({ id }) => id === 'P05')!;
  const fleet = duel.fleets[0];
  fleet.position = relocateEasternPoint([485, 215]);
  duel = act(duel, { type: 'blockade', fleetId: fleet.id, portId: neutralPort.id });
  duel = act(duel, { type: 'end-turn' });
  duel = act(duel, { type: 'end-turn' });
  expect(duel.round).toBe(2);
  expect(duel.blockades).toEqual([{ fleetId: fleet.id, portId: neutralPort.id }]);
});

it('resets the tenth-city run when a province is lost before the end of the round', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  duel.cities.forEach((city, index) => { if (index < 9 || city.id === imperialCapitalId) city.owner = 1; });
  const faction = duel.factions[0];
  faction.streak = 4;
  faction.streakSince = 1;
  const victim = duel.cities[8];
  victim.garrison.forEach((unit) => { unit.strength = 0; });
  duel = act(duel, { type: 'war', target: 4 });
  duel = act(duel, { type: 'end-turn' });
  const invader = duel.armies.find(({ faction }) => faction === 4)!;
  invader.position = atlas.provinces[8].gate;
  invader.cityId = null;
  duel = act(duel, { type: 'assault', armyId: invader.id, cityId: victim.id });
  expect(duel.factions[0]).toMatchObject({ streak: 0, streakSince: null });
  expect(victim.id).not.toBe(imperialCapitalId);
  expect(duel.cities.find(({ id }) => id === victim.id)?.owner).toBe(4);
});

it('evicts a guest army before declaring war on its former passage partner', () => {
  let duel = createRealm({ player: 1, opponents: [2] });
  const pair = getDiplomaticPair(duel.diplomacy, 1, 2)!;
  pair.treaties.push({ kind: 'passage', signedRound: 1 });
  const guest = duel.armies[0];
  duel.cities[0].armyId = null;
  guest.cityId = null;
  guest.position = relocateEasternPoint([515, 205]);
  expect(duel.cities.find(({ id }) => id === provinceAt(guest.position)?.id)?.owner).toBe(2);
  duel = act(duel, { type: 'war', target: 2, confirmBreach: true });
  const expelled = duel.armies.find(({ id }) => id === guest.id)!;
  expect(expelled.movement).toBe(0);
  expect(expelled.retreated).toBe(false);
  expect(duel.cities.find(({ id }) => id === provinceAt(expelled.position)?.id)?.owner).not.toBe(2);
});

it('preserves the contact, approach and room to close in a shoreline battle', () => {
  const duel = createRealm({ player: 1, opponents: [2] });
  const attacker = { ...duel.armies[0], position: [41.742620060024414, 145.93978790983041] as const, cityId: null };
  const defender = { ...duel.armies[1], position: [49.742620060024414, 145.93978790983041] as const, cityId: null };
  const encounter = prepareRealmLandBattle(duel, 'shore-contact', attacker, 'field', defender)!;
  const { battle } = encounter;
  expect(battle.units.filter(({ commander }) => !commander)).toHaveLength(8);
  expect(battle.units.filter(({ commander }) => commander)).toHaveLength(2);
  expect(encounter.point).toEqual([45.742620060024414, 145.93978790983041]);
  expect(battle.approach).toEqual([1, 0]);
  const terrain = realmBattleTerrain(encounter);
  const connected = battleReachability(createBattle(battle), battle.meeting!, terrain);
  for (const unit of battle.units) {
    expect(Number.isFinite(terrain.costAt(unit.position)), unit.id).toBe(true);
    expect(connected(unit.position), unit.id).toBe(true);
  }
  const depth = ({ position }: typeof battle.units[number]) => dot(position, battle.approach);
  const attackerFront = Math.max(...battle.units.filter(({ side }) => side === 'attacker').map(depth));
  const defenderFront = Math.min(...battle.units.filter(({ side }) => side === 'defender').map(depth));
  expect(defenderFront - attackerFront).toBeGreaterThan(battleBaseAttackRange('B', battle.weather));
});

it('forecasts only observed commerce, applies bot trade evaluation and retains a settled port ledger', () => {
  let state = createRealm({ player: 1, opponents: [2, 3] });
  expect(declareWar(state.diplomacy, 3, 2).ok).toBe(true);
  const interceptor = state.fleets.find(({ faction }) => faction === 3)!;
  interceptor.position = relocateEasternPoint([485, 215]);
  const secondPatrol = buildRealmFleet(state, 3, [707, 276], [{ id: 'northern-patrol-boat', kind: 'boat', condition: 100 }]);
  refreshRealmSight(state);
  expect(forecastRealmTrade(state, 2, 1).voyages).toEqual([]);
  const pair = getDiplomaticPair(state.diplomacy, 1, 2)!;
  pair.treaties.push({ kind: 'trade', signedRound: 1 });
  expect(forecastRealmTrade(state, 2, 1)).toMatchObject({
    portIncome: 50, voyages: [{ portId: 'P05', reason: 'open' }, { portId: 'P06', reason: 'open' }],
  });
  pair.treaties.pop();
  expect(forecastRealmTrade(state, 2).portIncome).toBe(0);
  expect(realmAgreementForecast(state, 2, 1, 'trade').openPorts).toMatchObject({ 1: 0, 2: 0 });
  state = act(state, { type: 'offer', target: 2, treaty: 'trade' });
  expect(getDiplomaticPair(state.diplomacy, 1, 2)?.treaties).toEqual([]);
  state = act(state, { type: 'end-turn' });
  const settled = state.factions.find(({ id }) => id === 2)!.ledger;
  expect(settled).toMatchObject({
    portIncome: 0, voyages: [{ portId: 'P05', reason: 'intercepted' }, { portId: 'P06', reason: 'intercepted' }], round: 1,
  });
  state.fleets.find(({ id }) => id === interceptor.id)!.position = relocateEasternPoint([425, 219]);
  state.fleets.find(({ id }) => id === secondPatrol.id)!.position = [650, 260];
  expect(realmIncome(state, 2).portIncome).toBe(50);
  expect(state.factions.find(({ id }) => id === 2)!.ledger).toBe(settled);
});

it('records a blockade from naval victory and keeps port service closed for the turn', () => {
  let state = createRealm({ player: 1, opponents: [2] });
  state = act(state, { type: 'war', target: 2 });
  const ourFleet = state.fleets[0];
  const otherFleet = state.fleets[1];
  ourFleet.position = relocateEasternPoint([485, 215]);
  ourFleet.ships = [{ id: 'barge', kind: 'barge', condition: 100 }, ...ourFleet.ships];
  otherFleet.retreated = true;
  otherFleet.ships = [{ id: 'swift', kind: 'swift', condition: 100 }];
  state = act(state, { type: 'engage-fleet', fleetId: ourFleet.id, targetId: otherFleet.id });
  state = act(state, { type: 'answer-battle', choice: 'auto' });
  if (state.pending?.kind !== 'naval') throw new Error('Expected naval battle');
  const result = autoResolveNavalBattle(state.pending.spec).result!;
  expect(result.winner).toBe('attacker');
  state = act(state, { type: 'apply-naval-battle', result, stayAtPort: true });
  expect(state.blockades).toEqual([{ fleetId: ourFleet.id, portId: 'P05' }]);
  expect(state.cities.find(({ id }) => id === 'P05')!.marineBlocked).toBe(true);
  expect(state.diplomacy.memories).toContainEqual(expect.objectContaining({ kind: 'blockade', from: 2, to: 1, subject: 'P05' }));
  const repeated = act(state, { type: 'apply-naval-battle', result, stayAtPort: true });
  expect(repeated.diplomacy.memories).toEqual(state.diplomacy.memories);
});

it('does not allow vessels to split or disband just because contact cannot pay the 10-point battle fee', () => {
  let state = createRealm({ player: 1, opponents: [2] });
  state = act(state, { type: 'war', target: 2 });
  const fleet = state.fleets[0];
  fleet.position = [420, 219];
  fleet.movement = 5;
  state.fleets[1].position = [424, 219];
  expect(actRealm(state, { type: 'transfer-ships', fleetId: fleet.id, shipIds: [fleet.ships[0].id] }).state).toBe(state);
  expect(actRealm(state, { type: 'disband', unitIds: [fleet.ships[0].id] }).state).toBe(state);
});

it('lets the owner issue an ultimatum at treaty expiry and charges the guest for withdrawal', () => {
  let state = createRealm({ player: 1, opponents: [2] });
  const pair = getDiplomaticPair(state.diplomacy, 1, 2)!;
  pair.treaties.push({ kind: 'passage', signedRound: 1, terminatesAfter: 1 });
  const guest = state.armies.find(({ faction }) => faction === 2)!;
  state.cities.find(({ id }) => id === guest.cityId)!.armyId = null;
  guest.cityId = null;
  guest.position = [349, 132];
  expect(state.cities.find(({ id }) => id === provinceAt(guest.position)?.id)?.owner).toBe(1);
  state = act(state, { type: 'end-turn' });
  state = act(state, { type: 'end-turn' });
  const decision = state.passages!.find(item => item.armyId === guest.id)!;
  expect(decision.stage).toBe('owner');
  expect(state.armies.find(a => a.id === guest.id)!.position).toEqual(guest.position);
  state = act(state, { type: 'answer-passage', id: decision.id, choice: 'ultimatum' });
  const expelled = state.armies.find(({ id }) => id === guest.id)!;
  expect(state.queue[0]).toBe(2);
  expect(expelled.movement).toBe(0);
  expect(expelled.marchPath?.at(-1)).toEqual(expelled.position);
  expect(state.cities.find(({ id }) => id === provinceAt(expelled.position)?.id)?.owner).not.toBe(1);
});

it('holds an encircled displaced army off-map with its roster and upkeep until a later own turn', () => {
  let state = createRealm({ player: 1, opponents: [2, 3] });
  const guest = state.armies.find(({ faction }) => faction === 1)!;
  const previous = { commanderId: guest.commanderId, units: guest.units };
  for (const city of state.cities) if (city.id !== 'P01' && city.id !== 'P09') city.owner = 2;
  state.cities[0].armyId = null;
  guest.cityId = null;
  guest.position = [154, 415];
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
  const enclosing = Array.from({ length: 8 }, (_, index) => {
    const bearing = index * Math.PI / 4;
    return buildRealmArmy(state, 3, [360 + 7 * Math.cos(bearing), 138 + 7 * Math.sin(bearing)],
      [{ id: `blocking-${index}`, kind: 'P', strength: 100 }], null).id;
  });
  evictRealmGuests(state, { from: 1, to: 2 });
  refreshRealmSight(state);
  expect(guest).toMatchObject({ held: true, movement: 0, ...previous });
  expect(realmVisibleTo(state, 1, guest.position)).toBe(false);
  expect(state.seen[2]?.some(({ id, visible }) => id === guest.id && visible)).toBe(false);
  expect(realmIncome(state, 1).landUpkeep).toBe(19);
  expect(actRealm(state, { type: 'march', armyId: guest.id, target: [158, 405] }).state).toBe(state);
  state.armies = state.armies.filter(({ id }) => !enclosing.includes(id));
  do state = act(state, { type: 'end-turn' }); while (state.turn !== 1);
  const returned = state.armies.find(({ id }) => id === guest.id)!;
  expect(returned).toMatchObject({ movement: 100, ...previous });
  expect(returned.held).toBeUndefined();
  expect(returned.position).not.toEqual(guest.position);
});

it('retains a fleet trapped at a captured dock and returns it after its route opens', () => {
  let state = createRealm({ player: 1, opponents: [3] });
  state = act(state, { type: 'war', target: 3 });
  const victim = state.fleets.find(({ faction }) => faction === 3)!;
  const previous = { commanderId: victim.commanderId, ships: victim.ships };
  const city = state.cities.find(({ id }) => id === 'P09')!;
  const nearest = atlas.provinces.find(({ id }) => id === city.id)!;
  const [x, y] = nearest.dock!;
  const surroundingArcs = [[-18, -2], [-12, 12], [2, 8], [2, 18], [-14, -14], [8, 0]] as const;
  const first = state.fleets.find(({ faction }) => faction === 1)!;
  first.position = [x - 4, y - 6];
  const encircling = [first.id, ...surroundingArcs.map(([dx, dy], index) =>
    buildRealmFleet(state, 1, [x + dx, y + dy], [{ id: `block-ship-${index}`, kind: 'boat', condition: 100 }]).id)];
  const invader = state.armies.find(({ faction }) => faction === 1)!;
  state.cities[0].armyId = null;
  invader.cityId = null;
  invader.position = nearest.gate;
  captureRealmCity(state, city, invader, 'captured-dock');
  refreshRealmSight(state);
  expect(victim).toMatchObject({ held: true, movement: 0, ...previous });
  expect(realmIncome(state, 3).fleetUpkeep).toBe(8);
  expect(state.seen[1]?.some(({ id, visible }) => id === victim.id && visible)).toBe(false);
  expect(actRealm(state, { type: 'engage-fleet', fleetId: encircling[0], targetId: victim.id }).state).toBe(state);
  state.fleets = state.fleets.filter(({ id }) => !encircling.includes(id));
  state = act(state, { type: 'end-turn' });
  const returned = state.fleets.find(({ id }) => id === victim.id)!;
  expect(returned).toMatchObject({ movement: 120, ...previous });
  expect(returned.held).toBeUndefined();
  expect(returned.position).not.toEqual(nearest.dock);
});
