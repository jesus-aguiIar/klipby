import { generateKeys } from "@klipby/crypto";
import { type Clip, type Device, expired } from "@klipby/protocol";
import { expect, it } from "vitest";
import {
  filterCards,
  isLink,
  modify,
  newChange,
  presence,
  searchIndex,
  supportsMobileInvite,
} from "../apps/web/src/model.ts";
import { put } from "./contract.ts";

it("la caducidad parte del guardado, se conserva en ediciones y favoritos y se cambia explícitamente", async () => {
  const keys = await generateKeys();
  const created = newChange(
    { text: "A", favorite: false, duration: 300000, base: null },
    keys.identity.id,
    5000,
  );
  expect(created.expiresAt).toBe(305000);
  expect(expired(created.expiresAt, 305000)).toBe(true);
  const { meta } = await put(crypto.randomUUID(), keys, { expiresAt: created.expiresAt });
  const clip: Clip = { ...meta, text: "A", favorite: false };
  expect(modify(clip, 9000, "favorite")).toMatchObject({
    favorite: true,
    expiresAt: 305000,
    baseRevision: 1,
  });
  expect(
    newChange({ text: "B", favorite: false, duration: -1, base: meta }, keys.identity.id, 9000)
      .expiresAt,
  ).toBe(305000);
  expect(
    newChange({ text: "B", favorite: false, duration: 0, base: meta }, keys.identity.id, 9000).expiresAt,
  ).toBeNull();
});
it("caduca la presencia y al perder el host deja de indicar conexión", async () => {
  const keys = await generateKeys();
  const d: Device = {
    ...keys.identity,
    name: "A",
    owner: true,
    revoked: false,
    missing: 0,
    lastSeen: 100,
  };
  expect(presence(d, true, 101)).toBe("Conectado");
  expect(presence(d, false, 101)).toBe("Estado desconocido");
  expect(presence(d, true, 60100)).toBe("Sin conexión reciente");
});
it("busca en memoria sobre 1000 textos y filtra favoritos, origen y vencidos", async () => {
  const keys = await generateKeys();
  const { meta } = await put(crypto.randomUUID(), keys);
  const cards = Array.from({ length: 1000 }, (_, i) => {
    const text = "mensaje ".repeat(100) + i;
    return {
      clip: { ...meta, clipId: crypto.randomUUID(), text, favorite: i % 2 === 0, expiresAt: i },
      index: text,
      createdAt: i,
    };
  });
  const start = performance.now();
  const matches = filterCards(cards, "MENSAJE", true, keys.identity.id, 499);
  console.log("Filtro en 1000 clips (ms)", (performance.now() - start).toFixed(2));
  expect(matches).toHaveLength(250);
  expect(matches[0].createdAt).toBe(998);
});

it("normaliza tildes sin confundir ñ y n, y reconoce solo enlaces web completos", () => {
  expect(searchIndex("Canción PINGÜINO")).toBe("cancion pinguino");
  expect(searchIndex("AÑO")).not.toBe(searchIndex("ano"));
  expect(isLink("HTTPS://example.org/ruta")).toBe(true);
  expect(isLink("javascript:alert(1)")).toBe(false);
  expect(isLink("https://example.org/ y texto")).toBe(false);
});
it("ordena por caducidad con los permanentes al final y omite los vencidos", async () => {
  const keys = await generateKeys();
  const { meta } = await put(crypto.randomUUID(), keys);
  const cards = [null, 110, 91, 105].map((expiresAt, i) => ({
    clip: { ...meta, clipId: crypto.randomUUID(), text: "dato", favorite: false, expiresAt },
    createdAt: i,
    index: "dato",
  }));
  expect(filterCards(cards, "", false, "", 100, false, "expiry").map((c) => c.clip.expiresAt)).toEqual([
    105,
    110,
    null,
  ]);
});

it("ofrece QR solo con HTTPS fuera del bucle local", () => {
  for (const address of [
    "http://127.0.0.1:43173",
    "https://127.0.0.1",
    "https://[::1]",
    "https://localhost",
    "https://app.localhost",
    "http://192.168.1.2",
  ])
    expect(supportsMobileInvite(new URL(address))).toBe(false);
  for (const address of ["https://192.168.1.2:8443", "https://clips.home.arpa"])
    expect(supportsMobileInvite(new URL(address))).toBe(true);
});
