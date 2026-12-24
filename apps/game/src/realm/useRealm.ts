import { App as NativeApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  actRealm, advanceRealmBot, battleConstructionQuote, battleDeploymentZone, BATTLE_TICK_MS, cityCount, configureBattleDeployment, createBattle, createNavalBattle, createRealm, deployBattleUnit, deployBattleWallUnit,
  deployNavalShip, deploymentZoneFits, isBattleConfigurationOrder, issueBattleOrder, issueGroupBattleMove, issueGroupNavalMove, issueNavalOrder, navalDeploymentZone, navalTerrain,
  clearLegacyIndependenceWars, realmBattleTerrain, resetBattleDeployment, resetNavalDeployment,
  realmFactionIdentity, realmPassageDecision, stepBattle, stepNavalBattle, trainingInterruptedBy, withdrawBattleSide, withdrawNavalSide,
} from "@crownmere/simulation";
import type { BattleOrder, BattleSide, NavalOrder, Point, RealmAction, RealmConfig, RealmState } from "@crownmere/simulation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Combat, CombatControls } from "./CombatView";
import { createCheckpointStore } from "./checkpoints";
import type { CampaignIdentity, CampaignSaveSummary } from "./checkpoints";
import { migrateCampaignRealm } from "./migrate";
import { cue } from "./audio";
import { observedMarches } from "./observed-marches";
import type { MarchPlayback } from "./observed-marches";
import type { BotUpdate, BotWork } from "./realm-bot.worker";

const marchDurationMs = 360;
const quickMarchMs = 165;
const frameAllowanceMs = 45;
const marchGapMs = 60;
const marchBudgetMs = 2200;
const recentSaveKey = "crownmere.recent-campaign-save";

interface RealmSnapshot {
  campaignId?: string;
  campaign?: CampaignIdentity;
  practice?: boolean;
  tactical?: { id: string; title: string };
  realm: RealmState;
  combat: Combat | null;
  opening: Combat | null;
  lastBattle: { opening: Combat; ending: Combat; encounter: NonNullable<RealmState["pending"]> } | null;
  hints: boolean;
  tutorialMarks: string[];
}

export type CampaignResumeResult = "loaded" | "recovered" | "damaged" | "incompatible" | "missing" | "error";

function defaultCampaignName({ realm }: RealmSnapshot): string {
  if (realm.tutorial) return "Training";
  const name = realmFactionIdentity(realm.player)?.name ?? "Campaign";
  return `${name} · ${realm.campaignStart?.mode === "random" ? "Random Start" : "Scenario Campaign"}`;
}

function isSnapshot(raw: unknown): raw is RealmSnapshot {
  if (!raw || typeof raw !== "object" || !("realm" in raw)) return false;
  const snapshot = raw as RealmSnapshot;
  return snapshot.realm?.format === 1 && Array.isArray(snapshot.realm.factions) && Array.isArray(snapshot.realm.cities)
    && (!snapshot.combat || snapshot.realm.pending?.id === snapshot.combat.state.id);
}
const store = createCheckpointStore<RealmSnapshot>({
  validate: isSnapshot,
  encounter: (state) => state.realm.pending?.id,
  campaignId: (state) => state.campaignId,
  identify: (state) => state.campaign,
  adopt: (state, campaign) => ({ ...state, campaign, campaignId: campaign.id }),
  describe: ({ realm }) => ({ player: realm.player, round: realm.round, cities: cityCount(realm, realm.player) }),
  defaultName: defaultCampaignName,
  migrate(state, previous) {
    const realm = migrateCampaignRealm(state.realm, previous.map, previous.rules);
    return realm ? { ...state, realm, lastBattle: null } : null;
  },
});
const newCampaignId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
function storedRecentSave() {
  try { return localStorage.getItem(recentSaveKey); }
  catch { return null; }
}
const copyCombat = (combat: Combat) => JSON.parse(JSON.stringify(combat)) as Combat;
const opposite = (side: BattleSide) => side === "attacker" ? "defender" : "attacker";

function setupCombat(realm: RealmState): Combat | null {
  const match = realm.pending;
  if (!match || match.phase === "choice") return null;
  const stage = match.phase === "auto" ? "active" : "deployment";
  return match.kind === "land"
    ? { kind: "land", stage, auto: match.phase === "auto", state: createBattle(match.battle) }
    : { kind: "naval", stage, auto: match.phase === "auto", state: createNavalBattle(match.spec) };
}

function restoreSavedDeployment(combat: Combat | null): boolean {
  if (!combat || combat.stage !== "deployment") return false;
  const land = combat.kind === "land" ? combat.state : null;
  const naval = combat.kind === "naval" ? combat.state : null;
  const units = land?.units ?? naval?.ships ?? [];
  const initial = land?.spec.units ?? naval?.spec.ships ?? [];
  const zones = (["attacker", "defender"] as const).map((side) =>
    land ? battleDeploymentZone(land.spec, side) : navalDeploymentZone(naval!.spec, side));
  const invalid = units.some((unit) => {
    if ("wallStationId" in unit && unit.wallStationId) return false;
    const original = initial.find(({ id }) => id === unit.id)?.position;
    const moved = original && (original[0] !== unit.position[0] || original[1] !== unit.position[1]);
    return moved && !deploymentZoneFits(zones[unit.side === "attacker" ? 0 : 1], unit.position);
  });
  if (!invalid) return false;
  if (combat.kind === "land") resetBattleDeployment(combat.state);
  else resetNavalDeployment(combat.state);
  return true;
}

function cloneView(snapshot: RealmSnapshot): RealmSnapshot {
  return { ...snapshot, combat: snapshot.combat ? { ...snapshot.combat } : null };
}

export function useRealm(reducedMotion = false) {
  const current = useRef<RealmSnapshot | null>(null);
  const active = useRef(false);
  const switching = useRef(false);
  const library = useRef<CampaignSaveSummary[]>([]);
  const recent = useRef<string | null>(null);
  const revision = useRef(0);
  const savedRevision = useRef(0);
  const marchViewport = useRef<((path: readonly Point[]) => boolean) | undefined>(undefined);
  const stationary = useRef(reducedMotion);
  stationary.current = reducedMotion;
  const skippedMarchRound = useRef<string | null>(null);
  const finishMarch = useRef<(() => void) | undefined>(undefined);
  const [botMarch, setBotMarch] = useState<{ hidden: readonly string[]; playback: readonly MarchPlayback[] }>();
  const [skipRound, setSkipRound] = useState<string | null>(null);
  const registerMarchViewport = useCallback((probe?: (path: readonly Point[]) => boolean) => { marchViewport.current = probe; }, []);
  const [snapshot, render] = useState<RealmSnapshot | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [save, setSave] = useState<{ time: number | null; error: boolean }>({ time: null, error: false });
  const [saves, setSaves] = useState<CampaignSaveSummary[]>([]);
  const [recentSave, setRecentSave] = useState<string | null>(storedRecentSave);
  const [loadIssue, setLoadIssue] = useState<"incompatible" | "damaged" | null>(null);

  function remember(saved: CampaignSaveSummary) {
    library.current = [saved, ...library.current.filter(({ id }) => id !== saved.id)].sort((a, b) => b.time - a.time);
    setSaves(library.current);
    if (current.current?.campaign?.id === saved.campaignId) {
      rememberRecent(saved.id);
      setSave({ time: saved.time, error: false });
    }
  }

  function rememberRecent(id: string) {
    if (recent.current === id) return;
    recent.current = id;
    setRecentSave(id);
    try { localStorage.setItem(recentSaveKey, id); }
    catch { /* The library remains usable if preferences cannot be stored. */ }
  }

  async function checkpoint(state = current.current, manual = false, label?: string): Promise<boolean> {
    if (!state?.campaign) return false;
    const at = revision.current;
    if (!manual && at === savedRevision.current) return true;
    try {
      remember(await (manual ? store.writeManual(state, label) : store.write(state)));
      if (!manual && current.current?.campaign?.id === state.campaign.id) savedRevision.current = at;
      return true;
    } catch {
      if (current.current?.campaign?.id === state.campaign.id) setSave((previous) => ({ ...previous, error: true }));
      return false;
    }
  }

  function publish(state: RealmSnapshot, persist = true) {
    const previous = current.current;
    const encounter = state.realm.pending?.id;
    if (persist && state.campaign && encounter && previous && !previous.realm.pending
      && previous.campaign?.id === state.campaign.id) {
      void store.beforeEncounter(previous, encounter).catch(() => undefined);
    }
    current.current = state;
    if (state.campaign) revision.current++;
    render(cloneView(state));
    if (persist && state.campaign) void checkpoint(state);
  }

  function message(value: string, ok?: boolean) {
    setNotice(value);
    if (ok !== undefined) cue(ok ? "accepted" : "invalid", current.current?.realm.player);
  }

  const [trainingDecision, setTrainingDecision] = useState<{
    gold: number; reserves: number; accept: () => void; cancel: () => void;
  } | null>(null);

  function send(action: RealmAction, onSuccess?: (next: RealmState) => void): boolean {
    const currentSnapshot = current.current;
    if (!currentSnapshot) return false;
    const jobs = trainingInterruptedBy(currentSnapshot.realm, action);
    if (jobs.some(({ order }) => !action.cancelTrainingIds?.includes(order.id))) {
      setTrainingDecision({
        gold: jobs.reduce((sum, { order }) => sum + order.refund.gold, 0),
        reserves: jobs.reduce((sum, { order }) => sum + order.refund.reserves, 0),
        cancel: () => setTrainingDecision(null),
        accept: () => {
          setTrainingDecision(null);
          send({ ...action, cancelTrainingIds: jobs.map(({ order }) => order.id) }, onSuccess);
        },
      });
      return false;
    }
    const result = actRealm(currentSnapshot.realm, action);
    if (result.error) {
      message(result.error, false);
      return false;
    }
    const combat = result.state.pending?.id === currentSnapshot.combat?.state.id
      ? currentSnapshot.combat : setupCombat(result.state);
    const opening = combat === currentSnapshot.combat ? currentSnapshot.opening : combat ? copyCombat(combat) : null;
    const next = { ...currentSnapshot, realm: result.state, combat, opening };
    publish(next);
    if (combat?.auto && combat !== currentSnapshot.combat) setPlaying(true);
    const missionReport = action.type === "agent-mission" && action.mission === "sabotage-army"
      ? result.state.log.at(-1)?.text : undefined;
    message(missionReport ?? "");
    onSuccess?.(result.state);
    return true;
  }

  useEffect(() => {
    let closed = false;
    void store.list().then((result) => {
      if (closed) return;
      library.current = result.saves;
      recent.current = storedRecentSave();
      setSaves(result.saves);
      setLoadIssue(result.issue);
    }).catch(() => {
      if (!closed) setLoadIssue("damaged");
    }).finally(() => {
      if (!closed) setReady(true);
    });
    return () => { closed = true; };
  }, []);

  useEffect(() => {
    function pause() {
      if (!active.current) return;
      setPlaying(false);
      void checkpoint();
    }
    function onVisibility() {
      if (document.visibilityState === "hidden") pause();
    }
    document.addEventListener("visibilitychange", onVisibility);
    const listener = Capacitor.isNativePlatform()
      ? NativeApp.addListener("appStateChange", ({ isActive }) => { if (!isActive) pause(); })
      : null;
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (listener) void listener.then((handle) => handle.remove());
    };
  }, []);

  const realm = snapshot?.realm;
  const match = realm?.pending;
  const combat = snapshot?.combat;
  const combatStage = combat?.stage;

  const botTurn = open && realm && realm.turn !== realm.player && !realm.pending && !realm.report && !realm.occupation && !realmPassageDecision(realm)
    && !realm.diplomacy.pending && !realm.diplomacy.negotiation && realm.phase !== "finished" ? `${snapshot.campaignId}/${realm.round}` : null;

  function skipBotMarches() {
    if (!botTurn) return;
    skippedMarchRound.current = botTurn;
    setSkipRound(botTurn);
    finishMarch.current?.();
  }

  useEffect(() => {
    const starting = current.current?.realm;
    if (!botTurn || !starting) return;
    let latest = starting;
    let worker: Worker | undefined;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    let marchTimer: ReturnType<typeof setTimeout> | undefined;
    let marchFrame: number | undefined;
    let completeMarch: (() => void) | undefined;
    let remainingPlayback = marchBudgetMs;
    let closed = false;

    function acceptsMoves(state: RealmState) {
      return state.turn !== state.player && !state.pending && !state.report && !state.occupation && !realmPassageDecision(state) && !state.diplomacy.pending && !state.diplomacy.negotiation
        && state.phase !== "finished";
    }

    function accept(progressed: RealmState) {
      const currentGame = current.current;
      if (closed || !active.current || !currentGame || currentGame.realm !== latest || !acceptsMoves(latest)) return false;
      latest = progressed;
      publish({ ...currentGame, realm: progressed });
      return true;
    }

    function mayObserve() {
      return skippedMarchRound.current !== botTurn && !stationary.current && !document.hidden && Boolean(marchViewport.current);
    }

    function dispatch() {
      worker?.postMessage({ realm: latest, observeMarches: mayObserve() } satisfies BotWork);
    }

    function displayUpdate(data: BotUpdate, nextBatch: () => void) {
      if (!data.advanced || closed || current.current?.realm !== latest || !acceptsMoves(latest)) return;
      const advance = () => {
        if (accept(data.realm) && data.done && acceptsMoves(latest)) nextBatch();
      };
      const seen = mayObserve() ? (data.marches ?? []).flatMap(({ spans, ...group }) => {
        const available = spans.filter((path) => marchViewport.current?.(path));
        if (!available.length) return [];
        return [{ ...group, paths: available.length > 2 ? [available[0], available[available.length - 1]] : available }];
      }) : [];
      if (!seen.length) { advance(); return; }
      if (data.beforeMarch && !accept(data.beforeMarch)) return;

      const hidden = seen.map(({ id }) => id);
      function finish() {
        clearTimeout(marchTimer);
        if (marchFrame !== undefined) cancelAnimationFrame(marchFrame);
        completeMarch = undefined;
        if (finishMarch.current === finish) finishMarch.current = undefined;
        setBotMarch(undefined);
        advance();
      }
      completeMarch = finish;
      finishMarch.current = finish;
      function startFrame(index: number) {
        if (closed || current.current?.realm !== latest || !mayObserve()) { finish(); return; }
        const durationMs = remainingPlayback >= marchDurationMs + frameAllowanceMs ? marchDurationMs : quickMarchMs;
        const frameMs = durationMs + frameAllowanceMs;
        const playback = seen.flatMap(({ paths, ...group }) => {
          const path = paths[index];
          return path && marchViewport.current?.(path) ? [{ ...group, path, durationMs }] : [];
        });
        if (!playback.length) { finish(); return; }
        remainingPlayback = Math.max(0, remainingPlayback - frameMs);
        setBotMarch({ hidden, playback });
        function settleFrame() {
          if (index === 0 && mayObserve() && seen.some(({ paths }) => paths.length > 1)) {
            setBotMarch({ hidden, playback: [] });
            marchTimer = setTimeout(() => startFrame(1), marchGapMs);
          } else finish();
        }
        // Let the board draw its first frame before the hold time, with a bound for a stalled scene.
        const maximumHoldMs = frameMs + 450;
        const deadline = performance.now() + maximumHoldMs;
        marchTimer = setTimeout(finish, maximumHoldMs);
        marchFrame = requestAnimationFrame(() => {
          marchFrame = requestAnimationFrame(() => {
            marchFrame = undefined;
            clearTimeout(marchTimer);
            marchTimer = setTimeout(settleFrame, Math.max(0, Math.min(frameMs, deadline - performance.now())));
          });
        });
      }
      startFrame(0);
    }

    function enterFallback() {
      fallback = setTimeout(function next() {
        if (closed || !acceptsMoves(latest)) return;
        const progressed = advanceRealmBot(latest);
        if (progressed === latest) return;
        displayUpdate({ realm: progressed, done: true, advanced: true,
          marches: mayObserve() ? observedMarches(latest, progressed) : undefined }, () => {
          fallback = setTimeout(next, 40);
        });
      }, 35);
    }

    function onFailure() {
      worker?.terminate();
      worker = undefined;
      completeMarch?.();
      enterFallback();
    }

    function onVisibility() {
      if (document.hidden) completeMarch?.();
    }
    document.addEventListener("visibilitychange", onVisibility);

    try {
      worker = new Worker(new URL("./realm-bot.worker.ts", import.meta.url), { type: "module" });
      worker.addEventListener("message", ({ data }: MessageEvent<BotUpdate>) => displayUpdate(data, dispatch));
      worker.addEventListener("error", (event) => { event.preventDefault(); onFailure(); }, { once: true });
      dispatch();
    } catch {
      onFailure();
    }
    return () => {
      closed = true;
      worker?.terminate();
      clearTimeout(fallback);
      clearTimeout(marchTimer);
      if (marchFrame !== undefined) cancelAnimationFrame(marchFrame);
      if (finishMarch.current === completeMarch) finishMarch.current = undefined;
      document.removeEventListener("visibilitychange", onVisibility);
      setBotMarch(undefined);
    };
  }, [botTurn]);

  useEffect(() => {
    if (!open || !playing || combatStage !== "active" || !match || !realm) return;
    const playerSide: BattleSide = realm.player === match.attackerFaction ? "attacker" : "defender";
    const land = match.kind === "land" ? realmBattleTerrain(match) : undefined;
    const naval = match.kind === "naval" ? navalTerrain(match.spec) : undefined;
    let previous = performance.now();
    let elapsed = 0;
    let frame = 0;
    function tick(now: number) {
      const state = current.current;
      const battle = state?.combat;
      if (!active.current || !state || !battle || state.realm.pending !== match) return;
      elapsed += Math.min(120, now - previous) * speed;
      previous = now;
      const before = battle.state.tick;
      const started = performance.now();
      const botSides: BattleSide[] = battle.auto ? ["attacker", "defender"] : [opposite(playerSide)];
      for (let count = 0; count < (battle.auto ? 160 : 8) && !battle.state.result; count += 1) {
        if (battle.auto ? performance.now() - started > 8 : elapsed < BATTLE_TICK_MS) break;
        if (battle.kind === "land") stepBattle(battle.state, land, botSides);
        else stepNavalBattle(battle.state, naval, botSides);
        elapsed -= BATTLE_TICK_MS;
      }
      if (battle.state.result) {
        setPlaying(false);
        publish(state);
        cue("signal", state.realm.player);
        return;
      }
      if (battle.state.tick !== before) publish(state, Math.floor(before / 100) < Math.floor(battle.state.tick / 100));
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [open, playing, speed, combatStage, match, realm]);

  function changeOrders<T extends BattleOrder | NavalOrder>(kind: Combat["kind"], ids: string[], order: T) {
    const state = current.current;
    const arena = state?.realm.pending;
    if (!state?.combat || state.combat.auto || kind !== state.combat.kind || arena?.kind !== kind) return 0;
    const side = state.realm.player === arena.attackerFaction ? "attacker" : state.realm.player === arena.defenderFaction ? "defender" : undefined;
    if (!side) return 0;
    const forces = state.combat.kind === "land" ? state.combat.state.units : state.combat.state.ships;
    const requested = new Set(ids);
    const subjects = forces.filter((unit) => unit.side === side && requested.has(unit.id)).map(({ id }) => id);
    if (!subjects.length) return 0;
    let accepted = 0;
    if (state.combat.kind === "land" && arena.kind === "land") {
      const terrain = realmBattleTerrain(arena);
      const landOrder = order as BattleOrder;
      if (state.combat.stage === "deployment") {
        if (!isBattleConfigurationOrder(landOrder)) return 0;
        for (const id of subjects) accepted += Number(configureBattleDeployment(state.combat.state, id, landOrder, terrain));
      } else {
        if (landOrder.type === "move") accepted = issueGroupBattleMove(state.combat.state, subjects, landOrder.to, terrain, landOrder.viaBreach);
        else for (const id of subjects) accepted += Number(issueBattleOrder(state.combat.state, id, landOrder, terrain));
      }
    } else if (state.combat.stage === "active" && state.combat.kind === "naval" && arena.kind === "naval") {
      const terrain = navalTerrain(arena.spec);
      if (order.type === "move") accepted = issueGroupNavalMove(state.combat.state, subjects, order.to, terrain);
      else for (const id of subjects) accepted += Number(issueNavalOrder(state.combat.state, id, order as NavalOrder, terrain));
    }
    if (accepted) publish(state);
    return accepted;
  }

  function goToMenu() {
    if (switching.current) return;
    const state = current.current;
    setPlaying(false);
    if (!state?.campaign) {
      active.current = false;
      current.current = null;
      render(null);
      setOpen(false);
      return;
    }
    switching.current = true;
    void checkpoint(state).then((saved) => {
      switching.current = false;
      if (!saved) {
        message("Could not save the campaign before exiting.", false);
        return;
      }
      active.current = false;
      setOpen(false);
    });
  }

  function activate(state: RealmSnapshot, time: number | null) {
    active.current = true;
    setOpen(true);
    setPlaying(false);
    setSpeed(1);
    setNotice("");
    setTrainingDecision(null);
    setSave({ time, error: false });
    current.current = state;
    savedRevision.current = time === null ? -1 : revision.current;
    render(cloneView(state));
  }

  async function continueGame(id?: string, recover = false): Promise<CampaignResumeResult> {
    const saveId = id ?? (library.current.find((entry) => entry.id === recent.current) ?? library.current[0])?.id;
    if (!saveId) return "missing";
    if (switching.current) return "error";
    switching.current = true;
    try {
      const result = await store.read(saveId);
      if (result.kind === "loaded") {
        const { value, time, recovered } = result.checkpoint;
        if (recovered && !recover) return "recovered";
        clearLegacyIndependenceWars(value.realm.diplomacy);
        const restoredDeployment = restoreSavedDeployment(value.combat);
        activate(value, time);
        rememberRecent(saveId);
        if (restoredDeployment) message("Initial deployment restored. You can place units in your deployment zone.", false);
        if (recovered || restoredDeployment) revision.current++;
        if (recovered) void checkpoint(value);
        return "loaded";
      }
      return result.kind === "empty" ? "missing" : result.kind;
    } catch {
      return "error";
    } finally {
      switching.current = false;
    }
  }

  function saveManual(label?: string): Promise<boolean> {
    if (!active.current || switching.current) return Promise.resolve(false);
    setPlaying(false);
    return checkpoint(current.current, true, label);
  }

  const controls: CombatControls = {
    playing, speed, message, leave: goToMenu,
    pause: () => { if (playing) void checkpoint(); setPlaying(!playing); },
    tempo: () => setSpeed(speed === 1 ? 2 : 1),
    start() {
      const state = current.current;
      if (!state?.combat || state.combat.stage !== "deployment") return;
      const next = { ...state.combat, stage: "active" as const };
      publish({ ...state, combat: next, opening: copyCombat(next) });
      setPlaying(true);
      message("");
    },
    withdraw() {
      const state = current.current;
      if (!state?.combat || !state.realm.pending) return;
      const side = state.realm.player === state.realm.pending.attackerFaction ? "attacker" : "defender";
      const opening = state.combat.stage === "deployment" ? copyCombat(state.combat) : state.opening;
      if (state.combat.kind === "land") withdrawBattleSide(state.combat.state, side);
      else withdrawNavalSide(state.combat.state, side);
      setPlaying(false);
      publish({ ...state, opening });
    },
    deploy(id: string, point: Point) {
      const state = current.current;
      const arena = state?.realm.pending;
      if (!state?.combat || state.combat.stage !== "deployment" || !arena) return false;
      const side = state.realm.player === arena.attackerFaction ? "attacker" : "defender";
      const forces = state.combat.kind === "land" ? state.combat.state.units : state.combat.state.ships;
      if (!forces.some((unit) => unit.id === id && unit.side === side)) return false;
      const placed = state.combat.kind === "land" && arena.kind === "land"
        ? deployBattleUnit(state.combat.state, id, point, realmBattleTerrain(arena))
        : state.combat.kind === "naval" && arena.kind === "naval"
          ? deployNavalShip(state.combat.state, id, point, navalTerrain(arena.spec)) : false;
      if (placed) publish(state);
      return placed;
    },
    deployGroup(ids: string[], point: Point) {
      const state = current.current;
      const arena = state?.realm.pending;
      if (!state?.combat || state.combat.auto || state.combat.stage !== "deployment" || !arena) return 0;
      const side = state.realm.player === arena.attackerFaction ? "attacker" : "defender";
      const currentBattle = state.combat;
      const draft: Combat = currentBattle.kind === "land"
        ? { ...currentBattle, state: { ...currentBattle.state, units: currentBattle.state.units.map((unit) => ({ ...unit })) } }
        : { ...currentBattle, state: { ...currentBattle.state, ships: currentBattle.state.ships.map((unit) => ({ ...unit })),
          weight: { ...currentBattle.state.weight } } };
      const forces = draft.kind === "land" ? draft.state.units : draft.state.ships;
      const selected = new Set(ids);
      const group = forces.filter(({ id, side: alignment }) => selected.has(id) && alignment === side);
      if (group.length < 2) return 0;
      const center = group.reduce<Point>(([x, y], { position }) => [
        x + position[0] / group.length, y + position[1] / group.length,
      ], [0, 0]);
      const target = ([x, y]: Point): Point => [x + point[0] - center[0], y + point[1] - center[1]];
      const distanceToTarget = ([x, y]: Point) => Math.hypot(x - point[0], y - point[1]);
      group.sort((a, b) => distanceToTarget(a.position) - distanceToTarget(b.position));
      const terrain = arena.kind === "land" ? realmBattleTerrain(arena) : navalTerrain(arena.spec);
      const placed = draft.kind === "land"
        ? group.every(({ id, position }) => deployBattleUnit(draft.state, id, target(position), terrain))
        : group.every(({ id, position }) => deployNavalShip(draft.state, id, target(position), terrain));
      if (!placed) return 0;
      publish({ ...state, combat: draft });
      return group.length;
    },
    deployWall(id: string, stationId: string) {
      const state = current.current;
      const arena = state?.realm.pending;
      if (state?.combat?.kind !== "land" || state.combat.stage !== "deployment" || arena?.kind !== "land"
        || state.realm.player !== arena.defenderFaction) return false;
      const placed = deployBattleWallUnit(state.combat.state, id, stationId, realmBattleTerrain(arena));
      if (placed) publish(state);
      return placed;
    },
    constructionQuote(id, structure, point) {
      const state = current.current;
      const arena = state?.realm.pending;
      if (state?.combat?.kind !== "land" || state.combat.stage !== "active" || arena?.kind !== "land") return;
      return battleConstructionQuote(state.combat.state, id, structure, point, realmBattleTerrain(arena));
    },
    landOrder: (ids, order) => changeOrders("land", ids, order),
    navalOrder: (ids, order) => changeOrders("naval", ids, order),
  };

  function finish(stayAtPort?: boolean) {
    const state = current.current;
    const arena = state?.realm.pending;
    const ending = state?.combat;
    if (!state || !arena || !ending?.state.result) return;
    const action: RealmAction = ending.kind === "land"
      ? { type: "apply-land-battle", battle: ending.state }
      : { type: "apply-naval-battle", result: ending.state.result!, stayAtPort };
    const battle = { opening: state.opening ?? copyCombat(ending), ending: copyCombat(ending), encounter: arena };
    const result = actRealm(state.realm, action);
    if (result.error) { message(result.error, false); return; }
    publish({ ...state, lastBattle: battle, realm: result.state, combat: null, opening: null });
    message("");
  }

  return {
    snapshot, realm, ready, open, playing, save, loadIssue, notice, controls, message, send, finish, trainingDecision,
    botMarch, registerMarchViewport, canSkipBotMarches: Boolean(botTurn && !reducedMotion && botTurn !== skipRound), skipBotMarches,
    goToMenu, continueGame, saveManual, saves, latest: saves.find(({ id }) => id === recentSave) ?? saves[0],
    startGame(config: RealmConfig, name?: string) {
      if (switching.current) return;
      const realm = createRealm(config);
      if (!config.tutorial) realm.eventSeed = Math.floor(Math.random() * 0x100000000);
      const campaignId = newCampaignId();
      const start = { campaignId, realm, combat: null, opening: null, lastBattle: null, hints: Boolean(config.tutorial), tutorialMarks: [] };
      const campaign = { id: campaignId, name: name?.trim().slice(0, 60) || defaultCampaignName(start), startedAt: Date.now() };
      const state = { ...start, campaign };
      activate(state, null);
      void checkpoint(state);
    },
    startPracticeCampaign(starter: boolean) {
      if (switching.current) return false;
      const realm = createRealm({ player: 1, difficulty: "calm", ...(starter && { opponents: [4], tutorial: true }) });
      activate({ campaignId: newCampaignId(), practice: true, realm, combat: null, opening: null,
        lastBattle: null, hints: starter, tutorialMarks: [] }, null);
      return true;
    },
    startTactical(realm: RealmState, id: string, title: string) {
      const combat = setupCombat(realm);
      if (!combat || switching.current) return false;
      activate({ tactical: { id: `${id}/${newCampaignId()}`, title }, realm, combat, opening: copyCombat(combat), lastBattle: null, hints: false, tutorialMarks: [] }, null);
      return true;
    },
    repeat() {
      const state = current.current;
      if (!state?.realm.pending || state.tutorialMarks.includes("battle-accepted")) return;
      const combat = setupCombat(state.realm);
      if (!combat) return;
      const next = { ...combat, stage: "deployment" as const, auto: false };
      publish({ ...state, combat: next, opening: copyCombat(next) });
      setPlaying(false);
      message("");
    },
    markHint(name: string) {
      const state = current.current;
      if (state && !state.tutorialMarks.includes(name)) publish({ ...state, tutorialMarks: [...state.tutorialMarks, name] });
    },
    disableHints() {
      const state = current.current;
      if (state) publish({ ...state, hints: false });
    },
  };
}

export type RealmSession = ReturnType<typeof useRealm>;
