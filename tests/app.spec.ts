import { once } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test as base, expect, type Locator, type Page } from "@playwright/test";
import express from "express";
import { servePageRoutes } from "./staticRoutes";

const test = base.extend<{ host: { origin: string; deploy: () => void } }>({
  host: async ({ browserName: _browserName }, use) => {
    const app = express();

    let release = 1;
    const worker = readFileSync(resolve("apps/web/offline/dist/sw.js"), "utf8");
    app.get("/sw.js", (_req, res) => {
      res
        .set("Cache-Control", "no-store")
        .type("js")
        .send(worker.replace("klipby-", `klipby-v${release}-`));
    });
    app.use(express.static(resolve("apps/web/offline/dist")));
    servePageRoutes(app, "apps/web/offline/dist");
    const server = app.listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw Error();
      await use({
        origin: `http://127.0.0.1:${address.port}`,
        deploy: () => {
          release++;
        },
      });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  },
});
const button = (p: Page | Locator, name: string) => p.getByRole("button", { name, exact: true });
async function clipAction(page: Page, action: "Editar" | "Eliminar", card = page.getByRole("article")) {
  if (action === "Eliminar") return card.getByRole("button", { name: "Eliminar clip" }).click();
  await card.getByRole("button", { name: "Abrir clip" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Editar", exact: true }).click();
}
const editor = (p: Page | Locator) => p.getByRole("textbox", { name: "Texto del clip" });
async function choose(p: Page | Locator, label: string, option: string) {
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
async function owner(p: Page, host: { origin: string }) {
  await p.goto(host.origin);
  await p.getByLabel("Nombre del dispositivo").fill("Equipo A");
  await button(p, "Continuar sin bóveda").click();
  await expect(editor(p)).toBeEnabled({ timeout: 10000 });
}
async function save(p: Page, text: string) {
  await editor(p).fill(text);
  await p
    .getByRole("button", { name: /^Guardar/ })
    .first()
    .click();
  await expect(editor(p)).toHaveValue("");
}
const pass = "solo pruebas alameda río ventana";
async function setUpVault(p: Page, confirm = "Verificar y activar") {
  await p.getByLabel("Contraseña de la bóveda", { exact: true }).fill(pass);
  await p.getByLabel("Confirmar contraseña").fill(pass);
  await button(p, "Ver clave de recuperación").click();
  const recovery = (await p.locator(".rescue").textContent()) ?? "";
  await p.getByLabel("Último grupo de 8 caracteres").fill(recovery.slice(-8));
  await button(p, confirm).click();
  return recovery;
}
async function openVault(p: Page, phrase = pass) {
  await p.getByLabel("Contraseña de la bóveda", { exact: true }).fill(phrase);
  await button(p, "Desbloquear").click();
  await expect(button(p, "Seguridad del dispositivo")).toBeVisible({ timeout: 12000 });
}
test("Niebla · edición adaptable, selector, borrador y navegación sin modales", async ({
  page,
  host,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await owner(page, host);
  await button(page, "Seguridad del dispositivo").click();
  await expect(page.locator(".security:popover-open")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".security:popover-open")).toContainText(
    "puede leer tus clips sin contraseña",
  );
  await expect(page.locator(":modal")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(button(page, "Seguridad del dispositivo")).toBeFocused();
  await save(page, "Nota de ejemplo");
  await clipAction(page, "Editar");
  const modal = page.locator("dialog:modal");
  await expect(modal).toHaveAccessibleName("Editar clip");
  await expect(editor(modal)).toBeFocused();
  await expect
    .poll(() => modal.evaluate((el) => Math.abs(el.getBoundingClientRect().bottom - innerHeight)))
    .toBeLessThan(1);
  await choose(modal, "Duración", "7 días");
  await editor(modal).fill("Edición sin publicar");
  await page.setViewportSize({ width: 320, height: 310 });
  await expect(button(modal, "Guardar")).toBeInViewport({ ratio: 1 });
  await expect.poll(() => modal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await navigate(page, "Ajustes");
  await expect(page.locator(":modal")).toHaveCount(0);
  await navigate(page, "Clips");
  await expect(editor(page)).toHaveValue("");
  await clipAction(page, "Editar");
  await expect(editor(modal)).toHaveValue("Nota de ejemplo");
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
  await expect(modal.getByRole("combobox")).toHaveText("Mantener vencimiento");
  await editor(modal).fill("Edición publicada");
  await modal.getByRole("combobox").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(modal).toBeVisible();
  await button(modal, "Guardar").click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByRole("article")).toContainText("Edición publicada");
});

test("privado por defecto, sin API, protege y recupera clips y borrador sin red", async ({
  page,
  host,
}) => {
  const calls: string[] = [];
  await page.route("**/api/**", (route) => {
    calls.push(route.request().url());
    return route.abort();
  });
  await page.goto(host.origin);
  await page.getByLabel("Nombre del dispositivo").fill("Equipo privado");
  await button(page, "Continuar sin bóveda").click();
  await expect(editor(page)).toBeEnabled();
  await save(page, "historial privado");
  await button(page, "Marcar favorito").click();
  await expect(button(page, "Quitar de favoritos")).toBeVisible();
  await editor(page).fill("borrador privado");
  await expect(page.getByText("Borrador local")).toBeVisible();
  await navigate(page, "Ajustes");
  await button(page, "Activar bóveda").click();
  await setUpVault(page);
  await openVault(page);
  await expect(page.getByText("historial privado")).toBeVisible();
  await expect(editor(page)).toHaveValue("borrador privado");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.context().setOffline(true);
  await page.reload();
  await openVault(page);
  await expect(button(page, "Quitar de favoritos")).toBeVisible();
  await expect(editor(page)).toHaveValue("borrador privado");
  expect(calls).toEqual([]);
});
test("copia cifrada portable, contraseña incorrecta, restauración y reimportación", async ({
  page,
  host,
  browser,
}) => {
  await page.goto(host.origin);
  await button(page, "Proteger con bóveda").click();
  await setUpVault(page, "Abrir mis clips");
  await save(page, "texto exportado único");
  await editor(page).fill("reserva del editor");
  await expect(page.getByText("Borrador local")).toBeVisible();
  await navigate(page, "Ajustes");
  await button(page, "Exportar copia").click();
  await page.getByLabel("Contraseña de la copia").fill(pass);
  await page.getByLabel("Repetir contraseña").fill(pass);
  const pending = page.waitForEvent("download");
  await button(page, "Descargar copia cifrada").click();
  const dl = await pending;
  const buffer = readFileSync(await dl.path());
  expect(buffer.toString()).not.toContain("texto exportado");
  const dest = await browser.newPage({ ignoreHTTPSErrors: true });
  try {
    await dest.goto(host.origin);
    await button(dest, "Continuar sin bóveda").click();
    await save(dest, "mi clip anterior");
    await navigate(dest, "Ajustes");
    for (const first of [true, false]) {
      await button(dest, "Importar copia").click();
      await dest
        .getByLabel("Archivo de copia")
        .setInputFiles({ name: "copia.klipby", mimeType: "application/octet-stream", buffer });
      if (first) {
        await dest.getByLabel("Contraseña de la copia").fill("incorrecta");
        await button(dest, "Revisar contenido").click();
        await expect(dest.getByText(/contraseña no coincide/)).toBeVisible();
      }
      await dest.getByLabel("Contraseña de la copia").fill(pass);
      await button(dest, "Revisar contenido").click();
      if (first) {
        await button(dest, "Añadir al historial").click();
        await expect(dest.getByText(/Borrador recuperado/)).toBeVisible();
      } else {
        await expect(dest.getByText(/1 repetido/)).toBeVisible();
        await expect(button(dest, "Añadir al historial")).toHaveCount(0);
      }
    }
    await navigate(dest, "Clips");
    await expect(editor(dest)).toHaveValue("reserva del editor");
    await expect(dest.getByText("mi clip anterior")).toBeVisible();
    await expect(dest.getByText("texto exportado único")).toHaveCount(1);
  } finally {
    await dest.close();
  }
});
test("privado conserva los originales si se interrumpe la activación de la bóveda", async ({
  page,
  host,
}) => {
  await page.goto(host.origin);
  await button(page, "Continuar sin bóveda").click();
  await save(page, "primero intacto");
  await save(page, "segundo intacto");
  await editor(page).fill("un borrador");
  await expect(page.getByText("Borrador local")).toBeVisible();
  await page.evaluate(() => {
    let writes = 0;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "clips" && ++writes === 2) throw new DOMException("test", "QuotaExceededError");
      return put.call(this, value, key);
    };
  });
  await navigate(page, "Ajustes");
  await button(page, "Activar bóveda").click();
  await setUpVault(page);
  await expect(page.getByText(/Se agotó el espacio/)).toBeVisible();
  await page.goto(host.origin);
  await page.reload();
  await expect(editor(page)).toHaveValue("un borrador");
  await expect(page.getByText("primero intacto")).toBeVisible();
  await expect(page.getByText("segundo intacto")).toBeVisible();
});
test("alta privada con acceso rápido simulado y alternativa con frase", async ({ page, host }) => {
  await page.addInitScript(() => {
    const key = btoa("x".repeat(32));
    Object.defineProperty(window, "webkit", {
      configurable: true,
      value: {
        messageHandlers: {
          klipby: {
            postMessage: async ({ action }: { action: string }) => (action === "read" ? key : ""),
          },
        },
      },
    });
  });
  await page.goto(host.origin);
  await button(page, "Proteger con bóveda").click();
  await setUpVault(page, "Continuar");
  await button(page, "Activar Llavero del Mac").click();
  await save(page, "texto protegido");
  await page.reload();
  await button(page, "Usar Llavero del Mac").click();
  await expect(page.getByText("texto protegido")).toBeVisible();
  await page.reload();
  await openVault(page);
  await expect(page.getByText("texto protegido")).toBeVisible();
});

test("actualiza desde el móvil con otra pestaña abierta y conserva el borrador", async ({
  page,
  host,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await owner(page, host);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const update = button(page, "Actualizar ahora");
  await expect(update).toHaveCount(0);
  const other = await page.context().newPage();
  await other.goto(host.origin);
  await expect(editor(other)).toBeEnabled();
  await other.evaluate(() => {
    document.title = "Otra pestaña";
  });
  const composer = page.locator(".panel.composer").first();
  const radius = await composer.evaluate((el) => getComputedStyle(el).borderRadius);
  expect(parseFloat(radius)).toBeGreaterThan(0);
  await editor(page).fill("borrador durante actualización");
  await expect(composer).toHaveCSS("border-radius", radius);
  await expect(editor(page)).toHaveCSS("border-radius", "11px");
  host.deploy();
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.ready).update();
  });
  await expect(update).toBeVisible();
  await page.reload();
  await expect(update).toBeVisible();
  await expect(editor(page)).toHaveValue("borrador durante actualización");
  await Promise.all([page.waitForEvent("load"), update.click()]);
  await expect(editor(page)).toHaveValue("borrador durante actualización");
  await expect(update).toHaveCount(0);
  await expect(other).toHaveTitle("Otra pestaña");
  await expect(button(other, "Actualizar ahora")).toBeVisible();
  await page.context().setOffline(true);
  await page.reload();
  await expect(editor(page)).toHaveValue("borrador durante actualización");
  await expect(update).toHaveCount(0);
});

test("el borrador agrupa pulsaciones y se guarda al salir del editor", async ({ page, host }) => {
  await page.setViewportSize({ width: 350, height: 660 });
  await owner(page, host);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    document.documentElement.dataset.writes = "0";
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "state" && args[1] === "draft") {
        const data = document.documentElement.dataset;
        data.writes = String(Number(data.writes) + 1);
      }
      return put.apply(this, args);
    };
  });
  const input = editor(page);
  const meta = page.locator(".draft-meta > span").first();
  await input.pressSequentially("Texto de prueba", { delay: 18 });
  await expect(meta).toHaveText("Borrador local");
  await expect(page.locator("html")).toHaveAttribute("data-writes", "1");
  await input.pressSequentially(" final", { delay: 14 });
  await expect(meta).toHaveText("Borrador local");
  await navigate(page, "Ajustes");
  await expect(button(page, "Activar bóveda")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-writes", "2");
  await page.reload();
  await navigate(page, "Clips");
  await expect(editor(page)).toHaveValue("Texto de prueba final");
  await editor(page).fill("Guardar sin esperar");
  await editor(page).press("Control+Enter");
  await expect(page.getByRole("article")).toContainText("Guardar sin esperar");
  await page.reload();
  await expect(editor(page)).toBeEnabled();
  await expect(editor(page)).toHaveValue("");
});

test("el indicador inicial funciona antes de React y respeta el movimiento reducido", async ({
  page,
  host,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  let resume = () => {};
  const wait = new Promise<void>((done) => {
    resume = done;
  });
  await page.route("**/assets/main-*.js", async (route) => {
    await wait;
    await route.continue();
  });
  await page.goto(host.origin, { waitUntil: "commit" });
  const launch = page.getByRole("status", { name: "Abriendo Klipby" });
  try {
    await expect(launch).toBeVisible();
    await expect(page.locator(".launch-mark")).toHaveCSS("animation-name", "none", {
      pseudo: "after",
    });
  } finally {
    resume();
  }
  await expect(page.getByLabel("Nombre del dispositivo")).toBeVisible();
  await expect(launch).toBeHidden();
});

test("lectura, filtros y selección táctil de toda la tarjeta", async ({ browser, host }) => {
  const page = await browser.newPage({
    viewport: { width: 375, height: 720 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          readText: async () => {
            throw new Error("denied");
          },
        },
      });
    });
    await owner(page, host);
    await button(page, "Pegar").tap();
    await expect(page.getByText("Mantén pulsado el campo y elige «Pegar».")).toBeVisible();
    await editor(page).fill("Primer texto");
    await expect(page.locator(".draft-fold")).toHaveCSS("opacity", "1");
    await save(page, "Primer texto");
    const long = `${"Contenido largo en varias líneas.\n".repeat(45)}Final`;
    await save(page, long);
    const search = page.getByRole("searchbox");
    await search.focus();
    await expect(search).toHaveCSS("font-size", "16px");
    const searchTop = () => search.evaluate((el) => Math.abs(el.getBoundingClientRect().top - 16));
    await expect.poll(searchTop).toBeLessThan(9);
    await page.setViewportSize({ width: 375, height: 430 });
    await expect.poll(searchTop).toBeLessThan(9);
    await search.fill("Contenido");
    await expect(page.getByRole("article")).toHaveCount(1);
    await search.fill("");
    await page.setViewportSize({ width: 375, height: 720 });
    await expect.poll(searchTop).toBeLessThan(9);
    const firstTop = () =>
      page
        .getByRole("article")
        .first()
        .evaluate((el) => el.getBoundingClientRect().top);
    const before = await firstTop();
    const filters = button(page, "Filtros");
    await filters.tap();
    await expect(page.locator("#clip-filters:popover-open")).toBeInViewport({ ratio: 1 });
    expect(await firstTop()).toBeCloseTo(before, 0);
    await choose(page, "Ordenar clips", "Más recientes");
    await expect(page.locator("#clip-filters")).toBeVisible();
    await filters.tap();
    await expect(page.locator("#clip-filters")).toHaveCount(0);
    const item = page.getByRole("article").first();
    await item.tap();
    const sheet = page.locator("dialog:modal");
    const content = sheet.locator(".read-scroll");
    await expect(content).toContainText("Final");
    await expect(button(page, "Cerrar lectura")).not.toBeFocused();
    await expect.poll(() => content.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await content.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    expect(await content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(sheet.locator("textarea")).toHaveCount(0);
    expect(await sheet.evaluate((el) => el.clientHeight / innerHeight)).toBeGreaterThan(0.8);
    await button(page, "Cerrar lectura").tap();
    await button(page, "Seleccionar").tap();
    await item.tap();
    await expect(item.getByRole("checkbox")).toBeChecked();
    await item.tap();
    await expect(item.getByRole("checkbox")).not.toBeChecked();
    await page.getByLabel("Seleccionar todos los resultados").check();
    await expect(page.locator(".selection")).toBeInViewport({ ratio: 1 });
    await button(page, "Eliminar selección").tap();
    await button(page, "Eliminar 2 clips").tap();
    await expect(page.getByRole("article")).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("lectura y edición comparten la misma ventana y conservan el borrador", async ({ page, host }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await owner(page, host);
  await save(page, "Una nota");
  await editor(page).fill("Mi borrador");
  await button(page, "Abrir clip").click();
  const sheet = page.locator("dialog:modal");
  await expect(page.locator("#read-title")).toBeFocused();
  await page.keyboard.press(
    page.context().browser()?.browserType().name() === "webkit" ? "Alt+Tab" : "Tab",
  );
  await expect(button(page, "Cerrar lectura")).toBeFocused();
  await sheet.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished));
    el.setAttribute("data-same-sheet", "yes");
  });
  const box = await sheet.boundingBox();
  const position = () =>
    page
      .locator("article")
      .first()
      .evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return [rect.x, rect.y, rect.width, rect.height, window.scrollY];
      });
  const before = await position();
  await button(page, "Editar").click();
  await expect(sheet).toHaveAccessibleName("Editar clip");
  await expect(sheet).toHaveAttribute("data-same-sheet", "yes");
  expect(await sheet.boundingBox()).toEqual(box);
  await expect(editor(sheet)).toBeFocused();
  await editor(sheet).fill("Cambios que se descartan");
  await expect(sheet).not.toContainText("Borrador local");
  await expect(page.locator("#editor")).toHaveValue("Mi borrador");
  expect(await position()).toEqual(before);
  await button(page, "Cerrar edición").click();
  await expect(page.getByRole("article")).toContainText("Una nota");
  await expect(editor(page)).toHaveValue("Mi borrador");

  await clipAction(page, "Editar");
  await expect(editor(sheet)).toHaveValue("Una nota");
  await editor(sheet).fill("Cambio temporal");
  await page.reload();
  await expect(editor(page)).toHaveValue("Mi borrador");
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("article")).toContainText("Una nota");
  await clipAction(page, "Editar");
  await editor(sheet).fill("Cambio definitivo");
  await button(sheet, "Guardar").click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("Cambio definitivo");
  await page.reload();
  await expect(editor(page)).toHaveValue("Mi borrador");
  await expect(page.getByRole("article")).toContainText("Cambio definitivo");
  await button(page, "Filtros").click();
  await expect(page.locator("#clip-filters")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "Filtros")).toBeFocused();
  await button(page, "Filtros").click();
  await page.getByRole("heading", { name: "Mis clips" }).click();
  await expect(page.locator("#clip-filters")).toHaveCount(0);
});

test("usa el idioma del navegador y permite cambiarlo sin perder el borrador, también sin red", async ({
  browser,
  host,
}) => {
  const page = await browser.newPage({ locale: "fr-CA" });
  const select = async (label: string, choice: string) => {
    await page.getByRole("banner").getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: choice, exact: true }).click();
  };
  try {
    await page.goto(host.origin);
    await expect(page.locator("html")).toHaveAttribute("lang", "fr-CA");
    await page.getByRole("button", { name: "Continuer sans coffre" }).click();
    await page.getByRole("textbox", { name: "Texte du clip" }).fill("Ajustes");
    await select("Langue", "Deutsch");
    await expect(page.getByRole("textbox", { name: "Clip-Text" })).toHaveValue("Ajustes");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
    await page.getByRole("link", { name: "Einstellungen", exact: true }).click();
    await expect(page.getByRole("main").getByRole("combobox", { name: "Sprache" })).toHaveCount(0);
    await page.context().setOffline(true);
    await select("Sprache", "Português");
    await expect(page.getByRole("combobox", { name: "Idioma", exact: true })).toHaveText("PT");
    await select("Idioma", "Idioma do navegador");
    await expect(page.locator("html")).toHaveAttribute("lang", "fr-CA");
  } finally {
    await page.close();
  }
});

test("abre enlaces desde la tarjeta y permite elegir un destino en la lectura", async ({
  page,
  host,
}) => {
  await page.setViewportSize({ width: 320, height: 670 });
  await owner(page, host);
  const first = `${host.origin}/uno`;
  const second = `${host.origin}/dos`;
  await save(page, `Una dirección: ${first}`);
  const direct = page.getByRole("link", { name: "Abrir enlace" });
  await expect(direct).toHaveAttribute("href", first);
  const actions = page.locator(".clip-actions");
  await expect(actions).toHaveCSS("column-gap", "4px");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(actions).toHaveCSS("column-gap", "8px");
  await page.setViewportSize({ width: 320, height: 670 });
  const open = async (link: Locator, url: string) => {
    const popup = page.waitForEvent("popup");
    await link.click();
    const destination = await popup;
    await expect(destination).toHaveURL(url);
    await destination.close();
  };
  await open(direct, first);
  await save(page, [first, second, first].join("\n"));
  const picker = button(page, "Elegir enlace");
  await picker.click();
  const list = page.getByRole("dialog", { name: "Elegir enlace" });
  await expect(list.getByRole("link")).toHaveCount(2);
  await list.getByRole("link").first().press("Escape");
  await expect(list).toBeHidden();
  await expect(picker).toBeFocused();
  await button(page.getByRole("article").filter({ has: picker }), "Abrir clip").click();
  const reader = page.getByRole("dialog", { name: "Clip", exact: true });
  const readerPicker = button(reader, "Elegir enlace");
  await expect(readerPicker).toHaveText("");
  await readerPicker.click();
  await open(list.getByRole("link", { name: second, exact: true }), second);
  await expect(list).toBeHidden();
  await expect(reader).toBeVisible();
});
