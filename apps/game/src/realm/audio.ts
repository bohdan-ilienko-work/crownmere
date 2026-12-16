import type { Settings } from "./settings";

type Tune = "map" | "land" | "water";
type Cue = "selected" | "accepted" | "invalid" | "victory" | "signal" | "blockade" | "beacon";
type Track = "music" | "effects";

const melody = [196, 293.66, 261.63, 329.63, 293.66, 220, 261.63, 293.66];
const victory = [261.63, 293.66, 329.63, 392, 523.25];
const cues = {
  accepted: [440, 523.25], invalid: [110, 82.4], victory,
  signal: [493.88, 659.25], blockade: [459, 345],
};
const voices = [
  { wave: "triangle", pitches: [135, 160, 148], response: 1.17 },
  { wave: "sine", pitches: [288, 246, 275], response: 0.62 },
  { wave: "triangle", pitches: [160, 177, 154], response: 0.87 },
  { wave: "sine", pitches: [423, 401, 453], response: 1.36 },
  { wave: "sine", pitches: [331, 369, 349], response: 1.42 },
  { wave: "triangle", pitches: [225, 251, 238], response: 1.30 },
] as const;

interface Note {
  source: OscillatorNode;
  gain: GainNode;
  track: Track;
}

let context: AudioContext | undefined;
let mixer: Record<Track, GainNode> | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let beat = 0;
let tune: Tune = "map";
let settings: Settings | undefined;
let visible = false;
let touchedWhileVisible = false;
let wind: { source: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode } | undefined;
let windBuffer: AudioBuffer | undefined;
const notes = new Set<Note>();
const lastSelection = new Map<string, number>();
const voiceVariants = [0, 0, 0, 0, 0, 0];

function tone(track: Track, frequency: number, when: number, duration: number, amplitude: number, wave: OscillatorType) {
  if (!context || !mixer || notes.size >= (track === "music" ? 10 : 12)) return;
  const source = context.createOscillator();
  const gain = context.createGain();
  source.frequency.value = frequency;
  source.type = wave;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(amplitude, when + 0.011);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  source.connect(gain).connect(mixer[track]);
  const note: Note = { source, gain, track };
  source.onended = () => { notes.delete(note); source.disconnect(); gain.disconnect(); };
  notes.add(note);
  source.start(when);
  source.stop(when + duration + 0.012);
}

function silence(track?: Track) {
  for (const note of notes) {
    if (track && note.track !== track) continue;
    note.source.onended = null;
    note.source.disconnect();
    note.gain.disconnect();
    note.source.stop();
    notes.delete(note);
  }
}

function stopMusic() {
  if (timer !== undefined) clearInterval(timer);
  timer = undefined;
  silence("music");
}

function stopWind() {
  if (!wind) return;
  wind.source.stop();
  wind.source.disconnect();
  wind.filter.disconnect();
  wind.gain.disconnect();
  wind = undefined;
}

function ambient() {
  if (!context || wind) return;
  if (!windBuffer) {
    const frameCount = context.sampleRate * 5;
    windBuffer = context.createBuffer(1, frameCount, context.sampleRate);
    const channel = windBuffer.getChannelData(0);
    let sample = 0;
    for (let index = 0; index < frameCount; index += 1) {
      sample = (sample + (Math.random() * 2 - 1) / 10) / 1.08;
      const phase = 2 * Math.PI * index / frameCount;
      const swell = (0.50 + Math.sin(phase * 2 - 0.8) * 0.24) * (0.5 - Math.cos(phase) * 0.5);
      channel[index] = sample * swell;
    }
  }
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  filter.type = "lowpass";
  filter.frequency.value = tune === "water" ? 445 : 315;
  source.buffer = windBuffer;
  source.loop = true;
  gain.gain.value = 0;
  source.connect(filter).connect(gain).connect(context.destination);
  source.start();
  gain.gain.setTargetAtTime(0.09, context.currentTime, 0.12);
  wind = { source, filter, gain };
}

function playBeat() {
  if (context?.state !== "running" || !settings?.music || !visible) return;
  const index = beat++ % melody.length;
  const now = context.currentTime;
  const frequency = melody[index];
  tone("music", frequency, now, tune === "map" ? 0.65 : 0.46, 0.022, "triangle");
  if (index % 2 === 0) tone("music", frequency * 0.5, now, 0.48, 0.014, "sine");
  if (tune !== "map" && index % 2 === 1) tone("music", tune === "water" ? 135 : 79, now, 0.22, 0.020, "sine");
}

function soundEnabled() {
  return !!settings && (settings.music || settings.ambience || settings.effects);
}

function synchronize() {
  if (!context || !settings) return;
  if (!visible || document.hidden || !touchedWhileVisible || !soundEnabled()) {
    stopMusic();
    stopWind();
    silence();
    if (context.state === "running") void context.suspend().catch(() => undefined);
    return;
  }
  if (context.state !== "running") return;
  if (!settings.effects) silence("effects");
  if (!settings.music) stopMusic();
  else if (timer === undefined) {
    playBeat();
    timer = setInterval(playBeat, 560);
  }
  if (!settings.ambience) stopWind();
  else {
    ambient();
    wind?.filter.frequency.setTargetAtTime(tune === "water" ? 445 : 315, context.currentTime, 0.7);
  }
}

export function updateAudio(next: Settings, mode: Tune, active: boolean) {
  settings = next;
  tune = mode;
  visible = active;
  if (!active) touchedWhileVisible = false;
  synchronize();
}

export function unlockAudio() {
  if (!visible || document.hidden || !soundEnabled() || !window.AudioContext) return;
  touchedWhileVisible = true;
  if (!context || context.state === "closed") {
    context = new window.AudioContext();
    const music = context.createGain();
    const effects = context.createGain();
    music.connect(context.destination);
    effects.connect(context.destination);
    mixer = { music, effects };
  }
  if (context.state === "running") synchronize();
  else void context.resume().then(synchronize).catch(() => undefined);
}

export function cue(name: Cue, faction = 1, subject?: string) {
  if (!visible || document.hidden) return;
  if (name === "invalid" && settings?.vibration && navigator.vibrate) navigator.vibrate(24);
  if (!touchedWhileVisible || context?.state !== "running" || !settings?.effects) return;
  const start = context.currentTime;
  if (name === "selected") {
    const now = performance.now();
    if (subject && now - (lastSelection.get(subject) ?? -Infinity) < 2000) return;
    if (subject) {
      lastSelection.delete(subject);
      lastSelection.set(subject, now);
      if (lastSelection.size > 64) lastSelection.delete(lastSelection.keys().next().value!);
    }
    const index = Math.max(0, Math.min(5, faction - 1));
    const voice = voices[index];
    const frequency = voice.pitches[voiceVariants[index]++ % voice.pitches.length];
    tone("effects", 158, start, 0.075, 0.055, "triangle");
    tone("effects", frequency, start + 0.069, 0.10, 0.044, voice.wave);
    tone("effects", frequency * voice.response, start + 0.132, 0.12, 0.032, voice.wave);
    return;
  }
  const pitches = name === "beacon" ? [victory[Math.max(0, Math.min(4, (Number(subject) || 1) - 1))]] : cues[name];
  for (const [index, frequency] of pitches.entries()) {
    tone("effects", frequency, start + index * 0.105, name === "blockade" || name === "invalid" ? 0.14 : 0.32,
      0.065, name === "victory" || name === "beacon" ? "triangle" : "sine");
  }
}
