import { describe, expect, it } from 'vitest';
import { atlas } from './atlas';
import { LAND_UNITS } from './battle';
import { declareWar } from './diplomacy';
import { factionTraditionBonus, realmFactionTradition } from './faction-traditions';
import { NAVAL_SHIPS } from './naval';
import { actRealm, createRealm } from './realm';
import { realmAgentRecruitQuote, realmAgentVisionPoints, REALM_AGENT_RULES } from './realm-agents';
import { realmConstructionQuote } from './realm-construction';
import { cityFortification, cityProjectQuote, cityRecruitQuote, developmentIncome, ensureCityProvision } from './realm-development';
import { applyRealmFoodAndGrowth } from './realm-events';
import { realmSightAreas } from './realm-intel';
import { prepareRealmLandBattle, province } from './realm-land';
import type { RealmAction, RealmState } from './realm-model';
import { realmTrainingQuote } from './realm-training';
import { finishRealmPreparation, forecastRealmTrade, realmIncome } from './realm-turn';
import { provinceWeatherRules } from './realm-weather';

function factionStart(player: number) {
  const state = createRealm({ player, opponents: [1], campaignStart: { mode: 'scenario', seed: 0 } });
  const id = atlas.factions.find((faction) => faction.id === player)!.capital;
  const town = state.cities.find((city) => city.id === id)!;
  const house = state.factions.find((faction) => faction.id === player)!;
  house.gold = 1000;
  house.stock = { food: 100, timber: 100, stone: 100, iron: 100 };
  return { state, town, house };
}

function issue(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

describe('faction traditions', () => {
  it('covers the 24 atlas factions with individually named traditions', () => {
    const definitions = atlas.factions.map(({ id }) => realmFactionTradition(id));
    expect(definitions.every((entry) => entry?.amount && entry.amount > 0)).toBe(true);
    expect(new Set(definitions.map((entry) => entry?.name)).size).toBe(24);
    expect(new Set(definitions.map((entry) => entry?.effect)).size).toBe(24);
    expect(factionTraditionBonus(null, 'port-income')).toBe(0);
  });

  it('charges the discounted prices quoted for recruits, ships, agents and city projects', () => {
    const spear = factionStart(8);
    spear.town.development!.districts['spear-school'] = 1;
    const spearGold = Math.round(cityRecruitQuote(spear.town, 'P').gold * 0.94);
    expect(realmTrainingQuote(spear.state, spear.town.id, { type: 'recruit', kind: 'P' }).gold).toBe(spearGold);
    const trained = issue(spear.state, { type: 'recruit', cityId: spear.town.id, kind: 'P' });
    expect(trained.cities.find(({ id }) => id === spear.town.id)?.training?.[0].paid?.gold).toBe(spearGold);
    expect(trained.factions.find(({ id }) => id === 8)?.gold).toBe(1000 - spearGold);

    const ships = factionStart(24);
    const shipGold = Math.round(NAVAL_SHIPS.boat.gold * 0.94);
    expect(realmTrainingQuote(ships.state, ships.town.id, { type: 'ship', kind: 'boat' }).gold).toBe(shipGold);
    expect(issue(ships.state, { type: 'recruit-ship', cityId: ships.town.id, kind: 'boat' })
      .factions.find(({ id }) => id === 24)?.gold).toBe(1000 - shipGold);

    const agents = factionStart(19);
    const agentGold = Math.round(REALM_AGENT_RULES.lawyer.gold * 0.95);
    expect(realmAgentRecruitQuote(agents.state, agents.town.id, 'lawyer').gold).toBe(agentGold);
    expect(issue(agents.state, { type: 'recruit-agent', cityId: agents.town.id, kind: 'lawyer' })
      .factions.find(({ id }) => id === 19)?.gold).toBe(1000 - agentGold);

    const builders = factionStart(11);
    const project = { kind: 'market' } as const;
    const projectGold = Math.round(cityProjectQuote(builders.town, project)!.gold * 0.95);
    expect(realmConstructionQuote(builders.state, builders.town.id, project)).toMatchObject({ gold: projectGold, discount: 5 });
    expect(issue(builders.state, { type: 'build-city', cityId: builders.town.id, project })
      .factions.find(({ id }) => id === 11)?.gold).toBe(1000 - projectGold);
  });

  it('refreshes army, fleet and agent movement at the beginning of their turn', () => {
    expect(factionStart(12).state.armies.find(({ faction }) => faction === 12)?.movement).toBe(105);
    expect(factionStart(16).state.fleets.find(({ faction }) => faction === 16)?.movement).toBe(125);
    expect(factionStart(23).state.agents?.find(({ faction }) => faction === 23)?.movement).toBe(REALM_AGENT_RULES.ninja.movement + 5);
    const scouts = factionStart(7);
    expect(realmAgentVisionPoints(scouts.state, 7)).toEqual([{ position: province(scouts.town.id).gate, range: 13 }]);
  });

  it('adds port dues once to both the forecast and paid income', () => {
    const { state, town } = factionStart(9);
    const secondPort = state.cities.find(({ id }) => id === 'P27')!;
    secondPort.owner = 9;
    const trade = forecastRealmTrade(state, 9);
    const voyageIncome = trade.voyages.reduce((sum, { income }) => sum + income, 0);
    expect(trade.voyages.filter(({ income }) => income > 0)).toHaveLength(2);
    expect(trade.portIncome).toBe(voyageIncome + 3);
    expect(realmIncome(state, 9, true).portIncome).toBe(voyageIncome + 3);
    ensureCityProvision(town).dockCondition = 0;
    ensureCityProvision(secondPort).dockCondition = 0;
    expect(realmIncome(state, 9).portIncome).toBe(0);
  });

  it('extends city and fleet sight, with the night watch recovering part of the range lost to fog', () => {
    const watch = factionStart(10);
    expect(realmSightAreas(watch.state, 10)).toContainEqual({ point: province(watch.town.id).gate, faction: 10, range: 59 });
    const sailors = factionStart(14);
    expect(realmSightAreas(sailors.state, 14)).toContainEqual({ point: province(sailors.town.id).dock, faction: 14, range: 64 });
    const dusk = factionStart(18);
    const point = province(dusk.town.id).gate;
    expect(realmSightAreas(dusk.state, 18)).toContainEqual({ point, faction: 18, range: 55 });
    const climate = ensureCityProvision(dusk.town);
    climate.weather = 'fog';
    climate.weatherRound = dusk.state.round;
    expect(realmSightAreas(dusk.state, 18)).toContainEqual({
      point, faction: 18, range: Math.round(55 * provinceWeatherRules.fogSightFactor) + 3,
    });
  });

  it('counts timber-producing towns only up to the cap and excludes a besieged producer', () => {
    const { state } = factionStart(17);
    const ports = ['P04', 'P06', 'P10', 'P14', 'P18'].map((id) => state.cities.find((city) => city.id === id)!);
    ports.forEach((city) => { city.owner = 17; });
    const accounting = () => {
      const actual = developmentIncome(state, 17).production.timber;
      const baseline = developmentIncome({ ...state, cities: state.cities.map((city) => ({
        ...city, owner: city.owner === 17 ? 16 : city.owner,
      })) }, 16).production.timber;
      return actual - baseline;
    };
    expect(accounting()).toBe(3);
    ports.slice(0, 3).forEach((city) => { city.siegeArmyId = 'enemy'; });
    expect(accounting()).toBe(2);
  });

  it('applies growth only while supplied and repairs gates only outside siege', () => {
    const { state, town, house } = factionStart(13);
    state.round++;
    const baseline = structuredClone(state);
    const baselineTown = baseline.cities.find(({ id }) => id === town.id)!;
    for (const city of baseline.cities) if (city.owner === 1) city.owner = null;
    baselineTown.owner = 1;
    baseline.factions.find(({ id }) => id === 1)!.stock!.food = 100;
    applyRealmFoodAndGrowth(state, 13);
    applyRealmFoodAndGrowth(baseline, 1);
    expect(ensureCityProvision(town).growth).toBe(ensureCityProvision(baselineTown).growth + 2);
    state.round++;
    house.stock!.food = 0;
    const before = ensureCityProvision(town).growth;
    applyRealmFoodAndGrowth(state, 13);
    expect(ensureCityProvision(town).growth).toBeLessThan(before);

    const repairs = factionStart(21);
    repairs.town.gate = 10;
    finishRealmPreparation(repairs.state, realmIncome(repairs.state, 21));
    expect(repairs.town.gate).toBe(10 + cityFortification(repairs.town).repair + 5);
    repairs.town.gate = 10;
    repairs.town.siegeArmyId = 'enemy';
    finishRealmPreparation(repairs.state, realmIncome(repairs.state, 21));
    expect(repairs.town.gate).toBe(10);
  });

  it('reduces actual gate damage on a besieger’s turn', () => {
    const { state, town } = factionStart(20);
    expect(declareWar(state.diplomacy, 1, 20).ok).toBe(true);
    const besieger = state.armies.find(({ faction }) => faction === 1)!;
    besieger.siegeCityId = town.id;
    town.siegeArmyId = besieger.id;
    town.gate = 100;
    state.turn = 1;
    finishRealmPreparation(state, realmIncome(state, 1));
    const unreinforcedDamage = Math.max(10, 25 - cityFortification(town).siegeResistance);
    expect(town.gate).toBe(100 - unreinforcedDamage + 3);
  });

  it('applies the harvest tradition to working irrigation at an ore-producing capital', () => {
    const { state, town } = factionStart(22);
    const crop = ensureCityProvision(town);
    crop.irrigation = 1;
    const accounting = () => {
      const actual = developmentIncome(state, 22).production.food;
      const baseline = developmentIncome({ ...state, cities: [{ ...town, owner: 16 }] }, 16).production.food;
      return actual - baseline;
    };
    expect(accounting()).toBe(1);
    crop.irrigationCondition = 0;
    expect(accounting()).toBe(0);
  });

  it('grants morale to infantry archers only in the actual encounter', () => {
    const { state, town } = factionStart(15);
    const attacker = state.armies.find(({ faction }) => faction === 15)!;
    const defender = state.armies.find(({ faction }) => faction === 1)!;
    const point = province(town.id).gate;
    defender.position = [point[0] + 4, point[1] + 2];
    attacker.units = (['B', 'RB'] as const).map((kind) => ({ id: kind, kind, strength: 100 }));
    const battle = prepareRealmLandBattle(state, 'test', attacker, 'field', defender)?.battle;
    expect(battle?.units.find(({ id }) => id === 'B')?.morale).toBe(LAND_UNITS.B.morale + 3);
    expect(battle?.units.find(({ id }) => id === 'RB')?.morale).toBe(LAND_UNITS.RB.morale);
  });
});
