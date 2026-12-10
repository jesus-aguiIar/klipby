import { Check, CloudOff, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { Direct, DirectView } from "./direct";

export function SyncControl({
  direct,
  view,
  name,
}: {
  direct: Direct;
  view?: DirectView;
  name?: string;
}) {
  const [manual, setManual] = useState(false);
  const [done, setDone] = useState(false);
  const [offline, setOffline] = useState(false);
  const status = view?.status ?? "starting";
  useEffect(() => {
    if (status !== "offline") {
      setOffline(false);
      return;
    }
    // A cached snapshot can arrive before the first server response.
    const timer = window.setTimeout(() => setOffline(true), navigator.onLine ? 1600 : 0);
    return () => window.clearTimeout(timer);
  }, [status]);
  useEffect(() => {
    if (!manual) return;
    const timer = window.setTimeout(() => setManual(false), 650);
    return () => window.clearTimeout(timer);
  }, [manual]);
  useEffect(() => {
    if (!done || manual || status !== "online") return;
    const timer = window.setTimeout(() => setDone(false), 1500);
    return () => window.clearTimeout(timer);
  }, [done, manual, status]);
  const other = view?.leader === false;
  const error = status === "error" || !!view?.error;
  const disconnected = status === "offline" && offline;
  const busy = !other && !error && !disconnected && (manual || status !== "online");
  const label = error
    ? "Revisar"
    : other
      ? "Otra pestaña"
      : disconnected
        ? "Sin conexión"
        : busy
          ? "Sincronizando"
          : "Al día";
  const shortLabel = error
    ? "Revisar"
    : other
      ? "En otra"
      : disconnected
        ? "Sin red"
        : busy
          ? "En curso"
          : "Al día";
  const title =
    view?.error ??
    (other
      ? "Otra pestaña sincroniza tus clips"
      : disconnected
        ? "Sin conexión. Reintentar sincronización"
        : busy
          ? "Sincronizando clips"
          : "Sincronizar ahora");
  const Icon = error ? TriangleAlert : disconnected ? CloudOff : !busy && done ? Check : RefreshCw;
  return (
    <div
      className="sync-control"
      data-state={error ? "error" : disconnected ? "offline" : busy ? "busy" : other ? "other" : "ready"}
    >
      <a
        href="#devices"
        className="sync-info"
        title={name}
        aria-label={`Ver dispositivos · ${name ?? "Este equipo"}`}
      >
        <strong>{name ?? "Este equipo"}</strong>
        <span role="status" aria-live="polite">
          {shortLabel === label ? (
            label
          ) : (
            <>
              <b className="full-status">{label}</b>
              <b className="short-status">{shortLabel}</b>
            </>
          )}
        </span>
      </a>
      <button
        type="button"
        className="sync-refresh"
        aria-label="Sincronizar"
        title={title}
        aria-busy={busy}
        disabled={!view?.leader || busy}
        onClick={() => {
          setManual(true);
          setDone(true);
          void direct.retry();
        }}
      >
        <Icon />
      </button>
    </div>
  );
}
