import { autoUpdate, flip, offset, shift, size, useFloating } from "@floating-ui/react";
import { type ReactNode, useLayoutEffect, useRef } from "react";

// Native light dismissal keeps the page interactive. Floating UI accounts for
// the visual viewport (including the on-screen keyboard) and edge collisions.
export function Popover({
  anchor,
  title,
  children,
  close,
  className = "",
}: {
  anchor: HTMLButtonElement;
  title: string;
  children: ReactNode;
  close: () => void;
  className?: string;
}) {
  const { refs, floatingStyles, isPositioned } = useFloating({
    elements: { reference: anchor },
    placement: "bottom-end",
    strategy: "fixed",
    transform: false,
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(7),
      flip({ padding: 12 }),
      shift({ padding: 12 }),
      size({
        padding: 12,
        apply({ availableHeight, elements }) {
          elements.floating.style.maxHeight = `${Math.max(0, availableHeight)}px`;
        },
      }),
    ],
  });
  const latest = useRef(close);
  latest.current = close;
  useLayoutEffect(() => {
    const node = refs.floating.current;
    if (!node || !anchor.isConnected) {
      latest.current();
      return;
    }
    const dismiss = () => latest.current();
    node.showPopover();
    window.addEventListener("hashchange", dismiss);
    return () => {
      window.removeEventListener("hashchange", dismiss);
      if (node.matches(":popover-open")) node.hidePopover();
    };
  }, [anchor, refs]);
  useLayoutEffect(() => {
    if (!isPositioned) return;
    const node = refs.floating.current;
    const target = node?.querySelector<HTMLElement>("textarea,button:not(:disabled),a");
    target?.focus({ preventScroll: true });
    if (target instanceof HTMLTextAreaElement) target.select();
  }, [isPositioned, refs]);
  return (
    <div
      popover="auto"
      role="dialog"
      aria-modal="false"
      aria-label={title}
      ref={refs.setFloating}
      className={`popover stack ${className}`}
      style={{ ...floatingStyles, visibility: isPositioned ? undefined : "hidden" }}
      onToggle={(e) => {
        if (e.newState === "closed") close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
          anchor.focus({ preventScroll: true });
        }
      }}
    >
      {children}
    </div>
  );
}
