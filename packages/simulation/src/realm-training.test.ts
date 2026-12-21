import { describe, expect, it } from 'vitest';
import { createBattle } from './battle';
import { declareWar } from './diplomacy';
import { waterLineCost } from './naval';
import { actRealm, createRealm } from './realm';
import { transferRealmCity } from './realm-combat';
import { cityFieldCapacity, cityPortLevel, ensureCityProvision } from './realm-development';
import { prepareRealmLandBattle, province } from './realm-land';
import type { RealmAction, RealmState } from './realm-model';
import { cityTrainingProjectEffect, realmCityTraining, realmTrainingQuote, realmUnitTraining } from './realm-training';
import { buildRealmArmy, fleetAtPort } from './realm-turn';

const capitalId = 'P01';
const faction = (state: RealmState) => state.factions.find(({ id }) => id === 1)!;
const city = (state: RealmState, id = capitalId) => state.cities.find((city) => city.id === id)!;
const army = (state: RealmState, cityId = capitalId) => state.armies.find(({ id }) => id === city(state, cityId).armyId)!;
const jobs = (state: RealmState, id = capitalId) => realmCityTraining(state, id).orders;

function fixture() {
  const state = createRealm({ player: 1, opponents: [4] });
  faction(state).gold = 1000;
  faction(state).reserves = 200;
  faction(state).stock = { food: 100, timber: 100, stone: 100, iron: 100 };
  city(state).development = { level: 1, districts: {}, project: null, portLevel: 1 };
  return state;
}

function act(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function ownTurn(state: RealmState): RealmState {
  const current = faction(state).turns;
  for (let attempt = 0; attempt < 8; attempt++) {
    state = act(state, { type: 'end-turn' });
    if (state.turn === 1 && faction(state).turns > current) return state;
  }
  throw new Error('Expected the next owner turn');
}

function secondary(state: RealmState) {
  const other = state.cities.find(({ id, owner, armyId }) => id !== capitalId && owner === 1 && !armyId)!;
  other.development = { level: 1, districts: {}, project: null };
  return other;
}

describe('city training and shipyard calendars', () => {
  it('musters militia with materials in a fortress without schools and leaves the garrison in place', () => {
    let state = fixture();
    const town = secondary(state);
    const guards = town.garrison.map(({ id }) => id);
    const quote = realmTrainingQuote(state, town.id, { type: 'recruit', kind: 'M' });
    expect(quote).toMatchObject({ status: 'start', gold: 35, reserves: 8, upkeep: 2, turns: 1, materials: { food: 2, timber: 1 }, readyTurn: faction(state).turns + 1 });
    expect(realmTrainingQuote(state, town.id, { type: 'recruit', kind: 'L' })).toMatchObject({ status: 'unavailable',
      requirement: { kind: 'district', district: 'sword-school', level: 1, current: 0 } });
    state = act(state, { type: 'recruit', cityId: town.id, kind: 'M' });
    expect(city(state, town.id).armyId).toBeNull();
    expect(faction(state)).toMatchObject({ gold: 965, reserves: 192, stock: { food: 98, timber: 99 } });
    expect(realmCityTraining(state, town.id).land.used).toBe(1);
    const saved = JSON.parse(JSON.stringify(state)) as RealmState;
    state = ownTurn(state);
    expect(ownTurn(saved)).toEqual(state);
    expect(army(state, town.id)).toMatchObject({ movement: 100, units: [expect.objectContaining({ kind: 'M', strength: 100 })] });
    const goal = province(town.id).gate;
    const target = province(capitalId).gate;
    const [x, z] = goal;
    const distance = Math.hypot(target[0] - x, target[1] - z);
    const field = [x + 2 * (target[0] - x) / distance, z + 2 * (target[1] - z) / distance] as const;
    state = act(state, { type: 'march', armyId: army(state, town.id).id, target: field });
    expect(city(state, town.id).armyId).toBeNull();
    expect(city(state, town.id).garrison.map(({ id }) => id)).toEqual(guards);
  });

  it('moves a paid sword order to its released school and starts militia without using the neighbor’s places', () => {
    let state = fixture();
    city(state).development!.districts['sword-school'] = 1;
    const other = secondary(state);
    const recruit = { type: 'recruit', cityId: capitalId, kind: 'L' } as const;
    state = act(act(state, recruit), recruit);
    const [first, second] = jobs(state);
    expect([first.slot?.kind, second.slot?.kind]).toEqual(['sword-school', 'general']);
    const militia = { type: 'recruit', cityId: capitalId, kind: 'M' } as const;
    expect(actRealm(state, militia).state).toBe(state);
    state = act(state, { ...militia, queue: true });
    state = act(state, { ...militia, cityId: other.id });
    const waiting = jobs(state).at(-1)!;
    expect(waiting).toMatchObject({ status: 'waiting', refund: { gold: 0, reserves: 0 } });
    expect(waiting.paid).toBeUndefined();
    const freeBefore = cityFieldCapacity(city(state)) - army(state).units.length;
    expect(freeBefore).toBe(1);

    state = ownTurn(state);
    expect(jobs(state).map(({ id }) => id)).toEqual([second.id, waiting.id]);
    expect(jobs(state)[0]).toMatchObject({ status: 'ready', remainingTurns: 0, paid: second.paid, slot: { kind: 'sword-school' } });
    expect(jobs(state)[1]).toMatchObject({ status: 'active', remainingTurns: 1, paid: { gold: 35 }, slot: { kind: 'general' } });
    expect(jobs(state, other.id)).toHaveLength(0);
    expect(army(state, other.id).units[0].kind).toBe('M');
    const before = faction(state).gold;
    state = act(state, { type: 'disband', unitIds: [army(state).units[0].id] });
    expect(jobs(state).map(({ id }) => id)).toEqual([waiting.id]);
    expect(army(state).units.at(-1)?.kind).toBe('L');
    expect(faction(state).gold).toBe(before);
  });

  it('keeps waiting work free, passes an unsuitable head of the queue, and resumes paid work after a school reopens', () => {
    let state = fixture();
    city(state).development!.districts = { stables: 1, 'sword-school': 1 };
    const cavalry = { type: 'recruit', cityId: capitalId, kind: 'R' } as const;
    state = act(act(state, cavalry), cavalry);
    const money = faction(state).gold;
    state = act(state, { ...cavalry, queue: true });
    expect(faction(state).gold).toBe(money);
    state = act(state, { type: 'recruit', cityId: capitalId, kind: 'L' });
    expect(jobs(state).map(({ status }) => status)).toEqual(['active', 'active', 'waiting', 'active']);
    delete city(state).development!.districts.stables;
    state = ownTurn(state);
    expect(jobs(state).map(({ status, remainingTurns }) => [status, remainingTurns])).toEqual([['paused', 2], ['paused', 2], ['waiting', 2]]);
    city(state).development!.districts.stables = 1;
    state = ownTurn(state);
    expect(jobs(state).map(({ status, remainingTurns }) => [status, remainingTurns])).toEqual([['active', 1], ['active', 1], ['waiting', 2]]);
  });

  it('starts on receiving reserves without counting the turn on which the waiting order starts', () => {
    let state = fixture();
    faction(state).reserves = 0;
    const before = ownTurn(state);
    const quote = realmTrainingQuote(state, capitalId, { type: 'recruit', kind: 'M' });
    expect(quote).toMatchObject({ status: 'waiting' });
    expect(quote.readyTurn).toBeUndefined();
    state = act(state, { type: 'recruit', cityId: capitalId, kind: 'M', queue: true });
    expect(faction(state)).toMatchObject({ gold: 1000, reserves: 0 });
    state = ownTurn(state);
    expect(jobs(state)[0]).toMatchObject({ status: 'active', remainingTurns: 1, readyTurn: faction(state).turns + 1 });
    expect(army(state).units.some(({ kind }) => kind === 'M')).toBe(false);
    expect(faction(state)).toMatchObject({ gold: faction(before).gold - 35, reserves: faction(before).reserves - 8 });
    state = ownTurn(state);
    expect(army(state).units.at(-1)?.kind).toBe('M');
  });

  it('opens classes only at the completed local school and gives equal capacity to two schools I and one school II', () => {
    let state = fixture();
    const other = secondary(state);
    city(state).development!.districts['sword-school'] = 2;
    const spear = { kind: 'district', district: 'spear-school' } as const;
    expect(cityTrainingProjectEffect(other, spear)).toMatchObject({ specialtySlots: 1, landUnlocks: ['P'] });
    other.development!.districts['sword-school'] = 1;
    state = act(state, { type: 'build-city', cityId: other.id, project: spear });
    expect(realmTrainingQuote(state, other.id, { type: 'recruit', kind: 'P' }).status).toBe('unavailable');
    expect(realmTrainingQuote(state, other.id, { type: 'recruit', kind: 'L' }).status).toBe('start');
    state = ownTurn(ownTurn(state));
    expect(realmCityTraining(state, other.id).land.capacity).toBe(realmCityTraining(state, capitalId).land.capacity);
    expect(realmTrainingQuote(state, other.id, { type: 'recruit', kind: 'P' }).status).toBe('start');
    expect(realmTrainingQuote(state, capitalId, { type: 'recruit', kind: 'P' }).status).toBe('unavailable');
    expect(realmTrainingQuote(state, capitalId, { type: 'recruit', kind: 'H' }).status).toBe('start');
    expect(realmTrainingQuote(state, other.id, { type: 'recruit', kind: 'H' }).status).toBe('unavailable');
  });

  it('trains a full army’s existing militia after siege without changing its id, losses, or promotion', () => {
    let state = fixture();
    city(state).development!.districts['sword-school'] = 1;
    const unit = { ...army(state).units[0], kind: 'M' as const, strength: 70, battles: 2 };
    army(state).units[0] = unit;
    army(state).units.push({ id: 'fifth', kind: 'P', strength: 100 });
    expect(army(state).units.length).toBe(cityFieldCapacity(city(state)));
    const retrain = { type: 'retrain', cityId: capitalId, unitId: unit.id, kind: 'L' } as const;
    const quote = realmTrainingQuote(state, capitalId, { type: 'retrain', kind: 'L', unitId: unit.id });
    expect(quote).toMatchObject({ gold: 20, reserves: 4, turns: 1, source: { kind: 'M', strength: 70, battles: 2 } });
    state = act(state, retrain);
    expect(actRealm(state, { ...retrain, queue: true }).state).toBe(state);

    const defender = army(state);
    const gate = province(capitalId).gate;
    const invader = buildRealmArmy(state, 4, [gate[0] + 8, gate[1]], [{ id: 'hostile', kind: 'L', strength: 100 }], null);
    expect(declareWar(state.diplomacy, 4, 1).ok).toBe(true);
    invader.siegeCityId = capitalId;
    city(state).siegeArmyId = invader.id;
    const encounter = prepareRealmLandBattle(state, 'training-in-battle', invader, 'assault', defender, city(state))!;
    expect(encounter.battle.units.find(({ id }) => id === unit.id)).toMatchObject({ kind: 'M', strength: 70, battles: 2 });
    const simulated = createBattle(encounter.battle);
    const units = Object.fromEntries(simulated.units.map(({ id, strength }) => [id, id === unit.id ? 61 : strength]));
    simulated.tick = 40;
    simulated.result = { id: simulated.id, tick: simulated.tick, winner: 'defender', reason: 'withdrawal', units };
    state.pending = { ...encounter, phase: 'manual' };
    state = act(state, { type: 'apply-land-battle', battle: simulated });
    expect(army(state).units[0]).toMatchObject({ kind: 'M', strength: 61, battles: 3 });
    state = act(state, { type: 'dismiss-report' });
    city(state).siegeArmyId = invader.id;
    state = ownTurn(state);
    expect(jobs(state)[0]).toMatchObject({ status: 'paused', remainingTurns: 1 });
    city(state).siegeArmyId = null;
    state = ownTurn(state);
    expect(army(state).units[0]).toMatchObject({ id: unit.id, kind: 'L', strength: 61, battles: 3 });
    expect(army(state).units).toHaveLength(5);
    expect(realmUnitTraining(state, unit.id)).toBeUndefined();
  });

  it('returns only the unspent share on cancellation and drops a destroyed militia’s paid order without replacement', () => {
    let state = fixture();
    city(state).development!.districts.barracks = 1;
    const [survivor, destroyed] = army(state).units;
    survivor.kind = destroyed.kind = 'M';
    survivor.strength = 61;
    survivor.battles = 2;
    const train = { type: 'retrain', cityId: capitalId, kind: 'B' } as const;
    state = act(act(state, { ...train, unitId: survivor.id }), { ...train, unitId: destroyed.id });
    state = ownTurn(state);
    const [first, second] = jobs(state);
    expect(first).toMatchObject({ remainingTurns: 1, refund: { gold: 20, reserves: 2 } });
    const before = faction(state);
    state = act(state, { type: 'cancel-training', cityId: capitalId, orderId: first.id });
    expect(faction(state)).toMatchObject({ gold: before.gold + 20, reserves: before.reserves + 2 });
    expect(army(state).units.find(({ id }) => id === survivor.id)).toMatchObject({ kind: 'M', strength: 61, battles: 2 });
    state = act(state, { type: 'disband', unitIds: [destroyed.id] });
    expect(jobs(state).some(({ id }) => id === second.id)).toBe(false);
    state = ownTurn(state);
    expect(army(state).units.some(({ id }) => id === destroyed.id)).toBe(false);
  });

  it('drops unpaid training on departure and cancels paid training only with a successful confirmed move', () => {
    const prepare = () => {
      const state = fixture();
      city(state).development!.districts['sword-school'] = 1;
      const group = army(state);
      group.units[0].kind = 'M';
      return state;
    };
    const [x, z] = province(capitalId).gate;
    const move = (state: RealmState) => ({ type: 'march', armyId: army(state).id, target: [x + 2, z] } as const);
    const train = (state: RealmState) => ({ type: 'retrain', cityId: capitalId, kind: 'L', unitId: army(state).units[0].id } as const);

    let waiting = prepare();
    faction(waiting).reserves = 0;
    waiting = act(waiting, { ...train(waiting), queue: true });
    expect(jobs(waiting)[0]).toMatchObject({ status: 'waiting', refund: { gold: 0, reserves: 0 } });
    const departed = act(waiting, move(waiting));
    expect(jobs(departed)).toHaveLength(0);
    expect(faction(departed).gold).toBe(faction(waiting).gold);

    let active = prepare();
    active = act(active, train(active));
    const order = jobs(active)[0];
    expect(actRealm(active, move(active)).state).toBe(active);
    const confirmed = { ...move(active), cancelTrainingIds: [order.id] };
    expect(actRealm(active, { ...confirmed, target: [-999, -999] }).state).toBe(active);
    const moved = act(active, confirmed);
    expect(jobs(moved)).toHaveLength(0);
    expect(faction(moved).gold).toBe(faction(active).gold + order.refund.gold);
  });

  it('pauses two slipways and repairs through a saved blockade while militia still trains, then unlocks a barge locally', () => {
    let state = fixture();
    city(state).development!.level = 4;
    city(state).development!.portLevel = 2;
    const neighbor = city(state, 'P04');
    neighbor.owner = 1;
    neighbor.servicesTurn = state.turnSerial;
    neighbor.development = { level: 2, districts: {}, project: null, portLevel: 1 };
    const barge = { type: 'ship', kind: 'barge' } as const;
    expect(realmTrainingQuote(state, capitalId, barge)).toMatchObject({ status: 'unavailable', requirement: { kind: 'port', current: 2, level: 3 } });
    expect(cityTrainingProjectEffect(city(state), { kind: 'port' })).toMatchObject({ shipyardSlots: 1, shipUnlocks: ['barge'] });
    for (const kind of ['boat', 'swift'] as const) state = act(state, { type: 'recruit-ship', cityId: capitalId, kind });
    state = act(state, { type: 'recruit', cityId: capitalId, kind: 'M' });
    ensureCityProvision(city(state)).dockCondition = 61;
    state = act(state, { type: 'build-city', cityId: capitalId, project: { kind: 'repair-port' } });
    const opponent = state.fleets.find(({ faction }) => faction === 4)!;
    const home = opponent.position;
    const dock = province(capitalId).dock!;
    opponent.position = Array.from({ length: 16 }, (_, index): readonly [number, number] => [
      dock[0] + Math.cos(index * Math.PI / 8) * 5, dock[1] + Math.sin(index * Math.PI / 8) * 5,
    ]).find((point) => Number.isFinite(waterLineCost(point, dock)))!;
    expect(opponent.position).toBeDefined();
    expect(declareWar(state.diplomacy, 4, 1).ok).toBe(true);
    const damaged = fleetAtPort(state, capitalId, 1)!.ships[0];
    damaged.condition = 70;
    state.blockades.push({ fleetId: opponent.id, portId: capitalId });
    expect(actRealm(state, { type: 'repair-ship', cityId: capitalId, shipId: damaged.id }).state).toBe(state);
    state = ownTurn(JSON.parse(JSON.stringify(state)) as RealmState);
    expect(state.blockades).toHaveLength(1);
    expect(jobs(state).map(({ status, remainingTurns }) => [status, remainingTurns])).toEqual([['paused', 1], ['paused', 2]]);
    expect(city(state).development!.project?.remainingTurns).toBe(1);
    expect(army(state).units.at(-1)?.kind).toBe('M');
    expect(fleetAtPort(state, capitalId, 1)!.ships).toHaveLength(2);

    state.blockades = [];
    state.fleets.find(({ id }) => id === opponent.id)!.position = home;
    state = ownTurn(state);
    expect(jobs(state)[0]).toMatchObject({ status: 'active', remainingTurns: 1, paid: { gold: 85, reserves: 8 } });
    expect(fleetAtPort(state, capitalId, 1)!.ships).toHaveLength(3);
    expect(city(state).development!.project).toBeNull();
    state = act(state, { type: 'build-city', cityId: capitalId, project: { kind: 'port' } });
    expect(cityPortLevel(city(state))).toBe(2);
    state = ownTurn(ownTurn(ownTurn(state)));
    expect(fleetAtPort(state, capitalId, 1)!.ships.at(-1)?.kind).toBe('swift');
    expect(realmTrainingQuote(state, capitalId, barge)).toMatchObject({ status: 'start' });
    expect(realmTrainingQuote(state, neighbor.id, barge)).toMatchObject({ status: 'unavailable' });
  });

  it('removes pending and ready stock on capture while keeping the city and port infrastructure', () => {
    let state = fixture();
    city(state).development!.portLevel = 2;
    const fleet = fleetAtPort(state, capitalId, 1)!;
    fleet.ships.push({ id: 'third', kind: 'boat', condition: 100 }, { id: 'fourth', kind: 'boat', condition: 100 });
    state = act(state, { type: 'recruit-ship', cityId: capitalId, kind: 'boat' });
    state = act(state, { type: 'recruit-ship', cityId: capitalId, kind: 'swift' });
    state = ownTurn(state);
    expect(jobs(state).map(({ status }) => status)).toEqual(['ready', 'active']);
    const oldGold = faction(state).gold;
    transferRealmCity(state, city(state), 4, 'training-lost');
    expect(city(state)).toMatchObject({ owner: 4, development: { portLevel: 2 } });
    expect(jobs(state)).toHaveLength(0);
    expect(faction(state).gold).toBe(oldGold);
    expect(fleetAtPort(state, capitalId, 4)).toBeUndefined();
  });
});
