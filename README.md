# Klipby

Abre Klipby con la misma cuenta de Google en cada equipo. Escribe o pega un texto y pulsa **Guardar**. El borrador de un clip nuevo se queda en el navegador. Al editar un clip, pulsa **Guardar** para aplicar los cambios. Cerrar el editor los descarta. Los clips guardados se sincronizan al recuperar la conexión y desbloquear la bóveda.

Klipby usa el primer idioma compatible del navegador. Puedes elegir español, inglés, francés, portugués o alemán en el selector de idioma de la cabecera, incluso antes de iniciar sesión. La elección se guarda en ese navegador. Si ninguno de tus idiomas está disponible, se usa inglés.

## Antes del primer despliegue con Google

1. En la versión actual exporta una copia cifrada desde **Ajustes** en cada equipo que tenga clips únicos. Comprueba que puedes abrir el archivo. Guarda la contraseña por separado.
2. Sigue la [guía de Firebase](docs/firebase.md). Publica las [reglas](firestore.rules) antes del sitio. Las reglas nuevas bloquean las rutas de la versión de prueba anterior.
3. Publica la web y vuelve a entrar con Google. Importa la copia en **Ajustes**. La cuenta usa su propia base local. Los datos de prueba no se trasladan ni se borran automáticamente.

## Seguridad y recuperación

Tus clips se guardan cifrados. Sin bóveda, basta con iniciar sesión en Google para leer el historial sincronizado. En **Ajustes → Activar bóveda** puedes añadir una contraseña de Klipby. La app vuelve a cifrar el historial y protege su clave con esa contraseña. Mantén Klipby abierto hasta que termine y desbloquea la bóveda en cada equipo. [Límites del cifrado](docs/seguridad.md).

**Para recuperar tus clips en un equipo nuevo**, entra con la misma cuenta de Google. Si activaste la bóveda, escribe su contraseña original o elige **Usar clave de recuperación**. Guarda esa clave fuera de Klipby. La contraseña que cambies después en un navegador sirve para desbloquear ese navegador. Si pierdes tanto la contraseña original como la clave de recuperación, Google por sí solo no puede abrir el historial protegido en un equipo nuevo.

## Copias cifradas

El archivo contiene los clips vigentes disponibles en el dispositivo, favoritos, sensibilidad, caducidades y el borrador guardado. Se omiten los vencidos y se conservan los duplicados deliberados hasta la cantidad que contenía el archivo. Si ya hay un borrador, se mantiene el actual. La contraseña de la copia es independiente de la bóveda. Para recuperar un borrador local necesitas el navegador donde lo escribiste o una copia que lo incluya. Las copias admiten hasta 64 MiB y 10 000 entradas.

## Alojamiento en Netlify

Desde la raíz ejecuta `npm ci` y `npm run build`. Publica **apps/web/dist** con sus cabeceras y archivos de caché en el mismo dominio HTTPS. Para el despliegue desde Git, `netlify.toml` selecciona `npm run build:static` y **apps/web/static/dist**. Configura las tres variables públicas de [.env.example](.env.example) en Netlify antes de compilar y publica [las reglas de Firestore](firestore.rules) en el proyecto de Klipby. Cuando aparezca una versión nueva pulsa **Actualizar ahora**. Solo se recarga la pestaña que confirmó el cambio. Si todavía ves el aviso sin botón, guarda la edición, cierra todas las pestañas de Klipby y la app instalada y vuelve a abrirla. Conserva los datos del sitio.

Puedes abrir directamente `/clips`, `/devices`, `/settings` o `/help`. El build incluye las reglas de Netlify en `_redirects`. La PWA también abre estas rutas sin conexión una vez que ha guardado la aplicación en caché.

Conserva un dominio HTTPS estable. Si vienes de localhost, exporta una copia cifrada antes de cambiar de dirección e impórtala en la nueva. Las bases de clips y borradores se conservan en su origen.

**Privacidad.** Usa un perfil exclusivo sin extensiones con acceso a Klipby. Activa la bóveda en cada dispositivo para proteger las claves locales frente a una copia del perfil. Mientras esté abierta, el texto sigue expuesto a software con permisos. [Qué protege el cifrado y cómo actuar ante un robo](docs/seguridad.md#qué-ocurre-si-alguien-se-lleva-los-datos).

## Desarrollo

Usa Node.js 24.15 o posterior. Ejecuta `npm ci` y `npm run dev` desde la raíz. Abre [la vista previa](http://127.0.0.1:43173). Usa el navegador para entrar con Google, también en el Mac. El contenedor nativo de macOS no admite esta ventana de acceso.

Las compilaciones de desarrollo y producción requieren las tres variables públicas de Firebase. Solo las pruebas aisladas usan la compilación sin conexión y sin autenticación. Consulta la [arquitectura](docs/arquitectura.md) y la [verificación](docs/verificacion.md).
