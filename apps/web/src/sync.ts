import { openBox, openClip, seal, signClip, validateIdentity } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import { z } from "zod";
import { ApiError, type DeviceApi, deviceApi, directory, message } from "./api";
import {
  applyBatch,
  type Change,
  change,
  changeState,
  dequeue,
  enqueue,
  type Installation,
  type Local,
  queueIds as orderedQueueIds,
  type Pending,
  pending,
  readInstallation,
} from "./local";
import { type Card, type Queued, searchIndex } from "./model";

export type View = {
  migration?: string;
  cards: Card[];
  queue: Queued[];
  info?: p.Directory;
  online: boolean;
  busy: boolean;
  error: string;
  notice: string;
  offset: number;
};
const empty: View = {
  cards: [],
  queue: [],
  online: false,
  busy: false,
  error: "",
  notice: "",
  offset: 0,
};

export class Sync {
  readonly db: Local;
  readonly user: Installation;
  preserveDraft: () => Promise<void> = async () => {};
  draftReady: () => Promise<boolean> = async () => true;
  private listeners = new Set<() => void>();
  private state = empty;
  private cache = new Map<string, { jwe: string; card: Card }>();
  readonly api: DeviceApi;
  private stream?: AbortController;
  private channel = new BroadcastChannel("klipby");
  private running = false;
  private again = false;
  private stopped = false;
  private retries = 0;
  private lastContact = 0;
  private timer?: number;
  private pulse?: number;
  private reloadNumber = 0;
  private damaged = false;
  constructor(db: Local, user: Installation) {
    this.api = deviceApi(user);
    this.db = db;
    this.user = user;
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
  now = () => Date.now() + this.state.offset;
  migration = (migration?: string) => this.update({ migration });
  dismiss = () => this.update({ notice: "" });
  private wake = () => {
    if (document.hidden) return;
    if (Date.now() - this.lastContact > 60000) this.update({ online: false });
    void this.refresh().catch((e) => this.update({ error: message(e) }));
    this.sync();
  };
  start() {
    this.channel.onmessage = (e) => {
      if (e.data === "exit") {
        location.reload();
        return;
      }
      if (e.data === "queue") this.sync();
      void this.refresh().catch((e) => this.update({ error: message(e) }));
    };
    document.addEventListener("visibilitychange", this.wake);
    window.addEventListener("pageshow", this.wake);
    window.addEventListener("focus", this.wake);
    window.addEventListener("online", this.wake);
    this.pulse = window.setInterval(() => {
      if (Date.now() - this.lastContact >= 60000 && this.state.online) this.update({ online: false });
      if (
        this.state.cards.some((c) => p.expired(c.clip.expiresAt, this.now())) ||
        this.state.queue.some((q) => p.expired(q.value.expiresAt, this.now()))
      )
        void this.refresh().catch((e) => this.update({ error: message(e) }));
    }, 5000);
    this.wake();
    return () => {
      this.stopped = true;
      this.reloadNumber++;
      this.cache.clear();
      this.state = empty;
      this.stream?.abort();
      this.channel.close();
      window.clearTimeout(this.timer);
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
  private async unpack(entry: Pending) {
    const value = change.parse(JSON.parse(await openBox(entry.box, this.user.keys, "local")));
    if (value.clipId !== entry.id) throw new ApiError("corrupt");
    return value;
  }
  private async refresh() {
    const ticket = ++this.reloadNumber;
    const [stored, queueIds, ids] = await Promise.all([
      this.db.get("state", "directory"),
      orderedQueueIds(this.db),
      this.db.getAllKeys("clips"),
    ]);
    const info = p.directory.optional().parse(stored);
    const offset =
      z
        .number()
        .optional()
        .parse(await this.db.get("state", "offset")) ?? 0;
    const now = Date.now() + offset;
    let corrupt = Boolean(
      z
        .array(p.id)
        .optional()
        .parse(await this.db.get("state", "invalid"))?.length,
    );
    const queue: Queued[] = [];
    for (const id of queueIds) {
      try {
        const row = await this.db.get("queue", id);
        if (!row) continue;
        const entry = pending.parse(row),
          value = await this.unpack(entry);
        if (!p.expired(value.expiresAt, now)) queue.push({ entry, value });
      } catch {
        corrupt = true;
      }
    }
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
              const tx = this.db.transaction("clips", "readwrite");
              if ((await tx.store.get(item.meta.clipId))?.meta.revision === item.meta.revision)
                await tx.store.delete(item.meta.clipId);
              await tx.done;
            }
          } catch {
            corrupt = true;
          }
        }
        if (i === 0 && !this.state.cards.length && ticket === this.reloadNumber)
          this.update({ cards: [...cards], info, offset, queue });
      }
    }
    if (ticket !== this.reloadNumber || this.stopped) return;
    const valid = new Set(cards.map((c) => c.clip.clipId));
    for (const id of this.cache.keys()) if (!valid.has(id)) this.cache.delete(id);
    this.damaged = corrupt;
    this.update({
      cards,
      queue,
      info,
      offset,
      ...(corrupt ? { error: message(new ApiError("corrupt")) } : {}),
    });
  }
  private async directory() {
    const start = Date.now();
    const info = await directory(this.user.keys, this.user.space);
    const offset = info.now - Math.round((start + Date.now()) / 2);
    const previous = p.directory.optional().parse(await this.db.get("state", "directory"));
    if (
      previous &&
      (info.membership < previous.membership ||
        previous.devices.some((old) => !info.devices.some((d) => d.id === old.id)))
    )
      throw new ApiError("identity");
    const known = new Map(previous?.devices.map((d) => [d.id, d]));
    known.set(this.user.keys.identity.id, {
      ...this.user.keys.identity,
      owner: false,
      name: "",
      lastSeen: 0,
      missing: 0,
      revoked: false,
    });
    for (const d of info.devices) {
      const old = known.get(d.id);
      if (
        old &&
        (old.receiveId !== d.receiveId || old.signId !== d.signId || (old.revoked && !d.revoked))
      )
        throw new ApiError("identity");
      if (
        !old ||
        JSON.stringify(old.sign) !== JSON.stringify(d.sign) ||
        JSON.stringify(old.receive) !== JSON.stringify(d.receive)
      )
        await validateIdentity(
          p.identity.parse({
            id: d.id,
            sign: d.sign,
            receive: d.receive,
            signId: d.signId,
            receiveId: d.receiveId,
          }),
        );
    }
    if (!info.devices.some((d) => d.id === info.selfId && !d.revoked)) throw new ApiError("identity");
    const tx = this.db.transaction("state", "readwrite");
    await tx.store.put(info, "directory");
    await tx.store.put(offset, "offset");
    await tx.done;
    this.lastContact = Date.now();
    this.update({ info, online: true, offset });
    return info;
  }
  private async ack() {
    const refs = p.ack.optional().parse(await this.db.get("state", "ack"));
    if (refs?.length) {
      await this.api.mutate("ack", refs);
      await this.db.delete("state", "ack");
    }
  }
  private async pull(info: p.Directory) {
    await this.ack();
    let cursor = p.cursor.optional().parse(await this.db.get("state", "cursor")) ?? null;
    for (let page = 0; page < 200; page++) {
      if (this.stopped) return;
      const batch = await this.api.post("read", p.batch, { cursor });

      if (batch.reset || batch.cursor !== cursor) {
        if (batch.items.some((item) => item.meta.membership > info.membership))
          info = await this.directory();
        const now = this.now(),
          valid: p.StoredClip[] = [],
          invalid: string[] = [];
        for (const item of batch.items) {
          if (p.expired(item.meta.expiresAt, now)) {
            batch.removed.push(item.meta.clipId);
            continue;
          }
          try {
            await this.decode(item, info);
            valid.push(item);
          } catch {
            invalid.push(item.meta.clipId);
            batch.removed.push(item.meta.clipId);
          }
        }
        await applyBatch(this.db, { ...batch, items: valid }, invalid);
        await this.ack();
        if (!batch.more || page === 0) {
          this.channel.postMessage("changes");
          await this.refresh();
        }
      }
      cursor = batch.cursor;
      if (!batch.more) return;
    }
    throw new ApiError("limit");
  }
  private async prepare(value: Change, info: p.Directory) {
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
    if (value.kind === "delete") return JSON.stringify({ kind: "delete", meta });
    const jws = await signClip(
      {
        ...meta,
        text: value.text,
        favorite: value.favorite,
        ...(value.sensitive ? { sensitive: true as const } : {}),
      },
      this.user.keys,
    );
    const boxes = await Promise.all(
      info.devices.filter((d) => !d.revoked).map((d) => seal(jws, d, "clip")),
    );
    return JSON.stringify({ kind: "put", meta, boxes });
  }
  private async flush(info: p.Directory) {
    let changed = false;
    const accepted: string[] = [];
    const keys = await orderedQueueIds(this.db);

    let sent = 0;
    for (const id of keys) {
      if (this.stopped) break;
      const raw = await this.db.get("queue", id);
      if (!raw) continue;
      let entry: Pending, value: Change;
      try {
        entry = pending.parse(raw);
        value = await this.unpack(entry);
        if (entry.attempt) p.operation.parse(JSON.parse(entry.attempt));
      } catch {
        this.damaged = true;
        continue;
      }
      const expired = p.expired(value.expiresAt, this.now());
      if (entry.issue && !expired) continue;
      if (sent++ >= 20) {
        this.again = true;
        break;
      }
      if (!entry.attempt && !expired) {
        entry.attempt = await this.prepare(value, info);
        await this.db.put("queue", entry, entry.id);
      }
      let response: p.Result | undefined;
      if (entry.attempt) {
        const op = p.operation.parse(JSON.parse(entry.attempt));
        if (op.meta.clipId !== entry.id) throw new ApiError("corrupt");
        // Cancellation serializes against late commits before any recipient change.
        response =
          expired || op.meta.membership !== info.membership
            ? await this.api.post("cancel", p.result, { operationId: op.meta.operationId })
            : await this.api.post("commit", p.result, entry.attempt);
      }
      if (expired || response?.status === "expired") {
        await dequeue(this.db, [entry.id]);
        this.update({ notice: "Un cambio caducó y se retiró de la cola." });
      } else if (response?.status === "accepted") {
        accepted.push(entry.id);
      } else {
        const issue =
          response?.status === "conflict" || response?.status === "quota" ? response.status : undefined;
        await this.db.put("queue", { id: entry.id, box: entry.box, issue }, entry.id);
        if (!issue) this.again = true;
      }
      changed = true;
    }
    if (accepted.length) {
      await this.pull(info);
      await dequeue(this.db, accepted);
    }
    if (changed) {
      this.channel.postMessage("changes");
      await this.refresh();
    }
  }
  private async share(info: p.Directory) {
    if (!info.devices.some((d) => !d.revoked && d.missing && d.id !== info.selfId)) return;
    const refs = await this.api.post("missing", p.missing);
    let sent = 0;
    for (const ref of refs) {
      if (this.stopped) break;
      const raw = await this.db.get("clips", ref.clipId);
      if (!raw) continue;
      const item = p.record.parse(raw);
      const to = info.devices.find((d) => d.id === ref.recipient && !d.revoked);
      const author = info.devices.find((d) => d.id === item.meta.author);
      if (
        !to ||
        !author ||
        item.meta.revision !== ref.revision ||
        p.expired(item.meta.expiresAt, this.now())
      )
        continue;
      const { original } = await openClip(item.box, this.user.keys, item.meta, author);
      await this.api.mutate("attach", {
        clipId: ref.clipId,
        revision: ref.revision,
        box: await seal(original, to, "clip"),
      });
      sent++;
    }
    if (sent) this.again = true;
  }
  private connect() {
    if (this.stream || this.stopped) return;
    const stream = new AbortController();
    this.stream = stream;
    const disconnected = () => {
      if (stream.signal.aborted) return;
      this.stream = undefined;
      this.update({ online: false });
      if (!this.running) this.sync();
    };
    void this.api.events(stream.signal, this.sync).then(disconnected, disconnected);
  }
  sync = () => {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    clearTimeout(this.timer);
    this.update({ busy: true });
    void navigator.locks
      .request("klipby-sync", async () => {
        if (this.stopped) return;
        if (await this.db.get("state", "rotation")) return;
        const user = await readInstallation(this.db, this.user.keys);
        if (user?.state !== "active" || user.keys.identity.id !== this.user.keys.identity.id) {
          location.reload();
          return;
        }
        const info = await this.directory();
        this.connect();
        await this.pull(info);
        await this.flush(info);
        await this.share(info);
        this.retries = 0;
        this.update({ error: this.damaged ? message(new ApiError("corrupt")) : "" });
      })
      .catch(async (e) => {
        this.retries = Math.min(this.retries + 1, 7);
        this.again = false;
        if (e instanceof ApiError && e.message === "revoked") {
          await changeState(this.db, this.user, "revoked");
          this.channel.postMessage("exit");
          location.reload();
          return;
        }
        this.update({ online: false, error: message(e) });
      })
      .finally(() => {
        this.running = false;
        this.update({ busy: false });
        if (!this.stopped)
          this.timer = window.setTimeout(
            this.sync,
            this.again
              ? 80
              : this.retries
                ? Math.min(60000, 1000 * 2 ** this.retries) * (0.8 + Math.random() * 0.4)
                : 20000,
          );
        this.again = false;
      });
  };
  async save(values: Change[], options?: { draftId?: string | null; replace?: Pending }) {
    if (values.some((v) => p.expired(v.expiresAt, this.now()))) throw new ApiError("expired");
    await enqueue(this.db, this.user.keys, values, options);
    this.channel.postMessage("queue");
    this.sync();
    await this.refresh();
  }
  async discard(entry: Pending) {
    if (!entry.issue) throw new ApiError("busy");
    await dequeue(this.db, [entry.id], entry);
    this.channel.postMessage("changes");
    await this.refresh();
  }
  async reset() {
    await navigator.locks.request("klipby-sync", () => this.db.delete("state", "cursor"));
    this.sync();
  }
  async resolve(q: Queued, asNew: boolean) {
    let value = q.value;
    if (asNew)
      value = {
        ...value,
        creator: this.user.keys.identity.id,
        clipId: crypto.randomUUID(),
        baseRevision: 0,
        savedAt: this.now(),
      };
    else {
      const current = this.state.cards.find((c) => c.clip.clipId === value.clipId);
      const info = await navigator.locks.request("klipby-sync", () => this.directory());
      const raw = await this.db.get("state", "cursor");
      const batch = await this.api.post("read", p.batch, { cursor: p.cursor.parse(raw) });
      if (
        !current ||
        batch.reset ||
        batch.more ||
        batch.removed.includes(value.clipId) ||
        batch.items.some((i) => i.meta.clipId === value.clipId) ||
        info.space !== this.user.space
      ) {
        this.sync();
        throw new ApiError("conflict");
      }
      value = { ...value, baseRevision: current.clip.revision };
    }
    await this.save([value], { replace: q.entry });
  }
}
