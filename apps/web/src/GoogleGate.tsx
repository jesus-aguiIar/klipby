import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { useEffect, useState } from "react";
import { ThemeButton, useAppearance } from "./appearance";
import { databaseName } from "./cloud";
import { auth } from "./firebase";
import { googleLogin } from "./google";
import { App, Logo } from "./main";
import { Update } from "./pwa";

export function GoogleGate() {
  const [user, setUser] = useState<User | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(
    () =>
      onAuthStateChanged(
        auth,
        (u) => {
          setUser(u?.providerData.some((provider) => provider.providerId === "google.com") ? u : null);
        },
        () => {
          setError("No se pudo comprobar tu sesión.");
          setUser(null);
        },
      ),
    [],
  );
  async function login() {
    setBusy(true);
    setError("");
    try {
      await googleLogin();
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== "auth/popup-closed-by-user")
        setError(
          code === "auth/popup-blocked"
            ? "Permite ventanas emergentes para Klipby."
            : code === "auth/unauthorized-domain"
              ? "Autoriza este dominio en Firebase."
              : "No se pudo iniciar sesión. Inténtalo de nuevo.",
        );
    } finally {
      setBusy(false);
    }
  }
  if (
    "webkit" in window &&
    (window as Window & { webkit?: { messageHandlers?: { klipby?: unknown } } }).webkit?.messageHandlers
      ?.klipby &&
    !user
  )
    return (
      <main className="boot">
        <Logo />
        <p>Usa tu navegador para entrar con Google.</p>
        <a href="/" target="_blank" rel="noopener noreferrer" className="link">
          Abrir Klipby en el navegador
        </a>
      </main>
    );
  if (user === undefined) return null;
  if (user) return <App key={user.uid} database={databaseName(user.uid)} />;
  return (
    <>
      <div className="welcome">
        <WelcomeHeader />
        <main className="intro">
          <section className="entry google-entry">
            <h1>Tus clips, en todos tus dispositivos</h1>
            <p>Usa la misma cuenta de Google en tu móvil y tu ordenador.</p>
            <button className="primary" onClick={() => void login()} disabled={busy}>
              {busy ? "Abriendo Google…" : "Continuar con Google"}
            </button>
            <small>Puedes proteger tu historial con una contraseña de Klipby desde Ajustes.</small>
            {error && <p role="alert">{error}</p>}
          </section>
        </main>
      </div>
      <Update />
    </>
  );
}
export async function logout() {
  await signOut(auth);
}

function WelcomeHeader() {
  const appearance = useAppearance();
  return (
    <header className="flex items-center justify-between">
      <Logo />
      <ThemeButton appearance={appearance} />
    </header>
  );
}
