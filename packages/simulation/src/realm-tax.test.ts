import { describe, expect, it } from 'vitest';
import { getDiplomaticPair, declareWar } from './diplomacy';
import { actRealm, createRealm, forecastRealmIncome } from './realm';
import { advanceCityProject, applyCityProjectResult, cityDevelopment, cityFoodUpkeep, damageCityDevelopment, ensureCityProvision,
  initialCityDevelopment } from './realm-development';
import { applyRealmFoodAndGrowth } from './realm-events';
import { province } from './realm-land';
import type { RealmAction, RealmState } from './realm-model';
import { applyRealmPlunderPopulation, prepareRealmBotTaxes, realmCityDamage, realmCityPopulation, realmCityTaxes, realmCityUnrest, realmFactionTaxes,
  realmPlunderPopulationLoss, realmTaxPolicy, recordRealmStructuralDamage } from './realm-tax';
import { advanceRealmTurn, buildRealmArmy } from './realm-turn';

const city = (state: RealmState, id = 'P01') => state.cities.find((item) => item.id === id)!;
const faction = (state: RealmState, id = 1) => state.factions.find((item) => item.id === id)!;

function send(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

describe('province taxes', () => {
  it('sets realm defaults and individual overrides, preserves treasury until payout and applies bulk reset', () => {
    let state = createRealm({ player: 1, opponents: [2] });
    const usual = forecastRealmIncome(state, 1);
    const startingGold = faction(state).gold;
    state = send(state, { type: 'set-tax-policy', rate: 'high' });
    let forecast = forecastRealmIncome(state, 1);
    expect(forecast.gold).toBeGreaterThan(usual.gold);
    expect(forecast.gold - usual.gold).toBe(forecast.taxDelta);
    expect(faction(state).gold).toBe(startingGold);
    expect(state.firstOrder).toBe(false);

    state = send(state, { type: 'set-city-tax', cityId: 'P01', rate: 'off' });
    expect(realmCityTaxes(state, city(state))).toMatchObject({ rate: 'off', override: 'off', gold: 0 });
    expect(realmCityTaxes(state, city(state, 'P02'))).toMatchObject({ rate: 'high' });
    expect(actRealm(state, { type: 'set-city-tax', cityId: 'P05', rate: 'high' }).state).toBe(state);
    expect(realmFactionTaxes(state)).toMatchObject({ rate: 'high', overrides: 1 });

    state = JSON.parse(JSON.stringify(state)) as RealmState;
    state = send(state, { type: 'set-tax-policy', rate: 'low' });
    expect(realmCityTaxes(state, city(state)).rate).toBe('off');
    state = send(state, { type: 'set-tax-policy', rate: 'off', resetCityOverrides: true });
    expect(realmFactionTaxes(state)).toMatchObject({ rate: 'off', overrides: 0, gold: 0 });
    forecast = forecastRealmIncome(state, 1);
    expect(forecast.taxGold).toBe(0);
    expect(forecast.portIncome).toBe(usual.portIncome);
    expect(forecast.reserves).toBe(usual.reserves);

    state = send(state, { type: 'set-city-tax', cityId: 'P01', rate: 'normal' });
    expect(realmCityTaxes(state, city(state)).override).toBe('normal');
    state = send(state, { type: 'set-city-tax', cityId: 'P01', rate: null });
    expect(realmCityTaxes(state, city(state)).rate).toBe('off');
  });

  it('uses the new policy in the next actual payout and applies pressure only on the owning turn', () => {
    let state = createRealm({ player: 1, opponents: [2] });
    state = send(state, { type: 'set-tax-policy', rate: 'high' });
    const cityBefore = structuredClone(city(state));
    advanceRealmTurn(state);
    expect(state.turn).toBe(2);
    expect(city(state).loyalty).toBe(cityBefore.loyalty);
    for (let turn = 0; turn < 3 && state.turn !== 1; turn++) advanceRealmTurn(state);
    expect(state.turn).toBe(1);
    expect(faction(state).ledger!.taxDelta).toBeGreaterThan(0);
    expect(realmCityPopulation(city(state))).toBeLessThan(realmCityPopulation(cityBefore));
    expect(realmCityTaxes(state, city(state)).loyalty).toBeLessThan(realmCityTaxes(state, cityBefore).loyalty);
    expect(realmCityUnrest(city(state))).toBeGreaterThan(0);
  });

  it('combines famine and taxation once per turn, then recovers after returning to a stable food supply', () => {
    let state = createRealm({ player: 1, opponents: [2] });
    state = send(state, { type: 'set-tax-policy', rate: 'high' });
    const town = city(state);
    const starting = realmCityTaxes(state, town);
    for (let turn = 0; turn < 4; turn++) {
      state.round += 1;
      faction(state).stock!.food = 0;
      applyRealmFoodAndGrowth(state, 1);
      const after = realmCityTaxes(state, town);
      expect(after.hunger).toBe(turn + 1);
      expect(applyRealmFoodAndGrowth(state, 1)).toEqual([]);
      expect(realmCityTaxes(state, town)).toEqual(after);
    }
    const hungry = realmCityTaxes(state, town);
    expect(hungry.loyalty).toBeLessThan(starting.loyalty - 20);
    expect(hungry.population).toBeLessThan(starting.population);
    expect(hungry.unrest).toBeGreaterThanOrEqual(80);
    expect(realmCityTaxes(state, town).growth).toBe(0);

    state = send(state, { type: 'set-tax-policy', rate: 'normal' });
    state.round += 1;
    faction(state).stock!.food = 200;
    applyRealmFoodAndGrowth(state, 1);
    const fed = realmCityTaxes(state, city(state));
    expect(fed.hunger).toBe(0);
    expect(fed.population).toBeGreaterThan(hungry.population);
    expect(fed.loyalty).toBeGreaterThan(hungry.loyalty);
    expect(fed.unrest).toBeLessThan(hungry.unrest);
  });

  it('normalizes unset saves and ownership changes without mutating previews or tutorial accounts', () => {
    const state = createRealm({ player: 1, opponents: [2] });
    const town = city(state);
    delete ensureCityProvision(town).population;
    delete town.loyalty;
    const snapshot = structuredClone(state);
    expect(realmCityTaxes(state, town)).toMatchObject({ rate: 'normal', loyalty: 78, unrest: 0 });
    expect(state).toEqual(snapshot);
    town.taxOverride = { owner: 1, rate: 'off' };
    town.owner = 2;
    expect(realmCityTaxes(state, town)).toMatchObject({ rate: 'normal', override: undefined });
    const loss = realmPlunderPopulationLoss(town);
    const previous = realmCityPopulation(town);
    expect(applyRealmPlunderPopulation(town)).toBe(loss);
    expect(realmCityPopulation(town)).toBe(previous - loss);

    const tutorial = createRealm({ player: 1, tutorial: true });
    expect(actRealm(tutorial, { type: 'set-tax-policy', rate: 'high' }).error).toBeDefined();
    expect(forecastRealmIncome(tutorial, 1).taxGold).toBeUndefined();
  });

  it('lets bots fund emergencies with taxes only when their cities are stable', () => {
    const state = createRealm({ player: 1, opponents: [2] });
    faction(state, 2).gold = 15;
    prepareRealmBotTaxes(state, 2);
    expect(realmTaxPolicy(state, 2)).toBe('high');
    city(state, 'P05').unrest = 78;
    prepareRealmBotTaxes(state, 2);
    expect(realmTaxPolicy(state, 2)).toBe('normal');
    faction(state, 2).gold = 200;
    prepareRealmBotTaxes(state, 2);
    expect(realmTaxPolicy(state, 2)).toBe('low');
  });

  it('uses the same food allocation for next-turn advice and the actual city provisioning', () => {
    const state = createRealm({ player: 1, opponents: [2] });
    for (const settlement of state.cities) if (settlement.owner === 1 && !['P01', 'P04'].includes(settlement.id)) settlement.owner = null;
    const town = city(state, 'P04');
    const garrison = cityDevelopment(town);
    garrison.level = 6;
    garrison.districts.walls = 3;
    town.unrest = 40;
    town.loyalty = 70;
    faction(state).stock!.food = cityFoodUpkeep(city(state));

    const townForecast = realmCityTaxes(state, town);
    expect(townForecast.expectedFoodShortage).toBe(cityFoodUpkeep(town));
    expect(townForecast.factors.some(({ id }) => id === 'food-shortage')).toBe(true);
    expect(realmCityTaxes(state, city(state)).expectedFoodShortage).toBe(0);

    for (let turn = 0; turn < 3; turn++) {
      advanceRealmTurn(state);
      if (state.turn === 1) break;
    }
    expect(state.turn).toBe(1);
    expect(town.loyalty).toBe(townForecast.loyalty + townForecast.loyaltyDelta);
    expect(town.unrest).toBe(townForecast.unrest + townForecast.unrestDelta);
  });

  it('explains recent capture, damage and rebuilding, while excluding ineligible troops and hidden enemies', () => {
    const state = createRealm({ player: 1, opponents: [2, 3] });
    const town = city(state);
    const gate = province(town.id).gate;
    faction(state).stock!.food = 200;
    getDiplomaticPair(state.diplomacy, 1, 2)!.treaties.push({ kind: 'alliance', signedRound: state.round });
    expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
    const ally = buildRealmArmy(state, 2, gate, [{ id: 'tax-ally', kind: 'L', strength: 70 }], null);
    const enemy = buildRealmArmy(state, 3, gate, [{ id: 'tax-enemy', kind: 'M', strength: 60 }], null);
    const scout = { id: 'tax-scout', faction: 1, position: gate, kind: 'ninja', movement: 80, experience: 0 } as const;
    state.agents = [scout];
    town.loyalty = 65;
    town.unrest = 38;
    town.conqueredRound = state.round;
    town.gate = 60;
    const intact = structuredClone(cityDevelopment(town));
    recordRealmStructuralDamage(town);
    damageCityDevelopment(town);

    const factors = () => Object.fromEntries(realmCityTaxes(state, town).factors.map((factor) => [factor.id, factor]));
    expect(factors()).toMatchObject({
      'food-supply': { loyalty: 1, unrest: -2 },
      'recent-conquest': { loyalty: -3, unrest: 5 },
      'friendly-army': { loyalty: 1, unrest: -2 },
      'allied-army': { loyalty: 1, unrest: -2 },
      'agent-presence': { loyalty: 1, unrest: -2 },
      'damaged-districts': { loyalty: -2, unrest: 4 },
      'damaged-defenses': { loyalty: -1, unrest: 2 },
    });
    expect(factors()['armed-resistance']).toBeUndefined();
    state.seen[1].push({ id: enemy.id, kind: 'army', owner: 3, position: gate, strength: 60, round: state.round, visible: true });
    expect(factors()['armed-resistance']).toMatchObject({ loyalty: -2, unrest: 5 });
    town.siegeArmyId = enemy.id;
    expect(factors().siege).toMatchObject({ loyalty: -2, unrest: 8 });
    expect(factors()['armed-resistance']).toBeUndefined();
    town.siegeArmyId = null;
    ally.held = true;
    state.agents[0].detainedBy = 3;
    expect(factors()['allied-army']).toBeUndefined();
    expect(factors()['agent-presence']).toBeUndefined();

    town.development = intact;
    town.gate = 100;
    state.round += 3;
    expect(factors()['recent-conquest']).toBeUndefined();
    expect(factors()['damaged-defenses']).toBeUndefined();
    expect(factors()['damaged-districts']).toBeUndefined();
    expect(factors()['intact-districts']).toMatchObject({ loyalty: 0, unrest: -1 });
    applyRealmFoodAndGrowth(state, 1);
    expect(town.structuralDamage).toBeUndefined();
  });
});

describe('visible province damage', () => {
  it('combines pre-plunder ranks with current port and irrigation conditions and clears on rebuild', () => {
    const town = city(createRealm({ player: 1, opponents: [2] }));
    town.development = {
      ...initialCityDevelopment(town.id), level: 5, districts: { barracks: 3, stables: 2 },
      portLevel: 3, marketLevel: 3, uniqueLevel: 2,
      provision: { growth: 0, hunger: 0, irrigation: 2 },
    };
    recordRealmStructuralDamage(town);
    const development = cityDevelopment(town);
    Object.assign(development, { level: 3, districts: { barracks: 2 }, portLevel: 2, marketLevel: 2, uniqueLevel: 1 });
    const provision = ensureCityProvision(town);
    Object.assign(provision, { irrigation: 1, irrigationCondition: 30, dockCondition: 40 });

    expect(realmCityDamage(town)).toEqual({
      keep: 2 / 5, barracks: 1 / 3, stables: 1, port: 0.6, market: 1 / 3, unique: 1 / 2, irrigation: 0.7,
    });
    applyCityProjectResult(town, { request: { kind: 'repair-port' }, target: 100 });
    applyCityProjectResult(town, { request: { kind: 'repair-irrigation' }, target: 100 });
    expect(realmCityDamage(town)).toMatchObject({ port: 1 / 3, irrigation: 1 / 2, stables: 1 });

    Object.assign(development, { level: 5, districts: { barracks: 3, stables: 2 }, portLevel: 3, marketLevel: 3, uniqueLevel: 2 });
    provision.irrigation = 2;
    expect(realmCityDamage(town)).toEqual({});
  });

  it('normalizes each gate, tower and wall section by its own intact hit points', () => {
    const town = city(createRealm({ player: 1, opponents: [2] }));
    town.development = { ...initialCityDevelopment(town.id), level: 5, districts: { walls: 3 } };
    town.gate = 72;
    expect(realmCityDamage(town)).toEqual({ walls: 0.28 });
    town.flankGateDamage = { 'gate-left': 39 };
    expect(realmCityDamage(town)).toEqual({ walls: 0.5 });
    town.fortificationDamage = { 'tower-inner-1': 102 };
    expect(realmCityDamage(town)).toEqual({ walls: 0.75 });
    town.fortificationDamage['section-outer-0-1'] = 99;
    expect(realmCityDamage(town)).toEqual({ walls: 1 });
    town.gate = 100;
    delete town.flankGateDamage;
    delete town.fortificationDamage;
    expect(realmCityDamage(town)).toEqual({});
  });

  it('forgives only the intentionally demolished quarter after the project completes', () => {
    const town = city(createRealm({ player: 1, opponents: [2] }));
    town.development = {
      ...initialCityDevelopment(town.id), level: 5, districts: { stables: 2 }, marketLevel: 2, uniqueLevel: 1,
    };
    recordRealmStructuralDamage(town);
    cityDevelopment(town).districts.stables = 1;
    expect(realmCityDamage(town)).toEqual({ stables: 0.5 });

    for (const district of ['stables', 'market', 'unique'] as const) {
      cityDevelopment(town).project = { request: { kind: 'demolish', district }, target: 0, remainingTurns: 1 };
      expect(advanceCityProject(town)).toBeDefined();
      expect(realmCityDamage(town)).toEqual({});
    }
    recordRealmStructuralDamage(town);
    expect(realmCityDamage(town)).toEqual({});
  });
});
