import { type Keys, openBox, openClip, seal, signRequest } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import { z } from "zod";
import { ApiError, authenticate, deviceApi, directory } from "./api";
import { installation, type Local, readDraft, savedDraft } from "./local";
import type { Sync } from "./sync";
import { audit, createVault, unlock, vault } from "./vault";

export const journal = z.strictObject({
  v: z.literal(1),
  next: vault,
  source: p.id,
  ids: z.array(p.id).max(5000),
  draft: savedDraft.nullable(),
  ready: z.boolean(),
});
type Journal = z.infer<typeof journal>;
const slot = (id: string) => `rotation:${id}`;
async function discard(db: Local, j: Journal) {
  const tx = db.transaction("state", "readwrite");
  for (const id of j.ids) await tx.store.delete(slot(id));
  await tx.store.delete("rotation");
  await tx.done;
}
async function install(db: Local, j: Journal) {
  // Nothing is removed until every staged record has been read inside this
  // transaction. A quota failure rolls the entire transaction back.
  const tx = db.transaction(["state", "clips", "queue"], "readwrite", { durability: "strict" });
  const state = tx.objectStore("state"),
    clips = tx.objectStore("clips");
  try {
    const current = journal.parse(await state.get("rotation"));
    if (
      !current.ready ||
      current.next.identity.id !== j.next.identity.id ||
      (await tx.objectStore("queue").count())
    )
      throw new ApiError("unsaved");
    for (const id of j.ids) {
      const item = p.record.parse(await state.get(slot(id)));
      if (item.meta.clipId !== id || item.box.recipient !== j.next.identity.id)
        throw new ApiError("incomplete");
      await clips.put(item, id);
      await state.delete(slot(id));
    }
    if (j.draft) await state.put(j.draft, "draft");
    await state.put(j.next, "installation");
    await state.delete("rotation");
    await state.delete("cursor");
    await state.delete("ack");
    await tx.done;
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    throw e;
  }
  await audit(db, "enabled");
}
function authorOf(info: p.Directory, item: p.StoredClip) {
  const author = info.devices.find((d) => d.id === item.meta.author);
  if (!author || item.meta.space !== info.space) throw new ApiError("incomplete");
  return author;
}
async function prepare(sync: Sync, pass: string, code: string, progress: (value: string) => void) {
  const { db, user, api } = sync;
  if (!(await sync.draftReady()) || (await db.count("queue"))) throw new ApiError("unsaved");
  const info = await directory(user.keys, user.space);
  const pinned = p.directory.parse(await db.get("state", "directory"));
  if (
    pinned.selfId !== info.selfId ||
    pinned.membership !== info.membership ||
    pinned.space !== user.space ||
    info.devices.find((d) => d.id === info.selfId)?.missing !== 0 ||
    z
      .array(p.id)
      .optional()
      .parse(await db.get("state", "invalid"))?.length
  )
    throw new ApiError("incomplete");
  const next = await createVault(user.space, pass, code);
  const draft = await readDraft(db, user.keys);
  const candidate = draft
    ? { id: draft.id, box: await seal(JSON.stringify(draft.value), next.identity, "local") }
    : null;
  const tx = db.transaction(["state", "clips", "queue"], "readwrite", { durability: "strict" });
  const state = tx.objectStore("state");
  const old = installation.parse(await state.get("installation"));
  if (
    old.state !== "active" ||
    old.keys.identity.id !== user.keys.identity.id ||
    (await state.get("rotation")) ||
    (await tx.objectStore("queue").count()) ||
    savedDraft.optional().parse(await state.get("draft"))?.id !== draft?.id
  )
    throw new ApiError("unsaved");
  const ids = await tx.objectStore("clips").getAllKeys();
  const j = journal.parse({ v: 1, source: info.selfId, next, ids, draft: candidate, ready: false });
  await state.put(j, "rotation");
  await tx.done;
  const target = next.identity.id;
  let finishing = false;
  try {
    const stored = journal.parse(await db.get("state", "rotation"));
    const keys = await unlock(stored.next, "phrase", pass);
    if (
      stored.draft &&
      (await openBox(stored.draft.box, keys, "local")) !== JSON.stringify(draft?.value)
    )
      throw new ApiError("incomplete");
    const signature = await signRequest(
      keys,
      user.space,
      location.origin,
      user.keys.identity.signId,
      "rotate",
      info.selfId,
    );
    await api.mutate("rotate", {
      v: 1,
      step: "begin",
      identity: next.identity,
      membership: info.membership,
      signature,
    });
    for (let i = 0; i < ids.length; i += 12) {
      const items: p.Attachment[] = [];
      for (const id of ids.slice(i, i + 12)) {
        const item = p.record.parse(await db.get("clips", id));
        if (item.meta.clipId !== id) throw new ApiError("incomplete");
        const author = authorOf(pinned, item);
        const { original } = await openClip(item.box, user.keys, item.meta, author);
        const box = await seal(original, next.identity, "clip");
        await db.put("state", { ...item, box }, slot(id));
        const staged = p.record.parse(await db.get("state", slot(id)));
        if ((await openClip(staged.box, keys, item.meta, author)).original !== original)
          throw new ApiError("incomplete");
        items.push({ clipId: id, revision: item.meta.revision, box: staged.box });
      }
      await api.mutate("rotate", { v: 1, step: "stage", device: target, items });
      progress(`Verificados ${Math.min(ids.length, i + 12)} de ${ids.length} clips`);
    }
    progress("Confirmando el cambio…");
    j.ready = true;
    const durable = db.transaction("state", "readwrite", { durability: "strict" });
    await durable.store.put(j, "rotation");
    await durable.done;
    finishing = true;
    await api.mutate("rotate", { v: 1, step: "finish", device: target });
    await install(db, j);
  } catch (e) {
    if (
      !finishing ||
      (e instanceof ApiError && ["conflict", "quota", "capacity", "duplicate"].includes(e.message))
    ) {
      await api.mutate("rotate", { v: 1, step: "abort", device: target }).catch(() => {});
      await discard(db, j);
    }
    throw e;
  }
}
export async function migrate(
  sync: Sync,
  pass: string,
  code: string,
  progress: (value: string) => void,
) {
  return navigator.locks.request("klipby-sync", async () => {
    const tabs = (await navigator.locks.query()).held?.filter((lock) => lock.name === "klipby-view");
    if (tabs && tabs.length > 1) throw new ApiError("tabs");
    await prepare(sync, pass, code, progress);
  });
}
// A lost final reply is ambiguous. Authenticate the new identity first.
// An authenticated abort on the old session fences a delayed finish.
export async function resume(db: Local, j: Journal, keys: Keys) {
  await navigator.locks.request("klipby-sync", async () => {
    const current = journal.parse(await db.get("state", "rotation"));
    if (current.next.identity.id !== j.next.identity.id) throw new ApiError("identity");
    if (current.ready) {
      try {
        await authenticate(keys, j.next.space);
      } catch (e) {
        if (!(e instanceof ApiError && e.message === "unlinked")) throw e;
        const old = installation.parse(await db.get("state", "installation"));
        if (old.keys.identity.id !== j.source) throw new ApiError("identity");
        await authenticate(old.keys, old.space);
        await deviceApi(old).mutate("rotate", { v: 1, step: "abort", device: j.next.identity.id });
        await discard(db, j);
        return;
      }
      await install(db, current);
    } else await discard(db, current);
  });
}
export async function recoverPreparation(db: Local) {
  return navigator.locks.request("klipby-sync", async () => {
    const raw = await db.get("state", "rotation");
    if (!raw) return;
    const j = journal.parse(raw);
    if (j.ready) return j;
    await discard(db, j);
  });
}
