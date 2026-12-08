import { type Clip, clipText, type Device, expired, receipts, textBytes } from "@klipby/protocol";
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ClipboardPaste,
  Clock3,
  CloudCheck,
  Copy,
  CornerDownLeft,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Link2,
  ListChecks,
  LockKeyhole,
  MonitorSmartphone,
  PenLine,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { message } from "./api";
import { ConfirmButton, ConfirmPopover } from "./Confirm";
import { clearHeld, type Draft, heldDraft, holdDraft, readDraft, writeDraft } from "./local";
import {
  baseOf,
  type Card,
  durations,
  filterCards,
  isLink,
  modify,
  newChange,
  type Order,
  type Queued,
  sensitiveDuration,
} from "./model";
import { Popover } from "./Popover";
import { Select } from "./Select";
import type { Sync, View } from "./sync";

const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
const dateFormat = new Intl.DateTimeFormat("es", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
export function When({ time }: { time: number | null }) {
  return time === null ? "Sin caducidad" : dateFormat.format(time);
}
export function Duration({
  value,
  onChange,
  keep = false,
  disabled = false,
  id,
}: {
  id?: string;
  disabled?: boolean;
  value: number;
  onChange: (n: number) => void;
  keep?: boolean;
}) {
  return (
    <Select
      id={id}
      label={id ? "Duración de los nuevos clips" : "Duración"}
      icon={id ? undefined : Clock3}
      disabled={disabled}
      value={value}
      onChange={onChange}
      options={keep ? [{ value: -1, label: "Mantener vencimiento" }, ...durations] : durations}
    />
  );
}
export function CopyButton({ text, label = "Copiar" }: { text: string; label?: string }) {
  const [state, set] = useState<"ready" | "copied" | "manual">("ready");
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (state === "copied") {
      const timer = setTimeout(() => set("ready"), 1800);
      return () => clearTimeout(timer);
    }
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      set("copied");
    } catch {
      set("manual");
    }
  }
  return (
    <>
      <button
        ref={trigger}
        className="soft"
        data-copied={state === "copied"}
        onClick={() => void copy()}
      >
        {state === "copied" ? <Check /> : <Copy />}
        <span aria-live="polite">{state === "copied" ? "Copiado" : label}</span>
      </button>
      {state === "manual" && trigger.current && (
        <Popover
          anchor={trigger.current}
          className="manual"
          title="Copia manual"
          close={() => set("ready")}
        >
          <label>
            Selecciona el texto y usa Copiar del sistema
            <textarea {...privateText} readOnly value={text} />
          </label>
          <button
            className="soft"
            onClick={() => {
              set("ready");
              trigger.current?.focus();
            }}
          >
            Cerrar
          </button>
        </Popover>
      )}
    </>
  );
}

type EditRequest = { clip: Clip; anchor: HTMLButtonElement };
function EditSheet({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const sheet = ref.current;
    if (!sheet) return;
    const viewport = window.visualViewport;
    const fit = () => {
      if (!viewport) return;
      sheet.style.setProperty("--visible-height", `${viewport.height}px`);
      sheet.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
    };
    fit();
    sheet.showModal();
    sheet.querySelector("textarea")?.focus({ preventScroll: true });
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      sheet.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="edit-sheet"
      aria-labelledby="edit-title"
      onKeyDown={(e) => {
        // Escape dismisses the duration menu before the editor.
        if (e.key === "Escape" && e.currentTarget.querySelector('[aria-expanded="true"]'))
          e.preventDefault();
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          close();
      }}
    >
      {children}
    </dialog>
  );
}

function Composer({
  active,
  sync,
  duration,
  edit,
  onEdit,
}: {
  sync: Sync;
  duration: number;
  active: boolean;
  edit: EditRequest | null;
  onEdit: (c: EditRequest | null) => void;
}) {
  const [paused, setPaused] = useState(false);
  const original = useRef<Clip | null>(null);
  const blank: Draft = { text: "", favorite: false, duration, base: null };
  const [current, setDraft] = useState<Draft | null>(null);
  const draft = current ?? blank;
  const [ready, setReady] = useState(false),
    [saving, setSaving] = useState(false);
  const [hint, setHint] = useState("");
  const [collision, setCollision] = useState(false);
  const [saved, setSaved] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const sequence = useRef(Promise.resolve()),
    version = useRef<string | null>(null);
  const changeNumber = useRef(0);
  const failed = useRef(false);
  const latest = useRef<Draft | null>(null);
  useEffect(() => {
    sync.preserveDraft = async () => {
      await sequence.current;
      if (failed.current && latest.current) await holdDraft(sync.db, sync.user.keys, latest.current);
    };
    sync.draftReady = async () => {
      await sequence.current;
      return !failed.current && ready && !saving;
    };
  }, [sync, ready, saving]);
  useEffect(() => {
    void Promise.all([readDraft(sync.db, sync.user.keys), heldDraft(sync.db, sync.user.keys)])
      .then(([current, held]) => {
        if (held) {
          failed.current = true;
          latest.current = held;
          setDraft(held);
          setCollision(true);
          setHint(
            "El borrador no se pudo guardar antes del bloqueo. Guárdalo aparte antes de cerrar esta pestaña.",
          );
        } else if (current) {
          version.current = current.id;
          setDraft(current.value);
          setSaved(true);
        }
        setReady(true);
      })
      .catch((e) => setHint(message(e)));
  }, [sync]);
  const change = useCallback(
    (next: Draft | null) => {
      latest.current = next;
      setDraft(next);
      setSaved(false);
      setHint("");
      const ticket = ++changeNumber.current;
      sequence.current = sequence.current
        .then(async () => {
          if (ticket !== changeNumber.current) return;
          version.current = await writeDraft(
            sync.db,
            sync.user.keys,
            next?.text || next?.base ? next : null,
            version.current,
          );
          if (ticket === changeNumber.current) {
            clearHeld(sync.db);
            failed.current = false;
            setSaved(true);
          }
        })
        .catch((e) => {
          failed.current = true;
          if (e instanceof Error && e.message === "draft") setCollision(true);
          setHint(message(e));
        });
    },
    [sync],
  );
  const startEditing = useCallback(
    (clip: Clip) => {
      original.current = clip;
      setPaused(false);
      change({
        text: clip.text,
        favorite: clip.favorite,
        duration: clip.sensitive ? sensitiveDuration : -1,
        base: baseOf(clip),
      });
      onEdit(null);
    },
    [change, onEdit],
  );
  useEffect(() => {
    if (edit && ready && !saving && !draft.text && !draft.base) startEditing(edit.clip);
  }, [edit, ready, saving, draft.text, draft.base, startEditing]);
  const editing = Boolean(draft.base);
  useEffect(() => {
    if (!active) {
      setPaused(true);
      onEdit(null);
    }
  }, [active, onEdit]);
  const closeEdit = () => {
    if (saving) return;
    const prev = original.current;
    if (
      prev &&
      draft.base?.operationId === prev.operationId &&
      draft.text === prev.text &&
      draft.favorite === prev.favorite &&
      draft.duration === (prev.sensitive ? sensitiveDuration : -1)
    ) {
      change(null);
      original.current = null;
    } else setPaused(true);
  };
  const stale = draft.base && expired(draft.base.expiresAt, sync.now());
  useEffect(() => {
    if (stale || editing) return;
    const viewport = window.visualViewport;
    const reveal = () => {
      if (document.activeElement !== field.current || !viewport || !field.current) return;
      const actions = field.current.closest("section")?.querySelector(".actions");
      if (!actions) return;
      const overflow =
        actions.getBoundingClientRect().bottom - viewport.offsetTop - viewport.height + 12;
      if (overflow > 0) window.scrollBy({ top: overflow });
    };
    const resize = new ResizeObserver(reveal);
    if (field.current) resize.observe(field.current);
    viewport?.addEventListener("resize", reveal);
    return () => {
      resize.disconnect();
      viewport?.removeEventListener("resize", reveal);
    };
  }, [stale, editing]);
  const bytes = textBytes(draft.text);
  const valid = ready && !saving && !stale && clipText.safeParse(draft.text).success;
  async function save(separate = false) {
    if (!valid) return;
    setSaving(true);
    setHint("");
    try {
      await sequence.current;
      await sync.save(
        [
          newChange(
            separate
              ? {
                  ...draft,
                  base: null,
                  duration: draft.duration === sensitiveDuration ? sensitiveDuration : duration,
                }
              : draft,
            sync.user.keys.identity.id,
            sync.now(),
          ),
        ],
        separate ? {} : { draftId: version.current },
      );
      clearHeld(sync.db);
      latest.current = null;
      if (separate) {
        location.reload();
        return;
      }
      original.current = null;
      changeNumber.current++;
      failed.current = false;
      version.current = null;
      setDraft(null);
      setSaved(false);
      setHint("");
    } catch (e) {
      if (e instanceof Error && e.message === "draft") setCollision(true);
      setHint(message(e));
    } finally {
      setSaving(false);
    }
  }
  async function paste() {
    const input = field.current;
    if (!input) return;
    try {
      const ticket = changeNumber.current;
      const text = await navigator.clipboard.readText();
      if (ticket !== changeNumber.current || input.disabled || !input.isConnected) return;
      input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
      change({ ...draft, text: input.value });
      input.focus();
    } catch {
      input.focus();
      setHint("Usa Pegar del sistema o Ctrl/⌘ + V en el campo.");
    }
  }
  const confirm =
    edit && ready && !saving && (draft.text || draft.base) && active ? (
      <ConfirmPopover
        anchor={edit.anchor}
        title="Sustituir borrador"
        detail="Se descartará el texto que tienes en el editor para abrir este clip."
        action="Sustituir borrador"
        onAccept={() => startEditing(edit.clip)}
        onCancel={() => onEdit(null)}
      />
    ) : null;
  if (editing && (paused || !active))
    return (
      <div className="panel resume row">
        <div>
          <h2>Edición pendiente</h2>
          <small>{hint || "Puedes continuar donde lo dejaste."}</small>
        </div>
        <div className="cluster">
          <ConfirmButton
            title="Descartar edición"
            detail="Se borrará el borrador. El clip original seguirá en el historial."
            action="Descartar"
            onAccept={() => {
              original.current = null;
              change(null);
            }}
          >
            Descartar
          </ConfirmButton>
          <button id="resume" className="primary" onClick={() => setPaused(false)}>
            Continuar edición
          </button>
        </div>
        {confirm}
      </div>
    );
  const content = (
    <section className="panel composer">
      {confirm}
      {editing && (
        <div className="row edit-head">
          <h2 id="edit-title">
            <PenLine />
            Editar clip
          </h2>
          <button
            title="Cerrar edición"
            aria-label="Cerrar edición"
            disabled={saving}
            onClick={closeEdit}
          >
            <X />
          </button>
        </div>
      )}
      {stale ? (
        <div role="alert">
          El original caducó. Puedes convertir tus cambios en un borrador nuevo.
          <button onClick={() => change({ ...draft, base: null, duration })}>
            Conservar como nuevo
          </button>
        </div>
      ) : (
        <textarea
          {...privateText}
          ref={field}
          rows={2}
          id="editor"
          aria-keyshortcuts="Control+Enter Meta+Enter"
          dir="auto"
          aria-label="Texto del clip"
          placeholder="Escribe o pega un texto…"
          disabled={!ready || saving}
          value={draft.text}
          onChange={(e) => change({ ...draft, text: e.target.value })}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void save();
            }
          }}
        />
      )}
      {draft.duration === sensitiveDuration && (
        <small className="sensitive-note">
          <EyeOff />
          Vista oculta · Vence en 5 min o antes si ya tenía un vencimiento más próximo. Copiarlo lo
          expone al portapapeles.
        </small>
      )}
      <div className="row actions">
        <div className="duration">
          <Duration
            disabled={saving || !ready || Boolean(stale)}
            value={draft.duration}
            keep={Boolean(draft.base)}
            onChange={(n) => change({ ...draft, duration: n })}
          />
        </div>
        <button
          className="favorite"
          disabled={!ready || saving || Boolean(stale)}
          aria-label="Favorito al guardar"
          title="Favorito al guardar"
          aria-pressed={draft.favorite}
          onClick={() => change({ ...draft, favorite: !draft.favorite })}
        >
          <Star fill={draft.favorite ? "currentColor" : "none"} />
        </button>
        <button
          className="paste"
          aria-label="Pegar"
          title="Pegar"
          disabled={!ready || saving || Boolean(stale)}
          onClick={() => void paste()}
        >
          <ClipboardPaste />
          <span>Pegar</span>
        </button>
        <button className="primary" aria-label="Guardar" disabled={!valid} onClick={() => void save()}>
          {saving ? "Guardando…" : "Guardar"}
          <kbd>
            {modifier} <CornerDownLeft />
          </kbd>
        </button>
      </div>
      {!stale && draft.text && (
        <small className="draft-meta" data-overflow={bytes > 65536}>
          <span>
            {bytes > 65536
              ? "Supera el máximo de 64 KiB"
              : saved
                ? "Borrador guardado aquí"
                : "Borrador"}
          </span>
          <span>
            {bytes < 1024
              ? `${bytes} B`
              : `${(bytes / 1024).toLocaleString("es", { maximumFractionDigits: 1 })} KiB`}{" "}
            / 64 KiB
          </span>
        </small>
      )}
      {hint && <p role="alert">{hint}</p>}
      {collision && (
        <button disabled={!valid} onClick={() => void save(true)}>
          Guardar aparte con la duración predeterminada
        </button>
      )}
      {!ready && hint && (
        <ConfirmButton
          title="Descartar borrador"
          detail="El borrador que no se pudo abrir se eliminará de este navegador."
          action="Descartar"
          onAccept={() => {
            void sync.db
              .delete("state", "draft")
              .then(() => location.reload())
              .catch((e) => setHint(message(e)));
          }}
        >
          Descartar borrador dañado
        </ConfirmButton>
      )}
    </section>
  );
  return editing ? <EditSheet close={closeEdit}>{content}</EditSheet> : content;
}
function ClipCard({
  card,
  devices,
  sync,
  onEdit,
  mono,
  selection,
  toggle,
  onRemove,
  run,
}: {
  card: Card;
  devices: Device[];
  sync: Sync;
  onEdit: (c: EditRequest) => void;
  mono: boolean;
  selection: Set<string> | null;
  toggle: (id: string) => void;
  onRemove: (anchor: HTMLButtonElement) => void;
  run: Run;
}) {
  const [menu, setMenu] = useState<HTMLButtonElement | null>(null);
  const [expanded, expand] = useState(false),
    [received, setReceived] = useState("");
  const { clip, createdAt } = card;
  const long = clip.text.length > 420 || clip.text.split("\n").length > 6;
  const [revealed, reveal] = useState(false);
  useEffect(() => {
    if (!revealed) return;
    const hide = () => reveal(false);
    const timer = setTimeout(hide, 15000);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("hashchange", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("hashchange", hide);
    };
  }, [revealed]);
  const hidden = clip.sensitive && !revealed;
  const link = !clip.sensitive && isLink(clip.text);
  const checked = selection?.has(clip.operationId);
  const preview =
    long && !expanded ? `${clip.text.slice(0, 420).split("\n").slice(0, 6).join("\n")}…` : clip.text;
  const source = devices.find((d) => d.id === clip.creator)?.name ?? "Dispositivo";
  return (
    <article className="clip-item" data-selected={checked} data-kind={link ? "url" : "text"}>
      <div className="clip-kind">
        {selection ? (
          <label>
            <input
              aria-label="Seleccionar clip"
              aria-describedby={clip.operationId}
              type="checkbox"
              checked={checked}
              onChange={() => toggle(clip.operationId)}
            />
          </label>
        ) : clip.sensitive ? (
          <LockKeyhole />
        ) : link ? (
          <Link2 />
        ) : (
          <FileText />
        )}
      </div>
      <div className="clip-content" data-expanded={expanded}>
        <p id={clip.operationId} className={mono ? "body mono" : "body"} dir="auto">
          {hidden ? (
            "Clip sensible"
          ) : link ? (
            <a href={clip.text} target="_blank" rel="noopener noreferrer" title="Abrir enlace">
              {preview}
              <ExternalLink />
            </a>
          ) : (
            preview
          )}
        </p>
        {clip.sensitive && (
          <button className="link reveal" onClick={() => reveal(!revealed)}>
            {revealed ? (
              <>
                <EyeOff />
                Ocultar
              </>
            ) : (
              <>
                <Eye />
                Mostrar 15 s
              </>
            )}
          </button>
        )}
        {!hidden && long && (
          <button className="link expand" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            {expanded ? "Ver menos" : "Ver completo"}
            <ChevronDown />
          </button>
        )}
      </div>
      <div className="meta">
        <span className="source">
          <MonitorSmartphone />
          <span title={source}>{source}</span>
        </span>
        <span>
          <When time={createdAt} />
        </span>
        {clip.revision > 1 && <span>Editado</span>}
        <span className="expiry">
          <Clock3 />
          {clip.expiresAt && "Vence "}
          <When time={clip.expiresAt} />
        </span>
        <button
          className="delivery"
          aria-label="Guardado en el servidor"
          title="Guardado en el servidor · Ver dispositivos que lo recibieron"
          aria-expanded={Boolean(received)}
          onClick={() =>
            received
              ? setReceived("")
              : run(async () => {
                  const ids = await sync.api.post("receipts", receipts, {
                    clipId: clip.clipId,
                    revision: clip.revision,
                  });
                  setReceived(
                    ids.length
                      ? "Copia guardada por " +
                          devices
                            .filter((d) => ids.includes(d.id))
                            .map((d) => d.name)
                            .join(", ")
                      : "Aún sin confirmaciones",
                  );
                })
          }
        >
          <CloudCheck />
        </button>
      </div>
      <div className="clip-actions">
        <button
          title={clip.favorite ? "Quitar de favoritos" : "Marcar favorito"}
          aria-label={clip.favorite ? "Quitar de favoritos" : "Marcar favorito"}
          aria-pressed={clip.favorite}
          className="favorite"
          onClick={() => run(() => sync.save([modify(clip, sync.now(), "favorite")]))}
        >
          <Star fill={clip.favorite ? "currentColor" : "none"} />
        </button>

        <CopyButton text={clip.text} />
        <button
          aria-label="Opciones del clip"
          title="Opciones del clip"
          aria-haspopup="dialog"
          aria-expanded={!!menu}
          onClick={(e) => setMenu(menu ? null : e.currentTarget)}
        >
          <Ellipsis />
        </button>
        {menu && (
          <Popover
            anchor={menu}
            title="Opciones del clip"
            className="clip-menu"
            close={() => setMenu(null)}
          >
            <button
              aria-haspopup="dialog"
              onClick={() => {
                setMenu(null);
                menu.focus({ preventScroll: true });
                onEdit({ clip, anchor: menu });
              }}
            >
              <PenLine />
              Editar
            </button>
            <button
              className="danger"
              aria-haspopup="dialog"
              onClick={() => {
                setMenu(null);
                onRemove(menu);
              }}
            >
              <Trash2 />
              Eliminar
            </button>
          </Popover>
        )}
      </div>
      {received && (
        <small className="receipt" role="status">
          {received}
        </small>
      )}
    </article>
  );
}
const privateText = {
  spellCheck: false,
  autoComplete: "off",
  autoCorrect: "off",
  autoCapitalize: "none",
} as const;
type Run = (action: () => Promise<unknown>) => void;
function PendingCard({ q, sync, current, run }: { q: Queued; sync: Sync; current?: Card; run: Run }) {
  const { value, entry } = q;
  return (
    <article className="panel card pending">
      <h3>
        {entry.issue === "conflict"
          ? "Conflicto de versiones"
          : entry.issue === "quota"
            ? "Sin espacio en el servidor"
            : "Guardado aquí · Pendiente de enviar"}
      </h3>
      <p className="body">
        {value.kind === "delete" ? "Eliminar clip" : value.sensitive ? "Clip sensible" : value.text}
      </p>
      {entry.issue && (
        <>
          <h3>Versión del servidor</h3>
          <p className="body">
            {current?.clip.sensitive ? "Clip sensible" : (current?.clip.text ?? "Ya no está disponible")}
          </p>
          <div className="flex gap-2 flex-wrap">
            {value.kind === "put" && (
              <button onClick={() => run(() => sync.resolve(q, true))}>Guardar como nuevo</button>
            )}
            {current && (
              <ConfirmButton
                title="Resolver conflicto"
                detail="Tu cambio se aplicará sobre la última versión compartida del clip."
                action={value.kind === "delete" ? "Eliminar" : "Reemplazar"}
                onAccept={() => run(() => sync.resolve(q, false))}
              >
                {value.kind === "delete" ? "Eliminar versión actual" : "Reemplazar versión actual"}
              </ConfirmButton>
            )}
            <ConfirmButton
              className="danger"
              title="Descartar cambio"
              detail="Se eliminará tu cambio local y se conservará la versión del servidor."
              action="Descartar"
              onAccept={() => run(() => sync.discard(entry))}
            >
              Descartar cambio
            </ConfirmButton>
          </div>
        </>
      )}
      {value.kind === "put" && <CopyButton text={value.text} />}
    </article>
  );
}
export function Clips({
  active,
  sync,
  view,
  duration,
  mono,
  shortcutsEnabled,
  now,
  run,
}: {
  sync: Sync;
  active: boolean;
  view: View;
  duration: number;
  mono: boolean;
  shortcutsEnabled: boolean;
  now: number;
  run: Run;
}) {
  const [query, setQuery] = useState(""),
    [favorites, setFavorites] = useState(false),
    [origin, setOrigin] = useState("");

  const [limit, setLimit] = useState(30);
  const [edit, setEdit] = useState<EditRequest | null>(null);
  const [links, setLinks] = useState(false);
  const [order, setOrder] = useState<Order>("recent");
  const [more, setMore] = useState<HTMLButtonElement | null>(null);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const closeDialog = useCallback(() => setRemoval(null), []);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!active) {
      setRemoval(null);
      setMore(null);
    }
  }, [active]);
  const devices = view.info?.devices ?? [];
  const queue = view.queue.filter((q) => !expired(q.value.expiresAt, now));
  const pending = new Set(queue.map((q) => q.value.clipId));
  const all = view.cards.filter((c) => !expired(c.clip.expiresAt, now));
  const cards = filterCards(view.cards, query, favorites, origin, now, links, order).filter(
    (c) => !pending.has(c.clip.clipId),
  );
  const visible = cards.slice(0, limit);
  const selected = selection ? visible.filter((c) => selection.has(c.clip.operationId)) : [];
  const extra = Number(links) + Number(Boolean(origin)) + Number(order !== "recent");
  const filtered = Boolean(query || favorites || origin || links);
  const reset = () => {
    setLimit(30);
    setSelection(null);
  };
  const clear = () => {
    setQuery("");
    setOrigin("");
    setFavorites(false);
    setOrder("recent");
    setLinks(false);
    reset();
  };
  const toggle = (id: string) =>
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  useEffect(() => {
    if (!shortcutsEnabled) return;
    const shortcuts = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.shiftKey ||
        document.querySelector("dialog[open], :popover-open") ||
        !search.current?.getClientRects().length
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        e.target.closest('input,textarea,[role="combobox"],[role="listbox"],[contenteditable]')
      )
        return;
      if (e.key === "/") {
        e.preventDefault();
        search.current.focus();
      }
      if (e.key === "n") {
        e.preventDefault();
        document.querySelector<HTMLElement>("#editor, #resume")?.focus();
      }
      if (e.key === "Escape") setSelection(null);
    };
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [shortcutsEnabled]);
  return (
    <div className="stack clips">
      <Composer active={active} sync={sync} duration={duration} edit={edit} onEdit={setEdit} />
      {queue.map((q) => (
        <PendingCard
          key={q.entry.box.jwe.slice(-22)}
          q={q}
          current={all.find((c) => c.clip.clipId === q.value.clipId)}
          sync={sync}
          run={run}
        />
      ))}
      <div className="history">
        <h2>
          Historial <span aria-live="polite">{cards.length}</span>
        </h2>
        {(all.length > 0 || selection) && (
          <div className="history-actions">
            <button
              className="select-mode"
              disabled={!cards.length && !selection}
              aria-pressed={!!selection}
              onClick={() => setSelection(selection ? null : new Set())}
            >
              <ListChecks />
              {selection ? "Cancelar" : "Seleccionar"}
            </button>
          </div>
        )}
        <div className="filters">
          <div className="search">
            <Search />
            <input
              {...privateText}
              ref={search}
              type="search"
              aria-keyshortcuts={shortcutsEnabled ? "/" : undefined}
              aria-label="Buscar clips"
              placeholder="Buscar clips"
              value={query}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQuery("");
                  reset();
                }
              }}
              onChange={(e) => {
                setQuery(e.target.value);
                reset();
              }}
            />
            {query ? (
              <button
                aria-label="Limpiar búsqueda"
                onClick={() => {
                  setQuery("");
                  reset();
                  search.current?.focus();
                }}
              >
                <X />
              </button>
            ) : (
              shortcutsEnabled && <kbd>/</kbd>
            )}
          </div>
          <button
            aria-label="Favoritos"
            title="Favoritos"
            aria-pressed={favorites}
            onClick={() => {
              setFavorites(!favorites);
              reset();
            }}
          >
            <Star fill={favorites ? "currentColor" : "none"} />
            <span>Favoritos</span>
          </button>
          <button
            aria-label="Filtros"
            title="Filtros"
            aria-haspopup="dialog"
            aria-expanded={!!more}
            data-active={extra > 0 || !!more}
            onClick={(e) => setMore(more ? null : e.currentTarget)}
          >
            <SlidersHorizontal />
            <span>Filtros</span>
            {extra > 0 && <b>{extra}</b>}
          </button>
        </div>
        {more && active && (
          <Popover anchor={more} className="advanced" title="Filtros" close={() => setMore(null)}>
            <h2>Filtros</h2>
            <Select
              label="Filtrar por dispositivo"
              icon={MonitorSmartphone}
              value={origin}
              options={[
                { value: "", label: "Todos los dispositivos" },
                ...devices.map((d) => ({ value: d.id, label: d.name })),
              ]}
              onChange={(v) => {
                setOrigin(v);
                reset();
              }}
            />
            <Select<Order>
              label="Ordenar clips"
              icon={ArrowUpDown}
              value={order}
              options={[
                { value: "recent", label: "Más recientes" },
                { value: "oldest", label: "Más antiguos" },
                { value: "expiry", label: "Vencen primero" },
              ]}
              onChange={(v) => {
                setOrder(v);
                reset();
              }}
            />
            <button
              aria-pressed={links}
              onClick={() => {
                setLinks(!links);
                reset();
              }}
            >
              <Link2 />
              Solo enlaces
            </button>
            <div className="row">
              <button className="link" disabled={!filtered && !extra} onClick={clear}>
                Restablecer
              </button>
              <button
                className="primary"
                onClick={() => {
                  more.focus({ preventScroll: true });
                  setMore(null);
                }}
              >
                Listo
              </button>
            </div>
          </Popover>
        )}
      </div>
      {selection && (
        <div className="panel selection row">
          <label className="cluster">
            <input
              type="checkbox"
              aria-label="Seleccionar visibles"
              checked={visible.length > 0 && selected.length === visible.length}
              onChange={(e) =>
                setSelection(new Set(e.target.checked ? visible.map((c) => c.clip.operationId) : []))
              }
            />
            {selected.length} de {visible.length} <span>visibles</span>
          </label>
          {!selected.length && !filtered && all.length > 0 && (
            <button
              className="danger"
              aria-label="Vaciar historial"
              title="Vaciar historial"
              disabled={queue.length > 0}
              aria-haspopup="dialog"
              onClick={(e) => setRemoval({ anchor: e.currentTarget, cards: all, scope: "history" })}
            >
              <Trash2 /> Vaciar historial
            </button>
          )}
          {selected.length > 0 && (
            <div className="cluster">
              {selected.some((c) => c.clip.sensitive) ? (
                <small>Copia los clips sensibles uno a uno.</small>
              ) : (
                <CopyButton
                  key={selected.map((c) => c.clip.operationId).join(",")}
                  label="Copiar selección"
                  text={selected.map((c) => c.clip.text).join("\n")}
                />
              )}
              <button
                className="danger"
                aria-label="Eliminar selección"
                title="Eliminar selección"
                aria-haspopup="dialog"
                onClick={(e) =>
                  setRemoval({ anchor: e.currentTarget, cards: selected, scope: "selection" })
                }
              >
                <Trash2 />
              </button>
            </div>
          )}
        </div>
      )}
      {visible.length > 0 && (
        <div className="clip-list">
          {visible.map((card) => (
            <ClipCard
              key={card.clip.operationId}
              {...{ card, devices, sync, mono, run, selection, toggle }}
              onEdit={setEdit}
              onRemove={(anchor) => setRemoval({ anchor, cards: [card], scope: "single" })}
            />
          ))}
        </div>
      )}
      {cards.length > limit && (
        <button className="soft" onClick={() => setLimit(limit + 30)}>
          Ver más clips
        </button>
      )}
      {!cards.length && !queue.length && (
        <div className="empty">
          <div className="empty-art" aria-hidden="true">
            <span />
            <span />
            <span>{filtered ? <Search /> : <FileText />}</span>
          </div>
          <h3>
            {filtered
              ? "No hay coincidencias"
              : devices.find((d) => d.id === view.info?.selfId)?.missing
                ? "Preparando historial"
                : "Aún no hay clips"}
          </h3>
          <p>
            {filtered
              ? "Prueba con otro texto o cambia los filtros."
              : "Guarda tu primer texto para copiarlo desde tus dispositivos."}
          </p>
          {filtered ? (
            <button className="link" onClick={clear}>
              Limpiar filtros
            </button>
          ) : (
            <button
              className="link"
              onClick={() => document.querySelector<HTMLElement>("#editor, #resume")?.focus()}
            >
              <Plus />
              Escribir un clip
            </button>
          )}
        </div>
      )}
      {removal && active && (
        <RemovePopover
          {...removal}
          close={closeDialog}
          remove={(targets) =>
            run(async () => {
              await sync.save(targets.map((c) => modify(c.clip, sync.now(), "delete")));
              setSelection(null);
            })
          }
        />
      )}
    </div>
  );
}

type Removal = { anchor: HTMLButtonElement; cards: Card[]; scope: "history" | "single" | "selection" };
function RemovePopover({
  anchor,
  cards,
  scope,
  close,
  remove,
}: Removal & {
  close: () => void;
  remove: (targets: Card[]) => void;
}) {
  const [keep, setKeep] = useState(scope === "history");
  const targets = keep ? cards.filter((c) => !c.clip.favorite) : cards;
  const title =
    scope === "single"
      ? "Eliminar clip"
      : scope === "selection"
        ? "Eliminar selección"
        : "Vaciar historial";
  return (
    <Popover anchor={anchor} title={title} close={close} className="confirmation">
      <h2>{title}</h2>
      <p>
        {scope === "single"
          ? "Este clip se eliminará de todos los dispositivos vinculados."
          : "Los clips se eliminarán de todos los dispositivos vinculados."}{" "}
        Esta acción no se puede deshacer.
      </p>
      {scope !== "single" && cards.some((c) => c.clip.favorite) && (
        <label className="check">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          Conservar favoritos
        </label>
      )}
      {!targets.length && <small>Todos son favoritos. Desmarca la casilla para incluirlos.</small>}
      <div className="cluster">
        <button onClick={close}>Cancelar</button>
        <button
          className="destructive"
          disabled={!targets.length}
          onClick={() => {
            remove(targets);
            close();
          }}
        >
          {targets.length
            ? `Eliminar ${targets.length}${targets.length === 1 ? " clip" : " clips"}`
            : "Eliminar"}
        </button>
      </div>
    </Popover>
  );
}
