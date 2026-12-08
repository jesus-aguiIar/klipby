import { type Keys, signChallenge, signRequest } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import { z } from "zod";

export class ApiError extends Error {}
async function send(
  action: string,
  body: string,
  headers: Record<string, string> = {},
  signal = AbortSignal.timeout(12000),
) {
  const response = await fetch(`/api/v1/${action}`, {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    headers: { "Content-Type": "application/json", "X-Klipby": "1", ...headers },
    body,
    signal,
  });
  if (!response.ok)
    throw new ApiError(z.object({ error: z.string() }).parse(await response.json()).error);
  return response;
}
export async function post<T>(action: string, schema: z.ZodType<T>, body: unknown = {}) {
  const response = await send(action, JSON.stringify(body));
  return schema.parse(await response.json());
}
export function deviceApi({ keys, space }: { keys: Keys; space: string }) {
  async function signed(action: string, body: unknown, signal?: AbortSignal) {
    const raw = typeof body === "string" ? body : JSON.stringify(body);
    const { nonce } = await post("proof", p.requestNonce);
    const signature = await signRequest(keys, space, location.origin, nonce, action, raw);
    return send(action, raw, { "X-Klipby-Nonce": nonce, "X-Klipby-Proof": signature }, signal);
  }
  async function request<T>(action: string, schema: z.ZodType<T>, body: unknown = {}) {
    return schema.parse(await (await signed(action, body)).json());
  }
  async function events(signal: AbortSignal, onChange: () => void) {
    const response = await signed("events", {}, signal);
    const reader = response.body?.getReader();
    if (!reader) throw new ApiError("server");
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const parts = (buffer + decoder.decode(value, { stream: true })).split("\n\n");
      buffer = parts.pop() ?? "";
      if (parts.some((line) => line.startsWith("data: "))) onChange();
    }
  }
  return {
    post: request,
    mutate: (action: string, body?: unknown) => request(action, p.ok, body),
    events,
  };
}
export type DeviceApi = ReturnType<typeof deviceApi>;
export const mutate = (action: string, body?: unknown) => post(action, p.ok, body);
export async function authenticate(keys: Keys, space: string) {
  const challenge = await post("challenge", p.challenge, { device: keys.identity.id });
  const signature = await signChallenge(challenge, keys, location.origin, space);
  await mutate("login", { signature });
}
export async function directory(keys: Keys, space: string) {
  const api = deviceApi({ keys, space });
  let info: p.Directory | undefined;
  try {
    info = await api.post("directory", p.directory);
    if (info.selfId !== keys.identity.id) info = undefined;
  } catch (e) {
    if (!(e instanceof ApiError && e.message === "session")) throw e;
  }
  if (!info) {
    await authenticate(keys, space);
    info = await api.post("directory", p.directory);
  }
  if (info.space !== space || info.selfId !== keys.identity.id) throw new ApiError("identity");
  return info;
}
const errors: Record<string, string> = {
  offlineLogin: "Necesitas conexión con el servidor para volver a iniciar sesión.",
  locked: "La bóveda está bloqueada. Vuelve a abrir Klipby.",
  unsaved:
    "Hay cambios sin sincronizar. Espera a que se guarden y resuelve los conflictos antes de activar la bóveda.",
  tabs: "Cierra las demás pestañas de Klipby antes de continuar.",
  incomplete: "Faltan clips por recibir o verificar. Sincroniza el historial antes de continuar.",
  proof: "No se pudo verificar la solicitud. Actualiza Klipby y vuelve a intentarlo.",
  session: "Vuelve a iniciar sesión.",
  quota: "Se agotó el espacio. Libera espacio y reintenta.",
  unlinked: "Solicitud rechazada, vencida o desconocida. Solicita otro código.",
  pending: "Esperando la aprobación del propietario…",
  revoked: "El propietario revocó este dispositivo.",
  rate: "Demasiados intentos. Espera un minuto.",
  invalidCode: "Código inválido, vencido o ya utilizado.",
  capacity: "Se alcanzó el límite de dispositivos. Revoca uno antes de continuar.",
  invalid: "Revisa los datos ingresados.",
  identity: "Las claves o el servidor cambiaron. Comprueba el origen y la identidad.",
  conflict: "El clip cambió. Vuelve a sincronizar.",
  limit: "Se alcanzó el límite de solicitudes.",
  duplicate: "Esta identidad ya está registrada.",
  server: "El servidor encontró un error. Comprueba el espacio disponible.",
  corrupt: "No se pudo verificar un clip. Reintenta la descarga desde Ajustes.",
  busy: "Este clip ya tiene un cambio pendiente en otra pestaña.",
  draft: "Otra pestaña cambió el borrador. Conserva el texto y revisa esa pestaña.",
  expired: "El clip ya caducó.",
  storage: "No se pudo abrir el almacenamiento. Revisa los permisos y la navegación privada.",
};
export function message(e: unknown) {
  if (e instanceof ApiError)
    return errors[e.message] ?? "El servidor rechazó la solicitud. Comprueba la versión y los permisos.";
  if (e instanceof DOMException && e.name === "QuotaExceededError") return errors.quota;
  if (e instanceof TypeError || (e instanceof DOMException && e.name === "TimeoutError"))
    return "Sin conexión al servidor. Comprueba la red, el certificado y que el servidor esté encendido.";
  return "La operación falló. Revisa el almacenamiento y la versión de la aplicación.";
}
