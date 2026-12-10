import { autoUpdate, flip, offset, shift, size, useFloating } from "@floating-ui/react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { onNavigation } from "./navigation";

// Native light dismissal keeps the page interactive. Floating UI accounts for
// the visual viewport (including the on-screen keyboard) and edge collisions.
export function Popover({
  anchor,
  title,
  children,
  close,
  className = "",
  toggleId,
}: {
  anchor: HTMLButtonElement;
  title: string;
  children: ReactNode;
  close: () => void;
  className?: string;
  toggleId?: string;
}) {
  const nav = toggleId ? document.querySelector("nav") : null;
  const bottom =
    nav && getComputedStyle(nav).position === "fixed" ? nav.getBoundingClientRect().height : 0;
  const padding = { top: 12, bottom: 12 + bottom, left: 12, right: 12 };
  const { refs, floatingStyles, isPositioned } = useFloating({
    elements: { reference: anchor },
    placement: "bottom-end",
    strategy: "fixed",
    transform: false,
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(7),
      flip({ padding }),
      shift({ padding }),
      size({
        padding,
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
    // A toggle owns its own dismissal. Native light dismissal otherwise closes
    // on pointerdown and the following click opens the same popup again.
    const outside = (event: Event) => {
      const path = event.composedPath();
      if (!path.includes(node) && !path.includes(anchor)) dismiss();
    };
    const observe = toggleId
      ? new IntersectionObserver(([entry]) => {
          if (!entry.isIntersecting) dismiss();
        })
      : null;
    observe?.observe(anchor);
    if (toggleId) {
      document.addEventListener("pointerdown", outside, true);
      document.addEventListener("focusin", outside);
    }
    node.showPopover();
    const unsubscribe = onNavigation(dismiss);
    return () => {
      observe?.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      unsubscribe();
      if (node.matches(":popover-open")) node.hidePopover();
    };
  }, [anchor, refs, toggleId]);
  useLayoutEffect(() => {
    if (!isPositioned) return;
    const node = refs.floating.current;
    const target = node?.querySelector<HTMLElement>("textarea,button:not(:disabled),a");
    target?.focus({ preventScroll: true });
    if (target instanceof HTMLTextAreaElement) target.select();
  }, [isPositioned, refs]);
  return (
    <div
      id={toggleId}
      popover={toggleId ? "manual" : "auto"}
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
