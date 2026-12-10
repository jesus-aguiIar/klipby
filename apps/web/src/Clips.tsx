import { type Clip, type Device, expired, textBytes } from "@klipby/protocol";
import {
  ArrowUpDown,
  Check,
  ClipboardPaste,
  Clock3,
  Copy,
  CornerDownLeft,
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
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { message } from "./api";
import { ConfirmButton } from "./Confirm";
import { languageState, number, plural, t } from "./i18n";
import { copyHint, modifier, pasteHint, touchInput } from "./input";
import { clearHeld, type Draft, heldDraft, holdDraft, readDraft, writeDraft } from "./local";
import { useMobileSearch } from "./mobileSearch";
import {
  baseOf,
  type Card,
  durations,
  filterCards,
  isLink,
  modify,
  newChange,
  type Order,
  sensitiveDuration,
} from "./model";
import { Popover } from "./Popover";
import { Select } from "./Select";
import { Skeleton } from "./Skeleton";
import type { Sync, View } from "./sync";

let formatter: Intl.DateTimeFormat | undefined;
let formattedLocale: string | undefined;
function clipDate(time: number) {
  const { locale } = languageState();
  if (!formatter || locale !== formattedLocale) {
    formattedLocale = locale;
    formatter = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return formatter.format(time);
}
export function When({ time }: { time: number | null }) {
  return time === null ? t("Sin caducidad") : clipDate(time);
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
  const choices = durations.map(({ value, label }) => ({ value, label: t(label) }));
  return (
    <Select
      id={id}
      label={id ? t("Duración de los nuevos clips") : t("Duración")}
      icon={id ? undefined : Clock3}
      disabled={disabled}
      value={value}
      onChange={onChange}
      options={keep ? [{ value: -1, label: t("Mantener vencimiento") }, ...choices] : choices}
    />
  );
}
export function CopyButton({ text, label = t("Copiar") }: { text: string; label?: string }) {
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
        className="soft copy-icon"
        title={state === "copied" ? t("Copiado") : label}
        aria-label={state === "copied" ? t("Copiado") : label}
        data-copied={state === "copied"}
        onClick={() => void copy()}
      >
        {state === "copied" ? <Check /> : <Copy />}
        <span className="sr-only" aria-live="polite">
          {state === "copied" ? t("Copiado") : ""}
        </span>
      </button>
      {state === "manual" && trigger.current && (
        <Popover
          anchor={trigger.current}
          className="manual"
          title={t("Copia manual")}
          close={() => set("ready")}
        >
          <label>
            {copyHint()}
            <textarea {...privateText} readOnly value={text} />
          </label>
          <button
            className="soft"
            onClick={() => {
              set("ready");
              trigger.current?.focus();
            }}
          >
            {t("Cerrar")}
          </button>
        </Popover>
      )}
    </>
  );
}

function EditSheet({
  children,
  close,
  reading = false,
}: {
  children: ReactNode;
  close: () => void;
  reading?: boolean;
}) {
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

    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      sheet.close();
    };
  }, []);
  useLayoutEffect(() => {
    ref.current
      ?.querySelector<HTMLElement>(reading ? "#read-title" : "#edit-text")
      ?.focus({ preventScroll: true });
  }, [reading]);
  return (
    <dialog
      ref={ref}
      className={reading ? "edit-sheet reader" : "edit-sheet"}
      aria-labelledby={reading ? "read-title" : "edit-title"}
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

function Reader({
  clip,
  mono,
  edit,
  close,
}: {
  clip: Clip;
  mono: boolean;
  edit: () => void;
  close: () => void;
}) {
  const link = !clip.sensitive && isLink(clip.text);
  return (
    <section className="panel composer">
      <div className="row edit-head">
        <h2 id="read-title" tabIndex={-1}>
          {link ? <Link2 /> : <FileText />} {link ? t("Enlace") : t("Clip")}
        </h2>
        <button aria-label={t("Cerrar lectura")} onClick={close}>
          <X />
        </button>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Scroll long clips with the keyboard. */}
      <section className="read-scroll" tabIndex={0} aria-label={t("Contenido del clip")}>
        <p className={mono ? "body mono" : "body"} dir="auto">
          {clip.text}
        </p>
      </section>
      <div className="row read-actions">
        {link && (
          <a className="link" href={clip.text} target="_blank" rel="noopener noreferrer">
            <ExternalLink />
            {t("Abrir enlace")}
          </a>
        )}
        <CopyButton text={clip.text} />
        <button className="primary" onClick={edit}>
          <PenLine /> {t("Editar")}
        </button>
      </div>
    </section>
  );
}

function Composer({ active, sync, duration }: { active: boolean; sync: Sync; duration: number }) {
  const blank: Draft = { text: "", favorite: false, duration, base: null };
  const [current, setDraft] = useState<Draft | null>(null);
  const draft = current ?? blank;
  const [ready, setReady] = useState(false),
    [saving, setSaving] = useState(false);
  const [hint, setHint] = useState("");
  const [collision, setCollision] = useState(false);
  const pending = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const deadline = useRef<number | undefined>(undefined);
  const sequence = useRef(Promise.resolve()),
    version = useRef<string | null>(null);
  const changeNumber = useRef(0);
  const failed = useRef(false);
  const latest = useRef<Draft | null>(null);
  const flush = useCallback(() => {
    if (timer.current === undefined) return sequence.current;
    window.clearTimeout(timer.current);
    window.clearTimeout(deadline.current);
    timer.current = deadline.current = undefined;
    const next = latest.current;
    const ticket = changeNumber.current;
    sequence.current = sequence.current
      .then(async () => {
        if (ticket !== changeNumber.current) return;
        version.current = await writeDraft(
          sync.db,
          sync.user.keys,
          next?.text ? next : null,
          version.current,
        );
        if (ticket === changeNumber.current) {
          clearHeld(sync.db);
          failed.current = false;
          pending.current = false;
        }
      })
      .catch((e) => {
        failed.current = true;
        if (e instanceof Error && e.message === "draft") setCollision(true);
        setHint(message(e));
      });
    return sequence.current;
  }, [sync]);
  useEffect(() => {
    const saveNow = () => void flush();
    const hide = () => {
      if (document.hidden) saveNow();
    };
    const leave = (event: BeforeUnloadEvent) => {
      if (!pending.current) return;
      saveNow();
      event.preventDefault();
      event.returnValue = true;
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", saveNow);
    window.addEventListener("install-state", saveNow);
    window.addEventListener("beforeunload", leave);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", saveNow);
      window.removeEventListener("install-state", saveNow);
      window.removeEventListener("beforeunload", leave);
      saveNow();
    };
  }, [flush]);
  useEffect(() => {
    if (!active) void flush();
  }, [active, flush]);
  useEffect(() => {
    sync.restoredDraft = (value, id) => {
      if (latest.current || version.current) return;
      version.current = id;
      latest.current = value;
      setDraft(value);
    };
    sync.preserveDraft = async () => {
      await flush();
      if (failed.current && latest.current) await holdDraft(sync.db, sync.user.keys, latest.current);
    };
    sync.draftReady = async () => {
      await flush();
      return !failed.current && ready && !saving;
    };
  }, [sync, ready, saving, flush]);
  useEffect(() => {
    void Promise.all([readDraft(sync.db, sync.user.keys), heldDraft(sync.db, sync.user.keys)])
      .then(([current, held]) => {
        if (held) {
          failed.current = true;
          latest.current = held;
          setDraft(held);
          setCollision(true);
          setHint(
            t(
              "El borrador no se pudo guardar antes del bloqueo. Guárdalo aparte antes de cerrar esta pestaña.",
            ),
          );
        } else if (current) {
          version.current = current.id;
          setDraft(current.value);
        }
        setReady(true);
      })
      .catch((e) => setHint(message(e)));
  }, [sync]);
  const change = useCallback(
    (next: Draft | null, typing = false) => {
      latest.current = next;
      setDraft(next);
      setHint("");
      changeNumber.current++;
      pending.current = true;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 350);
      // Keep a checkpoint even when the user types continuously.
      deadline.current ??= window.setTimeout(flush, 2000);
      if (!typing || !next?.text) void flush();
    },
    [flush],
  );
  async function save(separate = false) {
    if (!ready || saving || !validText(draft.text)) return;
    setSaving(true);
    setHint("");
    try {
      await flush();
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
      changeNumber.current++;
      failed.current = false;
      version.current = null;
      setDraft(null);
      pending.current = false;
      setHint("");
    } catch (e) {
      if (e instanceof Error && e.message === "draft") setCollision(true);
      setHint(message(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <ClipForm
      value={draft}
      ready={ready}
      saving={saving}
      hint={hint}
      setHint={setHint}
      change={change}
      save={() => save()}
      onBlur={() => void flush()}
    >
      {collision && (
        <button disabled={!ready || saving || !validText(draft.text)} onClick={() => void save(true)}>
          {t("Guardar aparte con la duración predeterminada")}
        </button>
      )}
      {!ready && hint && (
        <ConfirmButton
          title={t("Descartar borrador")}
          detail={t("El borrador que no se pudo abrir se eliminará de este navegador.")}
          action={t("Descartar")}
          onAccept={() => {
            void sync.db
              .delete("state", "draft")
              .then(() => location.reload())
              .catch((e) => setHint(message(e)));
          }}
        >
          {t("Descartar borrador dañado")}
        </ConfirmButton>
      )}
    </ClipForm>
  );
}

type ClipFields = Pick<Draft, "text" | "favorite" | "duration">;
function validText(text: string, bytes = textBytes(text)) {
  return !!text.trim() && bytes <= 65536 && !/[\uD800-\uDFFF]/u.test(text);
}

function ClipForm<T extends ClipFields>({
  value: draft,
  ready,
  saving,
  hint,
  setHint,
  change: update,
  save,
  close,
  onBlur,
  saveLabel = t("Guardar"),
  children,
}: {
  value: T;
  ready: boolean;
  saving: boolean;
  hint: string;
  setHint: (text: string) => void;
  change: (value: T, typing?: boolean) => void;
  save: () => Promise<void>;
  close?: () => void;
  onBlur?: () => void;
  saveLabel?: string;
  children?: ReactNode;
}) {
  const editing = !!close;
  const field = useRef<HTMLTextAreaElement>(null);
  const revision = useRef(0);
  const change = (value: T, typing = false) => {
    revision.current++;
    update(value, typing);
  };
  const bytes = useMemo(() => textBytes(draft.text), [draft.text]);
  const valid = ready && !saving && validText(draft.text, bytes);
  useEffect(() => {
    if (editing) return;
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
  }, [editing]);
  async function paste() {
    const input = field.current;
    if (!input) return;
    const ticket = revision.current;
    input.focus({ preventScroll: true });
    try {
      const text = await navigator.clipboard.readText();
      if (ticket !== revision.current || input.disabled || !input.isConnected) return;
      input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
      change({ ...draft, text: input.value });
      input.focus({ preventScroll: true });
    } catch {
      if (ticket === revision.current && input.isConnected && !input.disabled) setHint(pasteHint());
    }
  }
  return (
    <section className="panel composer">
      {editing && (
        <div className="row edit-head">
          <h2 id="edit-title">
            <PenLine /> {t("Editar clip")}
          </h2>
          <button
            aria-label={t("Cerrar edición")}
            title={t("Cerrar edición")}
            disabled={saving}
            onClick={close}
          >
            <X />
          </button>
        </div>
      )}
      <textarea
        {...privateText}
        ref={field}
        rows={2}
        id={editing ? "edit-text" : "editor"}
        className="clip-text"
        aria-keyshortcuts="Control+Enter Meta+Enter"
        dir="auto"
        aria-label={t("Texto del clip")}
        placeholder={t("Escribe o pega un texto…")}
        disabled={!ready || saving}
        value={draft.text}
        onBlur={onBlur}
        onChange={(e) => {
          const text = e.target.value;
          const input = e.nativeEvent as InputEvent;
          const bulk =
            !input.isComposing &&
            (input.inputType === "insertFromPaste" ||
              input.inputType === "insertFromDrop" ||
              Math.abs(text.length - draft.text.length) > 2);
          change({ ...draft, text }, !bulk);
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void save();
          }
        }}
      />
      {draft.duration === sensitiveDuration && (
        <small className="sensitive-note">
          <EyeOff />
          {t("Oculto hasta 5 min. Si lo copias, queda en el portapapeles.")}
        </small>
      )}
      <div className="row actions">
        <div className="duration">
          <Duration
            disabled={saving || !ready}
            value={draft.duration}
            keep={editing}
            onChange={(n) => change({ ...draft, duration: n })}
          />
        </div>
        <button
          className="favorite"
          disabled={!ready || saving}
          aria-label={t("Favorito al guardar")}
          title={t("Favorito al guardar")}
          aria-pressed={draft.favorite}
          onClick={() => change({ ...draft, favorite: !draft.favorite })}
        >
          <Star fill={draft.favorite ? "currentColor" : "none"} />
        </button>
        <button
          className="paste"
          aria-label={t("Pegar")}
          title={t("Pegar")}
          disabled={!ready || saving}
          onClick={() => void paste()}
        >
          <ClipboardPaste />
          <span>{t("Pegar")}</span>
        </button>
        <button className="primary" aria-label={saveLabel} disabled={!valid} onClick={() => void save()}>
          {saving ? t("Guardando…") : saveLabel}
          {!touchInput && (
            <kbd>
              {modifier} <CornerDownLeft />
            </kbd>
          )}
        </button>
      </div>
      <div
        className="draft-fold"
        data-open={!!draft.text && (!editing || bytes > 65536)}
        aria-hidden={!draft.text || (editing && bytes <= 65536)}
      >
        <div>
          <small className="draft-meta" data-overflow={bytes > 65536}>
            <span>
              {bytes > 65536 ? t("Supera el máximo de 64 KiB") : editing ? "" : t("Borrador local")}
            </span>
            <span>
              {bytes < 1024
                ? `${number(bytes)} B`
                : `${number(bytes / 1024, { maximumFractionDigits: 1 })} KiB`}{" "}
              / 64 KiB
            </span>
          </small>
        </div>
      </div>
      {hint &&
        (hint === pasteHint() ? (
          <p className="paste-hint" role="status">
            {hint}
          </p>
        ) : (
          <p role="alert">{hint}</p>
        ))}
      {children}
    </section>
  );
}

type OpenClip = { clip: Clip; revealUntil: number };

function ClipDialog({
  opened,
  current,
  sync,
  mono,
  close,
  now,
  duration,
}: {
  opened: OpenClip;
  current?: Clip;
  sync: Sync;
  mono: boolean;
  close: () => void;
  now: number;
  duration: number;
}) {
  const { clip } = opened;
  const [edit, setEdit] = useState<
    ({ text: string } & Partial<Pick<ClipFields, "favorite" | "duration">>) | null
  >(null);
  const [saving, setSaving] = useState(false);
  const [hint, setHint] = useState("");
  const [revealUntil, setRevealUntil] = useState(opened.revealUntil);
  // A sensitive edit stays in memory when its 15-second viewing window ends.
  useEffect(() => {
    if (!clip.sensitive || !revealUntil) return;
    const hide = () => setRevealUntil(0);
    const timer = window.setTimeout(hide, Math.max(0, revealUntil - Date.now()));
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [clip.sensitive, revealUntil]);
  const masked = clip.sensitive && !revealUntil;
  const dismissed =
    (clip.sensitive && expired(clip.expiresAt, now)) ||
    (!edit && (current?.operationId !== clip.operationId || masked));
  useEffect(() => {
    if (dismissed) close();
  }, [dismissed, close]);

  const initialDuration = clip.sensitive ? sensitiveDuration : -1;
  // Merge independent changes, such as a favorite changed on another device.
  // Keep both versions when the same field changed differently.
  const currentDuration = current?.sensitive ? sensitiveDuration : -1;
  const changedExpiry = current?.expiresAt !== clip.expiresAt || currentDuration !== initialDuration;
  const textConflict = !!edit && !!current && current.text !== clip.text && edit.text !== current.text;
  const copy = !current || textConflict || (changedExpiry && edit?.duration !== undefined);
  const editable = edit && {
    ...edit,
    favorite: edit.favorite ?? current?.favorite ?? clip.favorite,
    duration: edit.duration ?? (current ? currentDuration : initialDuration),
  };
  async function save() {
    if (!editable || saving || !validText(editable.text)) return;
    setSaving(true);
    try {
      const time = sync.now();
      const original = current ?? clip;
      const keepExpiry = copy && editable.duration === -1 && !expired(original.expiresAt, time);
      const value = newChange(
        {
          ...editable,
          duration: copy && editable.duration === -1 ? (keepExpiry ? 0 : duration) : editable.duration,
          base: !copy && current ? baseOf(current) : null,
        },
        sync.user.keys.identity.id,
        time,
      );
      if (keepExpiry) value.expiresAt = original.expiresAt;
      if (copy && original.sensitive && value.sensitive && original.expiresAt && value.expiresAt) {
        value.expiresAt = Math.min(original.expiresAt, value.expiresAt);
      }
      await sync.save([value], copy ? undefined : { expectedOperation: current?.operationId });
      close();
    } catch (e) {
      sync.sync();
      setHint(message(e));
    } finally {
      setSaving(false);
    }
  }
  if (dismissed) return null;
  const closeEdit = () => {
    if (!saving) close();
  };
  return (
    <EditSheet reading={!edit} close={closeEdit}>
      {edit && masked ? (
        <section className="panel composer">
          <div className="row edit-head">
            <h2 id="edit-title">{t("Edición oculta")}</h2>
            <button aria-label={t("Cerrar edición")} onClick={closeEdit}>
              <X />
            </button>
          </div>
          <button className="soft" onClick={() => setRevealUntil(Date.now() + 15000)}>
            {t("Mostrar edición 15 s")}
          </button>
        </section>
      ) : edit && editable ? (
        <ClipForm
          value={editable}
          ready
          saving={saving}
          hint={hint}
          setHint={setHint}
          change={(value) => {
            setEdit({
              text: value.text,
              favorite: value.favorite !== editable.favorite ? value.favorite : edit.favorite,
              duration: value.duration !== editable.duration ? value.duration : edit.duration,
            });
            setHint("");
          }}
          save={save}
          saveLabel={copy ? t("Guardar copia") : t("Guardar")}
          close={closeEdit}
        >
          {copy && (
            <small role="status">
              {current
                ? t(
                    "El clip cambió en otro equipo. Guarda tu edición como copia para conservar ambas versiones.",
                  )
                : t("El original se eliminó o caducó. Puedes guardar tu edición como un clip nuevo.")}
            </small>
          )}
        </ClipForm>
      ) : (
        <Reader
          clip={clip}
          mono={mono}
          close={close}
          edit={() =>
            setEdit({
              text: clip.text,
            })
          }
        />
      )}
    </EditSheet>
  );
}
function ClipCard({
  card,
  devices,
  sync,
  onRead,
  mono,
  selection,
  toggle,
  onRemove,
  run,
}: {
  card: Card;
  devices: Device[];
  sync: Sync;
  onRead: (opened: OpenClip) => void;
  mono: boolean;
  selection: Set<string> | null;
  toggle: (id: string) => void;
  onRemove: (anchor: HTMLButtonElement) => void;
  run: Run;
}) {
  const { clip, createdAt } = card;
  const long = clip.text.length > 420 || clip.text.split("\n").length > 6;
  const [revealed, reveal] = useState(0);
  useEffect(() => {
    if (!revealed) return;
    const hide = () => {
      reveal(0);
    };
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
  const preview = long ? `${clip.text.slice(0, 420).split("\n").slice(0, 6).join("\n")}…` : clip.text;
  const source =
    devices.find((d) => d.id === clip.creator)?.name ??
    sync.view().direct?.peers.find((p) => p.id === clip.creator)?.name ??
    t("Otro dispositivo");
  return (
    <article className="clip-item" data-selected={checked} data-kind={link ? "url" : "text"}>
      <div className="clip-kind">
        {selection ? (
          <label>
            <input
              aria-label={t("Seleccionar clip")}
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
      <div className="clip-content">
        <p id={clip.operationId} className={mono ? "body mono" : "body"} dir="auto">
          {hidden ? t("Clip sensible") : preview}
        </p>
        {!selection && !hidden && (
          <button
            className="open-clip"
            aria-label={t("Abrir clip")}
            aria-describedby={clip.operationId}
            aria-haspopup="dialog"
            onClick={() => onRead({ clip, revealUntil: revealed })}
          />
        )}
        {!selection && clip.sensitive && (
          <button className="link reveal" onClick={() => reveal(revealed ? 0 : Date.now() + 15000)}>
            {revealed ? (
              <>
                <EyeOff />
                {t("Ocultar")}
              </>
            ) : (
              <>
                <Eye />
                {t("Mostrar 15 s")}
              </>
            )}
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
        {clip.revision > 1 && <span>{t("Editado")}</span>}
        <span className="expiry">
          <Clock3 />
          {clip.expiresAt === null
            ? t("Sin caducidad")
            : t("Vence {date}", { date: clipDate(clip.expiresAt) })}
        </span>
      </div>
      {!selection && (
        <div className="clip-actions">
          <button
            title={clip.favorite ? t("Quitar de favoritos") : t("Marcar favorito")}
            aria-label={clip.favorite ? t("Quitar de favoritos") : t("Marcar favorito")}
            aria-pressed={clip.favorite}
            className="favorite"
            onClick={() => run(() => sync.save([modify(clip, sync.now(), "favorite")]))}
          >
            <Star fill={clip.favorite ? "currentColor" : "none"} />
          </button>

          <CopyButton text={clip.text} />
          <button
            className="delete-clip"
            aria-label={t("Eliminar clip")}
            title={t("Eliminar clip")}
            aria-haspopup="dialog"
            onClick={(e) => onRemove(e.currentTarget)}
          >
            <Trash2 />
          </button>
        </div>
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
  const [opened, setOpened] = useState<OpenClip | null>(null);
  const closeReader = useCallback(() => setOpened(null), []);
  const [links, setLinks] = useState(false);
  const [order, setOrder] = useState<Order>("recent");
  const [more, setMore] = useState<HTMLButtonElement | null>(null);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const closeDialog = useCallback(() => setRemoval(null), []);
  const search = useRef<HTMLInputElement>(null);
  useMobileSearch(search, active);
  useEffect(() => {
    if (!active) {
      setOpened(null);
      setSelection(null);
      setRemoval(null);
      setMore(null);
    }
  }, [active]);
  const devices = view.info?.devices ?? [];
  const hasClips = view.cards.some((c) => !expired(c.clip.expiresAt, now));
  const cards = filterCards(view.cards, query, favorites, origin, now, links, order);
  const visible = cards.slice(0, limit);
  const current = opened
    ? view.cards.find(({ clip }) => clip.clipId === opened.clip.clipId && !expired(clip.expiresAt, now))
        ?.clip
    : undefined;
  const selected = selection ? cards.filter((c) => selection.has(c.clip.operationId)) : [];
  const extra = Number(links) + Number(Boolean(origin)) + Number(order !== "recent");
  const filtered = Boolean(query || favorites || origin || links);
  const loading =
    !view.error && !view.cards.length && (!view.info || view.direct?.status === "starting");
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
        document.querySelector<HTMLElement>("#editor")?.focus();
      }
      if (e.key === "Escape") setSelection(null);
    };
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [shortcutsEnabled]);
  return (
    <div className="stack clips">
      <Composer active={active} sync={sync} duration={duration} />
      {active && opened && (
        <ClipDialog
          key={opened.clip.clipId}
          opened={opened}
          current={current}
          now={now}
          duration={duration}
          sync={sync}
          mono={mono}
          close={closeReader}
        />
      )}
      <div className="history">
        <h2>
          {t("Historial")} {!loading && <span aria-live="polite">{number(cards.length)}</span>}
        </h2>
        {(hasClips || selection) && (
          <div className="history-actions">
            <button
              className="select-mode"
              disabled={!cards.length && !selection}
              aria-pressed={!!selection}
              onClick={() => setSelection(selection ? null : new Set())}
            >
              <ListChecks />
              {selection ? t("Cancelar") : t("Seleccionar")}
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
              aria-label={t("Buscar clips")}
              placeholder={t("Buscar clips")}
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
                aria-label={t("Limpiar búsqueda")}
                onClick={() => {
                  setQuery("");
                  reset();
                  search.current?.focus();
                }}
              >
                <X />
              </button>
            ) : (
              shortcutsEnabled && !touchInput && <kbd>/</kbd>
            )}
          </div>
          <button
            aria-label={t("Favoritos")}
            title={t("Favoritos")}
            aria-pressed={favorites}
            onClick={() => {
              setFavorites(!favorites);
              reset();
            }}
          >
            <Star fill={favorites ? "currentColor" : "none"} />
            <span>{t("Favoritos")}</span>
          </button>
          <button
            aria-label={t("Filtros")}
            title={t("Filtros")}
            aria-haspopup="dialog"
            aria-controls={more ? "clip-filters" : undefined}
            aria-expanded={!!more}
            data-active={extra > 0 || !!more}
            onClick={(e) => setMore(more ? null : e.currentTarget)}
          >
            <SlidersHorizontal />
            <span>{t("Filtros")}</span>
            {extra > 0 && <b>{extra}</b>}
          </button>
        </div>
        {more && active && (
          <Popover
            toggleId="clip-filters"
            anchor={more}
            className="advanced"
            title={t("Filtros")}
            close={() => setMore(null)}
          >
            <h2>{t("Filtros")}</h2>
            {view.direct?.active && (
              <Select
                label={t("Filtrar por dispositivo")}
                icon={MonitorSmartphone}
                value={origin}
                options={[
                  { value: "", label: t("Todos los dispositivos") },
                  ...view.direct.peers.map((d) => ({
                    value: d.self ? sync.user.keys.identity.id : d.id,
                    label: d.name,
                  })),
                ]}
                onChange={(v) => {
                  setOrigin(v);
                  reset();
                }}
              />
            )}
            <Select<Order>
              label={t("Ordenar clips")}
              icon={ArrowUpDown}
              value={order}
              options={[
                { value: "recent", label: t("Más recientes") },
                { value: "oldest", label: t("Más antiguos") },
                { value: "expiry", label: t("Vencen primero") },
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
              {t("Solo enlaces")}
            </button>
            <div className="row">
              <button className="link" disabled={!filtered && !extra} onClick={clear}>
                {t("Restablecer")}
              </button>
              <button
                className="primary"
                onClick={() => {
                  more.focus({ preventScroll: true });
                  setMore(null);
                }}
              >
                {t("Listo")}
              </button>
            </div>
          </Popover>
        )}
      </div>
      {selection && (
        <fieldset className="panel selection row" aria-label={t("Acciones de selección")}>
          <label className="cluster">
            <input
              type="checkbox"
              aria-label={t("Seleccionar todos los resultados")}
              checked={cards.length > 0 && selected.length === cards.length}
              onChange={(e) =>
                setSelection(new Set(e.target.checked ? cards.map((c) => c.clip.operationId) : []))
              }
            />
            <span aria-live="polite">
              {t("{selected} de {total}", { selected: selected.length, total: cards.length })}
            </span>
          </label>
          <div className="cluster">
            {selected.length && !selected.some((c) => c.clip.sensitive) ? (
              <CopyButton
                key={selected.map((c) => c.clip.operationId).join(",")}
                label={t("Copiar selección")}
                text={selected.map((c) => c.clip.text).join("\n")}
              />
            ) : (
              <button
                aria-label={t("Copiar selección")}
                title={
                  selected.length
                    ? t("Copia los clips sensibles por separado")
                    : t("Selecciona clips para copiar")
                }
                disabled
              >
                <Copy />
              </button>
            )}
            <button
              className="danger"
              disabled={!selected.length}
              aria-label={t("Eliminar selección")}
              title={t("Eliminar selección")}
              aria-haspopup="dialog"
              onClick={(e) =>
                setRemoval({ anchor: e.currentTarget, cards: selected, scope: "selection" })
              }
            >
              <Trash2 />
            </button>
            <button
              aria-label={t("Cerrar selección")}
              title={t("Cerrar selección")}
              onClick={() => setSelection(null)}
            >
              <X />
            </button>
          </div>
        </fieldset>
      )}
      <div className="stack results">
        {visible.length > 0 && (
          <div className="clip-list">
            {visible.map((card) => (
              <ClipCard
                key={card.clip.operationId}
                {...{ card, devices, sync, mono, run, selection, toggle }}
                onRead={setOpened}
                onRemove={(anchor) => setRemoval({ anchor, cards: [card], scope: "single" })}
              />
            ))}
          </div>
        )}
        {cards.length > limit && (
          <button className="soft" onClick={() => setLimit(limit + 30)}>
            {t("Ver más clips")}
          </button>
        )}
        {loading && <Skeleton label={t("Cargando historial")} />}
        {!loading && !cards.length && (
          <div className="empty">
            <div className="empty-art" aria-hidden="true">
              <span />
              <span />
              <span>{filtered ? <Search /> : <FileText />}</span>
            </div>
            <h3>{filtered ? t("No hay coincidencias") : t("Aún no hay clips")}</h3>
            <p>
              {filtered
                ? t("Prueba con otro texto o cambia los filtros.")
                : t("Guarda tu primer texto para copiarlo desde tus dispositivos.")}
            </p>
            {filtered ? (
              <button className="link" onClick={clear}>
                {t("Limpiar filtros")}
              </button>
            ) : (
              <button
                className="link"
                onClick={() => document.querySelector<HTMLElement>("#editor")?.focus()}
              >
                <Plus />
                {t("Escribir un clip")}
              </button>
            )}
          </div>
        )}
      </div>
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

type Removal = { anchor: HTMLButtonElement; cards: Card[]; scope: "single" | "selection" };
function RemovePopover({
  anchor,
  cards,
  scope,
  close,
  remove,
}: Removal & { close: () => void; remove: (targets: Card[]) => void }) {
  const [keep, setKeep] = useState(false);
  const targets = keep ? cards.filter((c) => !c.clip.favorite) : cards;
  const title = scope === "single" ? t("Eliminar clip") : t("Eliminar selección");
  return (
    <Popover anchor={anchor} title={title} close={close} className="confirmation">
      <h2>{title}</h2>
      <p>
        {scope === "single"
          ? t("Se borrará de tus dispositivos.")
          : t("Se borrarán de tus dispositivos.")}{" "}
        {t("Esta acción no se puede deshacer.")}
      </p>
      {scope !== "single" && cards.some((c) => c.clip.favorite) && (
        <label className="check">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          {t("Conservar favoritos")}
        </label>
      )}
      {!targets.length && (
        <small>{t("Todos son favoritos. Desmarca la casilla para incluirlos.")}</small>
      )}
      <div className="cluster">
        <button onClick={close}>{t("Cancelar")}</button>
        <button
          className="destructive"
          disabled={!targets.length}
          onClick={() => {
            remove(targets);
            close();
          }}
        >
          {targets.length
            ? plural(targets.length, "Eliminar {count} clip", "Eliminar {count} clips")
            : t("Eliminar")}
        </button>
      </div>
    </Popover>
  );
}
