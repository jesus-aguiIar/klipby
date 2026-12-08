import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeys } from "@klipby/crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SQLiteStore } from "../apps/server/src/sqlite/store.ts";
import { login, providerContract, put, token } from "./contract.ts";

describe("SQLite", () => {
  let dir: string;
  const handles = new Set<SQLiteStore>();
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "klipby-sql-"));
  });
  function open(eventWindow?: number) {
    const db = new SQLiteStore(join(dir, "test.sqlite"), eventWindow);
    handles.add(db);
    return db;
  }
  afterEach(() => {
    for (const db of handles) db.close();
    handles.clear();
    rmSync(dir, { recursive: true });
  });
  providerContract(open);
  it("SQLite y WAL no contienen el texto centinela", async () => {
    const db = open(),
      keys = await generateKeys(),
      secret = token();
    db.grant("setup", secret, 1);
    db.enroll("setup", secret, { identity: keys.identity, name: "Uno" }, 1);
    const a = await login(db, keys.identity, 1);
    db.commitOperation(a, await put(db.space, keys), 2);
    for (const file of readdirSync(dir))
      expect(readFileSync(join(dir, file)).includes("CENTINELA")).toBe(false);
  });
});

describe("Acceso real", () => {
  it("el alta caduca, el código solo permite una solicitud, y la aprobación es atómica", async () => {
    const store = new SQLiteStore(":memory:"),
      keys = await generateKeys(),
      other = await generateKeys();
    const setup = token(),
      owner = { identity: keys.identity, name: "A" },
      guest = { identity: other.identity, name: "B" };
    const until = store.grant("setup", setup, 0);
    expect(() => store.enroll("setup", token(), owner, 1)).toThrow();
    expect(() => store.enroll("setup", setup, owner, until)).toThrow();
    store.grant("setup", setup, 1);
    store.enroll("setup", setup, owner, 2);
    expect(() => store.enroll("setup", setup, guest, 3)).toThrow();
    const a = await login(store, keys.identity, 4);
    const invite = token();
    store.grant("invite", invite, 5, a);
    const contenders = await Promise.allSettled(
      [guest, owner].map(async (applicant) => store.enroll("invite", invite, applicant, 6)),
    );
    expect(contenders.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    await expect(login(store, guest.identity, 7)).rejects.toThrow("pending");
    store.decide(a, guest.identity.id, true, 8);
    expect(() => store.decide(a, guest.identity.id, true, 9)).toThrow();
    expect(() => store.enroll("invite", invite, owner, 10)).toThrow();
    const b = await login(store, guest.identity, 11);
    expect(() => store.grant("invite", token(), 12, b)).toThrow();
    expect(() => store.revoke(b, a.device, 13)).toThrow();
    const stale = token();
    store.grant("invite", stale, 14, a);
    expect(() => store.enroll("invite", stale, guest, 300014)).toThrow();
    store.close();
  });
  it("liga el desafío al navegador, lo consume solo una vez y exige vigencia", async () => {
    const store = new SQLiteStore(":memory:"),
      { identity } = await generateKeys();
    const setup = token();
    store.grant("setup", setup, 1);
    store.enroll("setup", setup, { identity, name: "A" }, 2);
    const pre = token(),
      c = {
        v: 1,
        space: store.space,
        device: identity.id,
        nonce: token(),
        until: 60,
        purpose: "device.authenticate",
        audience: "https://localhost",
      } as const;
    store.issue(pre, c, 3);
    expect(() => store.login(token(), c, token(), 4)).toThrow();
    expect(() => store.login(pre, { ...c, audience: "https://wrong" }, token(), 4)).toThrow();
    expect(() => store.login(pre, c, token(), 60)).toThrow();
    store.login(pre, c, token(), 5);
    expect(() => store.login(pre, c, token(), 6)).toThrow();
    store.close();
  });
  it("recuperación con diez activos conserva clips y reemplaza solo al propietario", async () => {
    const store = new SQLiteStore(":memory:"),
      keys = await generateKeys(),
      setup = token();
    store.grant("setup", setup, 1);
    store.enroll("setup", setup, { identity: keys.identity, name: "A" }, 2);
    const a = await login(store, keys.identity, 3);
    for (let i = 0; i < 9; i++) {
      const { identity } = await generateKeys(),
        code = token();
      store.grant("invite", code, 4, a);
      store.enroll("invite", code, { identity, name: `B${i}` }, 5);
      store.decide(a, identity.id, true, 6);
    }
    const devices = store.directory(a, 7).devices;
    store.commitOperation(a, await put(store.space, keys, { membership: 10 }, devices), 8);
    const next = await generateKeys(),
      code = token();
    store.grant("recover", code, 9);
    store.enroll("recover", code, { identity: next.identity, name: "C" }, 10);
    const c = await login(store, next.identity, 11);
    const info = store.directory(c, 12);
    expect(info.devices.filter((d) => !d.revoked)).toHaveLength(10);
    expect(info.devices.filter((d) => d.revoked).map((d) => d.id)).toEqual([a.device]);
    expect(info.devices.find((d) => d.id === c.device)?.missing).toBe(1);
    expect(store.readSnapshot(await login(store, devices[1], 12), 13).items).toHaveLength(1);
    expect(() => store.directory(a, 14)).toThrow();
    store.close();
  });
});
