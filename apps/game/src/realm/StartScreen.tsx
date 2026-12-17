import { useState } from "react";
import { atlas, imperialCapitalId } from "@crownmere/simulation";
import type { RealmConfig } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Board } from "../view/Board";
import { Button, Crest, Dialog, factionColor, factionName, factionTheme, GulkaPortrait, Preferences, provinceName } from "./ui";
import type { Settings } from "./settings";

export interface ContinueInfo {
  player: number;
  round: number;
  cities: number;
  time: number | null;
}

type Screen = "menu" | "options" | "setup" | "atlas";
const difficulties = [
  ["calm", "Затишье"],
  ["current", "Течение"],
  ["flood", "Половодье"],
] as const;

export function StartScreen({ save, ready, loadIssue, onContinue, onStart, settings, toggle }: {
  save: ContinueInfo | null;
  ready: boolean;
  loadIssue: "incompatible" | "damaged" | "recovery" | null;
  onContinue: () => void;
  onStart: (options: RealmConfig) => void;
  settings: Settings;
  toggle: (key: keyof Settings) => void;
}) {
  const [screen, setScreen] = useState<Screen>("menu");
  const [player, setPlayer] = useState(1);
  const [difficulty, setDifficulty] = useState<NonNullable<RealmConfig["difficulty"]>>("current");
  const [opponentCount, setCount] = useState(5);
  const [opponents, setOpponents] = useState<number[] | null>(null);
  const [pendingNew, setPendingNew] = useState<RealmConfig | null>(null);
  const [confirmRecovery, setConfirmRecovery] = useState(false);
  const [inspected, setInspected] = useState<string | null>(null);
  const chosen = atlas.factions.find((faction) => faction.id === player)!;
  const details = factionTheme(player);

  const cityMarkers = atlas.provinces.map((province) => ({
    id: province.id,
    point: province.gate,
    label: province.name,
    kind: "city" as const,
    imperial: province.id === imperialCapitalId,
    color: factionColor(null),
    intel: "unknown" as const,
    selected: inspected === province.id,
  }));

  function begin(options: RealmConfig) {
    if (save || loadIssue) setPendingNew(options);
    else onStart(options);
  }

  function resume() {
    if (loadIssue === "recovery") setConfirmRecovery(true);
    else onContinue();
  }

  return <main className="start-screen">
    <div className="start-map">
      <Board mode="campaign" overview showZoomControls={screen === "atlas"} cameraKey={screen === "atlas" ? 1 : 0}
        markers={cityMarkers} paused onSelect={({ markerId }) => setInspected(markerId ?? null)} />
    </div>
    {screen === "atlas" ? <div className="start-atlas-toolbar">
      <Button onClick={() => setScreen("setup")}><Icon name="back" /> К настройкам</Button>
      <span>{inspected ? provinceName(inspected) : "Атлас Коронного плёса"}</span>
    </div> : <div className="start-shade">
      <div className="start-card">
        <div className="brand start-brand">
          <div className="brand-icon"><Icon name="brand" /></div>
          <strong>Коронный плёс</strong>
        </div>
        {screen !== "setup" ? <div className="start-actions">
          <h1>Война<br />за столицу</h1>
          <div className="action-stack">
            <Button primary={Boolean(save)} disabled={!ready || !save} onClick={resume}><Icon name="play" /> Продолжить</Button>
            <Button primary={!save} disabled={!ready} onClick={() => setScreen("setup")}><Icon name="flag" /> Новая кампания</Button>
            <Button disabled={!ready} onClick={() => begin({ player: 1, opponents: [4], difficulty: "calm", tutorial: true })}><Icon name="book" /> Первый колокол</Button>
            <Button onClick={() => setScreen("options")}><Icon name="menu" /> Настройки</Button>
          </div>
          {loadIssue === "incompatible" && <p className="start-save-warning" role="status">Для этой кампании нужна совместимая версия. Сохранение на устройстве.</p>}
          {loadIssue === "damaged" && <p className="start-save-warning" role="status">Не удалось прочитать сохранение кампании.</p>}
        </div> : <div className="start-setup">
          <div className="setup-heading"><h1>Новая кампания</h1><Button onClick={() => setScreen("menu")} aria-label="Назад"><Icon name="back" /></Button></div>
          <div className="faction-picks" aria-label="Народ">
            {atlas.factions.map((faction) => <Button key={faction.id} aria-pressed={faction.id === player} onClick={() => {
              setPlayer(faction.id);
              setOpponents(null);
            }}><Crest id={faction.id} /><span>{faction.name}</span></Button>)}
          </div>
          <div className="faction-summary faction-dossier">
            {player === 1 ? <GulkaPortrait className="faction-dossier-portrait" /> : <Crest id={player} size="large" />}
            <section>
              <div><b>{provinceName(chosen.capital)}</b><span>{details.general} · {details.admiral}</span></div>
              <p><strong>{details.ability}.</strong> {details.trait}</p>
            </section>
          </div>
          <div className="setup-row">
            <label>Сложность<select value={difficulty} onChange={(event) => setDifficulty(event.target.value as typeof difficulty)}>
              {difficulties.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select></label>
            <label>Соперники<select value={opponents === null ? String(opponentCount) : "manual"} onChange={(event) => {
              if (event.target.value === "manual") setOpponents([]);
              else { setOpponents(null); setCount(Number(event.target.value)); }
            }}>
              {[1, 2, 3, 4, 5].map((number) => <option key={number} value={number}>{number}</option>)}
              <option value="manual">Выбрать</option>
            </select></label>
          </div>
          {opponents !== null && <div className="faction-picks opponent-picks" aria-label="Выбрать соперников">
            {atlas.factions.filter((faction) => faction.id !== player).map((faction) => <Button key={faction.id}
              aria-pressed={opponents.includes(faction.id)} onClick={() => setOpponents(opponents.includes(faction.id)
                ? opponents.filter((id) => id !== faction.id) : [...opponents, faction.id])}>
              <Crest id={faction.id} />{faction.name}
            </Button>)}
          </div>}
          <div className="setup-row setup-buttons">
            <Button onClick={() => setScreen("atlas")}><Icon name="map" /> Атлас</Button>
            <Button primary disabled={opponents?.length === 0} onClick={() => begin({ player, opponentCount: opponents?.length ?? opponentCount, opponents: opponents ?? undefined, difficulty })}>Начать <Icon name="arrow" /></Button>
          </div>
        </div>}
      </div>
    </div>}
    {screen === "options" && <Dialog title="Настройки" onClose={() => setScreen("menu")}>
      <Preferences settings={settings} toggle={toggle} />
    </Dialog>}
    {confirmRecovery && <Dialog title="Вернуться к точке перед боем?" onClose={() => setConfirmRecovery(false)}>
      <p>Незавершённый бой сохранён по предыдущим правилам. Можно возобновить кампанию с записи перед встречей.</p>
      <p>Расстановка и приказы этой встречи будут потеряны.</p>
      <div className="action-stack"><Button autoFocus onClick={() => setConfirmRecovery(false)}>К меню</Button>
        <Button primary onClick={onContinue}>Загрузить точку перед боем</Button></div>
    </Dialog>}
    {pendingNew && <Dialog title="Заменить текущую кампанию?" onClose={() => setPendingNew(null)}>
      {save ? <p>{factionName(save.player)} · Раунд {save.round} · Провинций {save.cities}</p>
        : <p>Новая кампания займёт место сохранения на устройстве.</p>}
      {save?.time && <p>Последняя запись {new Date(save.time).toLocaleString("ru")}</p>}
      <div className="action-stack"><Button autoFocus primary onClick={() => {
        if (save) { setPendingNew(null); resume(); }
        else setPendingNew(null);
      }}>{save ? "Продолжить кампанию" : "К меню"}</Button>
        <Button onClick={() => { onStart(pendingNew); setPendingNew(null); }}>Заменить сохранение</Button></div>
    </Dialog>}
  </main>;
}
