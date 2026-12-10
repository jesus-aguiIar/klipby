import { createKeyBundle, importKeyBundle, type Keys } from "@klipby/crypto";
import { id, identity, time } from "@klipby/protocol";
import { z } from "zod";
import { t } from "./i18n";
import type { Local } from "./local";

const bytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));
export const encode = (raw: Uint8Array) => btoa(String.fromCharCode(...raw));
export const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const encoder = new TextEncoder();
const binary = z
  .string()
  .min(16)
  .max(4096)
  .regex(/^[A-Za-z0-9+/]+=*$/);
const box = z.strictObject({ iv: binary, data: binary });
export const vault = z.strictObject({
  v: z.literal(2),
  space: id,
  identity,
  state: z.literal("active"),
  salt: binary,
  rounds: z.literal(600000),
  payload: box,
  phrase: box,
  recovery: box,
  quick: z
    .strictObject({ kind: z.enum(["prf", "keychain"]), credential: binary, wrapped: box })
    .optional(),
});
export type Vault = z.infer<typeof vault>;
type Context = Pick<Vault, "identity" | "space">;
type Secret = Uint8Array<ArrayBuffer>;
const aes = (raw: Secret) =>
  crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
function params(owner: Context, slot: string, iv: Secret) {
  const i = owner.identity;
  return {
    name: "AES-GCM",
    iv,
    additionalData: encoder.encode(
      JSON.stringify([
        "klipby.vault",
        2,
        location.origin,
        owner.space,
        i.id,
        i.signId,
        i.receiveId,
        slot,
      ]),
    ),
  };
}
async function encrypt(owner: Context, slot: string, key: CryptoKey, raw: Secret) {
  const iv = bytes(12);
  return {
    iv: encode(iv),
    data: encode(new Uint8Array(await crypto.subtle.encrypt(params(owner, slot, iv), key, raw))),
  };
}
async function decrypt(owner: Context, slot: string, key: CryptoKey, b: z.infer<typeof box>) {
  return new Uint8Array(
    await crypto.subtle.decrypt(params(owner, slot, decode(b.iv)), key, decode(b.data)),
  );
}
export async function derive(pass: string, salt: string) {
  const raw = encoder.encode(pass.normalize("NFC"));
  try {
    const material = await crypto.subtle.importKey("raw", raw, "PBKDF2", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt: decode(salt) },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } finally {
    raw.fill(0);
  }
}
export const recoveryCode = () =>
  Array.from(bytes(32), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()
    .match(/.{8}/g)
    ?.join("-") ?? "";
async function recoveryKey(code: string) {
  const hex = code.replace(/[\s-]/g, "");
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw Error();
  const raw = Uint8Array.from(hex.match(/../g) ?? [], (x) => Number.parseInt(x, 16));
  try {
    return await aes(raw);
  } finally {
    raw.fill(0);
  }
}
export function strong(pass: string) {
  return Array.from(pass.trim()).length >= 14 && pass.length <= 256 && new Set(pass).size >= 6;
}
export async function createVault(
  space: string,
  pass: string,
  code: string,
  state: Vault["state"] = "active",
) {
  if (!strong(pass)) throw Error();
  const bundle = await createKeyBundle(),
    master = bytes(32);
  const owner = { space, identity: bundle.identity },
    salt = encode(bytes(24));
  try {
    const result = vault.parse({
      ...owner,
      state,
      v: 2,
      rounds: 600000,
      salt,
      payload: await encrypt(owner, "keys", await aes(master), bundle.raw),
      phrase: await encrypt(owner, "phrase", await derive(pass, salt), master),
      recovery: await encrypt(owner, "recovery", await recoveryKey(code), master),
    });
    await unlock(result, "recovery", code);
    return result;
  } finally {
    master.fill(0);
    bundle.raw.fill(0);
  }
}
type Method = "phrase" | "recovery" | "quick";
async function unwrap(v: Vault, method: Method, input: string) {
  if (method === "quick" && v.quick) {
    const raw = await quickSecret(v.quick);
    try {
      return await decrypt(v, "quick", await aes(raw), v.quick.wrapped);
    } finally {
      raw.fill(0);
    }
  }
  if (method === "recovery") return decrypt(v, "recovery", await recoveryKey(input), v.recovery);
  return decrypt(v, "phrase", await derive(input, v.salt), v.phrase);
}
async function open(v: Vault, master: Secret) {
  const raw = await decrypt(v, "keys", await aes(master), v.payload);
  try {
    return await importKeyBundle(v.identity, raw);
  } finally {
    raw.fill(0);
  }
}
export async function unlock(v: Vault, method: Method, input: string): Promise<Keys> {
  const master = await unwrap(v, method, input);
  try {
    return await open(v, master);
  } finally {
    master.fill(0);
  }
}
export async function changePhrase(
  v: Vault,
  method: "phrase" | "recovery",
  input: string,
  next: string,
) {
  if (!strong(next)) throw Error();
  const master = await unwrap(v, method, input),
    salt = encode(bytes(24));
  try {
    await open(v, master);
    const updated = { ...v, salt, phrase: await encrypt(v, "phrase", await derive(next, salt), master) };
    await unlock(updated, "phrase", next);
    return updated;
  } finally {
    master.fill(0);
  }
}

type Native = {
  postMessage: (message: { action: "create" | "read" | "remove"; id: string }) => Promise<string>;
};
function native() {
  return (window as Window & { webkit?: { messageHandlers?: { klipby?: Native } } }).webkit
    ?.messageHandlers?.klipby;
}
export function quickKind() {
  if (native()) return "keychain";
  if (
    typeof PublicKeyCredential !== "undefined" &&
    navigator.credentials &&
    (location.hostname === "localhost" ||
      (/^[a-z0-9.-]+$/i.test(location.hostname) && /[a-z]/i.test(location.hostname)))
  )
    return "prf";
  return null;
}
type Credential = Pick<NonNullable<Vault["quick"]>, "kind" | "credential">;
async function quickSecret({ kind, credential }: Credential) {
  if (kind === "keychain") {
    const result = await native()?.postMessage({ action: "read", id: credential });
    if (!result || decode(result).length !== 32) throw Error();
    return decode(result);
  }
  const extensions = { prf: { eval: { first: encoder.encode("Klipby / unlock / v2") } } };
  const response = await navigator.credentials.get({
    publicKey: {
      challenge: bytes(32),
      userVerification: "required",
      timeout: 60000,
      allowCredentials: [{ type: "public-key", id: decode(credential) }],
      extensions: extensions as AuthenticationExtensionsClientInputs,
    },
  });
  if (
    !(response instanceof PublicKeyCredential) ||
    encode(new Uint8Array(response.rawId)) !== credential
  )
    throw Error();
  const output = (
    response.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } }
  ).prf?.results?.first;
  if (output?.byteLength !== 32) throw Error();
  return new Uint8Array(output);
}
export async function enableQuick(v: Vault, pass: string): Promise<Vault> {
  const kind = quickKind();
  if (!kind) throw Error();
  const master = await unwrap(v, "phrase", pass);
  try {
    let credential: string;
    if (kind === "keychain") {
      credential = encode(bytes(24));
      await native()?.postMessage({ action: "create", id: credential });
    } else {
      const created = await navigator.credentials.create({
        publicKey: {
          rp: { name: "Klipby" },
          user: {
            id: bytes(32),
            name: `${t("Bóveda")} ${v.identity.id.slice(0, 8)}`,
            displayName: "Klipby",
          },
          challenge: bytes(32),
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 },
          ],
          authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
          timeout: 60000,
          extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
        },
      });
      if (
        !(created instanceof PublicKeyCredential) ||
        !(created.getClientExtensionResults() as { prf?: { enabled?: boolean } }).prf?.enabled
      )
        throw Error();
      credential = encode(new Uint8Array(created.rawId));
    }
    const raw = await quickSecret({ kind, credential });
    try {
      const wrapped = await encrypt(v, "quick", await aes(raw), master);
      return { ...v, quick: { kind, credential, wrapped } };
    } finally {
      raw.fill(0);
    }
  } finally {
    master.fill(0);
  }
}
export async function saveVault(db: Local, before: Vault, after: Vault) {
  const tx = db.transaction("state", "readwrite");
  const current = vault.parse(await tx.store.get("installation"));
  if (JSON.stringify(current) !== JSON.stringify(before)) throw Error();
  await tx.store.put(vault.parse(after), "installation");
  await tx.done;
  if (before.quick?.kind === "keychain" && !after.quick)
    await native()
      ?.postMessage({ action: "remove", id: before.quick.credential })
      .catch(() => {});
}
export const activity = {
  enabled: "Bóveda activada",
  opened: "Bóveda desbloqueada",
  failed: "Intento de desbloqueo fallido",
  locked: "Bloqueo manual",
  idle: "Bloqueo por inactividad",
  reset: "Contraseña actualizada",
  quick: "Acceso rápido actualizado",
  recovered: "Recuperación de acceso",
  logout: "Sesión cerrada",
  revoke: "Dispositivo revocado",
  invite: "Invitación creada",
  approve: "Vinculación aprobada",
  reject: "Vinculación rechazada",
} as const;
const log = z
  .array(
    z.strictObject({
      at: time,
      event: z.enum(Object.keys(activity) as [keyof typeof activity, ...(keyof typeof activity)[]]),
    }),
  )
  .max(50);
export function readLog(value: unknown) {
  return log.safeParse(value).data ?? [];
}
export async function audit(db: Local, event: keyof typeof activity) {
  try {
    const tx = db.transaction("state", "readwrite");
    if (!(await tx.store.get("installation"))) return;
    const rows = readLog(await tx.store.get("activity"));
    await tx.store.put(
      [{ event, at: Math.max(Date.now(), (rows[0]?.at ?? 0) + 1) }, ...rows].slice(0, 50),
      "activity",
    );
    await tx.done;
  } catch {
    /* Never prevent a lock on storage failure. */
  }
}
