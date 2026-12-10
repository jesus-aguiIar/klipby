import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Express } from "express";

// Serve the same direct-entry rewrites shipped in the Netlify build.
export function servePageRoutes(app: Express, dist: string) {
  const rules = readFileSync(resolve(dist, "_redirects"), "utf8").trim().split("\n");
  for (const rule of rules) {
    const [path, target, status] = rule.split(/\s+/);
    if (target !== "/index.html" || status !== "200") throw Error("Unexpected page rewrite");
    app.get(path, (_req, res) => res.sendFile(resolve(dist, "index.html")));
  }
}
