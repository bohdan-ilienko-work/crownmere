import { unitExperience } from "@crownmere/simulation";

export function unitExperienceLabel(battles?: number) {
  const { rank, next, battles: count } = unitExperience(battles);
  const summary = `${rank.label} · Battles ${count}`;
  const effects = `Starting morale +${rank.morale} · Rear and multiple attack penalty −${rank.cohesion}`;
  const progress = next ? `${next.battles - count} until “${next.label}”` : "Highest rank";
  return {
    summary, effects: `Morale +${rank.morale} · Cohesion +${rank.cohesion}`,
    progress: next ? `Battles to promotion ${next.battles - count}` : progress,
    detail: `${summary} · ${effects} · ${progress}`,
  };
}
