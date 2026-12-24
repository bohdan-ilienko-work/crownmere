export const unitExperienceRanks = [
  { id: 'recruit', label: 'Recruits', battles: 0, morale: 0, cohesion: 0 },
  { id: 'seasoned', label: 'Battle-tested', battles: 1, morale: 2, cohesion: 0 },
  { id: 'experienced', label: 'Experienced', battles: 2, morale: 4, cohesion: 1 },
  { id: 'veteran', label: 'Veterans', battles: 3, morale: 6, cohesion: 2 },
  { id: 'guard', label: 'Guards', battles: 5, morale: 8, cohesion: 3 },
] as const;

export type UnitRank = (typeof unitExperienceRanks)[number]['id'];

export function unitExperience(value = 0) {
  const battles = Number.isFinite(value) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(value))) : 0;
  const next = unitExperienceRanks.findIndex((rank) => rank.battles > battles);
  if (next === -1) return { battles, rank: unitExperienceRanks.at(-1)! };
  return { battles, rank: unitExperienceRanks[next - 1], next: unitExperienceRanks[next] };
}
