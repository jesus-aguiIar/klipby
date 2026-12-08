import type { Keys } from "@klipby/crypto";
import { type Device, type Directory, invitation } from "@klipby/protocol";
import { Laptop, Link2, MonitorSmartphone, Plus, QrCode, Timer } from "lucide-react";
import { useState } from "react";
import type { DeviceApi } from "./api";
import { CopyButton, When } from "./Clips";
import { ConfirmButton } from "./Confirm";
import type { Local } from "./local";
import { exit, Print } from "./main";
import { presence, supportsMobileInvite } from "./model";
import { audit } from "./vault";

type Run = (action: () => Promise<unknown>) => void;
export function Rename({ device, run, api }: { device: Device; run: Run; api: DeviceApi }) {
  const [name, set] = useState(device.name);
  return (
    <form
      className="rename"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => api.mutate("rename", { name, device: device.id }));
      }}
    >
      <input
        aria-label="Nombre del dispositivo"
        required
        value={name}
        maxLength={48}
        onChange={(e) => set(e.target.value)}
      />
      <button disabled={!name.trim() || name === device.name}>Renombrar</button>
    </form>
  );
}
export function Devices({
  api,
  keys,
  info,
  now,
  online,
  run,
  db,
}: {
  api: DeviceApi;
  keys: Keys;
  info: Directory;
  now: number;
  online: boolean;
  run: Run;
  db: Local;
}) {
  const [invite, setInvite] = useState<{ url: string; qr: string; until: number }>();
  const mobile = supportsMobileInvite(location);
  const admin = info.devices.some((d) => d.id === info.selfId && d.owner);
  const [creating, setCreating] = useState(false);
  const count = info.devices.filter((d) => !d.revoked).length;
  const seconds = Math.max(0, Math.ceil(((invite?.until ?? 0) - now) / 1000));
  async function create() {
    if (creating) return;
    setCreating(true);
    try {
      const result = await api.post("invite", invitation);
      await audit(db, "invite");
      const url = `${location.origin}/#join=${result.secret}`;
      setInvite({
        url,
        until: result.until,
        qr: mobile
          ? await (await import("qrcode")).default.toDataURL(url, { width: 384, margin: 4 })
          : "",
      });
    } finally {
      setCreating(false);
    }
  }
  return (
    <div className="stack devices">
      {admin && (
        <div className="panel section pairing" data-local={!mobile}>
          <div className="glyph">{mobile ? <QrCode /> : <Link2 />}</div>
          <h2>
            {mobile
              ? seconds
                ? "Escanea el QR o copia el enlace"
                : "Añade otro dispositivo"
              : seconds
                ? "Enlace para este equipo"
                : "Vincula otro navegador"}
          </h2>
          <p>
            {mobile
              ? seconds
                ? "Abre la invitación en el otro dispositivo y solicita la vinculación. Compara las huellas antes de aprobar."
                : "Conecta ambos dispositivos a la misma red y verifica que reconocen el certificado HTTPS de Klipby."
              : seconds
                ? "Copia el enlace y ábrelo en otro navegador o perfil de este mismo equipo."
                : "Esta dirección solo funciona en este equipo. Para vincular otros dispositivos mediante QR o enlace, configura HTTPS en tu red local."}
          </p>
          {count >= 10 && <p>Límite de 10 dispositivos. Revoca uno para liberar espacio.</p>}
          {invite && invite.until > now ? (
            <>
              {invite.qr && <img className="qr" src={invite.qr} alt="Invitación de un solo uso" />}
              <small className="countdown">
                <Timer /> Caduca en {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
              </small>
              <div className="cluster share">
                <CopyButton text={invite.url} label="Copiar enlace" />
                <button onClick={() => setInvite(undefined)}>Ocultar</button>
              </div>
            </>
          ) : (
            <button
              className="primary"
              disabled={creating || !online || count >= 10}
              onClick={() => run(create)}
            >
              <Plus />
              {creating ? "Generando…" : mobile ? "Vincular dispositivo" : "Generar enlace local"}
            </button>
          )}
        </div>
      )}
      {info.requests
        .filter((r) => r.until > now)
        .map((r) => (
          <section key={r.identity.id} className="panel section">
            <h2>Solicitud de {r.name}</h2>
            <p>Comprueba que esta huella coincide en ambos dispositivos.</p>
            <Print user={r.identity} />
            <div className="flex gap-2">
              <button
                className="primary"
                onClick={() =>
                  run(async () => {
                    await api.mutate("decide", { device: r.identity.id, approve: true });
                    await audit(db, "approve");
                    setInvite(undefined);
                  })
                }
              >
                Aprobar
              </button>
              <button
                className="danger"
                onClick={() =>
                  run(async () => {
                    await api.mutate("decide", { device: r.identity.id, approve: false });
                    await audit(db, "reject");
                    setInvite(undefined);
                  })
                }
              >
                Rechazar
              </button>
            </div>
          </section>
        ))}
      <div className="row group-title">
        <h2>Equipos vinculados</h2>
        <small>{count} de 10 activos</small>
      </div>
      {info.devices.map((d) => {
        const self = d.id === info.selfId;
        const status = presence(d, online, now);
        return (
          <section key={d.id} className="panel section device">
            <div className="row">
              <h2>
                {self ? <Laptop /> : <MonitorSmartphone />}
                {d.name}
              </h2>
              <span className="presence" data-state={status}>
                {status}
              </span>
            </div>
            <small className="device-line">
              {self && <span>Este dispositivo</span>}
              {d.owner && <span>Administrador</span>}
              <span>
                {d.lastSeen ? (
                  <>
                    Última conexión <When time={d.lastSeen} />
                  </>
                ) : (
                  "Sin conexión registrada"
                )}
              </span>
            </small>
            {d.missing > 0 && (
              <p>{d.missing} clips por preparar. Abre otro dispositivo que conserve los textos.</p>
            )}
            <details>
              <summary>Identidad y opciones</summary>
              <p>Identificador · {d.id}</p>
              <small>Huella de seguridad</small>
              <Print user={d} />
              {d.revoked ? (
                <p>Para volver, borra la copia local y solicita otra invitación.</p>
              ) : (
                (admin || self) && (
                  <>
                    <Rename api={api} key={d.name} device={d} run={run} />
                    {!d.owner && (
                      <ConfirmButton
                        className="danger"
                        title={self ? "Desvincular este dispositivo" : `Revocar acceso de ${d.name}`}
                        detail={
                          self
                            ? "Se borrarán las claves, el borrador y la copia local. Los cambios pendientes no se enviarán."
                            : "Este dispositivo dejará de recibir clips. Puede conservar copias anteriores y sus cambios pendientes no se enviarán."
                        }
                        action={self ? "Desvincular" : "Revocar acceso"}
                        onAccept={() =>
                          run(async () => {
                            await api.mutate("revoke", { device: d.id });
                            await audit(db, "revoke");
                            if (self) await exit(db, true, keys);
                          })
                        }
                      >
                        {self ? "Desvincular y borrar copia local" : "Revocar acceso"}
                      </ConfirmButton>
                    )}
                  </>
                )
              )}
            </details>
          </section>
        );
      })}
    </div>
  );
}
