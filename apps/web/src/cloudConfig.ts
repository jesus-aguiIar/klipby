export const project = import.meta.env.VITE_FIREBASE_PROJECT_ID ?? "";
export const apiKey = import.meta.env.VITE_FIREBASE_API_KEY ?? "";
export const appId = import.meta.env.VITE_FIREBASE_APP_ID ?? "";
export const configured = !!(project && apiKey && appId);
export const emulator = import.meta.env.MODE === "emulator" && project === "demo-klipby";
