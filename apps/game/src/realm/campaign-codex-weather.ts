import { BATTLE_WEATHERS, type BattleWeather } from '@crownmere/simulation'
import { weatherEffects, weatherNames } from './weather-effects'
import type { CodexArticle } from './campaign-codex-types'

const guidance: Record<BattleWeather, string> = {
  clear: 'All units and ships keep their usual stats. Place archers on high ground and send cavalry to an open flank.',
  rain: 'Keep infantry abreast of the rams. If they get too far ahead, they will have to wait under fire at the gates.',
  mist: 'Send scouts ahead of your archers. When they spot an enemy, your whole army can see it. Forest ambushes are especially hard to detect. Ships remain visible at sea.',
  frost: 'Siege engines move faster over frozen ground. Dismount your cavalry near the walls to avoid the melee penalty.',
  drought: 'Approach at a walk. Save the strength of your heavy infantry and cavalry for a short charge just before contact.',
  snow: 'Snow slows cavalry more than infantry. Start your flanking move early so your riders strike at the same time as the centre.',
  storm: 'Advance your infantry while enemy archers have less power and range. At sea, Swifts lose more speed than barges. Keep them close to the convoy.',
}

function conditions(weather: BattleWeather) {
  const changes = [...weatherEffects(weather, false), ...weatherEffects(weather, true)]
    .map(({ label, change }) => `${label} ${change}`)
  return { title: weatherNames[weather], text: [guidance[weather], ...changes].join(' · ') }
}

export const battleWeatherArticle: CodexArticle = {
  id: 'battle-weather', section: 'battle', title: 'Battle weather', art: { event: 'fog' },
  summary: 'Check the weather before deploying. It affects when to attack, how close your archers need to get and whether your ships can reach each other in time to help.',
  paragraphs: [
    'In the campaign, check the forecast in the encounter window. Local events affect the weather. During a flood, for instance, battles take place in the rain. In standalone battles you can choose the weather for any scenario.',
    'The die icon rolls one of seven weather conditions when you start the battle.',
    'During battle, tap the weather icon at the top of the screen. Conditions last for the entire battle and stay the same in auto-resolve and replays.',
    'Percentages show changes from clear weather. Dismounted riders use infantry modifiers. Bow range also affects horse archers. The size of the control circle stays the same even when naval attack range changes.',
  ],
  choices: BATTLE_WEATHERS.map(conditions),
  related: ['terrain', 'battle-controls', 'archers', 'engineering', 'naval-battle', 'battle-replay', 'event-fog'],
}
