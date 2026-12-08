import { type Keys, openBox, seal } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import { type DBSchema, type IDBPDatabase, openDB } from "idb";
import { z } from "zod";
import { ApiError } from "./api";
import { durations } from "./model";
import { type Vault, vault } from "./vault";

export const draft = z.strictObject({
  text: z.string().max(131072),
  duration: z.int().refine((n) => n === -1 || durations.some((d) => d.value === n)),
  base: p.metadata.nullable(),
  favorite: z.boolean(),
});
export type Draft = z.infer<typeof draft>;
export const change = z.strictObject({
  sensitive: z.literal(true).optional(),
  kind: z.enum(["put", "delete"]),
  clipId: p.id,
  creator: p.id,
  baseRevision: p.time,
  expiresAt: p.time.nullable(),
  text: z.string().max(65536),
  favorite: z.boolean(),
  savedAt: p.time,
});
export type Change = z.infer<typeof change>;
export const pending = z.strictObject({
  id: p.id,
  box: p.envelope,
  attempt: z.string().max(7300000).optional(),
  issue: z.enum(["conflict", "quota"]).optional(),
});
export type Pending = z.infer<typeof pending>;
export const installation = z.strictObject({
  space: p.id,
  keys: z.strictObject({
    identity: p.identity,
    sign: z.custom<CryptoKey>((value) => typeof CryptoKey !== "undefined" && value instanceof CryptoKey),
    receive: z.custom<CryptoKey>(
      (value) => typeof CryptoKey !== "undefined" && value instanceof CryptoKey,
    ),
  }),
  state: z.enum(["waiting", "active", "out", "revoked"]),
});
export type Installation = z.infer<typeof installation> & { vault?: Vault };
export const savedDraft = z.strictObject({ id: p.id, box: p.envelope });
interface Cache extends DBSchema {
  state: { key: string; value: unknown };
  clips: { key: string; value: p.StoredClip };
  queue: { key: string; value: Pending };
}
export type Local = IDBPDatabase<Cache>;
export async function openLocal() {
  return openDB<Cache>("klipby", 1, {
    upgrade(db, old) {
      if (old < 1) {
        db.createObjectStore("state");
        db.createObjectStore("clips");
        db.createObjectStore("queue");
      }
    },
    blocking(_old, _next, event) {
      const db = event.target;
      if (db instanceof IDBDatabase) db.close();
    },
  });
}
export const storedInstallation = z.union([vault, installation]);
export async function changeState(db: Local, user: Installation, state: Installation["state"]) {
  const tx = db.transaction("state", "readwrite");
  const raw = storedInstallation.parse(await tx.store.get("installation"));
  if (
    ("v" in raw ? raw.identity : raw.keys.identity).id !== user.keys.identity.id ||
    (await tx.store.get("rotation"))
  )
    throw new ApiError("identity");
  await tx.store.put({ ...raw, state }, "installation");
  await tx.done;
}
export async function readInstallation(db: Local, keys?: Keys): Promise<Installation | null> {
  const raw = await db.get("state", "installation");
  if (!raw) return null;
  const item = storedInstallation.parse(raw);
  if ("v" in item) {
    if (!keys || item.identity.id !== keys.identity.id) throw new ApiError("locked");
    return { space: item.space, state: item.state, keys, vault: item };
  }
  const info = item;
  const { receive, sign } = info.keys;
  if (
    receive.extractable ||
    sign.extractable ||
    receive.type !== "private" ||
    sign.type !== "private" ||
    receive.algorithm.name !== "ECDH" ||
    sign.algorithm.name !== "ECDSA" ||
    !receive.usages.includes("deriveBits") ||
    !sign.usages.includes("sign")
  )
    throw new ApiError("identity");
  return info;
}
export async function wipe(db: Local) {
  const tx = db.transaction(["state", "queue", "clips"], "readwrite");
  for (const name of tx.objectStoreNames) await tx.objectStore(name).clear();
  await tx.done;
}
// A failed write must not leave an open dashboard behind an idle screen.
// Keep only a sealed, tab-local rescue copy until the editor can save again.
const interrupted = new WeakMap<Local, p.Envelope>();
export async function holdDraft(db: Local, keys: Keys, value: Draft) {
  interrupted.set(db, await seal(JSON.stringify(value), keys.identity, "local"));
}
export function clearHeld(db: Local) {
  interrupted.delete(db);
}
export async function heldDraft(db: Local, keys: Keys) {
  const saved = interrupted.get(db);
  return saved ? draft.parse(JSON.parse(await openBox(saved, keys, "local"))) : null;
}
export async function readDraft(db: Local, keys: Keys) {
  const stored = savedDraft.optional().parse(await db.get("state", "draft"));
  return stored
    ? { id: stored.id, value: draft.parse(JSON.parse(await openBox(stored.box, keys, "local"))) }
    : null;
}
export async function writeDraft(db: Local, keys: Keys, value: Draft | null, expected: string | null) {
  const saved = value
    ? {
        id: crypto.randomUUID(),
        box: await seal(JSON.stringify(draft.parse(value)), keys.identity, "local"),
      }
    : null;
  const tx = db.transaction("state", "readwrite");
  await assertActive(tx.store.get("installation"), keys);
  if (await tx.store.get("rotation")) throw new ApiError("busy");
  const previous = savedDraft.optional().parse(await tx.store.get("draft"));
  if ((previous?.id ?? null) !== expected) throw new ApiError("draft");
  if (saved) await tx.store.put(saved, "draft");
  else await tx.store.delete("draft");
  await tx.done;
  return saved?.id ?? null;
}
// IndexedDB iterates primary keys in UUID order. Preserve local enqueue order
// without exposing timestamps or changing the encrypted records of older clients.
function ordered(ids: string[], saved: unknown) {
  const remaining = new Set(ids);
  const prior = z.array(p.id).safeParse(saved);
  const known = prior.success ? prior.data.filter((id) => remaining.delete(id)) : [];
  return [...remaining, ...known];
}
export async function queueIds(db: Local) {
  const tx = db.transaction(["queue", "state"]);
  return ordered(
    await tx.objectStore("queue").getAllKeys(),
    await tx.objectStore("state").get("queueOrder"),
  );
}
export async function dequeue(db: Local, ids: string[], expected?: Pending) {
  const tx = db.transaction(["queue", "state"], "readwrite");
  const queue = tx.objectStore("queue"),
    state = tx.objectStore("state");
  if (expected) {
    const current = await queue.get(expected.id);
    if (current?.box.jwe !== expected.box.jwe || current.attempt || current.issue !== expected.issue)
      throw new ApiError("busy");
  }
  for (const id of ids) await queue.delete(id);
  const left = ordered(await queue.getAllKeys(), await state.get("queueOrder"));
  if (left.length) await state.put(left, "queueOrder");
  else await state.delete("queueOrder");
  await tx.done;
}
export async function enqueue(
  db: Local,
  keys: Keys,
  values: Change[],
  options: { draftId?: string | null; replace?: Pending } = {},
) {
  const entries = await Promise.all(
    values.map(async (value) => ({
      id: value.clipId,
      box: await seal(JSON.stringify(change.parse(value)), keys.identity, "local"),
    })),
  );
  const tx = db.transaction(["queue", "state"], "readwrite");
  const queue = tx.objectStore("queue"),
    state = tx.objectStore("state");
  await assertActive(state.get("installation"), keys);
  if (await state.get("rotation")) throw new ApiError("busy");
  if (options.draftId !== undefined) {
    const current = savedDraft.optional().parse(await state.get("draft"));
    if ((current?.id ?? null) !== options.draftId) throw new ApiError("draft");
  }
  if (options.replace && (await queue.get(options.replace.id))?.box.jwe !== options.replace.box.jwe)
    throw new ApiError("busy");
  for (const entry of entries)
    if (entry.id !== options.replace?.id && (await queue.get(entry.id))) throw new ApiError("busy");
  if (options.replace) await queue.delete(options.replace.id);
  const order = ordered(await queue.getAllKeys(), await state.get("queueOrder"));
  for (const entry of entries) await queue.put(entry, entry.id);
  await state.put([...order, ...entries.map((entry) => entry.id)], "queueOrder");
  if (options.draftId !== undefined) await state.delete("draft");
  await tx.done;
}
async function assertActive(read: Promise<unknown>, keys: Keys) {
  const user = storedInstallation.parse(await read);
  if (
    user.state !== "active" ||
    ("v" in user ? user.identity : user.keys.identity).id !== keys.identity.id
  )
    throw new ApiError("session");
}
export async function applyBatch(db: Local, batch: p.Batch, invalid: string[]) {
  const tx = db.transaction(["state", "clips"], "readwrite");
  const clips = tx.objectStore("clips"),
    state = tx.objectStore("state");
  if (batch.reset) await clips.clear();
  const bad = new Set(
    batch.reset
      ? []
      : z
          .array(p.id)
          .optional()
          .parse(await state.get("invalid")),
  );
  for (const id of batch.removed) bad.delete(id);
  for (const row of batch.items) bad.delete(row.meta.clipId);
  for (const id of invalid) bad.add(id);
  await state.put([...bad], "invalid");
  for (const id of batch.removed) await clips.delete(id);
  for (const item of batch.items) await clips.put(item, item.meta.clipId);
  await state.put(batch.cursor, "cursor");
  await state.put(
    batch.items.map(({ meta }) => ({ clipId: meta.clipId, revision: meta.revision })),
    "ack",
  );
  await tx.done;
}
