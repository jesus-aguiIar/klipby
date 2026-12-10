import { readFileSync } from "node:fs";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { it } from "vitest";
import { encrypt, randomKey } from "../apps/web/src/cloudCrypto";

it.skipIf(process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:18080")(
  "solo Google accede a su cuenta y la rotación bloquea escrituras antiguas",
  async () => {
    const env = await initializeTestEnvironment({
      projectId: "demo-klipby",
      firestore: { host: "127.0.0.1", port: 18080, rules: readFileSync("firestore.rules", "utf8") },
    });
    const id = crypto.randomUUID(),
      path = `users/${id}`;
    const google = (user: string) =>
      env
        .authenticatedContext(user, {
          firebase: { sign_in_provider: "google.com", identities: { "google.com": [user] } },
        })
        .firestore();
    const db = google(id),
      ref = doc(db, path),
      clip = doc(collection(ref, "clips"), crypto.randomUUID());
    const key = randomKey(),
      box = await encrypt(key, ["test"], "prueba"),
      initial = { mode: "account", key };
    const record = { box, epoch: 0, at: serverTimestamp() };
    try {
      for (const other of [
        env.unauthenticatedContext().firestore(),
        env.authenticatedContext(id).firestore(),
        google("otro"),
      ]) {
        await assertFails(setDoc(doc(other, path), initial));
      }
      await assertSucceeds(setDoc(ref, initial));
      await assertFails(setDoc(clip, { ...record, text: "sin cifrar" }));
      await assertFails(setDoc(clip, { ...record, epoch: 1 }));
      await assertSucceeds(setDoc(clip, record));
      for (const other of [
        env.unauthenticatedContext().firestore(),
        env.authenticatedContext(id).firestore(),
        google("otro"),
      ]) {
        await assertFails(getDoc(doc(other, path)));
        await assertFails(getDoc(doc(other, clip.path)));
        await assertFails(getDocs(collection(other, path, "clips")));
        await assertFails(setDoc(doc(other, clip.path), record));
      }
      const fields = { phrase: box, rescue: box, salt: randomKey() };
      await assertFails(updateDoc(ref, { key: randomKey() }));
      await assertSucceeds(setDoc(ref, { mode: "rotating", key, ...fields }));
      await assertFails(setDoc(clip, record));
      await assertSucceeds(setDoc(clip, { ...record, epoch: 1 }));
      await assertFails(setDoc(ref, { mode: "vault", key, ...fields }));
      await assertSucceeds(setDoc(ref, { mode: "vault", ...fields }));
      await assertFails(setDoc(ref, initial));
      await assertFails(setDoc(clip, record));
      await assertSucceeds(setDoc(clip, { ...record, epoch: 1 }));
    } finally {
      await env.cleanup();
    }
  },
  25000,
);
