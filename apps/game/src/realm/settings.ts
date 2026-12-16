import { useState } from "react";

export interface Settings {
  music: boolean;
  ambience: boolean;
  effects: boolean;
  vibration: boolean;
  largeText: boolean;
  reducedMotion: boolean;
  highQuality: boolean;
}

const settingsKey = "crownmere.settings";
const defaults: Settings = {
  music: true,
  ambience: true,
  effects: true,
  vibration: true,
  largeText: false,
  reducedMotion: false,
  highQuality: false,
};

function restore(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey) ?? "null") as Partial<Settings> | null;
    return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [
      key, typeof saved?.[key as keyof Settings] === "boolean" ? saved[key as keyof Settings] : fallback,
    ])) as unknown as Settings;
  } catch {
    return defaults;
  }
}

export function useSettings() {
  const [settings, setSettings] = useState(restore);
  function toggle(key: keyof Settings) {
    setSettings((current) => {
      const next = { ...current, [key]: !current[key] };
      try {
        localStorage.setItem(settingsKey, JSON.stringify(next));
      } catch {
        // Preferences still apply for the current session.
      }
      return next;
    });
  }
  return { settings, toggle };
}
