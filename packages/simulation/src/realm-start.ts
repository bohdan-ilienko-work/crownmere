import { atlas, imperialCapitalId } from './atlas';
import type { Province } from './atlas';
import { createDiplomacy, getDiplomaticPair, recordDiplomaticEvent, recordDiplomaticMemory, treatyPartner, vassalageBetween,
  vassalageAvailability } from './diplomacy';
import type { DiplomaticStatus, DiplomacyState, PeaceTreaty } from './diplomacy';
import type { RealmConfig } from './realm-model';

export type RealmStartMode = 'scenario' | 'random';
export type RealmStartRole = 'major' | 'minor';
export interface RealmStartOptions { mode: RealmStartMode; seed: number }
export interface RealmStartDispute {
  id: string;
  from: number;
  against: number;
  kind: 'border' | 'port' | 'history';
  provinceId?: string;
  text: string;
}
export interface RealmStartRecord extends RealmStartOptions {
  roles: Record<number, RealmStartRole>;
  disputes: RealmStartDispute[];
  briefingRead?: true;
}

export interface RealmStartPlan {
  start: RealmStartRecord;
  roster: number[];
  owners: Record<string, number | null>;
  diplomacy: DiplomacyState;
}

// Both modes share map roles. Only the opening allotment uses these labels.
export const realmStartRanges: Readonly<Record<RealmStartRole, readonly [number, number]>> = { major: [5, 7], minor: [1, 1] };
const majorFactions = [1, 2, 3, 4, 5, 6];
export const realmStartRole = (id: number): RealmStartRole => majorFactions.includes(id) ? 'major' : 'minor';
const legacyFactions = [1, 2, 3, 4, 5, 6];
const scenarioHoldings: Readonly<Record<number, readonly string[]>> = {
  1: ['P01', 'P02', 'P04', 'P30', 'P31', 'P51'],
  2: ['P05', 'P06', 'P07', 'P08', 'P36', 'P39'],
  3: ['P09', 'P10', 'P12', 'P42', 'P43', 'P57'],
  4: ['P13', 'P14', 'P15', 'P16', 'P56', 'P59'],
  5: ['P17', 'P18', 'P19', 'P20', 'P34', 'P52'],
  6: ['P21', 'P22', 'P23', 'P24', 'P32', 'P33'],
};

export function selectRealmOpponents(player: number, explicit: number[] = [], count = explicit.length || 5, fullRoster = false): number[] {
  const enabled = fullRoster || count >= legacyFactions.length || !legacyFactions.includes(player) || explicit.some((id) => !legacyFactions.includes(id))
    ? atlas.factions.map(({ id }) => id) : legacyFactions;
  const candidates = enabled.filter((id) => id !== player);
  const desired = Math.min(candidates.length, Math.max(1, Math.trunc(count) || 1));
  const picked = [...new Set(explicit.filter((id) => candidates.includes(id)))].slice(0, desired);
  const size = enabled.length;
  const clockwise = (id: number) => (id - player + size) % size;
  const spacing = (a: number, b: number) => Math.min(Math.abs(a - b), size - Math.abs(a - b));
  while (picked.length < desired) {
    const chosen = [player, ...picked];
    const rank = (id: number) => Math.min(...chosen.map((other) => spacing(id, other)));
    const [available] = candidates.filter((id) => !picked.includes(id)).sort((a, b) => rank(b) - rank(a) || clockwise(a) - clockwise(b));
    picked.push(available);
  }
  return picked;
}

function seededRandom(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6D2B79F5) >>> 0;
    let mixed = Math.imul(value ^ (value >>> 15), value | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

type Owners = RealmStartPlan['owners'];
type Adjacency = Map<string, Set<string>>;
const vacant = (): Owners => Object.fromEntries(atlas.provinces.map(({ id }) => [id, null]));
const provincesById = new Map(atlas.provinces.map((site) => [site.id, site]));
const homeOf = (faction: number) => atlas.factions.find(({ id }) => id === faction)!.capital;
const dist = ([x, y]: Province['gate'], [a, b]: Province['gate']) => Math.hypot(x - a, y - b);

function roadNeighbors(): Adjacency {
  const neighbors: Adjacency = new Map(atlas.provinces.map(({ id }) => [id, new Set<string>()]));
  for (const { from, to } of atlas.roads) {
    if (provincesById.get(from)?.landmassId !== provincesById.get(to)?.landmassId) continue;
    neighbors.get(from)?.add(to);
    neighbors.get(to)?.add(from);
  }
  return neighbors;
}

function scenarioOwners(roster: readonly number[]) {
  const owners = vacant();
  for (const faction of roster) {
    for (const id of authoredHoldings(faction)) {
      if (id !== imperialCapitalId && provincesById.has(id) && owners[id] === null) owners[id] = faction;
    }
  }
  return owners;
}

function authoredHoldings(faction: number): readonly string[] {
  return scenarioHoldings[faction] ?? atlas.factions.find(({ id }) => id === faction)!.startIfActive;
}

function randomOwners(roster: readonly number[], neighbors: Adjacency, seed: number) {
  const rand = seededRandom(seed);
  const protectedCities = new Set([imperialCapitalId, ...atlas.factions.map(({ capital }) => capital)]);
  const capacity = (capital: string) => {
    const reached = new Set([capital]);
    for (const city of reached) for (const neighbor of neighbors.get(city) ?? []) {
      if (!protectedCities.has(neighbor)) reached.add(neighbor);
    }
    return reached.size;
  };
  const minimum = new Map(roster.map((faction) => [faction, realmStartRanges[realmStartRole(faction)][0]]));
  const desired = new Map(roster.map((faction) => {
    const low = minimum.get(faction)!;
    const high = Math.min(realmStartRanges[realmStartRole(faction)][1], capacity(homeOf(faction)));
    return [faction, low + Math.floor(rand() * (high - low + 1))];
  }));
  const maximumAllotment = atlas.provinces.length - 1;
  for (let total = [...desired.values()].reduce((sum, size) => sum + size, 0); total > maximumAllotment; total--) {
    const flexible = roster.filter((id) => desired.get(id)! > minimum.get(id)!);
    if (!flexible.length) break;
    const chosen = flexible[Math.floor(rand() * flexible.length)];
    desired.set(chosen, desired.get(chosen)! - 1);
  }
  const opening = () => {
    const owners = vacant();
    const claimed = new Map(roster.map((faction) => {
      const capital = homeOf(faction);
      owners[capital] = faction;
      return [faction, [capital]];
    }));
    return { owners, claimed };
  };
  function grow({ owners, claimed }: ReturnType<typeof opening>, goals: ReadonlyMap<number, number>) {
    for (;;) {
      const expansions = roster.flatMap((faction) => {
        const holdings = claimed.get(faction)!;
        if (holdings.length >= goals.get(faction)!) return [];
        const frontier = [...new Set(holdings.flatMap((id) => [...(neighbors.get(id) ?? [])]))]
          .filter((id) => owners[id] === null && !protectedCities.has(id));
        return frontier.length ? [{ faction, holdings, frontier, order: rand() }] : [];
      }).sort((a, b) => a.frontier.length - b.frontier.length || a.order - b.order);
      if (!expansions.length) return;
      for (const { faction, holdings, frontier } of expansions) {
        const free = frontier.filter((id) => owners[id] === null);
        if (!free.length) continue;
        const id = free[Math.floor(rand() * free.length)];
        owners[id] = faction;
        holdings.push(id);
      }
    }
  }
  let best: Owners | undefined;
  let bestMissing = Infinity;
  for (let attempt = 0; attempt < 10; attempt++) {
    const result = opening();
    grow(result, minimum);
    if (roster.some((id) => result.claimed.get(id)!.length < minimum.get(id)!)) continue;
    grow(result, desired);
    const missing = roster.reduce((total, faction) => total + desired.get(faction)! - result.claimed.get(faction)!.length, 0);
    if (missing < bestMissing) {
      best = result.owners;
      bestMissing = missing;
    }
    if (!missing) return best!;
  }
  if (best) return best;

  // The authored provinces supply disjoint, road-connected minimum holdings for every roster.
  const fallback = opening();
  for (const faction of roster) {
    const allowed = new Set(authoredHoldings(faction));
    const held = fallback.claimed.get(faction)!;
    for (const id of held) {
      for (const next of neighbors.get(id) ?? []) {
        if (held.length >= minimum.get(faction)!) break;
        if (allowed.has(next) && !protectedCities.has(next) && fallback.owners[next] === null) {
          fallback.owners[next] = faction;
          held.push(next);
        }
      }
    }
  }
  grow(fallback, desired);
  return fallback.owners;
}

function setupTreaty(diplomacy: DiplomacyState, a: number, b: number, kind: PeaceTreaty) {
  const pair = getDiplomaticPair(diplomacy, a, b);
  if (!pair || pair.status !== 'peace' || pair.treaties.some((treaty) => treaty.kind === kind)) return;
  if (kind === 'alliance' && diplomacy.factionIds.length < 3) return;
  if (kind === 'alliance' && (treatyPartner(diplomacy, a, kind) || treatyPartner(diplomacy, b, kind))) return;
  pair.treaties.push({ kind, signedRound: 1 });
  recordDiplomaticEvent(diplomacy, 'founding-treaty', a, b, kind);
}

function setupVassal(diplomacy: DiplomacyState, suzerain: number, vassal: number) {
  if (!vassalageAvailability(diplomacy, suzerain, vassal).ok) return;
  (diplomacy.vassalages ??= []).push({ suzerain, vassal, sinceRound: 1 });
  recordDiplomaticEvent(diplomacy, 'vassalage', suzerain, vassal);
}

function setStartStatus(diplomacy: DiplomacyState, a: number, b: number, status: DiplomaticStatus) {
  const pair = getDiplomaticPair(diplomacy, a, b);
  if (!pair || status === 'peace' || vassalageBetween(diplomacy, a, b)) return;
  pair.status = status;
  if (status === 'truce') pair.truceThrough = 3;
  recordDiplomaticEvent(diplomacy, status === 'war' ? 'founding-war' : 'founding-truce', a, b);
}

function addDispute(disputes: RealmStartDispute[], diplomacy: DiplomacyState, from: number, against: number,
  kind: RealmStartDispute['kind'], text: string, provinceId?: string) {
  if (!getDiplomaticPair(diplomacy, from, against) || (provinceId && !provincesById.has(provinceId))) return;
  const id = `start/${from}/${against}/${kind}`;
  disputes.push({ id, from, against, kind, text, ...(provinceId ? { provinceId } : {}) });
  recordDiplomaticEvent(diplomacy, 'founding-dispute', from, against, undefined, text);
}

function setStartAttitude(diplomacy: DiplomacyState, from: number, toward: number, amount: number) {
  if (amount && getDiplomaticPair(diplomacy, from, toward)) {
    recordDiplomaticMemory(diplomacy, `start/${from}/${toward}`, from, toward, 'history', amount, 24);
  }
}

function scenarioDiplomacy(diplomacy: DiplomacyState, disputes: RealmStartDispute[]) {
  const attitudes = [
    [1, 2, -42, 16], [1, 3, 18, 12], [1, 4, -10, -5], [1, 5, 26, 19], [1, 6, 8, 24],
    [2, 3, 18, 4], [2, 4, -62, -45], [2, 5, -12, -20], [2, 6, 5, -12],
    [3, 4, -24, -11], [3, 5, 26, 16], [3, 6, -7, -38], [4, 5, -8, 6], [4, 6, 28, 17], [5, 6, 23, 8],
    [1, 7, 20, 32], [2, 8, -38, -27], [3, 8, 7, 18], [4, 8, 27, 21], [5, 7, 4, 13],
    [6, 7, -28, -12], [6, 9, -11, -34], [7, 9, 25, 30], [8, 9, 2, 9],
  ];
  for (const [a, b, ab, ba] of attitudes) {
    setStartAttitude(diplomacy, a, b, ab);
    setStartAttitude(diplomacy, b, a, ba);
  }
  setStartStatus(diplomacy, 2, 4, 'war');
  setStartStatus(diplomacy, 3, 4, 'truce');
  setStartStatus(diplomacy, 2, 8, 'truce');
  setupVassal(diplomacy, 2, 1);
  setupTreaty(diplomacy, 1, 5, 'trade');
  setupTreaty(diplomacy, 2, 3, 'passage');
  setupTreaty(diplomacy, 4, 6, 'alliance');
  setupTreaty(diplomacy, 5, 6, 'nonaggression');
  setupTreaty(diplomacy, 4, 8, 'nonaggression');
  setupTreaty(diplomacy, 7, 9, 'trade');
  addDispute(disputes, diplomacy, 2, 4, 'border', 'The Carps demand that the road to the eastern crossing over the White Braid be opened.', 'P14');
  addDispute(disputes, diplomacy, 4, 2, 'border', 'The Herons claim the crossing as part of the White Braid frontier and demand that the Carps withdraw their troops.', 'P14');
  addDispute(disputes, diplomacy, 6, 3, 'port', 'The Otters demand that the Beavers reopen the trade passage through Damhold Harbor.', 'P09');
  addDispute(disputes, diplomacy, 1, 2, 'history', 'The Toads consider their charter of fealty void after the Carps broke their promise to protect Toad merchants.');
  addDispute(disputes, diplomacy, 3, 4, 'history', 'The Beavers demand compensation for caravans lost during the last border war.');
  addDispute(disputes, diplomacy, 6, 7, 'border', 'The Otters demand recognition of their right to use the old road to Heather Port.', 'P28');
  addDispute(disputes, diplomacy, 8, 2, 'port', 'The Reapers seek free passage for their ships into Frost Harbor.', 'P36');
  addDispute(disputes, diplomacy, 9, 6, 'port', 'The Islanders dispute the toll the Otters charge ships bound for Cedar Harbor.', 'P25');
  const frontierClaims = [
    { from: 10, against: 2, province: 'P36', kind: 'port', text: 'The Poolfolk demand the right to unload their northern catch at Frost Harbor.' },
    { from: 11, against: 2, province: 'P07', kind: 'border', text: 'The Damwrights demand the return of the forest road from Foothills to Salt Row.' },
    { from: 12, against: 5, province: 'P20', kind: 'border', text: 'The Runners dispute the toll for passage through Fox Ridge.' },
    { from: 13, against: 7, province: 'P28', kind: 'port', text: 'The Rowanfolk demand that Heather Port lift the duty on their grain barges.' },
    { from: 14, against: 9, province: 'P25', kind: 'port', text: 'The Stillwaters demand passage between the islands free of the new Cedar tolls.' },
    { from: 15, against: 4, province: 'P15', kind: 'border', text: 'The Whitewings claim the rice fields along the southern road.' },
    { from: 16, against: 8, province: 'P48', kind: 'port', text: 'The Brightscales demand the restoration of their privileges at North Pier.' },
    { from: 17, against: 3, province: 'P43', kind: 'border', text: 'The Barkfolk demand a share of the proceeds from the border woods of the Far March.' },
    { from: 18, against: 1, province: 'P30', kind: 'border', text: 'The Moonfolk say the old boundary markers grant them the western ridges of Flint Hollow.' },
    { from: 19, against: 8, province: 'P48', kind: 'port', text: 'The Heatherfolk seek a safe berth for their northern caravans.' },
    { from: 20, against: 2, province: 'P07', kind: 'border', text: 'The Crimsons demand that a new boundary be drawn along the salt road.' },
    { from: 21, against: 16, province: 'P60', kind: 'port', text: 'The Alderfolk dispute the duty charged on ships leaving Jasper Wharf.' },
    { from: 22, against: 15, province: 'P46', kind: 'port', text: 'The Reedfolk demand the return of their old docking rights at Crimson Shore.' },
    { from: 23, against: 22, province: 'P45', kind: 'port', text: 'The Darkwaters demand an end to boat inspections at Bright Roads.' },
    { from: 24, against: 9, province: 'P25', kind: 'border', text: 'The Shellfolk dispute the boundary of the fishing grounds on Cedar Island.' },
  ] as const;
  for (const { from, against, province, kind, text } of frontierClaims) {
    setStartAttitude(diplomacy, from, against, -24);
    setStartAttitude(diplomacy, against, from, -9);
    addDispute(disputes, diplomacy, from, against, kind, text, province);
  }
}

function nearestOwned(owners: Owners, faction: number, origin: Province, port = false) {
  return atlas.provinces.filter(({ id, dock }) => owners[id] === faction && (!port || dock))
    .sort((a, b) => dist(a.gate, origin.gate) - dist(b.gate, origin.gate))[0];
}

function randomDiplomacy(diplomacy: DiplomacyState, disputes: RealmStartDispute[], owners: Owners, neighbors: Adjacency, seed: number) {
  const rand = seededRandom(seed ^ 0x8B51F52D);
  const peacefulOpening = rand() < 0.14;
  const conflictScale = Math.min(1, 8 / diplomacy.factionIds.length);
  for (const { parties: [a, b] } of Object.values(diplomacy.pairs)) {
    const originA = provincesById.get(homeOf(a))!;
    const originB = provincesById.get(homeOf(b))!;
    const shores = originA.landmassId !== originB.landmassId;
    const bordering = (from: number, against: number) => atlas.provinces.find(({ id }) => owners[id] === against
      && [...(neighbors.get(id) ?? [])].some((neighbor) => owners[neighbor] === from));
    const aClaim = bordering(a, b);
    const bClaim = bordering(b, a);
    const border = aClaim !== undefined;
    const maritime = shores && Boolean(nearestOwned(owners, a, originB, true) && nearestOwned(owners, b, originA, true));
    const disputed = rand() < (border ? 0.76 : maritime ? 0.38 : 0.16);
    const draw = rand();
    const warChance = conflictScale * (disputed ? (border ? 0.32 : 0.19) : 0.03);
    const status = !peacefulOpening && draw < warChance ? 'war' : draw > 0.9 && disputed ? 'truce' : 'peace';
    setStartStatus(diplomacy, a, b, status);
    const aResents = rand() < 0.5;
    const baseline = status === 'war' ? -34 : status === 'truce' ? -12 : 4;
    setStartAttitude(diplomacy, a, b, baseline + Math.floor(rand() * 43) - 21 - (disputed && aResents ? 25 : 0));
    setStartAttitude(diplomacy, b, a, baseline + Math.floor(rand() * 43) - 21 - (disputed && !aResents ? 25 : 0));
    if (disputed || status === 'war') {
      const [from, against] = aResents ? [a, b] : [b, a];
      const target = aResents ? originA : originB;
      const subject = aResents ? aClaim : bClaim;
      const port = maritime ? nearestOwned(owners, against, target, true) : undefined;
      const mainland = ({ landmassId }: Province) => Number(landmassId === 'east' || landmassId === 'west');
      const distanceFromBoth = ({ gate }: Province) => dist(gate, originA.gate) + dist(gate, originB.gate);
      const neutralShore = maritime && rand() < 0.53 ? atlas.provinces.filter(({ id, dock }) => owners[id] === null && dock)
        .sort((left, right) => mainland(left) - mainland(right) || distanceFromBoth(left) - distanceFromBoth(right))[0] : undefined;
      if (subject) addDispute(disputes, diplomacy, from, against, 'border', `A claim to the province of ${subject.name} and its border roads.`, subject.id);
      else if (neutralShore) addDispute(disputes, diplomacy, from, against, 'border',
        `The realms dispute the maritime border off the province of ${neutralShore.name}.`, neutralShore.id);
      else if (port) addDispute(disputes, diplomacy, from, against, 'port', `A dispute over merchant ships’ right to call at the port of ${port.name}.`, port.id);
      else addDispute(disputes, diplomacy, from, against, 'history', 'A demand for compensation for merchants detained after a previous agreement was broken.');
    }
    if (status === 'peace') {
      if (!disputed && rand() < 0.16) setupTreaty(diplomacy, a, b, maritime ? 'trade' : 'alliance');
      if (rand() < 0.17) setupTreaty(diplomacy, a, b, border ? 'passage' : 'nonaggression');
      const holdings = (id: number) => Object.values(owners).filter((owner) => owner === id).length;
      const [suzerain, vassal] = holdings(a) >= holdings(b) ? [a, b] : [b, a];
      if (!disputed && holdings(suzerain) >= holdings(vassal) + 2 && rand() < 0.14 * conflictScale) setupVassal(diplomacy, suzerain, vassal);
    }
  }
}

/** The preview and the authoritative first turn rebuild this exact opening. */
export function planRealmStart(config: RealmConfig): RealmStartPlan | undefined {
  if (config.tutorial || !config.campaignStart || !atlas.factions.some(({ id }) => id === config.player)) return;
  const { mode } = config.campaignStart;
  const seed = mode === 'scenario' ? 0 : config.campaignStart.seed >>> 0;
  const count = config.opponentCount ?? (config.opponents?.length || atlas.factions.length - 1);
  const roster = [config.player, ...selectRealmOpponents(config.player, config.opponents, count, true)].sort((a, b) => a - b);
  const diplomacy = createDiplomacy(roster);
  const disputes: RealmStartDispute[] = [];
  const neighbors = roadNeighbors();
  const owners = mode === 'scenario' ? scenarioOwners(roster) : randomOwners(roster, neighbors, seed);
  if (mode === 'scenario') scenarioDiplomacy(diplomacy, disputes);
  else randomDiplomacy(diplomacy, disputes, owners, neighbors, seed);
  return { start: { mode, seed, roles: Object.fromEntries(roster.map((id) => [id, realmStartRole(id)])), disputes }, roster, diplomacy, owners };
}

export function realmStartDisputes(start: RealmStartRecord | undefined, faction: number, other?: number): RealmStartDispute[] {
  return (start?.disputes ?? []).filter(({ from, against }) => (from === faction || against === faction)
    && (other === undefined || from === other || against === other));
}
