import { describe, expect, it } from 'vitest';
import { limitRoute, worldContinentAt } from './atlas';
import type { Point } from './atlas';
import { declareWar } from './diplomacy';
import { actRealm, createRealm, trainingInterruptedBy } from './realm';
import { incomingCount, realmRecruitSources, realmTransferQuote } from './realm-dispatch';
import { cityFieldCapacity } from './realm-development';
import { authorizedRealmRoute, directLegal, distance, province, realmArmyInContact, realmCanEnter, refreshRealmSight } from './realm-land';
import type { RealmAction, RealmState, RealmUnit } from './realm-model';
import { buildRealmArmy } from './realm-turn';

const home = 'P01';
const group = (state: RealmState, id: string) => state.armies.find((army) => army.id === id)!;
const town = (state: RealmState, id: string) => state.cities.find((city) => city.id === id)!;
const army = (state: RealmState) => group(state, town(state, home).armyId!);
const side = (state: RealmState) => state.factions.find(({ id }) => id === 1)!;
const unit = (id: string, strength = 100): RealmUnit => ({ id, kind: 'P', strength });

function fixture() {
  const state = createRealm({ player: 1, opponents: [4] });
  const landmass = worldContinentAt(province(home).gate)?.id;
  for (const city of state.cities) if (worldContinentAt(province(city.id).gate)?.id === landmass) {
    city.owner = 1;
    city.servicesTurn = state.turnSerial;
    city.development = { level: 2, districts: {}, project: null };
  }
  town(state, home).development!.districts['sword-school'] = 1;
  side(state).gold = 1000;
  side(state).reserves = 150;
  return state;
}

function act(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function nextTurn(state: RealmState) {
  const turn = side(state).turns;
  for (let n = 0; n < 8; n++) {
    state = act(state, { type: 'end-turn' });
    if (state.turn === 1 && side(state).turns > turn) return state;
  }
  throw new Error('Expected another turn for the first faction');
}

function along(state: RealmState, cityId: string, cost: number): Point {
  const path = authorizedRealmRoute(state, 1, province(home).gate, province(cityId).gate)!;
  expect(path.cost).toBeGreaterThan(cost);
  return limitRoute(path, cost).points.at(-1)!;
}

function standing(state: RealmState, point: Point, id = 'recipient') {
  const army = buildRealmArmy(state, 1, point, [unit(id)], null);
  army.movement = 100;
  return army;
}

describe('strategic army dispatch', () => {
  it('quotes the nearest reachable city by class and rejects an overseas recruit or handoff without charging it', () => {
    const state = fixture();
    const receiver = standing(state, along(state, 'P02', 65));
    const available = realmRecruitSources(state, receiver.id);
    expect(available.find(({ kind }) => kind === 'M')?.source).toMatchObject({ city: { id: 'P02' }, turns: 0 });
    expect(available.find(({ kind }) => kind === 'L')?.source).toMatchObject({ city: { id: home }, turns: 1 });
    expect(actRealm(state, { type: 'recruit', cityId: home, kind: 'M', destinationArmyId: receiver.id }).state).toBe(state);

    const overseas = standing(state, province('P13').gate, 'overseas');
    town(state, 'P13').owner = 1;
    const order = { type: 'recruit', cityId: home, kind: 'L', destinationArmyId: overseas.id } as const;
    expect(realmRecruitSources(state, overseas.id).find(({ kind }) => kind === 'L')?.source).toBeUndefined();
    expect(actRealm(state, order).state).toBe(state);
    expect(realmTransferQuote(state, army(state).id, [army(state).units[0].id], overseas.id).error).toContain('permitted route over land');
    expect(side(state).gold).toBe(1000);
    expect(state.cities.some(({ training }) => Boolean(training?.length))).toBe(false);
  });

  it('sends a trained squad out as a real army and follows a moving recipient over multiple turns after reload', () => {
    let state = fixture();
    const target = standing(state, along(state, 'P04', 107));
    const order = { type: 'recruit', cityId: home, kind: 'L', destinationArmyId: target.id } as const;
    state = act(state, order);
    expect(incomingCount(state, target.id)).toBe(1);
    expect(state.armies.some(({ dispatch }) => dispatch)).toBe(false);
    state = nextTurn(state);
    const column = state.armies.find(({ dispatch }) => dispatch?.destinationArmyId === target.id)!;
    expect(column).toMatchObject({ movement: 0, dispatch: { cityId: home }, units: [expect.objectContaining({ kind: 'L' })] });
    expect(group(state, target.id).units).toHaveLength(1);
    const rendezvous = province('P04').gate;
    state = act(state, { type: 'march', armyId: target.id, target: rendezvous });
    expect(group(state, target.id)).toMatchObject({ position: rendezvous, cityId: 'P04' });
    const saved = JSON.parse(JSON.stringify(state)) as RealmState;
    state = nextTurn(state);
    expect(nextTurn(saved)).toEqual(state);
    const marching = group(state, column.id);
    expect(marching.position).not.toEqual(column.position);
    expect(marching.marchPath?.at(-1)).toEqual(marching.position);
    expect(group(state, target.id).units).toHaveLength(1);
    state = nextTurn(state);
    expect(state.armies.some(({ id }) => id === column.id)).toBe(false);
    expect(group(state, target.id).units).toContainEqual(column.units[0]);
    expect(incomingCount(state, target.id)).toBe(0);
  });

  it('splits selected parts into a real marching group, preserves IDs and refuses overbooking by the number of units', () => {
    let state = fixture();
    const source = army(state);
    const homeGuards = town(state, home).garrison;
    const selected = source.units.slice(0, 2);
    selected[0].battles = 3;
    selected[0].strength = 74;
    const selectedIds = selected.map(({ id }) => id);
    const target = standing(state, along(state, 'P04', 107));
    target.units.push(...Array.from({ length: 5 }, (_, index) => unit(`destination-${index}`)));
    const order = { type: 'transfer', armyId: source.id, unitIds: selectedIds, targetArmyId: target.id } as const;
    expect(realmTransferQuote(state, source.id, selectedIds, target.id)).toMatchObject({ immediate: false, turns: 2, arrivalTurn: side(state).turns + 2, room: 2, incoming: 0 });
    state = act(state, order);
    const column = state.armies.find(({ dispatch }) => dispatch?.destinationArmyId === target.id)!;
    expect(column.id).not.toBe(source.id);
    expect(column.units).toEqual(selected);
    expect(group(state, source.id).units).toEqual(source.units.slice(2));
    expect(group(state, source.id).commanderId).toBe(source.commanderId);
    expect(town(state, home).garrison).toEqual(homeGuards);
    expect(incomingCount(state, target.id)).toBe(2);
    const excess = group(state, source.id).units[0].id;
    expect(realmTransferQuote(state, source.id, [excess], target.id)).toMatchObject({ room: 2, incoming: 2, error: expect.stringContaining('slots are reserved') });
    expect(actRealm(state, { ...order, unitIds: [excess] }).state).toBe(state);
    state = nextTurn(nextTurn(state));
    expect(group(state, target.id).units.slice(-2)).toEqual(selected);
    expect(state.armies.some(({ id }) => id === column.id)).toBe(false);
  });

  it('holds a whole column until both places and a safe rendezvous are available', () => {
    let state = fixture();
    const source = standing(state, along(state, 'P02', 15), 'source');
    source.units.push({ ...unit('source-second', 72), battles: 2 });
    const target = standing(state, along(state, 'P02', 55));
    const ids = source.units.map(({ id }) => id);
    state = act(state, { type: 'transfer', armyId: source.id, unitIds: ids, targetArmyId: target.id, replacementCommander: source.commanderId });
    expect(group(state, source.id)).toMatchObject({ commanderId: source.commanderId, units: source.units,
      dispatch: { destinationArmyId: target.id, departureTurn: side(state).turns } });
    expect(group(state, source.id).dispatch?.cityId).toBeUndefined();
    group(state, target.id).units.push(...Array.from({ length: 6 }, (_, index) => unit(`occupied-${index}`)));

    state = nextTurn(state);
    expect(group(state, source.id).units).toEqual(source.units);
    expect(group(state, target.id).units).toHaveLength(7);
    group(state, target.id).units.pop();
    expect(declareWar(state.diplomacy, 4, 1).ok).toBe(true);
    const position = group(state, target.id).position;
    const columnPosition = group(state, source.id).position;
    const threat = Array.from({ length: 16 }, (_, index): Point => [position[0] + Math.cos(index * Math.PI / 8) * 7.7,
      position[1] + Math.sin(index * Math.PI / 8) * 7.7]).find((point) => distance(point, columnPosition) > 8
        && directLegal(point, position, (sample) => realmCanEnter(state, 1, sample)))!;
    const enemy = buildRealmArmy(state, 4, threat, [unit('interceptor')], null);
    refreshRealmSight(state);
    expect(realmArmyInContact(state, group(state, target.id))).toBe(true);
    expect(realmArmyInContact(state, group(state, source.id))).toBe(false);
    expect(realmTransferQuote(state, army(state).id, [army(state).units[0].id], target.id).error).toContain('contact');
    state = nextTurn(state);
    expect(group(state, source.id).units).toEqual(source.units);
    expect(group(state, target.id).units).toHaveLength(6);
    state.armies = state.armies.filter(({ id }) => id !== enemy.id);
    refreshRealmSight(state);
    state = nextTurn(state);
    expect(group(state, target.id).units.slice(-2)).toEqual(source.units);
    expect(group(state, target.id).commanderId).toBe(source.commanderId);
    expect(state.armies.some(({ id }) => id === source.id)).toBe(false);
  });

  it('merges a returning army into the stationed army without changing the local guards and rejects a full garrison', () => {
    const state = fixture();
    const stationed = army(state);
    stationed.units.push(unit('garrison-fill'));
    expect(stationed.units.length).toBe(cityFieldCapacity(town(state, home)));
    const returning = standing(state, along(state, 'P02', 10), 'returning');
    const order = { type: 'march', armyId: returning.id, target: province(home).gate } as const;
    expect(actRealm(state, order).state).toBe(state);
    stationed.units.pop();
    const merged = act(state, order);
    expect(town(merged, home).armyId).toBe(stationed.id);
    expect(town(merged, home).garrison).toEqual(town(state, home).garrison);
    expect(group(merged, stationed.id)).toMatchObject({ commanderId: stationed.commanderId, units: [...stationed.units, ...returning.units] });
    expect(merged.armies.some(({ id }) => id === returning.id)).toBe(false);
  });

  it('requires training cancellation when the trained unit is sent and leaves an unpaid order behind automatically', () => {
    let state = fixture();
    const source = army(state);
    const trainee = source.units[0];
    trainee.kind = 'M';
    trainee.strength = 61;
    trainee.battles = 2;
    const recipient = standing(state, along(state, 'P02', 40));
    const order = { type: 'retrain', cityId: home, kind: 'L', unitId: trainee.id } as const;
    const transfer = { type: 'transfer' as const, armyId: source.id, unitIds: [trainee.id], targetArmyId: recipient.id };
    const unpaid = structuredClone(state);
    side(unpaid).reserves = 0;
    const waiting = act(unpaid, { ...order, queue: true });
    const departed = act(waiting, transfer);
    expect(town(departed, home).training).toBeUndefined();
    expect(side(departed).gold).toBe(side(waiting).gold);

    state = act(state, order);
    const interruptions = trainingInterruptedBy(state, transfer);
    expect(interruptions).toHaveLength(1);
    const { id, refund } = interruptions[0].order;
    expect(actRealm(state, transfer).state).toBe(state);
    const moved = act(state, { ...transfer, cancelTrainingIds: [id] });
    expect(town(moved, home).training).toBeUndefined();
    expect(side(moved).gold).toBe(side(state).gold + refund.gold);
    expect(moved.armies.find(({ dispatch }) => dispatch?.destinationArmyId === recipient.id)?.units).toEqual([trainee]);
  });
});
