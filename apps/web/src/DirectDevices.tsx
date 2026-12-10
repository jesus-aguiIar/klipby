import type { Device } from "@klipby/protocol";
import { Laptop, LogOut, MonitorSmartphone, Smartphone, UserRound } from "lucide-react";
import { useState } from "react";
import { DeviceName } from "./Devices";
import type { DirectView } from "./direct";
import { auth } from "./firebase";
import { logout } from "./GoogleGate";
import { t } from "./i18n";
import { Skeleton } from "./Skeleton";
import type { Sync } from "./sync";

export function DirectDevices({ sync, view, me }: { sync: Sync; view?: DirectView; me?: Device }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const others = view?.peers.filter((p) => !p.self) ?? [];
  const LocalIcon = matchMedia("(pointer: coarse)").matches ? Smartphone : Laptop;
  async function leave() {
    setBusy(true);
    try {
      if (!(await sync.draftReady())) {
        setBusy(false);
        setError(t("Revisa el borrador antes de salir."));
        return;
      }
      await logout();
    } catch {
      setError(t("No se pudo cerrar la sesión."));
      setBusy(false);
    }
  }
  return (
    <div className="stack direct-devices">
      <section className="panel device-list" aria-label={t("Mis dispositivos")}>
        <h2>{t("Este dispositivo")}</h2>
        {me ? (
          <div className="peer-row self">
            <span className="device-icon">
              <LocalIcon />
            </span>
            <DeviceName sync={sync} name={me.name} />
          </div>
        ) : (
          <Skeleton label={t("Cargando nombre")} />
        )}
        <h2>
          {t("Otros dispositivos")} {others.length > 0 && <span>{others.length}</span>}
        </h2>
        {others.map((peer) => (
          <div className="peer-row" key={peer.id}>
            <span className="device-icon">
              <MonitorSmartphone />
            </span>
            <strong>{peer.name}</strong>
          </div>
        ))}
        {!others.length && view?.status === "starting" ? (
          <Skeleton label={t("Buscando dispositivos")} />
        ) : (
          <p>
            {others.length
              ? t("Para añadir otro equipo, inicia sesión con la misma cuenta.")
              : view?.leader === false
                ? t("Consulta la lista en la pestaña que sincroniza.")
                : view?.status !== "online"
                  ? t("Conéctate para consultar tus otros equipos.")
                  : t("Abre Klipby en otro equipo e inicia sesión con la misma cuenta de Google.")}
          </p>
        )}
      </section>
      <section className="panel account-panel">
        <div className="account-identity">
          <span className="device-icon">
            <UserRound />
          </span>
          <div>
            <h2>{t("Cuenta de Google")}</h2>
            <span className="account-email">{auth.currentUser?.email}</span>
          </div>
        </div>
        <button className="logout" disabled={busy} onClick={() => void leave()}>
          <LogOut />
          {busy ? t("Saliendo…") : t("Cerrar sesión aquí")}
        </button>
        {error && <p role="alert">{error}</p>}
      </section>
    </div>
  );
}
