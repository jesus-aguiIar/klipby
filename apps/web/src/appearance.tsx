import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "./i18n";

export function preference(name: string) {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}
export function useAppearance() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "system");
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [temporary, setTemporary] = useState(false);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const change = () => setDark(media.matches);
    const receive = (e: StorageEvent) => {
      if (e.key === "theme") setTheme(e.newValue ?? "system");
    };
    media.addEventListener("change", change);
    window.addEventListener("storage", receive);
    return () => {
      media.removeEventListener("change", change);
      window.removeEventListener("storage", receive);
    };
  }, []);
  const night = theme === "dark" || (theme === "system" && dark);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", night ? "#121617" : "#fcfdfd");
  }, [theme, night]);
  const choose = (value: string) => {
    setTheme(value);
    try {
      localStorage.setItem("theme", value);
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  };
  return { theme, night, choose, temporary };
}
export type Appearance = ReturnType<typeof useAppearance>;
export function ThemeButton({ appearance }: { appearance: Appearance }) {
  const { night, choose } = appearance;
  const label = night ? t("Activar modo claro") : t("Activar modo oscuro");
  return (
    <button
      type="button"
      className="theme-button"
      aria-label={label}
      title={label}
      onClick={() => choose(night ? "light" : "dark")}
    >
      {night ? <Sun /> : <Moon />}
    </button>
  );
}
