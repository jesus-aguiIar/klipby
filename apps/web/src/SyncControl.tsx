import { Check, CloudOff, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { Direct, DirectView } from "./direct";
import { t } from "./i18n";
import { PageLink } from "./navigation";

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
    ? t("Revisar")
    : other
      ? t("Otra pestaña")
      : disconnected
        ? t("Sin conexión")
        : busy
          ? t("Sincronizando")
          : t("Al día");
  const shortLabel = error
    ? t("Revisar")
    : other
      ? t("En otra")
      : disconnected
        ? t("Sin red")
        : busy
          ? t("En curso")
          : t("Al día");
  const title =
    view?.error ??
    (other
      ? t("Otra pestaña sincroniza tus clips")
      : disconnected
        ? t("Sin conexión. Reintentar sincronización")
        : busy
          ? t("Sincronizando clips")
          : t("Sincronizar ahora"));
  const Icon = error ? TriangleAlert : disconnected ? CloudOff : !busy && done ? Check : RefreshCw;
  return (
    <div
      className="sync-control"
      data-state={error ? "error" : disconnected ? "offline" : busy ? "busy" : other ? "other" : "ready"}
    >
      <PageLink
        page="devices"
        className="sync-info"
        title={name}
        aria-label={t("Ver dispositivos · {name}", { name: name ?? t("Este equipo") })}
      >
        <strong>{name ?? t("Este equipo")}</strong>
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
      </PageLink>
      <button
        type="button"
        className="sync-refresh"
        aria-label={t("Sincronizar")}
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
