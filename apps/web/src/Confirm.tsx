import { TriangleAlert } from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Prompt = { title: string; detail: string; action: string; onAccept: () => void };
export function ConfirmDialog({
  title,
  detail,
  action,
  onAccept,
  onCancel,
}: Prompt & { onCancel: () => void }) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  useLayoutEffect(() => {
    window.addEventListener("hashchange", onCancel);
    return () => window.removeEventListener("hashchange", onCancel);
  }, [onCancel]);
  return createPortal(
    <dialog
      className="confirmation"
      ref={ref}
      aria-labelledby={id}
      aria-describedby={`${id}-detail`}
      onCancel={onCancel}
    >
      <div className="stack">
        <h2 id={id}>
          <TriangleAlert />
          {title}
        </h2>
        <p id={`${id}-detail`}>{detail}</p>
        <div className="cluster">
          <button type="button" onClick={onCancel}>
            Cancelar
          </button>
          <button
            type="button"
            className="destructive"
            onClick={() => {
              ref.current?.close();
              onAccept();
            }}
          >
            {action}
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
export function ConfirmButton({
  children,
  className,
  ...prompt
}: Prompt & { children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={className} type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {children}
      </button>
      {open && (
        <ConfirmDialog
          {...prompt}
          onCancel={() => setOpen(false)}
          onAccept={() => {
            setOpen(false);
            prompt.onAccept();
          }}
        />
      )}
    </>
  );
}
