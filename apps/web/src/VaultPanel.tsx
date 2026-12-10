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
import { languageState, t } from "./i18n";
import { LanguagePicker } from "./LanguagePicker";
import { type Local, readInstallation, storedInstallation } from "./local";
import { migrate } from "./migration";
import { goToPage } from "./navigation";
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
        {t("Contraseña de la bóveda")}
        <input {...secret} value={pass} onChange={(e) => setPass(e.target.value)} />
      </label>
      <small>
        {t(
          "Usa al menos 14 caracteres y 6 distintos. Prueba con cuatro palabras al azar y guarda la contraseña en un lugar seguro.",
        )}
      </small>
      <label>
        {t("Confirmar contraseña")}
        <input {...secret} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      </label>
      {repeat && repeat !== pass && <small role="alert">{t("Las contraseñas aún no coinciden.")}</small>}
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
          <small>{t("Paso 1 de 2 · Crea tu contraseña")}</small>
          <Phrase {...{ pass, setPass, repeat, setRepeat }} />
          <button
            type="button"
            className="primary"
            disabled={!valid}
            onClick={() => setCode(recoveryCode())}
          >
            {t("Ver clave de recuperación")} <ArrowRight />
          </button>
        </>
      ) : (
        <>
          <small>{t("Paso 2 de 2 · Guarda tu clave de recuperación")}</small>
          <code className="rescue">{code}</code>
          <p>
            {t(
              "Guárdala en un lugar seguro fuera de Klipby. Te permitirá abrir la bóveda si olvidas su contraseña.",
            )}
          </p>
          <label>
            {t("Último grupo de 8 caracteres")}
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
        {t("Cancelar")}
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
          ? t("No se pudo verificar el acceso. Usa tu contraseña.")
          : recovery
            ? t("Comprueba la clave completa y la contraseña nueva.")
            : t("No se pudo abrir la bóveda. Comprueba tu contraseña y vuelve a intentarlo."),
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
          <LanguagePicker />
        </div>
        <div className="vault-title">
          <LockKeyhole />
          <h1>{recovery ? t("Recupera tu acceso") : t("Bóveda bloqueada")}</h1>
        </div>
        <p>
          {recovery
            ? t(
                "Introduce tu clave de recuperación y elige una contraseña para abrir Klipby en este navegador.",
              )
            : t("Escribe la contraseña de tu bóveda para ver tus clips en este navegador.")}
        </p>
        {!recovery && item.quick && (
          <button className="primary w-full" disabled={busy} onClick={() => void enter(true)}>
            <Fingerprint />
            {item.quick.kind === "prf" ? t("Usar llave de acceso") : t("Usar Llavero del Mac")}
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
            {recovery ? t("Clave de recuperación") : t("Contraseña de la bóveda")}
            <input {...secret} value={input} onChange={(e) => setInput(e.target.value)} />
          </label>
          {recovery && <Phrase {...{ pass, setPass, repeat, setRepeat }} />}
          {error && <small role="alert">{error}</small>}
          <button
            className={item.quick && !recovery ? "soft" : "primary"}
            disabled={busy || !input || (recovery && (!strong(pass) || repeat !== pass))}
          >
            {busy ? t("Verificando…") : recovery ? t("Guardar contraseña y abrir") : t("Desbloquear")}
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
            {recovery ? t("Volver a la contraseña") : t("Usar clave de recuperación")}
          </button>
          {configured && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void import("./GoogleGate").then((m) => m.logout())}
            >
              {t("Cerrar sesión")}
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
] as const;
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
    sync.migration(t("Preparando copias cifradas…"));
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
      setNote(t("Acceso actualizado en este dispositivo."));
    } catch {
      setError(
        mode === "phrase"
          ? t("Revisa tu contraseña actual. La anterior sigue activa.")
          : t(
              "No se pudo activar el desbloqueo rápido. Comprueba tu contraseña y la compatibilidad de la llave de acceso. Tu contraseña sigue funcionando.",
            ),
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
          {t("Bóveda cifrada")}
        </h2>
        {v && (
          <small className="secured">
            <Check />
            {t("Activa")}
          </small>
        )}
      </div>
      {!v ? (
        <>
          <p>
            {configured
              ? t(
                  "Tus clips ya se guardan cifrados. Hoy basta con entrar con Google para leerlos. Con la bóveda, también necesitarás una contraseña de Klipby para abrir tu historial en un equipo nuevo.",
                )
              : t("Pide una contraseña al abrir Klipby en este dispositivo.")}
          </p>
          {mode !== "create" ? (
            <button className="soft" onClick={() => setMode("create")}>
              <KeyRound />
              {t("Activar bóveda")}
            </button>
          ) : (
            <>
              <p>
                {t(
                  "Deja Klipby abierto mientras vuelve a cifrar tus clips. Después abre la bóveda en cada equipo.",
                )}
              </p>
              <CreateVault
                submit={(p, c) => void protect(p, c)}
                cancel={reset}
                busy={busy}
                confirm={t("Verificar y activar")}
              />
            </>
          )}
        </>
      ) : (
        <>
          <p>
            {t(
              "Al volver a abrir Klipby, desbloquea la bóveda para leer tus clips. Este navegador también puede abrir su copia sin conexión.",
            )}
          </p>
          <div className="setting">
            <label htmlFor="idle">{t("Bloquear tras inactividad")}</label>
            <Select
              label={t("Bloquear tras inactividad")}
              id="idle"
              value={minutes}
              options={times.map(({ value, label }) => ({ value, label: t(label) }))}
              onChange={(value) => {
                try {
                  localStorage.setItem("vaultIdle", String(value));
                  setMinutes(value);
                } catch {
                  setError(t("No se pudo guardar el intervalo."));
                }
              }}
            />
          </div>
          {configured && (
            <small>
              {t(
                "Cambiar la contraseña aquí cambia el acceso a este navegador. En un equipo nuevo usarás tu cuenta de Google y la contraseña original de la bóveda o tu clave de recuperación.",
              )}
            </small>
          )}
          <h3>{t("Desbloqueo rápido")}</h3>
          {(kind || v.quick) && (
            <small>
              {v.quick
                ? t("Activo. Puedes seguir usando tu contraseña si lo necesitas.")
                : kind === "keychain"
                  ? t("Usa el Llavero del Mac para abrir la bóveda sin escribir la contraseña.")
                  : t(
                      "Usa la huella, el rostro o el PIN del sistema si tu llave de acceso es compatible. Klipby no guarda tu contraseña.",
                    )}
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
                {t("Cambiar contraseña en este navegador")}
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
                    ? t("Desactivar acceso rápido")
                    : kind === "prf"
                      ? t("Añadir llave de acceso")
                      : t("Activar Llavero del Mac")}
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
                    ? t("Dejarás de usar el acceso rápido en esta copia. Conserva tu contraseña.")
                    : kind === "prf"
                      ? t(
                          "El sistema puede pedir huella, rostro o PIN. Usa una llave de acceso compatible. Conserva tu contraseña.",
                        )
                      : t("El Mac pedirá verificar tu identidad para abrir la bóveda con el Llavero.")}
                </p>
              )}
              {(mode === "phrase" || !v.quick) && (
                <label>
                  {t("Contraseña actual")}
                  <input {...secret} value={input} onChange={(e) => setInput(e.target.value)} />
                </label>
              )}
              {mode === "phrase" && <Phrase {...{ pass, setPass, repeat, setRepeat }} />}
              <button
                disabled={busy || (mode === "phrase" && (!strong(pass) || pass !== repeat))}
                className="primary"
              >
                {mode === "phrase"
                  ? t("Guardar contraseña")
                  : v.quick
                    ? t("Desactivar")
                    : t("Continuar")}
              </button>
              <button type="button" disabled={busy} onClick={reset}>
                {t("Cancelar")}
              </button>
            </form>
          )}
          {!kind && !v.quick && (
            <small>
              {t(
                "El desbloqueo rápido requiere una dirección con nombre de dominio y una llave de acceso compatible. Aquí puedes usar tu contraseña.",
              )}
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
          {t("Actividad de seguridad")}
        </summary>
        <small>
          {t("Últimos 50 eventos de este navegador. Solo se guardan la fecha y el tipo de acción.")}
        </small>
        {logs === undefined ? (
          <Skeleton label={t("Cargando actividad")} />
        ) : logs === null ? (
          <p>{t("No se pudo consultar la actividad.")}</p>
        ) : logs.length ? (
          logs.map((l) => (
            <div className="row" key={l.at}>
              <span>{t(activity[l.event])}</span>
              <small>
                {new Date(l.at).toLocaleString(languageState().locale, {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </small>
            </div>
          ))
        ) : (
          <p>{t("Aún no hay actividad.")}</p>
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
    setProgress(t("Abriendo la bóveda…"));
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
      if (rotating) goToPage("clips");
    } catch (e) {
      setProgress("");
      setError(message(e));
    }
  }
  return (
    <main className="vault-screen">
      <section className="panel section">
        <div className="row">
          <h1>{rotating ? t("Termina de activar la bóveda") : t("Abre tu bóveda")}</h1>
          <LanguagePicker />
        </div>
        <p>
          {recover
            ? t(
                "Introduce tu clave de recuperación. Luego elige una contraseña para abrir Klipby en este navegador.",
              )
            : t(
                "Has entrado con Google. Escribe la contraseña que elegiste al activar la bóveda para recuperar tus clips sincronizados.",
              )}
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
                {t("Clave de recuperación")}
                <input {...secret} value={code} onChange={(e) => setCode(e.target.value)} />
              </label>
              <Phrase {...{ pass, setPass, repeat, setRepeat }} />
            </>
          ) : (
            <label>
              {t("Contraseña de la bóveda")}
              <input {...secret} value={pass} onChange={(e) => setPass(e.target.value)} />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          {progress && <p role="status">{progress}</p>}
          <button
            className="primary"
            disabled={!!progress || !pass || (recover && (!strong(pass) || pass !== repeat || !code))}
          >
            {rotating ? t("Continuar") : t("Desbloquear")}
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
            {recover ? t("Usar contraseña") : t("Usar clave de recuperación")}
          </button>
          <button
            type="button"
            disabled={!!progress}
            onClick={() => void import("./GoogleGate").then((m) => m.logout())}
          >
            {t("Cerrar sesión")}
          </button>
        </form>
      </section>
    </main>
  );
}
