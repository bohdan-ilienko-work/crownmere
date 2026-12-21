export const codexSections = {
  campaign: 'Кампания',
  economy: 'Провинции и хозяйство',
  diplomacy: 'Дипломатия и агенты',
  battle: 'Наземные и морские бои',
  units: 'Отряды и корабли',
  buildings: 'Постройки и развитие',
  factions: 'Державы',
  provinces: 'Провинции карты',
  events: 'События',
} as const

export type CodexSection = keyof typeof codexSections

export interface CodexArticle {
  id: string
  section: CodexSection
  title: string
  summary: string
  keywords?: string[]
  paragraphs?: string[]
  facts?: { label: string; value: string }[]
  choices?: { title: string; text: string }[]
  related?: string[]
  art?: { unit: string; faction?: number } | { faction: number } | { event: string; faction?: number } | { province: string }
}
