import { name as deviceName } from "@klipby/protocol";
import { ArrowRight, Fingerprint, Layers, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { message } from "./api";
import { type Appearance, ThemeButton } from "./appearance";
import { createBrowser } from "./browser";
import { t } from "./i18n";
import { LanguagePicker } from "./LanguagePicker";

import type { Installation, Local } from "./local";
import { Logo } from "./main";
import { CreateVault } from "./VaultPanel";
import { createVault, enableQuick, quickKind, type Vault } from "./vault";

export function BrowserWelcome({
  db,
  appearance,
  open,
}: {
  db: Local;
  appearance: Appearance;
  open: (user: Installation) => void;
}) {
  const [name, setName] = useState("");
  const [protect, setProtect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{ vault: Vault; pass: string }>();
  const kind = quickKind();
  const fallback = matchMedia("(pointer: coarse)").matches ? t("Mi móvil") : t("Mi equipo");
  const parsed = deviceName.safeParse(name.trim() || fallback);
  async function start(phrase?: string, code?: string, quick = false) {
    if (!parsed.success || busy) return;
    setBusy(true);
    setError("");
    try {
      let next = pending;
      if (phrase && code) {
        next = { vault: await createVault(crypto.randomUUID(), phrase, code), pass: phrase };
        if (kind) {
          setPending(next);
          return;
        }
      }
      if (next && quick) {
        try {
          next = { ...next, vault: await enableQuick(next.vault, next.pass) };
        } catch {
          setError(
            t(
              "No se pudo activar el acceso rápido. Puedes reintentar o continuar con tu contraseña y configurarlo después en Ajustes.",
            ),
          );
          return;
        }
      }
      const user = await createBrowser(db, parsed.data, next);
      open(user);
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
        <div className="welcome-tools">
          <ThemeButton appearance={appearance} />
          <LanguagePicker />
        </div>
      </header>
      <main className="intro">
        <div className="bridge" aria-hidden="true">
          <span>{pending ? <Fingerprint /> : protect ? <ShieldCheck /> : <Layers />}</span>
        </div>
        <section className="entry">
          {pending ? (
            <>
              <h1>{t("Abre tu bóveda más rápido")}</h1>
              <p>
                {kind === "keychain"
                  ? t("Usa el Llavero del Mac.")
                  : t(
                      "Usa una llave de acceso compatible con la huella, el rostro o el PIN del sistema.",
                    )}{" "}
                {t("Conserva tu contraseña por si cambias de dispositivo.")}
              </p>
              <button
                className="primary"
                disabled={busy}
                onClick={() => void start(undefined, undefined, true)}
              >
                <Fingerprint />
                {kind === "keychain" ? t("Activar Llavero del Mac") : t("Añadir llave de acceso")}
              </button>
              <button disabled={busy} onClick={() => void start()}>
                {t("Continuar con mi contraseña")}
              </button>
            </>
          ) : protect ? (
            <>
              <h1>{t("Protege tus clips")}</h1>
              <p>
                {t(
                  "Elige una contraseña para desbloquear Klipby aquí. Cada dispositivo puede tener la suya.",
                )}
              </p>
              <CreateVault
                busy={busy}
                cancel={() => {
                  setProtect(false);
                  setError("");
                }}
                submit={(pass, code) => void start(pass, code)}
                confirm={kind ? t("Continuar") : t("Abrir mis clips")}
              />
            </>
          ) : (
            <>
              <h1>{t("Tus clips, en todos tus dispositivos")}</h1>
              <p>{t("Guarda tus clips en este navegador.")}</p>
              <label>
                {t("Nombre del dispositivo")}{" "}
                <input
                  maxLength={48}
                  placeholder={fallback}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="off"
                />
              </label>
              {!parsed.success && <small role="alert">{t("Revisa el nombre del dispositivo.")}</small>}
              <button
                className="primary"
                disabled={busy || !parsed.success}
                onClick={() => setProtect(true)}
              >
                <ShieldCheck />
                {t("Proteger con bóveda")}
              </button>
              <div className="local-choice">
                <button className="soft" disabled={busy || !parsed.success} onClick={() => void start()}>
                  {t("Continuar sin bóveda")} <ArrowRight />
                </button>
                <small>
                  {t(
                    "Tus clips seguirán cifrados, pero cualquier persona que abra Klipby aquí podrá leerlos sin contraseña.",
                  )}
                </small>
              </div>
            </>
          )}
          {busy && <small role="status">{t("Preparando el espacio…")}</small>}
          {error && <p role="alert">{error}</p>}
        </section>
      </main>
      <footer className="privacy-caption">
        <ShieldCheck />
        {t("Cifrado en cada dispositivo")}
      </footer>
    </div>
  );
}
