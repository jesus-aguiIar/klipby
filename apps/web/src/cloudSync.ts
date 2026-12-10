import * as p from "@klipby/protocol";
import {
  collection,
  doc,
  type Firestore,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
} from "firebase/firestore";
import { z } from "zod";
import { type Binding, decrypt, encrypt } from "./cloudCrypto";
import type { Installation, Local } from "./local";
import { apply, compareEntry, type Entry, entry, read, stamp, version } from "./replica";

const cursor = z.tuple([z.int(), z.int()]);
const equalRevision = (a: Entry, b: Entry) =>
  a.kind === "put" &&
  b.kind === "put" &&
  a.item.revision === b.item.revision &&
  a.item.operationId !== b.item.operationId;
export class CloudSync {
  private db: Local;
  private user: Installation;
  private store: Firestore;
  private account: Binding;
  private abort = new AbortController();
  private changed: () => void;
  private status: (s: "syncing" | "online" | "offline" | "error") => void;
  private pending = false;
  private busy = false;
  private ready = false;
  private retry?: number;
  private incoming = Promise.resolve();
  private prefix: string;
  constructor(
    db: Local,
    user: Installation,
    store: Firestore,
    account: Binding,
    changed: () => void,
    status: CloudSync["status"],
  ) {
    this.db = db;
    this.user = user;
    this.store = store;
    this.account = account;
    this.changed = changed;
    this.status = status;
    this.prefix = ["cloud", account.project, account.owner, account.epoch, ""].join(":");
  }
  private get signal() {
    return this.abort.signal;
  }
  private get clips() {
    return collection(this.store, "users", this.account.owner, "clips");
  }
  private scope(id: string) {
    return ["clip", this.account.project, this.account.owner, id];
  }
  private async unpack(id: string, box: unknown) {
    const value = entry.parse(await decrypt(this.account.key, this.scope(id), box));
    if (value.item.clipId !== id) throw Error();
    return value;
  }
  async start(full = false) {
    const key = `${this.prefix}cursor`;
    const saved = full ? undefined : cursor.optional().parse(await this.db.get("state", key));
    if (this.signal.aborted) return;
    const q = saved ? query(this.clips, where("at", ">=", new Timestamp(...saved))) : this.clips;
    const processed = new Map<string, string>();
    let watermark = saved ? new Timestamp(...saved) : undefined;
    let epoch = 0;
    const unsub = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        if (this.signal.aborted) return;
        if (snap.metadata.fromCache) {
          epoch++;
          this.ready = false;
          this.status("offline");
          return;
        }
        if (snap.metadata.hasPendingWrites) {
          this.pendingSnapshot = true;
          return;
        }
        // If a local write coalesces with remote events, process the confirmed
        // snapshot, including changes which first appeared in a cached event.
        const docs =
          !this.ready || this.pendingSnapshot ? snap.docs : snap.docChanges().map((d) => d.doc);
        this.pendingSnapshot = false;
        const current = epoch;
        this.incoming = this.incoming
          .then(async () => {
            let changed = false;
            let latest: Timestamp | undefined;
            for (const row of docs) {
              if (this.signal.aborted) return;
              if (row.get("epoch") !== this.account.epoch) throw Error();
              const at = row.get("at");
              if (!(at instanceof Timestamp)) throw Error();
              if (processed.get(row.id) === at.valueOf()) continue;
              const value = await this.unpack(row.id, row.get("box"));
              if (await apply(this.db, this.user, this.signal, value)) changed = true;
              if (this.signal.aborted) return;
              await this.db.put("state", stamp(value), this.prefix + row.id);
              processed.set(row.id, at.valueOf());
              if (!latest || at.valueOf() > latest.valueOf()) latest = at;
            }
            if (this.signal.aborted) return;
            if (latest && (!watermark || latest.valueOf() > watermark.valueOf())) {
              await this.db.put("state", [latest.seconds, latest.nanoseconds], key);
              watermark = latest;
            }
            if (changed) this.changed();
            if (current !== epoch) return;
            const first = !this.ready;
            this.ready = true;
            if (first || changed || this.pending) this.push();
          })
          .catch(() => this.fail());
      },
      () => this.fail(),
    );
    this.signal.addEventListener("abort", unsub, { once: true });
  }
  private pendingSnapshot = false;
  private fail() {
    if (this.signal.aborted) return;
    this.stop();
    this.status("error");
  }
  stop() {
    this.abort.abort();
    clearTimeout(this.retry);
  }
  push = () => {
    this.pending = true;
    if (this.busy || !this.ready || this.signal.aborted) return;
    this.busy = true;
    void this.flush()
      .then(() => {
        if (!this.signal.aborted && this.ready && !this.pending) this.status("online");
      })
      .catch((e) => {
        if (this.signal.aborted) return;
        if (["unavailable", "deadline-exceeded", "aborted", "resource-exhausted"].includes(e?.code)) {
          this.status("offline");
          clearTimeout(this.retry);
          this.retry = window.setTimeout(this.push, 30000);
        } else this.fail();
      })
      .finally(() => {
        this.busy = false;
        if (this.pending) this.push();
      });
  };
  private async flush() {
    while (this.pending && this.ready && !this.signal.aborted) {
      this.pending = false;
      const ids = new Set(await this.db.getAllKeys("clips"));
      for (const kind of ["removed:", "expired:"]) {
        const keys = await this.db.getAllKeys("state", IDBKeyRange.bound(kind, `${kind}~`));
        for (const k of keys) ids.add(p.id.parse(k.slice(kind.length)));
      }
      for (const id of ids) {
        if (this.signal.aborted || !this.ready) return;
        const tx = this.db.transaction(["state", "clips"]);
        const state = tx.objectStore("state");
        const [known, removed, expired, row] = await Promise.all([
          state.get(this.prefix + id),
          state.get(`removed:${id}`),
          state.get(`expired:${id}`),
          tx.objectStore("clips").get(id),
        ]);
        let value: Entry;
        if (removed) value = { kind: "removed", item: { clipId: id } };
        else if (row) {
          if (known === ["put", row.meta.revision, row.meta.operationId].join(":")) continue;
          if (p.expired(row.meta.expiresAt, Date.now())) continue;
          value = { kind: "put", item: await read(this.db, this.user, row) };
        } else if (expired) value = { kind: "expired", item: version.parse(expired) };
        else continue;
        if (known === stamp(value)) continue;
        this.status("syncing");
        const ref = doc(this.clips, id);
        const box = await encrypt(this.account.key, this.scope(id), value);
        const result = await runTransaction(this.store, async (t) => {
          const snap = await t.get(ref);
          const remote = snap.exists() ? await this.unpack(id, snap.get("box")) : undefined;
          if (this.signal.aborted) throw Error();
          if (remote && compareEntry(remote, value) >= 0) return { winner: remote, remote };
          t.set(ref, { box, epoch: this.account.epoch, at: serverTimestamp() });
          return { winner: value, remote };
        });
        if (this.signal.aborted) return;
        if (result.remote && (result.winner !== value || equalRevision(result.remote, value))) {
          if (await apply(this.db, this.user, this.signal, result.remote)) {
            this.changed();
            this.pending = true;
          }
        }
        if (!this.signal.aborted) await this.db.put("state", stamp(result.winner), this.prefix + id);
      }
    }
  }
}
