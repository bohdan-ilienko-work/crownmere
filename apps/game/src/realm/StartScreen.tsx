import { useMemo, useState } from "react";
import { atlas, imperialCapitalId, planRealmStart, realmFactionTradition, realmFoundingRuler, realmStartRole } from "@crownmere/simulation";
import type { RealmConfig, RealmStartMode } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Board } from "../view/Board";
import palaceArtwork from "../assets/codex/palace.webp";
import crownmereEmblem from "../assets/crownmere-emblem.webp";
import { CampaignCodex } from "./CampaignCodex";
import { CampaignTerritoryMap, realmStartRoleNames, StartingRanks, WorldStartPreview } from "./CampaignOpening";
import { CampaignSaves, SaveDate } from "./CampaignSaves";
import type { CampaignSaveSummary } from "./checkpoints";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { Button, Dialog, factionColor, factionName, Preferences, provinceName } from "./ui";
import type { Settings } from "./settings";
import "./campaign-main-menu.css";

type Screen = "menu" | "options" | "saves" | "help" | "setup" | "atlas";
type LoadStatus = "loaded" | "recovered" | "damaged" | "incompatible" | "missing" | "error";
const loadMessages = {
  incompatible: "Для этого сохранения нужна совместимая версия игры.",
  damaged: "Не удалось прочитать данные сохранения.",
  missing: "Сохранение больше недоступно.",
  error: "Не удалось открыть сохранение. Попробуйте ещё раз.",
};
const difficulties = [
  ["calm", "Затишье"],
  ["current", "Течение"],
  ["flood", "Половодье"],
] as const;
const randomStartSeed = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
const factionIds = atlas.factions.map(({ id }) => id);
const availableOpponents = Array.from({ length: atlas.factions.length - 1 }, (_, index) => index + 1);

export function StartScreen({ saves, latest, ready, loadIssue, onContinue, onStart, onBattles, settings, toggle }: {
  saves: readonly CampaignSaveSummary[];
  latest: CampaignSaveSummary | undefined;
  ready: boolean;
  loadIssue: "incompatible" | "damaged" | null;
  onContinue: (saveId?: string, recover?: boolean) => Promise<LoadStatus>;
  onStart: (options: RealmConfig, name?: string) => void;
  onBattles: () => void;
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
  const [campaignName, setCampaignName] = useState("");
  const [loading, setLoading] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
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

  async function loadSave(id: string, recover = false) {
    setLoadError(null);
    setLoading(id);
    try {
      const result = await onContinue(id, recover);
      if (result === "recovered") setRecovery(id);
      else if (result !== "loaded") setLoadError(loadMessages[result]);
    } catch {
      setLoadError(loadMessages.error);
    } finally {
      setLoading(null);
    }
  }

  const showMenu = !preview;
  const saveIssue = loadError ?? (loadIssue ? loadMessages[loadIssue] : null);

  return <main className="start-screen" data-opening-setup={screen === "setup" || undefined} data-main-menu={showMenu || undefined}>
    <div className="start-map">
      {screen === "setup" ? <CampaignTerritoryMap plan={plan} selected={previewFaction} onProvince={inspectProvince} />
        : <Board mode="campaign" overview showZoomControls={screen === "atlas"} cameraKey={screen === "atlas" ? 1 : 0}
          ownership={ownership} markers={cityMarkers} paused onSelect={({ markerId }) => inspectProvince(markerId ?? null)} />}
    </div>
    {screen === "atlas" ? <div className="start-atlas-toolbar">
      <Button onClick={() => setScreen("setup")}><Icon name="back" /> К настройкам</Button>
      <span className="start-atlas-brand"><img src={crownmereEmblem} alt="" draggable={false} />
        {inspected ? provinceName(inspected) : "Атлас Коронного плёса"}</span>
    </div> : <div className="start-shade">
      <div className="start-card">
        {screen !== "setup" ? <div className="campaign-main-menu">
          <div className="start-actions campaign-main-actions">
            <div className="brand start-brand">
              <img src={crownmereEmblem} className="campaign-main-mark" alt="" draggable={false} />
              <strong>Коронный плёс</strong>
            </div>
            <h1>Война за столицу</h1>
            <nav className="campaign-main-links" aria-label="Главное меню">
              <Button className="campaign-main-continue" primary={Boolean(latest)} disabled={!ready || !latest || loading !== null}
                onClick={() => { if (latest) void loadSave(latest.id); }}><Icon name="play" />
                <span>{loading === latest?.id && loading !== null ? "Загрузка…" : "Продолжить"}</span><Icon name="arrow" />
              </Button>
              <Button primary={!latest} disabled={!ready || loading !== null} onClick={() => setScreen("setup")}><Icon name="flag" /> Новая кампания</Button>
              <Button onClick={onBattles}><Icon name="sword" /> Тактические битвы</Button>
              <Button disabled={!ready || loading !== null} onClick={() => { setLoadError(null); setScreen("saves"); }}><Icon name="map" /> Сохранения</Button>
              <Button onClick={() => setScreen("help")}><Icon name="book" /> Справочник</Button>
              <Button onClick={() => setScreen("options")}><Icon name="menu" /> Настройки</Button>
              <Button disabled={!ready || loading !== null}
                onClick={() => onStart({ player: 1, opponents: [4], difficulty: "calm", tutorial: true }, "Первый колокол")}>
                <Icon name="guard" /> Первый колокол
              </Button>
            </nav>
            {screen !== "saves" && saveIssue && <p className="start-save-warning" role="status">{saveIssue}</p>}
          </div>
          <aside className="campaign-main-illustration" aria-label={latest ? "Последняя кампания" : undefined}>
            <img src={palaceArtwork} alt="" draggable={false} />
            {latest && <div className="campaign-main-last">
              <EnvoyPortrait id={latest.player} className="campaign-main-portrait" />
              <div><h2>{latest.name}</h2><p>{factionName(latest.player)} · Раунд {latest.round}</p>
                <small><SaveDate time={latest.time} /></small></div>
            </div>}
          </aside>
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
            <label>Сложность<select aria-label="Сложность" value={difficulty} onChange={(event) => setDifficulty(event.target.value as typeof difficulty)}>
              {difficulties.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select></label>
            <label>Соперники<select aria-label="Соперники" value={opponents === null ? String(opponentCount) : "manual"} onChange={(event) => {
              if (event.target.value === "manual") setOpponents(plan.roster.filter((id) => id !== player));
              else { setOpponents(null); setCount(Number(event.target.value)); }
            }}>
              {availableOpponents.map((number) => <option key={number} value={number}>{number}</option>)}
              <option value="manual">Выбрать</option>
            </select></label>
            <label className="opening-campaign-name">Название
              <input maxLength={60} value={campaignName} placeholder="Авто"
                onChange={(event) => setCampaignName(event.target.value)} />
            </label>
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
            <Button primary disabled={opponents?.length === 0} onClick={() => onStart(config, campaignName.trim() || undefined)}>Начать <Icon name="arrow" /></Button>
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
    {screen === "saves" && <CampaignSaves saves={saves} loading={loading} issue={saveIssue} load={(id) => void loadSave(id)}
      close={() => { setLoadError(null); setScreen("menu"); }} />}
    {screen === "help" && <CampaignCodex atlas={atlas} player={latest?.player ?? 1} close={() => setScreen("menu")} />}
    {recovery && <Dialog title="Вернуться к точке перед боем?" onClose={() => setRecovery(null)}>
      <p>Незавершённый бой сохранён по предыдущим правилам. Можно возобновить кампанию с записи перед встречей.</p>
      <p>Расстановка и приказы этой встречи будут потеряны.</p>
      <div className="action-stack">
        <Button autoFocus onClick={() => setRecovery(null)}>Отмена</Button>
        <Button primary onClick={() => { setRecovery(null); void loadSave(recovery, true); }}>Загрузить точку перед боем</Button>
      </div>
    </Dialog>}
  </main>;
}
