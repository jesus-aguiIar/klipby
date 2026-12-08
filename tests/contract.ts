import { randomBytes, randomUUID } from "node:crypto";
import { generateKeys, type Keys, openClip, seal, signClip } from "@klipby/crypto";
import type { Challenge, Identity, Metadata, Operation } from "@klipby/protocol";
import { expect, it } from "vitest";
import type { Awaitable, Store } from "../apps/server/src/store.ts";

export const token = () => randomBytes(32).toString("base64url");
export async function login(store: Store, user: Identity, now: number) {
  const pre = token(),
    session = token();
  const c: Challenge = {
    device: user.id,
    v: 1,
    space: store.space,
    nonce: token(),
    until: now + 60_000,
    purpose: "device.authenticate",
    audience: "https://localhost",
  };
  await store.issue(pre, c, now);
  await store.login(pre, c, session, now);
  return await store.authenticate(session, now);
}
export async function put(
  space: string,
  keys: Keys,
  options: Partial<Metadata> = {},
  recipients = [keys.identity],
  text = "CENTINELA á🚀",
) {
  const { identity: user } = keys;
  const meta: Metadata = {
    purpose: "clip.state",
    v: 1,
    space,
    clipId: randomUUID(),
    operationId: randomUUID(),
    signId: user.signId,
    creator: user.id,
    author: user.id,
    baseRevision: 0,
    revision: 1,
    membership: 1,
    expiresAt: null,
    ...options,
  };
  const original = await signClip({ ...meta, text, favorite: false }, keys);
  const boxes = await Promise.all(recipients.map((to) => seal(original, to, "clip")));
  return { kind: "put", meta, boxes } as const;
}
export function providerContract(open: (eventWindow?: number) => Awaitable<Store>) {
  const now = 1700000000000;
  async function ready(eventWindow?: number) {
    const store = await open(eventWindow),
      keys = await generateKeys(),
      secret = token();
    await store.grant("setup", secret, now);
    await store.enroll("setup", secret, { identity: keys.identity, name: "A" }, now);
    const a = await login(store, keys.identity, now);
    const op = await put(store.space, keys);
    return { store, keys, a, op };
  }
  it("rechaza una rotación incompleta o con ediciones simultáneas y conserva el acceso anterior", async () => {
    const { store, a, op, keys } = await ready();
    await store.commitOperation(a, op, now);
    const next = await generateKeys();
    const device = next.identity.id;
    const begin = () =>
      store.rotate(
        a,
        { v: 1, step: "begin", membership: 1, identity: next.identity, signature: "verified-by-api" },
        now,
      );
    const finish = () => store.rotate(a, { v: 1, step: "finish", device }, now);
    await begin();
    await expect(async () => finish()).rejects.toThrow("conflict");
    const { original } = await openClip(op.boxes[0], keys, op.meta, keys.identity);
    const box = await seal(original, next.identity, "clip");
    await store.rotate(
      a,
      { v: 1, step: "stage", device, items: [{ clipId: op.meta.clipId, revision: 1, box }] },
      now,
    );
    await store.commitOperation(
      a,
      await put(store.space, keys, { clipId: op.meta.clipId, baseRevision: 1, revision: 2 }),
      now,
    );
    await expect(async () => finish()).rejects.toThrow("conflict");
    expect((await store.readSnapshot(a, now)).items[0].meta.revision).toBe(2);
    await store.rotate(a, { v: 1, step: "abort", device }, now);
    await expect(async () => finish()).rejects.toThrow("conflict");
    await begin();
    await store.close();
    const restart = await open();
    await expect(async () => restart.rotate(a, { v: 1, step: "finish", device }, now)).rejects.toThrow(
      "conflict",
    );
    expect((await restart.directory(a, now)).devices).toHaveLength(1);
    expect((await restart.readSnapshot(a, now)).items[0].meta.revision).toBe(2);
  });
  it("persiste respuesta perdida, orden y reanudación al reiniciar", async () => {
    const { store, a, op, keys } = await ready();
    const before = await store.readSnapshot(a, now);
    const result = await store.commitOperation(a, op, now);
    expect(result).toEqual({ status: "accepted", seq: 1 });
    await store.close();
    const second = await open();
    expect(await second.commitOperation(a, op, now)).toEqual(result);
    await expect(async () => second.commitOperation(a, { ...op, boxes: [] }, now)).rejects.toThrow();
    const page = await second.readChanges(a, before.cursor, now);
    expect(page.items).toHaveLength(1);
    const item = page.items[0];
    expect((await openClip(item.box, keys, item.meta, keys.identity)).clip.text).toContain("CENTINELA");
    expect((await second.readChanges(a, page.cursor, now)).items).toHaveLength(0);
  });
  it("dos conexiones compiten sobre la misma revisión sin pisar la ganadora", async () => {
    const { store, a, keys, op } = await ready();
    await store.commitOperation(a, op, now);
    const snapshot = await store.readSnapshot(a, now);
    const other = await open();
    const results = await Promise.all(
      [store, other].map(async (db) =>
        db.commitOperation(
          a,
          await put(db.space, keys, { clipId: op.meta.clipId, baseRevision: 1, revision: 2 }),
          now,
        ),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual(["accepted", "conflict"]);
    const changes = await store.readChanges(a, snapshot.cursor, now);
    expect(changes.items[0].meta.revision).toBe(2);
    expect(changes.items).toHaveLength(1);
  });
  it("un fallo no deja un evento, la cancelación terminal bloquea una petición tardía", async () => {
    const { store, a, op } = await ready();
    const page = await store.readSnapshot(a, now);
    await expect(async () => store.commitOperation(a, { ...op, boxes: [] }, now)).rejects.toThrow();
    expect((await store.readChanges(a, page.cursor, now)).cursor).toEqual(page.cursor);
    expect((await store.cancel(a, op.meta.operationId, now)).status).toBe("cancelled");
    expect((await store.commitOperation(a, op, now)).status).toBe("cancelled");
    expect((await store.readSnapshot(a, now)).items).toHaveLength(0);
  });
  it.each(["delete", "expire"])("retira identificadores después de %s", async (mode) => {
    const { store, keys, a } = await ready();
    const op = await put(store.space, keys, { expiresAt: now + 100 });
    const result = await store.commitOperation(a, op, now);
    const page = await store.readSnapshot(a, now);
    const updated = await put(store.space, keys, {
      clipId: op.meta.clipId,
      revision: 2,
      baseRevision: 1,
    });
    if (mode === "delete")
      await store.commitOperation(
        a,
        { kind: "delete", meta: { ...updated.meta, operationId: randomUUID() } },
        now,
      );
    expect((await store.readChanges(a, page.cursor, now + 100)).removed).toContain(op.meta.clipId);
    expect(await store.commitOperation(a, op, now + 101)).toEqual(result);
    expect((await store.commitOperation(a, updated, now + 101)).status).toBe("conflict");
    expect(
      (
        await store.commitOperation(
          a,
          await put(store.space, keys, { clipId: op.meta.clipId }),
          now + 101,
        )
      ).status,
    ).toBe("conflict");
    expect((await store.readSnapshot(a, now + 101)).items).toEqual([]);
  });
  it("comparte la firma vigente, valida membresía exacta y corta al revocado", async () => {
    const { store, keys, a, op } = await ready();
    const accepted = await store.commitOperation(a, op, now);
    const bKeys = await generateKeys(),
      user = bKeys.identity,
      invite = token();
    await store.grant("invite", invite, now, a);
    await store.enroll("invite", invite, { identity: user, name: "B" }, now);
    await store.decide(a, user.id, true, now);
    const b = await login(store, user, now);
    expect((await store.readSnapshot(b, now)).items).toEqual([]);
    const { original } = await openClip(op.boxes[0], keys, op.meta, keys.identity);
    await store.attach(
      a,
      { clipId: op.meta.clipId, revision: 1, box: await seal(original, user, "clip") },
      now,
    );
    const item = (await store.readSnapshot(b, now)).items[0];
    expect((await openClip(item.box, bKeys, item.meta, keys.identity)).original).toBe(original);
    const incoming = await put(store.space, keys, { membership: 2 }, [keys.identity, user]);
    const bad: Operation = { ...incoming, boxes: [incoming.boxes[0], incoming.boxes[0]] };
    await expect(async () => store.commitOperation(a, bad, now)).rejects.toThrow();
    await store.revoke(a, b.device, now);
    await expect(async () => store.readSnapshot(b, now)).rejects.toThrow();
    await expect(async () => store.commitOperation(b, incoming, now)).rejects.toThrow();
    expect(await store.commitOperation(a, op, now)).toEqual(accepted);
    expect((await store.commitOperation(a, incoming, now)).status).toBe("membership");
  });
  it("pagina un snapshot sin perder cambios y fuerza reinicio tras compactar", async () => {
    const { store, a, keys, op } = await ready(10);
    const before = await store.readSnapshot(a, now);
    for (let i = 0; i < 34; i++) await store.commitOperation(a, await put(store.space, keys), now);
    const first = await store.readSnapshot(a, now);
    expect(first.more).toBe(true);
    await store.commitOperation(a, op, now);
    const second = await store.readChanges(a, first.cursor, now);
    expect(second.items.length + first.items.length).toBe(34);
    expect((await store.readChanges(a, second.cursor, now)).items[0].meta).toEqual(op.meta);
    expect((await store.readChanges(a, before.cursor, now)).reset).toBe(true);
  });
}
