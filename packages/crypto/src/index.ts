import {
  type Challenge,
  type Clip,
  challenge,
  type Envelope,
  type Identity,
  identity,
  type Metadata,
  publicKey,
  type RequestProof,
  requestProof,
  sameMetadata,
  signedClip,
} from "@klipby/protocol";
import {
  base64url,
  CompactEncrypt,
  CompactSign,
  calculateJwkThumbprint,
  compactDecrypt,
  compactVerify,
  decodeProtectedHeader,
  importJWK,
} from "jose";

const utf8 = new TextEncoder();
const decode = (data: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(data);
export type Keys = { identity: Identity; sign: CryptoKey; receive: CryptoKey };
export function generateKeys() {
  return makeKeys(false);
}
async function makeKeys(extractable: boolean): Promise<Keys> {
  const signing = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, extractable, [
    "sign",
    "verify",
  ]);
  const encryption = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    extractable,
    ["deriveBits"],
  );
  const point = async (key: CryptoKey) => {
    const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", key);
    return publicKey.parse({ kty, crv, x, y });
  };
  const sign = await point(signing.publicKey),
    receive = await point(encryption.publicKey);
  return {
    identity: {
      id: crypto.randomUUID(),
      sign,
      receive,
      signId: await calculateJwkThumbprint(sign),
      receiveId: await calculateJwkThumbprint(receive),
    },
    sign: signing.privateKey,
    receive: encryption.privateKey,
  };
}
function check(ok: boolean) {
  if (!ok) throw new Error("Identidad o firma incompatible");
}
export async function validateIdentity(input: Identity) {
  const user = identity.parse(input);
  check(
    user.signId !== user.receiveId &&
      (await calculateJwkThumbprint(user.sign)) === user.signId &&
      (await calculateJwkThumbprint(user.receive)) === user.receiveId,
  );
  await Promise.all([importJWK(user.sign, "ES256"), importJWK(user.receive, "ECDH-ES")]);
}
export async function fingerprint(user: Identity) {
  const bytes = await crypto.subtle.digest("SHA-256", utf8.encode(`${user.signId}.${user.receiveId}`));
  return (
    Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, "0"))
      .join("")
      .match(/.{4}/g)
      ?.join(" ") ?? ""
  );
}
function sign(payload: Clip | Challenge | RequestProof, keys: Keys) {
  return new CompactSign(utf8.encode(JSON.stringify(payload)))
    .setProtectedHeader({ alg: "ES256", typ: payload.purpose, kid: keys.identity.signId })
    .sign(keys.sign);
}
export function signClip(clip: Clip, keys: Keys) {
  return sign(signedClip.parse(clip), keys);
}
export function signChallenge(input: Challenge, keys: Keys, origin: string, space: string) {
  const c = challenge.parse(input);
  check(c.device === keys.identity.id && c.audience === origin && c.space === space);
  return sign(c, keys);
}
export async function signRequest(
  keys: Keys,
  space: string,
  audience: string,
  nonce: string,
  action: string,
  body: string,
) {
  const digest = base64url.encode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(body))),
  );
  return sign(
    requestProof.parse({
      v: 1,
      purpose: "device.request",
      device: keys.identity.id,
      space,
      audience,
      nonce,
      method: "POST",
      action,
      digest,
    }),
    keys,
  );
}
export async function verifyRequest(jws: string, user: Identity, expected: RequestProof) {
  const actual = requestProof.parse(await verify(jws, user, "device.request"));
  check(
    expected.device === user.id &&
      JSON.stringify(actual) === JSON.stringify(requestProof.parse(expected)),
  );
}
async function verify(jws: string, author: Identity, purpose: string) {
  const header = decodeProtectedHeader(jws);
  check(
    Object.keys(header).length === 3 &&
      header.alg === "ES256" &&
      header.kid === author.signId &&
      header.typ === purpose,
  );
  const { payload } = await compactVerify(jws, await importJWK(author.sign, "ES256"), {
    algorithms: ["ES256"],
  });
  return JSON.parse(decode(payload));
}
export async function verifyChallenge(jws: string, user: Identity, expected: Challenge) {
  const actual = challenge.parse(await verify(jws, user, expected.purpose));
  check(
    expected.device === user.id && JSON.stringify(actual) === JSON.stringify(challenge.parse(expected)),
  );
}
export async function seal(data: string, to: Identity, purpose: "clip" | "local"): Promise<Envelope> {
  const jwe = await new CompactEncrypt(utf8.encode(data))
    .setProtectedHeader({
      alg: "ECDH-ES",
      enc: "A256GCM",
      kid: to.receiveId,
      recipient: to.id,
      typ: purpose,
    })
    .encrypt(await importJWK(to.receive, "ECDH-ES"));
  return { recipient: to.id, kid: to.receiveId, jwe };
}
export function checkHeader(box: Envelope, to: Identity, purpose: "clip" | "local") {
  const h = decodeProtectedHeader(box.jwe);
  check(
    box.recipient === to.id &&
      box.kid === to.receiveId &&
      h.recipient === to.id &&
      h.kid === to.receiveId &&
      h.typ === purpose &&
      h.alg === "ECDH-ES" &&
      h.enc === "A256GCM" &&
      Object.keys(h).length === 6,
  );
  publicKey.parse(h.epk);
}
export async function openBox(box: Envelope, keys: Keys, purpose: "clip" | "local") {
  checkHeader(box, keys.identity, purpose);
  return decode(
    (
      await compactDecrypt(box.jwe, keys.receive, {
        keyManagementAlgorithms: ["ECDH-ES"],
        contentEncryptionAlgorithms: ["A256GCM"],
      })
    ).plaintext,
  );
}
export async function openClip(box: Envelope, keys: Keys, meta: Metadata, author: Identity) {
  const original = await openBox(box, keys, "clip");
  const clip = signedClip.parse(await verify(original, author, "clip.state"));
  check(
    author.id === meta.author &&
      author.signId === meta.signId &&
      clip.revision === clip.baseRevision + 1 &&
      sameMetadata(meta, clip),
  );
  return { clip, original };
}

// Only the short-lived creation pair is exportable. Persist the authenticated
// ciphertext and import the working pair with extractable=false on every open.
export async function createKeyBundle() {
  const pair = await makeKeys(true);
  const raw = utf8.encode(
    JSON.stringify([
      await crypto.subtle.exportKey("jwk", pair.sign),
      await crypto.subtle.exportKey("jwk", pair.receive),
    ]),
  );
  return { identity: pair.identity, raw };
}
export async function importKeyBundle(user: Identity, raw: Uint8Array): Promise<Keys> {
  await validateIdentity(user);
  const [sign, receive] = JSON.parse(decode(raw));
  check(
    (await calculateJwkThumbprint(sign)) === user.signId &&
      (await calculateJwkThumbprint(receive)) === user.receiveId,
  );
  return {
    identity: user,
    sign: await crypto.subtle.importKey("jwk", sign, { name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
    ]),
    receive: await crypto.subtle.importKey(
      "jwk",
      receive,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"],
    ),
  };
}
