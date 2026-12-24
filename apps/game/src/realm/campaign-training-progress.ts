import { useState } from "react";

type LessonProgress = { reached: number; complete: boolean };
type Progress = Record<string, LessonProgress>;
const storageKey = "crownmere.tutorial-progress";

function readProgress(): Progress {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter(([, value]) =>
      typeof value === "object" && value !== null && Number.isSafeInteger(value.reached)
      && value.reached >= 0 && typeof value.complete === "boolean"));
  } catch {
    return {};
  }
}

export function useTrainingProgress() {
  const [progress, setProgress] = useState(readProgress);
  function mark(id: string, reached: number, complete = false) {
    const previous = progress[id];
    if (previous && previous.reached >= reached && (!complete || previous.complete)) return;
    const updated = {
      ...progress,
      [id]: { reached: Math.max(previous?.reached ?? 0, reached), complete: complete || previous?.complete === true },
    };
    setProgress(updated);
    try { localStorage.setItem(storageKey, JSON.stringify(updated)); } catch { /* The guide remains usable in this session. */ }
  }
  return { progress, mark };
}

export type TrainingProgress = ReturnType<typeof useTrainingProgress>;
