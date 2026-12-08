# Klipby

Guarda texto en un dispositivo, abre Klipby en otro vinculado y pulsa **Copiar**. Puedes usar un ordenador, una tableta o un teléfono con Android o iOS. Un servidor comparte un espacio con hasta diez instalaciones. La web cifra cada revisión en el navegador y el servidor conserva sobres individuales en SQLite. Funciona en una red privada sin Internet después de instalar las dependencias.

**Privacidad.** Usa un perfil exclusivo sin extensiones con acceso a Klipby. Activa la bóveda en cada dispositivo para proteger las claves locales frente a una copia del perfil. Mientras esté abierta, el texto sigue expuesto a software con permisos. [Qué protege el cifrado y cómo actuar ante un robo](docs/seguridad.md#qué-ocurre-si-alguien-se-lleva-los-datos).

## Proteger una instalación existente

Actualiza servidor y clientes conservando la dirección y los datos del sitio. Cierra las pestañas adicionales, comprueba la sincronización y abre **Ajustes → Bóveda cifrada → Activar bóveda**. Guarda la frase y la clave de recuperación fuera de ese navegador. Verifica que puedes desbloquear la copia y abrir tus clips. En instalaciones nuevas puedes elegir **Proteger con bóveda** antes de vincular. La [guía de migración y recuperación](docs/seguridad.md#bóveda-local-v2) explica el proceso, los cortes de conexión y los límites.

Abre el candado y elige **Bloquear bóveda** para bloquear las pestañas del perfil. El bloqueo automático se puede ajustar de 1 a 30 minutos. Para un texto de corta duración, elige **Sensible · 5 min** en el editor. Las copias que ya estén en el portapapeles del sistema siguen fuera del control de la app.

## Cliente para macOS

Con las herramientas de desarrollo de Apple instaladas ejecuta `npm run build:mac`. El resultado es `apps/macos/dist/Klipby.app`. Usa la dirección HTTPS de confianza y vincula la aplicación como otro dispositivo. No comparte las claves ni la sesión del navegador. Conserva el perfil anterior hasta comprobar que ha llegado el historial. La compilación predeterminada tiene firma local ad hoc. El acceso opcional al Llavero de protección de datos puede exigir una firma de desarrollo autorizada. Puedes seleccionar tu identidad de firma con `KLIPBY_SIGN_IDENTITY`. No ignores errores de certificado ni desactives las protecciones de macOS.

## Prueba rápida en este equipo

Desde la raíz del proyecto, ejecuta `npm ci` la primera vez y después `npm run dev`. Si no hay `klipby.json` ni `KLIPBY_CONFIG`, abre **http://127.0.0.1:43173** en el mismo equipo. Escribe un nombre y el código de la terminal. El código vence en cinco minutos. Para renovarlo antes del primer registro, detén el proceso con Ctrl+C, vuelve a ejecutar `npm run dev` y recarga la página.

Este modo HTTP escucha exclusivamente en la interfaz local. Guarda los datos en `.data/dev/klipby.sqlite` y usa cookies de desarrollo propias. En **Dispositivos → Generar enlace local** puedes obtener una invitación para otro perfil o navegador de este equipo. Un móvil que abra `127.0.0.1` se conectaría a sí mismo. El QR aparece cuando usas HTTPS con una dirección de la red local.

## Puesta en marcha en la red local

Usa Node.js 24 LTS actualizado (probado con 24.23.0), npm 11.20.0 y un navegador reciente con WebCrypto, IndexedDB y Web Locks. Windows necesita el certificado y la dirección reservada que describe la [guía de instalación](docs/windows-iphone.md). En PowerShell, desde esta carpeta, ejecuta el primer bloque una vez.

```powershell
npm ci
npm run build
Copy-Item klipby.example.json klipby.json
```

Edita la copia con tu origen, interfaz, certificado, clave y directorio de datos. Tras preparar HTTPS, genera el código en la terminal del PC e inicia el servicio.

```powershell
npm run setup
npm start
```

Visita el origen configurado también desde Windows, escribe un nombre y el código de un uso. Si vence, abre otra terminal en la carpeta, vuelve a ejecutar `npm run setup` y recarga. Una vez registrado el propietario, abre **Dispositivos → Vincular dispositivo**. Escanea el QR con la cámara del teléfono o copia el enlace. La invitación es de un solo uso y vence en cinco minutos. Solicita la vinculación y aprueba solo después de comparar ambas huellas. Mantén el dispositivo anterior abierto hasta completar el historial.

## Uso y mantenimiento

- Escribe, pega o pulsa **Pegar**. Guarda con el botón o Ctrl/⌘ + Enter. El máximo es 64 KiB UTF-8. La duración inicial es de 24 h y se puede cambiar en Ajustes. Editar o marcar favorito conserva el vencimiento.
- En los menús de duración, dispositivo y orden, usa las flechas o escribe el inicio de una opción. Pulsa Intro para elegir o Escape para cancelar.
- En **Ajustes → Apariencia** elige el tema del sistema, claro u oscuro y la densidad del historial. El botón de la cabecera alterna entre claro y oscuro. Los cambios se guardan en ese navegador.
- En Clips, pulsa `N` para ir al editor o `/` para buscar. `Esc` limpia la búsqueda. Puedes desactivar los atajos de una tecla en Ajustes. Los filtros permiten combinar favoritos, origen y enlaces, y ordenar por fecha o vencimiento.
- **Seleccionar** permite copiar varios textos en el orden visible, separados por saltos de línea. Cambiar filtros cancela la selección. Para vaciar el historial, entra en **Seleccionar** sin filtros ni clips marcados y elige **Vaciar historial**. Por defecto se propone conservar los favoritos. Los favoritos también caducan si tienen vencimiento.
- Al perder conexión, la copia local permite buscar, copiar y guardar pendientes. Abre la app con el servidor encendido para sincronizar. Pulsa la nube verde junto a la fecha de un clip para ver qué instalaciones han confirmado la copia de esa revisión. El portapapeles requiere interacción.
- Con el ejemplo, SQLite vive en `C:\Klipby\data\klipby.sqlite`. Detén el servicio antes de respaldar el directorio completo, incluidos los archivos auxiliares. Las claves privadas solo están en cada navegador. Una copia de la base por sí sola no permite recuperar los textos.
- Usa Ctrl+C en primer plano o los [scripts de Windows](docs/windows-iphone.md). Para actualizar, detén el servicio, conserva la configuración y los datos, instala con el lockfile, recompila, arranca y cierra todas las pestañas tras guardar. Vuelve a abrir la misma URL.

## Desarrollo

`npm run dev` compila y vigila el proceso Node. Si existe `klipby.json` o indicas `KLIPBY_CONFIG`, usa el origen HTTPS y los datos de esa configuración. Si hay un error en el archivo o en los certificados, el arranque se detiene. Al modificar la web vuelve a ejecutar `npm run build` y aplica la actualización del service worker. Para probar HTTPS por separado usa `KLIPBY_CONFIG` con otro directorio de datos y otro puerto. El host sirve exclusivamente el build. Pruebas de navegador requieren OpenSSL 3 en PATH para crear certificados temporales.

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium webkit
npm run test:e2e
```

Consulta [arquitectura y evolución](docs/arquitectura.md), [seguridad y recuperación](docs/seguridad.md) y [resultados y pruebas pendientes](docs/verificacion.md).
