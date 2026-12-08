import {
  ClipboardList,
  HelpCircle,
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
import { Devices } from "./Devices";
import type { Installation, Local } from "./local";
import { Logo } from "./main";
import { durations } from "./model";
import { useProtection } from "./privacy";

import { Sync } from "./sync";
import { Locked } from "./VaultPanel";

const Settings = lazy(async () => ({ default: (await import("./Settings")).Settings }));
const Help = lazy(async () => ({ default: (await import("./Settings")).Help }));
const pages = [
  { key: "clips", title: "Clips", icon: ClipboardList },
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
      requestAnimationFrame(() => document.querySelector("h1")?.focus());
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
        <aside>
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
                    document.querySelector("h1")?.focus();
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
          <div className="rail-end">
            <small className="private">
              <ShieldCheck />
              Cifrado de extremo a extremo
            </small>
            <div className="account">
              <MonitorSmartphone />
              <div>
                {me?.name ?? "Klipby"}
                <small>Este dispositivo</small>
              </div>
            </div>
          </div>
        </aside>
        <main className="content" data-page={page.key}>
          <header className="row">
            <div className="page-title">
              <img className="mobile-logo" src="/icon-192.png" alt="" width="29" height="29" />
              <h1 tabIndex={-1}>{page.title}</h1>
            </div>
            <div className="cluster">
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
              {user.vault && (
                <button title="Bloquear bóveda" aria-label="Bloquear bóveda" onClick={privacy.lock}>
                  <LockKeyhole />
                </button>
              )}
              <ThemeButton appearance={appearance} />
            </div>
          </header>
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
            <p className="notice">El reloj difiere del PC. Se usa la hora estimada del servidor.</p>
          )}
          {view.notice && (
            <p role="status" className="notice">
              {view.notice}
              <button onClick={sync.dismiss}>Entendido</button>
            </p>
          )}
          <div hidden={page.key !== "clips"}>
            <Clips {...{ sync, view, duration, mono, now, run, shortcutsEnabled }} />
          </div>
          {page.key === "devices" &&
            (view.info ? (
              <Devices keys={user.keys} api={sync.api} info={view.info} {...{ now, online, run, db }} />
            ) : (
              <p>Esperando el directorio del servidor…</p>
            ))}

          <Suspense fallback={<p role="status">Abriendo sección…</p>}>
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
      </div>
    </>
  );
}
