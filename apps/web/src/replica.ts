import { openClip, seal, signClip } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import { z } from "zod";
import type { Installation, Local } from "./local";

export const version = z.strictObject({
  clipId: p.id,
  operationId: p.id,
  revision: z.int().positive().max(2147483647),
});
type Version = z.infer<typeof version>;
export const item = version.extend({
  ...p.content.shape,
  creator: p.id,
  expiresAt: p.time.nullable(),
  createdAt: p.time,
});
type Item = z.infer<typeof item>;
export const expiredKey = (id: string) => `expired:${id}`;
export const deletedKey = (id: string) => `removed:${id}`;
export function compare(a: Version, b: Version) {
  return (
    a.revision - b.revision ||
    (a.operationId > b.operationId ? 1 : a.operationId === b.operationId ? 0 : -1)
  );
}
function ref({ clipId, operationId, revision }: Version) {
  return { clipId, operationId, revision };
}

async function encrypted(user: Installation, value: Item) {
  const { keys, space } = user;
  const { text, favorite, sensitive, createdAt, ...fields } = value;
  const meta: p.Metadata = {
    ...fields,
    creator: fields.creator === space ? keys.identity.id : fields.creator,
    v: 1,
    purpose: "clip.state",
    space,
    membership: 1,
    baseRevision: value.revision - 1,
    author: keys.identity.id,
    signId: keys.identity.signId,
  };
  const jws = await signClip({ ...meta, text, favorite, ...(sensitive ? { sensitive } : {}) }, keys);
  return p.record.parse({
    meta,
    createdAt,
    acceptedAt: Date.now(),
    box: await seal(jws, keys.identity, "clip"),
  });
}

export async function read(db: Local, user: Installation, row: p.StoredClip): Promise<Item> {
  const info = p.directory.parse(await db.get("state", "directory"));
  const author = info.devices.find((d) => d.id === row.meta.author);
  if (!author || row.meta.space !== user.space) throw Error();
  const { clip } = await openClip(row.box, user.keys, row.meta, author);
  return item.parse({
    ...ref(clip),
    creator: info.devices.some((d) => d.id === clip.creator) ? user.space : clip.creator,
    createdAt: row.createdAt,
    expiresAt: clip.expiresAt,
    text: clip.text,
    favorite: clip.favorite,
    ...(clip.sensitive ? { sensitive: true } : {}),
  });
}

// A deletion permanently wins over stale offline edits. All writes re-check
// the local version in the same transaction, including concurrent tab edits.
export async function merge(
  db: Local,
  user: Installation,
  wire: AbortSignal,
  ids: string[],
  incoming?: Item,
) {
  if (incoming && p.expired(incoming.expiresAt, Date.now())) return false;
  const row = incoming ? await encrypted(user, incoming) : undefined;
  for (;;) {
    if (wire.aborted) return false;
    const prior = row ? await db.get("clips", row.meta.clipId) : undefined;
    let copy: p.StoredClip | undefined;
    if (
      row &&
      incoming &&
      prior &&
      prior.meta.revision === row.meta.revision &&
      compare(row.meta, prior.meta) !== 0
    ) {
      const local = await read(db, user, prior);
      if (local.text !== incoming.text) {
        const other = compare(local, incoming) > 0 ? incoming : local;
        // All replicas choose the same id for the displaced text.
        copy = await encrypted(user, { ...other, clipId: other.operationId, revision: 1 });
      }
    }
    const tx = db.transaction(["state", "clips"], "readwrite", { durability: "strict" });
    const state = tx.objectStore("state"),
      clips = tx.objectStore("clips");
    if ((await state.get("rotation")) || wire.aborted) return false;
    let changed = false;
    if (row) {
      const id = row.meta.clipId,
        current = await clips.get(id);
      if (current?.meta.operationId !== prior?.meta.operationId) {
        await tx.done;
        continue;
      }
      const cutoff = version.optional().parse(await state.get(expiredKey(id)));
      if (
        (await state.get(deletedKey(id))) ||
        (cutoff && compare(cutoff, row.meta) >= 0) ||
        wire.aborted
      )
        return false;
      if (
        copy &&
        copy.meta.clipId !== id &&
        !(await state.get(deletedKey(copy.meta.clipId))) &&
        !(await clips.get(copy.meta.clipId))
      ) {
        await clips.put(copy, copy.meta.clipId);
        changed = true;
      }
      if (!current || compare(row.meta, current.meta) > 0) {
        await clips.put(row, id);
        changed = true;
      }
    } else {
      for (const id of ids) {
        if (await state.get(deletedKey(id))) continue;
        await state.put(true, deletedKey(id));
        await clips.delete(id);
        changed = true;
      }
    }
    await tx.done;
    return changed;
  }
}

export const entry = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("put"), item }),
  z.strictObject({ kind: z.literal("expired"), item: version }),
  z.strictObject({ kind: z.literal("removed"), item: z.strictObject({ clipId: p.id }) }),
]);
export type Entry = z.infer<typeof entry>;
export const stamp = (value: Entry) =>
  value.kind === "removed"
    ? "removed"
    : [value.kind, value.item.revision, value.item.operationId].join(":");
export function compareEntry(a: Entry, b: Entry) {
  if (a.kind === "removed") return b.kind === "removed" ? 0 : 1;
  if (b.kind === "removed") return -1;
  return compare(a.item, b.item) || Number(a.kind === "expired") - Number(b.kind === "expired");
}
export async function apply(db: Local, user: Installation, signal: AbortSignal, value: Entry) {
  if (signal.aborted) return false;
  const id = value.item.clipId;
  if (value.kind === "removed") return merge(db, user, signal, [id]);
  if (value.kind === "put" && !p.expired(value.item.expiresAt, Date.now()))
    return merge(db, user, signal, [], value.item);
  const tx = db.transaction(["state", "clips"], "readwrite", { durability: "strict" });
  const state = tx.objectStore("state"),
    clips = tx.objectStore("clips");
  const key = expiredKey(id);
  const known = version.optional().parse(await state.get(key));
  const row = await clips.get(id);
  if ((await state.get("rotation")) || signal.aborted || (known && compare(known, value.item) >= 0))
    return false;
  if (row && compare(row.meta, value.item) <= 0) await clips.delete(id);
  await state.put(ref(value.item), key);
  await tx.done;
  return true;
}
