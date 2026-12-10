import { name as deviceName } from "@klipby/protocol";
import { Check, Pencil, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { renameBrowser } from "./browser";
import type { Sync } from "./sync";

export function DeviceName({ sync, name }: { sync: Sync; name: string }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function edit() {
    setValue(name);
    setError("");
    setEditing(true);
  }
  function close() {
    setEditing(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editing]);
  if (!editing)
    return (
      <div className="device-name">
        <strong onDoubleClick={edit}>{name}</strong>
        <button
          ref={trigger}
          className="edit-name"
          aria-label="Cambiar nombre"
          title="Cambiar nombre"
          onClick={edit}
        >
          <Pencil />
        </button>
      </div>
    );
  return (
    <form
      className="edit-device"
      onSubmit={async (event) => {
        event.preventDefault();
        const parsed = deviceName.safeParse(value);
        if (!parsed.success) return setError("Escribe un nombre válido.");
        if (busy || parsed.data === name) return;
        setBusy(true);
        try {
          await renameBrowser(sync, parsed.data);

          close();
        } catch {
          setError("No se pudo guardar el nombre.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div>
        <input
          aria-label="Nombre del dispositivo"
          value={value}
          ref={input}
          maxLength={48}
          required
          onChange={(e) => {
            setValue(e.target.value);
            setError("");
          }}
          disabled={busy}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.nativeEvent.isComposing) close();
          }}
        />
        <button
          className="soft"
          aria-label="Guardar nombre"
          title="Guardar nombre"
          disabled={busy || !value.trim() || value.trim() === name}
        >
          <Check />
        </button>
        <button type="button" aria-label="Cancelar" title="Cancelar" disabled={busy} onClick={close}>
          <X />
        </button>
      </div>
      {error && <small role="alert">{error}</small>}
    </form>
  );
}
