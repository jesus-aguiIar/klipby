import { type Message, t } from "./i18n";
export class ApiError extends Error {}
const errors: Record<string, Message> = {
  backupChanged: "El historial cambió en otra pestaña. Cancela y revisa el contenido de nuevo.",
  backupSize: "El archivo supera el límite de 64 MiB. No se ha modificado el historial.",
  backupInvalid: "La contraseña no coincide o la copia está dañada. Tu historial sigue intacto.",
  backupIncomplete: "No se pudo verificar todo el historial. Revisa tus clips antes de continuar.",
  weakBackup: "Usa una contraseña con al menos 14 caracteres y 6 distintos.",
  locked: "La bóveda está bloqueada. Vuelve a abrir Klipby.",
  unsaved:
    "Hay cambios sin sincronizar. Espera a que se guarden y resuelve los conflictos antes de activar la bóveda.",
  tabs: "Cierra las demás pestañas de Klipby antes de continuar.",
  incomplete: "Faltan clips por recibir o verificar. Sincroniza el historial antes de continuar.",
  cloudPassword: "La contraseña o la clave de recuperación no coincide.",
  session: "Vuelve a iniciar sesión.",
  quota: "Se agotó el espacio. Libera espacio y reintenta.",
  invalid: "Revisa los datos ingresados.",
  identity: "No se pudo verificar la identidad local. Conserva los datos de este sitio.",
  conflict: "El clip cambió. Vuelve a sincronizar.",
  corrupt: "No se pudo verificar un clip. Conserva tus datos y revisa la copia cifrada.",
  draft: "Otra pestaña cambió el borrador. Conserva el texto y revisa esa pestaña.",
  expired: "El clip ya caducó.",
  storage: "No se pudo abrir el almacenamiento. Revisa los permisos y la navegación privada.",
};
export function message(e: unknown) {
  if (e instanceof ApiError) return t(errors[e.message] ?? "Revisa los datos y vuelve a intentarlo.");
  if (e instanceof DOMException && e.name === "QuotaExceededError") return t(errors.quota);
  if (e instanceof TypeError || (e instanceof DOMException && e.name === "TimeoutError"))
    return t("No se pudo completar la operación. Revisa la conexión y vuelve a intentarlo.");
  return t("La operación falló. Revisa el almacenamiento y la versión de la aplicación.");
}
