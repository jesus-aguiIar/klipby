import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { ApiError } from "./api";
import { useAppearance } from "./appearance";
import { BrowserWelcome } from "./BrowserWelcome";
import { createBrowser } from "./browser";
import { configured } from "./cloudConfig";
import { languageState, subscribeLanguage, t } from "./i18n";
import { LanguagePicker } from "./LanguagePicker";
import { type Installation, type Local, openLocal, readInstallation, storedInstallation } from "./local";
import { recoverPreparation } from "./migration";
import { Diagnostics, Update } from "./pwa";
import { Locked } from "./VaultPanel";
import type { Vault } from "./vault";
import "@fontsource-variable/inter/index.css";
import "./styles.css";

const Dashboard = lazy(async () => ({ default: (await import("./Dashboard")).Dashboard }));
export const brand = "Klipby";
export function Logo() {
  return (
    <div className="logo">
      <span className="brand-mark" aria-hidden="true" />
      <span className="brand-name">{brand}</span>
    </div>
  );
}
export function App({ database }: { database?: string }) {
  const appearance = useAppearance();
  const [local, setLocal] = useState<{ db: Local; user: Installation | null }>();
  const [locked, setLocked] = useState<{
    db: Local;
    item: Vault;
  }>();

  const [error, setError] = useState("");
  useEffect(() => {
    void (async () => {
      try {
        if (!isSecureContext || !crypto.subtle || !navigator.locks) throw new ApiError("storage");
        const db = await openLocal(database);
        try {
          await recoverPreparation(db);
          const raw = await db.get("state", "installation");
          if (raw) {
            const item = storedInstallation.parse(raw);
            if ("v" in item) {
              setLocked({ db, item });
              return;
            }
          }
          let user = await readInstallation(db);
          if (!user && ((await db.count("state")) > 0 || (await db.count("clips"))))
            throw new ApiError("identity");
          if (!user && database)
            user = await navigator.locks.request(
              `init:${database}`,
              async () =>
                (await readInstallation(db)) ??
                (await createBrowser(
                  db,
                  matchMedia("(pointer: coarse)").matches ? t("Mi móvil") : t("Mi ordenador"),
                )),
            );
          setLocal({ db, user });
        } catch {
          setError(
            t(
              "No se pudo abrir el historial cifrado. Conserva los datos del sitio y vuelve a intentarlo.",
            ),
          );
        }
      } catch {
        setError(
          t(
            "No se pudo abrir la copia local. Comprueba HTTPS, el almacenamiento y los permisos del navegador.",
          ),
        );
      }
    })();
  }, [database]);
  if (locked)
    return (
      <Locked
        item={locked.item}
        db={locked.db}
        onOpen={async (keys, item) => {
          const { db } = locked;
          const user = await readInstallation(db, keys);
          if (!user || JSON.stringify(user.vault) !== JSON.stringify(item))
            throw new ApiError("identity");
          setLocal({ db, user });
          setLocked(undefined);
        }}
      />
    );
  if (!local && !error) return null;
  if (!local)
    return (
      <main className="boot">
        <div className="row">
          <Logo />
          <LanguagePicker />
        </div>
        <p role="alert">{error}</p>
        <Diagnostics />
        <button onClick={() => location.reload()}>{t("Reintentar")}</button>
      </main>
    );
  return (
    <>
      {local.user ? (
        <Suspense fallback={null}>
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
        </Suspense>
      ) : (
        <BrowserWelcome
          db={local.db}
          appearance={appearance}
          open={(user) => setLocal({ db: local.db, user })}
        />
      )}
      {appearance.temporary && (
        <p role="status" className="notice">
          {t("El tema solo se conservará en esta pestaña.")}
        </p>
      )}
      {!local.user && <Update />}
    </>
  );
}
const root = document.getElementById("root");
const GoogleGate = lazy(async () => ({ default: (await import("./GoogleGate")).GoogleGate }));
function LocalizedApp() {
  useSyncExternalStore(subscribeLanguage, languageState);
  return configured ? (
    <Suspense fallback={null}>
      <GoogleGate />
    </Suspense>
  ) : (
    <App />
  );
}
export function mount() {
  if (root) createRoot(root).render(<LocalizedApp />);
}
