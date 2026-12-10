# Arquitectura y evolución

React escribe primero en IndexedDB cifrada. Una pestaña por origen coordina la conexión con Firebase mediante Web Locks. `direct.ts` carga el vínculo local, `cloud.ts` gestiona acceso y autorizaciones y `cloudSync.ts` escucha los cambios en Firestore y envía las revisiones pendientes. `replica.ts` combina versiones y vuelve a cifrar cada clip para la instalación. El alojamiento sirve archivos estáticos. Consulta la [configuración y el protocolo](firebase.md). Las copias portables se procesan en `backup.ts`. Importar crea identificadores nuevos y respeta los vencimientos.

`browser.ts` registra la instalación local. `Sync` prepara un sobre para su propia clave. La transacción comprueba identidad, revisión y versión del borrador. La activación posterior de la bóveda verifica cada copia y cambia el directorio y los sobres en una transacción. Se mantienen las claves públicas de autores anteriores para verificar las revisiones históricas. Una preparación local interrumpida se descarta al iniciar. El cambio de clave en la nube se reanuda desde los registros pendientes.

## Ejecución

El navegador ejecuta la aplicación. El proceso de desarrollo sirve la compilación en 127.0.0.1 y aplica las cabeceras del sitio. Netlify publica la carpeta estática. El service worker guarda la interfaz para su uso sin conexión.

GoogleGate aísla la base local por proyecto y UID. Los archivos importados se incorporan al historial de esa cuenta. La sincronización usa Firebase Auth para identificar al participante y las reglas de Firestore para controlar el acceso. La clave compartida cifra el contenido antes de subirlo. Los dispositivos pueden recibir cambios en momentos distintos. El borrador y la contraseña de la bóveda permanecen en cada dispositivo.
