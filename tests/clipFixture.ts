import { randomUUID } from "node:crypto";
import { type Keys, seal, signClip } from "@klipby/crypto";
import type { Metadata } from "@klipby/protocol";
export async function put(
  space: string,
  keys: Keys,
  options: Partial<Metadata> = {},
  recipients = [keys.identity],
  text = "CENTINELA á🚀",
) {
  const { identity: user } = keys;
  const meta: Metadata = {
    purpose: "clip.state",
    v: 1,
    space,
    clipId: randomUUID(),
    operationId: randomUUID(),
    signId: user.signId,
    creator: user.id,
    author: user.id,
    baseRevision: 0,
    revision: 1,
    membership: 1,
    expiresAt: null,
    ...options,
  };
  const original = await signClip({ ...meta, text, favorite: false }, keys);
  const boxes = await Promise.all(recipients.map((to) => seal(original, to, "clip")));
  return { kind: "put", meta, boxes } as const;
}
