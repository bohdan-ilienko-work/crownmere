import { App as NativeApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  actRealm, advanceRealmBot, atlas, BATTLE_TICK_MS, createBattle, createNavalBattle, createRealm, deployBattleUnit,
  deployNavalShip, issueBattleOrder, issueGroupBattleMove, issueGroupNavalMove, issueNavalOrder, navalTerrain, realmBattleTerrain,
  canEnterLand, landCost, migrateRealmDevelopment, nearestWorldPosition, provinceAt, stepBattle, stepNavalBattle, waterCost,
  withdrawBattleSide, withdrawNavalSide, worldTerrainVersion,
} from "@crownmere/simulation";
import type { BattleOrder, BattleSide, NavalOrder, Point, RealmAction, RealmConfig, RealmState } from "@crownmere/simulation";
import { useEffect, useRef, useState } from "react";
import type { Combat, CombatControls } from "./CombatView";
import { createCheckpointStore } from "./checkpoints";
import { cue } from "./audio";
import type { BotUpdate } from "./realm-bot.worker";

interface RealmSnapshot {
  campaignId?: string;
  realm: RealmState;
  combat: Combat | null;
  opening: Combat | null;
  lastBattle: { opening: Combat; ending: Combat; encounter: NonNullable<RealmState["pending"]> } | null;
  hints: boolean;
  tutorialMarks: string[];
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
  migrate(state, previous) {
    const sameAtlas = previous.map === "crownmere-atlas-v1" || previous.map === String(atlas.version)
      || previous.map.startsWith(`${atlas.version}-relief-`) || previous.map.startsWith(`${atlas.version}-continents-`)
      || previous.map === worldTerrainVersion;
    if (!sameAtlas || previous.rules > 2 || state.realm.pending || state.combat) return null;
    const realm = migrateRealmDevelopment(JSON.parse(JSON.stringify(state.realm)) as RealmState);
    if (previous.rules < 2 && realm.phase !== "finished") {
      for (const faction of realm.factions) {
        faction.streak = 0;
        faction.streakSince = null;
      }
    }
    const close = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.1;
    for (const army of realm.armies) {
      if (army.held || Number.isFinite(landCost(army.position))) continue;
      const available = (point: Point) => {
        const owner = realm.cities.find(({ id }) => id === provinceAt(point)?.id)?.owner ?? null;
        return Number.isFinite(landCost(point)) && canEnterLand(realm.diplomacy, army.faction, owner)
          && !realm.armies.some((other) => !other.held && other.id !== army.id && close(point, other.position));
      };
      const nearestHome = atlas.provinces.filter(({ id }) => realm.cities.some((city) => city.id === id && city.owner === army.faction))
        .sort((a, b) => Math.hypot(a.gate[0] - army.position[0], a.gate[1] - army.position[1])
          - Math.hypot(b.gate[0] - army.position[0], b.gate[1] - army.position[1]))[0];
      const position = nearestWorldPosition(army.position, available)
        ?? (nearestHome ? nearestWorldPosition(nearestHome.gate, available, 20) : undefined);
      for (const city of realm.cities) {
        if (city.armyId === army.id) city.armyId = null;
        if (city.siegeArmyId === army.id) city.siegeArmyId = null;
      }
      if (position) army.position = position;
      else army.held = true;
      army.cityId = null;
      army.siegeCityId = null;
      army.movement = 0;
      delete army.marchPath;
    }
    for (const fleet of realm.fleets) {
      if (fleet.held || Number.isFinite(waterCost(fleet.position))) continue;
      const available = (point: Point) => Number.isFinite(waterCost(point))
        && !realm.fleets.some((other) => !other.held && other.id !== fleet.id && close(point, other.position));
      const homeDock = atlas.provinces.find(({ dock, id }) => dock && realm.cities.some((city) => city.id === id && city.owner === fleet.faction))?.dock;
      const position = nearestWorldPosition(fleet.position, available)
        ?? (homeDock ? nearestWorldPosition(homeDock, available, 20) : undefined);
      if (position) fleet.position = position;
      else fleet.held = true;
      fleet.movement = 0;
      realm.blockades = realm.blockades.filter(({ fleetId }) => fleetId !== fleet.id);
    }
    return { ...state, lastBattle: null, realm: { ...realm, mapVersion: worldTerrainVersion } };
  },
});
const newCampaignId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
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

function cloneView(snapshot: RealmSnapshot): RealmSnapshot {
  return { ...snapshot, combat: snapshot.combat ? { ...snapshot.combat } : null };
}

export function useRealm() {
  const current = useRef<RealmSnapshot | null>(null);
  const [snapshot, render] = useState<RealmSnapshot | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [save, setSave] = useState<{ time: number | null; error: boolean }>({ time: null, error: false });
  const [loadIssue, setLoadIssue] = useState<"incompatible" | "damaged" | "recovery" | null>(null);

  function checkpoint(state = current.current) {
    if (!state) return;
    void store.write(state).then(
      (time) => setSave({ time, error: false }),
      () => setSave((previous) => ({ ...previous, error: true })),
    );
  }

  function publish(state: RealmSnapshot, persist = true) {
    const previous = current.current;
    const encounter = state.realm.pending?.id;
    if (persist && encounter && previous && !previous.realm.pending
      && previous.campaignId === state.campaignId) {
      void store.beforeEncounter(previous, encounter).catch(() => undefined);
    }
    current.current = state;
    render(cloneView(state));
    if (persist) checkpoint(state);
  }

  function message(value: string, ok?: boolean) {
    setNotice(value);
    if (ok !== undefined) cue(ok ? "accepted" : "invalid", current.current?.realm.player);
  }

  function send(action: RealmAction) {
    const currentSnapshot = current.current;
    if (!currentSnapshot) return false;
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
    message("");
    return true;
  }

  useEffect(() => {
    let closed = false;
    void store.read().then((result) => {
      if (closed) return;
      if (result.kind === "loaded") {
        const { value, time, recovered } = result.checkpoint;
        publish({ ...value, campaignId: value.campaignId ?? newCampaignId() }, false);
        setLoadIssue(recovered ? "recovery" : null);
        setSave({ time, error: false });
      } else if (result.kind !== "empty") {
        setLoadIssue(result.kind);
      }
    }).catch(() => {
      if (!closed) setSave({ time: null, error: true });
    }).finally(() => {
      if (!closed) setReady(true);
    });
    return () => { closed = true; };
  }, []);

  useEffect(() => {
    function pause() {
      setPlaying(false);
      checkpoint();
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

  const botTurn = open && realm && realm.turn !== realm.player && !realm.pending && !realm.report
    && !realm.diplomacy.pending && realm.phase !== "finished" ? `${snapshot.campaignId}/${realm.round}` : null;

  useEffect(() => {
    const starting = current.current?.realm;
    if (!botTurn || !starting) return;
    let latest = starting;
    let worker: Worker | undefined;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    function acceptsMoves(state: RealmState) {
      return state.turn !== state.player && !state.pending && !state.report && !state.diplomacy.pending
        && state.phase !== "finished";
    }

    function accept(progressed: RealmState) {
      const currentGame = current.current;
      if (closed || !currentGame || currentGame.realm !== latest || !acceptsMoves(latest)) return false;
      latest = progressed;
      publish({ ...currentGame, realm: progressed });
      return true;
    }

    function onFailure() {
      worker?.terminate();
      fallback = setTimeout(function next() {
        if (closed || !acceptsMoves(latest)) return;
        const progressed = advanceRealmBot(latest);
        if (progressed !== latest && accept(progressed)) fallback = setTimeout(next, 40);
      }, 35);
    }

    try {
      worker = new Worker(new URL("./realm-bot.worker.ts", import.meta.url), { type: "module" });
      worker.addEventListener("message", ({ data }: MessageEvent<BotUpdate>) => {
        if (!data.advanced || !accept(data.realm)) return;
        if (data.done && acceptsMoves(latest)) worker?.postMessage(latest);
      });
      worker.addEventListener("error", (event) => { event.preventDefault(); onFailure(); }, { once: true });
      worker.postMessage(starting);
    } catch {
      onFailure();
    }
    return () => {
      closed = true;
      worker?.terminate();
      clearTimeout(fallback);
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
      if (!state || !battle || state.realm.pending !== match) return;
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
    let accepted = 0;
    if (state.combat.kind === "land" && arena.kind === "land") {
      const terrain = realmBattleTerrain(arena);
      if (order.type === "move") accepted = issueGroupBattleMove(state.combat.state, ids, order.to, terrain);
      else for (const id of ids) accepted += Number(issueBattleOrder(state.combat.state, id, order as BattleOrder, terrain));
    } else if (state.combat.kind === "naval" && arena.kind === "naval") {
      const terrain = navalTerrain(arena.spec);
      if (order.type === "move") accepted = issueGroupNavalMove(state.combat.state, ids, order.to, terrain);
      else for (const id of ids) accepted += Number(issueNavalOrder(state.combat.state, id, order as NavalOrder, terrain));
    }
    if (accepted) publish(state);
    return accepted;
  }

  function goToMenu() {
    setPlaying(false);
    setOpen(false);
    checkpoint();
  }

  const controls: CombatControls = {
    playing, speed, message, leave: goToMenu,
    pause: () => { if (playing) checkpoint(); setPlaying(!playing); },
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
      const placed = state.combat.kind === "land" && arena.kind === "land"
        ? deployBattleUnit(state.combat.state, id, point, realmBattleTerrain(arena))
        : state.combat.kind === "naval" && arena.kind === "naval"
          ? deployNavalShip(state.combat.state, id, point, navalTerrain(arena.spec)) : false;
      if (placed) publish(state);
      return placed;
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
    snapshot, realm, ready, open, playing, save, loadIssue, notice, controls, message, send, finish,
    goToMenu,
    continueGame() {
      if (loadIssue === "recovery") checkpoint();
      setLoadIssue(null);
      setOpen(true);
      setPlaying(false);
      message("");
    },
    startGame(config: RealmConfig) {
      setOpen(true);
      setPlaying(false);
      setSpeed(1);
      message("");
      setLoadIssue(null);
      publish({ campaignId: newCampaignId(), realm: createRealm(config), combat: null, opening: null, lastBattle: null, hints: Boolean(config.tutorial), tutorialMarks: [] });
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
