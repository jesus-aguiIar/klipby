import { expect, it } from "vitest";
import { type Archive, decryptBackup, encryptBackup, planImport } from "../apps/web/src/backup";

const phrase = "copia de prueba melocotón teclado";
const sample: Archive = {
  version: 1,
  clips: [{ text: "CONFIDENCIAL 千", favorite: true, expiresAt: null, createdAt: 5 }],
  draft: { text: "borrador temporal", base: null, duration: 0, favorite: false },
};
it("cifra todo el contenido con una sal y un IV nuevos y exige autenticidad", async () => {
  const a = await encryptBackup(sample, phrase);
  const b = await encryptBackup(sample, phrase);
  const raw = new Uint8Array(await a.arrayBuffer());
  expect(raw).not.toEqual(new Uint8Array(await b.arrayBuffer()));
  for (const value of ["CONFIDENCIAL", "borrador temporal", phrase])
    expect(await a.text()).not.toContain(value);
  expect(await decryptBackup(a, phrase)).toEqual(sample);
  await expect(decryptBackup(a, "otra frase")).rejects.toThrow("backupInvalid");
  raw[raw.length - 1] ^= 1;
  await expect(decryptBackup(new Blob([raw]), phrase)).rejects.toThrow("backupInvalid");
  await expect(decryptBackup(a.slice(0, 20), phrase)).rejects.toThrow("backupInvalid");
  await expect(encryptBackup(sample, "1234")).rejects.toThrow("weakBackup");
});
it("respeta duplicados deliberados, cambios, vencimientos y el borrador existente", () => {
  const clip = sample.clips[0];
  const next: Archive = {
    ...sample,
    clips: [clip, clip, { ...clip, favorite: false }, { ...clip, expiresAt: 25, sensitive: true }],
  };
  expect(planImport(next, sample, 25)).toMatchObject({
    duplicates: 1,
    expired: 1,
    restore: null,
    clips: [clip, { ...clip, favorite: false }],
  });
  expect(planImport(next, next, 25).clips).toEqual([]);
  expect(planImport(sample, { version: 1, clips: [], draft: null }, 1).restore).toEqual(sample.draft);
});
