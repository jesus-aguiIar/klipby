import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { pagePaths } from "./routes.ts";
export default defineConfig(({ mode }) => {
  const demo = mode === "emulator";
  const env = loadEnv(mode, "../..", "VITE_FIREBASE_");
  const [project, key, appId] = demo
    ? ["demo-klipby", "demo-key", "1:123456:web:abcdef"]
    : ["PROJECT_ID", "API_KEY", "APP_ID"].map((k) =>
        mode === "offline" ? "" : (env[`VITE_FIREBASE_${k}`] ?? "").trim(),
      );
  if (
    mode !== "offline" &&
    (!/^[a-z][a-z0-9-]{4,29}$/.test(project) || !key || !/^1:[0-9]+:web:[a-zA-Z0-9]+$/.test(appId))
  )
    throw Error("Revisa las tres variables VITE_FIREBASE de Klipby");
  let headers = readFileSync("headers.template", "utf8");
  if (project) {
    const domain = `https://${project}.firebaseapp.com`;
    const connect = demo
      ? "http://127.0.0.1:19099 http://127.0.0.1:18080"
      : "https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com " +
        domain;
    headers = headers
      .replace("connect-src 'self'", `connect-src 'self' ${connect}`)
      .replace("frame-src 'none'", `frame-src ${demo ? "http://127.0.0.1:19099" : domain}`)
      .replace("Opener-Policy: same-origin", "Opener-Policy: same-origin-allow-popups");
    if (!demo)
      headers = headers.replace("script-src 'self'", "script-src 'self' https://apis.google.com");
  }
  let outDir = ["static", "emulator", "offline"].includes(mode) ? `${mode}/dist` : "dist";
  return {
    resolve: {
      alias: demo
        ? [{ find: /^\.\/google$/, replacement: resolve("../../tests/google.emulator.ts") }]
        : [],
    },
    define: {
      "import.meta.env.VITE_FIREBASE_PROJECT_ID": JSON.stringify(project),
      "import.meta.env.VITE_FIREBASE_API_KEY": JSON.stringify(key),
      "import.meta.env.VITE_FIREBASE_APP_ID": JSON.stringify(appId),
    },
    build: { outDir },
    plugins: [
      react(),
      tailwind(),
      {
        name: "local-shell",
        apply: "build",
        configResolved(config) {
          outDir = config.build.outDir;
        },
        closeBundle() {
          const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
            .filter(
              (f) =>
                f.isFile() && f.name !== "sw.js" && f.name !== "_headers" && f.name !== "_redirects",
            )
            .map((f) => `/${relative(outDir, join(f.parentPath, f.name)).replaceAll("\\", "/")}`);
          writeFileSync(join(outDir, "_headers"), headers);
          const paths = Object.values(pagePaths);
          writeFileSync(
            join(outDir, "_redirects"),
            paths.map((path) => `${path} /index.html 200\n`).join(""),
          );
          const worker = readFileSync("worker.js", "utf8").replace(
            "__PAGE_PATHS__",
            JSON.stringify(paths),
          );
          const hash = createHash("sha256").update(worker);
          for (const path of files) hash.update(path).update(readFileSync(`${outDir}${path}`));
          writeFileSync(
            join(outDir, "sw.js"),
            worker
              .replace("__VERSION__", hash.digest("hex").slice(0, 16))
              .replace("__FILES__", JSON.stringify(files)),
          );
        },
      },
    ],
  };
});
