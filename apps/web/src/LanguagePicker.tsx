import { Globe2 } from "lucide-react";
import { useState } from "react";
import { chooseLanguage, type LanguageChoice, languageNames, languageState, t } from "./i18n";
import { Select } from "./Select";

export function LanguagePicker() {
  const { choice, language } = languageState();
  const [failed, setFailed] = useState(false);
  return (
    <div className="language-picker">
      <Select<LanguageChoice>
        label={t("Idioma")}
        icon={Globe2}
        align="end"
        value={choice}
        displayValue={language.toUpperCase()}
        description={languageNames[language]}
        options={[
          { value: "auto", label: t("Idioma del navegador") },
          ...Object.entries(languageNames).map(([lang, label]) => ({
            value: lang as LanguageChoice,
            label,
            lang,
          })),
        ]}
        onChange={async (next) => {
          setFailed(false);
          try {
            await chooseLanguage(next);
          } catch {
            setFailed(true);
          }
        }}
      />
      {failed && <p role="alert">{t("No se pudo cargar el idioma. Vuelve a intentarlo.")}</p>}
    </div>
  );
}
