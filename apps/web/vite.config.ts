import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
export default defineConfig({
  plugins: [
    react(),
    tailwind(),
    {
      name: "local-shell",
      apply: "build",
      closeBundle() {
        const files = readdirSync("dist", { recursive: true, withFileTypes: true })
          .filter((f) => f.isFile() && f.name !== "sw.js")
          .map((f) => `${f.parentPath}/${f.name}`.replaceAll("\\", "/").replace(/^.*dist\//, "/"));
        const worker = readFileSync("worker.js", "utf8");
        const hash = createHash("sha256").update(worker);
        for (const path of files) hash.update(path).update(readFileSync(`dist${path}`));
        writeFileSync(
          "dist/sw.js",
          worker
            .replace("__VERSION__", hash.digest("hex").slice(0, 16))
            .replace("__FILES__", JSON.stringify(files)),
        );
      },
    },
  ],
});
