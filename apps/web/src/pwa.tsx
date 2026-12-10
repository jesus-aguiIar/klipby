import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { Skeleton } from "./Skeleton";

type Prompt = Event & { prompt: () => Promise<void> };
let install: Prompt | undefined;
let registration: ServiceWorkerRegistration | undefined;
let unavailable = false;
const change = () => window.dispatchEvent(new Event("install-state"));
window.addEventListener("beforeinstallprompt", (e) => {
  if ("prompt" in e && typeof e.prompt === "function") {
    e.preventDefault();
    install = e as Prompt;
    change();
  }
});
window.addEventListener("appinstalled", () => {
  install = undefined;
  change();
});
let needsReload = false;
if ("serviceWorker" in navigator) {
  let current = navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    const next = navigator.serviceWorker.controller;
    if (current && next && current !== next) needsReload = true;
    current = next;
    change();
  });
  navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .then((reg) => {
      registration = reg;
      change();
      const watch = () => reg.installing?.addEventListener("statechange", change);
      watch();
      reg.addEventListener("updatefound", watch);
      let checked = Date.now();
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) return;
        change();
        if (Date.now() - checked < 300000 || reg.waiting || reg.installing) return;
        checked = Date.now();
        void reg.update().catch(() => {});
      });
    })
    .catch(() => {
      unavailable = true;
      change();
    });
}
export function Install() {
  const [, tick] = useState(0);
  useEffect(() => {
    const update = () => tick((n) => n + 1);
    window.addEventListener("install-state", update);
    return () => window.removeEventListener("install-state", update);
  }, []);
  const standalone =
    matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true);
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (standalone) return <span>Aplicación instalada</span>;
  if (ios)
    return (
      <details>
        <summary>Añadir a la pantalla de inicio</summary>
        <p>
          En Safari toca Compartir, elige Añadir a pantalla de inicio y confirma. Abre Klipby e inicia
          sesión con Google.
        </p>
      </details>
    );
  if (!install && /Android/i.test(navigator.userAgent))
    return (
      <details>
        <summary>Añadir a la pantalla de inicio</summary>
        <p>
          Abre el menú del navegador y busca Instalar aplicación o Añadir a pantalla de inicio. Si la
          opción está disponible, confirma y abre Klipby desde el nuevo icono.
        </p>
      </details>
    );
  if (!install)
    return <span>Abre el menú del navegador para consultar las opciones de instalación.</span>;
  return (
    <button
      onClick={async () => {
        await install?.prompt();
        install = undefined;
        change();
      }}
    >
      <Download /> Instalar
    </button>
  );
}
function activate(worker: ServiceWorker) {
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener("controllerchange", finish);
      if (needsReload) resolve();
      else reject(new Error("update"));
    };
    const timer = window.setTimeout(finish, 10000);
    navigator.serviceWorker.addEventListener("controllerchange", finish);
    worker.postMessage("KLIPBY_ACTIVATE");
  });
}

export function Update({ ready }: { ready?: () => Promise<boolean> }) {
  const [, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const check = () => refresh((n) => n + 1);
    window.addEventListener("install-state", check);
    check();
    return () => window.removeEventListener("install-state", check);
  }, []);
  const apply = async () => {
    setBusy(true);
    setError("");
    try {
      if (ready && !(await ready())) {
        setError("Termina de guardar el borrador antes de actualizar.");
        return;
      }
      const worker = registration?.waiting;
      if (worker) await activate(worker);
      if (!needsReload) throw new Error("update");
      if (ready && !(await ready())) {
        setError("Termina de guardar el borrador antes de actualizar.");
        return;
      }
      location.reload();
    } catch {
      setError("No se pudo actualizar. Cierra las pestañas de Klipby y vuelve a abrir la app.");
    } finally {
      setBusy(false);
    }
  };
  if (unavailable)
    return (
      <p role="alert" className="notice">
        Sin modo offline. Verifica el certificado, el espacio disponible y los permisos del navegador.
      </p>
    );
  if (!registration?.waiting && !needsReload && !busy && !error) return null;
  return (
    <div role="status" className="notice app-update">
      <span>{error || "Nueva versión de Klipby disponible"}</span>
      <button className="primary" disabled={busy} onClick={apply}>
        {busy ? "Actualizando…" : "Actualizar ahora"}
      </button>
    </div>
  );
}
export function Diagnostics() {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Diagnóstico y conexión</summary>
      {open && <StorageDetails />}
    </details>
  );
}
function StorageDetails() {
  const [space, set] = useState("");
  useEffect(() => {
    void (async () => {
      try {
        const estimate = await navigator.storage.estimate();
        const persisted = await navigator.storage.persisted();
        set(
          ((estimate.usage ?? 0) / 1048576).toFixed(2) +
            " MiB locales · " +
            (persisted ? "almacenamiento persistente" : "el navegador puede liberar espacio"),
        );
      } catch {
        set("El navegador no informa de su cuota.");
      }
    })();
  }, []);
  return (
    <>
      <p className="origin">{location.origin}</p>
      <dl className="diagnostics">
        {[
          ["Contexto seguro", isSecureContext],
          ["Cifrado web", Boolean(crypto?.subtle)],
          ["Base de datos local", Boolean(window.indexedDB)],
          ["Modo sin conexión", Boolean(navigator.serviceWorker?.controller)],
        ].map(([label, ok]) => (
          <div className="row" key={String(label)}>
            <dt>{label}</dt>
            <dd data-ok={ok}>{ok ? "Disponible" : "Sin confirmar"}</dd>
          </div>
        ))}
      </dl>
      {space ? <p>{space}</p> : <Skeleton label="Consultando almacenamiento" />}
    </>
  );
}
