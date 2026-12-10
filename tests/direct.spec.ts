import { once } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import express from "express";
import { servePageRoutes } from "./staticRoutes";

const btn = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const nav = (p: Page, name: string) => p.getByRole("link", { name, exact: true }).click();
const field = (p: Page) => p.getByRole("textbox", { name: "Texto del clip" });
async function save(p: Page, value: string) {
  await field(p).fill(value);
  await p
    .getByRole("button", { name: /^Guardar/ })
    .first()
    .click();
  await expect(field(p)).toHaveValue("");
}

async function serveEmulator() {
  const app = express();
  const headers = readFileSync("apps/web/emulator/dist/_headers", "utf8").trim().split("\n").slice(1);
  app.use((_req, res, next) => {
    for (const h of headers) {
      const i = h.indexOf(":");
      res.set(h.slice(0, i).trim(), h.slice(i + 1).trim());
    }
    next();
  });
  app.use(express.static(resolve("apps/web/emulator/dist")));
  servePageRoutes(app, "apps/web/emulator/dist");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  const url = `http://127.0.0.1:${address.port}`;
  return { server, url };
}

test.skip(process.env.KLIPBY_EMULATOR !== "1", "Requiere los emuladores locales y build:emulator");

async function login(p: Page, url: string, sub: string) {
  await p.goto(url);
  await p.evaluate((value) => sessionStorage.setItem("test-google-id", value), sub);
  await btn(p, "Continuar con Google").click();
}
test("abre rutas directas tras el acceso y conserva la sección en el historial y sin red", async ({
  page,
}) => {
  const { server, url } = await serveEmulator();
  const settings = `${url}/settings`;
  const devices = `${url}/devices`;
  try {
    // The first request has no service worker or session yet.
    await login(page, settings, crypto.randomUUID());
    const heading = (name: string) => page.getByRole("heading", { level: 1, name, exact: true });
    await expect(heading("Ajustes")).toBeVisible();
    await expect(page).toHaveURL(settings);
    await page.getByRole("link", { name: "Gestionar dispositivos" }).click();
    await expect(heading("Dispositivos")).toBeVisible();
    await expect(page).toHaveURL(devices);
    await page.goBack();
    await expect(heading("Ajustes")).toBeVisible();
    await page.goForward();
    await expect(heading("Dispositivos")).toBeVisible();
    await page.reload();
    await expect(heading("Dispositivos")).toBeVisible();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await page.goto(settings);
    await expect(heading("Ajustes")).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(settings);
    await expect(heading("Ajustes")).toBeVisible();
  } finally {
    await page.context().setOffline(false);
    server.closeAllConnections();
    server.close();
  }
});
test("permite elegir el idioma en móvil antes de entrar con Google", async ({ browser }) => {
  const { server, url } = await serveEmulator();
  const page = await browser.newPage({
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    locale: "en-US",
  });
  try {
    await page.goto(url);
    const header = page.getByRole("banner");
    await expect(header.locator(".theme-button + .language-picker")).toBeVisible();
    await header.getByRole("combobox", { name: "Language" }).tap();
    const menu = page.getByRole("listbox");
    await expect(menu).toBeVisible();
    const bounds = await menu.boundingBox();
    expect(bounds).not.toBeNull();
    if (bounds) {
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
    }
    await menu.getByRole("option", { name: "Español" }).tap();
    await expect(btn(page, "Continuar con Google")).toBeVisible();
    await page.reload();
    const picker = header.getByRole("combobox", { name: "Idioma" });
    await expect(picker).toHaveText("ES");
    await page.evaluate(() => sessionStorage.setItem("test-google-id", crypto.randomUUID()));
    await btn(page, "Continuar con Google").tap();
    await expect(field(page)).toBeVisible();
    await expect(picker).toHaveText("ES");
    await expect(page.getByRole("navigation")).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  } finally {
    await page.close();
    server.closeAllConnections();
    server.close();
  }
});
test("el primer acceso permite reintentar si Google tarda, se cierra o se bloquea", async ({ page }) => {
  const { server, url } = await serveEmulator();
  const enter = btn(page, "Continuar con Google");
  const pending = async () => {
    await page.evaluate(() => sessionStorage.setItem("test-google-popup", "pending"));
    await enter.click();
    await expect(btn(page, "Abriendo Google…")).toBeDisabled();
  };
  try {
    await page.goto(url);
    await expect(enter).toBeVisible();
    await page.clock.install();
    await page.evaluate(() => sessionStorage.setItem("test-google-id", crypto.randomUUID()));
    await pending();
    await page.evaluate(() => window.dispatchEvent(new Event("test-google-closed")));
    await expect(page.getByRole("alert")).toContainText("Se cerró la ventana");
    await pending();
    await page.clock.fastForward(10001);
    await expect(page.getByRole("alert")).toContainText("Si Google está abierto");
    await page.evaluate(() => sessionStorage.setItem("test-google-popup", "blocked"));
    await enter.click();
    await expect(page.getByRole("alert")).toContainText("bloqueó la ventana");
    await page.evaluate(() => window.dispatchEvent(new Event("test-google-closed")));
    await expect(page.getByRole("alert")).toContainText("bloqueó la ventana");
    await enter.click();
    await expect(field(page)).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
test("Google sincroniza en ambos sentidos sin recargar y separa cuentas", async ({ page, browser }) => {
  const { server, url } = await serveEmulator(),
    sub = crypto.randomUUID();
  const mobile = await browser.newPage({ viewport: { width: 375, height: 667 } });
  try {
    await login(page, url, sub);
    await expect(page.locator(".sync-info").getByText("Al día")).toBeVisible({ timeout: 12000 });
    await save(page, "desde el ordenador");
    await login(mobile, url, sub);
    await expect(mobile.getByText("desde el ordenador")).toBeVisible({ timeout: 12000 });
    await save(mobile, "desde el móvil");
    await expect(page.getByText("desde el móvil")).toBeVisible({ timeout: 12000 });
    await save(page, "respuesta inmediata");
    await expect(mobile.getByText("respuesta inmediata")).toBeVisible({ timeout: 12000 });
    // A manual refresh must reuse the active listener instead of decrypting the first clip again.
    await mobile.evaluate(() => {
      const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
      crypto.subtle.decrypt = async (...args) => {
        const bytes = await decrypt(...args);
        const aad = (args[0] as AesGcmParams).additionalData;
        if (
          aad &&
          new TextDecoder().decode(aad).includes('"klipby.firebase"') &&
          new TextDecoder().decode(bytes).includes("desde el ordenador")
        ) {
          document.documentElement.dataset.reread = "true";
        }
        return bytes;
      };
    });
    const refresh = btn(mobile, "Sincronizar");
    const position = await refresh.boundingBox();
    await refresh.click();
    await expect(refresh).toHaveAttribute("aria-busy", "true");
    expect(await refresh.boundingBox()).toEqual(position);
    await expect(mobile.locator(".sync-info").getByText("Al día")).toBeVisible({ timeout: 12000 });
    expect(await mobile.locator("html").getAttribute("data-reread")).toBeNull();
    await mobile.context().setOffline(true);
    await save(mobile, "sin conexión");
    await mobile.context().setOffline(false);
    await expect(page.getByText("sin conexión", { exact: true })).toBeVisible({ timeout: 25000 });
    await nav(mobile, "Dispositivos");
    await expect(mobile.locator(".peer-row")).toHaveCount(2);
    await btn(mobile, "Cambiar nombre").click();
    await mobile.getByLabel("Nombre del dispositivo").fill("Mi teléfono");
    await btn(mobile, "Guardar nombre").click();
    await nav(page, "Dispositivos");
    await expect(page.locator(".peer-row").getByText("Mi teléfono")).toBeVisible();
    await btn(mobile, "Cerrar sesión aquí").click();
    await expect(btn(mobile, "Continuar con Google")).toBeVisible();
    await login(mobile, url, crypto.randomUUID());
    await expect(mobile.locator(".sync-info").getByText("Al día")).toBeVisible({ timeout: 12000 });
    await expect(mobile.getByRole("article")).toHaveCount(0);
  } finally {
    await mobile.close();
    server.closeAllConnections();
    server.close();
  }
});
test("pegar, sincronizar y copiar conserva el texto completo y su espaciado", async ({
  page,
  browser,
}) => {
  const { server, url } = await serveEmulator();
  const receiver = await browser.newPage();
  const account = crypto.randomUUID();
  const lines = [
    "  Primer párrafo  ",
    "",
    "\tcolumna A\tcolumna B",
    "  😀 e\u0301 café\u00a0· 漢字",
    "<b>literal</b> y **Markdown**",
    "0123456789".repeat(48),
    "   ",
    "",
  ];
  const expected = lines.join("\n");
  try {
    await login(page, url, account);
    await page.evaluate((text) => {
      Object.defineProperty(navigator, "clipboard", { value: { readText: async () => text } });
    }, lines.join("\r\n"));
    await btn(page, "Pegar").click();
    await expect(field(page)).toHaveValue(expected);
    await page
      .getByRole("button", { name: /^Guardar/ })
      .first()
      .click();
    await expect(field(page)).toHaveValue("");

    await login(receiver, url, account);
    const card = receiver.getByRole("article");
    await expect(card).toBeVisible({ timeout: 12000 });
    await receiver.reload();
    await card.getByRole("button", { name: "Abrir clip" }).click();
    const dialog = receiver.getByRole("dialog");
    expect(
      await dialog.getByRole("region", { name: "Contenido del clip" }).locator("p").textContent(),
    ).toBe(expected);
    await dialog.getByRole("button", { name: "Cerrar lectura" }).click();
    await receiver.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (text: string) => sessionStorage.setItem("test-copied-text", text) },
      });
    });
    await card.getByRole("button", { name: "Copiar", exact: true }).click();
    expect(await receiver.evaluate(() => sessionStorage.getItem("test-copied-text"))).toBe(expected);
  } finally {
    await receiver.close();
    server.closeAllConnections();
    server.close();
  }
});
test("la edición conserva el texto ante favoritos, cambios y borrados de otro dispositivo", async ({
  page,
  browser,
}) => {
  const { server, url } = await serveEmulator();
  const other = await browser.newPage();
  const account = crypto.randomUUID();
  const card = (p: Page, value: string) =>
    p.getByRole("article").filter({ has: p.getByText(value, { exact: true }) });
  const edit = async (p: Page, value: string) => {
    await card(p, value).getByRole("button", { name: "Abrir clip" }).click();
    await btn(p, "Editar").click();
    return p.getByRole("dialog");
  };
  try {
    await login(page, url, account);
    await save(page, "Original");
    await login(other, url, account);
    const dialog = await edit(page, "Original");
    const input = dialog.getByRole("textbox", { name: "Texto del clip" });
    await input.fill("Editado aquí");
    await card(other, "Original").getByRole("button", { name: "Marcar favorito" }).click();
    await expect(dialog.getByRole("button", { name: "Favorito al guardar" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(input).toHaveValue("Editado aquí");
    await dialog.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
      card(other, "Editado aquí").getByRole("button", { name: "Quitar de favoritos" }),
    ).toBeVisible();

    await edit(page, "Editado aquí");
    await input.fill("Versión A");
    const remote = await edit(other, "Editado aquí");
    await remote.getByRole("textbox").fill("Versión B");
    await remote.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Guardar copia" })).toBeVisible();
    await expect(input).toHaveValue("Versión A");
    await dialog.getByRole("button", { name: "Guardar copia" }).click();
    await expect(card(other, "Versión A")).toBeVisible();
    await expect(card(other, "Versión B")).toBeVisible();

    await edit(page, "Versión A");
    await input.fill("Conservar mi edición");
    await card(other, "Versión A").getByRole("button", { name: "Eliminar clip" }).click();
    await other
      .getByRole("dialog")
      .getByRole("button", { name: "Eliminar 1 clip", exact: true })
      .click();
    await expect(dialog.getByText(/El original se eliminó/)).toBeVisible();
    await expect(input).toHaveValue("Conservar mi edición");
    await dialog.getByRole("button", { name: "Guardar copia" }).click();
    await expect(card(other, "Conservar mi edición")).toBeVisible();
    await expect(card(other, "Versión A")).toHaveCount(0);
  } finally {
    await other.close();
    server.closeAllConnections();
    server.close();
  }
});

test("rotación completa, desbloqueo en otro equipo y vuelta a sincronizar", async ({
  page,
  browser,
}) => {
  const { server, url } = await serveEmulator(),
    sub = crypto.randomUUID();
  const mobile = await browser.newPage({ viewport: { width: 375, height: 667 } });
  const pass = "una contraseña de prueba segura 392";
  try {
    await login(page, url, sub);
    await expect(page.locator(".sync-info").getByText("Al día")).toBeVisible({ timeout: 12000 });
    await save(page, "antes de la bóveda");
    await login(mobile, url, sub);
    await expect(mobile.getByText("antes de la bóveda")).toBeVisible({ timeout: 12000 });
    await nav(page, "Ajustes");
    await btn(page, "Activar bóveda").click();
    await page.getByLabel("Contraseña de la bóveda", { exact: true }).fill(pass);
    await page.getByLabel("Confirmar contraseña").fill(pass);
    await btn(page, "Ver clave de recuperación").click();
    const code = await page.locator(".rescue").textContent();
    if (!code) throw Error();
    await page.getByLabel("Último grupo de 8 caracteres").fill(code.slice(-8));
    await btn(page, "Verificar y activar").click();
    await expect(btn(page, "Desbloquear")).toBeVisible({ timeout: 20000 });
    await page.getByLabel("Contraseña de la bóveda").fill(pass);
    await btn(page, "Desbloquear").click();
    await expect(page.getByText("antes de la bóveda")).toBeVisible({ timeout: 12000 });
    await expect(mobile.getByRole("article")).toHaveCount(0);
    await mobile.getByLabel("Contraseña de la bóveda").fill("incorrecta con suficientes caracteres");
    await expect(btn(mobile, "Desbloquear")).toBeVisible({ timeout: 10000 });
    await btn(mobile, "Desbloquear").click();
    await expect(mobile.getByRole("alert")).toBeVisible();
    await mobile.getByLabel("Contraseña de la bóveda").fill(pass);
    await btn(mobile, "Desbloquear").click();
    await expect(mobile.getByText("antes de la bóveda")).toBeVisible({ timeout: 15000 });
    await save(mobile, "después de activar");
    await expect(page.getByText("después de activar")).toBeVisible({ timeout: 15000 });
    const fresh = await browser.newPage();
    try {
      await login(fresh, url, sub);
      await btn(fresh, "Usar clave de recuperación").click();
      await fresh.getByLabel("Clave de recuperación", { exact: true }).fill(code);
      await fresh
        .getByLabel("Contraseña de la bóveda", { exact: true })
        .fill("nueva frase local para recuperar 123");
      await fresh.getByLabel("Confirmar contraseña").fill("nueva frase local para recuperar 123");
      await btn(fresh, "Desbloquear").click();
      await expect(fresh.getByText("antes de la bóveda")).toBeVisible({ timeout: 15000 });
      await expect(fresh.getByText("después de activar")).toBeVisible();
    } finally {
      await fresh.close();
    }
  } finally {
    await mobile.close();
    server.closeAllConnections();
    server.close();
  }
});

test("reanuda la rotación si se corta entre dos clips", async ({ page, browser }) => {
  const { server, url } = await serveEmulator(),
    sub = crypto.randomUUID();
  const pass = "prueba de recuperación tras corte 456";
  try {
    await login(page, url, sub);
    await expect(page.locator(".sync-info").getByText("Al día")).toBeVisible({ timeout: 12000 });
    for (const text of ["primero", "segundo"]) {
      await save(page, text);
      await btn(page, "Sincronizar").click();
      await expect(page.locator(".sync-info").getByText("Al día")).toBeVisible({ timeout: 12000 });
    }
    const other = await browser.newPage();
    try {
      await login(other, url, sub);
      await expect(other.getByRole("article")).toHaveCount(2, { timeout: 12000 });
    } finally {
      await other.close();
    }
    await page.evaluate(() => {
      const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
      let count = 0;
      crypto.subtle.encrypt = (algorithm, key, data) => {
        const aad = (algorithm as AesGcmParams).additionalData;
        if (aad && new TextDecoder().decode(aad).includes('"clip"') && ++count === 2)
          throw new Error("interrupción simulada");
        return encrypt(algorithm, key, data);
      };
    });
    await nav(page, "Ajustes");
    await btn(page, "Activar bóveda").click();
    await page.getByLabel("Contraseña de la bóveda", { exact: true }).fill(pass);
    await page.getByLabel("Confirmar contraseña").fill(pass);
    await btn(page, "Ver clave de recuperación").click();
    const code = await page.locator(".rescue").textContent();
    if (!code) throw Error();
    await page.getByLabel("Último grupo de 8 caracteres").fill(code.slice(-8));
    await btn(page, "Verificar y activar").click();
    await expect(page.getByText("Termina de activar la bóveda")).toBeVisible({ timeout: 15000 });
    await page.reload();
    await expect(page.getByText("Termina de activar la bóveda")).toBeVisible({ timeout: 10000 });
    await page.getByLabel("Contraseña de la bóveda").fill(pass);
    await btn(page, "Continuar").click();
    await expect(page.getByRole("article")).toHaveCount(2, { timeout: 15000 });
    const fresh = await browser.newPage();
    try {
      await login(fresh, url, sub);
      await fresh.getByLabel("Contraseña de la bóveda").fill(pass);
      await btn(fresh, "Desbloquear").click();
      await expect(fresh.getByRole("article")).toHaveCount(2, { timeout: 15000 });
    } finally {
      await fresh.close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("cabecera estable, nombre editable y secciones en una columna", async ({ page }) => {
  const { server, url } = await serveEmulator();
  try {
    await login(page, url, crypto.randomUUID());
    await expect(page.locator(".sync-info").getByText("Al día")).toBeVisible({ timeout: 12000 });
    await nav(page, "Dispositivos");
    await page.locator(".self strong").dblclick();
    const input = page.getByLabel("Nombre del dispositivo");
    await input.fill("Portátil del estudio · Escritorio principal");
    await input.press("Enter");
    await expect(page.locator(".sync-info strong")).toHaveText(
      "Portátil del estudio · Escritorio principal",
    );
    for (const width of [1280, 970, 821, 390, 375, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const [logo, picker, theme] = await Promise.all(
        [".topbar .logo", ".topbar .language-picker button", ".topbar .theme-button"].map((selector) =>
          page.locator(selector).boundingBox(),
        ),
      );
      if (!logo || !picker || !theme) throw Error("Falta un control en la cabecera");
      expect(Math.abs(logo.y + logo.height / 2 - (picker.y + picker.height / 2))).toBeLessThan(1);
      expect(Math.abs(theme.y + theme.height / 2 - (picker.y + picker.height / 2))).toBeLessThan(1);
      expect(theme.x + theme.width).toBeLessThanOrEqual(picker.x + 1);
      expect(picker.x + picker.width).toBeLessThanOrEqual(width);
      await expect(btn(page, "Sincronizar")).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 1280, height: 850 });
    for (const name of ["Ajustes", "Ayuda"]) {
      await nav(page, name);
      const sections = page.locator(".content > .stack > .section");
      await expect(sections.first()).toBeVisible();
      const boxes = await sections.evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().x),
      );
      expect(new Set(boxes).size).toBe(1);
    }
    const question = page.locator(".faq button").first();
    await question.click();
    await expect(question).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".answer").first()).toHaveCSS("opacity", "1");
    await question.press("Enter");
    await expect(page.locator(".answer").first()).toHaveCSS("opacity", "0");
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
