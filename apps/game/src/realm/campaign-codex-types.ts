export const codexSections = {
  campaign: 'Campaign',
  economy: 'Provinces and economy',
  diplomacy: 'Diplomacy and agents',
  battle: 'Land and naval battles',
  units: 'Units and ships',
  buildings: 'Buildings and development',
  factions: 'Realms',
  provinces: 'Map provinces',
  events: 'Events',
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
