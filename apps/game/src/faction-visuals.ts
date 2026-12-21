import { realmUprisingIdentity } from "@crownmere/simulation";

// Rival houses share species. Their banners, heraldry and illustrations are assigned by house.
const species = [
  0, 1, 2, 3, 4, 5, 6, 1, 4, 6, 2, 3, 5, 1, 6, 4, 2, 3, 5, 1, 2, 3, 4, 5, 6,
] as const;

const signs = [
  "○", "◒", "⌄", "⊤", "◩", "◎", "≈", "⋔", "⋀", "≋",
  "◇", "⊞", "◈", "✦", "∿", "△", "◉", "⬡", "☾", "✶", "♢", "⌂", "⫶", "⊙", "◐",
] as const;

export const factionSpecies = (id: number) => species[realmUprisingIdentity(id)?.ancestry ?? id] ?? 0;
export const factionSign = (id: number) => signs[id] ?? (realmUprisingIdentity(id) ? "⚑" : signs[0]);
