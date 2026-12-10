import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { useEffect, useRef, useState } from "react";
import { ThemeButton, useAppearance } from "./appearance";
import { auth, databaseName } from "./firebase";
import { googleLogin } from "./google";
import { type Message, t } from "./i18n";
import { LanguagePicker } from "./LanguagePicker";
import { App, Logo } from "./main";
import { Update } from "./pwa";

export function GoogleGate() {
  const [user, setUser] = useState<User | null>();
  const [slowStart, setSlowStart] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message | "">("");
  const attempt = useRef(0);
  const popupTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const startupTimer = window.setTimeout(() => setSlowStart(true), 8000);
    const unsubscribe = onAuthStateChanged(
      auth,
      (u) => {
        clearTimeout(startupTimer);
        if (u?.providerData.some((provider) => provider.providerId === "google.com")) {
          attempt.current++;
          clearTimeout(popupTimer.current);
          setBusy(false);
          setError("");
          setUser(u);
        } else setUser(null);
      },
      () => {
        clearTimeout(startupTimer);
        setError("No se pudo comprobar tu sesión.");
        setUser(null);
      },
    );
    return () => {
      unsubscribe();
      attempt.current++;
      clearTimeout(startupTimer);
      clearTimeout(popupTimer.current);
    };
  }, []);
  async function login() {
    const id = ++attempt.current;
    clearTimeout(popupTimer.current);
    if (!navigator.onLine) {
      setError("Conéctate a internet para entrar con Google.");
      setBusy(false);
      return;
    }
    setBusy(true);
    setError("");
    popupTimer.current = window.setTimeout(() => {
      if (id !== attempt.current) return;
      setError("Si Google está abierto, continúa allí. Si no se abrió, vuelve a intentarlo.");
      setBusy(false);
    }, 10000);
    try {
      await googleLogin();
    } catch (e) {
      if (id === attempt.current) setError(loginError(e));
    } finally {
      if (id === attempt.current) {
        clearTimeout(popupTimer.current);
        setBusy(false);
      }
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
        <div className="row">
          <Logo />
          <LanguagePicker />
        </div>
        <p>{t("Usa tu navegador para entrar con Google.")}</p>
        <a href="/" target="_blank" rel="noopener noreferrer" className="link">
          {t("Abrir Klipby en el navegador")}
        </a>
      </main>
    );
  if (user === undefined)
    return slowStart ? (
      <main className="boot">
        <div className="row">
          <Logo />
          <LanguagePicker />
        </div>
        <p role="status">{t("Está tardando en abrirse la sesión. Comprueba tu conexión.")}</p>
        <button onClick={() => location.reload()}>{t("Volver a cargar")}</button>
      </main>
    ) : null;
  if (user) return <App key={user.uid} database={databaseName(user.uid)} />;
  return (
    <>
      <div className="welcome">
        <WelcomeHeader />
        <main className="intro">
          <section className="entry google-entry">
            <h1>{t("Tus clips, en todos tus dispositivos")}</h1>
            <p>{t("Usa la misma cuenta de Google en tu móvil y tu ordenador.")}</p>
            <button className="primary" onClick={() => void login()} disabled={busy} aria-busy={busy}>
              {busy ? t("Abriendo Google…") : t("Continuar con Google")}
            </button>
            <small>
              {t("Puedes proteger tu historial con una contraseña de Klipby desde Ajustes.")}
            </small>
            {error && <p role="alert">{t(error)}</p>}
          </section>
        </main>
      </div>
      <Update />
    </>
  );
}
function loginError(error: unknown): Message {
  switch ((error as { code?: string } | null)?.code) {
    case "auth/popup-blocked":
      return "El navegador bloqueó la ventana de Google. Permite las ventanas emergentes para Klipby y vuelve a intentarlo.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Se cerró la ventana de Google. Puedes volver a entrar.";
    case "auth/network-request-failed":
    case "auth/timeout":
      return "Google no respondió. Comprueba tu conexión y vuelve a intentarlo.";
    case "auth/web-storage-unsupported":
      return "El navegador impide guardar la sesión. Revisa los permisos de almacenamiento del sitio.";
    case "auth/unauthorized-domain":
      return "Este dominio no está autorizado para entrar con Google.";
    default:
      return "No se pudo iniciar sesión. Inténtalo de nuevo.";
  }
}
export async function logout() {
  await signOut(auth);
}

function WelcomeHeader() {
  const appearance = useAppearance();
  return (
    <header className="flex items-center justify-between">
      <Logo />
      <div className="welcome-tools">
        <ThemeButton appearance={appearance} />
        <LanguagePicker />
      </div>
    </header>
  );
}
