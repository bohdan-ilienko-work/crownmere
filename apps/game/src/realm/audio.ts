import type { Settings } from "./settings";

type Tune = "map" | "land" | "water";
type Cue = "selected" | "accepted" | "invalid" | "victory" | "signal";
const scales = {
  map: [196, 293.66, 261.63, 329.63, 293.66, 220, 261.63, 293.66],
  land: [196, 196, 293.66, 261.63, 196, 220, 261.63, 293.66],
  water: [196, 261.63, 293.66, 392, 329.63, 261.63, 220, 293.66],
} satisfies Record<Tune, number[]>;

const cues = {
  selected: [180],
  accepted: [440, 523.25],
  invalid: [110, 82.4],
  victory: [261.63, 293.66, 329.63, 392, 523.25],
  signal: [493.88, 659.25],
} satisfies Record<Cue, number[]>;

let context: AudioContext | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let beat = 0;
let tune: Tune = "map";
let settings: Settings | undefined;
let active = false;
let voices = 0;
let wind: { source: AudioBufferSourceNode; gain: GainNode } | undefined;

function tone(frequency: number, when: number, time: number, amplitude: number, wave: OscillatorType) {
  if (!context || voices >= 12) return;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.frequency.value = frequency;
  oscillator.type = wave;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(amplitude, when + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + time);
  oscillator.connect(gain).connect(context.destination);
  oscillator.onended = () => { voices -= 1; oscillator.disconnect(); gain.disconnect(); };
  voices += 1;
  oscillator.start(when);
  oscillator.stop(when + time + 0.015);
}

function ambient() {
  if (!context || wind) return;
  const frameCount = context.sampleRate * 3;
  const buffer = context.createBuffer(1, frameCount, context.sampleRate);
  const channel = buffer.getChannelData(0);
  let sample = 0;
  for (let index = 0; index < frameCount; index += 1) {
    sample = (sample + (Math.random() * 2 - 1) / 10) / 1.08;
    channel[index] = sample * Math.sin(Math.PI * index / frameCount);
  }
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  filter.type = "lowpass";
  filter.frequency.value = 360;
  source.buffer = buffer;
  source.loop = true;
  gain.gain.value = 0;
  source.connect(filter).connect(gain).connect(context.destination);
  source.start();
  wind = { source, gain };
}

function playBeat() {
  if (!context || !settings?.music || !active) return;
  const index = beat++ % 8;
  const now = context.currentTime;
  const frequency = scales[tune][index];
  tone(frequency, now, tune === "map" ? 0.65 : 0.46, 0.022, "triangle");
  if (index % 2 === 0) tone(frequency * 0.5, now, 0.48, 0.017, "sine");
  if (tune !== "map" && index % 2 === 1) tone(tune === "water" ? 135 : 79, now, 0.22, 0.024, "sine");
}

export function updateAudio(next: Settings, mode: Tune, visible: boolean) {
  settings = next;
  tune = mode;
  active = visible;
  if (!context) return;
  if (!visible) {
    void context.suspend();
    return;
  }
  ambient();
  wind?.gain.gain.setTargetAtTime(next.ambience ? 0.065 : 0, context.currentTime, 0.08);
}

export function unlockAudio() {
  if (!window.AudioContext) return;
  context ??= new AudioContext();
  void context.resume().catch(() => undefined);
  if (!timer) {
    playBeat();
    timer = setInterval(playBeat, 560);
  }
  if (settings) updateAudio(settings, tune, true);
}

export function cue(name: Cue, faction = 1) {
  if (name === "invalid" && settings?.vibration && navigator.vibrate) navigator.vibrate(24);
  if (!context || !settings?.effects || !active) return;
  const start = context.currentTime;
  const wave = name === "selected" || name === "victory" ? "triangle" : "sine";
  cues[name].forEach((frequency, index) => {
    const species = name === "selected" ? 1 + (faction - 1) * 0.12 : 1;
    tone(frequency * species, start + index * 0.105, name === "selected" ? 0.11 : 0.32, 0.065, wave);
  });
}
