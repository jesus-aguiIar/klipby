# Verificar Klipby

1. Instala dependencias con `npm ci` y los navegadores de prueba con `npx playwright install chromium webkit`.
2. Ejecuta `npm run lint`, `npm run typecheck` y `npm run build`.
3. Sigue las [pruebas locales con emuladores](firebase.md#pruebas-locales) para ejecutar Vitest y Playwright con datos temporales. Sin los emuladores se omiten las pruebas de integración con Firebase.
4. Ejecuta `npm run build:static` y comprueba que `apps/web/static/dist` incluye `index.html`, `sw.js` y `_headers`. Publica únicamente el contenido de ese directorio.

En dos perfiles, entra con la misma cuenta de Google, guarda textos de prueba y comprueba que aparecen en ambos sentidos sin recargar. Repite tras desconectar y conectar la red. Cierra sesión, entra con otra cuenta y verifica el aislamiento. Activa la bóveda con la cuenta original y prueba la contraseña y la recuperación desde otro equipo. El proveedor de pruebas usa el emulador y no abre Google real.
