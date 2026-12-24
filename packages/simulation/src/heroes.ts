import { realmUprisingIdentity } from './realm-faction-identity'

export type HeroProfession = 'general' | 'admiral'
export type HeroTrait = 'protector' | 'initiative' | 'careful' | 'underdog'
export type HeroBranch = 'profession' | 'logistics'

export const HERO_TRAITS: Readonly<Record<HeroTrait, string>> = {
  protector: 'Protector', initiative: 'First Move', careful: 'Frugal', underdog: 'Defiant',
}

const starters: Readonly<Record<number, Readonly<Record<HeroProfession, readonly [string, HeroTrait]>>>> = {
  1: { general: ['Gulka', 'protector'], admiral: ['Burkun', 'careful'] },
  2: { general: ['Redfin', 'initiative'], admiral: ['Spark', 'underdog'] },
  3: { general: ['Klyopa', 'careful'], admiral: ['Loghold', 'protector'] },
  4: { general: ['Siver', 'underdog'], admiral: ['Veya', 'initiative'] },
  5: { general: ['Curl', 'protector'], admiral: ['Duckweed', 'underdog'] },
  6: { general: ['Laska', 'initiative'], admiral: ['Rogue', 'careful'] },
  7: { general: ['Rustle', 'protector'], admiral: ['Sedge', 'careful'] },
  8: { general: ['Longbill', 'initiative'], admiral: ['Shoal', 'underdog'] },
  9: { general: ['Riverchaser', 'careful'], admiral: ['Wavecutter', 'protector'] },
  10: { general: ['Potay', 'underdog'], admiral: ['Clayward', 'careful'] },
  11: { general: ['Zarub', 'protector'], admiral: ['Struzh', 'initiative'] },
  12: { general: ['Pattern', 'initiative'], admiral: ['Ray', 'underdog'] },
  13: { general: ['Ryab', 'careful'], admiral: ['Emberheart', 'protector'] },
  14: { general: ['Stillness', 'careful'], admiral: ['Netter', 'underdog'] },
  15: { general: ['Snowwing', 'initiative'], admiral: ['Frostheart', 'protector'] },
  16: { general: ['Redscale', 'protector'], admiral: ['Coppersmith', 'initiative'] },
  17: { general: ['Tindercap', 'underdog'], admiral: ['Sapwood', 'careful'] },
  18: { general: ['Dusk', 'careful'], admiral: ['Moonface', 'underdog'] },
  19: { general: ['Heather', 'protector'], admiral: ['Everlast', 'initiative'] },
  20: { general: ['Crimson', 'initiative'], admiral: ['Cinnabar', 'careful'] },
  21: { general: ['Alderkin', 'protector'], admiral: ['Bridgeward', 'underdog'] },
  22: { general: ['Reed', 'underdog'], admiral: ['Giben', 'careful'] },
  23: { general: ['Duskfall', 'careful'], admiral: ['Undercurrent', 'initiative'] },
  24: { general: ['Nacre', 'protector'], admiral: ['Surf', 'underdog'] },
}
const professions: readonly HeroProfession[] = ['general', 'admiral']
const nicknames = ['Splash', 'Whirlpool', 'Clover', 'Keystone']
const traitOrder: readonly HeroTrait[] = ['protector', 'initiative', 'careful', 'underdog']

function founderFor(id: number): typeof starters[number] | undefined {
  if (starters[id]) return starters[id]
  const community = realmUprisingIdentity(id)
  if (!community) return
  const firstNames = ['Dawnspear', 'Gyrfalcon', 'Shieldback', 'Frontier', 'Wormwood', 'Mistwalker']
  const seaNames = ['Salt', 'Ripple', 'Tide', 'Poolward', 'Gull', 'Wind']
  return { general: [firstNames[community.number % firstNames.length], 'underdog'],
    admiral: [seaNames[community.number % seaNames.length], 'careful'] }
}

export function realmFoundingCommanders(id: number): { general: string; admiral: string } | undefined {
  const founding = founderFor(id)
  return founding && { general: founding.general[0], admiral: founding.admiral[0] }
}

export interface Hero {
  id: string
  factionId: number
  profession: HeroProfession
  name: string
  trait: HeroTrait
  traitCompleted: boolean
  groupId: string | null
  experience: number
  skills: Record<HeroBranch, number>
  availableTurn: number
  woundedUntil?: number
  lastAwardRound?: number
  factionCredit: Record<number, number>
  neutralCredit: number
}

export interface HeroRoster {
  heroes: Hero[]
  nextName: Record<string, number>
  neutralConquests: Record<number, string[]>
  battleAwards: Record<string, HeroAward[]>
}

export interface HeroAssignment {
  factionId: number
  profession: HeroProfession
  groupId: string
  ownTurn: number
  heroId?: string
}

export function createHeroRoster(activeFactionIds: readonly number[]): HeroRoster {
  const roster: HeroRoster = { heroes: [], nextName: {}, neutralConquests: {}, battleAwards: {} }
  for (const id of [...new Set(activeFactionIds)].sort((a, b) => a - b)) {
    if (!founderFor(id)) continue
    for (const profession of professions) newHero(roster, id, profession)
  }
  return roster
}

function newHero(roster: HeroRoster, factionId: number, profession: HeroProfession): Hero {
  const key = `${factionId}/${profession}`
  const sequence = roster.nextName[key] ?? 0
  const title = profession === 'general' ? 'General' : 'Admiral'
  const suffix = Math.floor((sequence - 1) / nicknames.length) + 1
  const index = Math.max(0, sequence - 1) % nicknames.length
  const reserveName = `${title} ${nicknames[index]}${suffix > 1 ? ` ${suffix}` : ''}`
  const founder = founderFor(factionId)
  const [name, trait] = sequence === 0 && founder ? founder[profession] : [reserveName, traitOrder[index]]
  const hero: Hero = {
    id: `${key}/${sequence}`, factionId, profession, name, trait, traitCompleted: false, groupId: null,
    experience: 0, skills: { profession: 0, logistics: 0 }, availableTurn: 0, factionCredit: {}, neutralCredit: 0,
  }
  roster.nextName[key] = sequence + 1
  roster.heroes.push(hero)
  return hero
}

/** A distinction creates a new character, never a renamed officer from the reserve. */
export function commissionGeneral(roster: HeroRoster, faction: number, groupId: string, name: string, trait: HeroTrait) {
  const general = newHero(roster, faction, 'general')
  Object.assign(general, { groupId, name, trait, experience: 3 })
  return general
}

export function heroRank(hero: Pick<Hero, 'experience'>): 1 | 2 | 3 | 4 {
  if (hero.experience >= 12) return 4
  if (hero.experience >= 7) return 3
  return hero.experience >= 3 ? 2 : 1
}

export function availableSkills(hero: Hero): number {
  return Math.max(0, heroRank(hero) - 1 - hero.skills.logistics - hero.skills.profession)
}

export function heroForGroup(roster: HeroRoster, groupId: string | null | undefined): Hero | undefined {
  return groupId ? roster.heroes.find((hero) => hero.groupId === groupId) : undefined
}

export function heroAvailability(hero: Hero, ownTurn: number): 'assigned' | 'ready' | 'wounded' | 'recovering' {
  if (hero.groupId) return 'assigned'
  if (hero.availableTurn <= ownTurn) return 'ready'
  return hero.woundedUntil !== undefined && ownTurn <= hero.woundedUntil ? 'wounded' : 'recovering'
}

function byPriority(a: Hero, b: Hero) {
  return heroRank(b) - heroRank(a) || b.experience - a.experience || a.id.localeCompare(b.id, 'en', { numeric: true })
}

export function reserveHeroes(roster: HeroRoster, { factionId, profession, ownTurn }: Omit<HeroAssignment, 'groupId' | 'heroId'>): Hero[] {
  return roster.heroes.filter((hero) => hero.factionId === factionId && hero.profession === profession &&
    heroAvailability(hero, ownTurn) === 'ready').sort(byPriority)
}

export function assignHero(roster: HeroRoster, assignment: HeroAssignment): Hero | undefined {
  const { factionId, profession, groupId, heroId } = assignment
  if (!founderFor(factionId)) return undefined
  const incumbent = heroForGroup(roster, groupId)
  if (incumbent) return incumbent.factionId === factionId && incumbent.profession === profession &&
    (!heroId || heroId === incumbent.id) ? incumbent : undefined
  const ready = reserveHeroes(roster, assignment)
  const hero = heroId ? ready.find(({ id }) => id === heroId) : ready[0] ?? newHero(roster, factionId, profession)
  if (hero) {
    hero.groupId = groupId
    delete hero.woundedUntil
  }
  return hero
}

export function releaseHero(roster: HeroRoster, groupId: string, ownTurn: number, wounded = false): Hero | undefined {
  const hero = heroForGroup(roster, groupId)
  if (!hero) return undefined
  hero.groupId = null
  hero.availableTurn = ownTurn + (wounded ? 2 : 1)
  if (wounded) hero.woundedUntil = ownTurn + 1
  else delete hero.woundedUntil
  return hero
}

export interface HeroReplacement extends HeroAssignment {
  heroId: string
  ownLocation: boolean
  movement: number
  besieged?: boolean
  blocked?: boolean
}

export function replaceHero(roster: HeroRoster, replacement: HeroReplacement): { hero: Hero; movement: 0 } | undefined {
  if (!replacement.ownLocation || replacement.movement <= 0 || replacement.besieged ||
      (replacement.profession === 'admiral' && replacement.blocked)) return undefined
  const incumbent = heroForGroup(roster, replacement.groupId)
  if (incumbent && (incumbent.factionId !== replacement.factionId || incumbent.profession !== replacement.profession)) return undefined
  const ready = reserveHeroes(roster, replacement).find(({ id }) => id === replacement.heroId)
  if (!ready) return undefined
  releaseHero(roster, replacement.groupId, replacement.ownTurn)
  ready.groupId = replacement.groupId
  delete ready.woundedUntil
  return { hero: ready, movement: 0 }
}

export interface HeroSkillContext {
  actingFaction: number
  freePhase: boolean
}

export function learnSkill(roster: HeroRoster, heroId: string, branch: HeroBranch, context: HeroSkillContext): boolean {
  const hero = roster.heroes.find(({ id }) => id === heroId)
  if (!hero || hero.factionId !== context.actingFaction || !context.freePhase || !hero.groupId ||
      !availableSkills(hero) || hero.skills[branch] >= 3) return false
  hero.skills[branch] += 1
  return true
}

export function nextBotSkillBranch(hero: Hero, guardsHome: boolean): HeroBranch | undefined {
  if (!availableSkills(hero)) return undefined
  if (guardsHome && hero.skills.logistics < 2) return 'logistics'
  return hero.skills.profession < 3 ? 'profession' : 'logistics'
}

export function learnBotSkills(roster: HeroRoster, heroId: string, context: HeroSkillContext, guardsHome: boolean): HeroBranch[] {
  const hero = roster.heroes.find(({ id }) => id === heroId)
  if (!hero) return []
  const learned: HeroBranch[] = []
  for (let branch = nextBotSkillBranch(hero, guardsHome); branch; branch = nextBotSkillBranch(hero, guardsHome)) {
    if (!learnSkill(roster, heroId, branch, context)) break
    learned.push(branch)
  }
  return learned
}

export function heroSight(hero: Hero | null | undefined, base: number): number {
  return base + ((hero?.skills.logistics ?? 0) >= 1 ? 3 : 0)
}

export interface HeroBattleInput {
  strength: number
  morale?: number
  defendingHome: boolean
  factionShield?: number
}

export function heroBattleEffects(hero: Hero | null | undefined, input: HeroBattleInput): { morale: number; shield: number } {
  const professional = hero?.skills.profession ?? 0
  const logistics = hero?.skills.logistics ?? 0
  const partial = input.strength < 75 && professional >= 2 ? 2 : 0
  const advanced = professional >= 3 ? 3 : 0
  const morale = (input.morale ?? 0) + (hero?.profession === 'general' && professional ? 3 + partial + advanced : 0)
  const shipShield = hero?.profession === 'admiral' && professional ? 2 + partial + advanced : 0
  const logisticsShield = logistics >= 3 || (logistics >= 2 && input.defendingHome) ? 3 : 0
  return { morale: Math.min(100, morale), shield: (input.factionShield ?? 0) + shipShield + logisticsShield }
}

export interface HeroBattleSide {
  factionId: number | null
  groupId?: string | null
  heroId?: string | null
  ownTurn: number
  groupSurvived?: boolean
  units: readonly { before: number; after: number }[]
}

type BattleRole = 'attacker' | 'defender'
export interface HeroBattleOutcome {
  id: string
  round: number
  winner: BattleRole | null
  withdrawn?: BattleRole
  neutralCityCaptured?: string
  sides: Record<BattleRole, HeroBattleSide>
}

export interface HeroAward {
  heroId: string
  gained: number
  traitCompleted: boolean
  reason: 'awarded' | 'no-winner' | 'withdrew' | 'minimum-loss' | 'same-round' | 'same-opponent' |
    'neutral-combat' | 'neutral-limit' | 'already-conquered' | 'max-rank'
  wounded: boolean
}

function meetsTrait(hero: Hero, side: BattleRole, own: HeroBattleSide, enemy: HeroBattleSide) {
  if (hero.trait === 'protector') return side === 'defender'
  if (hero.trait === 'initiative') return side === 'attacker'
  if (hero.trait === 'careful') return own.units.length > 0 && own.units.every(({ after }) => after > 0)
  const total = (battleSide: HeroBattleSide) => battleSide.units.reduce((sum, { before }) => sum + before, 0)
  return total(own) < total(enemy)
}

export function awardBattleExperience(roster: HeroRoster, outcome: HeroBattleOutcome): HeroAward[] {
  const key = `battle/${outcome.id}`
  if (Object.hasOwn(roster.battleAwards, key)) return roster.battleAwards[key]
  const { attacker, defender } = outcome.sides
  const totalLoss = [...attacker.units, ...defender.units].reduce((sum, unit) => sum + Math.max(0, unit.before - unit.after), 0)
  const city = outcome.neutralCityCaptured
  const neutralConquest = city && outcome.winner === 'attacker' && attacker.factionId && !defender.factionId
    ? (roster.neutralConquests[attacker.factionId] ??= []) : undefined
  const repeatNeutral = city !== undefined && !!neutralConquest?.includes(city)
  if (city && neutralConquest && !repeatNeutral) neutralConquest.push(city)

  const awards: HeroAward[] = []
  const entries = [['attacker', attacker, defender], ['defender', defender, attacker]] as const
  for (const [side, own, enemy] of entries) {
    const hero = own.heroId ? roster.heroes.find(({ id }) => id === own.heroId) : heroForGroup(roster, own.groupId)
    if (!hero || !own.factionId || hero.factionId !== own.factionId) continue
    const wounded = own.groupSurvived === false && !!own.groupId && hero.groupId === own.groupId
    const award: HeroAward = { heroId: hero.id, gained: 0, traitCompleted: false, reason: 'awarded', wounded }
    if (wounded && own.groupId) releaseHero(roster, own.groupId, own.ownTurn, true)
    if (outcome.winner === null) award.reason = 'no-winner'
    else if (outcome.withdrawn === side) award.reason = 'withdrew'
    else if (totalLoss < 20) award.reason = 'minimum-loss'
    else if (hero.experience >= 12) award.reason = 'max-rank'
    else if (hero.lastAwardRound === outcome.round) award.reason = 'same-round'
    else if (enemy.factionId && (hero.factionCredit[enemy.factionId] ?? -Infinity) >= outcome.round - 1) award.reason = 'same-opponent'
    else if (!enemy.factionId && (!neutralConquest || outcome.winner !== side)) award.reason = 'neutral-combat'
    else if (!enemy.factionId && repeatNeutral) award.reason = 'already-conquered'
    else if (!enemy.factionId && hero.neutralCredit >= 2) award.reason = 'neutral-limit'
    else {
      const victory = outcome.winner === side
      const achievement = !!enemy.factionId && victory && !hero.traitCompleted && meetsTrait(hero, side, own, enemy)
      award.gained = Math.min(12 - hero.experience, (enemy.factionId && victory ? 2 : 1) + Number(achievement))
      award.traitCompleted = achievement
      hero.experience += award.gained
      hero.lastAwardRound = outcome.round
      if (achievement) hero.traitCompleted = true
      if (enemy.factionId) hero.factionCredit[enemy.factionId] = outcome.round
      else hero.neutralCredit += 1
    }
    awards.push(award)
  }
  roster.battleAwards[key] = awards
  return awards
}
