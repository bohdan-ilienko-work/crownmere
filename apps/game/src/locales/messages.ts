import { currentLanguage, type Language } from "./language";

type Message = readonly [english: string, ukrainian: string];
type Catalog = Record<string, Message>;
const sources = import.meta.glob<Catalog>("./*.json", { eager: true, import: "default" });
const { "./atlas.json": atlas, "./core.json": core, ...sections } = sources;
const messages = new Map([...Object.values(sections), atlas, core].flatMap((catalog) => Object.entries(catalog ?? {}).map(
  ([text, translations]) => [text.trim().replace(/\s+/g, " "), translations] as const,
)));
const cyrillic = /[А-Яа-яЁё]/;
const placeholder = /\{(\d+)\}/g;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const caches = { en: new Map<string, string>(), uk: new Map<string, string>() };

const templates = [...messages].flatMap(([source, translation]) => {
  const slots = [...source.matchAll(placeholder)];
  if (!slots.length) return [];
  const literal = source.replace(placeholder, "");
  if (!cyrillic.test(literal)) return [];
  return [{
    pattern: new RegExp(`^${source.split(placeholder).map((part, index) => index % 2 ? "(.*?)" : escapeRegex(part)).join("")}$`),
    slots: slots.map((slot) => Number(slot[1])), translation, weight: literal.length,
  }];
}).sort((a, b) => b.weight - a.weight);

function translateMessage(text: string, language: Exclude<Language, "ru">, allowTemplate: boolean): string {
  const index = language === "en" ? 0 : 1;
  const exact = messages.get(text);
  if (exact) return exact[index];
  if (allowTemplate) for (const { pattern, slots, translation } of templates) {
    const match = pattern.exec(text);
    if (!match) continue;
    const values = new Map(slots.map((slot, position) => [slot, match[position + 1]]));
    return translation[index].replace(placeholder, (token, input: string) => {
      const value = values.get(Number(input));
      return value === undefined ? token : translateMessage(value, language, false);
    });
  }
  // Map badges and army cards also join independent labels for a compact readout.
  if (text.startsWith("· ")) return `· ${translateMessage(text.slice(2), language, allowTemplate)}`;
  if (text.endsWith(" ·")) return `${translateMessage(text.slice(0, -2), language, allowTemplate)} ·`;
  if (text.includes(" · ")) return text.split(" · ").map((part) => translateMessage(part, language, allowTemplate)).join(" · ");
  const stem = text.replace(/[.:!?]$/, "");
  if (stem !== text) {
    const message = messages.get(stem);
    if (message) return message[index] + text.at(-1);
  }
  return text;
}

export function translate(text: string, language = currentLanguage()): string {
  if (language === "ru" || !cyrillic.test(text)) return text;
  const cache = caches[language];
  const cached = cache.get(text);
  if (cached !== undefined) return cached;
  const trimmed = text.trim();
  const normalized = trimmed.replace(/\s+/g, " ");
  const localized = translateMessage(normalized, language, true);
  const result = localized === normalized ? text : text.replace(trimmed, () => localized);
  if (cache.size >= 3000) cache.clear();
  cache.set(text, result);
  return result;
}
