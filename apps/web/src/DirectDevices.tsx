import type { Device } from "@klipby/protocol";
import { Laptop, LogOut, MonitorSmartphone, Smartphone, UserRound } from "lucide-react";
import { useState } from "react";
import { DeviceName } from "./Devices";
import type { DirectView } from "./direct";
import { auth } from "./firebase";
import { logout } from "./GoogleGate";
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
        setError("Revisa el borrador antes de salir.");
        return;
      }
      await logout();
    } catch {
      setError("No se pudo cerrar la sesión.");
      setBusy(false);
    }
  }
  return (
    <div className="stack direct-devices">
      <section className="panel device-list" aria-label="Mis dispositivos">
        <h2>Este dispositivo</h2>
        {me ? (
          <div className="peer-row self">
            <span className="device-icon">
              <LocalIcon />
            </span>
            <DeviceName sync={sync} name={me.name} />
          </div>
        ) : (
          <Skeleton label="Cargando nombre" />
        )}
        <h2>Otros dispositivos {others.length > 0 && <span>{others.length}</span>}</h2>
        {others.map((peer) => (
          <div className="peer-row" key={peer.id}>
            <span className="device-icon">
              <MonitorSmartphone />
            </span>
            <strong>{peer.name}</strong>
          </div>
        ))}
        {!others.length && view?.status === "starting" ? (
          <Skeleton label="Buscando dispositivos" />
        ) : (
          <p>
            {others.length
              ? "Para añadir otro equipo, inicia sesión con la misma cuenta."
              : view?.leader === false
                ? "Consulta la lista en la pestaña que sincroniza."
                : view?.status !== "online"
                  ? "Conéctate para consultar tus otros equipos."
                  : "Abre Klipby en otro equipo e inicia sesión con la misma cuenta de Google."}
          </p>
        )}
      </section>
      <section className="panel account-panel">
        <div className="account-identity">
          <span className="device-icon">
            <UserRound />
          </span>
          <div>
            <h2>Cuenta de Google</h2>
            <span className="account-email">{auth.currentUser?.email}</span>
          </div>
        </div>
        <button className="logout" disabled={busy} onClick={() => void leave()}>
          <LogOut />
          {busy ? "Saliendo…" : "Cerrar sesión aquí"}
        </button>
        {error && <p role="alert">{error}</p>}
      </section>
    </div>
  );
}
