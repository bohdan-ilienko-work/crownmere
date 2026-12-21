import { unitExperience } from "@crownmere/simulation";

export function unitExperienceLabel(battles?: number) {
  const { rank, next, battles: count } = unitExperience(battles);
  const summary = `${rank.label} · Боёв ${count}`;
  const effects = `Мораль в начале боя +${rank.morale} · Штраф за тыл и несколько атак −${rank.cohesion}`;
  const progress = next ? `До ступени «${next.label}» осталось ${next.battles - count}` : "Высшая ступень";
  return {
    summary, effects: `Мораль +${rank.morale} · Слаженность +${rank.cohesion}`,
    progress: next ? `Боёв до повышения ${next.battles - count}` : progress,
    detail: `${summary} · ${effects} · ${progress}`,
  };
}
