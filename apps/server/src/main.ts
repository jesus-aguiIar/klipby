import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import { pagePaths } from "../../web/routes.ts";

// Local preview only. Netlify serves the same files and headers directly.
const dist = fileURLToPath(new URL("../../web/dist/", import.meta.url));
const host = "127.0.0.1";
const port = 43173;
const origin = `http://${host}:${port}`;
const headers = Object.fromEntries(
  readFileSync(`${dist}_headers`, "utf8")
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => {
      const i = line.indexOf(":");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
);
const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  if (req.headers.host !== `${host}:${port}` || (req.headers.origin && req.headers.origin !== origin)) {
    res.sendStatus(403);
    return;
  }
  res.set(headers);
  next();
});
app.use(express.static(dist));
app.get(Object.values(pagePaths), (_req, res) => res.sendFile(`${dist}index.html`));
const server = app.listen(port, host, () => console.log("Klipby", origin));
for (const event of ["SIGINT", "SIGTERM"])
  process.once(event, () => {
    server.close();
    server.closeAllConnections();
  });
