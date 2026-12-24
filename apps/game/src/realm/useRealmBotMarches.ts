import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { advanceRealmBot, realmPassageDecision } from "@crownmere/simulation";
import type { Point, RealmState } from "@crownmere/simulation";
import { observedMarches } from "./observed-marches";
import type { MarchPlayback } from "./observed-marches";
import type { BotUpdate, BotWork } from "./realm-bot.worker";
import type { RealmSnapshot } from "./realm-snapshot";

const marchDurationMs = 360;
const quickMarchMs = 165;
const frameAllowanceMs = 45;
const marchGapMs = 60;
const marchBudgetMs = 2200;

export function useRealmBotMarches({ open, snapshot, current, active, publish, reducedMotion }: {
  open: boolean;
  snapshot: RealmSnapshot | null;
  current: RefObject<RealmSnapshot | null>;
  active: RefObject<boolean>;
  publish: (state: RealmSnapshot) => void;
  reducedMotion: boolean;
}) {
  const realm = snapshot?.realm;
  const marchViewport = useRef<((path: readonly Point[]) => boolean) | undefined>(undefined);
  const stationary = useRef(reducedMotion);
  stationary.current = reducedMotion;
  const skippedMarchRound = useRef<string | null>(null);
  const finishMarch = useRef<(() => void) | undefined>(undefined);
  const [botMarch, setBotMarch] = useState<{ hidden: readonly string[]; playback: readonly MarchPlayback[] }>();
  const [skipRound, setSkipRound] = useState<string | null>(null);
  const registerMarchViewport = useCallback((probe?: (path: readonly Point[]) => boolean) => { marchViewport.current = probe; }, []);

  const botTurn = open && realm && realm.turn !== realm.player && !realm.pending && !realm.report && !realm.occupation && !realmPassageDecision(realm)
    && !realm.diplomacy.pending && !realm.diplomacy.negotiation && realm.phase !== "finished" ? `${snapshot.campaignId}/${realm.round}` : null;

  function skipBotMarches() {
    if (!botTurn) return;
    skippedMarchRound.current = botTurn;
    setSkipRound(botTurn);
    finishMarch.current?.();
  }

  // Keep the worker alive for the entire bot turn as its published realm state advances.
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

  return { botMarch, registerMarchViewport, canSkipBotMarches: Boolean(botTurn && !reducedMotion && botTurn !== skipRound), skipBotMarches };
}
