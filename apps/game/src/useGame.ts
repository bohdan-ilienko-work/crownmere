import { App as NativeApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  applyBattle, BATTLE_TICK_MS, createEncounterBattle, startCampaign, stepBattle, terrainFor,
} from "@crownmere/simulation";
import type { BattleState, Campaign } from "@crownmere/simulation";
import { useEffect, useRef, useState } from "react";
import { readGame, saveGame } from "./storage";
import type { GameSnapshot } from "./storage";

const newGame = (): GameSnapshot => ({ campaign: startCampaign(), battle: null, phase: null });

export function useGame() {
  const current = useRef<GameSnapshot>(newGame());
  const [game, render] = useState(current.current);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [saving, setSaving] = useState<{ time: number | null; error: boolean }>({ time: null, error: false });

  function checkpoint(state = current.current) {
    void saveGame(state).then(
      (time) => setSaving({ time, error: false }),
      () => setSaving((previous) => ({ ...previous, error: true })),
    );
  }

  function publish(state: GameSnapshot, save = true) {
    current.current = state;
    render(state);
    if (save) checkpoint(state);
  }

  useEffect(() => {
    let closed = false;
    void readGame().then((restored) => {
      if (closed) return;
      if (restored) {
        publish(restored.game, false);
        setSaving({ time: restored.time, error: false });
      } else {
        checkpoint();
      }
    }).catch(() => {
      if (!closed) setSaving({ time: null, error: true });
    }).finally(() => {
      if (!closed) setReady(true);
    });
    return () => { closed = true; };
  }, []);

  useEffect(() => {
    if (!ready) return;
    function pauseAndSave() {
      if (!current.current.battle) return;
      setPlaying(false);
      checkpoint();
    }
    function onVisibility() {
      if (document.visibilityState === "hidden") pauseAndSave();
    }
    document.addEventListener("visibilitychange", onVisibility);
    const listener = Capacitor.isNativePlatform()
      ? NativeApp.addListener("appStateChange", ({ isActive }) => { if (!isActive) pauseAndSave(); })
      : null;
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (listener) void listener.then((handle) => handle.remove());
    };
  }, [ready]);

  const encounter = game.campaign.encounter;
  const phase = game.phase;
  const automated = game.automated === true;

  useEffect(() => {
    if (!playing || phase !== "active" || !encounter) return;
    const terrain = terrainFor(encounter);
    let elapsed = 0;
    let last = performance.now();
    let frame = 0;

    function run(now: number) {
      const state = current.current;
      if (!state.battle || state.campaign.encounter !== encounter) return;
      const battle = state.battle;
      const previousTick = battle.tick;
      elapsed += Math.min(250, now - last) * speed;
      last = now;
      const batchStarted = performance.now();
      if (automated) {
        for (let count = 0; count < 256 && !battle.result && performance.now() - batchStarted < 8; count++) {
          stepBattle(battle, terrain, ["attacker", "defender"]);
        }
      } else {
        while (elapsed >= BATTLE_TICK_MS && !battle.result) {
          stepBattle(battle, terrain);
          elapsed -= BATTLE_TICK_MS;
        }
      }
      if (battle.result) {
        setPlaying(false);
        publish({ campaign: applyBattle(state.campaign, battle), battle: null, phase: null });
        return;
      }
      if (battle.tick !== previousTick) publish({ ...state }, Math.floor(previousTick / 100) < Math.floor(battle.tick / 100));
      frame = requestAnimationFrame(run);
    }

    frame = requestAnimationFrame(run);
    return () => cancelAnimationFrame(frame);
  }, [automated, encounter, phase, playing, speed]);

  return {
    ...game, ready, playing, speed, saving, setSpeed,
    togglePlaying() {
      if (playing) checkpoint();
      setPlaying(!playing);
    },
    campaignChange(campaign: Campaign) {
      if (!ready || campaign === current.current.campaign) return;
      publish({ campaign, battle: null, phase: null });
    },
    openBattle(auto = false) {
      const state = current.current;
      if (!state.campaign.encounter || state.battle) return;
      publish({
        ...state, battle: createEncounterBattle(state.campaign.encounter),
        phase: auto ? "active" : "deployment", automated: auto,
      });
      setPlaying(auto);
    },
    beginBattle() {
      publish({ ...current.current, phase: "active" });
      setPlaying(true);
    },
    battleChange(change: (battle: BattleState) => boolean) {
      const state = current.current;
      if (!state.battle || state.automated || !change(state.battle)) return false;
      publish({ ...state });
      return true;
    },
    withdraw() {
      const state = current.current;
      if (!state.battle) return;
      setPlaying(false);
      publish({ campaign: applyBattle(state.campaign, state.battle, true), battle: null, phase: null });
    },
    restart() {
      setPlaying(false);
      setSpeed(1);
      publish(newGame());
    },
  };
}
