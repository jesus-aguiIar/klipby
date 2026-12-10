import type { Cloud } from "./cloud";
import { configured } from "./cloudConfig";
import { t } from "./i18n";
import type { Installation, Local } from "./local";

export type DirectView = {
  leader?: boolean;
  active?: boolean;
  status: "local" | "starting" | "online" | "syncing" | "offline" | "error";
  needsVault?: "rotating" | "vault";
  peers: { id: string; name: string; self: boolean }[];
  error?: string;
};
const initial: DirectView = { status: "local", peers: [] };
export class Direct {
  private db: Local;
  private user: Installation;
  private changed: () => void;
  private emit: (view: DirectView) => void;
  private view = initial;
  private release?: AbortController;
  private client?: Cloud;
  constructor(db: Local, user: Installation, emit: (view: DirectView) => void, changed: () => void) {
    this.db = db;
    this.user = user;
    this.emit = emit;
    this.changed = changed;
  }
  private update = (part: Partial<DirectView>) => {
    this.view = { ...this.view, ...part };
    this.emit(this.view);
  };
  start() {
    if (this.release || !configured) return;
    const release = new AbortController();
    this.release = release;
    this.view = initial;
    this.update({ leader: false, active: true });
    let lastAttempt = 0;
    const reconnect = () => {
      if (document.hidden || !navigator.onLine || !this.client || this.view.needsVault) return;
      if (this.view.status === "online" || this.view.status === "syncing") return this.push();
      if (Date.now() - lastAttempt < 10000) return;
      lastAttempt = Date.now();
      void this.client.start();
    };
    window.addEventListener("online", reconnect, { signal: release.signal });
    document.addEventListener("visibilitychange", reconnect, { signal: release.signal });
    void navigator.locks
      .request(`klipby-sync-leader:${this.db.name}`, { signal: release.signal }, async () => {
        const { Cloud } = await import("./cloud");
        if (release.signal.aborted) return;
        this.update({ leader: true });
        this.client = new Cloud(this.db, this.user, this.changed, (part) => {
          if (!release.signal.aborted) this.update(part);
        });
        void this.client.start();
        await new Promise<void>((done) =>
          release.signal.addEventListener("abort", () => done(), { once: true }),
        );
      })
      .catch(() => {
        if (!release.signal.aborted)
          this.update({ status: "error", error: t("No se pudo iniciar la sincronización.") });
      });
  }
  stop() {
    this.release?.abort();
    this.release = undefined;
    this.client?.stop();
    this.client = undefined;
    this.view = initial;
  }
  retry = () => {
    if (this.view.status === "online" || this.view.status === "syncing") return this.push();
    return this.client?.start();
  };
  rename = () =>
    this.client?.rename().catch(() => this.update({ error: t("No se pudo actualizar el nombre.") }));
  push = () => this.client?.push();
}
