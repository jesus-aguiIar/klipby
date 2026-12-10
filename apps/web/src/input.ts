const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
export const modifier = apple ? "⌘" : "Ctrl";
export const touchInput =
  matchMedia("(pointer: coarse)").matches ||
  /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (apple && navigator.maxTouchPoints > 1);
export const pasteHint = touchInput
  ? "Mantén pulsado el campo y elige «Pegar»."
  : `Pulsa ${modifier} + V para pegar en el editor.`;
export const copyHint = touchInput
  ? "Mantén pulsado el texto y elige «Copiar»."
  : `Pulsa ${modifier} + C para copiar el texto seleccionado.`;
