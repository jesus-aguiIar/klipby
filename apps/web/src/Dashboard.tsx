import {
  HelpCircle,
  Layers,
  LockKeyhole,
  MonitorSmartphone,
  RefreshCw,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { message } from "./api";
import { type Appearance, preference, ThemeButton } from "./appearance";
import { Clips } from "./Clips";
import type { Installation, Local } from "./local";
import { Logo } from "./main";
import { durations } from "./model";
import { Popover } from "./Popover";
import { useProtection } from "./privacy";

import { Sync } from "./sync";
import { Locked } from "./VaultPanel";

const Devices = lazy(async () => ({ default: (await import("./Devices")).Devices }));
const Settings = lazy(async () => ({ default: (await import("./Settings")).Settings }));
const Help = lazy(async () => ({ default: (await import("./Settings")).Help }));
const pages = [
  { key: "clips", title: "Clips", icon: Layers },
  { key: "devices", title: "Dispositivos", icon: MonitorSmartphone },
  { key: "settings", title: "Ajustes", icon: Settings2 },
  { key: "help", title: "Ayuda", icon: HelpCircle },
];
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
  const [duration, setDuration] = useState(
    () => durations.find((d) => String(d.value) === preference("duration"))?.value ?? 86400000,
  );
  const [, tick] = useState(0);
  const now = sync.now();
  useEffect(() => sync.start(), [sync]);
  useEffect(() => {
    const update = () => tick((n) => n + 1);
    const navigate = () => {
      setPage(route());
      window.scrollTo(0, 0);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(".page-title h1")?.focus());
    };
    const timer = setInterval(update, 1000);
    window.addEventListener("hashchange", navigate);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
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
      setError("Las preferencias solo se conservarán mientras la pestaña esté abierta.");
    }
  }, [compact, duration, mono, shortcutsEnabled]);
  const run: Run = (fn) => {
    setError("");
    void fn()
      .then(() => sync.sync())
      .catch((e) => setError(message(e)));
  };
  const me = view.info?.devices.find((d) => d.id === user.keys.identity.id);
  const online = view.online;
  return (
    <>
      {view.migration && (
        <div className="migration-screen">
          <div className="panel section" role="status">
            <h2>
              <ShieldCheck />
              Protegiendo este dispositivo
            </h2>
            <progress aria-label="Activación de la bóveda" />
            <p>{view.migration}</p>
            <small>
              Mantén abierta esta pestaña hasta terminar. El historial original se conserva mientras
              verificamos las copias.
            </small>
          </div>
        </div>
      )}
      {privacy.guard && user.vault && (
        <Locked db={db} item={user.vault} pending={false} onOpen={privacy.resume} />
      )}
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
            <nav aria-label="Principal">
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
                  {p.title}
                  {p.key === "devices" && view.info?.requests.some((r) => r.until > now) && (
                    <span role="img" aria-label="Solicitud pendiente">
                      •
                    </span>
                  )}
                </a>
              ))}
            </nav>
            <div className="tools">
              <button
                className="connection"
                data-online={online}
                data-busy={view.busy}
                title="Sincronizar ahora"
                onClick={sync.sync}
                aria-label="Sincronizar ahora"
                aria-describedby="status"
              >
                <span id="status">
                  {online
                    ? me?.missing
                      ? "Preparando historial"
                      : view.busy
                        ? "Sincronizando"
                        : "Conectado"
                    : "Sin conexión"}
                </span>
                <RefreshCw />
              </button>
              <button
                type="button"
                aria-haspopup="dialog"
                aria-label="Seguridad del dispositivo"
                title="Seguridad del dispositivo"
                aria-expanded={!!security}
                onClick={(e) => setSecurity(security ? null : e.currentTarget)}
              >
                <LockKeyhole />
              </button>
              {security && !privacy.guard && !view.migration && (
                <Popover
                  anchor={security}
                  close={() => setSecurity(null)}
                  title="Seguridad del dispositivo"
                  className="security"
                >
                  <h2>
                    <ShieldCheck /> Cifrado de extremo a extremo
                  </h2>
                  <p>
                    {user.vault
                      ? "La bóveda está abierta en este dispositivo."
                      : "La bóveda está desactivada. Este perfil puede abrir tus clips sin pedirte una frase."}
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
                      Bloquear bóveda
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
                    Ajustes de seguridad
                  </button>
                </Popover>
              )}
              <ThemeButton appearance={appearance} />
            </div>
          </div>
        </header>
        <main className="content" data-page={page.key}>
          <div className="row page-title">
            <h1 tabIndex={-1}>{page.key === "clips" ? "Mis clips" : page.title}</h1>
            <div className="page-tools">
              <small className="account" title={me?.name}>
                <MonitorSmartphone />
                <span>{me?.name ?? "Este dispositivo"}</span>
              </small>
              {page.key !== "help" && (
                <a className="mobile-help" href="#help" aria-label="Ayuda" title="Ayuda">
                  <HelpCircle />
                </a>
              )}
            </div>
          </div>
          {privacy.warning && (
            <p className="notice" role="alert">
              Conservamos la edición en esta pestaña porque no se pudo confirmar el guardado. Revisa el
              borrador antes de cerrar.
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
                Reintentar
              </button>
            </p>
          )}
          {Math.abs(view.offset) > 60000 && (
            <p className="notice">
              El reloj de este dispositivo difiere del servidor. Se usa la hora estimada del servidor.
            </p>
          )}
          {view.notice && (
            <p role="status" className="notice">
              {view.notice}
              <button onClick={sync.dismiss}>Entendido</button>
            </p>
          )}
          <div hidden={page.key !== "clips"}>
            <Clips
              active={page.key === "clips" && !privacy.guard && !view.migration}
              {...{ sync, view, duration, mono, now, run, shortcutsEnabled }}
            />
          </div>
          <Suspense fallback={<p role="status">Abriendo sección…</p>}>
            {page.key === "devices" &&
              (view.info ? (
                <Devices
                  keys={user.keys}
                  api={sync.api}
                  info={view.info}
                  {...{ now, online, run, db }}
                />
              ) : (
                <p>Esperando el directorio del servidor…</p>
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
                  me,
                  run,
                  view,
                  sync,
                  db,
                }}
              />
            )}
          </Suspense>
        </main>
        <footer className="privacy-caption">
          <ShieldCheck />
          Cifrado de extremo a extremo
        </footer>
      </div>
    </>
  );
}
