import {
  ChevronDown,
  CircleHelp,
  HardDrive,
  Keyboard,
  Palette,
  SlidersHorizontal,
  Wifi,
} from "lucide-react";
import { useId, useState } from "react";
import type { Appearance } from "./appearance";
import { Backups } from "./Backups";
import { Duration } from "./Clips";
import { configured } from "./cloudConfig";
import { t } from "./i18n";
import { modifier, touchInput } from "./input";
import { PageLink } from "./navigation";
import { Diagnostics, Install } from "./pwa";
import type { Sync, View } from "./sync";
import { Security } from "./VaultPanel";

function Toggle({
  value,
  change,
  label,
}: {
  value: boolean;
  change: (value: boolean) => void;
  label: string;
}) {
  return (
    <label className="setting">
      {label}
      <input
        type="checkbox"
        role="switch"
        aria-checked={value}
        checked={value}
        onChange={(e) => change(e.target.checked)}
      />
    </label>
  );
}
type Options = {
  appearance: Appearance;
  mono: boolean;
  setMono: (v: boolean) => void;
  compact: boolean;
  setCompact: (v: boolean) => void;
  shortcutsEnabled: boolean;
  setShortcuts: (v: boolean) => void;
  duration: number;
  setDuration: (v: number) => void;
  view: View;
  sync: Sync;
};
export function Settings({
  appearance,
  mono,
  setMono,
  compact,
  setCompact,
  shortcutsEnabled,
  setShortcuts,
  duration,
  setDuration,
  view,
  sync,
}: Options) {
  return (
    <div className="stack settings">
      <Security sync={sync} />
      <Backups sync={sync} />
      <section className="panel section sync-settings">
        <div className="row">
          <h2>
            <Wifi />
            {t("Sincronización")}
          </h2>
          <small className="secured">
            {!configured ? t("Sin configurar") : view.direct?.active ? "Google" : t("Local")}
          </small>
        </div>
        <p>
          {configured
            ? t("Usa la misma cuenta de Google en todos tus equipos.")
            : t("Solo en este navegador.")}
        </p>
        <PageLink className="link" page="devices">
          {t("Gestionar dispositivos")}
        </PageLink>
      </section>
      <section className="panel section">
        <h2>
          <Palette />
          {t("Apariencia")}
        </h2>
        <fieldset className="themes">
          <legend className="sr-only">{t("Tema")}</legend>
          {[
            ["system", t("Sistema")],
            ["light", t("Claro")],
            ["dark", t("Oscuro")],
          ].map(([value, label]) => (
            <label key={value} data-preview={value}>
              <span className="preview" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className="option-name">
                <input
                  type="radio"
                  name="theme"
                  value={value}
                  checked={appearance.theme === value}
                  onChange={() => appearance.choose(value)}
                />
                {label}
              </span>
            </label>
          ))}
        </fieldset>
        <Toggle label={t("Historial compacto")} value={compact} change={setCompact} />
        <Toggle label={t("Texto monoespaciado")} value={mono} change={setMono} />
      </section>
      <section className="panel section">
        <h2>
          <SlidersHorizontal />
          {t("Edición")}
        </h2>
        <div className="setting">
          <label htmlFor="default-duration">{t("Duración de los nuevos clips")}</label>
          <Duration id="default-duration" value={duration} onChange={setDuration} />
        </div>
        <Toggle
          label={t("Atajos de una tecla (N y /)")}
          value={shortcutsEnabled}
          change={setShortcuts}
        />
      </section>
      <section className="panel section">
        <h2>
          <HardDrive />
          {t("Datos y aplicación")}
        </h2>
        <p>
          {t(
            "Antes de borrar los datos del navegador, exporta una copia para conservar tus borradores y cambios pendientes.",
          )}
        </p>
        <Diagnostics />
        <Install />
      </section>
      <small>{t("Klipby · Versión 1.0.0")}</small>
    </div>
  );
}
const questions = [
  [
    "¿Qué hace un clip sensible?",
    "Se oculta y caduca en 5 minutos. Puedes verlo durante 15 segundos. El portapapeles no se borra.",
  ],
  [
    "¿Cómo copio varios clips a la vez?",
    "Pulsa Seleccionar, toca los clips y usa el icono de copiar en la barra inferior. Copia los sensibles por separado.",
  ],
  [
    "¿Cómo elimino varios clips?",
    "Pulsa Seleccionar y toca los clips. La casilla inferior marca todos los resultados, incluso los que aún no ves. Pulsa la papelera y confirma.",
  ],
  [
    "¿Se borran los favoritos al caducar?",
    "Sí. Para conservar un favorito, elige Sin caducidad al editarlo.",
  ],
  [
    "¿Puede una extensión leer mis clips?",
    "Sí, si tiene acceso a esta página mientras lees tus clips. Limita sus permisos.",
  ],
] as const;
const privateQuestions = [
  [
    "¿Cómo vinculo otro dispositivo?",
    "Abre Klipby e inicia sesión con la misma cuenta de Google. Si activaste la bóveda, usa su contraseña original o tu clave de recuperación.",
  ],
  [
    "¿Cuándo llegan los clips?",
    "Pulsa Guardar. El clip aparecerá en los demás equipos cuando tengan conexión y Klipby esté desbloqueado. Los borradores se quedan aquí.",
  ],
  [
    "¿Por qué no se conectan?",
    "Comprueba que usas la misma cuenta. Pulsa la flecha de sincronización en la barra superior.",
  ],
  [
    "¿Qué protege la bóveda?",
    "Tus clips ya se guardan cifrados. La bóveda añade una contraseña de Klipby para abrir el historial. Si la bloqueas, tus clips se ocultan y la sincronización se pausa.",
  ],
  [
    "¿Cómo recupero mis clips en un equipo nuevo?",
    "Entra con la misma cuenta de Google. Si activaste la bóveda, usa su contraseña original o la clave de recuperación. Para recuperar un borrador local, importa una copia que lo incluya.",
  ],
  [
    "¿Y si olvido la contraseña de la bóveda?",
    "Pulsa «Usar clave de recuperación» e introduce la que guardaste al activar la bóveda. Si pierdes ambas, para recuperar tus clips necesitarás un equipo que aún puedas desbloquear o una copia exportada y su contraseña.",
  ],
  [
    "¿Qué guarda Klipby en el servidor?",
    "Clips y nombres cifrados. Sin bóveda, Firebase también guarda la clave que permite leerlos.",
  ],
  [
    "¿Qué pasa si pierdo un dispositivo?",
    "Revisa el acceso en tu cuenta de Google. Cerrar sesión no borra las copias que ya recibió el equipo.",
  ],
] as const;
function Question({ question, answer }: { question: string; answer: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="faq">
      <button aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
        {question}
        <ChevronDown />
      </button>
      <div id={id} aria-hidden={!open} className="answer">
        <div>
          <p>{answer}</p>
        </div>
      </div>
    </div>
  );
}
export function Help() {
  return (
    <div className="stack help">
      <section className="panel section">
        <h2>
          <CircleHelp />
          {t("Preguntas frecuentes")}
        </h2>
        {[...privateQuestions, ...questions].map(([question, answer]) => (
          <Question key={question} question={t(question)} answer={t(answer)} />
        ))}
      </section>
      <section className="panel section">
        <h2>
          <Keyboard />
          {touchInput ? t("Atajos con teclado externo") : t("Atajos de teclado")}
        </h2>
        {[
          [t("Ir al editor"), "N"],
          [t("Buscar en el historial"), "/"],
          [t("Guardar desde el editor"), t("{modifier} + Intro", { modifier })],
          [t("Limpiar la búsqueda"), "Esc"],
        ].map(([label, key]) => (
          <div className="row shortcut" key={key}>
            {label}
            <kbd>{key}</kbd>
          </div>
        ))}
        <small>
          {t("N y / funcionan en Clips cuando no estás escribiendo. Puedes desactivarlos en Ajustes.")}
        </small>
      </section>
      <section className="panel section help-connection">
        <h2>
          <Wifi />
          {t("Conexión e instalación")}
        </h2>
        <Diagnostics />
        <Install />
      </section>
    </div>
  );
}
