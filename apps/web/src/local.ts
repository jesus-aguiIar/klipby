import { type Keys, openBox, seal } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import { type DBSchema, type IDBPDatabase, openDB } from "idb";
import { z } from "zod";
import { ApiError } from "./api";
import { durations } from "./model";
import { type Vault, vault } from "./vault";

export const draft = z
  .strictObject({
    text: z.string().max(131072),
    duration: z.int().refine((n) => n === -1 || durations.some((d) => d.value === n)),
    base: p.metadata.nullable(),
    favorite: z.boolean(),
  })
  .transform(({ text, favorite, duration }) => ({
    text,
    favorite,
    duration: duration === -1 ? 86400000 : duration,
    base: null,
  }));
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
export const installation = z.strictObject({
  space: p.id,
  keys: z.strictObject({
    identity: p.identity,
    sign: z.custom<CryptoKey>((value) => typeof CryptoKey !== "undefined" && value instanceof CryptoKey),
    receive: z.custom<CryptoKey>(
      (value) => typeof CryptoKey !== "undefined" && value instanceof CryptoKey,
    ),
  }),
  state: z.literal("active"),
});
export type Installation = z.infer<typeof installation> & {
  vault?: Vault;
  needsVault?: "rotating" | "vault";
};
export type SavedDraft = z.infer<typeof savedDraft>;
export const savedDraft = z.strictObject({ id: p.id, box: p.envelope });
interface Cache extends DBSchema {
  state: { key: string; value: unknown };
  clips: { key: string; value: p.StoredClip };
}
export type Local = IDBPDatabase<Cache>;
export async function openLocal(name = "klipby-browser") {
  return openDB<Cache>(name, 1, {
    upgrade(db, old) {
      if (old < 1) {
        db.createObjectStore("state");
        db.createObjectStore("clips");
      }
    },
    blocking(_old, _next, event) {
      const db = event.target;
      if (db instanceof IDBDatabase) db.close();
    },
  });
}
export const storedInstallation = z.union([vault, installation]);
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
  const mode = await db.get("state", "cloud-lock");
  if (mode === "rotating" || mode === "vault") return { ...info, needsVault: mode };
  return info;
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
async function assertActive(read: Promise<unknown>, keys: Keys) {
  const user = storedInstallation.parse(await read);
  if (
    user.state !== "active" ||
    ("v" in user ? user.identity : user.keys.identity).id !== keys.identity.id
  )
    throw new ApiError("session");
}
