import { once } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test as base, expect, type Page } from "@playwright/test";
import express from "express";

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
  await page.route("**/assets/index-*.js", async (route) => {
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
