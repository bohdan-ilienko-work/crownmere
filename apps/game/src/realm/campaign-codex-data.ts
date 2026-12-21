import {
  BATTLE_COMMANDER_GUARD, cityProjectQuote, cityUniqueDistrict, cityWeatherDescriptions, cityWeatherNames, commodityNames, districtCosts, districtNames,
  districtTypes, immediateProvinceEffects, imperialCapitalId, LAND_UNITS, NAVAL_SHIPS, provinceCommodities, provinceSpecialty,
  realmFactionIdentity, realmFoundingCommanders, realmProvinceEventCatalog, realmRecruitOptions, realmShipyardRules, realmVictoryProvinces,
  realmVictoryRounds, recruitDistricts, trainingTurns, uniqueDistricts,
} from "@crownmere/simulation";
import type { atlas, CityWeather, DistrictType, LandUnitKind, ProvinceStock, RealmState, ShipKind, UniqueDistrictKind } from "@crownmere/simulation";
import { factionSpecies } from "../faction-visuals";
import { campaignEconomyArticles } from "./campaign-codex-economy";
import { campaignRuleArticles } from "./campaign-codex-rules";
import { theme } from "./ui";
import type { CodexArticle } from "./campaign-codex-types";

type Atlas = typeof atlas;
const ru = new Intl.NumberFormat("ru");
const fact = (label: string, value: string | number) => ({ label, value: typeof value === "number" ? ru.format(value) : value });
const materials = (stock?: Partial<ProvinceStock>) => provinceCommodities.flatMap(kind => {
  const amount = stock?.[kind];
  return amount ? [`${commodityNames[kind]} ${amount}`] : [];
}).join(" · ");

const unitLore: Record<LandUnitKind, string> = {
  M: "Дешёвый первый набор. Пригодится для гарнизона и восполнения потерь, а с нужным кварталом его можно переподготовить в специализированный отряд.",
  L: "Подвижная пехота с мечами. Быстрее тяжёлых мечников и опаснее лучников при контакте. Подходит для обхода и прорыва к стрелкам.",
  P: "Удерживают линию и встречают конницу остриём. Ставьте копейщиков поперёк подходов и у узких проходов.",
  H: "Тяжёлая пехота для рукопашной. Высокая защита и стойкость помогают в плотном бою, особенно если есть поддержка с флангов.",
  B: "Стрелки для боя с дистанции. На стенах и возвышенностях выигрывают в дальности. В рукопашной переходят на кинжалы и сильно уступают мечникам.",
  R: "Быстрый ближний отряд для обходов и преследования. На открытой земле проще использовать преимущества конницы.",
  S: "Осадная машина для пролома ворот. Подведите её к нужным воротам и прикройте пехотой на подходе.",
  RS: "Копейная конница для быстрого удара на открытом пространстве. Планируйте фланг по широкому маршруту и избегайте кольев и плотной линии копейщиков.",
  RB: "Самый быстрый из конных отрядов. Может вести стрельбу и менять позицию. Вплотную к противнику пользуется кинжалами.",
  RW: "Быстрая конница ближнего боя с более высоким начальным духом. Подходит для давления на фланг и погони за бегущими.",
  RAM: "Прочная осадная машина для атаки ворот. Подходит вплотную к цели и нуждается в прикрытии от вражеской пехоты.",
  BAL: "Дальнобойное осадное орудие. Может обстреливать отряды и укрепления. Ему нужны свободная линия огня и расстояние до цели.",
  ENG: "Могут выставлять колья и возводить земляной вал. При штурме инженеры ускоряют развёртывание лестниц рядом с рабочим участком стены.",
};

const shipLore: Record<ShipKind, string> = {
  boat: "Доступна с первого уровня порта. Универсальный корабль для первого флота, сопровождения маршрутов и переброски небольшого отряда.",
  swift: "Самое быстрое судно. Удобно для разведки и раннего выхода к цели морского боя. Перевозит один сухопутный отряд.",
  barge: "Медленное, но вместительное судно. Хорошо подходит для перевозки армии и помогает удерживать район морского боя.",
};

const unitArticles: CodexArticle[] = [
  ...(Object.entries(LAND_UNITS) as [LandUnitKind, typeof LAND_UNITS[LandUnitKind]][]).map(([kind, unit]): CodexArticle => {
    const cost = realmRecruitOptions[kind];
    const requirements = recruitDistricts[kind] ?? [];
    return {
      id: `unit-${kind}`, section: "units", title: unit.name, summary: unitLore[kind], art: { unit: kind },
      keywords: [kind, requirements.length ? "набор" : "ополчение"],
      facts: [fact(unit.figures === 1 ? "Машин при полной силе" : "Бойцов при полной силе", unit.figures),
        fact("Скорость", unit.speed), fact("Атака", unit.attack), ...("dagger" in unit ? [fact("Атака кинжалом", unit.dagger)] : []),
        fact("Защита", unit.defense), fact("Начальный дух", unit.morale), fact("Базовая цена", `${cost.gold} золота · ${cost.reserves} рез.`),
        ...(cost.materials ? [fact("Материалы", materials(cost.materials))] : []), fact("Содержание за ход", `${cost.upkeep} золота`),
        fact("Обучение", `${trainingTurns[kind]} ход.`),
        fact("Условия набора", requirements.map(([district, level]) => `${districtNames[district]} ур. ${level}`).join(" · ") || "Город с очередью найма")],
      related: [...requirements.map(([district]) => `building-${district}`), "recruitment", "morale",
        ...(["B", "RB"].includes(kind) ? ["archers"] : []), ...(["ENG", "RAM", "BAL", "S"].includes(kind) ? ["engineering", "siege"] : [])],
    };
  }),
  { id: "unit-guard", section: "units", title: "Охрана полководца", summary: "Именной конный отряд сопровождает полководца. В бою его видят свои отряды, и разгром охраны может серьёзно ударить по их духу.",
    keywords: ["командир", "телохранители", "всадники"], art: { unit: "guard" },
    facts: [fact("Бойцов при полной силе", BATTLE_COMMANDER_GUARD.figures), fact("Атака", BATTLE_COMMANDER_GUARD.attack),
      fact("Защита", BATTLE_COMMANDER_GUARD.defense), fact("Начальный дух", BATTLE_COMMANDER_GUARD.morale)], related: ["morale", "dynasties", "event-commission"] },
  ...(Object.entries(NAVAL_SHIPS) as [ShipKind, typeof NAVAL_SHIPS[ShipKind]][]).map(([kind, ship]): CodexArticle => ({
    id: `ship-${kind}`, section: "units", title: ship.name, summary: shipLore[kind], keywords: ["флот", "корабль", "верфь"], art: { unit: kind },
    facts: [fact("Скорость", ship.speed), fact("Вес при удержании цели", ship.weight), fact("Давление в ближнем бою", ship.pressure),
      fact("Мест для сухопутных отрядов", ship.transport), fact("Стоимость", `${ship.gold} золота · ${ship.reserves} рез.`),
      fact("Содержание за ход", `${ship.upkeep} золота`), fact("Нужный уровень порта", realmShipyardRules[kind].level),
      fact("Постройка", `${realmShipyardRules[kind].turns} ход.`)], related: ["building-port", "fleets", "naval-battle"],
  })),
];

const districtLore: Record<DistrictType, string> = {
  works: "Усиливает промысел провинции. В зависимости от местности это могут быть рудный двор, лесопильня, каменный двор или каналы и амбары.",
  barracks: "Даёт доступ к лучникам и их обучению. Высокий уровень также удешевляет набор отрядов.",
  "sword-school": "Готовит лёгких мечников, а со второго уровня и тяжёлых. В городе первого уровня можно начать с этой школы.",
  "spear-school": "Доступ к найму копейщиков и переподготовке ополчения. Завершив обучение, пехота отправится к выбранной армии.",
  forge: "Готовит инженеров. Вместе с конюшнями открывает конных мечников, а ещё даёт возможность построить осадную мастерскую.",
  stables: "Полноценный конный квартал с дворами и загонами. Здесь набирают всадников и конных копейщиков. Второй уровень открывает конных лучников, а оружейная позволяет нанять конных мечников.",
  workshop: "Готовит повозки и тараны. На втором уровне можно собрать баллисту, которая достаёт до ворот и отрядов издали.",
  walls: "Укрепляют ворота, увеличивают число защитников и меняют боевую планировку. У разных крепостей могут быть частокол, каменные стены или два пояса стен.",
};

const buildArticles: CodexArticle[] = [
  ...districtTypes.map((district): CodexArticle => {
    const cost = districtCosts[district];
    const hires = Object.keys(recruitDistricts).filter(kind => recruitDistricts[kind as LandUnitKind]?.some(([required]) => required === district));
    return { id: `building-${district}`, section: "buildings", title: districtNames[district], summary: districtLore[district],
      facts: [fact("Уровни", "1–3"), fact("Город для первого уровня", cost.cityLevel),
        ...(cost.requires ? [fact("Нужен квартал", `${districtNames[cost.requires[0]]} ур. ${cost.requires[1]}`)] : []),
        fact("Базовая стоимость первого уровня", `${cost.gold} золота`), fact("Материалы первого уровня", materials(cost.supplies)),
        fact("Базовый срок первого уровня", `${cost.turns} ход.`)],
      related: ["city-projects", ...hires.map(kind => `unit-${kind}`), ...(district === "walls" ? ["walls", "siege"] : [])] };
  }),
  { id: "building-citadel", section: "buildings", title: "Крепость и цитадель", summary: "Уровень города определяет размер укреплений, вместимость городской застройки, гарнизон и доступ к сложным кварталам.",
    keywords: ["замок", "частокол", "стены", "палисад", "дворец", "развитие города"],
    paragraphs: ["Развитие до шестого уровня меняет облик города на тактической карте. От рельефа и состава построек зависят подходы и план улиц.",
      "Цитадель остаётся частью города. Контроль внутреннего двора может решить исход осады. У крепости бывают несколько ворот и лестниц."],
    related: ["building-walls", "city-projects", "siege", "palace"] },
  { id: "building-port", section: "buildings", title: "Морской порт и ремонт причала", summary: "Через порт строят и ремонтируют суда, грузят армии и открывают межматериковую торговлю.",
    facts: [fact("Уровни", "1–3"), fact("Строится", "В прибрежных городах с причалом"), fact("Ремонт причала", "1–2 хода в зависимости от повреждений")],
    paragraphs: ["Повышение уровня открывает новые суда и увеличивает вместимость порта. Блокада, плохая погода и повреждённый причал могут уменьшить или остановить рейсовый доход.", "Порт можно модернизировать и ремонтировать. Снос недоступен."],
    related: ["ports", "fleets", "trade-contracts", ...Object.keys(NAVAL_SHIPS).map(kind => `ship-${kind}`)] },
  { id: "building-market", section: "buildings", title: "Рыночный район", summary: "Торговый квартал даёт доход. Высокие уровни расширяют его застройку на тактической карте и требуют развития самого города.",
    facts: [fact("Уровни", "1–3"), fact("Базовый срок", "2–4 хода")], related: ["city-projects", "trade-contracts", "taxes"] },
  { id: "building-irrigation", section: "buildings", title: "Орошение", summary: "Каналы поднимают урожай и смягчают последствия засухи. Второй уровень орошения доступен в городе второго уровня.",
    facts: [fact("Уровни", "1–2"), fact("Базовая стоимость", "60 / 100 золота"), fact("Базовый срок", "1 / 2 хода")],
    paragraphs: ["Осаждающая армия может разорить каналы. Разграбление города тоже повреждает орошение. Восстановление занимает один или два хода в зависимости от уровня каналов."],
    related: ["population", "supplies", "event-drought", "city-projects", "siege"] },
  ...(Object.entries(uniqueDistricts) as [UniqueDistrictKind, typeof uniqueDistricts[UniqueDistrictKind]][]).map(([kind, detail]): CodexArticle => ({
    id: `building-${kind}`, section: "buildings", title: detail.name, summary: detail.detail,
    keywords: ["уникальный район", "промысел"], facts: [fact("Уровни", "1–3"), fact("Материалы первого уровня", materials(detail.supplies)), fact("Базовый срок", "2–4 хода")],
    paragraphs: ["В каждом городе доступен один вид особого квартала. Его выбирает местный промысел или тип побережья. Название в городе может отличаться."],
    related: ["building-works", "city-projects", ...(kind === "shipyard" || kind === "saltworks" ? ["building-port"] : [])],
  })),
];

const lineages = ["", "Жабы", "Карпы", "Бобры", "Цапли", "Тритоны", "Выдры"];
const factionLore = ["",
  "В Тинном Дворе сходятся дороги западных лесов и морские рейсы. Переправы на подступах к столице помогают сдерживать вторжения и выводить войска к соседним городам.",
  "Купеческие караваны Карпов связывают их пристани с внутренними городами. Открытые рейсы одновременно приносят доход и помогают следить за чужими флотами.",
  "Поселения Бобров держатся на рабочих артелях и укреплённых дворах. В бою крепкая гарнизонная охрана даёт время подвести полевую армию.",
  "Цапли следят за сухопутными путями с дозорных возвышенностей. Их заметный козырь при движении армии — увеличенный обзор.",
  "Тритоны знают узкие тропы и заросшие берега. Леса и скрытые подходы особенно подходят для их армий.",
  "Выдры выросли на побережье. Их флот лучше чувствует себя на мелководье, где движение противников может замедлиться.",
  "Камышники держат западные лесные дороги и Вересковый порт. Гавань позволяет искать торговых партнёров за морем, пока сухопутная дружина прикрывает столицу.",
  "Косари основали дом на скалах Восточного материка. С суши к их владению идут горные дороги, а с моря открывается отдельный подход.",
  "Островники обосновались в Кедровой гавани на пересечении морских путей. Её флот связывает остров со столицами за проливами.",
  "Омутники обосновались на Западном материке. Их первый выбор — укреплять столичный гарнизон или выводить дружину к ближайшим дорогам.",
  "Владение Плотников выросло вокруг ремесленных дворов. Наладив сырьё и найм, они могут искать выход к новым рынкам.",
  "Полозы держат собственный двор. Полевой отряд прикрывает подходы, пока правитель ищет проход через соседние земли или заключает первые договоры.",
  "Рябинники начинают с одного города. Близость соперников делает наблюдение за дорогами и ранние договоры такими же важными, как собственный гарнизон.",
  "Тиховоды живут у Солёного мыса. Для расширения за проливом им пригодятся причал, суда и свободная высадка.",
  "Белокрылы ведут дозор на востоке. Закрепившись в родной провинции, они могут отправить разведчиков вдоль побережья и трактов.",
  "Дружина Яркочешуя защищает свой город и ближайшие переправы. Правитель может вырасти через местные союзы или освоение соседних владений.",
  "Короеды ведут дела из собственной ремесленной провинции. Запасы и свободные дороги позволяют им готовить дальнейшее расширение.",
  "Лунники следят за окрестностями из единственного стартового владения. Даже небольшая полевая дружина может прикрыть подступы к городу.",
  "Вересковые начинают собственную кампанию рядом с более крупными державами. Соглашение о проходе позволяет искать союзников и пути в обход закрытых границ.",
  "Багряники укрепляют свой двор и начинают набор с местной школы. Сохранить армию на ранних ходах помогает разведка соседних городов.",
  "Ольховики начинают с одного владения, где власть династии опирается на гарнизон и собственную полевую дружину.",
  "Тростниковые берегут подступы к своему городу. Свободный тракт позволяет им вывести из гарнизона войска и прикрывать соседние провинции.",
  "Темноводы держат независимый столичный двор. Укрепление тыла и наблюдение за ближайшими армиями дают время заключить первые договоры.",
  "Ракушники основали владение у морского пролива. Порт даёт им путь к обмену припасами и переброске отрядов на соседние острова.",
];

function factionArticles(atlas: Atlas): CodexArticle[] {
  return atlas.factions.map(({ id, name, capital }) => {
    const seat = atlas.provinces.find(province => province.id === capital);
    const founders = realmFoundingCommanders(id);
    const ability = id <= 6 ? theme[id as keyof typeof theme] : undefined;
    return { id: `faction-${id}`, section: "factions", title: name, summary: factionLore[id] ?? "Держава со своим правителем, войсками и дипломатией.",
      keywords: [lineages[factionSpecies(id)], ...(seat ? [seat.name] : [])], art: { faction: id },
      facts: [fact("Род", lineages[factionSpecies(id)]), fact("Родовая столица", seat?.name ?? capital),
        fact("Полный состав, классический старт", id <= 6 ? "6 провинций" : "1 провинция"),
        ...(founders ? [fact("Полководец", founders.general), fact("Адмирал", founders.admiral)] : []),
        ...(ability ? [fact(ability.ability, ability.trait)] : [])],
      related: [`province-${capital}`, "full-campaign", "dynasties", "diplomacy", "uprisings"] };
  });
}

const eventSites = { any: "Любая провинция", coast: "Провинция с прибрежным городом", inland: "Внутренняя провинция",
  city: "Город", siege: "Город в осаде", ...commodityNames } as const;
const eventArticles: CodexArticle[] = [
  ...(Object.entries(cityWeatherNames) as [CityWeather, string][]).map(([kind, title]): CodexArticle => ({
    id: `event-${kind}`, section: "events", title, summary: cityWeatherDescriptions[kind], keywords: ["климат", "погода"], art: { event: kind },
    related: ["chronicle", "supplies", ...(kind === "drought" || kind === "rain" ? ["building-irrigation"] : ["ports"])],
  })),
  ...realmProvinceEventCatalog.map((event): CodexArticle => ({
    id: `event-${event.kind}`, section: "events", title: event.title, summary: event.description,
    art: { event: event.kind }, keywords: [event.kind, "случайное событие", ...(event.kind.startsWith("master-") ? ["мастер", "баф"] : [])],
    facts: [fact("Место", eventSites[event.site]), ...(event.turns > 0 ? [fact("Длительность", `${event.turns} ход.`)] : []),
      ...("cost" in event ? [fact("Цена согласия", `${event.cost} золота`)] : []),
      ...event.effects.map(effect => fact(immediateProvinceEffects.includes(effect.kind) ? "Сразу" : "Пока действует", effect.label))],
    ...("cost" in event ? { choices: [{ title: "Принять предложение", text: "Оплатить работу и активировать перечисленные эффекты." },
      { title: "Отказать", text: "Сохранить золото. Эффекты предложения не вступают в силу." }] } : {}),
    related: ["chronicle", ...(event.site === "coast" ? ["ports"] : []), ...(event.site === "siege" ? ["siege"] : [])],
  })),
  { id: "event-commission", section: "events", title: "Новый полководец", summary: "Редкая победа армии без полководца может открыть возможность произвести отличившегося бойца в командиры.",
    paragraphs: ["В журнале появляется решение. Назначение стоит золота и даёт армии нового персонажа с навыками и конной охраной. Предложение возникает только после подходящего боя и с ограничением по частоте."],
    related: ["unit-guard", "dynasties", "chronicle"] },
  { id: "event-rebellion", section: "events", title: "Выход мятежников", summary: "При полном недовольстве мятежная дружина собирается за городскими стенами и может осадить город.", related: ["uprisings", "taxes", "occupation", "chronicle"] },
];

const campaignArticles: CodexArticle[] = [
  { id: "full-campaign", section: "campaign", title: "Старт кампании", summary: "На карте два материка и острова. Выберите свою державу и состав соперников, затем разыграйте классическое или перемешанное открытие.",
    paragraphs: ["При полном составе у шести исходных держав по шесть провинций, у остальных восемнадцати по одной. Стартовый размер определяет исходное положение. У всех свои ходы, армия, экономика и дипломатия.",
      "Классический вариант распределяет владения вокруг родовых столиц. Перемешивание меняет владения в пределах материков. При сокращении состава освободившиеся владения распределяются между участниками или становятся нейтральными."],
    related: ["first-turn", "palace", "land-movement", "diplomacy", "controls-and-saves"] },
  { id: "controls-and-saves", section: "campaign", title: "Камера, управление и сохранения",
    summary: "Камера кампании двигается перетаскиванием. Для масштаба используйте щипок, двойное касание пустой карты, жест второго касания с удержанием или кнопки + и −.",
    paragraphs: ["Нажатие на знамя выделяет его отряд или флот. Следующее касание карты отдаёт приказ, а касание своего города позволяет занять его гарнизоном. Кнопка закрытия карточки снимает выделение.",
      "Кампания автоматически сохраняется на устройстве. Статус последнего сохранения показан внизу карты. Вернуться к партии можно кнопкой «Продолжить» в главном меню. Звук и другие параметры доступны в настройках."],
    related: ["land-movement", "battle-controls", "first-turn"] },
  { id: "palace", section: "campaign", title: "Венечный двор и победа", summary: "Венечный двор — имперская крепость. Чтобы победить, удерживайте дворец вместе с достаточным числом провинций несколько раундов подряд.",
    facts: [fact("Нужно провинций", realmVictoryProvinces), fact("Нужно раундов удержания", realmVictoryRounds)],
    paragraphs: ["Армия при дворце защищает крепость с самого начала. Подготовьте осадные машины, подкрепления и снабжение. Потеря дворца или нужного числа владений сбрасывает отсчёт."],
    related: [`province-${imperialCapitalId}`, "siege", "reinforcements", "building-citadel"] },
  { id: "chronicle", section: "events", title: "Летопись и действующие эффекты", summary: "Летопись собирает новости о сражениях, переговорах, погоде, найме, строительстве, доходах и торговле.",
    paragraphs: ["Нажмите на запись, чтобы увидеть подробности, место, затронутую державу и возможные варианты решения. Действующие временные эффекты видны в отдельной секции с оставшимися ходами.",
      "Новости фильтруются по разделам и ищутся по тексту. Некоторые записи рассчитаны только на участников события, особенно если сведения скрыты туманом войны."],
    related: ["event-drought", "event-commission", "event-rebellion", "fog-of-war"] },
];

function provinceArticles(atlas: Atlas): CodexArticle[] {
  const sites = { capital: "Столица", marketTown: "Торг", settlement: "Слобода", hamlet: "Хутор" };
  return atlas.provinces.map((province) => {
    const specialty = provinceSpecialty(province.id);
    const district = cityUniqueDistrict({ id: province.id });
    const founding = atlas.factions.find(faction => faction.capital === province.id);
    const rank = cityProjectQuote({ id: province.id }, { kind: "level" })?.target;
    return { id: `province-${province.id}`, section: "provinces", title: province.name,
      summary: `${sites[province.type]} · ${specialty.landmark.toLocaleLowerCase("ru")}${province.dock ? " · есть морской причал" : ""}.`,
      keywords: [province.id, commodityNames[specialty.commodity], district.name],
      facts: [fact("Промысел", commodityNames[specialty.commodity]), fact("Базовая добыча", specialty.base), fact("Особый квартал", district.name),
        ...(rank && rank > 1 ? [fact("Типовой уровень крепости", rank - 1)] : []), ...(founding ? [fact("Родовая держава", founding.name)] : [])],
      related: [`building-${district.kind}`, "city-projects", ...(founding ? [`faction-${founding.id}`] : []),
        ...(province.dock ? ["ports"] : []), ...(province.id === imperialCapitalId ? ["palace"] : [])] };
  });
}

export function campaignCodexArticles(atlas: Atlas, realm?: Pick<RealmState, "factions">): CodexArticle[] {
  const communities = realm?.factions.flatMap((faction): CodexArticle[] => {
    const uprising = faction.uprising;
    if (!uprising || uprising.foundedRound === undefined) return [];
    const identity = realmFactionIdentity(faction.id);
    if (!identity) return [];
    const seat = atlas.provinces.find(province => province.id === uprising.cityId);
    return [{ id: `faction-${faction.id}`, section: "factions", title: identity.name,
      summary: `Община объявила независимость после захвата родного города в раунде ${uprising.foundedRound}. Она заключает соглашения и развивает армию на общих условиях.`,
      art: { faction: faction.id }, keywords: [seat?.name ?? uprising.cityId, "восстание", "независимость"],
      facts: [fact("Город основания", seat?.name ?? uprising.cityId), fact("Статус", faction.eliminated ? "Историческая держава" : "Действующая держава")],
      related: [`province-${uprising.cityId}`, "diplomacy", "uprisings", "dynasties"] }];
  }) ?? [];
  return [...campaignArticles, ...campaignEconomyArticles, ...campaignRuleArticles, ...unitArticles, ...buildArticles,
    ...factionArticles(atlas), ...communities, ...provinceArticles(atlas), ...eventArticles];
}
