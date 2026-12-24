import type { Language } from "../locales/language";
import lessonMessages from "../locales/content-training.json";

export type TrainingText = Readonly<Record<Language, string>>;
export const trainingText = (key: keyof typeof lessonMessages): TrainingText => lessonMessages[key];

export const trainingGroups = {
  campaign: { title: trainingText("group.campaign"), icon: "map", art: "first-turn" },
  economy: { title: trainingText("group.economy"), icon: "city", art: "turn-economy" },
  trade: { title: trainingText("group.trade"), icon: "coin", art: "trade-interception" },
  diplomacy: { title: trainingText("group.diplomacy"), icon: "flag", art: "diplomacy" },
  command: { title: trainingText("group.command"), icon: "guard", art: "reinforcements" },
  tactics: { title: trainingText("group.tactics"), icon: "sword", art: "battle-controls" },
  siege: { title: trainingText("group.siege"), icon: "gate", art: "siege" },
  naval: { title: trainingText("group.naval"), icon: "bridge", art: "naval-battle" },
  world: { title: trainingText("group.world"), icon: "book", art: "chronicle" },
} as const;

export type TrainingGroup = keyof typeof trainingGroups;
export type TrainingPractice = { scenario: string; side: "attacker" | "defender" };
export type TrainingStep = { title: TrainingText; action: TrainingText; result: TrainingText };
export type TrainingLesson = {
  id: string;
  group: TrainingGroup;
  title: TrainingText;
  summary: TrainingText;
  steps: readonly TrainingStep[];
  codex?: string;
  practice?: TrainingPractice;
};
