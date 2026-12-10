import {
  autoUpdate,
  flip,
  offset,
  shift,
  size,
  useClick,
  useDismiss,
  useFloating,
  useInteractions,
  useListNavigation,
  useRole,
  useTypeahead,
} from "@floating-ui/react";
import { Check, ChevronDown, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Choice<T> = { value: T; label: string; lang?: string };
type Props<T> = {
  id?: string;
  label: string;
  displayValue?: string;
  description?: string;
  icon?: LucideIcon;
  align?: "start" | "end";
  value: T;
  options: readonly Choice<T>[];
  disabled?: boolean;
  onChange: (value: T) => void;
};

export function Select<T extends string | number>({
  id,
  label,
  displayValue,
  description,
  icon: Icon,
  align = "start",
  value,
  options,
  disabled,
  onChange,
}: Props<T>) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const list = useRef<(HTMLElement | null)[]>([]);
  const labels = useRef<string[]>([]);
  const selected = options.findIndex((o) => o.value === value);
  const { refs, floatingStyles, context, isPositioned } = useFloating<HTMLButtonElement>({
    open,
    onOpenChange: setOpen,
    placement: `bottom-${align}`,
    strategy: "fixed",
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(6),
      flip({ padding: 10 }),
      shift({ padding: 10 }),
      size({
        padding: 10,
        apply({ rects, availableHeight, availableWidth, elements }) {
          const menu = elements.floating;
          menu.style.width = `${Math.min(availableWidth, Math.max(224, rects.reference.width))}px`;
          menu.style.maxHeight = `${Math.max(0, Math.min(340, availableHeight))}px`;
        },
      }),
    ],
  });
  useEffect(() => {
    labels.current = options.map((o) => o.label);
    list.current.length = options.length;
  }, [options]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("hashchange", close);
    return () => window.removeEventListener("hashchange", close);
  }, [open]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  const select = (index: number) => {
    const option = options[index];
    if (!option) return;
    if (option.value !== value) onChange(option.value);
    setOpen(false);
    refs.domReference.current?.focus({ preventScroll: true });
  };
  const click = useClick(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: "select" });
  const navigation = useListNavigation(context, {
    listRef: list,
    activeIndex: active,
    selectedIndex: selected,
    onNavigate: setActive,
    loop: true,
    virtual: true,
    focusItemOnOpen: true,
    scrollItemIntoView: { block: "nearest", inline: "nearest" },
  });
  const typeahead = useTypeahead(context, {
    listRef: labels,
    activeIndex: active,
    selectedIndex: selected,
    onMatch: setActive,
    enabled: open,
  });
  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions([
    click,
    dismiss,
    role,
    navigation,
    typeahead,
  ]);
  return (
    <>
      <button
        className="choice"
        type="button"
        disabled={disabled}
        id={id}
        aria-label={label}
        aria-description={description}
        title={description ? `${label} · ${description}` : undefined}
        ref={refs.setReference}
        {...getReferenceProps({
          onClick: () => refs.domReference.current?.focus({ preventScroll: true }),
          onKeyDown(e) {
            if (!open) return;
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              return;
            }
            if (e.key === "Tab") {
              setOpen(false);
              return;
            }
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              select(active ?? selected);
            }
          },
        })}
      >
        {Icon && <Icon />}
        <span lang={options[selected]?.lang}>{displayValue ?? options[selected]?.label ?? label}</span>
        <ChevronDown className="caret" />
      </button>
      {open &&
        createPortal(
          <div
            className="choice-list"
            ref={refs.setFloating}
            style={{ ...floatingStyles, visibility: isPositioned ? "visible" : "hidden" }}
            {...getFloatingProps({ "aria-label": label })}
          >
            {options.map((option, index) => (
              <button
                key={option.value}
                ref={(node) => {
                  list.current[index] = node;
                }}
                type="button"
                tabIndex={-1}
                data-current={index === active}
                {...getItemProps({
                  active: index === active,
                  selected: index === selected,
                  onMouseDown: (e) => e.preventDefault(),
                  onClick: () => select(index),
                })}
              >
                <span lang={option.lang}>{option.label}</span>
                {index === selected && <Check />}
              </button>
            ))}
          </div>,
          refs.domReference.current?.closest("dialog,[popover]") ?? document.body,
        )}
    </>
  );
}
