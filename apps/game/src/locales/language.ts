import { useSyncExternalStore } from "react";

export const languages = { ru: "Русский", en: "English", uk: "Українська" } as const;
export type Language = keyof typeof languages;

const storageKey = "crownmere.language";
const listeners = new Set<() => void>();

function savedLanguage(): Language {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved && Object.hasOwn(languages, saved)) return saved as Language;
  } catch { /* The preference can be used without storage. */ }
  return "ru";
}

let language = savedLanguage();
if (typeof document !== "undefined") document.documentElement.lang = language;

export const currentLanguage = () => language;

export function setLanguage(next: Language) {
  if (next === language) return;
  language = next;
  if (typeof document !== "undefined") document.documentElement.lang = language;
  try { localStorage.setItem(storageKey, language); } catch { /* Session preference still applies. */ }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useLanguage() {
  return useSyncExternalStore(subscribe, currentLanguage);
}
