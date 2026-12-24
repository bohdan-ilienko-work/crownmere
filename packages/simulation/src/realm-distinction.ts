import { LAND_UNITS, landUnitCanFight, type LandUnitKind } from './battle';
import { commissionGeneral, HERO_TRAITS, heroForGroup, type HeroTrait } from './heroes';
import type { RealmArmy, RealmState } from './realm-model';
import { noteRealm } from './realm-turn';

export interface FieldPromotion {
  id: string;
  armyId: string;
  unitId: string;
  kind: LandUnitKind;
  name: string;
  trait: HeroTrait;
  price: number;
  round: number;
  faction: number;
  cityId?: string;
}

const names = ['Holly', 'Swift', 'Sandstone', 'Springwell', 'Gust', 'Burr', 'Whirlwind', 'Thorn',
  'Thunder', 'Adonis', 'Marchward', 'Fog', 'Watch', 'Amber', 'Eaglet', 'Ridge'];

function eligible(state: RealmState, p: FieldPromotion) {
  return state.armies.find(a => a.id === p.armyId && a.faction === p.faction && !a.commanderId
    && a.units.some(unit => unit.id === p.unitId && unit.strength > 0) && !heroForGroup(state.heroes, a.id));
}

export function reconcileFieldPromotions(state: RealmState) {
  if (!state.fieldPromotions?.length) return;
  state.fieldPromotions = state.fieldPromotions.filter(p => {
    if (eligible(state, p)) return true;
    noteRealm(state, 'promotion', `${p.name} · the nomination was withdrawn after the unit roster or command changed.`, p.faction, [p.faction]);
    return false;
  });
}

function appoint(state: RealmState, army: RealmArmy, offer: FieldPromotion) {
  const faction = state.factions.find(f => f.id === army.faction);
  if (!faction || faction.gold < offer.price) return 'There is not enough gold for the appointment.';
  const hero = commissionGeneral(state.heroes, army.faction, army.id, offer.name, offer.trait);
  faction.gold -= offer.price;
  army.commanderId = hero.id;
  noteRealm(state, 'promotion', `${offer.name} took command of the army.`, army.faction, [army.faction],
    `${LAND_UNITS[offer.kind].name} · ${HERO_TRAITS[hero.trait]}. Treasury −${offer.price} gold. The general starts at rank II with one skill point.`);
}

export function answerFieldPromotion(state: RealmState, id: string, choice: 'accept' | 'decline') {
  const p = state.fieldPromotions?.find(candidate => candidate.id === id && candidate.faction === state.player);
  if (!p || state.turn !== p.faction || (choice !== 'accept' && choice !== 'decline')) return 'The nomination is unavailable.';
  const army = eligible(state, p);
  if (!army) return 'The fighter is no longer serving in this unit.';
  if (choice === 'accept') {
    const error = appoint(state, army, p);
    if (error) return error;
  } else noteRealm(state, 'promotion', `${p.name} remains in the ranks. The appointment was declined.`, p.faction, [p.faction]);
  state.fieldPromotions = state.fieldPromotions!.filter(candidate => candidate.id !== id);
}

/** One repeatable roll per faction/battle, independent of how many reinforcements arrived. */
function distinctionRoll(state: RealmState, battleId: string, faction: number) {
  let n = (state.eventSeed ?? state.campaignStart?.seed ?? 9031) ^ Math.imul(faction, 0x9e3779b9);
  for (const c of battleId) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  n = Math.imul(n ^ n >>> 16, 0x7feb352d);
  n = Math.imul(n ^ n >>> 15, 0x846ca68b);
  return ((n ^ n >>> 16) >>> 0) % 100;
}

export function nominateFighter(state: RealmState, army: RealmArmy, battleId: string, survivors: Set<string>,
  defending: boolean, outnumbered: boolean, costly: boolean, cityId?: string) {
  if (state.tutorial || army.commanderId || !state.armies.includes(army) || heroForGroup(state.heroes, army.id)
    || state.fieldPromotions?.some(p => p.faction === army.faction)) return;
  const turn = state.factions.find(f => f.id === army.faction)?.turns ?? 0;
  if (turn - (state.lastNominationTurn?.[army.faction] ?? -Infinity) < 6) return;
  const odds = 6 + (outnumbered ? 9 : 0) + (costly ? 5 : 0);
  if (distinctionRoll(state, battleId, army.faction) >= odds) return;
  const unit = army.units.filter(u => survivors.has(u.id) && landUnitCanFight(u.kind) && u.strength > 0)
    .sort((a, b) => (b.battles ?? 0) - (a.battles ?? 0) || a.strength - b.strength)[0];
  if (!unit) return;
  (state.lastNominationTurn ??= {})[army.faction] = turn;
  const id = battleId + '/' + army.id;
  const seed = [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0);
  const taken = new Set([...state.heroes.heroes.map(h => h.name), ...(state.fieldPromotions ?? []).map(p => p.name)]);
  const base = names[seed % names.length];
  let name = base;
  for (let i = 2; taken.has(name); i++) name = base + ' ' + i;
  const trait = outnumbered ? 'underdog' : defending ? 'protector' : unit.strength >= 85 ? 'careful' : 'initiative';
  // A veteran earns a discount. Increasing officer costs discourage splitting armies to farm generals.
  const generals = state.heroes.heroes.filter(h => h.factionId === army.faction && h.profession === 'general').length;
  const price = 100 + 15 * Math.min(4, Math.max(0, generals - 1)) - 5 * Math.min(4, unit.battles ?? 0);
  const offer = { id, round: state.round, faction: army.faction, armyId: army.id, unitId: unit.id,
    kind: unit.kind, name, price, trait, cityId } satisfies FieldPromotion;
  if (army.faction !== state.player) {
    const faction = state.factions.find(f => f.id === army.faction);
    if (faction && faction.gold >= price + 100) appoint(state, army, offer);
    return;
  }
  (state.fieldPromotions ??= []).push(offer);
  noteRealm(state, 'promotion', `${name} distinguished themselves in battle.`, army.faction, [army.faction],
    `${LAND_UNITS[unit.kind].name} · ${HERO_TRAITS[trait]}. Nominated for general at a cost of ${price} gold.`);
}
