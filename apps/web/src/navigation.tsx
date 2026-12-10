import type { ComponentProps } from "react";
import { pagePaths } from "../routes";

type Page = keyof typeof pagePaths;

export function onNavigation(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener("klipby:navigate", listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener("klipby:navigate", listener);
  };
}

export function goToPage(page: Page) {
  const path = pagePaths[page];
  if (location.pathname === path && !location.search && !location.hash) return;
  history.pushState(null, "", path);
  window.dispatchEvent(new Event("klipby:navigate"));
}

export function PageLink({
  page,
  ...props
}: Omit<ComponentProps<"a">, "href" | "onClick"> & { page: Page }) {
  return (
    <a
      {...props}
      href={pagePaths[page]}
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)
          return;
        e.preventDefault();
        if (location.pathname === pagePaths[page]) {
          window.scrollTo(0, 0);
          document.querySelector<HTMLElement>(".page-title h1")?.focus({ preventScroll: true });
        }
        goToPage(page);
      }}
    />
  );
}
