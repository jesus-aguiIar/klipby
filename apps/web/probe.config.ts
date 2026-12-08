import { defineConfig } from "vite";
export default defineConfig({
  build: { emptyOutDir: false, lib: { entry: "probe.ts", formats: ["es"], fileName: () => "probe.js" } },
});
