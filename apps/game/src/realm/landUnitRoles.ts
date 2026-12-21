export const landUnitRoles = {
  B: { short: "Лучники", detail: "При сближении берутся за кинжалы и уступают мечникам. Прикрывайте их пехотой." },
  RS: { short: "Копейная", detail: "Копейная конница сильна против других всадников." },
  RB: { short: "Конн. лучники", detail: "В схватке переходят на кинжалы. Разорвите дистанцию, чтобы снова стрелять." },
  RW: { short: "Конн. мечники", detail: "Конные мечники разбивают лёгкую пехоту и пеших лучников." },
  ENG: { short: "Инженеры", detail: "Ставят колья против конницы и валы для укрытия от стрел." },
  RAM: { short: "Таран", detail: "Ломает ворота в упор. Нуждается в прикрытии." },
  BAL: { short: "Баллиста", detail: "Бьёт по отрядам и воротам издали. Сближение лишает её выстрела." },
} as const;

export function landUnitRole(kind: string) {
  return Object.hasOwn(landUnitRoles, kind) ? landUnitRoles[kind as keyof typeof landUnitRoles] : undefined;
}
