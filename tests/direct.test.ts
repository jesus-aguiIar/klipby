import { describe, expect, it } from "vitest";
import { decrypt, encrypt, openKey, protectKey, randomKey } from "../apps/web/src/cloudCrypto";
import { compare } from "../apps/web/src/replica";

describe("Sincronización cifrada", () => {
  it("vincula cada mensaje a la clave, el proyecto, el propietario y el clip", async () => {
    const key = randomKey(),
      scope = ["clip", "proyecto", "owner", "id"],
      data = { text: "texto confidencial 🔒" };
    const box = await encrypt(key, scope, data);
    expect(box).not.toContain(data.text);
    expect(await encrypt(key, scope, data)).not.toBe(box);
    expect(await decrypt(key, scope, box)).toEqual(data);
    await expect(decrypt(randomKey(), scope, box)).rejects.toThrow();
    for (let i = 0; i < 4; i++) await expect(decrypt(key, scope.with(i, "otro"), box)).rejects.toThrow();
    await expect(decrypt(key, scope, box.slice(0, -4))).rejects.toThrow();
  });
  it("protege la clave de la cuenta con contraseña y recuperación independientes", async () => {
    const code = "FE".repeat(32),
      pass = "mi contraseña larga de prueba",
      scope = ["proyecto", "cuenta"];
    const { key, fields } = await protectKey(scope, pass, code);
    const doc = { mode: "vault" as const, ...fields };
    expect(JSON.stringify(doc)).not.toContain(key);
    expect((await openKey(scope, doc, pass)).key).toBe(key);
    expect((await openKey(scope, doc, code, true)).key).toBe(key);
    await expect(openKey(["proyecto", "otra"], doc, pass)).rejects.toThrow();
    await expect(openKey(scope, doc, "incorrecta")).rejects.toThrow();
  });
  it("ordena ediciones simultáneas igual en cualquier dispositivo", () => {
    const a = { clipId: crypto.randomUUID(), operationId: crypto.randomUUID(), revision: 2 };
    const b = { ...a, operationId: crypto.randomUUID() };
    expect(compare(a, b)).toBe(-compare(b, a));
    expect(compare(a, a)).toBe(0);
    expect(compare(a, { ...b, revision: 1 })).toBeGreaterThan(0);
  });
});
