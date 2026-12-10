import { useCallback, useEffect, useRef, useState } from "react";
import type { Sync } from "./sync";
import { idleMinutes } from "./VaultPanel";
import { audit } from "./vault";

export function useProtection(sync: Sync, onLock: () => Promise<void>) {
  const [guard, setGuard] = useState(false);
  const [warning, setWarning] = useState(false);
  const locking = useRef(false);
  const last = useRef(Date.now());
  const current = useRef(onLock);
  current.current = onLock;
  const channel = useRef<BroadcastChannel | null>(null);
  const lock = useCallback(
    async (reason: "idle" | "locked", propagate = false) => {
      if (!sync.user.vault || locking.current) return;
      locking.current = true;
      sync.direct?.stop();
      document.documentElement.dataset.locking = "true";
      if (propagate) channel.current?.postMessage("lock");
      try {
        await sync.preserveDraft();
        await audit(sync.db, reason);

        await current.current();
      } catch {
        // Keep a failed draft alive under a reauthentication screen.
        setGuard(true);
      } finally {
        delete document.documentElement.dataset.locking;
      }
    },
    [sync],
  );
  useEffect(() => {
    const release = new AbortController();
    void navigator.locks
      .request(
        "klipby-view",
        { mode: "shared", signal: release.signal },
        () =>
          new Promise<void>((done) => {
            if (release.signal.aborted) done();
            else release.signal.addEventListener("abort", () => done(), { once: true });
          }),
      )
      .catch(() => {});
    if (!sync.user.vault) return () => release.abort();
    const bc = new BroadcastChannel("klipby-lock");
    channel.current = bc;
    bc.onmessage = (e) => {
      if (e.data === "lock") void lock("locked");
    };
    const check = () => {
      if (locking.current) return;
      if (Date.now() - last.current >= idleMinutes() * 60000 || Date.now() < last.current)
        void lock("idle");
    };
    const activity = (event: Event) => {
      if (!event.isTrusted) return;
      check();
      if (!locking.current && !document.hidden) last.current = Date.now();
    };
    const hide = () => void lock("idle");
    const events = ["pointerdown", "keydown", "wheel", "touchstart", "input"];
    for (const name of events) window.addEventListener(name, activity, { capture: true, passive: true });
    const timer = setInterval(check, 1000);
    document.addEventListener("visibilitychange", check, true);
    window.addEventListener("pageshow", check);
    window.addEventListener("pagehide", hide);
    return () => {
      release.abort();
      bc.close();
      channel.current = null;
      clearInterval(timer);
      for (const name of events) window.removeEventListener(name, activity, true);
      document.removeEventListener("visibilitychange", check, true);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("pagehide", hide);
    };
  }, [lock, sync, sync.user.vault]);
  return {
    guard,
    warning,
    lock: () => void lock("locked", true),
    resume: async () => {
      last.current = Date.now();
      locking.current = false;
      sync.direct?.start();
      setGuard(false);
      setWarning(true);
    },
  };
}

export function shieldBackground() {
  const hide = () => {
    document.documentElement.dataset.private = "true";
  };
  const update = () => {
    if (document.hidden) hide();
    else delete document.documentElement.dataset.private;
  };
  document.addEventListener("visibilitychange", update);
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", update);
  update();
}
