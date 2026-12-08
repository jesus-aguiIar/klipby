import type { Device } from "@klipby/protocol";
import {
  ArrowDownToLine,
  CircleHelp,
  HardDrive,
  Keyboard,
  LogOut,
  MonitorSmartphone,
  Palette,
  ShieldCheck,
  SlidersHorizontal,
  Wifi,
} from "lucide-react";
import type { Appearance } from "./appearance";
import { Duration } from "./Clips";
import { ConfirmButton } from "./Confirm";
import { Rename } from "./Devices";
import type { Local } from "./local";
import { exit } from "./main";
import { supportsMobileInvite } from "./model";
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
  me?: Device;
  run: (fn: () => Promise<unknown>) => void;
  view: View;
  sync: Sync;
  db: Local;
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
  me,
  run,
  view,
  sync,
  db,
}: Options) {
  return (
    <div className="stack settings">
      <Security sync={sync} view={view} />
      <section className="panel section">
        <h2>
          <Palette />
          Apariencia
        </h2>
        <fieldset className="themes">
          <legend className="sr-only">Tema</legend>
          {[
            ["system", "Sistema"],
            ["light", "Claro"],
            ["dark", "Oscuro"],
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
        <Toggle label="Historial compacto" value={compact} change={setCompact} />
        <Toggle label="Texto monoespaciado" value={mono} change={setMono} />
      </section>
      <section className="panel section">
        <h2>
          <SlidersHorizontal />
          Edición y dispositivo
        </h2>
        <div className="setting">
          <label htmlFor="default-duration">Duración de los nuevos clips</label>
          <Duration id="default-duration" value={duration} onChange={setDuration} />
        </div>
        <Toggle label="Atajos de una tecla (N y /)" value={shortcutsEnabled} change={setShortcuts} />
        {me && (
          <>
            <h3>Nombre de este dispositivo</h3>
            <Rename api={sync.api} key={me.name} device={me} run={run} />
          </>
        )}
      </section>
      <section className="panel section">
        <h2>
          <HardDrive />
          Datos y aplicación
        </h2>
        {view.info ? (
          <>
            <div className="row">
              <small>
                {(view.info.used / 1048576).toLocaleString("es", { maximumFractionDigits: 2 })} de 512
                MiB en el servidor
              </small>
              <small>{view.queue.length} pendientes</small>
            </div>
            <progress
              aria-label="Espacio usado en el servidor"
              max={512 * 1048576}
              value={view.info.used}
            />
          </>
        ) : (
          <p>Esperando datos del servidor…</p>
        )}
        <button className="soft" onClick={() => run(() => sync.reset())}>
          <ArrowDownToLine />
          Volver a descargar el historial
        </button>
        <Diagnostics />
        <Install />
      </section>
      <section className="panel section">
        <h2>
          <ShieldCheck />
          Sesión y acceso local
        </h2>
        <div className="local-action">
          <p>
            {sync.user.vault
              ? "Cerrar sesión conserva la bóveda cifrada y requiere volver a iniciar sesión con el servidor."
              : "Cerrar sesión conserva los clips y las claves. Quien use este perfil podrá volver a entrar."}
          </p>
          <button className="soft" onClick={() => run(() => exit(db, false, sync.user.keys))}>
            <LogOut />
            Cerrar sesión
          </button>
        </div>
        <div className="local-action">
          <p>
            Borrar la copia elimina las claves y los borradores de este navegador. Tendrás que volver a
            vincularlo.
          </p>
          <ConfirmButton
            className="danger"
            title="Borrar copia local"
            detail={`Se eliminarán tus claves, el borrador y los cambios pendientes (${view.queue.length}). Si es tu único dispositivo, podrías perder el acceso a los textos.`}
            action="Borrar copia"
            onAccept={() => run(() => exit(db, true, sync.user.keys))}
          >
            Borrar copia local
          </ConfirmButton>
        </div>
      </section>
      <small>Klipby · Versión 1.0.0</small>
    </div>
  );
}
const questions = [
  [
    "¿Cómo protejo esta copia?",
    "En Ajustes, activa Bóveda cifrada en cada dispositivo. Anota la clave de recuperación fuera del navegador. Abre el candado y pulsa Bloquear bóveda para bloquear todas las pestañas. Cerrar sesión requiere conectarse para volver a entrar.",
  ],
  [
    "¿Qué hace un clip sensible?",
    "En Duración elige Sensible · 5 min. Se oculta en el historial, no aparece al buscar su contenido y puedes mostrarlo durante 15 segundos. El plazo empieza al guardar. El portapapeles y el borrador no se borran automáticamente al vencer el clip.",
  ],
  [
    "¿Cómo paso un texto a otro dispositivo?",
    "Pega o escribe el texto y pulsa Guardar. Abre Clips en el otro dispositivo y pulsa Copiar. Toca la nube verde junto al vencimiento para ver qué equipos han recibido esa versión.",
  ],
  [
    "¿Cómo copio varios clips a la vez?",
    "Usa Seleccionar en el historial, marca los textos y pulsa Copiar selección. Se unirán con saltos de línea en el orden que ves. Al cambiar de filtro se cancela la selección.",
  ],
  [
    "¿Cómo elimino varios clips?",
    "En el historial, pulsa Seleccionar y marca los clips que quieras eliminar. Para vaciar el historial completo, pulsa Seleccionar sin filtros ni clips marcados. Los favoritos se conservan por defecto.",
  ],
  [
    "¿Qué pasa si el servidor está apagado?",
    "Los cambios se guardan cifrados aquí. Abre Klipby cuando el servidor vuelva a estar disponible para enviarlos. La duración cuenta desde que guardas el texto.",
  ],
  [
    "¿Se borran los favoritos al caducar?",
    "Sí. La estrella facilita encontrar un clip y conserva su fecha de vencimiento. Para guardarlo indefinidamente, edítalo y elige Sin caducidad.",
  ],
  [
    "¿Quién puede leer mis clips?",
    "Los navegadores vinculados guardan sus propias claves. El servidor conoce dispositivos, fechas y tamaños aproximados. Revocar el acceso impide recibir nuevos textos, pero las copias anteriores pueden permanecer.",
  ],
  [
    "¿Puede una extensión leer mis clips?",
    "Una extensión con permiso para leer esta página puede ver los textos abiertos. Usa un perfil exclusivo sin extensiones y revisa el historial y la sincronización del portapapeles del sistema.",
  ],
  [
    "¿Qué hago si roban mi perfil del navegador?",
    "Desde un equipo de confianza, revoca el dispositivo en Dispositivos. Si era el propietario, recupera la administración desde el servidor y revoca el perfil anterior. Cambia los secretos que hayas copiado. La revocación no borra copias previas.",
  ],
  [
    "¿Qué hago si pierdo el acceso?",
    "Conserva al menos un dispositivo con todos los textos. En el servidor, npm run recover permite recuperar la administración. Si olvidaste la frase, usa la clave de recuperación con la copia local intacta. Sin claves ni una copia vinculada que pueda abrir tus clips, no se pueden recuperar.",
  ],
];
export function Help() {
  const localOnly = !supportsMobileInvite(location);
  return (
    <div className="stack help">
      <section className="panel section">
        <h2>
          <CircleHelp />
          Preguntas frecuentes
        </h2>
        {questions.map(([question, answer]) => (
          <details key={question}>
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </section>
      <section className="panel section">
        <h2>
          <Keyboard />
          Atajos de teclado
        </h2>
        {[
          ["Ir al editor", "N"],
          ["Buscar en el historial", "/"],
          [
            "Guardar desde el editor",
            /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ + Intro" : "Ctrl + Intro",
          ],
          ["Limpiar la búsqueda", "Esc"],
        ].map(([label, key]) => (
          <div className="row shortcut" key={key}>
            {label}
            <kbd>{key}</kbd>
          </div>
        ))}
        <small>
          N y / funcionan en Clips cuando no estás escribiendo. Puedes desactivarlos en Ajustes.
        </small>
      </section>
      <section className="panel section">
        <h2>
          <MonitorSmartphone />
          Vincular otro dispositivo
        </h2>
        {localOnly ? (
          <>
            <p>Esta dirección solo funciona en este equipo. Puedes vincular otro navegador o perfil.</p>
            <ol>
              <li>
                En el perfil administrador, abre <strong>Dispositivos</strong> y pulsa{" "}
                <strong>Generar enlace local</strong>.
              </li>
              <li>Abre el enlace en el otro perfil y solicita la vinculación.</li>
              <li>Compara las huellas en ambos perfiles y aprueba la solicitud si coinciden.</li>
            </ol>
            <small>
              Para usar otro equipo, una tableta o un móvil Android o iOS, configura HTTPS en tu red
              local y abre la dirección de red de Klipby.
            </small>
          </>
        ) : (
          <>
            <ol>
              <li>
                Conecta ambos dispositivos a la misma red. Comprueba que el navegador reconoce el
                certificado HTTPS de Klipby.
              </li>
              <li>
                En el dispositivo administrador, abre <strong>Dispositivos</strong> y pulsa{" "}
                <strong>Vincular dispositivo</strong>.
              </li>
              <li>
                Escanea el QR con la cámara o abre el enlace de invitación en el otro dispositivo.
                Solicita la vinculación.
              </li>
              <li>Compara las huellas en ambos dispositivos y aprueba la solicitud si coinciden.</li>
            </ol>
            <small>
              Si el QR abre otro navegador, pega el enlace completo en el campo de invitación de la app o
              del perfil que quieras vincular.
            </small>
          </>
        )}
      </section>
      <section className="panel section help-connection">
        <h2>
          <Wifi />
          Conexión e instalación
        </h2>
        <p>
          Si tus clips no llegan, comprueba que el servidor esté encendido y que ambos equipos usen la
          misma red.
        </p>
        <Diagnostics />
        <Install />
      </section>
    </div>
  );
}
