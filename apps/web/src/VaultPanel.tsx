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
import { useEffect, useState } from "react";
import { ApiError, message } from "./api";
import type { Local } from "./local";
import { migrate } from "./migration";
import { Select } from "./Select";
import type { Sync, View } from "./sync";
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
        Frase de la bóveda
        <input {...secret} value={pass} onChange={(e) => setPass(e.target.value)} />
      </label>
      <small>
        Usa cuatro o más palabras al azar, con al menos 14 caracteres y 6 distintos. Guárdala fuera de
        este perfil.
      </small>
      <label>
        Repetir frase
        <input {...secret} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      </label>
      {repeat && repeat !== pass && <small role="alert">Las frases aún no coinciden.</small>}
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
          <small>Paso 1 de 2 · Acceso en este dispositivo</small>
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
          <small>Paso 2 de 2 · Guarda esta clave fuera del navegador</small>
          <code className="rescue">{code}</code>
          <p>
            Es la única vez que se muestra. Permite abrir esta copia si olvidas la frase. Si borras el
            perfil, necesitarás otro dispositivo vinculado para recuperar los clips.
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
  pending: boolean;
  onOpen: (keys: Keys, v: Vault) => Promise<void>;
};
export function Locked({ db, item, pending, onOpen }: LockProps) {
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
      const active = pending ? item : vault.parse(await db.get("state", "installation"));
      if (active.identity.id !== item.identity.id) throw Error();
      const keys = await unlock(active, method, input);
      let current = active;
      if (recovery && !pending) {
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
        pending
          ? "Comprueba tu clave y la conexión al servidor. Conservamos ambas copias hasta confirmar el cambio."
          : quick
            ? "No se pudo verificar el acceso. Usa tu frase."
            : recovery
              ? "Comprueba la clave completa y la frase nueva."
              : "No se pudo abrir la bóveda. Comprueba tu frase y vuelve a intentarlo.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="vault-screen">
      <section className="panel section">
        <div className="vault-brand">
          <img src="/icon-192.png" width="32" height="32" alt="" />
          Klipby
        </div>
        <div className="vault-title">
          <LockKeyhole />
          <h1>
            {pending ? "Completa la protección" : recovery ? "Recupera tu acceso" : "Bóveda bloqueada"}
          </h1>
        </div>
        <p>
          {pending
            ? "Se interrumpió la activación. Conéctate al servidor y verifica tu acceso para recuperar el estado correcto."
            : recovery
              ? "Usa la clave que guardaste al activar la bóveda y crea una frase nueva."
              : item.state === "out"
                ? "La sesión está cerrada. Conéctate al servidor para volver a entrar."
                : "Tus clips y borradores están cifrados en este dispositivo."}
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
            {recovery ? "Clave de recuperación" : "Frase de la bóveda"}
            <input {...secret} value={input} onChange={(e) => setInput(e.target.value)} />
          </label>
          {recovery && !pending && <Phrase {...{ pass, setPass, repeat, setRepeat }} />}
          {error && <small role="alert">{error}</small>}
          <button
            className={item.quick && !recovery ? "soft" : "primary"}
            disabled={busy || !input || (recovery && !pending && (!strong(pass) || repeat !== pass))}
          >
            {busy
              ? "Verificando…"
              : pending
                ? "Comprobar y continuar"
                : recovery
                  ? "Guardar frase y abrir"
                  : item.state === "out"
                    ? "Desbloquear e iniciar sesión"
                    : "Desbloquear"}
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
            {recovery ? "Volver a la frase" : "Usar clave de recuperación"}
          </button>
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
export function Security({ sync, view }: { sync: Sync; view: View }) {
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
  const [logs, setLogs] = useState<ReturnType<typeof readLog>>([]);
  useEffect(() => {
    void db
      .get("state", "activity")
      .then((value) => setLogs(readLog(value)))
      .catch(() => {});
  }, [db]);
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
    sync.migration("Preparando copias cifradas…");
    try {
      await migrate(sync, phrase, code, sync.migration);
      history.replaceState(null, "", "/");
      location.reload();
    } catch (e) {
      if (await db.get("state", "rotation")) {
        location.reload();
        return;
      }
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
          ? "Revisa tu frase actual. La anterior sigue activa."
          : "Comprueba tu frase y el autenticador. Si no admite PRF o cancelaste, la bóveda sigue protegida con tu frase.",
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
            Protege las claves de este navegador con una frase. Si alguien copia los datos protegidos,
            necesitará la frase o la clave de recuperación para abrir la bóveda.
          </p>
          {mode !== "create" ? (
            <button className="soft" onClick={() => setMode("create")}>
              <KeyRound />
              Activar bóveda
            </button>
          ) : (
            <>
              <p>
                Se creará una identidad nueva en este equipo. Verificaremos cada clip y el borrador antes
                de retirar la identidad anterior. Tu nombre y tus permisos se conservan.
              </p>
              {!view.online || view.queue.length > 0 ? (
                <>
                  <p role="status">
                    Conéctate y termina de sincronizar los cambios pendientes para continuar.
                  </p>
                  <button onClick={reset}>Cancelar</button>
                </>
              ) : (
                <CreateVault
                  submit={(p, c) => void protect(p, c)}
                  cancel={reset}
                  busy={busy}
                  confirm="Verificar y activar"
                />
              )}
            </>
          )}
        </>
      ) : (
        <>
          <p>
            Se bloquea al cerrar o recargar. Puedes abrirla sin conexión. Los demás dispositivos se
            protegen por separado.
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
                Cambiar frase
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
                    ? "Dejarás de usar el acceso rápido en esta copia. Conserva tu frase."
                    : kind === "prf"
                      ? "El sistema puede pedir huella, rostro o PIN. Necesitas una llave compatible con PRF. Conserva tu frase."
                      : "El Mac pedirá verificar tu identidad para abrir la bóveda con el Llavero."}
                </p>
              )}
              {(mode === "phrase" || !v.quick) && (
                <label>
                  Frase actual
                  <input {...secret} value={input} onChange={(e) => setInput(e.target.value)} />
                </label>
              )}
              {mode === "phrase" && <Phrase {...{ pass, setPass, repeat, setRepeat }} />}
              <button
                disabled={busy || (mode === "phrase" && (!strong(pass) || pass !== repeat))}
                className="primary"
              >
                {mode === "phrase" ? "Guardar frase" : v.quick ? "Desactivar" : "Continuar"}
              </button>
              <button type="button" disabled={busy} onClick={reset}>
                Cancelar
              </button>
            </form>
          )}
          {!kind && !v.quick && (
            <small>
              La llave de acceso requiere un nombre de dominio y un navegador con WebAuthn PRF. En una
              dirección IP usa tu frase.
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
            void db.get("state", "activity").then((value) => setLogs(readLog(value)));
        }}
      >
        <summary>
          <History />
          Actividad de seguridad
        </summary>
        <small>
          Últimos 50 eventos de este navegador. Solo se guardan la fecha y el tipo de acción.
        </small>
        {logs.length ? (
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
