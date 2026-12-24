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
  incompatible: "This save requires a compatible version of the game.",
  damaged: "Could not read the save data.",
  missing: "This save is no longer available.",
  error: "Could not open the save. Try again.",
};
const difficulties = [
  ["calm", "Calm"],
  ["current", "Current"],
  ["flood", "Flood"],
] as const;
const randomStartSeed = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
const factionIds = atlas.factions.map(({ id }) => id);
const availableOpponents = Array.from({ length: atlas.factions.length - 1 }, (_, index) => index + 1);

export function StartScreen({ saves, latest, ready, loadIssue, onContinue, onStart, onBattles, onTraining, settings, toggle }: {
  saves: readonly CampaignSaveSummary[];
  latest: CampaignSaveSummary | undefined;
  ready: boolean;
  loadIssue: "incompatible" | "damaged" | null;
  onContinue: (saveId?: string, recover?: boolean) => Promise<LoadStatus>;
  onStart: (options: RealmConfig, name?: string) => void;
  onBattles: () => void;
  onTraining: () => void;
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
      <Button onClick={() => setScreen("setup")}><Icon name="back" /> Back to Setup</Button>
      <span className="start-atlas-brand"><img src={crownmereEmblem} alt="" draggable={false} />
        {inspected ? provinceName(inspected) : "Crownmere Atlas"}</span>
    </div> : <div className="start-shade">
      <div className="start-card">
        {screen !== "setup" ? <div className="campaign-main-menu">
          <div className="start-actions campaign-main-actions">
            <div className="brand start-brand">
              <img src={crownmereEmblem} className="campaign-main-mark" alt="" draggable={false} />
              <strong>Crownmere</strong>
            </div>
            <h1>War for the Capital</h1>
            <nav className="campaign-main-links" aria-label={"Main menu"}>
              <Button className="campaign-main-continue" primary={Boolean(latest)} disabled={!ready || !latest || loading !== null}
                onClick={() => { if (latest) void loadSave(latest.id); }}><Icon name="play" />
                <span>{loading === latest?.id && loading !== null ? "Loading…" : "Continue"}</span><Icon name="arrow" />
              </Button>
              <Button primary={!latest} disabled={!ready || loading !== null} onClick={() => setScreen("setup")}><Icon name="flag" /> New Campaign</Button>
              <Button onClick={onBattles}><Icon name="sword" /> Tactical Battles</Button>
              <Button disabled={!ready || loading !== null} onClick={() => { setLoadError(null); setScreen("saves"); }}><Icon name="map" /> Saved Games</Button>
              <Button onClick={() => setScreen("help")}><Icon name="book" /> Codex</Button>
              <Button onClick={onTraining}><Icon name="guard" /> Training</Button>
              <Button onClick={() => setScreen("options")}><Icon name="menu" /> Settings</Button>
            </nav>
            {screen !== "saves" && saveIssue && <p className="start-save-warning" role="status">{saveIssue}</p>}
          </div>
          <aside className="campaign-main-illustration" aria-label={latest ? "Latest campaign" : undefined}>
            <img src={palaceArtwork} alt="" draggable={false} />
            {latest && <div className="campaign-main-last">
              <EnvoyPortrait id={latest.player} className="campaign-main-portrait" />
              <div><h2>{latest.name}</h2><p>{factionName(latest.player)} · Round {latest.round}</p>
                <small><SaveDate time={latest.time} /></small></div>
            </div>}
          </aside>
        </div> : <div className="start-setup">
          <div className="setup-heading"><h1>New Campaign</h1><Button onClick={() => setScreen("menu")} aria-label={"Back"}><Icon name="back" /></Button></div>
          <div className="opening-mode" aria-label={"Campaign mode"}>
            <Button aria-pressed={startMode === "scenario"} onClick={() => setStartMode("scenario")}>Scenario Campaign</Button>
            <Button aria-pressed={startMode === "random"} onClick={() => setStartMode("random")}>Random Start</Button>
          </div>
          <div className="start-faction-options">
            <header><h2>Faction</h2><StartingRanks ids={factionIds} /></header>
            <div className="faction-picks" role="group" aria-label={"Choose a faction"}>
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
              <div><b>{provinceName(chosen.capital)}</b><span>{`${realmStartRoleNames[realmStartRole(player)]} at the start`}</span>
                {ruler && <span>{`Shogun ${ruler.name}`}</span>}</div>
              {tradition && <p><strong>{tradition.name}.</strong> {tradition.description}</p>}
            </section>
          </div>
          <div className="setup-row">
            <label>Difficulty<select aria-label={"Difficulty"} value={difficulty} onChange={(event) => setDifficulty(event.target.value as typeof difficulty)}>
              {difficulties.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select></label>
            <label>Opponents<select aria-label={"Opponents"} value={opponents === null ? String(opponentCount) : "manual"} onChange={(event) => {
              if (event.target.value === "manual") setOpponents(plan.roster.filter((id) => id !== player));
              else { setOpponents(null); setCount(Number(event.target.value)); }
            }}>
              {availableOpponents.map((number) => <option key={number} value={number}>{number}</option>)}
              <option value="manual">Select</option>
            </select></label>
            <label className="opening-campaign-name">Name
              <input maxLength={60} value={campaignName} placeholder={"Auto"}
                onChange={(event) => setCampaignName(event.target.value)} />
            </label>
          </div>
          {opponents !== null && <div className="opponent-roster">
            <header><small>{`Selected ${opponents.length} of ${availableOpponents.length}`}</small>
              <Button onClick={() => setOpponents(factionIds.filter((id) => id !== player))}>All</Button>
              <Button onClick={() => setOpponents([])}>Clear selection</Button></header>
            <div className="faction-picks opponent-picks" role="group" aria-label={"Choose opponents"}>
            {atlas.factions.filter((faction) => faction.id !== player).map((faction) => <Button key={faction.id}
              data-start-rank={realmStartRole(faction.id)} aria-label={`${faction.name}, ${realmStartRoleNames[realmStartRole(faction.id)]} at the start`}
              aria-pressed={opponents.includes(faction.id)} onClick={() => setOpponents(opponents.includes(faction.id)
                ? opponents.filter((id) => id !== faction.id) : [...opponents, faction.id])}>
              <EnvoyPortrait id={faction.id} className="opening-faction-portrait" /><span>{faction.name}</span>
            </Button>)}
            </div>
          </div>}
          <div className="setup-row setup-buttons">
            <Button onClick={() => setScreen("atlas")}><Icon name="map" /> Atlas</Button>
            <Button primary disabled={opponents?.length === 0} onClick={() => onStart(config, campaignName.trim() || undefined)}>Start <Icon name="arrow" /></Button>
          </div>
        </div>}
      </div>
    </div>}
    {screen === "setup" && <div className="opening-preview-dock">
      {startMode === "random" && !needsOpponent && <Button className="opening-reroll" onClick={reroll}>
        Regenerate
      </Button>}
      {needsOpponent ? <p className="opening-empty" role="status">Choose at least one opponent.</p>
        : <WorldStartPreview plan={plan} selected={previewFaction} onFaction={setPreviewTarget} />}
    </div>}
    {screen === "options" && <Dialog title={"Settings"} onClose={() => setScreen("menu")}>
      <Preferences settings={settings} toggle={toggle} />
    </Dialog>}
    {screen === "saves" && <CampaignSaves saves={saves} loading={loading} issue={saveIssue} load={(id) => void loadSave(id)}
      close={() => { setLoadError(null); setScreen("menu"); }} />}
    {screen === "help" && <CampaignCodex atlas={atlas} player={latest?.player ?? 1} close={() => setScreen("menu")}
      openTraining={() => { setScreen("menu"); onTraining(); }} />}
    {recovery && <Dialog title={"Return to the pre-battle save?"} onClose={() => setRecovery(null)}>
      <p>This unfinished battle was saved under earlier rules. You can resume the campaign from before the encounter.</p>
      <p>The deployment and orders for this encounter will be lost.</p>
      <div className="action-stack">
        <Button autoFocus onClick={() => setRecovery(null)}>Cancel</Button>
        <Button primary onClick={() => { setRecovery(null); void loadSave(recovery, true); }}>Load Pre-Battle Save</Button>
      </div>
    </Dialog>}
  </main>;
}
