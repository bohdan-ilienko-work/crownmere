// pnpm --filter @crownmere/simulation exec vitest run --config benchmarks/siege.config.ts
// Add -t 'mirror' or -t 'P11' for a smaller set. Outcomes are observations, not prescribed winners.
import { afterAll, expect, it } from 'vitest';
import { autoResolveBattle, BATTLE_TICK_MS } from '../src/battle';
import type { LandUnitKind } from '../src/battle';
import { initialCityDevelopment } from '../src/realm-development';
import { prepareRealmLandBattle, province, realmBattleTerrain } from '../src/realm-land';
import { buildRealmArmy, initializeRealm, makeGarrison } from '../src/realm-turn';

const sites = [
  { id: 'P07', level: 1, walls: 0 },
  { id: 'P03', level: 2, walls: 0 },
  { id: 'P01', level: 3, walls: 1 },
  { id: 'P13', level: 4, walls: 2 },
  { id: 'P05', level: 5, walls: 3 },
  { id: 'P11', level: 6, walls: 3 },
];

const battles = ['mirror-foot', 'mirror-ballista', 'siege-train', 'superior'] as const;
const rows: { city: string; level: number; rings: string; matchup: string; size: string; winner: string;
  reason: string; seconds: number; firstOpening: number | null; wallAssignments: number }[] = [];

const troops = (side: string, kinds: LandUnitKind[]) => kinds.map((kind, i) => ({ id: side + i, kind, strength: 100 }));

for (const matchup of battles) for (const { id, level, walls } of sites) {
  it(`${matchup} ${id} L${level}`, () => {
    // Neither faction has a combat tradition. No officers, upgrades or reinforcements.
    const state = initializeRealm({ player: 2, opponents: [6] });
    state.armies = [];
    const city = state.cities.find(c => c.id === id)!;
    city.owner = 6;
    city.development = { ...initialCityDevelopment(id), level, districts: walls ? { walls } : {} };
    city.garrison = makeGarrison(id, 100, city.development);
    const field: LandUnitKind[] = [matchup === 'mirror-ballista' ? 'BAL' : 'L', 'B', 'H', 'B', 'P', 'L', 'B'];
    const patrol = field.slice(0, 8 - city.garrison.length);
    const defending = patrol.concat(city.garrison.map(u => u.kind));
    const attacking: LandUnitKind[] = matchup.startsWith('mirror') ? defending
      : ['RAM', 'P', 'L', 'BAL', 'B', 'ENG', 'H', 'B'];
    if (matchup === 'superior') attacking.push('H', 'P', 'B', 'BAL');

    // Use real campaign placement and the permanent guard's legitimate fortification shield.
    const gate = province(id).gate;
    const attacker = buildRealmArmy(state, 2, gate, troops('a', attacking), null);
    const defender = buildRealmArmy(state, 6, gate, troops('d', patrol), id);
    city.armyId = defender.id;
    city.siegeArmyId = attacker.id;
    attacker.siegeCityId = id;
    const encounter = prepareRealmLandBattle(state, id, attacker, 'assault', defender, city)!;
    const { battle } = encounter;
    battle.aiTemperaments = { attacker: 'balanced', defender: 'balanced' };
    expect(battle.reinforcements ?? []).toHaveLength(0);
    const roster = (side: 'attacker' | 'defender') => battle.units.filter(unit => unit.side === side)
      .map(({ kind, strength, morale, battles, rally }) => [kind, strength, morale, battles ?? 0, Boolean(rally)]).sort();
    expect(roster('defender')).toHaveLength(8);
    expect(roster('attacker')).toHaveLength(matchup === 'superior' ? 12 : 8);
    if (matchup.startsWith('mirror')) expect(roster('attacker')).toEqual(roster('defender'));
    const result = autoResolveBattle(battle, realmBattleTerrain(encounter));
    const breach = result.logs.find(e => e.type === 'gate-open' || e.type === 'wall-breach');
    const posts = new Set(battle.units.filter(u => u.initialWallStationId).map(u => u.id));
    for (const e of result.logs) if (e.type === 'order' && e.order.type === 'wall') posts.add(e.unitId);
    rows.push({ city: id, level, rings: battle.settlement!.fortifications?.layers?.map(l => l.material).join('/') ?? '-',
      matchup, size: `${attacking.length}v${defending.length}`, winner: result.result!.winner, reason: result.result!.reason,
      seconds: result.tick * BATTLE_TICK_MS / 1000, firstOpening: breach ? breach.tick * BATTLE_TICK_MS / 1000 : null,
      wallAssignments: posts.size });
  });
}

afterAll(() => {
  console.table(rows);
  for (const matchup of battles) {
    const group = rows.filter(r => r.matchup === matchup);
    if (group.length) console.log(matchup, 'defences', group.filter(r => r.winner === 'defender').length, '/', group.length,
      'timeouts', group.filter(r => r.reason === 'timeout').length);
  }
});
