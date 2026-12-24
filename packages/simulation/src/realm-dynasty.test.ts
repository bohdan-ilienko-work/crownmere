import { expect, it } from 'vitest';
import { tacticalToWorld } from './atlas';
import { createBattle, withdrawBattleSide } from './battle';
import { assignHero, heroForGroup, realmFoundingCommanders } from './heroes';
import { declareWar } from './diplomacy';
import { actRealm, createRealm, realmCommanderAssignments } from './realm';
import {
  changeRealmHonor, initializeRealmDynasties, isRealmHostageEligible, prepareRealmDynastyTurn, quoteRealmHostage,
  realmDynastyView, realmFoundingRuler, realmHostageCandidates, realmHostages, realmReleaseExpiredHostages, realmRulerProfile,
  recordRulerBattleDeath, releaseRealmHostage, takeRealmHostage,
} from './realm-dynasty';
import type { RealmState } from './realm-model';
import type { RealmAction } from './realm-model';
import { province } from './realm-land';

const faction = (state: RealmState, id: number) => state.factions.find((faction) => faction.id === id)!;
const army = (state: RealmState, id: number) => state.armies.find(({ faction }) => faction === id)!;
const family = (state: RealmState, id: number) => state.dynasties!.find(({ factionId }) => factionId === id)!;
const ruler = (state: RealmState, id: number) => family(state, id).members.find((member) => member.id === family(state, id).rulerId)!;

function nextYear(state: RealmState, id: number) {
  state.round++;
  faction(state, id).turns++;
  prepareRealmDynastyTurn(state, id);
}

function play(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function putRulerInCommand(state: RealmState, groupId = army(state, state.player).id) {
  const member = ruler(state, state.player);
  return play(state, { type: 'appoint', groupId, heroId: `${member.id}/command` });
}

it('derives deterministic public rulers for legacy saves without exposing private household records', () => {
  const legacy = createRealm({ player: 1, opponents: [2, 4] });
  delete legacy.dynasties;
  const before = JSON.stringify(legacy);
  const preview = realmRulerProfile(legacy, 4);
  expect(preview).toMatchObject({ name: 'Greywing', temperament: 'deceitful', honor: 44, regent: false });
  expect(preview).toEqual(realmFoundingRuler(4));
  expect(realmDynastyView(legacy, 1, 4)).toMatchObject({ ruler: preview, heir: { age: 12 } });
  expect(realmDynastyView(legacy, 1, 4)?.members).toBeUndefined();
  expect(JSON.stringify(legacy)).toBe(before);
  initializeRealmDynasties(legacy);
  expect(realmRulerProfile(legacy, 4)).toEqual(preview);
  expect(realmDynastyView(legacy, 4, 4)?.members?.some(({ role, age }) => role === 'spouse' && age >= 18)).toBe(true);
  expect((legacy as RealmState).dynasties?.map(({ factionId }) => factionId)).toEqual([1, 2, 4]);
  const tutorial = createRealm({ player: 1, tutorial: true });
  initializeRealmDynasties(tutorial);
  expect(realmRulerProfile(tutorial, 1)).toBeUndefined();
  expect(tutorial.dynasties).toBeUndefined();
});

it('ages only on a new own turn, records natural succession, and keeps public honor bounded', () => {
  const state = createRealm({ player: 1, opponents: [4] });
  initializeRealmDynasties(state);
  const king = ruler(state, 1);
  king.age = king.lifespan - 2;
  const heir = realmDynastyView(state, 1, 1)!.heir!;
  nextYear(state, 1);
  prepareRealmDynastyTurn(state, 1);
  expect(king.age).toBe(king.lifespan - 1);
  expect(king.death).toBeUndefined();
  expect(changeRealmHonor(state, 1, 200, 'The promise was fulfilled')).toBe(100);
  expect(realmRulerProfile(state, 1)?.honor).toBe(100);
  expect(state.log.at(-1)).toMatchObject({ faction: 1, text: expect.stringContaining('Honor +24') });
  expect(changeRealmHonor(state, 1, -500)).toBe(0);
  nextYear(state, 1);
  expect(king.death).toEqual({ cause: 'age', round: state.round });
  expect(realmRulerProfile(state, 1)).toMatchObject({ id: heir.id, regent: false });
  expect(family(state, 1).succession.at(-1)).toMatchObject({ from: king.id, to: heir.id, reason: 'son' });
});

it('uses actual escort destruction for succession, freeing and replacing the dead commander only once', () => {
  const state = putRulerInCommand(createRealm({ player: 1, opponents: [4] }));
  const founder = ruler(state, 1);
  const heroId = army(state, 1).commanderId;
  const heir = realmDynastyView(state, 1, 1)!.heir!;
  expect(founder.commanderId).toBe(heroId);
  expect(recordRulerBattleDeath(state, { factionId: 1, heroId, battleId: 'assault-1', remaining: 1 })).toBe(false);
  expect(recordRulerBattleDeath(state, { factionId: 1, heroId: 'ordinary-commander', battleId: 'assault-1', remaining: 0 })).toBe(false);
  expect(recordRulerBattleDeath(state, { factionId: 1, heroId, battleId: 'assault-1', remaining: 0 })).toBe(true);
  expect(founder.death).toEqual({ cause: 'battle', round: state.round, battleId: 'assault-1' });
  expect(ruler(state, 1).id).toBe(heir.id);
  expect(state.heroes.heroes.some(({ id }) => id === heroId)).toBe(false);
  const newHero = state.heroes.heroes.find(({ id }) => id === army(state, 1).commanderId)!;
  expect(newHero).toMatchObject({ name: heir.name, groupId: army(state, 1).id });
  const replayed = JSON.parse(JSON.stringify(state)) as RealmState;
  expect(recordRulerBattleDeath(replayed, { factionId: 1, heroId, battleId: 'assault-1', remaining: 0 })).toBe(false);
  expect(family(replayed, 1).succession).toHaveLength(1);
});

it('treats a routed ruling escort differently from a destroyed one through the real campaign battle outcome', () => {
  const opening = createRealm({ player: 1, opponents: [4] });
  let state = putRulerInCommand(opening);
  const royalArmy = army(state, 1);
  royalArmy.movement = army(opening, 1).movement;
  const target = province('P03');
  state = play(state, { type: 'march', armyId: royalArmy.id, target: target.gate });
  state = play(state, { type: 'assault', armyId: royalArmy.id, cityId: target.id });
  state = play(state, { type: 'answer-battle', choice: 'manual' });
  const pending = state.pending;
  if (pending?.kind !== 'land') throw new Error('Expected the royal assault');
  const original = realmRulerProfile(state, 1);
  const simulateEscort = (strength: number) => {
    const tactical = createBattle(pending.battle);
    const escort = tactical.units.find((unit) => unit.commander?.id === royalArmy.commanderId)!;
    escort.strength = strength;
    escort.routed = true;
    withdrawBattleSide(tactical, 'attacker');
    return play(state, { type: 'apply-land-battle', battle: tactical });
  };
  const routed = simulateEscort(1);
  expect(realmRulerProfile(routed, 1)).toEqual(original);
  expect(routed.log.filter(({ type }) => type === 'battle').at(-1)?.battleReport?.rulerFallen).toBeUndefined();
  const defeated = simulateEscort(0);
  expect(realmRulerProfile(defeated, 1)?.id).not.toBe(original?.id);
  expect(family(defeated, 1).members.find(({ id }) => id === original?.id)?.death?.battleId).toBe(pending.id);
  expect(defeated.log.filter(({ type }) => type === 'battle').at(-1)?.battleReport).toMatchObject({
    id: pending.id, kind: 'land', rulerFallen: true, point: pending.point, cityId: target.id,
  });
});

it('appoints the spouse as regent for a younger son and passes rule on adulthood after restore', () => {
  let state = putRulerInCommand(createRealm({ player: 2, opponents: [3] }));
  const child = realmDynastyView(state, 2, 2)!.heir!;
  expect(child.age).toBe(14);
  expect(recordRulerBattleDeath(state, { factionId: 2, heroId: army(state, 2).commanderId, battleId: 'field-1', remaining: 0 })).toBe(true);
  expect(realmRulerProfile(state, 2)).toMatchObject({ name: 'Goldspeck', regent: true });
  expect(realmDynastyView(state, 2, 2)?.heir?.id).toBe(child.id);
  expect(state.heroes.heroes.find(({ id }) => id === army(state, 2).commanderId)?.groupId).toBe(army(state, 2).id);
  state = JSON.parse(JSON.stringify(state)) as RealmState;
  for (let year = 0; year < 3; year++) nextYear(state, 2);
  expect(realmRulerProfile(state, 2)?.regent).toBe(true);
  nextYear(state, 2);
  expect(realmRulerProfile(state, 2)).toMatchObject({ id: child.id, age: 18, regent: false });
  expect(family(state, 2).succession.map(({ reason }) => reason)).toEqual(['spouse-regent', 'majority']);
  for (let year = 0; year < 8; year++) nextYear(state, 2);
  const children = family(state, 2).members.filter(({ parentId }) => parentId === child.id);
  expect(children.map(({ age }) => age)).toEqual([3, 0]);
  expect(new Set(family(state, 2).members.map(({ name }) => name)).size).toBe(family(state, 2).members.length);
});

it('uses the best surviving general when no son can take the throne', () => {
  const state = putRulerInCommand(createRealm({ player: 1, opponents: [4] }));
  const general = assignHero(state.heroes, { profession: 'general', factionId: 1, ownTurn: 1, groupId: 'reserve-formation' })!;
  general.experience = 7;
  for (const member of family(state, 1).members.filter(({ role }) => role === 'son')) {
    member.death = { cause: 'age', round: state.round };
  }
  const oldCommander = army(state, 1).commanderId;
  expect(recordRulerBattleDeath(state, { factionId: 1, heroId: oldCommander, battleId: 'field-2', remaining: 0 })).toBe(true);
  expect(ruler(state, 1)).toMatchObject({ role: 'general', commanderId: general.id, name: general.name });
  expect(family(state, 1).succession.at(-1)?.reason).toBe('general');
  expect(army(state, 1).commanderId).not.toBe('');
});

it('starts with three distinct characters and preserves identity, skills and honor when a veteran admiral succeeds', () => {
  const state = createRealm({ player: 1, opponents: [4] });
  const { general, admiral } = realmFoundingCommanders(1)!;
  const founder = ruler(state, 1);
  const fleet = state.fleets.find(({ faction }) => faction === 1)!;
  const navalOfficer = heroForGroup(state.heroes, fleet.id)!;
  expect(new Set([founder.name, general, admiral]).size).toBe(3);
  expect(navalOfficer.name).toBe(admiral);
  expect(heroForGroup(state.heroes, army(state, 1).id)?.name).toBe(general);
  navalOfficer.experience = 7;
  navalOfficer.skills.profession = 2;
  founder.age = founder.lifespan - 1;
  for (const member of family(state, 1).members.filter(({ role }) => role === 'son')) {
    member.death = { cause: 'age', round: state.round };
  }
  nextYear(state, 1);
  expect(ruler(state, 1)).toMatchObject({ role: 'admiral', commanderId: navalOfficer.id, name: admiral });
  expect(family(state, 1).succession.at(-1)?.reason).toBe('admiral');
  expect(heroForGroup(state.heroes, fleet.id)).toMatchObject({ id: navalOfficer.id, experience: 7, skills: { profession: 2 } });
  expect(realmRulerProfile(state, 1)!.honor).toBeGreaterThan(0);
});

it('moves the same experienced officer between army and navy through a friendly port', () => {
  let state = createRealm({ player: 1, opponents: [4] });
  const field = army(state, 1);
  const fleet = state.fleets.find(({ faction }) => faction === 1)!;
  const hero = heroForGroup(state.heroes, field.id)!;
  Object.assign(hero, { experience: 7, skills: { profession: 1, logistics: 1 }, traitCompleted: true, neutralCredit: 2 });
  const dock = fleet.position;
  fleet.position = [dock[0], dock[1] + 4];
  expect(actRealm(state, { type: 'appoint', groupId: fleet.id, heroId: hero.id }).error).toBeTruthy();
  fleet.position = dock;
  expect(realmCommanderAssignments(state, fleet.id)).toEqual(expect.arrayContaining([expect.objectContaining({ hero, profession: 'admiral', from: field })]));
  state = play(state, { type: 'appoint', groupId: fleet.id, heroId: hero.id });
  expect(army(state, 1)).toMatchObject({ commanderId: '', movement: 0 });
  expect(state.fleets.find(({ id }) => id === fleet.id)).toMatchObject({ commanderId: hero.id, movement: 0 });
  expect(heroForGroup(state.heroes, fleet.id)).toEqual({ ...hero, profession: 'admiral', groupId: fleet.id });
  expect(actRealm(state, { type: 'appoint', groupId: field.id, heroId: hero.id }).error).toBeTruthy();
  army(state, 1).movement = 10;
  state.fleets.find(({ id }) => id === fleet.id)!.movement = 10;
  state = play(JSON.parse(JSON.stringify(state)), { type: 'appoint', groupId: field.id, heroId: hero.id });
  expect(heroForGroup(state.heroes, field.id)).toEqual(hero);
  expect(heroForGroup(state.heroes, fleet.id)).toBeUndefined();
  expect(state.heroes.heroes.filter(({ id }) => id === hero.id)).toHaveLength(1);
});

it('allows a reigning shogun to lead a fleet and succeeds him if his ships are lost in a resolved battle', () => {
  let state = createRealm({ player: 1, opponents: [4] });
  const fleetId = state.fleets.find(({ faction }) => faction === 1)!.id;
  state = putRulerInCommand(state, fleetId);
  const fleet = state.fleets.find(({ id }) => id === fleetId)!;
  const enemy = state.fleets.find(({ faction }) => faction === 4)!;
  const shogun = realmRulerProfile(state, 1)!;
  expect(heroForGroup(state.heroes, fleetId)).toMatchObject({ name: shogun.name, profession: 'admiral' });
  expect(declareWar(state.diplomacy, 1, 4).ok).toBe(true);
  fleet.position = [360, 160];
  fleet.movement = 30;
  enemy.position = [360, 167];
  state.seen[1] = [{ id: enemy.id, owner: 4, position: enemy.position, kind: 'fleet', round: state.round, visible: true, strength: 200 }];
  state = play(state, { type: 'engage-fleet', fleetId, targetId: enemy.id });
  state = play(state, { type: 'answer-battle', choice: 'auto' });
  if (state.pending?.kind !== 'naval') throw new Error('Expected the shogun’s sea battle');
  const { id, spec } = state.pending;
  const result = play(state, { type: 'apply-naval-battle', result: { id, winner: 'defender', reason: 'destroyed', tick: 20,
    ships: Object.fromEntries([...fleet.ships.map(({ id }) => [id, 0]), ...enemy.ships.map(({ id }) => [id, 80])]),
  } });
  expect(family(result, 1).members.find((member) => member.id === shogun.id)?.death).toMatchObject({ cause: 'battle', battleId: id });
  expect(realmRulerProfile(result, 1)?.id).not.toBe(shogun.id);
  expect(result.heroes.heroes.some(({ id: heroId }) => heroId === fleet.commanderId)).toBe(false);
  const entry = result.log.filter(({ type }) => type === 'battle').at(-1);
  expect(entry).toMatchObject({ visibleTo: [1, 4], battleReport: {
    id, kind: 'naval', rulerFallen: true, winner: 'defender', attacker: 1, defender: 4, point: tacticalToWorld(spec.meeting, spec.field),
  } });
  expect(entry?.battleReport?.units.find(({ id }) => id === fleet.ships[0].id)).toMatchObject({ status: 'sunk', lost: 1, remaining: 0 });
  expect(entry?.battleReport?.units.every(({ kills }) => kills === undefined)).toBe(true);
});

it('guards hostage transfers, shows custody only to the involved factions, and releases on expiry', () => {
  const state = createRealm({ player: 1, opponents: [2, 4] });
  initializeRealmDynasties(state);
  const current = ruler(state, 1);
  const heir = realmDynastyView(state, 1, 1)!.heir!;
  const kin = realmHostageCandidates(state, 1).find(({ role }) => role === 'kin')!;
  const minor = family(state, 1).members.find(({ age }) => age < 18)!;
  for (const id of [current.id, heir.id, minor.id]) {
    expect(quoteRealmHostage(state, 1, 2, id)).toBeTruthy();
    expect(isRealmHostageEligible(state, 1, id)).toBe(false);
  }
  expect(quoteRealmHostage(state, 1, 1, kin.id)).toBeTruthy();
  expect(takeRealmHostage(state, 1, 2, kin.id, state.round)).toBe(false);
  const deadline = state.round + 2;
  expect(takeRealmHostage(state, 1, 2, kin.id, deadline)).toBe(true);
  expect(takeRealmHostage(state, 1, 4, kin.id, deadline)).toBe(false);
  expect(releaseRealmHostage(state, kin.id, 4)).toBe(false);
  expect(realmHostages(state, 1)).toEqual(realmHostages(state, 2));
  expect(realmHostages(state, 2)).toEqual([expect.objectContaining({ id: kin.id, factionId: 1, holder: 2, releaseRound: deadline })]);
  expect(realmHostages(state, 4)).toEqual([]);
  expect(realmDynastyView(state, 4, 1)?.members).toBeUndefined();
  state.round = deadline;
  realmReleaseExpiredHostages(state);
  expect(realmHostages(state, 2)).toEqual([]);
  expect(isRealmHostageEligible(state, 1, kin.id)).toBe(true);
});
