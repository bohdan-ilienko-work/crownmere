import { useMemo, useState } from "react";
import { atlas, imperialCapitalId, planRealmStart, realmFactionTradition, realmFoundingRuler, realmStartRole } from "@crownmere/simulation";
import type { RealmConfig, RealmStartMode } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Board } from "../view/Board";
import { CampaignTerritoryMap, realmStartRoleNames, StartingRanks, WorldStartPreview } from "./CampaignOpening";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { Button, Dialog, factionColor, factionName, Preferences, provinceName } from "./ui";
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
const randomStartSeed = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
const factionIds = atlas.factions.map(({ id }) => id);
const availableOpponents = Array.from({ length: atlas.factions.length - 1 }, (_, index) => index + 1);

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
  const [opponentCount, setCount] = useState(atlas.factions.length - 1);
  const [opponents, setOpponents] = useState<number[] | null>(null);
  const [startMode, setStartMode] = useState<RealmStartMode>("scenario");
  const [seed, setSeed] = useState(randomStartSeed);
  const [previewTarget, setPreviewTarget] = useState<number>();
  const [pendingNew, setPendingNew] = useState<RealmConfig | null>(null);
  const [confirmRecovery, setConfirmRecovery] = useState(false);
  const [inspected, setInspected] = useState<string | null>(null);
  const chosen = atlas.factions.find((faction) => faction.id === player)!;
  const ruler = realmFoundingRuler(player);
  const tradition = realmFactionTradition(player);
  const config = useMemo<RealmConfig>(() => ({
    player, opponentCount: opponents?.length || opponentCount, opponents: opponents ?? undefined, difficulty,
    campaignStart: { mode: startMode, seed },
  }), [player, opponents, opponentCount, difficulty, startMode, seed]);
  const world = useMemo(() => planRealmStart(config)!, [config]);
  const needsOpponent = opponents?.length === 0;
  const plan = useMemo(() => needsOpponent ? { ...world, roster: [player], owners: Object.fromEntries(
    Object.entries(world.owners).map(([id, owner]) => [id, owner === player ? player : null]),
  ) } : world, [needsOpponent, player, world]);
  const preview = screen === "setup" || screen === "atlas";
  const previewFaction = previewTarget !== undefined && plan.roster.includes(previewTarget) ? previewTarget : player;
  const ownership = useMemo(() => preview ? atlas.provinces.flatMap(({ id }) => {
    const owner = plan.owners[id];
    return owner === null ? [] : [{ provinceId: id, color: factionColor(owner) }];
  }) : undefined, [plan, preview]);

  const cityMarkers = useMemo(() => atlas.provinces.map((province) => ({
    id: province.id,
    point: province.gate,
    label: province.name,
    kind: "city" as const,
    imperial: province.id === imperialCapitalId,
    color: factionColor(preview ? plan.owners[province.id] : null),
    intel: preview && plan.owners[province.id] !== null ? undefined : "unknown" as const,
    selected: inspected === province.id,
  })), [inspected, plan, preview]);

  function inspectProvince(id: string | null) {
    setInspected(id);
    const owner = id ? plan.owners[id] : null;
    if (preview && owner) setPreviewTarget(owner);
  }

  function reroll() {
    if (needsOpponent) return;
    const ties = JSON.stringify([plan.diplomacy.pairs, plan.diplomacy.vassalages, plan.diplomacy.memories, plan.start.disputes]);
    for (let attempt = 0; attempt < 12; attempt++) {
      const next = randomStartSeed();
      const opening = planRealmStart({ ...config, campaignStart: { mode: "random", seed: next } })!;
      const hasNewBorders = Object.entries(opening.owners).some(([id, owner]) => owner !== plan.owners[id]);
      const newTies = JSON.stringify([opening.diplomacy.pairs, opening.diplomacy.vassalages, opening.diplomacy.memories, opening.start.disputes]);
      if (hasNewBorders && newTies !== ties) {
        setSeed(next);
        return;
      }
    }
  }

  function begin(options: RealmConfig) {
    if (save || loadIssue) setPendingNew(options);
    else onStart(options);
  }

  function resume() {
    if (loadIssue === "recovery") setConfirmRecovery(true);
    else onContinue();
  }

  return <main className="start-screen" data-opening-setup={screen === "setup" || undefined}>
    <div className="start-map">
      {screen === "setup" ? <CampaignTerritoryMap plan={plan} selected={previewFaction} onProvince={inspectProvince} />
        : <Board mode="campaign" overview showZoomControls={screen === "atlas"} cameraKey={screen === "atlas" ? 1 : 0}
          ownership={ownership} markers={cityMarkers} paused onSelect={({ markerId }) => inspectProvince(markerId ?? null)} />}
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
          <div className="opening-mode" aria-label="Режим кампании">
            <Button aria-pressed={startMode === "scenario"} onClick={() => setStartMode("scenario")}>Сценарная кампания</Button>
            <Button aria-pressed={startMode === "random"} onClick={() => setStartMode("random")}>Случайный старт</Button>
          </div>
          <div className="start-faction-options">
            <header><h2>Держава</h2><StartingRanks ids={factionIds} /></header>
            <div className="faction-picks" role="group" aria-label="Выбрать державу">
              {atlas.factions.map((faction) => <Button key={faction.id} aria-pressed={faction.id === player}
                data-start-rank={realmStartRole(faction.id)} onClick={() => {
                setPlayer(faction.id);
                setOpponents(null);
                setPreviewTarget(faction.id);
              }}><EnvoyPortrait id={faction.id} className="opening-faction-portrait" /><span>{faction.name}</span></Button>)}
            </div>
          </div>
          <div className="faction-summary faction-dossier">
            <EnvoyPortrait id={player} className="faction-dossier-portrait" />
            <section>
              <div><b>{provinceName(chosen.capital)}</b><span>{realmStartRoleNames[realmStartRole(player)]} на старте</span>
                {ruler && <span>Сёгун {ruler.name}</span>}</div>
              {tradition && <p><strong>{tradition.name}.</strong> {tradition.description}</p>}
            </section>
          </div>
          <div className="setup-row">
            <label>Сложность<select value={difficulty} onChange={(event) => setDifficulty(event.target.value as typeof difficulty)}>
              {difficulties.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select></label>
            <label>Соперники<select value={opponents === null ? String(opponentCount) : "manual"} onChange={(event) => {
              if (event.target.value === "manual") setOpponents(plan.roster.filter((id) => id !== player));
              else { setOpponents(null); setCount(Number(event.target.value)); }
            }}>
              {availableOpponents.map((number) => <option key={number} value={number}>{number}</option>)}
              <option value="manual">Выбрать</option>
            </select></label>
          </div>
          {opponents !== null && <div className="opponent-roster">
            <header><small>Выбрано {opponents.length} из {availableOpponents.length}</small>
              <Button onClick={() => setOpponents(factionIds.filter((id) => id !== player))}>Все</Button>
              <Button onClick={() => setOpponents([])}>Снять выбор</Button></header>
            <div className="faction-picks opponent-picks" role="group" aria-label="Выбрать соперников">
            {atlas.factions.filter((faction) => faction.id !== player).map((faction) => <Button key={faction.id}
              data-start-rank={realmStartRole(faction.id)} aria-label={`${faction.name}, ${realmStartRoleNames[realmStartRole(faction.id)]} на старте`}
              aria-pressed={opponents.includes(faction.id)} onClick={() => setOpponents(opponents.includes(faction.id)
                ? opponents.filter((id) => id !== faction.id) : [...opponents, faction.id])}>
              <EnvoyPortrait id={faction.id} className="opening-faction-portrait" /><span>{faction.name}</span>
            </Button>)}
            </div>
          </div>}
          <div className="setup-row setup-buttons">
            <Button onClick={() => setScreen("atlas")}><Icon name="map" /> Атлас</Button>
            <Button primary disabled={opponents?.length === 0} onClick={() => begin(config)}>Начать <Icon name="arrow" /></Button>
          </div>
        </div>}
      </div>
    </div>}
    {screen === "setup" && <div className="opening-preview-dock">
      {startMode === "random" && !needsOpponent && <Button className="opening-reroll" onClick={reroll}>
        Сгенерировать заново
      </Button>}
      {needsOpponent ? <p className="opening-empty" role="status">Выберите хотя бы одного соперника.</p>
        : <WorldStartPreview plan={plan} player={player} selected={previewFaction} onFaction={setPreviewTarget} />}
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
