import type english from "./locales/en.json";

export const languageNames = {
  en: "English",
  es: "Español",
  fr: "Français",
  pt: "Português",
  de: "Deutsch",
} as const;
export type Language = keyof typeof languageNames;
export type LanguageChoice = Language | "auto";
export type Message = keyof typeof english;
type Catalog = Record<Message, string>;
const catalogs = {
  en: () => import("./locales/en.json"),
  fr: () => import("./locales/fr.json"),
  pt: () => import("./locales/pt.json"),
  de: () => import("./locales/de.json"),
} satisfies Record<Exclude<Language, "es">, () => Promise<{ default: Catalog }>>;
const preferenceKey = "klipby.language";
const supported = (value: string): value is Language => Object.hasOwn(languageNames, value);

export function resolveLanguage(choice: LanguageChoice, languages: readonly string[]) {
  for (const tag of languages) {
    try {
      const locale = new Intl.Locale(tag);
      if (supported(locale.language) && (choice === "auto" || choice === locale.language))
        return { language: locale.language, locale: locale.toString() };
    } catch {
      // Some embedded browsers return an empty or malformed language tag.
    }
  }
  const language = choice === "auto" ? "en" : choice;
  return { language, locale: language };
}

let state: { choice: LanguageChoice; language: Language; locale: string } = {
  choice: "auto",
  language: "es",
  locale: "es",
};
let catalog: Catalog | undefined;
let request = 0;
const listeners = new Set<() => void>();
export const languageState = () => state;
export const subscribeLanguage = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function languagePreference(): LanguageChoice {
  try {
    const value = localStorage.getItem(preferenceKey);
    if (value && supported(value)) return value;
  } catch {
    // This browser can still switch languages for this session.
  }
  return "auto";
}
async function apply(choice: LanguageChoice, persist = false) {
  const ticket = ++request;
  const next = resolveLanguage(
    choice,
    navigator.languages?.length ? navigator.languages : [navigator.language],
  );
  const messages = next.language === "es" ? undefined : (await catalogs[next.language]()).default;
  if (ticket !== request) return;
  if (persist) {
    try {
      if (choice === "auto") localStorage.removeItem(preferenceKey);
      else localStorage.setItem(preferenceKey, choice);
    } catch {
      /* Keep the in-memory preference. */
    }
  }
  catalog = messages;
  state = { choice, ...next };
  document.documentElement.lang = next.locale;
  for (const listener of listeners) listener();
}
export const chooseLanguage = (choice: LanguageChoice) => apply(choice, true);
export async function startLanguage() {
  const refresh = () => void apply(state.choice).catch(() => {});
  window.addEventListener("languagechange", refresh);
  window.addEventListener("storage", (event) => {
    if (event.key === preferenceKey || event.key === null)
      void apply(languagePreference()).catch(() => {});
  });
  try {
    await apply(languagePreference());
  } catch {
    // Spanish is included in the application shell even if a catalog cannot be loaded.
    await apply("es");
  }
}
export function t(key: Message, values?: Record<string, string | number>) {
  const template = catalog?.[key] ?? key;
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (token, name: string) => {
    const value = values[name];
    return typeof value === "number" ? number(value) : (value ?? token);
  });
}
export const number = (value: number, options?: Intl.NumberFormatOptions) =>
  value.toLocaleString(state.locale, options);
export const plural = (count: number, one: Message, other: Message) =>
  t(new Intl.PluralRules(state.locale).select(count) === "one" ? one : other, { count });
