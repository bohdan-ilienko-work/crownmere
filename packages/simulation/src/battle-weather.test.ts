import { describe, expect, it } from 'vitest';
import { provinceAt } from './atlas';
import { autoResolveBattle, battleUnitVisibleTo, configureBattleDeployment, createBattle, issueBattleOrder, stepBattle,
  type BattleSpec, type LandUnitKind } from './battle';
import { createBattleReplay, stepBattleReplay } from './battle-replay';
import { BATTLE_WEATHERS, type BattleWeather } from './battle-weather';
import { autoResolveNavalBattle, createNavalBattle, issueNavalOrder, stepNavalBattle, type NavalBattleSpec } from './naval-battle';
import { createRealm } from './realm';
import { enterRealmNavalBattle } from './realm-combat';
import { ensureCityProvision } from './realm-development';
import { prepareRealmLandBattle, province } from './realm-land';
import { realmBattleWeather } from './realm-weather';
import { createTacticalScenario, tacticalScenarios, tacticalScenarioWeather } from './tactical-scenarios';

const flat = { costAt: () => 1 };

function field(weather?: BattleWeather, kind: LandUnitKind = 'B', gap = 120): BattleSpec {
  return { id: 'plain', kind: 'field', size: [320, 180], approach: [1, 0], weather, units: [
    { id: 'a', side: 'attacker', position: [50, 90], strength: 100, kind },
    { id: 'd', side: 'defender', position: [50 + gap, 90], strength: 100, kind: 'L' },
  ] };
}

function sea(weather: BattleWeather, gap = 15): NavalBattleSpec {
  return { id: 'bay', size: [320, 180], field: { origin: [0, 0], size: [80, 45] },
    meeting: [160, 90], approach: [1, 0], weather, ships: [
      { id: 'a', side: 'attacker', position: [100, 90], condition: 100, kind: 'swift' },
      { id: 'd', side: 'defender', position: [100 + gap, 90], condition: 100, kind: 'barge' },
    ] };
}

describe('battle weather', () => {
  it('uses the preview in every category and accepts land and naval overrides', () => {
    expect(new Set(tacticalScenarios.map(({ id }) => tacticalScenarioWeather(id)))).toEqual(new Set(BATTLE_WEATHERS));
    expect(createTacticalScenario('fog-bay', 'defender', 'auto')?.pending).toMatchObject({ spec: { weather: 'mist' } });
    expect(createTacticalScenario('fog-bay', 'attacker', 'clear')?.pending).toMatchObject({ spec: { weather: 'clear' } });
    expect(createTacticalScenario('rice-bridge', 'attacker', 'snow')?.pending).toMatchObject({ battle: { weather: 'snow' } });
  });

  it('samples the local weather once per encounter, including saved overrides and nearby waters', () => {
    const realm = createRealm({ player: 1, opponents: [4] });
    realm.round = 9;
    const [attacker, defender] = realm.armies;
    attacker.position = [382, 113];
    defender.position = [388, 108];
    const site = provinceAt([385, 110.5])!;
    const city = realm.cities.find(c => c.id === site.id)!;
    Object.assign(ensureCityProvision(city), { weather: 'fog', weatherRound: realm.round });
    const first = prepareRealmLandBattle(realm, 'field', attacker, 'field', defender)!;
    expect(first.battle.weather).toBe('mist');
    ensureCityProvision(city).weather = 'flood';
    expect(first.battle.weather).toBe('mist');
    expect(prepareRealmLandBattle(realm, 'new', attacker, 'field', defender)?.battle.weather).toBe('rain');
    const fort = realm.cities.find(c => c.id === 'P03')!;
    Object.assign(ensureCityProvision(fort), { weather: 'frost', weatherRound: realm.round });
    attacker.position = [432, 71];
    attacker.cityId = null;
    expect(prepareRealmLandBattle(realm, 'castle', attacker, 'assault', undefined, fort)?.battle.weather).toBe('frost');

    const coast = createTacticalScenario('fog-bay', 'defender')!;
    coast.pending = null;
    coast.round = 8;
    const port = coast.cities.find(c => c.id === 'P55')!;
    Object.assign(ensureCityProvision(port), { weather: 'storm', weatherRound: coast.round });
    expect(realmBattleWeather(coast, province(port.id).dock!)).toBe('storm');
    enterRealmNavalBattle(coast, coast.fleets[0], coast.fleets[1], port.id);
    expect(coast.pending).toMatchObject({ spec: { weather: 'storm' } });
    coast.round++;
    expect(realmBattleWeather(coast, [500, 300])).toBe(realmBattleWeather(JSON.parse(JSON.stringify(coast)), [500, 300]));
  });

  it('slows wheels and horses in mud, spares dismounted troops and tires laden runners faster in heat', () => {
    const advance = (weather: BattleWeather | undefined, kind: LandUnitKind, dismount = false) => {
      const state = createBattle(field(weather, kind));
      if (dismount) expect(configureBattleDeployment(state, 'a', { type: 'dismount' })).toBe(true);
      expect(issueBattleOrder(state, 'a', { type: 'move', to: [145, 90] }, flat)).toBe(true);
      if (weather === 'drought') expect(issueBattleOrder(state, 'a', { type: 'pace', pace: 'run' })).toBe(true);
      for (let i = 0; i < 20; i++) stepBattle(state, flat, []);
      return { moved: state.units[0].position[0] - 50, fatigue: state.units[0].fatigue };
    };
    expect(advance('clear', 'RS')).toEqual(advance(undefined, 'RS'));
    expect(advance('rain', 'RS').moved).toBeCloseTo(17 * 0.88);
    expect(advance('rain', 'BAL').moved).toBeCloseTo(7 * 0.82);
    expect(advance('rain', 'RS', true).moved).toBeCloseTo(10);
    expect(advance('drought', 'H').fatigue).toBeGreaterThan(advance('drought', 'L').fatigue!);
  });

  it('delays an AI charge in drought and sends scouts to find unseen foes in mist', () => {
    const charge = (weather: BattleWeather) => {
      const state = createBattle({ ...field(weather, 'H', 33), tacticalRules: 'paced' });
      for (let i = 0; i < 6; i++) stepBattle(state, flat, ['attacker']);
      return state.units[0];
    };
    expect(charge('clear').pace).toBe('run');
    expect(charge('drought').pace).not.toBe('run');
    const spec = { ...field('mist', 'L', 160), tacticalRules: 'paced' } as const;
    const scout = createBattle(spec);
    stepBattle(scout, flat, ['attacker', 'defender']);
    expect(scout.units[0].order.type).toBe('move');
    expect(autoResolveBattle(spec, flat).result?.reason).not.toBe('timeout');
  });

  it('limits sight and excludes hidden targets from attack orders until a scout moves close', () => {
    const state = createBattle(field('mist'));
    const enemy = state.units[1];
    expect(battleUnitVisibleTo(state, enemy, 'attacker')).toBe(false);
    expect(issueBattleOrder(state, 'a', { type: 'attack', targetId: 'd' })).toBe(false);
    state.units[0].position = [150, 90];
    expect(battleUnitVisibleTo(state, enemy, 'attacker')).toBe(true);
    expect(battleUnitVisibleTo(state, enemy, 'attacker', { ...flat, forestAt: () => true })).toBe(false);
    state.units[0].position = [155, 90];
    expect(battleUnitVisibleTo(state, enemy, 'attacker', { ...flat, forestAt: () => true })).toBe(true);
  });

  it('changes ranged damage and reach without penalizing an archer fighting with a dagger', () => {
    const damage = (weather: BattleWeather, gap: number, kind: LandUnitKind = 'B') => {
      const state = createBattle(field(weather, kind, gap));
      for (let i = 0; i < 40; i++) stepBattle(state, flat, []);
      return 100 - state.units[1].strength;
    };
    expect(damage('clear', 50)).toBeGreaterThan(0);
    expect(damage('snow', 50)).toBe(0);
    expect(damage('storm', 30)).toBeLessThan(damage('clear', 30));
    expect(damage('storm', 9)).toBe(damage('clear', 9));
    expect(damage('frost', 9, 'RS')).toBeLessThan(damage('clear', 9, 'RS'));
  });

  it('requires ballistas to move closer to gates in mist', () => {
    const approach = (weather: BattleWeather) => {
      const state = createBattle({ ...field(weather, 'BAL', 90), kind: 'assault',
        gate: { position: [130, 90], courtyard: [160, 90], strength: 100 } });
      expect(issueBattleOrder(state, 'a', { type: 'gate' }, flat)).toBe(true);
      return state.pending[0].path.length;
    };
    expect(approach('clear')).toBe(0);
    expect(approach('mist')).toBeGreaterThan(0);
  });

  it('shortens ship contest distance and changes ship speeds by hull', () => {
    const sail = (weather: BattleWeather) => {
      const state = createNavalBattle(sea(weather));
      for (let i = 0; i < 20; i++) stepNavalBattle(state, flat, []);
      expect(issueNavalOrder(state, 'a', { type: 'move', to: [100, 150] }, flat)).toBe(true);
      expect(issueNavalOrder(state, 'd', { type: 'move', to: [115, 150] }, flat)).toBe(true);
      for (let i = 0; i < 20; i++) stepNavalBattle(state, flat, []);
      return state.ships;
    };
    expect(sail('clear')[0].condition).toBeLessThan(100);
    expect(sail('mist')[0].condition).toBe(100);
    const [swift, barge] = sail('storm');
    expect(swift.position[1] - 90).toBeCloseTo(22 * 0.7);
    expect(barge.position[1] - 90).toBeCloseTo(10 * 0.88);
  });

  it('replays AI orders and auto-resolved results in the same conditions', () => {
    const land = field('snow', 'B', 70);
    const water = sea('storm', 120);
    const ending = autoResolveBattle(land, flat);
    expect(createBattleReplay({ kind: 'land', state: createBattle({ ...land, weather: 'clear' }) },
      { kind: 'land', state: ending }, flat)).toBeNull();
    for (const replay of [
      createBattleReplay({ kind: 'land', state: createBattle(land) }, { kind: 'land', state: ending }, flat),
      createBattleReplay({ kind: 'naval', state: createNavalBattle(water) }, { kind: 'naval', state: autoResolveNavalBattle(water, flat) }, flat),
    ]) {
      while (replay?.status === 'running') stepBattleReplay(replay);
      expect(replay?.status).toBe('complete');
    }
  });
});
