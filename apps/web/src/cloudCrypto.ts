import { z } from "zod";

const encoder = new TextEncoder();
function encode(value: Uint8Array) {
  let raw = "";
  for (let i = 0; i < value.length; i += 8192)
    raw += String.fromCharCode(...value.subarray(i, i + 8192));
  return btoa(raw).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
function decode(value: string) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
}
export const secret = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .refine((v) => encode(decode(v)) === v);
export const uid = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
export const binding = z.strictObject({
  v: z.literal(1),
  project: z.string(),
  owner: uid,
  epoch: z.union([z.literal(0), z.literal(1)]),
  key: secret,
});
export type Binding = z.infer<typeof binding>;
export const randomKey = () => encode(crypto.getRandomValues(new Uint8Array(32)));
async function aes(raw: string) {
  return crypto.subtle.importKey("raw", decode(secret.parse(raw)), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}
const context = (scope: string[]) => encoder.encode(JSON.stringify(["klipby.firebase", 1, ...scope]));
export async function encrypt(key: string, scope: string[], value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: context(scope) },
    await aes(key),
    encoder.encode(JSON.stringify(value)),
  );
  const bytes = new Uint8Array(ciphertext.byteLength + 12);
  bytes.set(iv);
  bytes.set(new Uint8Array(ciphertext), 12);
  return `K1.${encode(bytes)}`;
}
export async function decrypt(key: string, scope: string[], box: unknown): Promise<unknown> {
  if (typeof box !== "string" || box.length > 610000 || !/^K1\.[\w-]+$/.test(box)) throw Error();
  const bytes = decode(box.slice(3));
  const data = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: context(scope) },
    await aes(key),
    bytes.slice(12),
  );
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
}

const protectedFields = { salt: secret, phrase: z.string().max(1024), rescue: z.string().max(1024) };
export const profile = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("account"), key: secret }),
  z.strictObject({ mode: z.literal("rotating"), key: secret, ...protectedFields }),
  z.strictObject({ mode: z.literal("vault"), ...protectedFields }),
]);
export type Profile = z.infer<typeof profile>;
async function wrappingKey(pass: string, salt: string) {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pass.normalize("NFC")),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return encode(
    new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt: decode(salt), hash: "SHA-256", iterations: 600000 },
        material,
        256,
      ),
    ),
  );
}
const recoverySecret = (code: string) => {
  const hex = code.replace(/[\s-]/g, "");
  if (!/^[a-f0-9]{64}$/i.test(hex)) throw Error();
  return encode(Uint8Array.from(hex.match(/../g) ?? [], (v) => Number.parseInt(v, 16)));
};
export async function protectKey(scope: string[], pass: string, code: string) {
  const key = randomKey(),
    salt = randomKey();
  const phrase = await encrypt(await wrappingKey(pass, salt), ["phrase", ...scope], { key, code });
  const rescue = await encrypt(recoverySecret(code), ["rescue", ...scope], key);
  return { key, fields: { salt, phrase, rescue } };
}
export async function openKey(
  scope: string[],
  doc: Exclude<Profile, { mode: "account" }>,
  input: string,
  recover = false,
) {
  if (recover)
    return {
      key: secret.parse(await decrypt(recoverySecret(input), ["rescue", ...scope], doc.rescue)),
      code: input,
    };
  return z
    .strictObject({ key: secret, code: z.string() })
    .parse(await decrypt(await wrappingKey(input, doc.salt), ["phrase", ...scope], doc.phrase));
}
