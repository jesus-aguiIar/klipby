import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { fixture } from "./tls";

test("firma y cifrado entre dos perfiles tras recargar por HTTPS", async ({ browser }) => {
  const tls = fixture();
  const cwd = "apps/web";
  const web = createRequire(resolve(cwd, "package.json"));
  const vite = join(dirname(web.resolve("vite/package.json")), "bin/vite.js");
  execFileSync(process.execPath, [vite, "build", "--config", "probe.config.ts", "--outDir", tls.dir], {
    cwd,
    stdio: "pipe",
  });
  const server = createServer(tls, (req, res) => {
    if (req.url === "/probe.js")
      res.writeHead(200, { "Content-Type": "text/javascript" }).end(readFileSync(`${tls.dir}/probe.js`));
    else
      res
        .writeHead(200, { "Content-Type": "text/html" })
        .end('<script type="module" src="/probe.js"></script>');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    const [a, b] = await Promise.all([
      browser.newPage({ ignoreHTTPSErrors: true }),
      browser.newPage({ ignoreHTTPSErrors: true }),
    ]);
    for (const p of [a, b]) {
      await p.goto(`https://127.0.0.1:${address.port}`);
      const id = await p.evaluate(() => window.probe.who());
      await p.reload();
      expect(await p.evaluate(() => window.probe.who())).toEqual(id);
    }
    const to = await b.evaluate(() => window.probe.who());
    const m = await a.evaluate((t) => window.probe.send(t), to);
    await b.reload();
    expect(await b.evaluate((message) => window.probe.read(message), m)).toBe("hola 🚀");
    await a.close();
    await b.close();
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(tls.dir, { recursive: true });
  }
});
