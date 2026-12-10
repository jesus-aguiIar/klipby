import type { Keys } from "@klipby/crypto";
import {
  ArrowRight,
  Check,
  Fingerprint,
  History,
  KeyRound,
  LockKeyhole,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { ApiError, message } from "./api";
import { configured } from "./cloudConfig";
import { type Local, readInstallation, storedInstallation } from "./local";
import { migrate } from "./migration";
import { Select } from "./Select";
import { Skeleton } from "./Skeleton";
import type { Sync } from "./sync";
import {
  activity,
  audit,
  changePhrase,
  enableQuick,
  quickKind,
  readLog,
  recoveryCode,
  saveVault,
  strong,
  unlock,
  type Vault,
  vault,
} from "./vault";

const secret = {
  type: "password",
  spellCheck: false,
  autoComplete: "off",
  autoCorrect: "off",
  autoCapitalize: "none",
  maxLength: 256,
  required: true,
} as const;
function Phrase({
  pass,
  setPass,
  repeat,
  setRepeat,
}: {
  pass: string;
  setPass: (s: string) => void;
  repeat: string;
  setRepeat: (s: string) => void;
}) {
  return (
    <>
      <label>
        Contraseña de la bóveda
        <input {...secret} value={pass} onChange={(e) => setPass(e.target.value)} />
      </label>
      <small>
        Usa al menos 14 caracteres y 6 distintos. Prueba con cuatro palabras al azar y guarda la
        contraseña en un lugar seguro.
      </small>
      <label>
        Confirmar contraseña
        <input {...secret} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      </label>
      {repeat && repeat !== pass && <small role="alert">Las contraseñas aún no coinciden.</small>}
    </>
  );
}
export function CreateVault({
  submit,
  cancel,
  busy,
  confirm,
}: {
  submit: (pass: string, code: string) => void;
  cancel: () => void;
  busy: boolean;
  confirm: string;
}) {
  const [pass, setPass] = useState(""),
    [repeat, setRepeat] = useState(""),
    [code, setCode] = useState(""),
    [check, setCheck] = useState("");
  const valid = strong(pass) && repeat === pass;
  return (
    <fieldset disabled={busy} className="vault-fields">
      {!code ? (
        <>
          <small>Paso 1 de 2 · Crea tu contraseña</small>
          <Phrase {...{ pass, setPass, repeat, setRepeat }} />
          <button
            type="button"
            className="primary"
            disabled={!valid}
            onClick={() => setCode(recoveryCode())}
          >
            Ver clave de recuperación <ArrowRight />
          </button>
        </>
      ) : (
        <>
          <small>Paso 2 de 2 · Guarda tu clave de recuperación</small>
          <code className="rescue">{code}</code>
          <p>
            Guárdala en un lugar seguro fuera de Klipby. Te permitirá abrir la bóveda si olvidas su
            contraseña.
          </p>
          <label>
            Último grupo de 8 caracteres
            <input {...secret} maxLength={8} value={check} onChange={(e) => setCheck(e.target.value)} />
          </label>
          <button
            type="button"
            className="primary"
            disabled={!valid || check.toUpperCase() !== code.slice(-8)}
            onClick={() => submit(pass, code)}
          >
            <ShieldCheck />
            {confirm}
          </button>
        </>
      )}
      <button type="button" onClick={cancel}>
        Cancelar
      </button>
    </fieldset>
  );
}
type LockProps = {
  db: Local;
  item: Vault;
  onOpen: (keys: Keys, v: Vault) => Promise<void>;
};
export function Locked({ db, item, onOpen }: LockProps) {
  const [recovery, setRecovery] = useState(false),
    [input, setInput] = useState(""),
    [pass, setPass] = useState(""),
    [repeat, setRepeat] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function enter(quick = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const method = quick ? "quick" : recovery ? "recovery" : "phrase";
      const active = vault.parse(await db.get("state", "installation"));
      if (active.identity.id !== item.identity.id) throw Error();
      const keys = await unlock(active, method, input);
      let current = active;
      if (recovery) {
        current = await changePhrase(active, "recovery", input, pass);
        await saveVault(db, active, current);
      }
      await audit(db, recovery ? "recovered" : "opened");
      setInput("");
      setPass("");
      setRepeat("");
      await onOpen(keys, current);
    } catch (e) {
      if (e instanceof ApiError) {
        setError(message(e));
        return;
      }
      await audit(db, "failed");
      setError(
        quick
          ? "No se pudo verificar el acceso. Usa tu contraseña."
          : recovery
            ? "Comprueba la clave completa y la contraseña nueva."
            : "No se pudo abrir la bóveda. Comprueba tu contraseña y vuelve a intentarlo.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="vault-screen">
      <section className="panel section">
        <div className="vault-brand">
          <span className="brand-mark" aria-hidden="true" />
          Klipby
        </div>
        <div className="vault-title">
          <LockKeyhole />
          <h1>{recovery ? "Recupera tu acceso" : "Bóveda bloqueada"}</h1>
        </div>
        <p>
          {recovery
            ? "Introduce tu clave de recuperación y elige una contraseña para abrir Klipby en este navegador."
            : "Escribe la contraseña de tu bóveda para ver tus clips en este navegador."}
        </p>
        {!recovery && item.quick && (
          <button className="primary w-full" disabled={busy} onClick={() => void enter(true)}>
            <Fingerprint />
            Usar {item.quick.kind === "prf" ? "llave de acceso" : "Llavero del Mac"}
          </button>
        )}
        <form
          className="vault-fields"
          onSubmit={(e) => {
            e.preventDefault();
            void enter();
          }}
        >
          <label>
            {recovery ? "Clave de recuperación" : "Contraseña de la bóveda"}
            <input {...secret} value={input} onChange={(e) => setInput(e.target.value)} />
          </label>
          {recovery && <Phrase {...{ pass, setPass, repeat, setRepeat }} />}
          {error && <small role="alert">{error}</small>}
          <button
            className={item.quick && !recovery ? "soft" : "primary"}
            disabled={busy || !input || (recovery && (!strong(pass) || repeat !== pass))}
          >
            {busy ? "Verificando…" : recovery ? "Guardar contraseña y abrir" : "Desbloquear"}
          </button>
          <button
            type="button"
            disabled={busy}
            className="link"
            onClick={() => {
              setRecovery(!recovery);
              setInput("");
              setPass("");
              setRepeat("");
              setError("");
            }}
          >
            {recovery ? "Volver a la contraseña" : "Usar clave de recuperación"}
          </button>
          {configured && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void import("./GoogleGate").then((m) => m.logout())}
            >
              Cerrar sesión
            </button>
          )}
        </form>
      </section>
    </main>
  );
}
const times = [
  { label: "1 minuto", value: 1 },
  { label: "5 minutos", value: 5 },
  { label: "15 minutos", value: 15 },
  { label: "30 minutos", value: 30 },
];
export function idleMinutes() {
  try {
    return times.find((t) => String(t.value) === localStorage.getItem("vaultIdle"))?.value ?? 5;
  } catch {
    return 5;
  }
}
export function Security({ sync }: { sync: Sync }) {
  const { db, user } = sync;
  const [v, setV] = useState(user.vault),
    [mode, setMode] = useState<"" | "create" | "quick" | "phrase">("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [note, setNote] = useState("");
  const [input, setInput] = useState(""),
    [pass, setPass] = useState(""),
    [repeat, setRepeat] = useState("");
  const [minutes, setMinutes] = useState(idleMinutes);
  const [logs, setLogs] = useState<ReturnType<typeof readLog> | null>();
  function reset() {
    setMode("");
    setInput("");
    setPass("");
    setRepeat("");
    setError("");
    setNote("");
  }
  async function protect(phrase: string, code: string) {
    setBusy(true);
    setError("");
    sync.direct?.stop();
    sync.migration("Preparando copias cifradas…");
    try {
      if (!(await sync.draftReady())) throw new ApiError("unsaved");
      const tabs = (await navigator.locks.query()).held?.filter((lock) => lock.name === "klipby-view");
      if (tabs && tabs.length > 1) throw new ApiError("tabs");
      const result = configured
        ? await (await import("./cloud")).protectHistory(db, phrase, code, sync.migration)
        : undefined;
      await migrate(sync, phrase, result?.code ?? code, sync.migration, result?.account);
      history.replaceState(null, "", "/");
      location.reload();
    } catch (e) {
      if (await db.get("state", "rotation")) {
        location.reload();
        return;
      }
      sync.direct?.start();
      sync.migration();
      setNote("");
      setError(message(e));
      setBusy(false);
      sync.sync();
    }
  }
  async function update() {
    if (!v || busy) return;
    setBusy(true);
    setError("");
    try {
      const candidate =
        mode === "phrase"
          ? await changePhrase(v, "phrase", input, pass)
          : v.quick
            ? { ...v, quick: undefined }
            : await enableQuick(v, input);
      const next = vault.parse(candidate);
      await saveVault(db, v, next);
      await audit(db, mode === "phrase" ? "reset" : "quick");
      user.vault = next;
      setV(next);
      reset();
      setNote("Acceso actualizado en este dispositivo.");
    } catch {
      setError(
        mode === "phrase"
          ? "Revisa tu contraseña actual. La anterior sigue activa."
          : "No se pudo activar el desbloqueo rápido. Comprueba tu contraseña y la compatibilidad de la llave de acceso. Tu contraseña sigue funcionando.",
      );
    } finally {
      setBusy(false);
    }
  }
  const kind = quickKind();
  return (
    <section className="panel section vault-panel">
      <div className="row">
        <h2>
          <LockKeyhole />
          Bóveda cifrada
        </h2>
        {v && (
          <small className="secured">
            <Check />
            Activa
          </small>
        )}
      </div>
      {!v ? (
        <>
          <p>
            {configured
              ? "Tus clips ya se guardan cifrados. Hoy basta con entrar con Google para leerlos. Con la bóveda, también necesitarás una contraseña de Klipby para abrir tu historial en un equipo nuevo."
              : "Pide una contraseña al abrir Klipby en este dispositivo."}
          </p>
          {mode !== "create" ? (
            <button className="soft" onClick={() => setMode("create")}>
              <KeyRound />
              Activar bóveda
            </button>
          ) : (
            <>
              <p>
                Deja Klipby abierto mientras vuelve a cifrar tus clips. Después abre la bóveda en cada
                equipo.
              </p>
              <CreateVault
                submit={(p, c) => void protect(p, c)}
                cancel={reset}
                busy={busy}
                confirm="Verificar y activar"
              />
            </>
          )}
        </>
      ) : (
        <>
          <p>
            Al volver a abrir Klipby, desbloquea la bóveda para leer tus clips. Este navegador también
            puede abrir su copia sin conexión.
          </p>
          <div className="setting">
            <label htmlFor="idle">Bloquear tras inactividad</label>
            <Select
              label="Bloquear tras inactividad"
              id="idle"
              value={minutes}
              options={times}
              onChange={(value) => {
                try {
                  localStorage.setItem("vaultIdle", String(value));
                  setMinutes(value);
                } catch {
                  setError("No se pudo guardar el intervalo.");
                }
              }}
            />
          </div>
          {configured && (
            <small>
              Cambiar la contraseña aquí cambia el acceso a este navegador. En un equipo nuevo usarás tu
              cuenta de Google y la contraseña original de la bóveda o tu clave de recuperación.
            </small>
          )}
          <h3>Desbloqueo rápido</h3>
          {(kind || v.quick) && (
            <small>
              {v.quick
                ? "Activo. Puedes seguir usando tu contraseña si lo necesitas."
                : kind === "keychain"
                  ? "Usa el Llavero del Mac para abrir la bóveda sin escribir la contraseña."
                  : "Usa la huella, el rostro o el PIN del sistema si tu llave de acceso es compatible. Klipby no guarda tu contraseña."}
            </small>
          )}
          {mode === "" ? (
            <div className="cluster vault-actions">
              <button
                className="soft"
                onClick={() => {
                  reset();
                  setMode("phrase");
                }}
              >
                <KeyRound />
                Cambiar contraseña en este navegador
              </button>
              {(kind || v.quick) && (
                <button
                  className="soft"
                  onClick={() => {
                    reset();
                    setMode("quick");
                  }}
                >
                  <Fingerprint />
                  {v.quick
                    ? "Desactivar acceso rápido"
                    : kind === "prf"
                      ? "Añadir llave de acceso"
                      : "Activar Llavero del Mac"}
                </button>
              )}
            </div>
          ) : (
            <form
              className="vault-fields"
              onSubmit={(e) => {
                e.preventDefault();
                void update();
              }}
            >
              {mode === "quick" && (
                <p>
                  {v.quick
                    ? "Dejarás de usar el acceso rápido en esta copia. Conserva tu contraseña."
                    : kind === "prf"
                      ? "El sistema puede pedir huella, rostro o PIN. Usa una llave de acceso compatible. Conserva tu contraseña."
                      : "El Mac pedirá verificar tu identidad para abrir la bóveda con el Llavero."}
                </p>
              )}
              {(mode === "phrase" || !v.quick) && (
                <label>
                  Contraseña actual
                  <input {...secret} value={input} onChange={(e) => setInput(e.target.value)} />
                </label>
              )}
              {mode === "phrase" && <Phrase {...{ pass, setPass, repeat, setRepeat }} />}
              <button
                disabled={busy || (mode === "phrase" && (!strong(pass) || pass !== repeat))}
                className="primary"
              >
                {mode === "phrase" ? "Guardar contraseña" : v.quick ? "Desactivar" : "Continuar"}
              </button>
              <button type="button" disabled={busy} onClick={reset}>
                Cancelar
              </button>
            </form>
          )}
          {!kind && !v.quick && (
            <small>
              El desbloqueo rápido requiere una dirección con nombre de dominio y una llave de acceso
              compatible. Aquí puedes usar tu contraseña.
            </small>
          )}
        </>
      )}
      {note && <small role="status">{note}</small>}
      {error && <small role="alert">{error}</small>}
      <details
        className="vault-log"
        onToggle={(e) => {
          if (e.currentTarget.open)
            void db
              .get("state", "activity")
              .then((value) => setLogs(readLog(value)))
              .catch(() => setLogs(null));
        }}
      >
        <summary>
          <History />
          Actividad de seguridad
        </summary>
        <small>
          Últimos 50 eventos de este navegador. Solo se guardan la fecha y el tipo de acción.
        </small>
        {logs === undefined ? (
          <Skeleton label="Cargando actividad" />
        ) : logs === null ? (
          <p>No se pudo consultar la actividad.</p>
        ) : logs.length ? (
          logs.map((l) => (
            <div className="row" key={l.at}>
              <span>{activity[l.event]}</span>
              <small>
                {new Date(l.at).toLocaleString("es", { dateStyle: "short", timeStyle: "short" })}
              </small>
            </div>
          ))
        ) : (
          <p>Aún no hay actividad.</p>
        )}
      </details>
    </section>
  );
}

export function CloudUnlock({ sync, rotating }: { sync: Sync; rotating: boolean }) {
  const [pass, setPass] = useState(""),
    [code, setCode] = useState(""),
    [repeat, setRepeat] = useState("");
  const [error, setError] = useState(""),
    [progress, setProgress] = useState("");
  const [recover, setRecover] = useState(false);
  async function submit() {
    if (progress) return;
    setProgress("Abriendo la bóveda…");
    setError("");
    try {
      const { protectHistory } = await import("./cloud");
      const result = await protectHistory(sync.db, pass, code, setProgress, recover);
      await migrate(sync, pass, result.code, setProgress, result.account);

      const item = storedInstallation.parse(await sync.db.get("state", "installation"));
      if (!("v" in item)) throw Error();
      const active = await readInstallation(sync.db, await unlock(item, "phrase", pass));
      if (!active) throw Error();
      delete sync.user.needsVault;
      Object.assign(sync.user, active);
      sync.direct.stop();
      sync.direct.start();
      sync.sync();
      location.hash = "clips";
    } catch (e) {
      setProgress("");
      setError(message(e));
    }
  }
  return (
    <main className="vault-screen">
      <section className="panel section">
        <h1>{rotating ? "Termina de activar la bóveda" : "Abre tu bóveda"}</h1>
        <p>
          {recover
            ? "Introduce tu clave de recuperación. Luego elige una contraseña para abrir Klipby en este navegador."
            : "Has entrado con Google. Escribe la contraseña que elegiste al activar la bóveda para recuperar tus clips sincronizados."}
        </p>
        <form
          className="vault-fields"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {recover ? (
            <>
              <label>
                Clave de recuperación
                <input {...secret} value={code} onChange={(e) => setCode(e.target.value)} />
              </label>
              <Phrase {...{ pass, setPass, repeat, setRepeat }} />
            </>
          ) : (
            <label>
              Contraseña de la bóveda
              <input {...secret} value={pass} onChange={(e) => setPass(e.target.value)} />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          {progress && <p role="status">{progress}</p>}
          <button
            className="primary"
            disabled={!!progress || !pass || (recover && (!strong(pass) || pass !== repeat || !code))}
          >
            {rotating ? "Continuar" : "Desbloquear"}
          </button>
          <button
            type="button"
            disabled={!!progress}
            onClick={() => {
              setRecover(!recover);
              setPass("");
              setError("");
              setCode("");
            }}
          >
            {recover ? "Usar contraseña" : "Usar clave de recuperación"}
          </button>
          <button
            type="button"
            disabled={!!progress}
            onClick={() => void import("./GoogleGate").then((m) => m.logout())}
          >
            Cerrar sesión
          </button>
        </form>
      </section>
    </main>
  );
}
