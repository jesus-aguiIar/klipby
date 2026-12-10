import { openClip, seal, signClip } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import { ApiError, message } from "./api";
import { commitBrowser } from "./browser";
import { Direct, type DirectView } from "./direct";
import { t } from "./i18n";
import { type Change, change, type Draft, draft, type Installation, type Local } from "./local";
import { type Card, searchIndex } from "./model";
import { expiredKey } from "./replica";

export type View = {
  direct?: DirectView;
  migration?: string;
  cards: Card[];
  info?: p.Directory;
  error: string;
};
const empty: View = {
  cards: [],
  error: "",
};

export class Sync {
  readonly db: Local;
  readonly user: Installation;
  preserveDraft: () => Promise<void> = async () => {};
  restoredDraft: (value: Draft, id: string) => void = () => {};
  draftReady: () => Promise<boolean> = async () => true;
  private listeners = new Set<() => void>();
  private state = empty;
  private cache = new Map<string, { jwe: string; card: Card }>();
  readonly direct: Direct;
  private channel: BroadcastChannel;
  private stopped = false;
  private pulse?: number;
  private reloadNumber = 0;
  constructor(db: Local, user: Installation) {
    this.channel = new BroadcastChannel(db.name);
    this.db = db;
    this.user = user;
    this.direct = new Direct(
      db,
      user,
      (direct) => {
        if (direct.needsVault && !this.stopped) {
          this.user.needsVault = direct.needsVault;
          this.channel.postMessage({ lock: direct.needsVault });
          void this.db.put("state", direct.needsVault, "cloud-lock").catch(() => {});
        }
        this.update({ direct });
      },
      () => {
        if (this.stopped) return;
        this.channel.postMessage("changes");
        this.sync();
      },
    );
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  view = () => this.state;
  private update(part: Partial<View>) {
    if (!this.stopped) {
      this.state = { ...this.state, ...part };
      for (const fn of this.listeners) fn();
    }
  }
  now = () => Date.now();
  migration = (migration?: string) => this.update({ migration });
  private wake = () => {
    if (document.hidden) return;
    void this.refresh().catch((e) => this.update({ error: message(e) }));
  };
  start() {
    this.direct.start();
    this.channel.onmessage = (e) => {
      if (e.data?.lock === "vault" || e.data?.lock === "rotating") {
        if (!this.user.vault) {
          this.user.needsVault = e.data.lock;
          this.update({ cards: [] });
        }
        return;
      }
      if (e.data === "changes") this.direct.push();
      if (e.data === "rename") this.direct.rename();
      void this.refresh().catch((e) => this.update({ error: message(e) }));
    };
    document.addEventListener("visibilitychange", this.wake);
    window.addEventListener("pageshow", this.wake);
    window.addEventListener("focus", this.wake);
    window.addEventListener("online", this.wake);
    this.pulse = window.setInterval(() => {
      if (this.state.cards.some((c) => p.expired(c.clip.expiresAt, this.now())))
        void this.refresh().catch((e) => this.update({ error: message(e) }));
    }, 5000);
    this.wake();
    return () => {
      this.stopped = true;
      this.direct.stop();
      this.reloadNumber++;
      this.cache.clear();
      this.state = empty;
      this.channel.close();
      window.clearInterval(this.pulse);
      document.removeEventListener("visibilitychange", this.wake);
      window.removeEventListener("pageshow", this.wake);
      window.removeEventListener("focus", this.wake);
      window.removeEventListener("online", this.wake);
    };
  }
  private async decode(item: p.StoredClip, info: p.Directory) {
    const { box, meta } = item;
    const cached = this.cache.get(meta.clipId);
    if (box.recipient !== this.user.keys.identity.id || box.kid !== this.user.keys.identity.receiveId)
      throw new ApiError("corrupt");
    if (cached && cached.jwe === box.jwe && p.sameMetadata(meta, cached.card.clip)) return cached.card;
    const author = info.devices.find((d) => d.id === meta.author);
    if (!author || meta.space !== this.user.space) throw new ApiError("identity");
    try {
      const { clip } = await openClip(box, this.user.keys, meta, author);
      const card = {
        clip,
        createdAt: item.createdAt,
        index: clip.sensitive ? "" : searchIndex(clip.text),
      };
      this.cache.set(meta.clipId, { jwe: box.jwe, card });
      return card;
    } catch {
      throw new ApiError("corrupt");
    }
  }
  private async refresh() {
    const ticket = ++this.reloadNumber;
    const [stored, ids] = await Promise.all([
      this.db.get("state", "directory"),
      this.db.getAllKeys("clips"),
    ]);
    const info = p.directory.optional().parse(stored);
    const now = Date.now();
    let corrupt = false;
    const cards: Card[] = [];

    if (info) {
      for (let i = 0; i < ids.length; i += 32) {
        if (ticket !== this.reloadNumber || this.stopped) return;
        const chunk = await Promise.all(ids.slice(i, i + 32).map((id) => this.db.get("clips", id)));
        for (const data of chunk) {
          if (!data) continue;
          try {
            const item = p.record.parse(data);
            if (!p.expired(item.meta.expiresAt, now)) cards.push(await this.decode(item, info));
            else {
              const tx = this.db.transaction(["clips", "state"], "readwrite");
              const clips = tx.objectStore("clips"),
                state = tx.objectStore("state");
              const { clipId, operationId, revision } = item.meta;
              if (
                (await clips.get(clipId))?.meta.operationId === operationId &&
                !(await state.get("rotation"))
              ) {
                await state.put({ clipId, operationId, revision }, expiredKey(clipId));
                await clips.delete(clipId);
              }
              await tx.done;
              this.direct.push();
            }
          } catch {
            corrupt = true;
          }
        }
        if (i === 0 && !this.state.cards.length && ticket === this.reloadNumber)
          this.update({ cards: [...cards], info });
      }
    }
    if (ticket !== this.reloadNumber || this.stopped) return;
    const valid = new Set(cards.map((c) => c.clip.clipId));
    for (const id of this.cache.keys()) if (!valid.has(id)) this.cache.delete(id);
    this.update({
      cards,
      info,
      error: corrupt
        ? t("Hay clips que no se pudieron verificar. Conserva los datos y revisa tu copia cifrada.")
        : "",
    });
  }
  private async prepare(value: Change, info: p.Directory): Promise<p.Operation> {
    const { identity: user } = this.user.keys;
    const meta: p.Metadata = {
      v: 1,
      purpose: "clip.state",
      operationId: crypto.randomUUID(),
      author: user.id,
      signId: user.signId,
      space: info.space,
      membership: info.membership,
      clipId: value.clipId,
      creator: value.creator,
      baseRevision: value.baseRevision,
      revision: value.baseRevision + 1,
      expiresAt: value.expiresAt,
    };
    if (value.kind === "delete") return { kind: "delete", meta };
    const jws = await signClip(
      {
        ...meta,
        text: value.text,
        favorite: value.favorite,
        ...(value.sensitive ? { sensitive: true as const } : {}),
      },
      this.user.keys,
    );
    const boxes = [await seal(jws, user, "clip")];
    return { kind: "put", meta, boxes };
  }
  renamed() {
    this.channel.postMessage("rename");
    this.direct.rename();
    this.sync();
  }
  sync = () => {
    void this.refresh().catch((e) => this.update({ error: message(e) }));
  };
  async save(
    values: Change[],
    options?: { draftId?: string | null; restore?: Draft; expectedOperation?: string },
  ) {
    if (values.some((v) => p.expired(v.expiresAt, this.now()))) throw new ApiError("expired");
    const restored = options?.restore
      ? {
          id: crypto.randomUUID(),
          box: await seal(
            JSON.stringify(draft.parse(options.restore)),
            this.user.keys.identity,
            "local",
          ),
        }
      : undefined;
    if (this.stopped) throw new ApiError("locked");
    const info = this.state.info;
    if (!info || info.selfId !== this.user.keys.identity.id || info.space !== this.user.space)
      throw new ApiError("identity");
    const ops = [];
    for (const value of values)
      ops.push({ op: await this.prepare(change.parse(value), info), createdAt: value.savedAt });
    if (this.stopped) throw new ApiError("locked");
    await commitBrowser(this.db, this.user, ops, options?.draftId, restored, options?.expectedOperation);
    this.direct.push();
    if (restored && options?.restore) this.restoredDraft(options.restore, restored.id);
    if (!this.stopped) this.channel.postMessage("changes");
    await this.refresh();
  }
}
