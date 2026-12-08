import { generateKeys, type Keys, openClip, seal, signClip } from "@klipby/crypto";
import { type Identity, metadata } from "@klipby/protocol";
import { openDB } from "idb";

async function keys(): Promise<Keys> {
  const db = await openDB("probe", 1, {
    upgrade(db) {
      db.createObjectStore("keys");
    },
  });
  if (!(await db.get("keys", 1))) await db.put("keys", await generateKeys(), 1);
  const value = await db.get("keys", 1);
  if (value.receive.extractable || value.sign.extractable || !isSecureContext)
    throw Error("Claves exportables");
  return value;
}
async function send(to: Identity) {
  const k = await keys();
  const meta = metadata.parse({
    v: 1,
    purpose: "clip.state",
    space: crypto.randomUUID(),
    clipId: crypto.randomUUID(),
    operationId: crypto.randomUUID(),
    creator: k.identity.id,
    author: k.identity.id,
    signId: k.identity.signId,
    baseRevision: 0,
    revision: 1,
    membership: 1,
    expiresAt: null,
  });
  const original = await signClip({ ...meta, text: "hola 🚀", favorite: false }, k);
  return { box: await seal(original, to, "clip"), meta, author: k.identity };
}
const probe = {
  who: async () => (await keys()).identity,
  send,
  read: async (m: Awaited<ReturnType<typeof send>>) =>
    (await openClip(m.box, await keys(), m.meta, m.author)).clip.text,
};
declare global {
  interface Window {
    probe: typeof probe;
  }
}
window.probe = probe;
