import { commodityNames } from './realm-development';
import type { ProvinceCommodity } from './realm-development';

export type RealmProvinceEffectKind = 'gold' | 'reserves' | 'supplies' | 'growth' | 'garrison' | 'gate' | 'dock'
  | 'income' | 'harvest' | 'production' | 'food-upkeep' | 'growth-rate' | 'garrison-recovery' | 'gate-repair'
  | 'infantry-drill' | 'archery-drill' | 'cavalry-drill'
  | 'army-movement' | 'fleet-movement' | 'construction-speed' | 'construction-discount';

export interface RealmProvinceEffect {
  kind: RealmProvinceEffectKind;
  amount: number;
  label: string;
  commodity?: ProvinceCommodity;
}

type ProvinceEventSite = 'any' | 'coast' | 'inland' | 'city' | 'siege' | ProvinceCommodity;

export interface RealmProvinceEventDefinition {
  kind: string;
  title: string;
  description: string;
  site: ProvinceEventSite;
  effects: readonly RealmProvinceEffect[];
  turns: number;
  cost?: number;
}

const effectNames: Record<RealmProvinceEffectKind, string> = {
  gold: 'золота', reserves: 'резервов', supplies: 'единиц запасов', growth: 'к росту города', garrison: 'к численности гарнизона',
  gate: 'прочности ворот', dock: 'к состоянию причала', income: 'золота за ход', harvest: 'к урожаю за ход',
  production: 'к добыче за ход', 'food-upkeep': 'к расходу еды за ход', 'growth-rate': 'к росту за ход',
  'garrison-recovery': 'к восстановлению гарнизона', 'gate-repair': 'к ремонту ворот за ход', 'army-movement': 'ОП у местных армий',
  'infantry-drill': 'к духу пехоты и +2 защиты в начале боя',
  'archery-drill': 'к духу пеших и конных лучников и +2 защиты в начале боя',
  'cavalry-drill': 'к духу конницы ближнего боя и +2 защиты в начале боя',
  'fleet-movement': 'ОП у флотов в порту', 'construction-speed': 'к прогрессу стройки за ход', 'construction-discount': '% к скидке на строительство',
};

const effect = (kind: RealmProvinceEffectKind, amount: number, commodity?: ProvinceCommodity): RealmProvinceEffect => ({
  kind, amount, ...(commodity ? { commodity } : {}),
  label: `${amount > 0 ? '+' : '−'}${Math.abs(amount)} ${effectNames[kind]}${commodity ? ` · ${commodityNames[commodity]}` : ''}`,
});

export const immediateProvinceEffects: readonly RealmProvinceEffectKind[] = ['gold', 'reserves', 'supplies', 'growth', 'garrison', 'gate', 'dock'];

export const realmProvinceEventCatalog = [
  { kind: 'fair', title: 'Ярмарка на большом тракте', description: 'Купцы пополнили казну. На время ярмарки город получит дополнительную выручку.', site: 'city', turns: 2,
    effects: [effect('gold', 13), effect('income', 6)] },
  { kind: 'found-coins', title: 'Клад старого перевозчика', description: 'Ремонтники мостовой нашли опечатанный ларец. Монеты сдали в городскую казну.', site: 'any', turns: 0,
    effects: [effect('gold', 28)] },
  { kind: 'granary-fire', title: 'Пожар в амбаре', description: 'Пламя уничтожило часть запасов. Торговцы несколько ходов будут обходить повреждённый двор.', site: 'food', turns: 2,
    effects: [effect('supplies', -6, 'food'), effect('income', -4)] },
  { kind: 'broken-dike', title: 'Прорыв плотины', description: 'Вода затопила низины. Урожай снизится, пока деревни восстанавливают поля.', site: 'food', turns: 3,
    effects: [effect('growth', -10), effect('harvest', -3)] },
  { kind: 'good-catch', title: 'Большой ход рыбы', description: 'Рыбаки вернулись с полными сетями и нашли новые места для лова.', site: 'coast', turns: 2,
    effects: [effect('supplies', 8, 'food'), effect('harvest', 3)] },
  { kind: 'migrants', title: 'Семьи переселенцев', description: 'Караван семей нашёл пристанище. Новые жители обустраивают дворы и пополняют резерв.', site: 'inland', turns: 2,
    effects: [effect('reserves', 7), effect('growth-rate', 4)] },
  { kind: 'new-seam', title: 'Богатая рудная жила', description: 'Горняки нашли новый пласт руды. Добыча вырастет, пока его разрабатывают.', site: 'iron', turns: 3,
    effects: [effect('supplies', 3, 'iron'), effect('production', 2, 'iron')] },
  { kind: 'mine-collapse', title: 'Обвал горной выработки', description: 'Штольню завалило. Рабочие поднимают завалы и теряют часть обычной добычи.', site: 'iron', turns: 2,
    effects: [effect('production', -2, 'iron'), effect('gold', -9)] },
  { kind: 'old-quarry', title: 'Заброшенная каменоломня', description: 'Каменотёсы открыли забытую выработку и расчистили подъезд для возов.', site: 'stone', turns: 3,
    effects: [effect('supplies', 5, 'stone'), effect('production', 2, 'stone')] },
  { kind: 'landslide', title: 'Оползень на дороге', description: 'Склон перекрыл несколько подъездов. Пока их расчищают, поставки камня и движение армий замедлены.', site: 'inland', turns: 2,
    effects: [effect('supplies', -3, 'stone'), effect('army-movement', -10)] },
  { kind: 'fallen-forest', title: 'Ветровал в урочище', description: 'Буря повалила много деревьев. Лесорубы заберут древесину, пока она не отсырела.', site: 'timber', turns: 2,
    effects: [effect('supplies', 7, 'timber'), effect('production', 2, 'timber')] },
  { kind: 'timber-blight', title: 'Болезнь деревьев', description: 'Лесной приказ запретил рубить заражённые участки. Добыча снизится на время санитарной рубки.', site: 'timber', turns: 3,
    effects: [effect('production', -2, 'timber')] },
  { kind: 'spawning-ban', title: 'Запрет лова на нерест', description: 'Старейшины берегут рыбные места. В ближайшие ходы городу придётся жить на меньшем улове.', site: 'coast', turns: 2,
    effects: [effect('harvest', -3), effect('food-upkeep', 1)] },
  { kind: 'broken-pier', title: 'Баржа выбила сваи', description: 'Сорвавшаяся баржа повредила причал. Портовым командам потребуется время, чтобы освободить подход.', site: 'coast', turns: 2,
    effects: [effect('dock', -24), effect('fleet-movement', -12)] },
  { kind: 'harbor-hands', title: 'Сход портовых плотников', description: 'Вольные артели бесплатно сменили гнилые сваи и расчистили гавань.', site: 'coast', turns: 2,
    effects: [effect('dock', 22), effect('fleet-movement', 8)] },
  { kind: 'recruitment-feast', title: 'Сход добровольцев', description: 'После городских игр десятки добровольцев записались в резерв и помогли местной охране.', site: 'any', turns: 0,
    effects: [effect('reserves', 13), effect('garrison', 8)] },
  { kind: 'lost-supply-wagon', title: 'Потерянный обоз', description: 'Кладовщики не дождались обозов. Пришлось сократить запасы еды и древесины.', site: 'any', turns: 0,
    effects: [effect('supplies', -5, 'food'), effect('supplies', -3, 'timber')] },
  { kind: 'wall-subsidence', title: 'Просели ворота', description: 'Старый фундамент дал трещину. Ворота потеряли прочность, работы по восстановлению замедлились.', site: 'city', turns: 2,
    effects: [effect('gate', -18), effect('gate-repair', -6)] },
  { kind: 'guild-repairs', title: 'Гильдии укрепили ворота', description: 'Каменщики предложили укрепить въезд за свой счёт и оставили городу бригаду.', site: 'city', turns: 2,
    effects: [effect('gate', 20), effect('gate-repair', 8)] },
  { kind: 'bad-water', title: 'Испорченный колодец', description: 'Пока ищут источник загрязнения, приходится подвозить воду. Расход пайков вырос.', site: 'any', turns: 2,
    effects: [effect('garrison', -6), effect('food-upkeep', 2)] },
  { kind: 'food-preservation', title: 'Соление запасов', description: 'Местные семьи устроили общий погреб. Пайки хранятся дольше, город расходует меньше еды.', site: 'any', turns: 3,
    effects: [effect('food-upkeep', -2)] },
  { kind: 'tax-strike', title: 'Спор о рыночном сборе', description: 'Торговые ряды закрылись в знак протеста. До примирения в казну поступает меньше золота.', site: 'city', turns: 3,
    effects: [effect('income', -6), effect('growth-rate', -3)] },
  { kind: 'night-resupply', title: 'Ночная поставка гарнизону', description: 'Под покровом темноты жители пронесли запасы через осадное кольцо.', site: 'siege', turns: 0,
    effects: [effect('supplies', 6, 'food'), effect('garrison', 12)] },
  { kind: 'stray-shot', title: 'Попадание в надвратный склад', description: 'Осадный снаряд разбил кладовую и ранил её охрану.', site: 'siege', turns: 0,
    effects: [effect('gate', -12), effect('garrison', -5), effect('supplies', -3, 'food')] },
  { kind: 'master-builder', title: 'Зодчий предлагает работу', description: 'Зодчий возьмёт на себя смету и наймёт обученную артель для городских строек.', site: 'any', turns: 3, cost: 54,
    effects: [effect('construction-speed', 1), effect('construction-discount', 15)] },
  { kind: 'master-hydrology', title: 'Гидротехник у городских ворот', description: 'Инженер отведёт лишнюю воду и устроит полив там, где пересыхает почва.', site: 'food', turns: 4, cost: 42,
    effects: [effect('harvest', 5), effect('growth-rate', 4)] },
  { kind: 'master-medicine', title: 'Лекарь ищет покровителя', description: 'Лекарь возьмёт местную охрану под присмотр и поможет восстановить городской уклад после болезней.', site: 'any', turns: 3, cost: 38,
    effects: [effect('garrison-recovery', 18), effect('growth-rate', 4)] },
  { kind: 'master-routes', title: 'Проводник предлагает услуги', description: 'Проводник расставит знаки на тропах и устроит склады для полевых отрядов.', site: 'inland', turns: 3, cost: 34,
    effects: [effect('army-movement', 14), effect('food-upkeep', -1)] },
  { kind: 'master-pilot', title: 'Штурман вернулся из дальнего плавания', description: 'Штурман обучит местные команды вести флот через мелководье быстрее.', site: 'coast', turns: 3, cost: 40,
    effects: [effect('fleet-movement', 18)] },
  { kind: 'master-steward', title: 'Счётчик торговой палаты', description: 'Купеческий счётчик наладит сбор рыночной пошлины и уменьшит потери зерна в складах.', site: 'city', turns: 4, cost: 41,
    effects: [effect('income', 13), effect('food-upkeep', -1)] },
  { kind: 'master-mason', title: 'Каменщик предлагает восстановить ворота', description: 'Каменщик привезёт приспособления для ремонта ворот, а его ученики помогут городским стройкам.', site: 'city', turns: 3, cost: 47,
    effects: [effect('gate-repair', 16), effect('construction-discount', 12)] },
  { kind: 'master-forge', title: 'Поставщик руды и кузнец', description: 'Странствующий кузнец обещает открыть запасной рудный склад и наладить выплавку.', site: 'any', turns: 3, cost: 35,
    effects: [effect('production', 3, 'iron'), effect('garrison-recovery', 6)] },
  { kind: 'master-carpentry', title: 'Плотник и его подмастерья', description: 'Плотницкая артель поставит больше леса и удешевит новые постройки.', site: 'any', turns: 3, cost: 33,
    effects: [effect('production', 3, 'timber'), effect('construction-discount', 10)] },
  { kind: 'master-quarry', title: 'Горный мастер ищет заказчика', description: 'Мастер поставит блоки из новых выработок и обучит рабочих монтажу кладки.', site: 'inland', turns: 4, cost: 43,
    effects: [effect('production', 2, 'stone'), effect('gate-repair', 9)] },
  { kind: 'master-shipwright', title: 'Старый корабел просит место на верфи', description: 'Корабел укрепит причалы и возьмёт под опеку команды местных флотов.', site: 'coast', turns: 3, cost: 49,
    effects: [effect('dock', 24), effect('fleet-movement', 10), effect('construction-speed', 1)] },
  { kind: 'master-provisioner', title: 'Закупщик предлагает снабжать город', description: 'Закупщик привезёт первый обоз и позаботится о хранении припасов.', site: 'any', turns: 4, cost: 37,
    effects: [effect('supplies', 9, 'food'), effect('food-upkeep', -2), effect('harvest', 2)] },
  { kind: 'master-infantry', title: 'Ветеран щитового строя', site: 'any', turns: 4, cost: 55,
    description: 'Ветеран научит ополченцев, мечников и копейщиков держать строй под натиском. Занятия пройдут во всех войсках державы.',
    effects: [effect('infantry-drill', 7)] },
  { kind: 'master-archery', title: 'Мастер дальней стрельбы', site: 'any', turns: 4, cost: 45,
    description: 'Лучница научит стрелков менять позиции под огнём и прикрывать товарищей. Обучение доступно всем лучникам державы.',
    effects: [effect('archery-drill', 7)] },
  { kind: 'master-cavalry', title: 'Наставник всадников', site: 'any', turns: 4, cost: 50,
    description: 'Всадник берётся обучить конные отряды державы встречному удару. Конные лучники обучаются отдельно.',
    effects: [effect('cavalry-drill', 7)] },
] satisfies readonly RealmProvinceEventDefinition[];
