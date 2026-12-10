# Klipby

Abre Klipby con la misma cuenta de Google en cada equipo. Escribe o pega un texto y pulsa **Guardar**. Los borradores se quedan en el navegador. Los clips guardados se sincronizan al recuperar la conexión y desbloquear la bóveda.

## Antes del primer despliegue con Google

1. En la versión actual exporta una copia cifrada desde **Ajustes** en cada equipo que tenga clips únicos. Comprueba que puedes abrir el archivo. Guarda la contraseña por separado.
2. Sigue la [guía de Firebase](docs/firebase.md). Publica las [reglas](firestore.rules) antes del sitio. Las reglas nuevas bloquean las rutas de la versión de prueba anterior.
3. Publica la web y vuelve a entrar con Google. Importa la copia en **Ajustes**. La cuenta usa su propia base local. Los datos de prueba no se trasladan ni se borran automáticamente.

## Seguridad y recuperación

Sin bóveda, la cuenta da acceso al historial cifrado y a la clave. En **Ajustes → Activar bóveda**, crea una contraseña y guarda la clave de recuperación fuera del dispositivo. Klipby cambia la clave de todo el historial. Deja abierta la app hasta que termine. En cada equipo tendrás que abrir la bóveda para proteger también la copia local. [Límites del cifrado](docs/seguridad.md).

Al cambiar la contraseña local solo cambia el desbloqueo en ese navegador. Conserva la contraseña original o la clave de recuperación para equipos nuevos. Si olvidas ambas, Google por sí solo no puede recuperar los clips protegidos.

## Copias cifradas

El archivo contiene los clips vigentes disponibles en el dispositivo, favoritos, sensibilidad, caducidades y el borrador guardado. Se omiten los vencidos y se conservan los duplicados deliberados hasta la cantidad que contenía el archivo. Si ya hay un borrador, se mantiene el actual. Un borrador de edición se recupera como texto nuevo. La contraseña de la copia es independiente de la bóveda. La clave de recuperación solo sirve si conservas los datos de ese perfil. Las copias admiten hasta 64 MiB y 10 000 entradas.

## Alojamiento en Netlify

Desde la raíz ejecuta `npm ci` y `npm run build`. Publica **apps/web/dist** con sus cabeceras y archivos de caché en el mismo dominio HTTPS. Para el despliegue desde Git, `netlify.toml` selecciona `npm run build:static` y **apps/web/static/dist**. Configura las tres variables públicas de [.env.example](.env.example) en Netlify antes de compilar y publica [las reglas de Firestore](firestore.rules) en el proyecto de Klipby. Cuando aparezca una versión nueva pulsa **Actualizar ahora**. Solo se recarga la pestaña que confirmó el cambio. Si todavía ves el aviso sin botón, guarda la edición, cierra todas las pestañas de Klipby y la app instalada y vuelve a abrirla. Conserva los datos del sitio.

Conserva un dominio HTTPS estable. Si vienes de localhost, exporta una copia cifrada antes de cambiar de dirección e impórtala en la nueva. Las bases de clips y borradores se conservan en su origen.

**Privacidad.** Usa un perfil exclusivo sin extensiones con acceso a Klipby. Activa la bóveda en cada dispositivo para proteger las claves locales frente a una copia del perfil. Mientras esté abierta, el texto sigue expuesto a software con permisos. [Qué protege el cifrado y cómo actuar ante un robo](docs/seguridad.md#qué-ocurre-si-alguien-se-lleva-los-datos).

## Desarrollo

Usa Node.js 24.15 o posterior. Ejecuta `npm ci` y `npm run dev` desde la raíz. Abre [la vista previa](http://127.0.0.1:43173). Usa el navegador para entrar con Google, también en el Mac. El contenedor nativo de macOS no admite esta ventana de acceso.

Las compilaciones de desarrollo y producción requieren las tres variables públicas de Firebase. Solo las pruebas aisladas usan la compilación sin conexión y sin autenticación. Consulta la [arquitectura](docs/arquitectura.md) y la [verificación](docs/verificacion.md).
