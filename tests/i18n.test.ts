import { describe, expect, it } from "vitest";
import { resolveLanguage } from "../apps/web/src/i18n";
import de from "../apps/web/src/locales/de.json";
import en from "../apps/web/src/locales/en.json";
import fr from "../apps/web/src/locales/fr.json";
import pt from "../apps/web/src/locales/pt.json";

describe("language preferences", () => {
  it("honors the first supported region, skips invalid tags and falls back to English", () => {
    expect(resolveLanguage("auto", ["xx@", "ja", "pt-BR", "fr"])).toEqual({
      language: "pt",
      locale: "pt-BR",
    });
    expect(resolveLanguage("auto", ["ja"])).toEqual({ language: "en", locale: "en" });
    expect(resolveLanguage("de", ["en-US", "de-CH"])).toEqual({ language: "de", locale: "de-CH" });
    expect(resolveLanguage("fr", ["en-US"])).toEqual({ language: "fr", locale: "fr" });
  });
  it("translates every message and preserves its substitution fields", () => {
    const fields = (text: string) => text.match(/\{\w+\}/g)?.sort() ?? [];
    for (const catalog of [en, fr, de, pt]) {
      expect(Object.keys(catalog).sort()).toEqual(Object.keys(en).sort());
      for (const [key, value] of Object.entries(catalog)) {
        expect(value.trim()).not.toBe("");
        expect(fields(value), key).toEqual(fields(key));
      }
    }
  });
});
