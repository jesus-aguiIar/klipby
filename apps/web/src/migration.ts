import { openBox, openClip, seal } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import { z } from "zod";
import { ApiError } from "./api";
import { privateDirectory } from "./browser";
import { t } from "./i18n";
import { installation, type Local, readDraft, savedDraft } from "./local";
import type { Sync } from "./sync";
import { audit, createVault, unlock, vault } from "./vault";

const journal = z.strictObject({
  v: z.literal(1),
  next: vault,
  source: p.id,
  ids: z.array(p.id),
  draft: savedDraft.nullable(),
  cloud: p.envelope.optional(),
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
  const tx = db.transaction(["state", "clips"], "readwrite", { durability: "strict" });
  const state = tx.objectStore("state"),
    clips = tx.objectStore("clips");
  try {
    const current = journal.parse(await state.get("rotation"));
    if (current.next.identity.id !== j.next.identity.id) throw new ApiError("unsaved");
    for (const id of j.ids) {
      const item = p.record.parse(await state.get(slot(id)));
      if (item.meta.clipId !== id || item.box.recipient !== j.next.identity.id)
        throw new ApiError("incomplete");
      await clips.put(item, id);
      await state.delete(slot(id));
    }
    {
      const prior = p.directory.parse(await state.get("directory"));
      const self = prior.devices.find((d) => d.id === j.source);
      if (!self || prior.selfId !== j.source) throw new ApiError("identity");
      await state.put(privateDirectory(j.next.space, j.next.identity, self.name, prior), "directory");
    }

    if (j.cloud) await state.put(j.cloud, "cloud");
    if (j.draft) await state.put(j.draft, "draft");
    await state.put(j.next, "installation");
    await state.delete("cloud-lock");
    await state.delete("rotation");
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
async function prepare(
  sync: Sync,
  pass: string,
  code: string,
  progress: (value: string) => void,
  account?: string,
) {
  const { db, user } = sync;
  if (!(await sync.draftReady())) throw new ApiError("unsaved");
  const info = p.directory.parse(await db.get("state", "directory"));
  if (info.selfId !== user.keys.identity.id || info.space !== user.space) throw new ApiError("identity");
  const next = await createVault(user.space, pass, code);
  const prior = await db.get("state", "cloud");
  const rawCloud =
    account ?? (prior ? await openBox(p.envelope.parse(prior), user.keys, "local") : undefined);
  const cloud = rawCloud ? await seal(rawCloud, next.identity, "local") : undefined;
  const draft = await readDraft(db, user.keys);
  const candidate = draft
    ? { id: draft.id, box: await seal(JSON.stringify(draft.value), next.identity, "local") }
    : null;
  const tx = db.transaction(["state", "clips"], "readwrite", { durability: "strict" });
  const state = tx.objectStore("state");
  const old = installation.parse(await state.get("installation"));
  if (
    old.state !== "active" ||
    old.keys.identity.id !== user.keys.identity.id ||
    (await state.get("rotation")) ||
    savedDraft.optional().parse(await state.get("draft"))?.id !== draft?.id
  )
    throw new ApiError("unsaved");
  const ids = await tx.objectStore("clips").getAllKeys();
  const j = journal.parse({
    v: 1,
    source: info.selfId,
    next,
    ids,
    draft: candidate,
    cloud,
  });
  await state.put(j, "rotation");
  await tx.done;
  try {
    const stored = journal.parse(await db.get("state", "rotation"));
    const keys = await unlock(stored.next, "phrase", pass);
    if (stored.cloud && (await openBox(stored.cloud, keys, "local")) !== rawCloud)
      throw new ApiError("incomplete");
    if (
      stored.draft &&
      (await openBox(stored.draft.box, keys, "local")) !== JSON.stringify(draft?.value)
    )
      throw new ApiError("incomplete");
    for (let i = 0; i < ids.length; i += 12) {
      for (const id of ids.slice(i, i + 12)) {
        const item = p.record.parse(await db.get("clips", id));
        if (item.meta.clipId !== id) throw new ApiError("incomplete");
        const author = authorOf(info, item);
        const { original } = await openClip(item.box, user.keys, item.meta, author);
        const box = await seal(original, next.identity, "clip");
        await db.put("state", { ...item, box }, slot(id));
        const staged = p.record.parse(await db.get("state", slot(id)));
        if ((await openClip(staged.box, keys, item.meta, author)).original !== original)
          throw new ApiError("incomplete");
      }
      progress(
        t("Verificados {done} de {total} clips", {
          done: Math.min(ids.length, i + 12),
          total: ids.length,
        }),
      );
    }
    progress(t("Confirmando el cambio…"));
    await install(db, j);
  } catch (e) {
    await discard(db, j);
    throw e;
  }
}
export async function migrate(
  sync: Sync,
  pass: string,
  code: string,
  progress: (value: string) => void,
  account?: string,
) {
  return navigator.locks.request("klipby-sync", async () => {
    const tabs = (await navigator.locks.query()).held?.filter((lock) => lock.name === "klipby-view");
    if (tabs && tabs.length > 1) throw new ApiError("tabs");
    await prepare(sync, pass, code, progress, account);
  });
}
export async function recoverPreparation(db: Local) {
  return navigator.locks.request("klipby-sync", async () => {
    const raw = await db.get("state", "rotation");
    if (!raw) return;
    const j = journal.parse(raw);
    await discard(db, j);
  });
}
