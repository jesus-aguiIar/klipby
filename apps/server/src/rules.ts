import { checkHeader } from "@klipby/crypto";
import { type Device, expired, type Operation } from "@klipby/protocol";
import { requireAccess } from "./store.ts";

export function decideOperation(
  op: Operation,
  author: string,
  devices: Device[],
  membership: number,
  previous: { revision: number; creator: string | null } | undefined,
  now: number,
) {
  const { meta: m } = op;
  const active = devices.filter((d) => !d.revoked);
  requireAccess(
    m.author === author &&
      active.some((d) => d.id === author && d.signId === m.signId) &&
      m.baseRevision + 1 === m.revision,
  );
  if (m.membership !== membership) return "membership";
  if (
    previous
      ? !previous.creator || previous.creator !== m.creator || previous.revision !== m.baseRevision
      : m.baseRevision !== 0 || m.creator !== author || op.kind === "delete"
  )
    return "conflict";
  if (op.kind === "put") {
    if (expired(m.expiresAt, now)) return "expired";
    requireAccess(active.length === op.boxes.length);
    for (const to of active) {
      const box = op.boxes.find((b) => b.recipient === to.id);
      requireAccess(box);
      try {
        checkHeader(box, to, "clip");
      } catch {
        requireAccess(false, "envelope");
      }
    }
  }
  return "accepted";
}
