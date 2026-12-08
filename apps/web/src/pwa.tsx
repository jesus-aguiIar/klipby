import { Download } from "lucide-react";
import { useEffect, useState } from "react";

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
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("/sw.js")
    .then((reg) => {
      registration = reg;
      change();
      reg.addEventListener("updatefound", () => reg.installing?.addEventListener("statechange", change));
    })
    .catch(() => {
      unavailable = true;
      change();
    });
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
          En Safari toca Compartir, elige Añadir a pantalla de inicio y confirma. Abre el icono y vincula
          ahí si te lo solicita.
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
export function Update() {
  const [waiting, set] = useState(registration?.waiting);
  const [, refresh] = useState(0);
  useEffect(() => {
    const check = () => {
      set(registration?.waiting);
      refresh((n) => n + 1);
    };
    window.addEventListener("install-state", check);
    check();
    return () => window.removeEventListener("install-state", check);
  }, []);
  if (unavailable)
    return (
      <p role="alert" className="notice">
        Sin modo offline. Verifica el certificado, el espacio disponible y los permisos del navegador.
      </p>
    );
  if (!waiting) return null;
  return (
    <p role="status" className="notice">
      Hay una actualización. Termina de editar y cierra todas las pestañas de Klipby para aplicarla al
      volver.
    </p>
  );
}
export function Diagnostics() {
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
    <details>
      <summary>Diagnóstico y conexión</summary>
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
      <p>{space}</p>
      <p>
        Si el servidor no responde, comprueba la dirección, el certificado y el permiso de red local. Usa
        la misma Wi-Fi privada.
      </p>
    </details>
  );
}
