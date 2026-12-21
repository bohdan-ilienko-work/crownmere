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
export const realmStartRanges: Readonly<Record<RealmStartRole, readonly [number, number]>> = { major: [5, 7], minor: [2, 4] };
const majorFactions = [2, 3, 5];
const roleOf = (id: number): RealmStartRole => majorFactions.includes(id) ? 'major' : 'minor';
const scenarioHoldings: Readonly<Record<number, readonly string[]>> = {
  1: ['P01', 'P02', 'P04'],
  2: ['P05', 'P06', 'P07', 'P08', 'P36', 'P39'],
  3: ['P09', 'P10', 'P12', 'P42', 'P43', 'P57'],
  4: ['P13', 'P14', 'P16'],
  5: ['P17', 'P18', 'P19', 'P20', 'P34', 'P52'],
  6: ['P21', 'P22', 'P24'],
};

export function selectRealmOpponents(player: number, explicit: number[] = [], count = explicit.length || 5): number[] {
  const candidates = atlas.factions.map(({ id }) => id).filter((id) => id !== player);
  const desired = Math.min(candidates.length, Math.max(1, Math.trunc(count) || 1));
  const picked = [...new Set(explicit.filter((id) => candidates.includes(id)))].slice(0, desired);
  const size = atlas.factions.length;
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
    for (const id of scenarioHoldings[faction] ?? [homeOf(faction)]) {
      if (id !== imperialCapitalId && provincesById.has(id) && owners[id] === null) owners[id] = faction;
    }
  }
  return owners;
}

function randomOwners(roster: readonly number[], neighbors: Adjacency, seed: number) {
  const rand = seededRandom(seed);
  const desired = new Map(roster.map((faction) => {
    const [min, max] = realmStartRanges[roleOf(faction)];
    return [faction, min + Math.floor(rand() * (max - min + 1))];
  }));
  const capitals = new Set(atlas.factions.map(({ capital }) => capital));
  let best: Owners = vacant();
  let bestDeficit = Infinity;
  // Deterministic retries relocate individual boundaries when access is cut off.
  for (let attempt = 0; attempt < 48; attempt++) {
    const owners = vacant();
    const claimed = new Map(roster.map((faction) => {
      const capital = homeOf(faction);
      owners[capital] = faction;
      return [faction, [capital]];
    }));
    let viable = true;
    while (viable) {
      const expansions = roster.flatMap((faction) => {
        const holdings = claimed.get(faction)!;
        if (holdings.length >= desired.get(faction)!) return [];
        const frontier = [...new Set(holdings.flatMap((id) => [...(neighbors.get(id) ?? [])]))]
          .filter((id) => owners[id] === null && id !== imperialCapitalId && !capitals.has(id));
        return frontier.length ? [{ faction, holdings, frontier, order: rand() }] : [];
      }).sort((a, b) => a.frontier.length - b.frontier.length || a.order - b.order);
      viable = expansions.length > 0;
      for (const { faction, holdings, frontier } of expansions) {
        const free = frontier.filter((id) => owners[id] === null);
        if (!free.length) continue;
        const id = free[Math.floor(rand() * free.length)];
        owners[id] = faction;
        holdings.push(id);
      }
    }
    let deficit = 0;
    for (const [faction, holdings] of claimed) {
      const [min] = realmStartRanges[roleOf(faction)];
      deficit += desired.get(faction)! - holdings.length + Math.max(0, min - holdings.length) * 10;
    }
    if (deficit < bestDeficit) {
      best = owners;
      bestDeficit = deficit;
    }
    if (!deficit) break;
  }
  return best;
}

function setupTreaty(diplomacy: DiplomacyState, a: number, b: number, kind: PeaceTreaty) {
  const pair = getDiplomaticPair(diplomacy, a, b);
  if (!pair || pair.status !== 'peace') return;
  if (kind === 'alliance' && diplomacy.factionIds.length < 3) return;
  if ((kind === 'trade' || kind === 'alliance') && (treatyPartner(diplomacy, a, kind) || treatyPartner(diplomacy, b, kind))) return;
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
  ];
  for (const [a, b, ab, ba] of attitudes) {
    setStartAttitude(diplomacy, a, b, ab);
    setStartAttitude(diplomacy, b, a, ba);
  }
  setStartStatus(diplomacy, 2, 4, 'war');
  setStartStatus(diplomacy, 3, 4, 'truce');
  setupVassal(diplomacy, 2, 1);
  setupTreaty(diplomacy, 1, 5, 'trade');
  setupTreaty(diplomacy, 2, 3, 'passage');
  setupTreaty(diplomacy, 4, 6, 'alliance');
  setupTreaty(diplomacy, 5, 6, 'nonaggression');
  addDispute(disputes, diplomacy, 2, 4, 'border', 'Карпы требуют открыть дорогу к восточной переправе через Белую Косицу.', 'P14');
  addDispute(disputes, diplomacy, 4, 2, 'border', 'Цапли считают переправу частью рубежа Белой Косицы и требуют отвода карповых войск.', 'P14');
  addDispute(disputes, diplomacy, 6, 3, 'port', 'Выдры требуют восстановить торговый проход через Плотинскую гавань, закрытый Бобрами.', 'P09');
  addDispute(disputes, diplomacy, 1, 2, 'history', 'Жабы считают грамоту подчинения недействительной после того, как Карпы нарушили обещание защитить их купцов.');
  addDispute(disputes, diplomacy, 3, 4, 'history', 'Бобры требуют возмещения за караваны, потерянные во время прошлой пограничной войны.');
}

function nearestOwned(owners: Owners, faction: number, origin: Province, port = false) {
  return atlas.provinces.filter(({ id, dock }) => owners[id] === faction && (!port || dock))
    .sort((a, b) => dist(a.gate, origin.gate) - dist(b.gate, origin.gate))[0];
}

function randomDiplomacy(diplomacy: DiplomacyState, disputes: RealmStartDispute[], owners: Owners, neighbors: Adjacency, seed: number) {
  const rand = seededRandom(seed ^ 0x8B51F52D);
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
    const status = draw < (disputed ? (border ? 0.32 : 0.19) : 0.03) ? 'war' : draw > 0.9 && disputed ? 'truce' : 'peace';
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
      const island = maritime && rand() < 0.53 ? atlas.provinces.filter(({ id, dock, landmassId }) =>
        owners[id] === null && dock && landmassId !== 'east' && landmassId !== 'west')
        .sort((left, right) => dist(left.gate, originA.gate) + dist(left.gate, originB.gate)
          - dist(right.gate, originA.gate) - dist(right.gate, originB.gate))[0] : undefined;
      if (subject) addDispute(disputes, diplomacy, from, against, 'border', `Претензия на провинцию «${subject.name}» и её пограничные дороги.`, subject.id);
      else if (island) addDispute(disputes, diplomacy, from, against, 'border',
        `Державы оспаривают морскую границу у островной провинции «${island.name}».`, island.id);
      else if (port) addDispute(disputes, diplomacy, from, against, 'port', `Спор о праве торговых судов заходить в порт «${port.name}».`, port.id);
      else addDispute(disputes, diplomacy, from, against, 'history', 'Требование возмещения за купцов, задержанных после нарушения прежнего соглашения.');
    }
    if (status === 'peace') {
      if (!disputed && rand() < 0.16) setupTreaty(diplomacy, a, b, maritime ? 'trade' : 'alliance');
      if (rand() < 0.17) setupTreaty(diplomacy, a, b, border ? 'passage' : 'nonaggression');
      const holdings = (id: number) => Object.values(owners).filter((owner) => owner === id).length;
      const [suzerain, vassal] = holdings(a) >= holdings(b) ? [a, b] : [b, a];
      if (!disputed && holdings(suzerain) >= holdings(vassal) + 2 && rand() < 0.14) setupVassal(diplomacy, suzerain, vassal);
    }
  }
}

/** The preview and the authoritative first turn rebuild this exact opening. */
export function planRealmStart(config: RealmConfig): RealmStartPlan | undefined {
  if (config.tutorial || !config.campaignStart || !atlas.factions.some(({ id }) => id === config.player)) return;
  const { mode } = config.campaignStart;
  const seed = mode === 'scenario' ? 0 : config.campaignStart.seed >>> 0;
  const roster = [config.player, ...selectRealmOpponents(config.player, config.opponents, config.opponentCount)].sort((a, b) => a - b);
  const diplomacy = createDiplomacy(roster);
  const disputes: RealmStartDispute[] = [];
  const neighbors = roadNeighbors();
  const owners = mode === 'scenario' ? scenarioOwners(roster) : randomOwners(roster, neighbors, seed);
  if (mode === 'scenario') scenarioDiplomacy(diplomacy, disputes);
  else randomDiplomacy(diplomacy, disputes, owners, neighbors, seed);
  return { start: { mode, seed, roles: Object.fromEntries(roster.map((id) => [id, roleOf(id)])), disputes }, roster, diplomacy, owners };
}

export function realmStartDisputes(start: RealmStartRecord | undefined, faction: number, other?: number): RealmStartDispute[] {
  return (start?.disputes ?? []).filter(({ from, against }) => (from === faction || against === faction)
    && (other === undefined || from === other || against === other));
}
