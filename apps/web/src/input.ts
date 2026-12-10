import { t } from "./i18n";

const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
export const modifier = apple ? "⌘" : "Ctrl";
export const touchInput =
  matchMedia("(pointer: coarse)").matches ||
  /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (apple && navigator.maxTouchPoints > 1);
export const pasteHint = () =>
  touchInput
    ? t("Mantén pulsado el campo y elige «Pegar».")
    : t("Pulsa {modifier} + V para pegar en el editor.", { modifier });
export const copyHint = () =>
  touchInput
    ? t("Mantén pulsado el texto y elige «Copiar».")
    : t("Pulsa {modifier} + C para copiar el texto seleccionado.", { modifier });
