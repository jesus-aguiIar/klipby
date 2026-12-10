# Activar Firebase en Klipby

## Proyecto y despliegue

1. Crea un proyecto independiente en la [consola de Firebase](https://console.firebase.google.com/) y registra una app web. Usa una base de datos de Firestore `(default)` en modo de producción. No compartas el proyecto ni las reglas con Veyra Notes.
2. En Authentication → Sign-in method activa **Google** y elige el correo de asistencia. Klipby no necesita el proveedor anónimo. Antes de desactivarlo, exporta cualquier historial de prueba que quieras conservar.
3. En Authentication → Settings → Authorized domains añade el dominio de tu despliegue, por ejemplo `klipby.netlify.app`. Para probar Google localmente añade el host local que vayas a utilizar.
4. En Firestore Database → Rules publica el contenido completo de [firestore.rules](../firestore.rules) en el proyecto nuevo. Alternativamente, desde la raíz, usa `firebase deploy --only firestore:rules --project TU_PROJECT_ID` con la CLI autenticada. Este comando sustituye las reglas de la base seleccionada. Nunca habilites lecturas o escrituras públicas.
5. Copia [.env.example](../.env.example) a `.env.local` en la raíz. Rellena las tres variables con los campos de la configuración de la app web. Repite los mismos valores en las variables del sitio en Netlify para la compilación. Mantén las claves privadas, credenciales de administración y contraseñas fuera del frontend.

| Campo de Firebase | Variable                 |
| ----------------- | ------------------------ |
| projectId         | VITE_FIREBASE_PROJECT_ID |
| apiKey            | VITE_FIREBASE_API_KEY    |
| appId             | VITE_FIREBASE_APP_ID     |

6. Ejecuta `npm run dev` o vuelve a desplegar en Netlify. El dominio de autenticación se forma con el ID de proyecto y `.firebaseapp.com`. Se necesita una compilación nueva si cambias las variables. Conserva el archivo generado `_headers`. Si falta una variable, la compilación se detiene.
7. Abre la misma cuenta en dos equipos. Guarda un clip en cada uno y comprueba que ambos aparecen sin recargar. Al cambiar de cuenta el historial debe cambiar. Prueba la recuperación antes de borrar datos locales.

## Claves y permisos

La sesión de Firebase Auth debe proceder de Google y su UID debe coincidir con la ruta `users/{uid}`. Los documentos de `clips` y `devices` contienen un sobre cifrado, una marca de tiempo y una versión de clave. Las reglas bloquean la enumeración de cuentas, el acceso anónimo, los datos con formato incorrecto y las escrituras de versiones obsoletas.

En modo `account`, el documento de la cuenta contiene la clave aleatoria de 256 bits. En `rotating`, mantiene la anterior y dos copias cifradas de la nueva, protegidas por contraseña y recuperación. Solo se permite pasar registros de la versión 0 a la 1. Cada documento se procesa en una transacción y se verifica. Una interrupción se reanuda con la misma clave nueva. En `vault`, el documento ya no contiene la clave en claro. La contraseña se deriva con PBKDF2-SHA-256, sal aleatoria y 600 000 iteraciones. Cada sobre usa AES-GCM y vincula el contexto del proyecto y usuario.

El SDK usa una caché en memoria. IndexedDB conserva la copia local por cuenta. El historial usa una escucha incremental por fecha y una transacción por escritura. El botón **Sincronizar** envía los cambios pendientes y aprovecha la escucha activa para recibir novedades. Al reconectar, la consulta parte de la última fecha procesada. La primera sincronización de un equipo descarga el historial disponible. La activación también requiere lecturas y escrituras por documento. Revisa el consumo antes de abrir el servicio al público.

## Pruebas locales

Instala las dependencias con `npm ci`. Con la CLI de Firebase y Java 21 disponibles, ejecuta desde la raíz en una terminal independiente:

```sh
firebase emulators:start --only auth,firestore --project demo-klipby
```

Desde otra terminal ejecuta en orden:

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:18080 npm test
KLIPBY_EMULATOR=1 npm run test:e2e
```

El proyecto de prueba usa Auth en 19099 y Firestore en 18080 sobre 127.0.0.1. La compilación de emulador sustituye la ventana externa de Google por una credencial simulada del emulador. No publiques ese directorio. El despliegue estático utiliza el proveedor de Google real.
