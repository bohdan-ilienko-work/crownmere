import { useSyncExternalStore } from "react";
import metadata from "./page.json";

export const languages = metadata.languages;
export type Language = keyof typeof languages;

const storageKey = "crownmere.language";
const listeners = new Set<() => void>();

function savedLanguage(): Language {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved && Object.hasOwn(languages, saved)) return saved as Language;
  } catch { /* The preference can be used without storage. */ }
  return "en";
}

const { pageCopy } = metadata;

function syncDocumentLanguage(value: Language) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = value;
  const [title, description] = pageCopy[value];
  document.title = title;
  document.querySelector('meta[name="description"]')?.setAttribute("content", description);
}

let language = savedLanguage();
syncDocumentLanguage(language);

export const currentLanguage = () => language;

export function setLanguage(next: Language) {
  if (next === language) return;
  language = next;
  syncDocumentLanguage(next);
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
