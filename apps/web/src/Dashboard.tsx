import {
  HelpCircle,
  Layers,
  LockKeyhole,
  MonitorSmartphone,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import {
  lazy,
  Suspense,
  startTransition,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  ViewTransition,
} from "react";
import { message } from "./api";
import { type Appearance, preference, ThemeButton } from "./appearance";
import { Clips } from "./Clips";
import { configured } from "./cloudConfig";
import { t } from "./i18n";
import { LanguagePicker } from "./LanguagePicker";
import type { Installation, Local } from "./local";
import { Logo } from "./main";
import { durations } from "./model";
import { Popover } from "./Popover";
import { useProtection } from "./privacy";
import { Update } from "./pwa";
import { Help, Settings } from "./Settings";
import { Skeleton } from "./Skeleton";
import { SyncControl } from "./SyncControl";
import { Sync } from "./sync";
import { CloudUnlock, Locked } from "./VaultPanel";

const DirectDevices = lazy(async () => ({ default: (await import("./DirectDevices")).DirectDevices }));

const pages = [
  { key: "clips", title: "Clips", icon: Layers },
  { key: "devices", title: "Dispositivos", icon: MonitorSmartphone },
  { key: "settings", title: "Ajustes", icon: Settings2 },
  { key: "help", title: "Ayuda", icon: HelpCircle },
] as const;
const route = () => pages.find((p) => p.key === location.hash.slice(1)) ?? pages[0];
type Run = (action: () => Promise<unknown>) => void;
export function Dashboard({
  db,
  user,
  appearance,
  onLock,
}: {
  db: Local;
  user: Installation;
  appearance: Appearance;
  onLock: () => Promise<void>;
}) {
  const [sync] = useState(() => new Sync(db, user));
  const privacy = useProtection(sync, onLock);
  const view = useSyncExternalStore(sync.subscribe, sync.view);
  const [page, setPage] = useState(route);
  const [security, setSecurity] = useState<HTMLButtonElement | null>(null);
  const [error, setError] = useState("");
  const [compact, setCompact] = useState(() => preference("compact") === "true");
  const [shortcutsEnabled, setShortcuts] = useState(() => preference("shortcuts") !== "false");
  const [mono, setMono] = useState(() => preference("mono") === "true");
  const [duration, setDuration] = useState<number>(
    () => durations.find((d) => String(d.value) === preference("duration"))?.value ?? 86400000,
  );
  const [, tick] = useState(0);
  const now = sync.now();
  useEffect(() => sync.start(), [sync]);
  const initialPage = useRef(page);
  useEffect(() => {
    if (initialPage.current === page) return;
    initialPage.current = page;
    window.scrollTo(0, 0);
    document.querySelector<HTMLElement>(".page-title h1")?.focus({ preventScroll: true });
  }, [page]);
  useEffect(() => {
    let next = Infinity;
    for (const { clip } of view.cards) {
      if (clip.expiresAt !== null && clip.expiresAt > now) next = Math.min(next, clip.expiresAt);
    }
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(
      () => tick((n) => n + 1),
      Math.min(2147483647, Math.max(0, next - Date.now())),
    );
    return () => window.clearTimeout(timer);
  }, [view.cards, now]);
  useEffect(() => {
    const update = () => tick((n) => n + 1);
    const navigate = () => {
      const next = route();
      if (
        matchMedia("(prefers-reduced-motion: reduce)").matches ||
        document.querySelector("dialog[open]")
      )
        setPage(next);
      else startTransition(() => setPage(next));
    };

    window.addEventListener("hashchange", navigate);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.removeEventListener("hashchange", navigate);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("compact", String(compact));
      localStorage.setItem("shortcuts", String(shortcutsEnabled));
      localStorage.setItem("duration", String(duration));
      localStorage.setItem("mono", String(mono));
    } catch {
      setError(t("Las preferencias solo se conservarán mientras la pestaña esté abierta."));
    }
  }, [compact, duration, mono, shortcutsEnabled]);
  const run: Run = (fn) => {
    setError("");
    void fn()
      .then(() => sync.sync())
      .catch((e) => setError(message(e)));
  };
  const me = view.info?.devices.find((d) => d.id === user.keys.identity.id);
  if (user.needsVault && !view.migration)
    return <CloudUnlock sync={sync} rotating={user.needsVault === "rotating"} />;
  return (
    <>
      {view.migration && (
        <div className="migration-screen">
          <div className="panel section" role="status">
            <h2>
              <ShieldCheck />
              {t("Protegiendo este dispositivo")}
            </h2>
            <progress aria-label={t("Activación de la bóveda")} />
            <p>{view.migration}</p>
            <small>{t("Deja esta pestaña abierta hasta que terminemos.")}</small>
          </div>
        </div>
      )}
      {privacy.guard && user.vault && <Locked db={db} item={user.vault} onOpen={privacy.resume} />}
      <div
        hidden={privacy.guard}
        inert={privacy.guard || !!view.migration}
        className="shell"
        data-compact={compact}
        data-mono={mono}
      >
        <header className="site-header">
          <div className="topbar">
            <Logo />
            <nav aria-label={t("Principal")}>
              {pages.map((p) => (
                <a
                  key={p.key}
                  onClick={(event) => {
                    if (
                      page.key === p.key &&
                      !event.ctrlKey &&
                      !event.metaKey &&
                      !event.shiftKey &&
                      !event.altKey
                    ) {
                      event.preventDefault();
                      window.scrollTo(0, 0);
                      document.querySelector<HTMLElement>(".page-title h1")?.focus();
                    }
                  }}
                  aria-current={page.key === p.key ? "page" : undefined}
                  href={`#${p.key}`}
                >
                  <p.icon />
                  {t(p.title)}
                </a>
              ))}
            </nav>
            <div className="tools">
              {configured && <SyncControl direct={sync.direct} view={view.direct} name={me?.name} />}
              <button
                type="button"
                aria-haspopup="dialog"
                aria-label={t("Seguridad del dispositivo")}
                title={t("Seguridad del dispositivo")}
                aria-expanded={!!security}
                onClick={(e) => setSecurity(security ? null : e.currentTarget)}
              >
                <LockKeyhole />
              </button>
              {security && !privacy.guard && !view.migration && (
                <Popover
                  anchor={security}
                  close={() => setSecurity(null)}
                  title={t("Seguridad del dispositivo")}
                  className="security"
                >
                  <h2>
                    <ShieldCheck /> {user.vault ? t("Bóveda activa") : t("Seguridad")}
                  </h2>
                  <p>
                    {user.vault
                      ? t(
                          "Puedes leer tus clips. Bloquear la bóveda los oculta y pausa la sincronización en este navegador.",
                        )
                      : configured
                        ? t(
                            "Tus clips están cifrados. Con tu cuenta de Google puedes abrirlos. Activa la bóveda si quieres pedir también una contraseña de Klipby.",
                          )
                        : t("Quien abra Klipby aquí puede leer tus clips sin contraseña.")}
                  </p>
                  {user.vault && (
                    <button
                      className="primary"
                      onClick={() => {
                        setSecurity(null);
                        privacy.lock();
                      }}
                    >
                      <LockKeyhole />
                      {t("Bloquear bóveda")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setSecurity(null);
                      location.hash = "settings";
                      window.scrollTo(0, 0);
                    }}
                  >
                    {t("Ajustes de seguridad")}
                  </button>
                </Popover>
              )}
              <ThemeButton appearance={appearance} />
              <LanguagePicker />
            </div>
          </div>
        </header>
        <ViewTransition name="page-content">
          <main className="content" data-page={page.key}>
            <div className="row page-title">
              <h1 tabIndex={-1}>{page.key === "clips" ? t("Mis clips") : t(page.title)}</h1>
              <div className="page-tools">
                {page.key !== "help" && (
                  <a className="mobile-help" href="#help" aria-label={t("Ayuda")} title={t("Ayuda")}>
                    <HelpCircle />
                  </a>
                )}
              </div>
            </div>
            {view.direct?.error && (
              <p className="notice" role="alert">
                {view.direct.error}
              </p>
            )}
            {privacy.warning && (
              <p className="notice" role="alert">
                {t("No se pudo guardar el borrador. Revísalo antes de cerrar esta pestaña.")}
              </p>
            )}
            {(view.error || error) && (
              <p role="alert" className="notice">
                {error || view.error}
                <button
                  onClick={() => {
                    setError("");
                    sync.sync();
                  }}
                >
                  {t("Reintentar")}
                </button>
              </p>
            )}
            <div hidden={page.key !== "clips"}>
              <Clips
                active={page.key === "clips" && !privacy.guard && !view.migration}
                {...{ sync, view, duration, mono, now, run, shortcutsEnabled }}
              />
            </div>
            <Suspense fallback={<Skeleton label={t("Cargando dispositivos")} panels />}>
              {page.key === "devices" &&
                (configured ? (
                  <DirectDevices sync={sync} view={view.direct} me={me} />
                ) : (
                  <p>{t("Solo en este navegador.")}</p>
                ))}

              {page.key === "help" && <Help />}
              {page.key === "settings" && (
                <Settings
                  {...{
                    appearance,
                    mono,
                    setMono,
                    compact,
                    setCompact,
                    shortcutsEnabled,
                    setShortcuts,
                    duration,
                    setDuration,
                    view,
                    sync,
                  }}
                />
              )}
            </Suspense>
          </main>
        </ViewTransition>
        <footer className="privacy-caption">
          <ShieldCheck />
          {user.vault
            ? t("Bóveda activa")
            : configured
              ? t("Sincronización con Google")
              : t("Guardado en este equipo")}
        </footer>
      </div>
      {!privacy.guard && !view.migration && <Update ready={() => sync.draftReady()} />}
    </>
  );
}
