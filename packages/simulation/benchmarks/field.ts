// pnpm --filter @crownmere/simulation exec vitest run --config benchmarks/field.config.ts
// Use -t 'rice-bridge' to run just one map. No target win rate.
import { afterAll, expect, it } from 'vitest'
import { BATTLE_TICK_MS, battleDurationTicks, battleUnitCanAct, createBattle, stepBattle } from '../src/battle'
import type { BattleAITemperament } from '../src/battle'
import { realmBattleTerrain } from '../src/realm-land'
import { createTacticalScenario, tacticalScenarios } from '../src/tactical-scenarios'

const styles: BattleAITemperament[] = ['aggressive', 'balanced', 'cautious']
const rows: { map: string; attack: string; defence: string; winner: string; seconds: number
  reason: string; longestBlock: number; unit: string; launches: number; original: boolean }[] = []
const seconds = (ticks: number) => ticks * BATTLE_TICK_MS / 1000

for (const { id, category } of tacticalScenarios) {
  if (category === 'naval' || category === 'siege') continue
  for (const attacker of styles) for (const defender of styles) {
    it(`${id} ${attacker} vs ${defender}`, () => {
      const match = createTacticalScenario(id)?.pending
      if (match?.kind !== 'land') throw new Error('Expected land encounter')
      const defaults = match.battle.aiTemperaments
      const original = defaults?.attacker === attacker && defaults.defender === defender
      const state = createBattle({ ...match.battle, aiTemperaments: { attacker, defender } })
      const terrain = realmBattleTerrain(match)
      const limit = battleDurationTicks(state.spec)
      let longestBlock = 0, unit = ''
      for (let tick = 0; tick < limit && !state.result; tick++) {
        stepBattle(state, terrain, ['attacker', 'defender'])
        for (const squad of state.units) {
          if (!squad.blockedTicks || squad.blockedTicks <= longestBlock || !battleUnitCanAct(squad)) continue
          longestBlock = squad.blockedTicks
          unit = squad.id
        }
      }
      const result = state.result
      if (!result) throw new Error('Missing battle result')
      rows.push({ map: id, attack: attacker, defence: defender, original, winner: result.winner,
        reason: result.reason, seconds: seconds(state.tick), longestBlock: seconds(longestBlock), unit,
        launches: state.logs.filter(event => event.type === 'artillery-shot').length })
      expect(state.tick).toBeLessThanOrEqual(limit)
    })
  }
}

afterAll(() => {
  console.table(rows)
  console.table([...new Set(rows.map(row => row.map))].map(map => {
    const matches = rows.filter(row => row.map === map)
    return { map, matches: matches.length, attacksWon: matches.filter(m => m.winner === 'attacker').length,
      timeouts: matches.filter(m => m.reason === 'timeout').length, longestBlock: Math.max(...matches.map(m => m.longestBlock)) }
  }))
})
