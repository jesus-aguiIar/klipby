import { generateKeys } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import { ApiError } from "./api";
import { type Installation, type Local, type SavedDraft, savedDraft, storedInstallation } from "./local";
import { deletedKey } from "./replica";
import type { Sync } from "./sync";
import { audit, unlock, type Vault } from "./vault";

export function privateDirectory(
  space: string,
  identity: p.Identity,
  name: string,
  prior?: p.Directory,
) {
  return p.directory.parse({
    space,
    selfId: identity.id,
    membership: 1,
    devices: [{ ...identity, name }, ...(prior?.devices ?? [])],
  });
}

export async function createBrowser(
  db: Local,
  name: string,
  protectedBy?: { vault: Vault; pass: string },
) {
  const v = protectedBy?.vault;
  const keys = protectedBy
    ? await unlock(protectedBy.vault, "phrase", protectedBy.pass)
    : await generateKeys();
  const account: Installation = { space: v?.space ?? crypto.randomUUID(), state: "active", keys };
  const info = privateDirectory(account.space, keys.identity, name);
  const tx = db.transaction(["state", "clips"], "readwrite", { durability: "strict" });
  const state = tx.objectStore("state");
  if ((await state.count()) || (await tx.objectStore("clips").count())) throw new ApiError("tabs");

  await Promise.all([state.add(v ?? account, "installation"), state.add(info, "directory"), tx.done]);
  if (v) await audit(db, "enabled");
  void navigator.storage?.persist?.().catch(() => false);
  return { ...account, vault: v };
}

export async function renameBrowser(sync: Sync, name: string) {
  const tx = sync.db.transaction("state", "readwrite");
  const info = p.directory.parse(await tx.store.get("directory"));
  if (info.selfId !== sync.user.keys.identity.id || (await tx.store.get("rotation")))
    throw new ApiError("identity");
  const self = info.devices.find((d) => d.id === info.selfId);
  if (!self) throw new ApiError("identity");
  self.name = p.name.parse(name);
  await tx.store.put(info, "directory");
  await tx.done;
  sync.renamed();
}

export async function commitBrowser(
  db: Local,
  user: Installation,
  ops: { op: p.Operation; createdAt: number }[],
  draftId?: string | null,
  restored?: SavedDraft,
  expectedOperation?: string,
) {
  const tx = db.transaction(["state", "clips"], "readwrite", { durability: "strict" });
  const state = tx.objectStore("state"),
    clips = tx.objectStore("clips");
  try {
    const current = storedInstallation.parse(await state.get("installation"));
    if (
      current.state !== "active" ||
      current.space !== user.space ||
      ("v" in current ? current.identity : current.keys.identity).id !== user.keys.identity.id ||
      (await state.get("rotation"))
    )
      throw new ApiError("identity");
    if (
      draftId !== undefined &&
      (savedDraft.optional().parse(await state.get("draft"))?.id ?? null) !== draftId
    )
      throw new ApiError("draft");
    for (const { op, createdAt } of ops) {
      const { meta } = op;
      const prev = p.record.optional().parse(await clips.get(meta.clipId));
      if (
        (expectedOperation !== undefined && prev?.meta.operationId !== expectedOperation) ||
        (prev?.meta.revision ?? 0) !== meta.baseRevision ||
        (prev && p.expired(prev.meta.expiresAt, Date.now()))
      )
        throw new ApiError("conflict");
      if (p.expired(meta.expiresAt, Date.now())) throw new ApiError("expired");
      if (op.kind === "delete") {
        await state.put(true, deletedKey(meta.clipId));
        await clips.delete(meta.clipId);
      } else {
        if (await state.get(deletedKey(meta.clipId))) throw new ApiError("conflict");
        if (op.boxes.length !== 1 || op.boxes[0].recipient !== user.keys.identity.id)
          throw new ApiError("identity");
        await clips.put(
          p.record.parse({
            meta,
            box: op.boxes[0],
            createdAt: prev?.createdAt ?? createdAt,
            acceptedAt: Date.now(),
          }),
          meta.clipId,
        );
      }
    }
    if (draftId !== undefined) await state.delete("draft");
    if (restored) {
      if (await state.get("draft")) throw new ApiError("draft");
      await state.add(restored, "draft");
    }
    await tx.done;
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    throw e;
  }
}
