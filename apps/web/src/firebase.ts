import { initializeApp } from "firebase/app";
import {
  browserLocalPersistence,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  initializeAuth,
} from "firebase/auth";
import {
  connectFirestoreEmulator,
  initializeFirestore,
  memoryLocalCache,
  setLogLevel,
} from "firebase/firestore";
import { apiKey, appId, configured, emulator, project } from "./cloudConfig";

if (!configured || (emulator && !["localhost", "127.0.0.1"].includes(location.hostname))) throw Error();
const app = initializeApp({
  apiKey,
  appId,
  projectId: project,
  authDomain: `${project}.firebaseapp.com`,
});
export const auth = initializeAuth(app, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence],
});
setLogLevel("silent");
export const store = initializeFirestore(app, { localCache: memoryLocalCache() });
if (emulator) {
  connectAuthEmulator(auth, "http://127.0.0.1:19099", { disableWarnings: true });
  connectFirestoreEmulator(store, "127.0.0.1", 18080);
}
