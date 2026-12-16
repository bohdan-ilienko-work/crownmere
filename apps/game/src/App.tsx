import {
  atlas, bridgePoint, BATTLE_TICK_MS, deployBattleUnit, endTurn, homeCity, issueBattleOrder, LAND_UNITS,
  march, planMarch, recruit, recruitOptions, recruitProblem, terrainFor, tacticalToWorld, turnIncome,
  willowFord, willowTown, worldToTactical, WILLOW_TOWN,
} from "@crownmere/simulation";
import type { BattleOrder, BattleUnit, EncounterReport, Point, Province } from "@crownmere/simulation";
import { useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { Icon, unitIcon } from "./icons";
import { useGame } from "./useGame";
import { Board } from "./view/Board";

const factionColor = "#BEE477";
const opponentColor = "#F2A46B";
const neutralColor = "#DFC895";
const mapCenter: Point = [398, 110];
const cityKinds = { capital: "Столица-порт", settlement: "Слобода", marketTown: "Нейтральный торг", hamlet: "Хутор" };
const cause: Record<EncounterReport["reason"], string> = {
  "attacker-routed": "Наступающие потеряли боеспособность",
  "defender-routed": "Защитники потеряли боеспособность",
  courtyard: "Двор удержан 10 секунд подряд",
  timeout: "Истекло время боя",
  withdrawal: "Гулка приказала отступить",
};

const number = new Intl.NumberFormat("ru", { maximumFractionDigits: 1 });
const fmt = (value: number) => number.format(value);
function clock(ticks: number) {
  const seconds = Math.max(0, Math.ceil(ticks * BATTLE_TICK_MS / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
function unitName(kind: keyof typeof LAND_UNITS, index: number, kinds: readonly string[]) {
  if (kind === "L") return kinds.filter((other) => other === "L").length > 1
    ? `Мечники ${kinds.slice(0, index + 1).filter((other) => other === "L").length}` : "Мечники";
  return LAND_UNITS[kind].name;
}

function Action({ children, onClick, emphasis = false, disabled = false, title }: {
  children: ReactNode; onClick: () => void; emphasis?: boolean; disabled?: boolean; title?: string;
}) {
  return <button type="button" className={emphasis ? "action primary" : "action"} onClick={onClick} disabled={disabled} title={title}>{children}</button>;
}

function SummaryModal({ title, children, onClose }: { title: string; children: ReactNode; onClose?: () => void }) {
  return <section className="dialog-card" role="dialog" aria-modal="true" aria-label={title} aria-labelledby="dialog-title">
    {onClose && <button className="icon-button dialog-close" title="Закрыть" aria-label="Закрыть" onClick={onClose}><Icon name="close" /></button>}
    <h2 id="dialog-title">{title}</h2>
    {children}
  </section>;
}

type Command = "move" | "attack" | "deploy";
type Overlay = "journal" | "treasury" | "menu" | "restart" | "turn" | "withdraw" | null;

export function App() {
  const game = useGame();
  const { campaign, battle } = game;
  const encounter = campaign.encounter;
  const report = campaign.report;
  const [pickedCity, setPickedCity] = useState<Province | null>(null);
  const [target, setTarget] = useState<{ point: Point; label: string } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [grouping, setGrouping] = useState(false);
  const [command, setCommand] = useState<Command | null>(null);
  const [notice, setNotice] = useState("");
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [overview, setOverview] = useState(false);
  const [cameraKey, setCameraKey] = useState(0);
  const plan = target && !encounter && !report ? planMarch(campaign, target.point) : null;
  const townCaptured = campaign.cities.includes(WILLOW_TOWN);
  const missionComplete = townCaptured && campaign.bridgeHeld;
  const kindLabel = encounter?.type === "assault" ? "Штурм" : "Полевой бой";
  const battleTitle = encounter?.type === "assault" ? "Ивовый брод" : "Ивовый мост";
  const attackerUnits = battle?.units.filter(({ side }) => side === "attacker") ?? [];
  const activeSelection = selected.length ? selected : attackerUnits.filter(({ strength, morale }) => strength > 0 && morale > 0).slice(0, 1).map(({ id }) => id);
  const chosenUnit = attackerUnits.find(({ id }) => activeSelection.includes(id));
  const mapMode = Boolean(encounter) ? "battle" : "campaign";
  const field = encounter?.field;
  const bounds = field ? {
    minX: field.origin[0], minY: field.origin[1],
    maxX: field.origin[0] + field.size[0], maxY: field.origin[1] + field.size[1],
  } : undefined;
  const canInteract = game.ready && !overlay && !report;

  function selectMarch(point: Point, label: string) {
    if (!game.ready || encounter || report) return;
    if (!campaign.units.length) {
      setNotice("Соберите новую дружину в своём городе.");
      return;
    }
    if (campaign.movement <= 0) {
      setNotice("Гулка получит новые очки пути в следующем раунде.");
      return;
    }
    if (!planMarch(campaign, point)) {
      setNotice("До этой точки нет доступного пути.");
      return;
    }
    setPickedCity(null);
    setTarget({ point, label });
    setNotice("");
  }

  function confirmMarch() {
    if (!plan || !target || plan.route.cost <= 0) return;
    game.campaignChange(march(campaign, target.point));
    setTarget(null);
    setNotice("");
  }

  function selectUnit(id: string) {
    setSelected((previous) => {
      if (!grouping) return [id];
      const current = previous.length ? previous : activeSelection;
      return current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
    });
    setNotice("");
  }

  function order(value: BattleOrder) {
    if (!encounter || !battle || !activeSelection.length) return;
    const terrain = terrainFor(encounter);
    const accepted = game.battleChange((state) => {
      let count = 0;
      for (const id of activeSelection) count += Number(issueBattleOrder(state, id, value, terrain));
      return count > 0;
    });
    if (accepted) setCommand(null);
    setNotice(accepted ? "Приказ принят." : "Приказ недоступен. Проверьте путь и состояние отряда.");
  }

  function selectBoard({ point, markerId }: { point: Point; markerId?: string }) {
    if (!canInteract || game.automated) return;
    if (encounter) {
      if (!battle) return;
      const unit = battle.units.find(({ id }) => id === markerId);
      const destination = worldToTactical(point, encounter.field);
      if (game.phase === "deployment" && command === "deploy" && chosenUnit) {
        const success = game.battleChange((state) => deployBattleUnit(state, chosenUnit.id, destination, terrainFor(encounter)));
        setNotice(success ? "Отряд перестроен." : "Выберите свободную точку в своей полосе расстановки.");
        if (success) setCommand(null);
      } else if (command === "attack" && markerId === "assault-gate") {
        order({ type: "gate" });
      } else if (command === "attack" && unit?.side === "defender") {
        order({ type: "attack", targetId: unit.id });
      } else if (command === "move") {
        order({ type: "move", to: destination });
      } else if (unit?.side === "attacker") {
        selectUnit(unit.id);
      } else if (command === "attack") {
        setNotice("Коснитесь вражеского отряда или метки ворот.");
      }
      return;
    }
    if (markerId === "army") {
      setPickedCity(null);
      setTarget(null);
      setNotice("");
      return;
    }
    if (markerId === "bridge") {
      selectMarch(bridgePoint, "Ивовый мост");
      return;
    }
    if (markerId === "ford") {
      selectMarch(willowFord, "Брод");
      return;
    }
    const city = atlas.provinces.find(({ id }) => id === markerId);
    if (city) {
      setPickedCity(city);
      setTarget(null);
      setNotice("");
      return;
    }
    selectMarch(point, "Точка на карте");
  }

  function afterTurn() {
    game.campaignChange(endTurn(campaign));
    setOverlay(null);
    setTarget(null);
    setNotice("");
  }

  function toggleAtlas() {
    setOverview(!overview);
    setCameraKey(cameraKey + 1);
  }

  function closeReport() {
    game.campaignChange({ ...campaign, report: null });
    setCommand(null);
    setSelected([]);
    setGrouping(false);
    setNotice("");
    setOverview(false);
    setCameraKey(cameraKey + 1);
  }

  function showTreasury(event: MouseEvent<HTMLButtonElement>) {
    if (!encounter && !report) setOverlay("treasury");
    else event.currentTarget.blur();
  }

  const townMarkers = atlas.provinces.map((city) => ({
    id: city.id, point: city.gate, label: city.name,
    color: campaign.cities.includes(city.id) ? factionColor : neutralColor, kind: "city" as const,
    selected: city.id === pickedCity?.id,
  }));
  const campaignMarkers = [
    ...townMarkers,
    { id: "bridge", point: bridgePoint, label: "Ивовый мост", color: "#FFE39B", kind: "landmark" as const, selected: target?.label === "Ивовый мост" },
    { id: "ford", point: willowFord, label: "Брод", color: "#ADCFC3", kind: "landmark" as const },
    ...(campaign.units.length ? [{
      id: "army", point: campaign.position, label: "Гулка", color: factionColor, kind: "army" as const, selected: !pickedCity,
    }] : []),
  ];
  const battleMarkers = encounter ? [
    ...townMarkers.filter(({ id }) => id !== (encounter.type === "assault" ? WILLOW_TOWN : "")),
    { id: "bridge", point: bridgePoint, label: "Ивовый мост", color: "#FFE39B", kind: "landmark" as const },
    ...(encounter.type === "assault" ? [{
      id: "assault-gate", point: encounter.place, label: "Ворота",
      color: neutralColor, kind: "gate" as const, strength: battle?.gateStrength ?? campaign.willowGate,
    }] : []),
    ...(battle?.units ?? encounter.spec.units).filter(({ strength }) => strength > 0).map((unit) => ({
      id: unit.id, point: tacticalToWorld(unit.position, encounter.field),
      color: unit.side === "attacker" ? factionColor : opponentColor, kind: "unit" as const,
      side: unit.side === "attacker" ? "friendly" as const : "enemy" as const,
      heading: unit.facing ? Math.atan2(unit.facing[0], -unit.facing[1]) : undefined,
      selected: activeSelection.includes(unit.id), strength: unit.strength, unitType: unit.kind,
      moving: "destination" in unit && Boolean(unit.destination),
    })),
  ] : [];
  const pending = chosenUnit && battle?.pending.find(({ unitId }) => unitId === chosenUnit.id);
  const orderedPath = pending?.path ?? chosenUnit?.path;
  const battleRoute = encounter && chosenUnit && orderedPath?.length
    ? [chosenUnit.position, ...orderedPath].map((point) => tacticalToWorld(point, encounter.field))
    : undefined;

  return <div className="shell">
    <header className="topbar">
      <div className="brand"><div className="brand-icon"><Icon name="brand" /></div><div><strong>Коронный плёс</strong><small>ПЕРВЫЙ ПОХОД</small></div></div>
      <dl className="hud">
        <div className="round-hud"><dt>Народ</dt><dd><Icon name="flag" /> Жабы <span className="hud-divider" /> Раунд {campaign.round}</dd></div>
        <div><dt>Казна</dt><dd><button className="stat gold" onClick={showTreasury} aria-label={`Казна: ${campaign.gold} золота`}><Icon name="coin" /> {campaign.gold}</button></dd></div>
        <div><dt>Резервы</dt><dd className="reserves stat"><Icon name="reserves" /> {campaign.reserves}</dd></div>
        <div className="domain-hud"><dt>Владения</dt><dd><Icon name="city" /> {campaign.cities.length} <span>города</span></dd></div>
      </dl>
      <button className="icon-button top-menu" aria-label="Меню" title="Меню" onClick={() => { if (game.playing) game.togglePlaying(); setOverlay("menu"); }}><Icon name="menu" /></button>
    </header>

    <main className={`theater ${encounter ? "theater-battle" : ""}`}>
      <aside className="sidebar">
        <div className="side-heading">
          <div className="eyebrow"><span />{encounter ? kindLabel : "Северный берег"}</div>
          <h1>{encounter ? battleTitle : pickedCity?.name ?? "Ивовый мост"}</h1>
          <p>{encounter
            ? encounter.type === "assault" ? "Откройте ворота и займите двор." : "Освободите переправу от дозора Карпов."
            : pickedCity ? (pickedCity.id === WILLOW_TOWN && townCaptured ? "Торг Жаб" : cityKinds[pickedCity.type])
              : "Проведите дружину Гулки через переправу и возьмите Ивовый брод."}</p>
        </div>

        {!encounter && !pickedCity && <div className="side-body">
          <div className="mission-steps">
            <div className={campaign.bridgeHeld ? "done" : "current"}><Icon name={campaign.bridgeHeld ? "check" : "bridge"} /><span><b>Перейти Ивовый мост</b><small>Дорога из Тинного Двора</small></span></div>
            <div className={townCaptured ? "done" : campaign.bridgeHeld ? "current" : ""}><Icon name={townCaptured ? "check" : "city"} /><span><b>Взять Ивовый брод</b><small>Торг на дальнем берегу</small></span></div>
          </div>
          {!!campaign.units.length && <div className="army-card">
            <div className="commander-mark"><Icon name="flag" /></div>
            <div><strong>Гулка</strong><small>Полководец · {campaign.units.length} отр.</small></div>
            <div className="army-movement"><b>{fmt(campaign.movement)}</b><small>ОП</small></div>
          </div>}
          {!!campaign.units.length && <div className="army-strip" aria-label="Дружина Гулки">
            {campaign.units.map(({ id, kind, strength }) => <span key={id} title={`${LAND_UNITS[kind].name} · ${strength}/100`}><Icon name={unitIcon(kind)} /><i style={{ width: `${strength}%` }} /></span>)}
          </div>}
        </div>}

        {!encounter && pickedCity && <div className="side-body city-details">
          <div className="army-card"><div className="commander-mark"><Icon name="city" /></div><div><strong>{campaign.cities.includes(pickedCity.id) ? "Жабы" : "Нейтральный город"}</strong><small>{pickedCity.id === WILLOW_TOWN ? `Ворота · ${campaign.willowGate}/100` : cityKinds[pickedCity.type]}</small></div></div>
          {campaign.cities.includes(pickedCity.id) && <div className="recruits">
            <span className="eyebrow">Найм в городе</span>
            {(["L", "P"] as const).map((kind) => {
              const price = recruitOptions[kind];
              const problem = recruitProblem(campaign, pickedCity.id, kind);
              return <div key={kind} className="recruit-line">
                <Action title={problem ?? `Нанять: ${price.name}`} disabled={Boolean(problem)} onClick={() => game.campaignChange(recruit(campaign, pickedCity.id, kind))}><Icon name={unitIcon(kind)} /><span>{price.name}<small>{price.gold} золота · {price.reserves} рез.</small></span></Action>
                {problem && <small className="recruit-problem">{problem}</small>}
              </div>;
            })}
          </div>}
        </div>}

        {encounter && <div className="side-body battle-details">
          <div className="versus">
            <div><span className="side-dot friendly" /><span><b>Дружина Гулки</b><small>{encounter.spec.units.filter(({ side }) => side === "attacker").length} отр.</small></span></div>
            <div><span className="side-dot enemy" /><span><b>{encounter.type === "bridge" ? "Дозор Карпов" : "Гарнизон торга"}</b><small>{encounter.spec.units.filter(({ side }) => side === "defender").length} отр.</small></span></div>
          </div>
          {battle && <div className="battle-clock"><span>{game.automated ? "Авторасчёт" : game.phase === "deployment" ? "Расстановка" : game.playing ? "В бою" : "Пауза"}</span><strong>{clock((encounter.type === "assault" ? 4800 : 3600) - battle.tick)}</strong></div>}
          {encounter.type === "assault" && <div className="gate-meter">
            <div><Icon name="gate" />{(battle?.gateStrength ?? campaign.willowGate) > 0 ? "Прочность ворот" : "Контроль двора"}<b>{(battle?.gateStrength ?? campaign.willowGate) > 0 ? `${battle?.gateStrength ?? campaign.willowGate}/100` : `${fmt((battle?.courtyardTicks ?? 0) / 20)}/10 с`}</b></div>
            <progress max={100} value={(battle?.gateStrength ?? campaign.willowGate) || (battle?.courtyardTicks ?? 0) / 2} />
          </div>}
          {game.phase === "deployment" && <p className="side-tip">Выберите отряд и укажите свободную точку на своей стороне.</p>}
        </div>}

        <div className="side-actions">
          {plan && <div className="route-card">
            <span>{target?.label}</span>
            <strong>{fmt(plan.route.cost)} ОП{plan.encounter ? " + 10 за встречу" : ""}</strong>
            <small>{plan.explanation ?? `После перехода: ${fmt(plan.movement)} ОП`}</small>
          </div>}
          {notice && <p className="notice" role="status">{notice}</p>}
          <div className="action-stack">
            {!encounter && (plan ? <>
              <Action emphasis disabled={plan.route.cost <= 0} onClick={confirmMarch}>Подтвердить маршрут <Icon name="arrow" /></Action>
              <Action onClick={() => { setTarget(null); setNotice(""); }}>Отменить маршрут</Action>
            </> : pickedCity ? <>
              {!!campaign.units.length && <Action emphasis onClick={() => selectMarch(pickedCity.gate, pickedCity.name)}>Проложить путь <Icon name="arrow" /></Action>}
              <Action onClick={() => { setPickedCity(null); setNotice(""); }}>К дружине Гулки</Action>
            </> : <>
              {!missionComplete && <Action emphasis disabled={!game.ready} onClick={() => {
                if (!campaign.units.length) { setPickedCity(homeCity); setNotice(""); return; }
                if (campaign.bridgeHeld && !townCaptured) selectMarch(willowTown.gate, willowTown.name);
                else selectMarch(bridgePoint, "Ивовый мост");
              }}>{!campaign.units.length ? "Собрать дружину" : campaign.bridgeHeld ? "Путь к Ивовому броду" : "Путь к мосту"} <Icon name="arrow" /></Action>}
              <Action disabled={!game.ready} onClick={() => campaign.units.length && campaign.movement > 0 ? setOverlay("turn") : afterTurn()}>Завершить ход</Action>
            </>)}
            {encounter && !battle && <>
              <Action emphasis onClick={() => { game.openBattle(); setNotice(""); }}>Ручной бой <Icon name="sword" /></Action>
              <Action onClick={() => { game.openBattle(true); setNotice(""); }}>Авторасчёт <Icon name="arrow" /></Action>
            </>}
            {battle && game.phase === "deployment" && <Action emphasis onClick={() => { setCommand(null); setNotice(""); game.beginBattle(); }}>Начать бой <Icon name="play" /></Action>}
            {battle && game.phase === "active" && <Action emphasis onClick={game.togglePlaying}><Icon name={game.playing ? "pause" : "play"} /> {game.playing ? "Пауза" : "Продолжить"}</Action>}
          </div>
        </div>
      </aside>

      <section className={`stage ${battle && !game.automated ? "with-tactical-panel" : ""}`} aria-label={encounter ? "Поле сражения" : "Карта Коронного плёса"}>
        <div className="map-surface">
          <Board mode={mapMode} center={encounter?.place ?? (overview ? [360, 270] : mapCenter)} bounds={bounds}
            markers={encounter ? battleMarkers : campaignMarkers} route={encounter ? battleRoute : plan?.route.points}
            cameraKey={cameraKey} overview={!encounter && overview} showZoomControls paused={!game.playing} onSelect={selectBoard} />
        </div>
        <div className="map-toolbar">
          <div className="map-tag"><Icon name={encounter ? "sword" : "map"} /> {encounter ? kindLabel : overview ? "Атлас Коронного плёса" : "Долина Ивового моста"}</div>
          {!encounter && <button className="map-button" onClick={toggleAtlas}><Icon name={overview ? "crosshair" : "map"} /> {overview ? "К переправе" : "Весь атлас"}</button>}
          {battle && !game.automated && game.phase === "active" && <button className="map-button speed" aria-label="Скорость боя" onClick={() => game.setSpeed(game.speed === 1 ? 2 : 1)}>{game.speed}×</button>}
        </div>
        {!encounter && <div className="map-legend"><span><i className="legend-owned" />Жабы</span><span><i className="legend-neutral" />Нейтральные города</span></div>}
        {battle && !game.automated && <div className="tactical-panel">
          <div className="orders" aria-label="Приказы">
            {game.phase === "deployment" ? <button className={command === "deploy" ? "active" : ""} onClick={() => { setCommand("deploy"); setNotice("Укажите место в полосе расстановки."); }}><Icon name="crosshair" /> Расставить</button> : <>
              <button className={command === "move" ? "active" : ""} onClick={() => { setCommand("move"); setNotice("Укажите цель движения."); }}><Icon name="boot" /> Идти</button>
              <button className={command === "attack" ? "active" : ""} onClick={() => { setCommand("attack"); setNotice("Выберите отряд противника или ворота."); }}><Icon name="sword" /> Атаковать</button>
              <button onClick={() => order({ type: "hold" })}><Icon name="guard" /> Держать</button>
              <button onClick={() => order({ type: "back" })}><Icon name="back" /> Назад</button>
            </>}
            <button aria-pressed={grouping} className={grouping ? "active" : ""} onClick={() => setGrouping(!grouping)}>Группа</button>
          </div>
          <div className="unit-cards">{attackerUnits.map((unit, index) => <UnitCard key={unit.id} unit={unit}
            label={unitName(unit.kind, index, attackerUnits.map(({ kind }) => kind))}
            active={activeSelection.includes(unit.id)} onClick={() => selectUnit(unit.id)} />)}</div>
        </div>}
        {game.automated && battle && <div className="map-banner" role="status"><Icon name="sword" /> Авторасчёт · {clock(battle.tick)}</div>}
        {!game.ready && <div className="scrim"><span className="map-banner">Открываем карту…</span></div>}
      </section>
    </main>

    <footer className="statusbar">
      <button onClick={() => setOverlay("journal")}><Icon name="book" /> Журнал</button>
      <span className="last-event">{campaign.journal[0]}</span>
      <span className={`save-status ${game.saving.error ? "save-error" : ""}`}><i />{game.saving.error ? "Сохранение недоступно" : game.saving.time ? "Сохранено на устройстве" : "Подготовка сохранения"}</span>
    </footer>

    {(report || overlay) && <div className="modal-backdrop" onClick={(event) => {
      if (event.currentTarget === event.target && !report) setOverlay(null);
    }} onKeyDown={(event) => {
      if (event.key === "Escape" && !report) setOverlay(null);
    }}>
      {report ? <SummaryModal title={report.won ? report.type === "assault" ? "Ивовый брод взят" : "Переправа открыта" : "Гулка отступает"}>
        <p>{cause[report.reason]} · {clock(report.ticks)}</p>
        <div className="report-units">
          <div><strong>Дружина Гулки</strong><span>Состав до и после боя</span></div>
          {report.units.map((unit, index) => <div key={unit.id}><span>{unitName(unit.kind, index, report.units.map(({ kind }) => kind))}</span><b>{unit.before} → {unit.remaining}</b></div>)}
          <div><strong>Защитники</strong><b>{report.defendersBefore} → {report.defendersRemaining}</b></div>
        </div>
        <Action emphasis onClick={closeReport}>Вернуться на карту <Icon name="arrow" /></Action>
      </SummaryModal> : overlay === "journal" ? <SummaryModal title="Журнал похода" onClose={() => setOverlay(null)}>
        <ul className="journal-list">{campaign.journal.map((event, index) => <li key={`${index}-${event}`}>{event}</li>)}</ul>
      </SummaryModal> : overlay === "treasury" ? <SummaryModal title="Ведомость казны" onClose={() => setOverlay(null)}>
        <p>Прогноз следующего раунда при текущих владениях.</p>
        <div className="report-units">
          <div><span>Доход городов</span><b>+{turnIncome(campaign).gold}</b></div>
          <div><span>Торговый рейс</span><b>+{turnIncome(campaign).trade}</b></div>
          <div><span>Содержание</span><b>−{turnIncome(campaign).maintenance}</b></div>
          <div><strong>Золото</strong><b>{turnIncome(campaign).net >= 0 ? "+" : ""}{turnIncome(campaign).net}</b></div>
          <div><strong>Резервы</strong><b>+{turnIncome(campaign).reserves}</b></div>
        </div>
      </SummaryModal> : overlay === "menu" ? <SummaryModal title="Меню похода" onClose={() => setOverlay(null)}>
        <div className="action-stack">
          <Action emphasis onClick={() => setOverlay(null)}>Продолжить</Action>
          {battle && <Action onClick={() => setOverlay("withdraw")}>Выйти из боя</Action>}
          <Action onClick={() => setOverlay("restart")}>Начать поход заново</Action>
        </div>
      </SummaryModal> : overlay === "restart" ? <SummaryModal title="Начать поход заново?" onClose={() => setOverlay(null)}>
        <p>Текущее сохранение за Жаб будет заменено. Раунд {campaign.round}, городов под вашим флагом {campaign.cities.length}.</p>
        <div className="action-stack">
          <Action emphasis onClick={() => setOverlay(null)}>Продолжить поход</Action>
          <Action onClick={() => {
            game.restart(); setOverlay(null); setPickedCity(null); setTarget(null); setCommand(null);
            setSelected([]); setGrouping(false); setNotice(""); setOverview(false); setCameraKey(cameraKey + 1);
          }}>Заменить сохранение</Action>
        </div>
      </SummaryModal> : overlay === "withdraw" ? <SummaryModal title="Приказать отступить?" onClose={() => setOverlay(null)}>
        <p>Гулка уступит поле. Уцелевшие отряды вернутся на карту с потерями и без очков пути.</p>
        <div className="action-stack"><Action emphasis onClick={() => setOverlay(null)}>Остаться на поле</Action><Action onClick={() => { game.withdraw(); setOverlay(null); }}>Отступить</Action></div>
      </SummaryModal> : overlay === "turn" ? <SummaryModal title="Завершить ход?" onClose={() => setOverlay(null)}>
        <p>У Гулки осталось {fmt(campaign.movement)} ОП. В следующем раунде армия получит новые очки пути.</p>
        <div className="action-stack"><Action emphasis onClick={afterTurn}>Передать ход</Action><Action onClick={() => setOverlay(null)}>Вернуться к карте</Action></div>
      </SummaryModal> : null}
    </div>}
  </div>;
}

function UnitCard({ unit, label, active, onClick }: { unit: BattleUnit; label: string; active: boolean; onClick: () => void }) {
  return <button className={`unit-card ${active ? "active" : ""}`} aria-pressed={active} disabled={!unit.strength || !unit.morale}
    onClick={onClick} title={`${label}: состав ${unit.strength}, мораль ${unit.morale}`}>
    <Icon name={unitIcon(unit.kind)} /><span><b>{label}</b><progress aria-label="Состав" max={100} value={unit.strength} /><progress aria-label="Мораль" className="morale" max={100} value={unit.morale} /></span>
  </button>;
}
