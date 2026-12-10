import { type RefObject, useEffect } from "react";

// Align once on focus, then follow keyboard resizing until the user starts scrolling.
export function useMobileSearch(ref: RefObject<HTMLInputElement | null>, active: boolean) {
  useEffect(() => {
    const input = ref.current;
    const row = input?.closest<HTMLElement>(".filters");
    const clips = input?.closest<HTMLElement>(".clips");
    if (!active || !input || !row || !clips) return;
    const viewport = window.visualViewport;
    const mobile = matchMedia("(max-width: 820px), (pointer: coarse)");
    let frame = 0;
    let correction = 0;
    const composer = clips.querySelector(":scope > .composer");
    const observer = new ResizeObserver(resized);
    const stop = () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(correction);
      viewport?.removeEventListener("resize", resized);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("wheel", stop);
    };
    const align = (smooth: boolean) => {
      if (document.activeElement !== input || !mobile.matches || (viewport && viewport.scale > 1.02))
        return;
      const inset = parseFloat(getComputedStyle(row).scrollMarginTop) || 12;
      const delta = row.getBoundingClientRect().top - (viewport?.offsetTop ?? 0) - inset;
      if (Math.abs(delta) > 2)
        window.scrollBy({
          top: delta,
          behavior:
            smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
        });
    };
    function resized() {
      clearTimeout(correction);
      correction = window.setTimeout(() => align(false), 100);
    }
    const focus = () => {
      if (!mobile.matches) return;
      stop();
      clips.dataset.searching = "";
      frame = requestAnimationFrame(() => align(true));
      // The draft row can still be collapsing after a save.
      if (composer) observer.observe(composer);
      viewport?.addEventListener("resize", resized);
      window.addEventListener("touchstart", stop, { passive: true });
      window.addEventListener("wheel", stop, { passive: true });
    };
    // Keep enough space for a short list when focus moves to a result or filter.
    const reset = () => {
      if (window.scrollY <= 1 && document.activeElement !== input) delete clips.dataset.searching;
    };
    input.addEventListener("focus", focus);
    input.addEventListener("blur", stop);
    window.addEventListener("scroll", reset, { passive: true });
    return () => {
      stop();
      delete clips.dataset.searching;
      input.removeEventListener("focus", focus);
      input.removeEventListener("blur", stop);
      window.removeEventListener("scroll", reset);
    };
  }, [active, ref]);
}
