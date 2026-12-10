import { openBox, openClip } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import { z } from "zod";
import { ApiError } from "./api";
import { type Change, draft, type Installation, type Local, savedDraft } from "./local";
import type { Sync } from "./sync";
import { derive, encode, strong } from "./vault";

const item = p.content
  .extend({ createdAt: p.time, expiresAt: p.time.nullable() })
  .refine((v) => !v.sensitive || v.expiresAt !== null);
const archive = z.strictObject({
  version: z.literal(1),
  clips: z.array(item).max(10000),
  draft: draft.nullable(),
});
export type Archive = z.infer<typeof archive>;
const encoder = new TextEncoder();
const magic = encoder.encode("KLIPBY-1\n");
const headerLength = magic.length + 24 + 12;
export const maxFile = 64 * 1024 * 1024;

export async function encryptBackup(data: Archive, pass: string) {
  if (!strong(pass)) throw new ApiError("weakBackup");
  const salt = crypto.getRandomValues(new Uint8Array(24));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = encoder.encode(JSON.stringify(archive.parse(data)));
  try {
    if (plain.length + headerLength + 16 > maxFile) throw new ApiError("backupSize");
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: magic },
      await derive(pass, encode(salt)),
      plain,
    );
    return new Blob([magic, salt, iv, encrypted], { type: "application/octet-stream" });
  } finally {
    plain.fill(0);
  }
}
export async function decryptBackup(file: Blob, pass: string): Promise<Archive> {
  if (file.size > maxFile) throw new ApiError("backupSize");
  try {
    const raw = new Uint8Array(await file.arrayBuffer());
    if (raw.length <= headerLength + 16 || !magic.every((v, i) => raw[i] === v)) throw Error();
    const salt = raw.slice(magic.length, magic.length + 24);
    const iv = raw.slice(magic.length + 24, headerLength);
    const key = await derive(pass, encode(salt));
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: magic },
        key,
        raw.subarray(headerLength),
      ),
    );
    try {
      return archive.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain)));
    } finally {
      plain.fill(0);
    }
  } catch {
    throw new ApiError("backupInvalid");
  }
}

export async function snapshot(db: Local, user: Installation, now: number): Promise<Archive> {
  // Take a single consistent snapshot, then verify it outside IndexedDB's transaction.
  const tx = db.transaction(["state", "clips"]);
  const state = tx.objectStore("state");
  const [directory, rows, rawDraft, rotation] = await Promise.all([
    state.get("directory"),
    tx.objectStore("clips").getAll(),
    state.get("draft"),
    state.get("rotation"),
  ]);
  if (rotation) throw new ApiError("backupIncomplete");
  const info = p.directory.parse(directory);
  if (info.selfId !== user.keys.identity.id || info.space !== user.space) throw new ApiError("identity");
  const clips: Archive["clips"] = [];
  for (const raw of rows) {
    const { meta, box, createdAt } = p.record.parse(raw);
    if (p.expired(meta.expiresAt, now)) continue;
    const author = info.devices.find((d) => d.id === meta.author);
    if (!author || meta.space !== user.space) throw new ApiError("backupIncomplete");
    const { clip } = await openClip(box, user.keys, meta, author);
    clips.push({
      text: clip.text,
      favorite: clip.favorite,
      sensitive: clip.sensitive,
      expiresAt: clip.expiresAt,
      createdAt,
    });
  }
  const saved = savedDraft.optional().parse(rawDraft);
  const value = saved ? draft.parse(JSON.parse(await openBox(saved.box, user.keys, "local"))) : null;
  return archive.parse({ version: 1, clips, draft: value });
}

function signature(c: Archive["clips"][number]) {
  return JSON.stringify([c.text, c.favorite, !!c.sensitive, c.expiresAt]);
}
export function planImport(data: Archive, existing: Archive, now: number) {
  const counts = new Map<string, number>();
  for (const c of existing.clips) counts.set(signature(c), (counts.get(signature(c)) ?? 0) + 1);
  let expired = 0,
    duplicates = 0;
  const clips = data.clips.filter((c) => {
    if (p.expired(c.expiresAt, now)) {
      expired++;
      return false;
    }
    const key = signature(c),
      count = counts.get(key) ?? 0;
    if (!count) return true;
    counts.set(key, count - 1);
    duplicates++;
    return false;
  });
  const restore =
    data.draft && !existing.draft
      ? {
          ...data.draft,
          base: null,
          duration: data.draft.duration === -1 ? 86400000 : data.draft.duration,
        }
      : null;
  return { clips, duplicates, expired, restore };
}

export async function restoreArchive(sync: Sync, data: Archive, preview: ReturnType<typeof planImport>) {
  return navigator.locks.request("klipby-sync", async () => {
    if (!(await sync.draftReady())) throw new ApiError("draft");
    const plan = planImport(data, await snapshot(sync.db, sync.user, sync.now()), sync.now());
    const approved = new Set(preview.clips);
    if (plan.clips.some((c) => !approved.has(c)) || (plan.restore && !preview.restore))
      throw new ApiError("backupChanged");
    const changes: Change[] = plan.clips.map((c) => ({
      kind: "put",
      creator: sync.user.keys.identity.id,
      clipId: crypto.randomUUID(),
      baseRevision: 0,
      text: c.text,
      favorite: c.favorite,
      sensitive: c.sensitive,
      expiresAt: c.expiresAt,
      savedAt: c.createdAt,
    }));
    if (changes.length || plan.restore) await sync.save(changes, { restore: plan.restore ?? undefined });
    return plan;
  });
}
