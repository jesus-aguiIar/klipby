import { initializeApp } from "firebase/app";
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  initializeAuth,
} from "firebase/auth";
import { apiKey, appId, configured, emulator, project } from "./cloudConfig";
import { uid } from "./cloudCrypto";

if (!configured || (emulator && !["localhost", "127.0.0.1"].includes(location.hostname))) throw Error();
const app = initializeApp({
  apiKey,
  appId,
  projectId: project,
  authDomain: `${project}.firebaseapp.com`,
});
export const auth = initializeAuth(app, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence],
  // Safari needs the auth iframe ready before the tap that opens Google's window.
  popupRedirectResolver: !emulator && navigator.onLine ? browserPopupRedirectResolver : undefined,
});
if (emulator) connectAuthEmulator(auth, "http://127.0.0.1:19099", { disableWarnings: true });

export const databaseName = (owner: string) => ["klipby", project, uid.parse(owner)].join("-");
