import { describe, expect, it } from 'vitest'
import {
  assignHero, availableSkills, awardBattleExperience, createHeroRoster, heroAvailability, heroBattleEffects,
  heroForGroup, heroRank, heroSight, learnBotSkills, learnSkill, releaseHero, replaceHero, type HeroBattleOutcome,
} from './heroes'

const frog = { factionId: 1, profession: 'general' as const, groupId: 'gulku', ownTurn: 1 }
const ownTurn = { actingFaction: 1, freePhase: true }

function defense(id: string, round = 1, opponent: number | null = 2): HeroBattleOutcome {
  return {
    id, round, winner: 'defender', sides: {
      attacker: { factionId: opponent, ownTurn: 1, units: [{ before: 100, after: 60 }] },
      defender: { factionId: 1, groupId: frog.groupId, ownTurn: 1, groupSurvived: true, units: [{ before: 70, after: 50 }] },
    },
  }
}

describe('Crownmere heroes', () => {
  it('credits a qualifying defensive victory once and restricts skills to the commander’s free turn', () => {
    const initial = createHeroRoster([1, 2, 6])
    const gulka = assignHero(initial, frog)!
    expect(gulka.name).toBe('Гулка')
    const result = defense('defense')
    expect(awardBattleExperience(initial, result)[0]).toMatchObject({ gained: 3, traitCompleted: true })
    const loaded = JSON.parse(JSON.stringify(initial)) as typeof initial
    expect(awardBattleExperience(loaded, result)).toEqual(awardBattleExperience(initial, result))
    expect(heroForGroup(loaded, frog.groupId)?.experience).toBe(3)
    expect(heroRank(gulka)).toBe(2)
    expect(availableSkills(gulka)).toBe(1)
    expect(learnSkill(initial, gulka.id, 'profession', { actingFaction: 2, freePhase: true })).toBe(false)
    expect(learnSkill(initial, gulka.id, 'profession', { ...ownTurn, freePhase: false })).toBe(false)
    expect(learnSkill(initial, gulka.id, 'profession', ownTurn)).toBe(true)
    expect(learnSkill(initial, gulka.id, 'logistics', ownTurn)).toBe(false)
    expect(heroBattleEffects(gulka, { strength: 70, morale: 70, defendingHome: true })).toEqual({ morale: 73, shield: 0 })
    expect(awardBattleExperience(initial, defense('same enemy', 2))[0]?.reason).toBe('same-opponent')
    expect(awardBattleExperience(initial, defense('other enemy', 2, 6))[0]?.gained).toBe(2)
    expect(awardBattleExperience(initial, defense('first enemy again', 2))[0]?.reason).toBe('same-round')
    expect(awardBattleExperience(initial, defense('further round', 3))[0]?.gained).toBe(2)
    expect(heroRank(gulka)).toBe(3)
  })

  it('skips neutral repeats and excludes tactical encounters below the loss threshold', () => {
    const roster = createHeroRoster([1, 2])
    const gulka = assignHero(roster, frog)!
    const neutral = (city: string, round: number): HeroBattleOutcome => ({
      id: `${city}/${round}`, round, winner: 'attacker', neutralCityCaptured: city, sides: {
        attacker: { factionId: 1, ownTurn: round, groupId: frog.groupId, units: [{ before: 100, after: 95 }] },
        defender: { factionId: null, ownTurn: 0, units: [{ before: 100, after: 0 }] },
      },
    })
    expect(awardBattleExperience(roster, neutral('a', 1))[0]?.gained).toBe(1)
    expect(awardBattleExperience(roster, neutral('a', 2))[0]?.reason).toBe('already-conquered')
    expect(awardBattleExperience(roster, neutral('b', 2))[0]?.gained).toBe(1)
    expect(awardBattleExperience(roster, neutral('c', 3))[0]?.reason).toBe('neutral-limit')
    const close = defense('too little', 3)
    close.sides.attacker.units = [{ before: 100, after: 90 }]
    close.sides.defender.units = [{ before: 100, after: 92 }]
    expect(awardBattleExperience(roster, close)[0]?.reason).toBe('minimum-loss')
    expect(gulka.experience).toBe(2)
    expect(gulka.traitCompleted).toBe(false)
  })

  it('gives injuries one full own-turn delay and preserves commanders on split and merge', () => {
    const roster = createHeroRoster([1])
    const gulka = assignHero(roster, frog)!
    const reserve = assignHero(roster, { ...frog, groupId: 'other' })!
    expect(reserve.name).toBe('Полководец Плеск')
    expect(releaseHero(roster, 'other', 1)).toBe(reserve)
    expect(heroAvailability(reserve, 1)).toBe('recovering')
    expect(heroAvailability(reserve, 2)).toBe('ready')
    expect(replaceHero(roster, { ...frog, heroId: reserve.id, ownTurn: 2, ownLocation: true, movement: 20 })?.movement).toBe(0)
    expect(heroForGroup(roster, frog.groupId)).toBe(reserve)
    expect(heroAvailability(gulka, 3)).toBe('ready')
    const lost = defense('loss', 4)
    lost.winner = 'attacker'
    lost.sides.defender.ownTurn = 4
    lost.sides.defender.groupSurvived = false
    const result = awardBattleExperience(roster, lost)[0]
    expect(result).toMatchObject({ wounded: true, gained: 1 })
    expect(heroAvailability(reserve, 5)).toBe('wounded')
    expect(heroAvailability(reserve, 6)).toBe('ready')
    expect(roster.heroes.filter(({ groupId }) => groupId === frog.groupId)).toHaveLength(0)
    expect(assignHero(roster, { ...frog, ownTurn: 5, heroId: reserve.id })).toBeUndefined()
  })

  it('combines tiered shields and tests the strength threshold at the start of battle', () => {
    const roster = createHeroRoster([1, 4])
    const vey = assignHero(roster, { factionId: 4, profession: 'admiral', groupId: 'boat', ownTurn: 1 })!
    vey.experience = 12
    expect(learnBotSkills(roster, vey.id, { actingFaction: 4, freePhase: true }, false)).toEqual(['profession', 'profession', 'profession'])
    expect(heroBattleEffects(vey, { strength: 74, defendingHome: false }).shield).toBe(7)
    expect(heroBattleEffects(vey, { strength: 75, defendingHome: false }).shield).toBe(5)
    const gulka = assignHero(roster, frog)!
    gulka.experience = 12
    expect(learnBotSkills(roster, gulka.id, ownTurn, true)).toEqual(['logistics', 'logistics', 'profession'])
    expect(heroSight(gulka, 48)).toBe(51)
    expect(heroBattleEffects(gulka, { strength: 70, morale: 98, defendingHome: true, factionShield: 8 })).toEqual({ morale: 100, shield: 11 })
    expect(heroBattleEffects(gulka, { strength: 70, morale: 70, defendingHome: false }).shield).toBe(0)
  })
})
