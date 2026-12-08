import { generateKeys, openBox, seal } from "@klipby/crypto";
import { afterEach, expect, it, vi } from "vitest";
import {
  changePhrase,
  createVault,
  enableQuick,
  readLog,
  recoveryCode,
  unlock,
  vault,
} from "../apps/web/src/vault.ts";

const phrase = "casa planta velocímetro águila";
function environment() {
  vi.stubGlobal("location", { origin: "https://equipo.local", hostname: "equipo.local" });
  vi.stubGlobal("window", {});
}
afterEach(() => {
  vi.unstubAllGlobals();
});
it("autentica el origen, la identidad y el contenido de la bóveda, y permite recuperar sin servidor", async () => {
  environment();
  const code = recoveryCode();
  const v = await createVault(crypto.randomUUID(), phrase, code);
  const keys = await unlock(v, "phrase", phrase);
  expect(keys.receive.extractable || keys.sign.extractable).toBe(false);
  const box = await seal("prueba", keys.identity, "local");
  expect(await openBox(box, await unlock(v, "recovery", code), "local")).toBe("prueba");
  await expect(unlock(v, "recovery", recoveryCode())).rejects.toThrow();
  await expect(
    unlock({ ...v, identity: (await generateKeys()).identity }, "recovery", code),
  ).rejects.toThrow();
  await expect(unlock({ ...v, space: crypto.randomUUID() }, "recovery", code)).rejects.toThrow();
  await expect(
    unlock({ ...v, payload: { ...v.payload, data: v.payload.data.slice(4) } }, "recovery", code),
  ).rejects.toThrow();
  expect(vault.safeParse({ ...v, rounds: 1 }).success).toBe(false);
  const next = await changePhrase(v, "phrase", phrase, "otra ventana con pájaros");
  await expect(unlock(next, "phrase", phrase)).rejects.toThrow();
  expect(await openBox(box, await unlock(next, "recovery", code), "local")).toBe("prueba");
  vi.stubGlobal("location", { origin: "https://otro.local" });
  await expect(unlock(v, "recovery", code)).rejects.toThrow();
});
it("PRF simulado exige verificación, la misma credencial y el mismo secreto", async () => {
  environment();
  const id = crypto.getRandomValues(new Uint8Array(32));
  let result = crypto.getRandomValues(new Uint8Array(32));
  class FakeCredential {
    rawId = id.buffer;
    getClientExtensionResults() {
      return { prf: { enabled: true, results: { first: result.slice().buffer } } };
    }
  }
  vi.stubGlobal("PublicKeyCredential", FakeCredential);
  vi.stubGlobal("navigator", {
    credentials: {
      create: async (opts: CredentialCreationOptions) => {
        expect(opts.publicKey?.authenticatorSelection?.userVerification).toBe("required");
        return new FakeCredential();
      },
      get: async (opts: CredentialRequestOptions) => {
        expect(opts.publicKey?.userVerification).toBe("required");
        return new FakeCredential();
      },
    },
  });
  const v = await createVault(crypto.randomUUID(), phrase, recoveryCode());
  const quick = await enableQuick(v, phrase);
  expect((await unlock(quick, "quick", "")).identity.id).toBe(v.identity.id);
  result = crypto.getRandomValues(new Uint8Array(32));
  await expect(unlock(quick, "quick", "")).rejects.toThrow();
  expect((await unlock(quick, "phrase", phrase)).identity.id).toBe(v.identity.id);
});
it("descarta actividad ajena al catálogo y campos con datos libres", () => {
  expect(readLog([{ at: 123, event: "opened", text: "no guardar" }])).toEqual([]);
  expect(readLog([{ at: 123, event: "otra acción" }])).toEqual([]);
});
