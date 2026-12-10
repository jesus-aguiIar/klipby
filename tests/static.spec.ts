import { once } from "node:events";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import express from "express";
import { servePageRoutes } from "./staticRoutes";

test("versión estática sin API con llave web simulada, recarga y acceso sin red", async ({ page }) => {
  const app = express();
  const requests: string[] = [];
  app.use((req, _res, next) => {
    if (req.path.startsWith("/api/")) requests.push(req.path);
    next();
  });
  app.use(express.static(resolve("apps/web/offline/dist")));
  servePageRoutes(app, "apps/web/offline/dist");
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    await page.addInitScript(() => {
      class Credential {
        rawId = new Uint8Array(32).fill(3).buffer;
        getClientExtensionResults() {
          return { prf: { enabled: true, results: { first: new Uint8Array(32).fill(9).buffer } } };
        }
      }
      Object.defineProperty(window, "PublicKeyCredential", { configurable: true, value: Credential });
      Object.defineProperty(navigator, "credentials", {
        configurable: true,
        value: {
          create: async () => new Credential(),
          get: async () => new Credential(),
        },
      });
    });
    await page.goto(`http://localhost:${address.port}`);
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Tus clips, en todos tus dispositivos" }),
    ).toBeVisible();
    await expect(page.getByText("Conectar con un servidor local")).toHaveCount(0);
    await click("Proteger con bóveda");
    const phrase = "prueba estática horizonte lluvia";
    await page.getByLabel("Contraseña de la bóveda").fill(phrase);
    await page.getByLabel("Confirmar contraseña").fill(phrase);
    await click("Ver clave de recuperación");
    const code = (await page.locator(".rescue").textContent()) ?? "";
    await page.getByLabel("Último grupo de 8 caracteres").fill(code.slice(-8));
    await click("Continuar");
    await click("Añadir llave de acceso");
    const field = page.getByRole("textbox", { name: "Texto del clip" });
    await field.fill("sin servidor de datos");
    await page
      .getByRole("button", { name: /^Guardar/ })
      .first()
      .click();
    await expect(field).toHaveValue("");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    await click("Usar llave de acceso");
    await expect(page.getByText("sin servidor de datos")).toBeVisible();
    await page.getByRole("link", { name: "Ajustes" }).click();
    await expect(
      page.locator(".sync-settings").getByText(/^(Local|Firebase|Sin configurar)$/),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Gestionar dispositivos" })).toHaveAttribute(
      "href",
      "/devices",
    );
    expect(requests).toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
