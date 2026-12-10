import { openBox } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  getDocsFromServer,
  initializeFirestore,
  memoryLocalCache,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  setLogLevel,
  type Unsubscribe,
} from "firebase/firestore";
import { z } from "zod";
import { ApiError } from "./api";
import { emulator, project } from "./cloudConfig";
import {
  type Binding,
  binding,
  decrypt,
  encrypt,
  openKey,
  profile,
  protectKey,
  randomKey,
  uid,
} from "./cloudCrypto";
import { CloudSync } from "./cloudSync";
import type { DirectView } from "./direct";
import { auth, databaseName } from "./firebase";
import { t } from "./i18n";
import type { Installation, Local } from "./local";
import { entry } from "./replica";
import { strong } from "./vault";

setLogLevel("silent");
const store = initializeFirestore(auth.app, { localCache: memoryLocalCache() });
if (emulator) connectFirestoreEmulator(store, "127.0.0.1", 18080);

const root = (owner: string) => doc(store, "users", owner);
const label = z.strictObject({ name: p.name });
const scope = (kind: string, owner: string, id: string) => [
  kind === "clips" ? "clip" : "device",
  project,
  owner,
  id,
];
function accountId(db: Local) {
  const owner = uid.parse(auth.currentUser?.uid);
  if (
    databaseName(owner) !== db.name ||
    !auth.currentUser?.providerData.some((p) => p.providerId === "google.com")
  )
    throw new ApiError("session");
  return owner;
}
export async function protectHistory(
  db: Local,
  pass: string,
  code: string,
  progress: (s: string) => void,
  recover = false,
) {
  const owner = accountId(db),
    ref = root(owner);
  if (!strong(pass)) throw new ApiError("weakBackup");
  const initial = profile.parse((await getDocFromServer(ref)).data());
  if (initial.mode === "account") {
    if (!code || recover) throw new ApiError("session");
    const { key, fields } = await protectKey([project, owner], pass, code);
    const staged = { ...fields, mode: "rotating" as const, key: initial.key };
    if (
      (await openKey([project, owner], staged, pass)).key !== key ||
      (await openKey([project, owner], staged, code, true)).key !== key
    )
      throw Error();
    await runTransaction(store, async (tx) => {
      const current = profile.parse((await tx.get(ref)).data());
      if (current.mode !== "account" || current.key !== initial.key) throw new ApiError("conflict");
      tx.set(ref, staged);
    });
  }
  const current = profile.parse((await getDocFromServer(ref)).data());
  if (current.mode === "account") throw Error();
  let unlocked: Awaited<ReturnType<typeof openKey>>;
  try {
    unlocked = await openKey([project, owner], current, recover ? code : pass, recover);
  } catch {
    throw new ApiError("cloudPassword");
  }
  const { key } = unlocked;
  if (current.mode === "rotating") {
    // Freeze normal writers while each document moves atomically to epoch 1.
    // A retry uses the same wrapped key and verifies already converted records.
    for (const kind of ["clips", "devices"]) {
      const docs = (await getDocsFromServer(collection(ref, kind))).docs;
      let n = 0;
      for (const row of docs) {
        progress(
          t(
            kind === "clips"
              ? "Protegiendo clips · {done} de {total}"
              : "Protegiendo dispositivos · {done} de {total}",
            { done: ++n, total: docs.length },
          ),
        );
        const path = scope(kind, owner, row.id);
        const epoch = row.get("epoch");
        if (epoch !== 0 && epoch !== 1) throw Error();
        const value = await decrypt(epoch === 0 ? current.key : key, path, row.get("box"));
        if (kind === "clips") {
          if (entry.parse(value).item.clipId !== row.id) throw Error();
        } else label.parse(value);
        if (epoch === 1) continue;
        const box = await encrypt(key, path, value);
        if (JSON.stringify(await decrypt(key, path, box)) !== JSON.stringify(value)) throw Error();
        await runTransaction(store, async (tx) => {
          const latest = await tx.get(row.ref);
          if (latest.get("epoch") === 1) return;
          if (latest.get("box") !== row.get("box")) throw new ApiError("conflict");
          tx.set(row.ref, { box, epoch: 1, at: serverTimestamp() });
        });
      }
    }
    await runTransaction(store, async (tx) => {
      const active = profile.parse((await tx.get(ref)).data());
      if (active.mode === "account" || active.phrase !== current.phrase) throw new ApiError("conflict");
      if (active.mode === "rotating")
        tx.set(ref, { mode: "vault", phrase: active.phrase, rescue: active.rescue, salt: active.salt });
    });
  }
  return {
    code: unlocked.code,
    account: JSON.stringify(binding.parse({ v: 1, project, owner, key, epoch: 1 })),
  };
}

export class Cloud {
  private sync?: CloudSync;
  private binding?: Binding;
  private listeners: Unsubscribe[] = [];
  private generation = 0;
  private stopped = false;
  private devicesVersion = 0;
  private db: Local;
  private user: Installation;
  private changed: () => void;
  private update: (v: Partial<DirectView>) => void;
  constructor(
    db: Local,
    user: Installation,
    changed: () => void,
    update: (v: Partial<DirectView>) => void,
  ) {
    this.db = db;
    this.user = user;
    this.changed = changed;
    this.update = update;
  }
  private detach() {
    this.generation++;
    this.sync?.stop();
    this.sync = undefined;
    this.binding = undefined;
    for (const fn of this.listeners) fn();
    this.listeners = [];
  }
  stop() {
    this.stopped = true;
    this.detach();
  }
  push = () => this.sync?.push();
  async rename() {
    const a = this.binding;
    if (!a) return;
    const info = p.directory.parse(await this.db.get("state", "directory"));
    const name = info.devices.find((d) => d.id === info.selfId)?.name;
    const id = this.user.space;
    const box = await encrypt(a.key, scope("devices", a.owner, id), label.parse({ name }));
    if (this.binding === a)
      await setDoc(doc(root(a.owner), "devices", id), { epoch: a.epoch, at: serverTimestamp(), box });
  }
  async start() {
    if (this.stopped) return;
    this.detach();
    const n = this.generation;
    const alive = () => n === this.generation && !this.stopped;
    const fail = () => {
      if (alive())
        this.update({ status: "error", error: t("No se pudo sincronizar. Vuelve a intentarlo.") });
    };
    this.update({ active: true, status: "starting", error: undefined });
    try {
      const owner = accountId(this.db),
        ref = root(owner);
      const stored = await this.db.get("state", "cloud");
      const local =
        stored && this.user.vault
          ? binding.parse(JSON.parse(await openBox(p.envelope.parse(stored), this.user.keys, "local")))
          : undefined;
      if (!alive()) return;
      let creating = false;
      this.listeners.push(
        onSnapshot(
          ref,
          { includeMetadataChanges: true },
          (snap) => {
            if (!alive() || snap.metadata.hasPendingWrites) return;
            if (snap.metadata.fromCache) {
              this.update({ status: "offline" });
              return;
            }
            if (!snap.exists()) {
              if (creating || local || this.user.vault) return fail();
              creating = true;
              void runTransaction(store, async (tx) => {
                if (!(await tx.get(ref)).exists() && alive())
                  tx.set(ref, { mode: "account", key: randomKey() });
              }).catch(fail);
              return;
            }
            const parsed = profile.safeParse(snap.data());
            if (!parsed.success) return fail();
            const config = parsed.data;
            if (config.mode === "rotating" || (config.mode === "vault" && !local)) {
              this.sync?.stop();
              this.sync = undefined;
              this.binding = undefined;
              this.devicesVersion++;
              for (const unsubscribe of this.listeners.splice(1)) unsubscribe();
              if (config.mode === "vault") this.detach();
              this.update({ needsVault: config.mode, status: "local", error: undefined });
              return;
            }
            if (config.mode === "account" && this.user.vault) return fail();
            if (this.sync) return;
            const a =
              config.mode === "account"
                ? binding.parse({ v: 1, project, owner, epoch: 0, key: config.key })
                : local;
            if (
              !a ||
              a.owner !== owner ||
              a.project !== project ||
              a.epoch !== (config.mode === "account" ? 0 : 1)
            )
              return fail();
            this.binding = a;
            this.sync = new CloudSync(this.db, this.user, store, a, this.changed, (status) => {
              if (alive())
                this.update({
                  status,
                  error: status === "error" ? t("No se pudieron sincronizar los clips.") : undefined,
                });
            });
            void this.sync.start().catch(fail);
            this.listeners.push(
              onSnapshot(
                collection(ref, "devices"),
                { includeMetadataChanges: true },
                (devices) => {
                  if (!alive() || devices.metadata.fromCache || devices.metadata.hasPendingWrites)
                    return;
                  const version = ++this.devicesVersion;
                  void Promise.all(
                    devices.docs.map(async (row) => {
                      const data = label.parse(
                        await decrypt(a.key, scope("devices", owner, row.id), row.get("box")),
                      );
                      return { id: row.id, name: data.name, self: row.id === this.user.space };
                    }),
                  )
                    .then((peers) => {
                      if (!alive() || version !== this.devicesVersion) return;
                      this.update({ peers });
                      const self = peers.find((p) => p.self);
                      void this.db
                        .get("state", "directory")
                        .then((value) => {
                          if (!alive() || version !== this.devicesVersion) return;
                          const info = p.directory.parse(value);
                          const local = info.devices.find((d) => d.id === info.selfId);
                          if (local && local.name !== self?.name) return this.rename();
                        })
                        .catch(fail);
                    })
                    .catch(fail);
                },
                fail,
              ),
            );
          },
          fail,
        ),
      );
    } catch {
      fail();
    }
  }
}
