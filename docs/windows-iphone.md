# Windows e iPhone

## Elegir la dirección y preparar TLS

1. Instala Node 24 LTS con npm 11. Usa la cuenta habitual del PC para el servidor. Para mkcert, utiliza el ejecutable oficial de Windows y verifica su procedencia. Es una herramienta de desarrollo adecuada para una instalación personal bajo tu control. [Proyecto mkcert](https://github.com/FiloSottile/mkcert)
2. Consulta `ipconfig`. Reserva la IPv4 del PC en DHCP. Usaremos como ejemplo `192.168.1.30`, puerto `8443`. Cambia el ejemplo en todos los pasos. También puedes usar un nombre que tu DNS local resuelva desde ambos dispositivos, incluyéndolo en el certificado y en el origen. El campo bind siempre es la IP privada de la interfaz. Evita la red de invitados.
3. Guarda TLS y datos en directorios privados del usuario, fuera de la carpeta del proyecto y de carpetas sincronizadas. El ejemplo usa C:\Klipby. Elige una ruta de usuario si Windows limita la creación de carpetas en C:\. Concede acceso solo a tu cuenta y administradores de confianza. Ejecuta los siguientes comandos en el PC. **mkcert -install** crea una autoridad local y solicita instalar su confianza. Revisa y autoriza tú ese cambio.

```powershell
New-Item -ItemType Directory -Force C:\Klipby\tls, C:\Klipby\data
mkcert -install
mkcert -cert-file C:\Klipby\tls\lan.pem -key-file C:\Klipby\tls\lan-key.pem 192.168.1.30
$caDir = mkcert -CAROOT
certutil -decode "$caDir\rootCA.pem" C:\Klipby\tls\Klipby-CA.cer
Get-FileHash -Algorithm SHA256 C:\Klipby\tls\Klipby-CA.cer
```

El último argumento de mkcert crea el SAN de IP. Para usar además un nombre, añade por ejemplo `clips.home.arpa` solo si ya lo configuraste en tu DNS. Elige una dirección canónica sin ruta ni barra al final. En klipby.json usa barras / o duplica cada barra inversa. La clave del servidor es lan-key.pem. **rootCA-key.pem debe permanecer protegida y fuera del servidor web, del repositorio y de cualquier transferencia**. Conserva el CAROOT protegido para renovar. La autoridad permite emitir certificados de otros sitios.

## Confiar desde el iPhone

1. Transfiere exclusivamente **Klipby-CA.cer** por un canal privado controlado, por ejemplo una unidad USB accesible desde Archivos. Para comprobar el archivo DER, compara su SHA-256 con el que ves directamente en la terminal del PC. Puedes usar Atajos en el iPhone para seleccionar el archivo y generar su hash SHA-256, o un segundo equipo confiable. Si difiere, detén la instalación. No uses como única referencia una página de la LAN.
2. Abre el certificado, acepta la descarga del perfil y ve a **Ajustes → General → VPN y gestión de dispositivos** o **Perfil descargado**. Revisa el nombre, instala y confirma con el código del iPhone. Activa la confianza SSL de esa raíz en **Ajustes → General → Información → Ajustes de confianza de certificados**. La activación manual es independiente de instalar el perfil. [Instrucciones de Apple](https://support.apple.com/en-ie/102390)
3. Con el servidor arrancado, visita la URL canónica en Safari. Comprueba que se abre sin advertencias. Para instalar la PWA toca **Compartir → Añadir a pantalla de inicio**. Ábrela desde el icono y vincula allí. Si el QR abre Safari, puedes pegar el enlace completo en el campo de invitación de la PWA. Safari y la aplicación instalada pueden tener almacenamientos distintos. [Instalación PWA](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)
4. Desde el PC vinculado genera el QR, da nombre al iPhone y compara todos los bloques de la huella en las dos pantallas antes de aprobar. La invitación dura cinco minutos. Comprueba la llegada del historial con otro cliente activo.

Para renovar, detén el servicio, emite un nuevo certificado con el mismo SAN y la misma CA, sustituye las rutas de hoja y clave y arranca de nuevo. La rotación de la CA exige repetir la comprobación e instalar la nueva raíz. Para retirar la confianza elimina el perfil del iPhone desde VPN y gestión de dispositivos y ejecuta `mkcert -uninstall` en Windows cuando ningún otro proyecto necesite esa CA. Comprueba los demás dispositivos donde la instalaste. Cambiar esquema, nombre o puerto crea otro origen y puede exigir vincular de nuevo. Una IP nueva puede invalidar el SAN y la escucha.

## Operación y diagnóstico

Inicia en primer plano con `npm start` y detén con Ctrl+C. Para segundo plano, con klipby.json en la raíz y rutas absolutas, ejecuta desde la carpeta del proyecto.

```powershell
.\scripts\Start-Klipby.ps1
.\scripts\Stop-Klipby.ps1
```

Son alternativas para arrancar y detener. El proceso genera host.pid y reconoce una solicitud local de parada en el directorio de datos. El script de inicio escribe host.log y host-error.log ahí. Si la política de PowerShell requiere firma, usa scripts firmados o el arranque en primer plano. Para iniciar al entrar en Windows crea una tarea en el Programador de tareas, con tu usuario, sin privilegios elevados, desencadenador **Al iniciar sesión**, programa `powershell.exe`, argumentos `-NoProfile -File "C:\ruta\klipby\scripts\Start-Klipby.ps1"` y directorio inicial la raíz del proyecto. Configura un retraso si la red tarda en estar lista.

Si hace falta permitir la entrada, revisa esta regla y aplícala voluntariamente en una terminal con privilegios para gestionar el firewall. Limítala al perfil privado, interfaz y subred local. Mantén cerrados el router y UPnP.

```powershell
New-NetFirewallRule -DisplayName "Klipby LAN" -Direction Inbound -Action Allow -Protocol TCP -LocalAddress 192.168.1.30 -LocalPort 8443 -Profile Private -RemoteAddress LocalSubnet
```

Para retirar solo esa regla usa `Remove-NetFirewallRule -DisplayName "Klipby LAN"`.

| Síntoma                           | Comprobación                                                                                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| EADDRINUSE                        | Revisa `Get-NetTCPConnection -LocalPort 8443` y detén la instancia anterior.                                                                        |
| EADDRNOTAVAIL o PC inaccesible    | Verifica encendido, suspensión, IPv4, reserva DHCP y bind. Prueba `Test-NetConnection 192.168.1.30 -Port 8443` desde otro Windows de la LAN.        |
| Solo falla en el teléfono         | Revisa Wi-Fi privada, aislamiento entre clientes, VPN, permisos de red local del navegador y perfil privado del firewall.                           |
| Aviso TLS o falta el modo offline | Comprueba reloj, SAN, vencimiento, raíz instalada y confianza completa. Consulta Ajustes → Diagnóstico.                                             |
| Se pide vincular otra vez         | Comprueba URL exacta, navegador, instalación, navegación privada y si iOS liberó datos. Usa la identidad anterior si existe o una invitación nueva. |
| Pendientes o historial incompleto | Abre el PC y un cliente con las claves originales. Comprueba espacio local, cuota del servidor y permisos. Reintenta desde Ajustes.                 |
