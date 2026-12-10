import { Download, FileLock2, FolderOpen, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, message } from "./api";
import {
  type Archive,
  decryptBackup,
  encryptBackup,
  maxFile,
  planImport,
  restoreArchive,
  snapshot,
} from "./backup";
import type { Sync } from "./sync";
import { strong } from "./vault";

const secret = {
  type: "password",
  spellCheck: false,
  autoComplete: "off",
  autoCapitalize: "none",
  maxLength: 256,
  required: true,
} as const;
type Mode = "export" | "import";

export function Backups({ sync }: { sync: Sync }) {
  const [mode, setMode] = useState<Mode>();
  const [pass, setPass] = useState(""),
    [repeat, setRepeat] = useState("");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [review, setReview] = useState<{ data: Archive; plan: ReturnType<typeof planImport> }>();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!review) return;
    const timer = window.setTimeout(
      () => {
        setReview(undefined);
        setError("La revisión caducó por seguridad. Vuelve a abrir la copia.");
      },
      5 * 60 * 1000,
    );
    return () => clearTimeout(timer);
  }, [review]);
  function reset(next?: Mode) {
    setPass("");
    setRepeat("");
    setError("");
    setNotice("");
    setReview(undefined);
    setFile(undefined);
    setMode(next);
  }
  async function proceed() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!(await sync.draftReady())) throw new ApiError("draft");
      if (review) {
        const result = await restoreArchive(sync, review.data, review.plan);
        reset();
        setNotice(
          `${result.clips.length === 1 ? "Se añadió 1 clip." : `Se añadieron ${result.clips.length} clips.`}${result.restore ? " Borrador recuperado en el editor." : ""}`,
        );
        return;
      }
      if (mode === "export") {
        if (!strong(pass) || pass !== repeat) throw new ApiError("weakBackup");
        const data = await snapshot(sync.db, sync.user, sync.now());
        const blob = await encryptBackup(data, pass);
        if (!active.current) return;
        const url = URL.createObjectURL(blob),
          link = document.createElement("a");
        link.href = url;
        link.download = `Klipby-${new Date().toISOString().slice(0, 10)}.klipby`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
        reset();
        setNotice(
          `Copia preparada con ${data.clips.length} ${data.clips.length === 1 ? "clip" : "clips"}${data.draft ? " y el borrador" : ""}. Comprueba la descarga y guarda la contraseña aparte.`,
        );
        return;
      }
      const data = file ? await decryptBackup(file, pass) : null;
      if (!data || !active.current) return;
      const existing = await snapshot(sync.db, sync.user, sync.now());
      setPass("");
      setReview({ data, plan: planImport(data, existing, sync.now()) });
    } catch (e) {
      setError(
        e instanceof ApiError
          ? message(e)
          : "No se pudo verificar la copia o el almacenamiento. Conserva el archivo y vuelve a intentarlo.",
      );
    } finally {
      setBusy(false);
    }
  }
  const exporting = mode === "export";
  const plan = review?.plan;
  return (
    <section className="panel section backup-panel">
      <h2>
        <FileLock2 />
        Copias cifradas
      </h2>
      {!mode ? (
        <>
          <p>Exporta tus clips y tu borrador antes de cambiar de navegador.</p>
          <div className="cluster vault-actions">
            <button className="soft" onClick={() => reset("export")}>
              <Download />
              Exportar copia
            </button>
            <button className="soft" onClick={() => reset("import")}>
              <Upload />
              Importar copia
            </button>
          </div>
        </>
      ) : (
        <form
          className="vault-fields"
          onSubmit={(e) => {
            e.preventDefault();
            void proceed();
          }}
        >
          <h3>{exporting ? "Exportar copia" : "Importar copia"}</h3>
          {review && plan ? (
            <>
              <p>
                <strong>
                  {plan.clips.length === 1 ? "1 clip nuevo" : `${plan.clips.length} clips nuevos`}
                </strong>{" "}
                · {plan.duplicates === 1 ? "1 repetido" : `${plan.duplicates} repetidos`} ·{" "}
                {plan.expired === 1 ? "1 vencido" : `${plan.expired} vencidos`}
              </p>
              <small>Los clips actuales se conservarán. Se omiten los repetidos y los vencidos.</small>
              {review.data.draft && (
                <small>
                  {plan.restore
                    ? "El borrador se abrirá como texto nuevo en el editor."
                    : "Se conserva tu borrador actual. Para recuperar el de la copia, deja el editor vacío e importa de nuevo."}
                </small>
              )}
              {sync.view().direct?.active && plan.clips.length > 0 && (
                <p className="notice">
                  Los equipos conectados recibirán los nuevos clips. El borrador permanece en este
                  navegador.
                </p>
              )}
              {(plan.clips.length > 0 || plan.restore) && (
                <button disabled={busy} className="primary">
                  Añadir al historial
                </button>
              )}
            </>
          ) : (
            <>
              {exporting && (
                <small>
                  Elige una contraseña para este archivo y guárdala aparte. Necesitas al menos 14
                  caracteres y 6 distintos. Para importarlo se usa la contraseña del archivo.
                </small>
              )}
              {mode === "import" && (
                <label className="file-field">
                  <span>
                    <FolderOpen />
                    {file?.name ?? "Elegir archivo .klipby"}
                  </span>
                  <input
                    type="file"
                    required
                    aria-label="Archivo de copia"
                    accept=".klipby,application/octet-stream"
                    disabled={busy}
                    onChange={(e) => {
                      const next = e.target.files?.[0];
                      setError("");
                      setFile(undefined);
                      if (next && next.size > maxFile) {
                        setError(message(new ApiError("backupSize")));
                        return;
                      }
                      setFile(next);
                    }}
                  />
                </label>
              )}
              <label>
                Contraseña de la copia
                <input
                  {...secret}
                  disabled={busy}
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                />
              </label>
              {exporting && (
                <label>
                  Repetir contraseña
                  <input
                    {...secret}
                    disabled={busy}
                    value={repeat}
                    onChange={(e) => setRepeat(e.target.value)}
                  />
                </label>
              )}
              {exporting && repeat && repeat !== pass && (
                <small role="alert">Las contraseñas aún no coinciden.</small>
              )}
              <button
                className="primary"
                disabled={
                  busy ||
                  (exporting && (!strong(pass) || repeat !== pass)) ||
                  (mode === "import" && !file)
                }
              >
                {exporting ? "Descargar copia cifrada" : "Revisar contenido"}
              </button>
            </>
          )}
          <button type="button" disabled={busy} onClick={() => reset()}>
            {review && !plan?.clips.length && !plan?.restore ? "Listo" : "Cancelar"}
          </button>
        </form>
      )}
      {busy && <small role="status">Procesando en este navegador…</small>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
