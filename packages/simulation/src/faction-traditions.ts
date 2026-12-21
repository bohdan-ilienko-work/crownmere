type TraditionEffect = 'rally' | 'river-post' | 'garrison-shield' | 'army-vision' | 'forest-concealment' | 'shoal-speed'
  | 'agent-vision' | 'spear-discount' | 'port-income' | 'city-vision' | 'construction-discount' | 'army-movement'
  | 'growth' | 'fleet-vision' | 'bow-morale' | 'fleet-movement' | 'timber' | 'fog-vision' | 'agent-discount'
  | 'siege-resistance' | 'gate-repair' | 'harvest' | 'agent-movement' | 'ship-discount';

interface FactionTradition {
  name: string;
  description: string;
  effect: TraditionEffect;
  amount: number;
}

const traditions: Readonly<Record<number, FactionTradition>> = {
  1: { name: 'Перекличка', description: 'Лёгкие мечники и копейщики получают 4 очка духа при первом падении до 50.', effect: 'rally', amount: 4 },
  2: { name: 'Речная почта', description: 'Открытые торговые рейсы приносят сведения о чужих флотах вдоль маршрута.', effect: 'river-post', amount: 1 },
  3: { name: 'Дежурная артель', description: 'В штурме артель поглощает первые 8 потерь одного гарнизонного отряда.', effect: 'garrison-shield', amount: 8 },
  4: { name: 'Высокий дозор', description: 'Полевые армии видят на 6 шагов дальше на карте кампании.', effect: 'army-vision', amount: 6 },
  5: { name: 'Пёстрый гребень', description: 'Лес скрывает армии на 3 дополнительных шага от наблюдателей.', effect: 'forest-concealment', amount: 3 },
  6: { name: 'Мелкая вода', description: 'В морском бою суда сохраняют на мелях 60% скорости вместо обычных 50%.', effect: 'shoal-speed', amount: 0.1 },
  7: { name: 'Тропы сквозь камыш', description: 'Самостоятельные агенты видят на 3 шага дальше.', effect: 'agent-vision', amount: 3 },
  8: { name: 'Длинное древко', description: 'Наём пеших копейщиков стоит на 6% меньше золота.', effect: 'spear-discount', amount: 6 },
  9: { name: 'Сбор у пролива', description: 'Открытый портовый рейс даёт казне 3 дополнительных золота за ход. Бонус действует один раз за державу.', effect: 'port-income', amount: 3 },
  10: { name: 'Сторожевые ярусы', description: 'Города видят на 4 шага дальше.', effect: 'city-vision', amount: 4 },
  11: { name: 'Мера артели', description: 'Городские проекты стоят на 5% меньше золота.', effect: 'construction-discount', amount: 5 },
  12: { name: 'Тропа полоза', description: 'Сухопутные армии получают 5 дополнительных ОП в начале своего хода.', effect: 'army-movement', amount: 5 },
  13: { name: 'Двор к двору', description: 'Снабжаемые города получают 2 дополнительных очка роста за ход. Болезни и осада приостанавливают бонус.', effect: 'growth', amount: 2 },
  14: { name: 'Глаз в проливе', description: 'Флоты видят на 4 шага дальше на карте кампании.', effect: 'fleet-vision', amount: 4 },
  15: { name: 'Белое оперение', description: 'Пешие лучники начинают бой с 3 дополнительными очками духа.', effect: 'bow-morale', amount: 3 },
  16: { name: 'Красный парус', description: 'Флоты получают 5 дополнительных ОП в начале своего хода.', effect: 'fleet-movement', amount: 5 },
  17: { name: 'Отборный лес', description: 'Неосаждённые лесные промыслы дают по 1 дополнительной древесине, до 3 на державу за ход.', effect: 'timber', amount: 3 },
  18: { name: 'Сумеречный дозор', description: 'В тумане дозоры городов, армий и флотов видят на 3 шага дальше.', effect: 'fog-vision', amount: 3 },
  19: { name: 'Гостевой порог', description: 'Наём любого агента стоит на 5% меньше золота.', effect: 'agent-discount', amount: 5 },
  20: { name: 'Закладные брусья', description: 'Ворота теряют до 3 очков прочности меньше за ход осады.', effect: 'siege-resistance', amount: 3 },
  21: { name: 'Ольховые стяжки', description: 'После снятия осады ворота восстанавливают 5 дополнительных очков прочности за ход.', effect: 'gate-repair', amount: 5 },
  22: { name: 'Запас у канала', description: 'Неосаждённые продовольственные промыслы дают по 1 дополнительной еде, до 3 на державу за ход.', effect: 'harvest', amount: 3 },
  23: { name: 'Тихий след', description: 'Агенты получают 5 дополнительных ОП в начале своего хода.', effect: 'agent-movement', amount: 5 },
  24: { name: 'Ракушечная верфь', description: 'Строительство корабля стоит на 6% меньше золота.', effect: 'ship-discount', amount: 6 },
};

export function realmFactionTradition(faction: number | null | undefined): FactionTradition | undefined {
  return faction == null ? undefined : traditions[faction];
}

export function factionTraditionBonus(faction: number | null | undefined, effect: TraditionEffect): number {
  const tradition = realmFactionTradition(faction);
  return tradition?.effect === effect ? tradition.amount : 0;
}
