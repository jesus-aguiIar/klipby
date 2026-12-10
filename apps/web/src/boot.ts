import { languagePreference, resolveLanguage, startLanguage } from "./i18n";

const initial = resolveLanguage(
  languagePreference(),
  navigator.languages?.length ? navigator.languages : [navigator.language],
);
document.documentElement.lang = initial.locale;
const loading = {
  en: "Opening Klipby",
  es: "Abriendo Klipby",
  fr: "Ouverture de Klipby",
  pt: "Abrindo o Klipby",
  de: "Klipby wird geöffnet",
};
document.querySelector(".launch")?.setAttribute("aria-label", loading[initial.language]);
void Promise.all([startLanguage(), import("./main")]).then(([, app]) => app.mount());
