import { expect, it } from 'vitest';
import { imperialCapitalId } from './atlas';
import { declareWar } from './diplomacy';
import { createRealm } from './realm';
import { province } from './realm-land';
import { buildRealmArmy, finishRealmPreparation, realmCityCanEnterWithoutBattle } from './realm-turn';

function siege(cityId: string, tutorial = false) {
  const state = createRealm({ player: 1, opponents: [4], tutorial });
  const attacker = state.armies.find(({ faction }) => faction === state.player)!;
  const home = state.cities.find(({ armyId }) => armyId === attacker.id);
  if (home) home.armyId = null;
  attacker.cityId = null;
  attacker.position = province(cityId).gate;
  attacker.siegeCityId = cityId;
  const city = state.cities.find(({ id }) => id === cityId)!;
  city.owner = 4;
  city.siegeArmyId = attacker.id;
  city.gate = 0;
  city.garrison = [{ id: 'garrison', kind: 'P', strength: 25, battles: 3 }];
  const defender = buildRealmArmy(state, 4, attacker.position, [{ id: 'relief', kind: 'H', strength: 45 }], cityId);
  city.armyId = defender.id;
  expect(declareWar(state.diplomacy, 1, 4).ok).toBe(true);
  const ledger = state.factions.find(({ id }) => id === 1)!.ledger!;
  const nextSiegeTick = () => finishRealmPreparation(state, ledger);
  return { state, city, attacker, defender, nextSiegeTick };
}

it('waits for the inner gate, then exhausts the garrison and the field army before the occupier can enter', () => {
  const { state, city, defender, nextSiegeTick } = siege(imperialCapitalId);
  city.flankGateDamage = { 'gate-inner-front': 90 };
  expect(realmCityCanEnterWithoutBattle(state, city)).toBe(false);
  nextSiegeTick();
  expect(city.flankGateDamage['gate-inner-front']).toBe(91);
  expect(city.garrison[0].strength).toBe(25);
  expect(defender.units[0].strength).toBe(45);

  nextSiegeTick();
  expect(city.garrison[0]).toMatchObject({ strength: 0 });
  expect(city.garrison[0].battles).toBeUndefined();
  expect(defender.units[0].strength).toBe(25);
  expect(realmCityCanEnterWithoutBattle(state, city)).toBe(false);

  nextSiegeTick();
  expect(realmCityCanEnterWithoutBattle(state, city)).toBe(false);
  nextSiegeTick();
  expect(state.armies).not.toContain(defender);
  expect(city.armyId).toBeNull();
  expect(city.owner).toBe(4);
  expect(realmCityCanEnterWithoutBattle(state, city)).toBe(true);
  expect(state.log.filter(({ type, provinceId }) => type === 'siege' && provinceId === city.id).at(-1)?.text).toContain('defenders surrendered');
});

it('applies extra attrition for a supporting blockade while the tutorial keeps its scripted siege', () => {
  const duel = siege('P01');
  const fleet = duel.state.fleets.find(({ faction }) => faction === 1)!;
  duel.state.blockades = [{ portId: duel.city.id, fleetId: fleet.id }];
  duel.city.garrison[0].strength = 60;
  duel.nextSiegeTick();
  expect(duel.city.garrison[0].strength).toBe(30);
  expect(duel.defender.units[0].strength).toBe(20);

  const lesson = siege('P03', true);
  lesson.nextSiegeTick();
  expect(lesson.city.garrison[0].strength).toBe(25);
  expect(lesson.defender.units[0].strength).toBe(45);
});

it('scales strategic bombardment by the strongest artillery crew without stacking batteries', () => {
  const { city, attacker, nextSiegeTick } = siege(imperialCapitalId);
  city.gate = 100;
  nextSiegeTick();
  const baseline = 100 - city.gate;
  city.gate = 100;
  attacker.units.push({ id: 'catapult', kind: 'CAT', strength: 100 }, { id: 'trebuchet', kind: 'TREB', strength: 50 });
  nextSiegeTick();
  expect(100 - city.gate).toBe(baseline + 8);
  city.gate = 100;
  attacker.units.find(({ id }) => id === 'trebuchet')!.strength = 100;
  nextSiegeTick();
  expect(100 - city.gate).toBe(baseline + 14);
});
