# Seguridad de Klipby

## Cuenta y bóveda

Sin bóveda, los clips se cifran en el navegador y la clave se guarda junto a la cuenta en Firestore. Las reglas limitan el acceso de clientes. Una sesión de Google válida de esa cuenta o un administrador con permisos suficientes puede leer la clave y los clips. No se ofrece cifrado de extremo a extremo en este modo.

La bóveda genera otra clave y vuelve a cifrar los clips y los nombres de dispositivo. La clave anterior se retira al terminar. Esto no protege copias anteriores, datos ya leídos ni equipos desconectados que todavía conserven su copia previa. Abre cada equipo y completa el desbloqueo. Si una interrupción deja el cambio a medias, vuelve a abrir Klipby con conexión y sigue el aviso. Hasta terminar, la cuenta conserva la clave anterior.

La recuperación requiere la misma cuenta y la contraseña original o el código de recuperación. Nunca uses el token de sesión como clave. Una sesión robada aún permite dañar documentos. Las reglas no garantizan la integridad de un cliente comprometido ni impiden el acceso administrativo mediante IAM. Los identificadores, tamaños y fechas son visibles para Firebase.

## Copias cifradas

La exportación cifra y autentica el contenido completo con AES-256-GCM. El encabezado incluye la marca versionada `KLIPBY-1` seguida de un salto de línea, una sal aleatoria de 24 bytes y un IV aleatorio de 12 bytes. La marca es dato adicional autenticado. La contraseña normalizada en NFC deriva la clave por PBKDF2-HMAC-SHA-256 con 600 000 iteraciones. Cada exportación genera sal e IV nuevos. El tamaño aproximado queda visible. El archivo excluye claves de instalación, credenciales, accesos rápidos y sesiones. Alguien con el archivo puede intentar adivinar su contraseña sin conexión. Elige una contraseña larga y única.

La importación comprueba autenticidad y formato antes de mostrar el resumen. Compara contenido, favorito, sensibilidad y vencimiento para evitar duplicar una restauración. Si el borrador de destino está ocupado, conserva el actual. Las copias externas sobreviven a los borrados del historial. Un archivo puede contener clips sensibles hasta después de su caducidad, aunque Klipby omita su restauración al vencer. Protege y retira los archivos antiguos cuando corresponda.

## Qué ocurre si alguien se lleva los datos

Una copia del navegador sin bóveda puede contener claves utilizables. Cerrar sesión no borra el historial local. Usa la bóveda en cada equipo, limita los permisos de extensiones y revisa las sesiones de Google si pierdes un equipo. Una extensión con acceso al documento, software con permisos elevados o una versión maliciosa del sitio pueden acceder al texto durante el uso.
