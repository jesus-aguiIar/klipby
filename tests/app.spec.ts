import { createHash, X509Certificate } from "node:crypto";
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:https";
import { join, resolve } from "node:path";
import { generateKeys, signChallenge, signRequest } from "@klipby/crypto";
import { challenge, requestNonce } from "@klipby/protocol";
import { test as base, chromium, expect, type Page } from "@playwright/test";
import { api, hash, secret } from "../apps/server/src/api";
import { SQLiteStore } from "../apps/server/src/sqlite/store";
import { fixture } from "./tls";

const test = base.extend<{ host: { origin: string; code: string; dir: string; spki: string } }>({
  page: async ({ host, browserName, browser }, use) => {
    // Pin only the disposable loopback certificate for Chromium's separate worker fetch.
    const isolated =
      browserName === "chromium"
        ? await chromium.launch({ args: [`--ignore-certificate-errors-spki-list=${host.spki}`] })
        : browser;
    const context = await isolated.newContext({ ignoreHTTPSErrors: browserName === "webkit" });
    const page = await context.newPage();
    try {
      await use(page);
    } finally {
      await context.close();
      if (isolated !== browser) await isolated.close();
    }
  },
  host: async ({ baseURL }, use) => {
    if (baseURL) throw Error("Se requiere un origen de prueba aislado");
    const tls = fixture(),
      store = new SQLiteStore(join(tls.dir, "db.sqlite"));
    const server = createServer(tls);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const origin = `https://127.0.0.1:${addr.port}`;
    const dist = join(tls.dir, "dist");
    cpSync(resolve("apps/web/dist"), dist, { recursive: true });
    const { app, shutdown } = api(store, origin, dist);
    server.on("request", app);
    const code = secret();
    store.grant("setup", hash(code), Date.now());
    const spki = createHash("sha256")
      .update(new X509Certificate(tls.cert).publicKey.export({ type: "spki", format: "der" }))
      .digest("base64");
    try {
      await use({ origin, code, dir: tls.dir, spki });
    } finally {
      shutdown();
      server.closeAllConnections();
      server.close();
      store.close();
      rmSync(tls.dir, { recursive: true });
    }
  },
});
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
async function clipAction(page: Page, action: "Editar" | "Eliminar", card = page.getByRole("article")) {
  await card.getByRole("button", { name: "Opciones del clip" }).click();
  const menu = page.getByRole("dialog", { name: "Opciones del clip" });
  await expect(menu).toHaveAttribute("aria-modal", "false");
  await menu.getByRole("button", { name: action }).click();
}
const editor = (p: Page) => p.getByRole("textbox", { name: "Texto del clip" });
async function choose(p: Page, label: string, option: string) {
  const trigger = p.getByRole("combobox", { name: label, exact: true });
  await trigger.click();
  const list = p.getByRole("listbox", { name: label });
  await list.getByRole("option", { name: option, exact: true }).click();
  await expect(trigger).toHaveText(option);
  await expect(list).toBeHidden();
}
async function navigate(p: Page, name: string) {
  await p.getByRole("link", { name: new RegExp(name) }).click();
  await expect(
    p.getByRole("heading", { level: 1, name: name === "Clips" ? "Mis clips" : name, exact: true }),
  ).toBeFocused();
}
async function owner(p: Page, host: { origin: string; code: string }) {
  await p.goto(host.origin);
  await p.getByLabel("Código del servidor").fill(host.code);
  await p.getByLabel("Nombre del dispositivo").fill("Equipo A");
  await button(p, "Continuar").click();
  await expect(editor(p)).toBeEnabled({ timeout: 10000 });
  await expect(p.getByText("Conectado", { exact: true })).toBeVisible();
}
async function save(p: Page, text: string) {
  await editor(p).fill(text);
  await p
    .getByRole("button", { name: /^Guardar/ })
    .first()
    .click();
  await expect(editor(p)).toHaveValue("");
}
async function pair(a: Page, b: Page, origin: string) {
  await navigate(a, "Dispositivos");
  const result = a.waitForResponse((r) => r.url().endsWith("/invite"));
  await button(a, "Generar enlace local").click();
  await expect(button(a, "Copiar enlace")).toBeVisible();
  await expect(a.locator(".qr")).toHaveCount(0);
  const invite = (await (await result).json()).secret;
  await b.goto(`${origin}/#join=${invite}`);
  await expect(b).toHaveURL(`${origin}/`);
  await b.getByLabel("Nombre del dispositivo").fill("Móvil B");
  await button(b, "Solicitar vinculación").click();
  await expect(b.getByText("Confirma tu dispositivo")).toBeVisible();
  await expect(button(a, "Aprobar")).toBeVisible();
  await expect(a.locator("code").first()).toHaveText((await b.locator("code").textContent()) ?? "");
  await button(a, "Aprobar").click();
  await expect(editor(b)).toBeEnabled({ timeout: 12000 });
  await navigate(a, "Clips");
  return invite;
}
test("dos instalaciones, historial, copia, cierre, cambio concurrente y revocación", async ({
  page: a,
  host,
  browserName,
}) => {
  const browser = a.context().browser();
  if (!browser) throw Error();
  const b = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  await owner(a, host);
  await save(a, "primero");
  await expect(button(a, "Guardado en el servidor")).toBeVisible();
  const invite = await pair(a, b, host.origin);
  await expect(b.getByText("primero", { exact: true })).toBeVisible({ timeout: 12000 });
  const marker = "CENTINELA <script>alert(1)</script> javascript:alert(0) 💜";
  const start = Date.now();
  await save(a, marker);
  await expect(b.getByText(marker, { exact: true })).toBeVisible();
  console.log("Propagación local (ms)", Date.now() - start);
  expect(await b.locator("article script,article a").count()).toBe(0);
  if (browserName === "chromium")
    await b.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await b.getByRole("article").filter({ hasText: marker }).getByText("Copiar", { exact: true }).click();
  await expect(b.getByText("Copiado", { exact: true })).toBeVisible();
  if (browserName === "chromium")
    expect(await b.evaluate(() => navigator.clipboard.readText())).toBe(marker);
  const context = b.context();
  await b.goto("about:blank");
  await save(a, "mientras dormías");
  await b.goto(host.origin);
  await expect(b.getByText("mientras dormías", { exact: true })).toHaveCount(1);
  await b.reload();
  await expect(b.getByText("mientras dormías", { exact: true })).toHaveCount(1);
  await context.setOffline(true);
  const card = (p: Page) => p.getByRole("article").filter({ hasText: "primero" });
  await clipAction(b, "Editar", card(b));
  await expect(editor(b)).toHaveValue("primero");
  await save(b, "mi edición B");
  await clipAction(a, "Editar", card(a));
  await expect(editor(a)).toHaveValue("primero");
  await save(a, "mi edición A");
  await expect(a.getByText("mi edición A")).toBeVisible();
  await context.setOffline(false);
  await button(b, "Sincronizar ahora").click();
  await expect(b.getByText("Conflicto de versiones")).toBeVisible({ timeout: 10000 });
  await button(b, "Guardar como nuevo").click();
  await expect(a.getByText("mi edición B")).toBeVisible();
  await expect(a.getByText("mi edición A")).toBeVisible();
  for (const file of readdirSync(host.dir).filter((f) => f.startsWith("db."))) {
    const bytes = readFileSync(join(host.dir, file));
    for (const secret of [marker, host.code, invite]) expect(bytes.includes(secret)).toBe(false);
  }
  await navigate(a, "Dispositivos");
  const device = a.locator("section").filter({ hasText: "Móvil B" });
  await device.locator("summary").click();
  await device.getByText("Revocar acceso").click();
  await a
    .getByRole("dialog", { name: "Revocar acceso de Móvil B" })
    .getByRole("button", { name: "Revocar acceso" })
    .click();
  await expect(b.getByText("Dispositivo revocado")).toBeVisible({ timeout: 10000 });
  await context.close();
});
test("sin host, shell, borrador, cola cifrada y reanudación", async ({ page, host }) => {
  await owner(page, host);
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
  });
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.reload();
  await expect(editor(page)).toBeEnabled();
  await page.context().setOffline(true);
  await save(page, "texto sin red");
  await expect(page.getByText(/Pendiente de enviar/)).toBeVisible();
  await editor(page).fill("borrador sin red");
  await expect(page.getByText(/Borrador guardado/)).toBeVisible();
  await page.reload();
  await expect(editor(page)).toHaveValue("borrador sin red");
  await expect(page.getByText("texto sin red")).toBeVisible();
  const data = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("klipby");
      r.onsuccess = () => resolve(r.result);
    });
    const values = await Promise.all(
      [...db.objectStoreNames].map(
        (s) =>
          new Promise((resolve) => {
            const r = db.transaction(s).objectStore(s).getAll();
            r.onsuccess = () => resolve(r.result);
          }),
      ),
    );
    const urls = (
      await Promise.all(
        (await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url)),
      )
    ).flat();
    return JSON.stringify([values, urls, localStorage, sessionStorage, location.href]);
  });
  expect(data).not.toContain("sin red");
  expect(data).not.toContain("/api/");
  await page.context().setOffline(false);
  await button(page, "Sincronizar ahora").click();
  await expect(button(page, "Guardado en el servidor")).toBeVisible({ timeout: 12000 });
  await expect(page.getByRole("article")).toHaveCount(1);
});
test("anchos, temas, teclado, fallos de permiso y cuota", async ({ page, host }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await owner(page, host);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(Error()), readText: () => Promise.reject(Error()) },
    });
  });
  await button(page, "Pegar").click();
  await expect(editor(page)).toBeFocused();
  const long = `https://example.org/${"x".repeat(1600)}`;
  await editor(page).fill(long);
  await editor(page).press("Control+Enter");
  await expect(button(page, "Guardado en el servidor")).toBeVisible();
  await button(page, "Copiar").click();
  await expect(page.getByText(/Selecciona el texto/)).toBeVisible();
  await expect(page.locator(":modal")).toHaveCount(0);
  await button(page, "Cerrar").click();
  await expect(page.getByText(/Selecciona el texto/)).toHaveCount(0);
  await button(page, "Ver completo").click();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 720 });
    for (const name of ["Ajustes", "Dispositivos", "Ayuda", "Clips"]) {
      await navigate(page, name);
      if (name === "Ajustes")
        await page.getByRole("radio", { name: width === 390 ? "Oscuro" : "Claro" }).check();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("quota", "QuotaExceededError");
    };
  });
  await editor(page).fill("texto conservado");
  await editor(page).press("Control+Enter");
  await expect(editor(page)).toHaveValue("texto conservado");
  await expect(page.getByText(/Se agotó el espacio/).first()).toBeVisible();
});
test("rechaza origen, host, CSRF, enumeración y exceso de tamaño", async ({ host, request: client }) => {
  const headers = { Origin: host.origin, "X-Klipby": "1" };
  const send = (action: string, h: Record<string, string>, data: object = {}) =>
    client.post(`${host.origin}/api/v1/${action}`, { headers: h, data });
  expect((await send("directory", headers)).status()).toBe(401);
  expect((await send("read", headers)).status()).toBe(401);
  expect((await send("status", { ...headers, Origin: "https://hostil.example" })).status()).toBe(403);
  expect((await send("status", { Origin: host.origin })).status()).toBe(403);
  expect((await send("join", headers, { text: "a".repeat(13000) })).status()).toBe(413);
  const code = await new Promise<number | undefined>((resolve, reject) => {
    const r = request(
      host.origin,
      { headers: { Host: "hostil.example" }, rejectUnauthorized: false },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    );
    r.on("error", reject);
    r.end();
  });
  expect(code).toBe(403);
});

test("actualización conserva edición y cola, y dos pestañas convergen", async ({ page, host }) => {
  await owner(page, host);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = (resource, options) =>
      String(resource).endsWith("/commit") ? Promise.reject(new TypeError()) : real(resource, options);
  });
  await save(page, "cola al actualizar");
  await editor(page).fill("borrador al actualizar");
  await expect(page.getByText(/Borrador guardado/)).toBeVisible();
  const workerPath = join(host.dir, "dist", "sw.js");
  writeFileSync(
    workerPath,
    readFileSync(workerPath, "utf8").replace(/klipby-[a-f0-9]{16}/, "klipby-next"),
  );
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    await reg.update();
  });
  await expect(page.getByText(/Hay una actualización/)).toBeVisible();
  expect(await editor(page).inputValue()).toBe("borrador al actualizar");
  const context = page.context();
  await page.close();
  const next = await context.newPage();
  await next.goto(host.origin, { timeout: 10000 });
  await expect.poll(() => next.evaluate(() => caches.keys())).toEqual(["klipby-next"]);
  await expect(editor(next)).toHaveValue("borrador al actualizar");
  await expect(button(next, "Guardado en el servidor")).toBeVisible();
  const second = await next.context().newPage();
  await second.goto(host.origin);
  await expect(second.getByText("cola al actualizar")).toHaveCount(1);
  await button(next, "Guardar").click();
  await expect(second.getByRole("article")).toHaveCount(2);
  await expect(second.getByRole("article").filter({ hasText: "borrador al actualizar" })).toHaveCount(1);
  await navigate(next, "Dispositivos");
  await expect(next.getByRole("heading", { name: "Equipo A", exact: true })).toHaveCount(1);
});
test("respuesta perdida conserva los bytes del intento y no duplica", async ({ page, host }) => {
  await owner(page, host);
  const attempts: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/commit")) attempts.push(r.postData() ?? "");
  });
  await page.evaluate(() => {
    const real = window.fetch;
    let lost = false;
    window.fetch = async (resource, options) => {
      const result = await real(resource, options);
      if (!lost && String(resource).endsWith("/commit") && result.ok) {
        lost = true;
        await result.arrayBuffer();
        throw new TypeError("simulated response loss");
      }
      return result;
    };
  });
  await save(page, "una sola copia");
  await expect.poll(() => attempts.length, { timeout: 10000 }).toBeGreaterThanOrEqual(2);
  expect(attempts[1] === attempts[0]).toBe(true);
  await expect(button(page, "Guardado en el servidor")).toHaveCount(1);
  await expect(page.getByRole("article")).toHaveCount(1);
});
test("el vencimiento offline y un cursor retirado conservan solo pendientes vigentes", async ({
  page,
  host,
}) => {
  await owner(page, host);
  await save(page, "en servidor");
  await expect(button(page, "Guardado en el servidor")).toBeVisible();
  await page.context().setOffline(true);
  await page.clock.setFixedTime(new Date(Date.now() - 360000));
  await choose(page, "Duración", "5 minutos");
  await save(page, "retirado sin red");
  await page.clock.setFixedTime(new Date());
  await save(page, "vigente sin red");
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("klipby");
      r.onsuccess = () => resolve(r.result);
    });
    const tx = db.transaction("state", "readwrite");
    const store = tx.objectStore("state");
    const req = store.get("cursor");
    req.onsuccess = () => {
      const position = JSON.parse(atob(req.result.replaceAll("-", "+").replaceAll("_", "/")));
      position.generation = crypto.randomUUID();
      store.put(btoa(JSON.stringify(position)), "cursor");
    };
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
    });
    db.close();
  });
  await page.context().setOffline(false);
  await button(page, "Sincronizar ahora").click();
  await expect(page.getByText(/se retiró de la cola/)).toBeVisible({ timeout: 10000 });
  await expect(button(page, "Guardado en el servidor")).toHaveCount(2);
  await expect(page.getByText("retirado sin red")).toHaveCount(0);
  await expect(page.getByText("vigente sin red")).toHaveCount(1);
});
test("límite de fuerza bruta y código del administrador", async ({ host, request }) => {
  const send = () =>
    request.post(`${host.origin}/api/v1/setup`, {
      headers: { Origin: host.origin, "X-Klipby": "1" },
      data: { secret: "intento inválido" },
    });
  for (let i = 0; i < 12; i++) expect((await send()).status()).toBe(400);
  expect((await send()).status()).toBe(429);
});

test("favorito, búsqueda, edición, salida explícita y vaciado en una red aislada", async ({
  page,
  host,
}) => {
  const remote: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).origin !== host.origin) remote.push(req.url());
  });
  await owner(page, host);
  await navigate(page, "Ajustes");
  await choose(page, "Duración de los nuevos clips", "1 hora");
  await navigate(page, "Clips");
  await expect(page.getByRole("combobox", { name: "Duración", exact: true })).toHaveText("1 hora");
  await save(page, "hola ágil");
  await expect(button(page, "Marcar favorito")).toBeVisible();
  const expiry = await page.getByText(/^Vence /).textContent();
  await button(page, "Marcar favorito").click();
  await expect(button(page, "Quitar de favoritos")).toBeVisible();
  await clipAction(page, "Editar");
  await expect(editor(page)).toHaveValue("hola ágil");
  await save(page, "revisión 🟢");
  await expect(button(page, "Quitar de favoritos")).toBeVisible();
  await expect(page.getByText(/^Vence /)).toHaveText(expiry ?? "");
  await page.getByRole("searchbox").fill("búsqueda de prueba");
  await expect(page.getByText("No hay coincidencias")).toBeVisible();
  await page.getByRole("searchbox").fill("");
  await navigate(page, "Ajustes");
  await button(page, "Cerrar sesión").click();
  await expect(page.getByText("Sesión cerrada")).toBeVisible();
  await page.reload();
  await button(page, "Iniciar sesión").click();
  await expect(page.getByText("revisión 🟢")).toBeVisible();
  await button(page, "Seleccionar").click();
  await button(page, "Vaciar historial").click();
  await page.getByLabel("Conservar favoritos").uncheck();
  await button(page, "Eliminar 1 clip").click();
  await expect(page.getByText("Aún no hay clips")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Conectado", { exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
  expect(remote).toHaveLength(0);
});

test("menú inferior móvil, ayuda local y cabecera en escritorio", async ({ page, host }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await owner(page, host);
  const nav = page.getByRole("navigation", { name: "Principal" });
  const links = nav.getByRole("link");
  for (const width of [320, 390, 768, 820]) {
    await page.setViewportSize({ width, height: 640 });
    await expect(links).toHaveText(["Clips", "Dispositivos", "Ajustes"]);
    await expect(nav).toHaveCSS("position", "fixed");
    await expect(nav.locator("a:visible svg:visible")).toHaveCount(3);
    await navigate(page, "Ajustes");
    await expect(nav.locator('[aria-current="page"]')).toHaveText("Ajustes");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const bounds = await nav.evaluate((el) => ({
      bottom: el.getBoundingClientRect().bottom,
      clear:
        (document.querySelector(".privacy-caption")?.getBoundingClientRect().bottom ?? Infinity) <=
        el.getBoundingClientRect().top + 1,
    }));
    expect(bounds.bottom).toBeCloseTo(640, 0);
    expect(bounds.clear).toBe(true);
    await navigate(page, "Ayuda");
    await expect(page.getByRole("heading", { name: "Vincular otro dispositivo" })).toBeVisible();
    await expect(page.getByText("Generar enlace local", { exact: true })).toBeVisible();
    await expect(page.getByText(/Vincular un iPhone|cámara del iPhone/)).toHaveCount(0);
    await navigate(page, "Clips");
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(links).toHaveText(["Clips", "Dispositivos", "Ajustes", "Ayuda"]);
  await expect(nav).toHaveCSS("position", "static");
  await expect(page.locator(".mobile-help")).toBeHidden();
  expect(await nav.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThan(90);
});

test("tema persistente, foco suave y navegación con teclado", async ({ page, host, browserName }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(host.origin);
  await button(page, "Activar modo oscuro").click();
  await owner(page, host);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await navigate(page, "Ajustes");
  await expect(page.locator("h1")).toHaveCSS("outline-style", "none");
  await expect(page.locator("aside")).toHaveCount(0);
  await expect(page.locator(".topbar nav")).toBeVisible();
  const compact = page.getByRole("switch", { name: "Historial compacto" });
  await compact.check();
  expect(await compact.evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(40);
  await page.getByRole("radio", { name: "Sistema" }).check();
  await expect(button(page, "Activar modo oscuro")).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(button(page, "Activar modo claro")).toBeVisible();
  await page.reload();
  await expect(compact).toBeChecked();
  await navigate(page, "Clips");
  await page.keyboard.press("n");
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toHaveCSS("outline-style", "none");
  await expect(page.locator(".composer")).not.toHaveCSS("box-shadow", "none");
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(page.getByRole("combobox", { name: "Duración" })).toBeFocused();
  await navigate(page, "Ayuda");
  await expect(page.locator(".help summary").first()).toBeVisible();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  const firstQuestion = page.locator(".help summary").first();
  await expect(firstQuestion).toBeFocused();
  await expect(firstQuestion).toHaveCSS("outline-width", "2px");
  await navigate(page, "Clips");
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox")).toBeFocused();
  await page.keyboard.type("n/");
  await expect(page.getByRole("searchbox")).toHaveValue("n/");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("searchbox")).toHaveValue("");
});
test("combina filtros, copia en orden y protege favoritos al borrar", async ({ page, host }) => {
  await owner(page, host);
  await button(page, "Favorito al guardar").click();
  await page.context().setOffline(true);
  await save(page, "Canción de otoño");
  await save(page, "https://example.org/azul");
  await save(page, "Texto sin enlace");
  await page.context().setOffline(false);
  await button(page, "Sincronizar ahora").click();
  const articles = page.getByRole("article");
  await expect(button(page, "Guardado en el servidor")).toHaveCount(3);
  await page.getByRole("searchbox").fill("cancion");
  await expect(articles).toHaveCount(1);
  await expect(articles.first()).toContainText("Canción de otoño");
  await button(page, "Limpiar búsqueda").click();
  await button(page, "Filtros").click();
  await button(page, "Solo enlaces").click();
  await expect(articles).toHaveCount(1);
  await expect(articles.first()).toContainText("https://example.org/azul");
  await button(page, "Restablecer").click();
  await choose(page, "Ordenar clips", "Más antiguos");
  await button(page, "Listo").click();
  await expect(articles.first()).toContainText("Canción de otoño");
  await button(page, "Seleccionar").click();
  await page.getByLabel("Seleccionar visibles").check();
  await articles.last().getByRole("checkbox").uncheck();
  await page.evaluate(() => {
    let buffer = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          buffer = text;
        },
        readText: async () => buffer,
      },
    });
  });
  await button(page, "Copiar selección").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("Canción de otoño\nhttps://example.org/azul");
  await button(page, "Eliminar selección").click();
  await page.keyboard.press("Escape");
  await expect(articles).toHaveCount(3);
  await button(page, "Eliminar selección").click();
  await page.getByLabel("Conservar favoritos").check();
  await button(page, "Eliminar 1 clip").click();
  await expect(articles).toHaveCount(2);
  await expect(page.getByText("https://example.org/azul")).toHaveCount(0);
  await button(page, "Seleccionar").click();
  await button(page, "Vaciar historial").click();
  await expect(page.getByLabel("Conservar favoritos")).toBeChecked();
  await button(page, "Eliminar 1 clip").click();
  await expect(articles).toHaveCount(1);
  await expect(articles.first()).toContainText("Canción de otoño");
  await clipAction(page, "Eliminar");
  await expect(page.getByRole("dialog", { name: "Eliminar clip" })).toBeVisible();
  await expect(page.locator(":modal")).toHaveCount(0);
  await button(page, "Eliminar 1 clip").click();
  await expect(page.getByText("Aún no hay clips")).toBeVisible();
});

test("historial legible con nombres largos y espacio reducido para el teclado", async ({
  page,
  host,
}) => {
  await owner(page, host);
  await navigate(page, "Ajustes");
  const name = `Equipo${"x".repeat(42)}`;
  await page.getByLabel("Nombre del dispositivo").fill(name);
  await button(page, "Renombrar").click();
  await expect(page.locator(".account")).toContainText(name);
  await navigate(page, "Clips");
  await save(page, "Primera nota");
  await save(page, "https://example.org/guia");
  await save(page, "Nota de dos líneas\nRevisar la propuesta");
  await expect(button(page, "Guardado en el servidor")).toHaveCount(3);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.evaluate(() => document.fonts.ready);
  await expect(button(page, "Copiar").last()).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(page.locator(".source").first()).toContainText(name);
  await expect(button(page, "Vaciar historial")).toHaveCount(0);
  await button(page, "Seleccionar").click();
  await page.getByLabel("Seleccionar visibles").check();
  await expect(button(page, "Copiar selección")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await button(page, "Cancelar").click();
  await editor(page).fill("borrador\n".repeat(15));
  await page.setViewportSize({ width: 320, height: 305 });
  await expect(button(page, "Guardar")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("nav")).toBeHidden();
  await expect(editor(page)).toBeFocused();
});

test("selector propio, teclas, cierre y confirmación de borrador", async ({ page, host }) => {
  await page.setViewportSize({ width: 320, height: 600 });
  await owner(page, host);
  await expect(page.locator("select")).toHaveCount(0);
  const trigger = page.getByRole("combobox", { name: "Duración", exact: true });
  const list = page.getByRole("listbox", { name: "Duración" });
  await trigger.focus();
  await trigger.press("Enter");
  await expect(list).toBeInViewport({ ratio: 1 });
  await expect(list.getByRole("option", { selected: true })).toHaveText("24 horas");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveText("Sin caducidad");
  await expect(trigger).toBeFocused();
  await trigger.press("Space");
  await expect(list).toBeVisible();
  await page.keyboard.press("Home");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(trigger).toHaveText("Sin caducidad");
  await trigger.click();
  await editor(page).click();
  await expect(list).toBeHidden();
  await trigger.click();
  await page.keyboard.press("5");
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveText("5 minutos");
  await save(page, "Una nota");
  await expect(button(page, "Opciones del clip")).toBeVisible();
  await editor(page).fill("Sin publicar");
  await clipAction(page, "Editar");
  const prompt = page.getByRole("dialog", { name: "Sustituir borrador" });
  await expect(prompt).toBeVisible();
  await expect(page.locator(":modal")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveValue("Sin publicar");
  await clipAction(page, "Editar");
  await prompt.getByRole("button", { name: "Sustituir borrador" }).click();
  await expect(editor(page)).toHaveValue("Una nota");
  await expect(trigger).toHaveText("Mantener vencimiento");
  await button(page, "Cerrar edición").click();
  await expect(editor(page)).toHaveValue("");
  await button(page, "Filtros").click();
  await choose(page, "Filtrar por dispositivo", "Equipo A");
  await choose(page, "Ordenar clips", "Vencen primero");
  await button(page, "Listo").click();
  await expect(page.getByRole("article")).toHaveCount(1);
});

test("una cookie robada no permite leer, administrar ni reutilizar firmas", async ({
  host,
  request,
}) => {
  const keys = await generateKeys();
  const { origin } = host;
  const send = (action: string, data: unknown = {}, extra: Record<string, string> = {}) =>
    request.post(`${origin}/api/v1/${action}`, {
      headers: { Origin: origin, "X-Klipby": "1", "Content-Type": "application/json", ...extra },
      data: JSON.stringify(data),
    });
  const setup = await send("setup", { secret: host.code, name: "Prueba", identity: keys.identity });
  expect(setup.status()).toBe(200);
  expect(setup.headers()["cross-origin-opener-policy"]).toBe("same-origin");
  expect(setup.headers()["permissions-policy"]).toContain("camera=()");
  expect(setup.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  const login = async () => {
    const c = challenge.parse(await (await send("challenge", { device: keys.identity.id })).json());
    const signature = await signChallenge(c, keys, origin, c.space);
    expect((await send("login", { signature })).status()).toBe(200);
    return c.space;
  };
  const space = await login();
  for (const action of [
    "directory",
    "read",
    "events",
    "invite",
    "decide",
    "rename",
    "revoke",
    "commit",
    "cancel",
    "attach",
    "missing",
    "ack",
    "receipts",
    "rotate",
    "logout",
  ]) {
    expect((await send(action)).status()).toBe(403);
  }
  expect((await request.get(`${origin}/api/v1/events`)).status()).toBe(404);
  const proof = async (action: string, signer = keys) => {
    const { nonce } = requestNonce.parse(await (await send("proof")).json());
    return {
      "X-Klipby-Nonce": nonce,
      "X-Klipby-Proof": await signRequest(signer, space, origin, nonce, action, "{}"),
    };
  };
  expect((await send("invite", {}, await proof("directory"))).status()).toBe(403);
  expect((await send("invite", { changed: true }, await proof("invite"))).status()).toBe(403);
  expect((await send("invite", {}, await proof("invite", await generateKeys()))).status()).toBe(403);
  const old = await proof("invite");
  await login();
  expect((await send("invite", {}, old)).status()).toBe(403);
  const once = await proof("invite");
  const copies = await Promise.all([send("invite", {}, once), send("invite", {}, once)]);
  expect(copies.map((r) => r.status()).sort()).toEqual([200, 403]);
  expect((await send("invite", {}, once)).status()).toBe(403);
});

const pass = "solo pruebas alameda río ventana";
async function setUpVault(p: Page, confirm = "Verificar y activar") {
  await p.getByLabel("Frase de la bóveda", { exact: true }).fill(pass);
  await p.getByLabel("Repetir frase").fill(pass);
  await button(p, "Ver clave de recuperación").click();
  const recovery = (await p.locator(".rescue").textContent()) ?? "";
  await p.getByLabel("Último grupo de 8 caracteres").fill(recovery.slice(-8));
  await button(p, confirm).click();
  return recovery;
}
async function openVault(p: Page, phrase = pass) {
  await p.getByLabel("Frase de la bóveda", { exact: true }).fill(phrase);
  await button(p, "Desbloquear").click();
  await expect(button(p, "Seguridad del dispositivo")).toBeVisible({ timeout: 12000 });
}
async function checkStorage(p: Page, code: string) {
  const result = await p.evaluate(
    async ({ secret, code }) => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const r = indexedDB.open("klipby");
        r.onsuccess = () => resolve(r.result);
      });
      const rows = await Promise.all(
        [...db.objectStoreNames].map(
          (s) =>
            new Promise<unknown[]>((resolve) => {
              const r = db.transaction(s).objectStore(s).getAll();
              r.onsuccess = () => resolve(r.result);
            }),
        ),
      );
      db.close();
      function hasKey(value: unknown): boolean {
        return (
          value instanceof CryptoKey ||
          (!!value && typeof value === "object" && Object.values(value).some(hasKey))
        );
      }
      const serialized = JSON.stringify([rows, localStorage, sessionStorage, location.href]);
      return [
        hasKey(rows),
        [secret, code, "CENTINELA bóveda", "borrador reservado"].some((x) => serialized.includes(x)),
      ];
    },
    { secret: pass, code },
  );
  expect(result).toEqual([false, false]);
}
test("bóveda migra, protege el borrador, bloquea sin red y recupera con otra frase", async ({
  page,
  host,
}) => {
  await owner(page, host);
  await save(page, "CENTINELA bóveda");
  await expect(button(page, "Guardado en el servidor")).toBeVisible();
  await editor(page).fill("borrador reservado");
  await expect(page.getByText("Borrador guardado aquí")).toBeVisible();
  await navigate(page, "Ajustes");
  await button(page, "Activar bóveda").click();
  const code = await setUpVault(page);
  await expect(page.getByRole("heading", { name: "Bóveda bloqueada" })).toBeVisible({ timeout: 12000 });
  await checkStorage(page, code);
  await page.getByLabel("Frase de la bóveda").fill("frase equivocada");
  await button(page, "Desbloquear").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText("CENTINELA bóveda")).toHaveCount(0);
  await page.context().setOffline(true);
  await openVault(page);
  await expect(editor(page)).toHaveValue("borrador reservado");
  await expect(page.getByText("CENTINELA bóveda")).toBeVisible();
  await button(page, "Seguridad del dispositivo").click();
  await expect(page.locator(":modal")).toHaveCount(0);
  await button(page, "Bloquear bóveda").click();
  await expect(page.getByText("CENTINELA bóveda")).toHaveCount(0);
  await page.context().setOffline(false);
  await button(page, "Usar clave de recuperación").click();
  await page.getByLabel("Clave de recuperación", { exact: true }).fill(code);
  const next = "nueva prueba noche lluvia volcán";
  await page.getByLabel("Frase de la bóveda").fill(next);
  await page.getByLabel("Repetir frase").fill(next);
  await button(page, "Guardar frase y abrir").click();
  await expect(editor(page)).toHaveValue("borrador reservado");
  await expect(page.getByText("Conectado", { exact: true })).toBeVisible();
  await page.reload();
  await openVault(page, next);
  await expect(page.getByText("CENTINELA bóveda")).toBeVisible();
  await navigate(page, "Dispositivos");
  await expect(button(page, "Generar enlace local")).toBeVisible();
  await checkStorage(page, code);
});
test("bóveda recupera la confirmación perdida sin duplicar clips", async ({ page, host }) => {
  await owner(page, host);
  await save(page, "CENTINELA bóveda");
  await expect(button(page, "Guardado en el servidor")).toBeVisible();
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const response = await real(input, init);
      if (
        String(input).endsWith("/rotate") &&
        JSON.parse(String(init?.body)).step === "finish" &&
        response.ok
      ) {
        await response.arrayBuffer();
        throw new TypeError("lost");
      }
      return response;
    };
  });
  await navigate(page, "Ajustes");
  await button(page, "Activar bóveda").click();
  const code = await setUpVault(page);
  await expect(page.getByText("Completa la protección")).toBeVisible({ timeout: 10000 });
  await page.getByLabel("Frase de la bóveda").fill(pass);
  await button(page, "Comprobar y continuar").click();
  await expect(page.getByText("Bóveda bloqueada")).toBeVisible();
  await openVault(page);
  await navigate(page, "Clips");
  await expect(page.getByText("CENTINELA bóveda")).toHaveCount(1);
  await checkStorage(page, code);
});
test("alta protegida, clip sensible oculto y bloqueo por inactividad", async ({ page, host }) => {
  await page.goto(host.origin);
  await page.getByLabel("Código del servidor").fill(host.code);
  await page.getByLabel("Nombre del dispositivo").fill("Prueba");
  await button(page, "Proteger con bóveda").click();
  const code = await setUpVault(page, "Proteger y continuar");
  await expect(page.getByText("Bóveda bloqueada")).toBeVisible({ timeout: 10000 });
  await openVault(page);
  await choose(page, "Duración", "Sensible · 5 min");
  await save(page, "CENTINELA bóveda");
  await expect(button(page, "Mostrar 15 s")).toBeVisible();
  await expect(page.getByText("CENTINELA bóveda")).toHaveCount(0);
  await button(page, "Mostrar 15 s").click();
  await expect(page.getByText("CENTINELA bóveda")).toBeVisible();
  await button(page, "Ocultar").click();
  await navigate(page, "Ajustes");
  await choose(page, "Bloquear tras inactividad", "1 minuto");
  await page.clock.setFixedTime(new Date(Date.now() + 65000));
  await expect(page.getByText("Bóveda bloqueada")).toBeVisible();
  await checkStorage(page, code);
});

test("migrar conserva el historial de otro equipo y la edición del autor anterior", async ({
  page,
  host,
}) => {
  const browser = page.context().browser();
  if (!browser) throw Error();
  const b = await browser.newPage({ ignoreHTTPSErrors: true });
  try {
    await owner(page, host);
    await save(page, "primera versión");
    await expect(button(page, "Guardado en el servidor")).toBeVisible();
    await pair(page, b, host.origin);
    await expect(b.getByText("primera versión")).toBeVisible();
    await save(b, "enviado por B");
    await expect(page.getByText("enviado por B")).toBeVisible();
    await navigate(page, "Ajustes");
    await button(page, "Activar bóveda").click();
    await setUpVault(page);
    await expect(page.getByText("Bóveda bloqueada")).toBeVisible({ timeout: 10000 });
    await openVault(page);
    await expect(page.getByText("enviado por B")).toBeVisible();
    await clipAction(page, "Editar", page.getByRole("article").filter({ hasText: "primera versión" }));
    await expect(editor(page)).toHaveValue("primera versión");
    await save(page, "segunda versión");
    await expect(b.getByText("segunda versión")).toBeVisible({ timeout: 10000 });
    await save(b, "después del cambio");
    await expect(page.getByText("después del cambio")).toBeVisible();
    await navigate(page, "Ajustes");
    await button(page, "Cerrar sesión").click();
    await expect(page.getByText("Bóveda bloqueada")).toBeVisible();
    await checkStorage(page, "no-plaintext-code");
    await page.getByLabel("Frase de la bóveda").fill(pass);
    await button(page, "Desbloquear e iniciar sesión").click();
    await expect(page.getByText("después del cambio")).toBeVisible();
  } finally {
    await b.close();
  }
});

test("una segunda pestaña impide rotar y el bloqueo manual alcanza ambas", async ({ page, host }) => {
  await owner(page, host);
  const b = await page.context().newPage();
  await b.goto(host.origin);
  await expect(editor(b)).toBeEnabled();
  await navigate(page, "Ajustes");
  await button(page, "Activar bóveda").click();
  await setUpVault(page);
  await expect(page.getByText(/Cierra las demás pestañas/)).toBeVisible();
  await b.close();
  await button(page, "Verificar y activar").click();
  await expect(page.getByText("Bóveda bloqueada")).toBeVisible({ timeout: 12000 });
  await openVault(page);
  const other = await page.context().newPage();
  await other.goto(host.origin);
  await openVault(other);
  await expect(editor(other)).toBeEnabled();
  await button(page, "Seguridad del dispositivo").click();
  await expect(page.locator(":modal")).toHaveCount(0);
  await button(page, "Bloquear bóveda").click();
  for (const p of [page, other]) {
    await expect(p.getByText("Bóveda bloqueada")).toBeVisible();
    await expect(p.locator("#editor")).toHaveCount(0);
  }
  await other.close();
});
test("si falla la copia cifrada durante la preparación sobreviven la identidad y el borrador", async ({
  page,
  host,
}) => {
  await owner(page, host);
  await save(page, "original sin tocar");
  await expect(button(page, "Guardado en el servidor")).toBeVisible();
  await editor(page).fill("borrador seguro");
  await expect(page.getByText("Borrador guardado aquí")).toBeVisible();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (String(key).startsWith("rotation:")) throw new DOMException("test", "QuotaExceededError");
      return put.call(this, value, key);
    };
  });
  await navigate(page, "Ajustes");
  await button(page, "Activar bóveda").click();
  await setUpVault(page);
  await expect(page.getByText(/Se agotó el espacio/)).toBeVisible();
  await page.goto(host.origin);
  await page.reload();
  await expect(editor(page)).toHaveValue("borrador seguro");
  await expect(page.getByText("original sin tocar")).toBeVisible();
  await expect(page.getByText("Conectado", { exact: true })).toBeVisible();
});

test("Niebla · edición adaptable, selector, borrador y navegación sin modales", async ({
  page,
  host,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await owner(page, host);
  await button(page, "Seguridad del dispositivo").click();
  await expect(page.locator(".security:popover-open")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(":modal")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(button(page, "Seguridad del dispositivo")).toBeFocused();
  await save(page, "Nota de ejemplo");
  await clipAction(page, "Editar");
  const modal = page.locator("dialog:modal");
  await expect(modal).toHaveAccessibleName("Editar clip");
  await expect(editor(page)).toBeFocused();
  await expect
    .poll(() => modal.evaluate((el) => Math.abs(el.getBoundingClientRect().bottom - innerHeight)))
    .toBeLessThan(1);
  await choose(page, "Duración", "7 días");
  await editor(page).fill("Edición sin publicar");
  await page.setViewportSize({ width: 320, height: 310 });
  await expect(button(page, "Guardar")).toBeInViewport({ ratio: 1 });
  await expect.poll(() => modal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await navigate(page, "Ajustes");
  await expect(page.locator(":modal")).toHaveCount(0);
  await navigate(page, "Clips");
  await button(page, "Continuar edición").click();
  await expect(editor(page)).toHaveValue("Edición sin publicar");
  await expect
    .poll(() =>
      modal.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return (
          Math.abs((r.left + r.right) / 2 - innerWidth / 2) +
          Math.abs((r.top + r.bottom) / 2 - innerHeight / 2)
        );
      }),
    )
    .toBeLessThan(2);
  await expect(modal.getByRole("combobox")).toHaveText("7 días");
  await modal.getByRole("combobox").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(modal).toBeVisible();
  await button(page, "Guardar").click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByRole("article")).toContainText("Edición sin publicar");
});
