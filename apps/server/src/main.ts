import { createPrivateKey, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer as httpServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { isIP } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { api, developmentOrigin, hash, secret } from "./api.ts";
import { SQLiteStore } from "./sqlite/store.ts";
import { Fault } from "./store.ts";

const dist = fileURLToPath(new URL("../../web/dist/", import.meta.url));

function readRequired(path: string, label: string) {
  try {
    return readFileSync(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Fault(
        `Falta ${label} en ${resolve(path)}. Consulta docs/windows-iphone.md para configurar HTTPS.`,
      );
    }
    throw error;
  }
}

function configuration(mode: string | undefined) {
  const path = process.env.KLIPBY_CONFIG ?? "klipby.json";
  if (mode === "dev" && process.env.KLIPBY_CONFIG === undefined && !existsSync(path)) {
    const url = new URL(developmentOrigin);
    return { url, bind: url.hostname, data: resolve(".data/dev"), tls: null };
  }
  const raw = readRequired(path, "el archivo de configuración").toString("utf8");
  const config = z
    .strictObject({
      origin: z.url(),
      bind: z.ipv4(),
      cert: z.string().min(1),
      key: z.string().min(1),
      data: z.string().min(1),
    })
    .parse(JSON.parse(raw));
  const url = new URL(config.origin);
  if (
    url.protocol !== "https:" ||
    url.origin !== config.origin ||
    !/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(config.bind) ||
    (isIP(url.hostname) && url.hostname !== config.bind)
  )
    throw new Fault(
      "Usa un origen https://host:puerto sin barra final y una IPv4 privada de esta interfaz.",
    );
  for (const path of [config.cert, config.key, config.data])
    if (resolve(path).toLowerCase().startsWith(resolve(dist).toLowerCase()))
      throw new Fault("Guarda datos y TLS fuera de dist.");
  const cert = readRequired(config.cert, "el certificado TLS"),
    key = readRequired(config.key, "la clave TLS");
  const leaf = new X509Certificate(cert);
  if (
    !leaf.subjectAltName ||
    leaf.ca ||
    !leaf.checkPrivateKey(createPrivateKey(key)) ||
    !(isIP(url.hostname)
      ? leaf.checkIP(url.hostname)
      : leaf.checkHost(url.hostname, { subject: "never" })) ||
    Date.now() < Date.parse(leaf.validFrom) ||
    Date.now() >= Date.parse(leaf.validTo)
  )
    throw new Fault(
      "Comprueba el SAN, la fecha de validez y la clave del certificado TLS del servidor.",
    );
  return { url, bind: config.bind, data: config.data, tls: { cert, key } };
}

function issueCode(store: SQLiteStore, mode: "setup" | "recover", url: URL) {
  const code = secret();
  store.grant(mode, hash(code), Date.now());
  console.log("Código local de un uso válido 5 minutos en", url.origin, `\n${code}`);
}

function start() {
  const mode = process.argv[2];
  const config = configuration(mode);
  const { url, tls } = config;
  mkdirSync(config.data, { recursive: true, mode: 0o700 });
  const store = new SQLiteStore(join(config.data, "klipby.sqlite"));
  if (mode === "setup" || mode === "recover") {
    if (mode === "recover")
      console.log(
        "Se cerrarán las sesiones y se sustituirá al administrador. Si hay 10 activos se revocará al anterior propietario.",
      );
    issueCode(store, mode, url);
    store.close();
    return;
  }
  if (!existsSync(join(dist, "index.html"))) throw new Fault("Ejecuta npm run build primero.");
  const { app, shutdown } = api(store, url.origin, dist);
  const timeouts = { requestTimeout: 30000, headersTimeout: 10000 };
  const server = tls
    ? httpsServer({ ...tls, ...timeouts, minVersion: "TLSv1.2" }, app)
    : httpServer(timeouts, app);
  server.maxConnections = 128;
  server.on("error", (e) => {
    console.error("Comprueba IP, puerto ocupado y permisos.", "code" in e ? e.code : "TLS");
    process.exitCode = 1;
    shutdown();
    store.close();
  });
  const pidFile = join(config.data, "host.pid");
  const stopFile = join(config.data, `stop-${process.pid}`);
  let watcher: NodeJS.Timeout | undefined;
  const stop = () => {
    clearInterval(watcher);
    shutdown();
    server.close(() => {
      store.close();
      if (existsSync(pidFile) && readFileSync(pidFile, "utf8") === String(process.pid))
        unlinkSync(pidFile);
      if (existsSync(stopFile)) unlinkSync(stopFile);
    });
    server.closeAllConnections();
  };
  server.listen(Number(url.port || 443), config.bind, () => {
    writeFileSync(pidFile, String(process.pid));
    watcher = setInterval(() => {
      if (existsSync(stopFile)) stop();
    }, 1000);
    if (!tls) {
      console.log("Desarrollo local · Solo en este equipo · Datos en", config.data);
      if (store.needsSetup()) issueCode(store, "setup", url);
    }
    console.log("Klipby disponible en", url.origin);
  });
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
try {
  start();
} catch (error) {
  console.error(
    error instanceof Fault
      ? error.message
      : error instanceof SyntaxError || error instanceof z.ZodError
        ? "Configuración inválida. Comprueba el formato de klipby.example.json."
        : "No se pudo iniciar. Revisa los archivos TLS y el directorio de datos.",
    error instanceof Error && "code" in error ? error.code : "",
  );
  process.exitCode = 1;
}
