import type { Keys } from "@klipby/crypto";
import { fingerprint, generateKeys } from "@klipby/crypto";
import { type Identity, keyId, status } from "@klipby/protocol";
import {
  ArrowRight,
  ChevronLeft,
  Eye,
  EyeOff,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, authenticate, deviceApi, message, mutate, post } from "./api";
import { type Appearance, ThemeButton, useAppearance } from "./appearance";
import { ConfirmButton } from "./Confirm";
import { Dashboard } from "./Dashboard";
import {
  changeState,
  type Installation,
  type Local,
  openLocal,
  readInstallation,
  storedInstallation,
  wipe,
} from "./local";
import { type journal, recoverPreparation, resume } from "./migration";
import { supportsMobileInvite } from "./model";
import { shieldBackground } from "./privacy";
import { Diagnostics, Install, Update } from "./pwa";
import { CreateVault, Locked } from "./VaultPanel";
import { audit, createVault, unlock, type Vault } from "./vault";
import "@fontsource-variable/inter/index.css";
import "./styles.css";

// Keep the one-use fragment only in memory until the enrollment request.
let invitation = location.hash.startsWith("#join=") ? location.hash.slice(6) : "";
if (invitation) history.replaceState(null, "", "/");
export const brand = "Klipby";
export function Logo() {
  return (
    <div className="logo">
      <img width="36" height="36" src="/icon-192.png" alt="" />
      {brand}
    </div>
  );
}
export function Print({ user }: { user: Identity }) {
  const [value, set] = useState("");
  useEffect(() => {
    void fingerprint(user).then(set);
  }, [user]);
  return <code className="fingerprint">{value}</code>;
}
export async function exit(db: Local, clear: boolean, keys?: Keys) {
  await navigator.locks.request("klipby-sync", async () => {
    const info = await readInstallation(db, keys);
    if (info?.state === "active") {
      try {
        await deviceApi(info).mutate("logout");
      } catch (e) {
        if (!clear && !(e instanceof ApiError && e.message === "session")) throw e;
      }
    }
    if (clear) await wipe(db);
    else if (info) {
      await changeState(db, info, "out");
      await audit(db, "logout");
    }
  });
  const channel = new BroadcastChannel("klipby");
  channel.postMessage("exit");
  channel.close();
  history.replaceState(null, "", "/");
  location.reload();
}
function App() {
  const appearance = useAppearance();
  const [local, setLocal] = useState<{ db: Local; user: Installation | null }>();
  const [locked, setLocked] = useState<{
    db: Local;
    item: Vault;
    pending?: ReturnType<typeof journal.parse>;
  }>();
  const [damaged, setDamaged] = useState<Local>();
  const [error, setError] = useState("");
  useEffect(() => {
    void (async () => {
      try {
        if (!isSecureContext || !crypto.subtle || !navigator.locks) throw new ApiError("storage");
        const db = await openLocal();
        try {
          const pending = await recoverPreparation(db);
          if (pending) {
            setLocked({ db, item: pending.next, pending });
            return;
          }
          const raw = await db.get("state", "installation");
          if (raw) {
            const item = storedInstallation.parse(raw);
            if ("v" in item) {
              setLocked({ db, item });
              return;
            }
          }
          const user = await readInstallation(db);
          if (
            !user &&
            ((await db.count("state")) > 0 || (await db.count("queue")) || (await db.count("clips")))
          )
            throw new ApiError("identity");
          setLocal({ db, user });
        } catch {
          if (!(await db.get("state", "rotation"))) setDamaged(db);
          setError(
            "No se pudo recuperar la identidad guardada. Reintenta antes de crear una nueva vinculación.",
          );
        }
      } catch {
        setError(
          "No se pudo abrir la copia local. Comprueba HTTPS, el almacenamiento y los permisos del navegador.",
        );
      }
    })();
  }, []);
  if (locked)
    return (
      <Locked
        item={locked.item}
        db={locked.db}
        pending={!!locked.pending}
        onOpen={async (keys, item) => {
          const { db, pending } = locked;
          if (pending) {
            await resume(db, pending, keys);
            location.reload();
            return;
          }
          const user = await readInstallation(db, keys);
          if (!user || JSON.stringify(user.vault) !== JSON.stringify(item))
            throw new ApiError("identity");
          if (user.state === "out") {
            try {
              await navigator.locks.request("klipby-sync", async () => {
                await authenticate(keys, user.space);
                await changeState(db, user, "active");
              });
            } catch (e) {
              if (e instanceof ApiError) throw e;
              throw new ApiError("offlineLogin");
            }
            history.replaceState(null, "", "/");
            user.state = "active";
            user.vault = { ...item, state: "active" };
          }
          setLocal({ db, user });
          setLocked(undefined);
        }}
      />
    );
  if (!local)
    return (
      <main className="boot">
        <Logo />
        {error ? (
          <>
            <p role="alert">{error}</p>
            <Diagnostics />
            <button onClick={() => location.reload()}>Reintentar</button>
            {damaged && (
              <ConfirmButton
                className="danger"
                title="Borrar datos locales"
                detail="Se eliminarán los datos, las claves y los cambios pendientes de este navegador. Esta acción es irreversible."
                action="Borrar y volver a vincular"
                onAccept={() => {
                  void navigator.locks
                    .request("klipby-sync", () => wipe(damaged))
                    .then(() => location.reload())
                    .catch((e) => setError(message(e)));
                }}
              >
                Borrar copia local y volver a vincular
              </ConfirmButton>
            )}
          </>
        ) : (
          <p>Abriendo tu espacio…</p>
        )}
      </main>
    );
  return (
    <>
      {local.user?.state === "active" ? (
        <Dashboard
          onLock={async () => {
            const item = storedInstallation.parse(await local.db.get("state", "installation"));
            if (!("v" in item)) throw new ApiError("identity");
            setLocked({ db: local.db, item });
            setLocal(undefined);
          }}
          appearance={appearance}
          db={local.db}
          user={local.user}
        />
      ) : (
        <Welcome {...local} appearance={appearance} />
      )}
      {appearance.temporary && (
        <p role="status" className="notice">
          El tema solo se conservará en esta pestaña.
        </p>
      )}
      <Update />
    </>
  );
}
function Welcome({
  db,
  user,
  appearance,
}: {
  db: Local;
  user: Installation | null;
  appearance: Appearance;
}) {
  const [protect, setProtect] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [info, setInfo] = useState<ReturnType<typeof status.parse>>();
  const [mode, setMode] = useState<"setup" | "recover" | "join">("join");
  const [name, setName] = useState("");
  const [code, setCode] = useState(invitation);
  const [waiting, setWaiting] = useState(user);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const check = useCallback(async () => {
    setChecking(true);
    try {
      const result = await post("status", status);
      setInfo(result);
      setError("");
      if (!invitation && result.setup) setMode("setup");
    } catch (e) {
      setInfo(undefined);
      setError(message(e));
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    void check();
  }, [check]);
  const enter = useCallback(
    async (account: Installation) => {
      await navigator.locks.request("klipby-sync", async () => {
        if ((await readInstallation(db, account.keys))?.keys.identity.id !== account.keys.identity.id)
          throw new ApiError("identity");
        await authenticate(account.keys, account.space);
        await changeState(db, account, "active");
      });
      void navigator.storage?.persist?.().catch(() => false);
      history.replaceState(null, "", "/");
      location.reload();
    },
    [db],
  );
  useEffect(() => {
    if (waiting?.state !== "waiting") return;
    let stopped = false,
      timer = 0;
    async function poll(account: Installation) {
      try {
        await enter(account);
      } catch (e) {
        if (stopped) return;
        setError(e instanceof ApiError && e.message === "pending" ? "" : message(e));
        if (!(e instanceof ApiError && ["unlinked", "revoked"].includes(e.message)))
          timer = window.setTimeout(
            () => poll(account),
            e instanceof ApiError && e.message === "pending" ? 4000 : 15000,
          );
      }
    }
    void poll(waiting);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waiting, enter]);
  async function join(pass?: string, recovery?: string) {
    if (!info || busy) return;
    setBusy(true);
    setError("");
    try {
      const secret = code.trim().split("#join=").pop();
      if (!keyId.safeParse(secret).success) throw new ApiError("invalidCode");
      await navigator.locks.request("klipby-sync", async () => {
        if (await db.get("state", "installation")) {
          location.reload();
          return;
        }
        const vault =
          pass && recovery ? await createVault(info.space, pass, recovery, "waiting") : undefined;
        const keys = vault && pass ? await unlock(vault, "phrase", pass) : await generateKeys();
        const account: Installation = { space: info.space, keys, state: "waiting" };
        await db.put("state", vault ?? account, "installation");
        if (vault) account.vault = vault;
        try {
          await mutate(mode, { identity: keys.identity, name, secret });
        } catch (e) {
          if (e instanceof ApiError) {
            await db.delete("state", "installation");
            throw e;
          }
        }
        if (vault) await audit(db, "enabled");
        invitation = "";
        setCode("");
        setWaiting(account);
      });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="welcome">
      <header className="flex items-center justify-between gap-2">
        <Logo />
        <div className="cluster">
          <span className="connection" data-online={Boolean(info)}>
            {info ? <Wifi /> : <WifiOff />}
            {checking ? "Conectando…" : info ? "Servidor disponible" : "Sin conexión"}
          </span>
          <ThemeButton appearance={appearance} />
        </div>
      </header>
      <main className="intro">
        <section className="pitch">
          <div className="illustration" aria-hidden="true">
            <div className="screen">
              <div />
              <div />
              <div />
            </div>
            <div className="phone">
              <div />
              <div />
            </div>
            <img src="/icon-192.png" alt="" />
          </div>
          <h1>
            Copia aquí.
            <br />
            <span>Pega donde quieras.</span>
          </h1>
          <p>
            Comparte textos entre tu ordenador y tu teléfono con cifrado de extremo a extremo en tu red
            local.
          </p>
        </section>
        <section className="panel entry">
          {waiting ? (
            <>
              <ShieldCheck className="hero-icon" />
              <h2>
                {waiting.state === "revoked"
                  ? "Dispositivo revocado"
                  : waiting.state === "out"
                    ? "Sesión cerrada"
                    : "Confirma tu dispositivo"}
              </h2>
              {waiting.state === "waiting" && (
                <>
                  <p>Compara esta huella con la que aparece en Dispositivos antes de aprobar.</p>
                  <Print user={waiting.keys.identity} />
                  {!error && (
                    <p className="waiting" role="status">
                      Esperando aprobación del administrador…
                    </p>
                  )}
                </>
              )}
              {waiting.state === "out" && (
                <button
                  className="primary"
                  onClick={() => void enter(waiting).catch((e) => setError(message(e)))}
                >
                  Iniciar sesión
                </button>
              )}
              <ConfirmButton
                className="danger"
                title="Borrar copia local"
                detail="Se eliminarán las claves, el borrador y los cambios pendientes. Necesitarás otra invitación para vincular este navegador."
                action="Borrar copia"
                onAccept={() => {
                  void exit(db, true, waiting.keys).catch((e) => setError(message(e)));
                }}
              >
                Borrar copia local
              </ConfirmButton>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!protect) void join();
              }}
            >
              <div className="glyph">
                <LockKeyhole />
              </div>
              <h2>
                {mode === "join"
                  ? "Vincular este dispositivo"
                  : mode === "setup"
                    ? "Configurar este servidor"
                    : "Recuperar administración"}
              </h2>
              <p>
                {mode === "join"
                  ? supportsMobileInvite(location)
                    ? "En el equipo administrador, abre Dispositivos y elige Vincular dispositivo."
                    : "En el perfil administrador de este equipo, abre Dispositivos y elige Generar enlace local."
                  : mode === "setup"
                    ? location.protocol === "http:"
                      ? "Usa el código de la terminal donde ejecutaste npm run dev. Este servidor solo funciona en este equipo."
                      : "Usa el código que generaste en el PC con npm run setup."
                    : "Usa el código de npm run recover. Se cerrarán las sesiones y, con 10 activos, se revocará al propietario anterior."}
              </p>
              <label>
                Nombre del dispositivo
                <input
                  required
                  maxLength={48}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. iPhone de casa"
                  autoComplete="off"
                />
              </label>
              <div className="secret">
                <label htmlFor="secret">
                  {mode === "join" ? "Código de invitación" : "Código del servidor"}
                </label>
                <div>
                  <input
                    id="secret"
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="none"
                    type={reveal ? "text" : "password"}
                    autoComplete="off"
                    required
                    placeholder="Pega el código aquí"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={reveal ? "Ocultar código" : "Mostrar código"}
                    onClick={() => setReveal(!reveal)}
                  >
                    {reveal ? <EyeOff /> : <Eye />}
                  </button>
                </div>
              </div>
              {protect ? (
                <CreateVault
                  busy={busy}
                  cancel={() => setProtect(false)}
                  submit={(pass, code) => void join(pass, code)}
                  confirm={mode === "join" ? "Proteger y solicitar" : "Proteger y continuar"}
                />
              ) : (
                <>
                  <button
                    type="button"
                    className="soft w-full"
                    disabled={busy || !info || !name.trim() || !code.trim()}
                    onClick={() => setProtect(true)}
                  >
                    <ShieldCheck />
                    Proteger con bóveda
                  </button>
                  <button
                    className="primary w-full"
                    disabled={busy || !info || !name.trim() || !code.trim()}
                  >
                    {busy ? "Preparando…" : mode === "join" ? "Solicitar vinculación" : "Continuar"}
                    <ArrowRight />
                  </button>
                  <small>
                    Si continúas sin bóveda, este perfil abrirá los clips automáticamente. Puedes
                    protegerlo después en Ajustes.
                  </small>
                </>
              )}
              {!protect && (info?.setup || info?.recover) && (
                <button
                  type="button"
                  className="link w-full"
                  onClick={() => {
                    setReveal(false);
                    setMode(mode === "join" ? (info.setup ? "setup" : "recover") : "join");
                    setCode("");
                  }}
                >
                  <ChevronLeft />
                  {mode !== "join"
                    ? "Vincular este dispositivo"
                    : info.setup
                      ? "Configurar este servidor"
                      : "Recuperar administración"}
                </button>
              )}
            </form>
          )}
          {error && <p role="alert">{error}</p>}
          {!info && !checking && (
            <button onClick={() => void check()}>
              <RefreshCw /> Reintentar
            </button>
          )}
          <div className="entry-help">
            <Diagnostics />
            <Install />
          </div>
        </section>
      </main>
    </div>
  );
}
shieldBackground();
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
