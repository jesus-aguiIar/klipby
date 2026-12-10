import { clipText } from "@klipby/protocol";
import { expect, it } from "vitest";
import { put } from "../../../tests/clipFixture.ts";
import { generateKeys, openClip, seal } from "./index.ts";

it("conserva Unicode, espacios y límite de bytes", () => {
  expect(clipText.parse("  hola\n")).toBe("  hola\n");
  expect(clipText.safeParse(" \n ").success).toBe(false);
  expect(clipText.safeParse("🚀".repeat(16384)).success).toBe(true);
  expect(clipText.safeParse(`${"🚀".repeat(16384)}a`).success).toBe(false);
});
it("rechaza datos, firma, autor, destinatario y metadatos manipulados", async () => {
  const keys = await generateKeys(),
    other = await generateKeys();
  const {
    boxes: [box],
    meta,
  } = await put(crypto.randomUUID(), keys);
  const { original } = await openClip(box, keys, meta, keys.identity);
  const corrupt = (s: string) => s.slice(0, -8) + (s.at(-8) === "A" ? "B" : "A") + s.slice(-7);
  await expect(openClip({ ...box, jwe: corrupt(box.jwe) }, keys, meta, keys.identity)).rejects.toThrow();
  await expect(
    openClip(await seal(corrupt(original), keys.identity, "clip"), keys, meta, keys.identity),
  ).rejects.toThrow();
  await expect(openClip(box, other, meta, keys.identity)).rejects.toThrow();
  await expect(
    openClip({ ...box, recipient: other.identity.id }, keys, meta, keys.identity),
  ).rejects.toThrow();
  await expect(openClip(box, keys, { ...meta, expiresAt: 123 }, keys.identity)).rejects.toThrow();
  await expect(openClip(box, keys, meta, other.identity)).rejects.toThrow();
});
