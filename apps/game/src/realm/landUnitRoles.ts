export const landUnitRoles = {
  M: { short: "Militia", detail: "Inexpensive melee infantry. Weaker than light swordsmen in attack, defense and morale." },
  B: { short: "Archers", detail: "Archers switch to daggers in melee and are weaker than swordsmen. Keep infantry nearby." },
  RS: { short: "Spear cavalry", detail: "Spear cavalry excels against other cavalry." },
  RB: { short: "Horse archers", detail: "Horse archers use daggers in melee. Break away to resume shooting." },
  RW: { short: "Sword cavalry", detail: "Sword cavalry excels against light infantry and foot archers." },
  ENG: { short: "Engineers", detail: "Build stakes against cavalry and earthworks for missile cover." },
  RAM: { short: "Battering ram", detail: "Breaks gates at close range. Needs cover." },
  BAL: { short: "Ballista", detail: "Fires on units and gates from range. It cannot fire at close quarters." },
  CAT: { short: "Catapult", detail: "Lobs stones in a high arc. Especially dangerous to tight formations and defenders on walls." },
  TREB: { short: "Trebuchet", detail: "Heavy long-range engine for battering walls and towers. Slow to move and reload." },
} as const;

export function landUnitRole(kind: string) {
  return Object.hasOwn(landUnitRoles, kind) ? landUnitRoles[kind as keyof typeof landUnitRoles] : undefined;
}
