import { z } from "zod";

export const id = z.uuid();
export const time = z.int().nonnegative();
export const keyId = z.string().regex(/^[\w-]{43}$/);
export const publicKey = z.strictObject({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: keyId,
  y: keyId,
});
export const identity = z.strictObject({
  id,
  sign: publicKey,
  receive: publicKey,
  signId: keyId,
  receiveId: keyId,
});
export type Identity = z.infer<typeof identity>;
export const name = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const device = identity.extend({
  name,
  owner: z.boolean(),
  revoked: z.boolean(),
  lastSeen: time,
  missing: time,
});
export type Device = z.infer<typeof device>;
export const textBytes = (s: string) => new TextEncoder().encode(s).length;
export const clipText = z
  .string()
  .max(65536)
  .refine(
    (s) =>
      s.trim().length > 0 &&
      textBytes(s) <= 65536 &&
      new TextDecoder("utf-8", { ignoreBOM: true }).decode(new TextEncoder().encode(s)) === s,
  );
export const content = z.strictObject({
  text: clipText,
  favorite: z.boolean(),
  sensitive: z.literal(true).optional(),
});
export const metadata = z.strictObject({
  v: z.literal(1),
  purpose: z.literal("clip.state"),
  space: id,
  clipId: id,
  creator: id,
  author: id,
  signId: keyId,
  operationId: id,
  baseRevision: time,
  revision: time,
  membership: time,
  expiresAt: time.nullable(),
});
export type Metadata = z.infer<typeof metadata>;
export const signedClip = metadata.extend(content.shape);
export type Clip = z.infer<typeof signedClip>;
export const envelope = z.strictObject({
  recipient: id,
  kid: keyId,
  jwe: z
    .string()
    .max(710000)
    .regex(/^[\w-]{1,1500}\.\.[\w-]{16}\.[\w-]+\.[\w-]{22}$/),
});
export type Envelope = z.infer<typeof envelope>;
export const challenge = z.strictObject({
  v: z.literal(1),
  purpose: z.literal("device.authenticate"),
  space: id,
  device: id,
  audience: z.url(),
  nonce: keyId,
  until: time,
});
export const requestNonce = z.strictObject({ v: z.literal(1), nonce: keyId });
export const requestProof = z.strictObject({
  ...challenge.omit({ until: true }).shape,
  purpose: z.literal("device.request"),
  method: z.literal("POST"),
  action: z.string().regex(/^[a-z]{1,32}$/),
  digest: keyId,
});
export type RequestProof = z.infer<typeof requestProof>;
export type Challenge = z.infer<typeof challenge>;
export const expired = (expiresAt: number | null, now: number) => expiresAt !== null && expiresAt <= now;
export function sameMetadata(a: Metadata, b: Metadata) {
  return Object.entries(metadata.parse(a)).every(([key, value]) => Reflect.get(b, key) === value);
}

export const operation = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("put"), meta: metadata, boxes: z.array(envelope).min(1).max(10) }),
  z.strictObject({ kind: z.literal("delete"), meta: metadata }),
]);
export type Operation = z.infer<typeof operation>;
export const result = z.strictObject({
  status: z.enum(["accepted", "conflict", "expired", "membership", "quota", "cancelled"]),
  seq: time,
});
export type Result = z.infer<typeof result>;
export const record = z.strictObject({
  meta: metadata,
  box: envelope,
  createdAt: time,
  acceptedAt: time,
});
export type StoredClip = z.infer<typeof record>;
export const cursor = z.string().min(1).max(512);
export const batch = z.strictObject({
  items: z.array(record).max(32),
  removed: z.array(id).max(32),
  cursor,
  more: z.boolean(),
  reset: z.boolean(),
});
export type Batch = z.infer<typeof batch>;
export const request = z.strictObject({ identity, name, until: time });
export type Join = z.infer<typeof request>;
export const directory = z.strictObject({
  space: id,
  selfId: id,
  membership: time,
  now: time,
  devices: z.array(device).max(4096),
  requests: z.array(request).max(10),
  used: time,
});
export type Directory = z.infer<typeof directory>;
export const reference = z.strictObject({ clipId: id, revision: time });
export const attachment = reference.extend({ box: envelope });
export type Attachment = z.infer<typeof attachment>;
export const invitation = z.strictObject({ secret: keyId, until: time });
export const status = z.strictObject({
  space: id,
  setup: z.boolean(),
  recover: z.boolean(),
  v: z.literal(1),
});
export const ok = z.strictObject({ ok: z.literal(true) });
export const enrollment = z.strictObject({ identity, name, secret: keyId });
export const ack = z.array(reference).max(32);
export const missing = z.array(reference.extend({ recipient: id })).max(16);
export const receipts = z.array(id).max(256);
export const challengeRequest = z.strictObject({ device: id });
export const challengeResponse = z.strictObject({ signature: z.string().max(2400) });
export const decision = z.strictObject({ device: id, approve: z.boolean() });
export const rename = z.strictObject({ device: id, name });
export const readRequest = z.strictObject({ cursor: cursor.nullable() });
export const cancellation = z.strictObject({ operationId: id });

export const rotation = z.discriminatedUnion("step", [
  z.strictObject({
    v: z.literal(1),
    step: z.literal("begin"),
    identity,
    membership: time,
    signature: z.string().max(2400),
  }),
  z.strictObject({
    v: z.literal(1),
    step: z.literal("stage"),
    device: id,
    items: z.array(attachment).min(1).max(16),
  }),
  z.strictObject({ v: z.literal(1), step: z.enum(["finish", "abort"]), device: id }),
]);
export type Rotation = z.infer<typeof rotation>;
