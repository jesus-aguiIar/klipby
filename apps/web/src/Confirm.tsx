import { TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { t } from "./i18n";
import { Popover } from "./Popover";

type Prompt = { title: string; detail: string; action: string; onAccept: () => void };
export function ConfirmPopover({
  anchor,
  title,
  detail,
  action,
  onAccept,
  onCancel,
}: Prompt & { anchor: HTMLButtonElement; onCancel: () => void }) {
  return (
    <Popover anchor={anchor} title={title} close={onCancel} className="confirmation">
      <h2>
        <TriangleAlert />
        {title}
      </h2>
      <p>{detail}</p>
      <div className="cluster">
        <button
          type="button"
          onClick={() => {
            onCancel();
            anchor.focus({ preventScroll: true });
          }}
        >
          {t("Cancelar")}
        </button>
        <button type="button" className="destructive" onClick={onAccept}>
          {action}
        </button>
      </div>
    </Popover>
  );
}
export function ConfirmButton({
  children,
  className,
  ...prompt
}: Prompt & { children: ReactNode; className?: string }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        className={className}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        {children}
      </button>
      {anchor && (
        <ConfirmPopover
          {...prompt}
          anchor={anchor}
          onCancel={() => setAnchor(null)}
          onAccept={() => {
            setAnchor(null);
            prompt.onAccept();
          }}
        />
      )}
    </>
  );
}
