import { expect, it } from 'vitest';
import { atlas, imperialCapitalId, waterCost } from './atlas';
import { advanceDiplomacy, declareWar, diplomaticStatus, getDiplomaticPair, independenceAvailability, offerAgreement,
  proposeVassalage, relationship, respondToAgreement, respondVassalage, vassalageAvailability, vassalageBetween } from './diplomacy';
import { actRealm, createRealm, realmDiplomacyActor } from './realm';
import type { RealmConfig, RealmState } from './realm';
import { planRealmStart, realmStartRanges, realmStartRole } from './realm-start';

const scenario = (player = 1): RealmConfig => ({ player, campaignStart: { mode: 'scenario', seed: 0 } });
const random = (seed: number): RealmConfig => ({ player: 1, campaignStart: { mode: 'random', seed } });
const ownersOf = (state: RealmState) => Object.fromEntries(state.cities.map(({ id, owner }) => [id, owner]));

it('previews authored borders, live agreements and directional claims before the player takes the first turn', () => {
  const config = scenario(6);
  const preview = planRealmStart(config)!;
  expect(planRealmStart({ ...config, campaignStart: { mode: 'scenario', seed: 987 } })).toEqual(preview);
  const realm = createRealm(config);
  expect(ownersOf(realm)).toEqual(preview.owners);
  expect(realm.campaignStart).toEqual(preview.start);
  expect(realm.turn).toBe(6);
  expect(realm.queue).toEqual([...atlas.factions.map(({ id }) => id).filter((id) => id >= 6), 1, 2, 3, 4, 5]);
  expect(diplomaticStatus(realm.diplomacy, 2, 4)).toBe('war');
  expect(diplomaticStatus(realm.diplomacy, 3, 6)).toBe('peace');
  expect(getDiplomaticPair(realm.diplomacy, 4, 6)?.treaties[0].kind).toBe('alliance');
  expect(relationship(realm.diplomacy, 6, 3)).toBeLessThan(relationship(realm.diplomacy, 3, 6));
  expect(preview.start.disputes).toContainEqual(expect.objectContaining({ from: 6, against: 3, kind: 'port', provinceId: 'P09' }));
  expect(preview.start.disputes).toContainEqual(expect.objectContaining({ from: 2, against: 4, kind: 'border', provinceId: 'P14' }));
  expect(vassalageBetween(realm.diplomacy, 1, 2)).toEqual({ suzerain: 2, vassal: 1, sinceRound: 1 });
  expect(createRealm({ ...config, tutorial: true }).campaignStart).toBeUndefined();
  const duel = planRealmStart({ ...scenario(), opponents: [4] })!;
  expect(duel.start.disputes).toHaveLength(0);
  expect(duel.diplomacy.vassalages).toBeUndefined();
});

it('gives all eighteen minors one city, six majors six cities and keeps the legacy six states', () => {
  const preview = planRealmStart(scenario(9))!;
  expect(preview.roster).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
  expect(preview.roster.filter((id) => realmStartRole(id) === 'major')).toEqual([1, 2, 3, 4, 5, 6]);
  expect(new Set(atlas.factions.map(({ capital }) => capital)).size).toBe(24);
  expect(Object.values(preview.owners).filter((owner) => owner === null)).toHaveLength(6);
  for (const { id, capital } of atlas.factions) {
    const holdings = Object.keys(preview.owners).filter((province) => preview.owners[province] === id);
    expect(holdings).toContain(capital);
    expect(holdings).toHaveLength(id <= 6 ? 6 : 1);
    const dock = atlas.provinces.find(({ id }) => id === capital)!.dock;
    if (dock) expect(Number.isFinite(waterCost(dock))).toBe(true);
  }
  expect(diplomaticStatus(preview.diplomacy, 2, 8)).toBe('truce');
  expect(getDiplomaticPair(preview.diplomacy, 7, 9)?.treaties[0].kind).toBe('trade');
  expect(preview.start.disputes).toContainEqual(expect.objectContaining({ from: 6, against: 7, provinceId: 'P28' }));
  expect(createRealm({ player: 1 }).factions.map(({ id }) => id)).toEqual([1, 2, 3, 4, 5, 6]);
});

it('randomizes connected holdings and produces both outbreak and peaceful border disputes with the same roster', () => {
  const plans = Array.from({ length: 60 }, (_, seed) => planRealmStart(random(seed))!);
  const borders = new Set(plans.map(({ owners }) => JSON.stringify(owners)));
  const rollups = new Set<string>();
  expect(borders.size).toBeGreaterThan(45);
  for (const { roster, start, owners, diplomacy } of plans) {
    expect(roster).toHaveLength(24);
    expect(Object.values(owners).filter((id) => id !== null).length).toBeLessThanOrEqual(59);
    const counts: number[] = [];
    for (const id of roster) {
      const capital = atlas.factions.find((faction) => faction.id === id)!.capital;
      expect(owners[capital]).toBe(id);
      const holdings = Object.keys(owners).filter((province) => owners[province] === id);
      const [min, max] = realmStartRanges[start.roles[id]];
      expect(holdings.length).toBeGreaterThanOrEqual(min);
      expect(holdings.length).toBeLessThanOrEqual(max);
      counts.push(holdings.length);
      const reached = new Set([capital]);
      for (let n = 0; n < holdings.length; n++) for (const { from, to } of atlas.roads) {
        if (reached.has(from) && owners[to] === id) reached.add(to);
        if (reached.has(to) && owners[from] === id) reached.add(from);
      }
      expect(reached.size).toBe(holdings.length);
    }
    rollups.add(counts.join('/'));
    expect(owners[imperialCapitalId]).toBeNull();
    expect(Object.keys(owners)).toHaveLength(atlas.provinces.length);
    for (const pair of Object.values(diplomacy.pairs)) {
      const [a, b] = pair.parties;
      expect(diplomaticStatus(diplomacy, a, b)).toBe(diplomaticStatus(diplomacy, b, a));
      if (pair.status === 'war') { expect(pair.treaties).toHaveLength(0); expect(pair.truceThrough).toBeUndefined(); }
    }
    for (const { from, against, provinceId } of start.disputes) {
      expect(getDiplomaticPair(diplomacy, from, against)).toBeDefined();
      if (provinceId) expect(owners).toHaveProperty(provinceId);
    }
  }
  expect(rollups.size).toBeGreaterThan(30);
  expect(plans.some(({ diplomacy }) => diplomaticStatus(diplomacy, 1, 2) === 'war')).toBe(true);
  expect(plans.some(({ diplomacy, start }) => diplomaticStatus(diplomacy, 1, 2) === 'peace' && start.disputes.some(({ from, against, kind }) =>
    kind === 'border' && [from, against].includes(1) && [from, against].includes(2)))).toBe(true);
  expect(plans.some(({ diplomacy }) => Object.values(diplomacy.pairs).every(({ status }) => status !== 'war'))).toBe(true);
  const config = random(29);
  const preview = planRealmStart(config)!;
  const realm = createRealm(config);
  expect(ownersOf(realm)).toEqual(preview.owners);
  expect(realm.campaignStart).toEqual(preview.start);
  const restored = JSON.parse(JSON.stringify(realm)) as RealmState;
  expect(restored).toEqual(realm);
  const acknowledged = actRealm(restored, { type: 'acknowledge-campaign-start' }).state;
  expect(acknowledged.campaignStart?.briefingRead).toBe(true);
  expect(acknowledged.firstOrder).toBe(false);
  expect(ownersOf(acknowledged)).toEqual(preview.owners);
});

it('ends vassalage immediately on declaration even if the suzerain is at peace', () => {
  const state = createRealm(scenario());
  const noThirdParty = createRealm({ ...scenario(), opponents: [2] });
  expect(independenceAvailability(noThirdParty.diplomacy, 1, 2).ok).toBe(true);
  const alone = actRealm(noThirdParty, { type: 'independence', target: 2 }).state;
  expect(diplomaticStatus(alone.diplomacy, 1, 2)).toBe('war');
  expect(vassalageBetween(alone.diplomacy, 1, 2)).toBeUndefined();
  expect(declareWar(state.diplomacy, 1, 2).reason).toBe('vassalage');
  expect(getDiplomaticPair(actRealm(state, { type: 'acknowledge-campaign-start' }).state.diplomacy, 1, 2)?.status).toBe('peace');
  const { state: rebelling, error } = actRealm(state, { type: 'independence', target: 2 });
  expect(error).toBeUndefined();
  expect(ownersOf(rebelling)).toEqual(ownersOf(state));
  expect(rebelling.armies.map(({ id }) => id)).toEqual(state.armies.map(({ id }) => id));
  expect(diplomaticStatus(rebelling.diplomacy, 2, 1)).toBe('war');
  expect(vassalageBetween(rebelling.diplomacy, 1, 2)).toBeUndefined();
  expect(rebelling.diplomacy.history).toContainEqual(expect.objectContaining({ kind: 'independence-war', from: 1, to: 2 }));
  const diplomacy = JSON.parse(JSON.stringify(rebelling.diplomacy)) as RealmState['diplomacy'];
  expect(offerAgreement(diplomacy, 2, 1, 'truce').ok).toBe(true);
  expect(respondToAgreement(diplomacy, 1, diplomacy.pending!.id, true).ok).toBe(true);
  expect(vassalageBetween(diplomacy, 1, 2)).toBeUndefined();
  expect(diplomaticStatus(diplomacy, 2, 1)).toBe('truce');
  expect(vassalageBetween(advanceDiplomacy(rebelling.diplomacy, 2, [1, 3, 4, 5, 6]), 1, 2)).toBeUndefined();
});

it('lets minor and major states negotiate new roles and rejects direct or indirect cycles', () => {
  const state = createRealm(scenario(4));
  const source = state.diplomacy;
  expect(proposeVassalage(source, 5, 4, 'vassal').ok).toBe(true);
  expect(realmDiplomacyActor(state)).toBe(4);
  const id = source.pending!.id;
  const { state: accepted, error } = actRealm(state, { type: 'answer-vassalage', id, accept: true });
  expect(error).toBeUndefined();
  expect(vassalageBetween(accepted.diplomacy, 4, 5)).toEqual({ vassal: 5, suzerain: 4, sinceRound: 1 });
  expect(ownersOf(accepted)).toEqual(ownersOf(state));
  const diplomacy = accepted.diplomacy;
  advanceDiplomacy(diplomacy, 2);
  expect(vassalageAvailability(diplomacy, 5, 4).reason).toBe('vassal-cycle');
  expect(proposeVassalage(diplomacy, 5, 6, 'suzerain').ok).toBe(true);
  expect(respondVassalage(diplomacy, 6, diplomacy.pending!.id, true).ok).toBe(true);
  expect(vassalageAvailability(diplomacy, 6, 4).reason).toBe('vassal-cycle');
  expect(vassalageAvailability(diplomacy, 3, 5).reason).toBe('vassalage');
});
