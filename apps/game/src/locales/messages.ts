import { currentLanguage, type Language } from "./language";
import contextLabels from "./context-labels.json";
import counts from "./counts.json";
import legacyCatalog from "./legacy-ru.json";

type Translation = readonly [russian: string, ukrainian: string];
type LegacyTranslation = readonly [english: string, ukrainian: string];
type Catalog = Record<string, Translation>;
const sources = import.meta.glob<Catalog>(["./*.json", "!./legacy-ru.json", "!./content-training.json", "!./page.json",
  "!./counts.json", "!./context-labels.json"], {
  eager: true, import: "default",
});
const { "./atlas.json": atlas, "./core.json": core, "./catalog-additions.json": additions, ...sections } = sources;
const normalize = (text: string) => text.trim().replace(/\s+/gu, " ");
// Keep the template order stable when patterns have the same weight.
const orderedCatalogs = { ...sections, "./atlas.json": atlas, "./core.json": core, "./catalog-additions.json": additions };
const messages = new Map<string, Translation>();
for (const [file, catalog] of Object.entries(orderedCatalogs)) {
  for (const [source, translation] of Object.entries(catalog ?? {})) {
    const key = normalize(source);
    if (import.meta.env.DEV) {
      const previous = messages.get(key);
      if (previous && (previous[0] !== translation[0] || previous[1] !== translation[1])) {
        throw new Error(`Conflicting translations for "${key}" in ${file}.`);
      }
    }
    messages.set(key, translation);
  }
}
const legacy = new Map<string, LegacyTranslation>(Object.entries(legacyCatalog).map(([source, translation]) =>
  [normalize(source), [translation[0], translation[1]]]));
const cyrillic = /\p{Script=Cyrillic}/u;
const placeholder = /\{(\d+)\}/g;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pluralRules = { ru: new Intl.PluralRules("ru"), uk: new Intl.PluralRules("uk") };
const numberedLabel = /^(-?\d+) (round|turn|payment)s?$/;
const caches: Record<Language, Map<string, string>> = { ru: new Map(), en: new Map(), uk: new Map() };

function messageTemplates<T>(catalog: ReadonlyMap<string, T>) {
  return [...catalog].flatMap(([source, value]) => {
    const slots = [...source.matchAll(placeholder)];
    const literal = source.replace(placeholder, "");
    if (!slots.length || !/\p{L}/u.test(literal)) return [];
    return [{
      pattern: new RegExp(`^${source.split(placeholder).map((part, index) => index % 2 ? "(.*?)" : escapeRegex(part)).join("")}$`),
      slots: slots.map((slot) => Number(slot[1])), value, weight: literal.length,
      anchor: source.split(placeholder).filter((_, index) => index % 2 === 0)
        .reduce((longest, fragment) => fragment.length > longest.length ? fragment : longest, ""),
    }];
  }).sort((a, b) => b.weight - a.weight);
}

const templates = messageTemplates(messages);
const legacyTemplates = messageTemplates(legacy);

function resolve<T>(text: string, entries: ReturnType<typeof messageTemplates<T>>, render: (value: T) => string, language: Language) {
  for (const { pattern, slots, value, anchor } of entries) {
    if (!text.includes(anchor)) continue;
    const match = pattern.exec(text);
    if (!match) continue;
    const values = new Map(slots.map((slot, position) => [slot, match[position + 1]]));
    return render(value).replace(placeholder, (token, input: string) => {
      const matchValue = values.get(Number(input));
      return matchValue === undefined ? token : translateMessage(matchValue, language);
    });
  }
}

function lookup(text: string, language: Language): string | undefined {
  if (language !== "en") {
    const index = language === "ru" ? 0 : 1;
    const message = messages.get(text);
    if (message) return message[index];
  }
  if (cyrillic.test(text)) {
    const index = language === "en" ? 0 : 1;
    const old = legacy.get(text);
    if (old) return language === "ru" ? text : old[index];
    const oldTemplate = resolve(text, legacyTemplates, (value) => value[index], language);
    if (oldTemplate !== undefined) return language === "ru" ? text : oldTemplate;
  }
  if (language !== "en") return resolve(text, templates, (value) => value[language === "ru" ? 0 : 1], language);
}

function translateMessage(text: string, language: Language): string {
  const count = language !== "en" && numberedLabel.exec(text);
  if (count) {
    const [value, unit] = [count[1], count[2] as keyof typeof counts];
    const category = pluralRules[language].select(Number(value));
    const forms = counts[unit][language];
    return `${value} ${category === "one" ? forms.one : category === "few" ? forms.few : forms.other}`;
  }
  const match = lookup(text, language);
  if (match !== undefined) return match;

  // Map badges and army cards also join independent labels for a compact readout.
  if (text.startsWith("· ")) return `· ${translateMessage(text.slice(2), language)}`;
  if (text.endsWith(" ·")) return `${translateMessage(text.slice(0, -2), language)} ·`;
  if (text.includes(" · ")) return text.split(" · ").map((part) => translateMessage(part, language)).join(" · ");
  const stem = text.replace(/[.:!?]$/, "");
  if (stem !== text) {
    const message = lookup(stem, language);
    if (message !== undefined) return message + text.at(-1);
  }
  const numbered = /^(.*?)( \d+)$/.exec(text);
  if (numbered) {
    const name = lookup(numbered[1], language);
    if (name !== undefined) return name + numbered[2];
  }
  return text;
}

export function translate(text: string, language = currentLanguage()): string {
  if (language === "en" && !cyrillic.test(text)) return text;
  if (!/\p{L}/u.test(text)) return text;
  const cache = caches[language];
  const cached = cache.get(text);
  if (cached !== undefined) return cached;
  const trimmed = text.trim();
  const normalized = normalize(trimmed);
  const localized = translateMessage(normalized, language);
  const result = localized === normalized ? text : text.replace(trimmed, () => localized);
  if (cache.size >= 3000) cache.clear();
  cache.set(text, result);
  return result;
}

export function translateContext(key: keyof typeof contextLabels, language = currentLanguage()): string {
  return contextLabels[key][language];
}
