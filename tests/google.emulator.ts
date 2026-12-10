import { GoogleAuthProvider, signInWithCredential } from "firebase/auth";
import { emulator } from "../apps/web/src/cloudConfig";
import { auth } from "../apps/web/src/firebase";
// Only bundled in the isolated emulator build. No network requests to Google.
export function googleLogin() {
  const sub = sessionStorage.getItem("test-google-id");
  if (!emulator || !auth.emulatorConfig || !sub) throw Error();
  const token = JSON.stringify({ sub, email: `${sub}@example.test`, email_verified: true });
  const credential = GoogleAuthProvider.credential(token);
  return signInWithCredential(auth, credential);
}
