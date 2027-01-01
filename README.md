# My Dock

Dock de islas para Windows hecho con [Tauri 2](https://v2.tauri.app/) + React: píldoras superiores (reloj, calendario, clima, sistema, música, luz Hue, juegos, productividad, portapapeles, notificaciones, paquetes y gastos), barra de apps inferior o barra de tareas propia, barra superior como la de Ubuntu, isla de actividad, isla de notificaciones y un buscador que sustituye al de Windows (tecla Windows o `Ctrl+Alt+Espacio`). La UI corre sobre WebView2 con un backend en Rust ([src-tauri/](src-tauri/)), y un helper nativo en .NET ([helper/](helper/)) lee notificaciones, multimedia, ventana activa, apps instaladas, portapapeles, privacidad y estadísticas del sistema.

![Barra superior con píldoras y barra de apps](docs/screenshots/dock.jpg)

| Reproductor | Calendario |
| --- | --- |
| ![Píldora del reproductor abierta](docs/screenshots/player.jpg) | ![Píldora del calendario abierta](docs/screenshots/calendar.jpg) |
| **Isla de notificaciones** | **Buscador** |
| ![Notificación en la isla central](docs/screenshots/toast.jpg) | ![Buscador con "nota": una app, un archivo, acciones del dock y la web](docs/screenshots/search.jpg) |

<details>
<summary>Configuración › Píldoras</summary>

![Configuración de las píldoras: orden, zona y visibilidad](docs/screenshots/settings.jpg)

</details>

> Capturas hechas con datos de demostración.

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm run desktop:tauri` | Vite + la app de Tauri en modo desarrollo (recarga en caliente; los cambios en Rust recompilan y reinician) |
| `npm run dist:tauri` | Genera el instalador NSIS en `src-tauri\target\release\bundle\nsis` |
| `npm run build` | Comprueba los tipos y compila la UI en `dist/` |
| `npm run lint` | ESLint |
| `cd src-tauri; cargo test --lib` | Pruebas del backend (las marcadas `#[ignore]` leen el sistema real) |
| `helper/build.ps1` | Compila el helper .NET en `helper/bin` (necesario antes de `dist:tauri`) |
| `npm run bits -- SplitText Aurora` | Copia componentes de [React Bits](https://reactbits.dev) en `src/components/react-bits/` e instala sus dependencias (variante TS + Tailwind por defecto; `--dry-run` para ver qué haría) |

## Puesta en marcha

### Requisitos

- Windows 10 (19041 / 2004) o Windows 11. WebView2 ya viene con Windows; si falta, el instalador lo descarga.
- Node.js 22.12+ (o 20.19+), lo que pide Vite 8.
- [Rust](https://rustup.rs/) 1.92+ con el toolchain MSVC (y las *Build Tools* de Visual Studio con "Desarrollo para el escritorio con C++").
- **.NET SDK 8** o posterior para compilar el helper. El helper se publica *framework-dependent*, así que el equipo donde se ejecute necesita el **runtime de .NET 8** (también vale para la app instalada).
- **Modo de desarrollador** de Windows activado, solo para registrar la identidad del helper (ver más abajo): *Configuración › Sistema › Para programadores* (en Windows 10: *Actualización y seguridad › Para programadores*).

### Primera vez

```powershell
npm install
.\helper\build.ps1               # compila el helper en helper\bin
.\helper\register-identity.ps1   # una sola vez: identidad para leer notificaciones
npm run desktop:tauri
```

Sin el helper el dock arranca igual, pero sin notificaciones, multimedia, barra de apps ni el resto de datos del sistema. Sin la identidad todo funciona salvo la lectura de notificaciones de Windows.

## Arquitectura

[src/lib/tauri-bridge.ts](src/lib/tauri-bridge.ts) define `window.dockApi` sobre los comandos y eventos de Tauri; el resto de la UI solo habla con esa API ([src/types/dock-api.d.ts](src/types/dock-api.d.ts)).

| Módulo | Qué hace |
| --- | --- |
| [lib.rs](src-tauri/src/lib.rs) | Ventanas, comandos y arranque |
| [helper.rs](src-tauri/src/helper.rs) | Lanza el helper y reparte sus mensajes |
| [click_through.rs](src-tauri/src/click_through.rs) | Clics que atraviesan el dock fuera de las islas |
| [media.rs](src-tauri/src/media.rs) | Multimedia, volumen, privacidad y monitor del sistema |
| [notifications.rs](src-tauri/src/notifications.rs), [remote.rs](src-tauri/src/remote.rs) | Notificaciones de Windows y de la red local |
| [alert.rs](src-tauri/src/alert.rs) | Tarjeta de movimientos del banco en el centro de la pantalla |
| [expenses.rs](src-tauri/src/expenses.rs) | Guardar tus gastos en un CSV para Excel |
| [apps.rs](src-tauri/src/apps.rs), [clipboard.rs](src-tauri/src/clipboard.rs) | Barra de apps e historial del portapapeles |
| [shortcuts.rs](src-tauri/src/shortcuts.rs), [display.rs](src-tauri/src/display.rs) | Atajos globales y monitor del dock |
| [window_layer.rs](src-tauri/src/window_layer.rs) | Ponerse detrás de la ventana que tapa las islas o de una en pantalla completa (las barras y la ventana del escritorio), y volver encima tras Win+D |
| [desk.rs](src-tauri/src/desk.rs) | La ventana del escritorio en el monitor principal: la barra superior, los widgets y la barra de tareas principal en una sola, qué ventanas pisan los widgets y las franjas que reservan las barras |
| [desktop_widgets.rs](src-tauri/src/desktop_widgets.rs) | Dónde van los widgets del escritorio en el monitor principal |
| [settings_window.rs](src-tauri/src/settings_window.rs) | La ventana de Configuración, aparte del dock, en el monitor principal ([settings-link.ts](src/lib/settings-link.ts) la mantiene al día con el dock) |
| [games.rs](src-tauri/src/games.rs) | Juegos de Steam, Epic y GOG |
| [taskbar.rs](src-tauri/src/taskbar.rs) | Barra de tareas propia, en lugar de la de Windows (3.9) |
| [thumbnails.rs](src-tauri/src/thumbnails.rs) | Vistas previas de las ventanas en la barra de tareas (3.9) |
| [open_with.rs](src-tauri/src/open_with.rs) | Abrir archivos soltados en la barra de tareas con una app (3.9) |
| [tray_icons.rs](src-tauri/src/tray_icons.rs) | Iconos de la bandeja de Windows en la barra de tareas (3.9) |
| [win_keys.rs](src-tauri/src/win_keys.rs) | La tecla Windows: Win+1…9 para las apps de la barra de tareas (3.9) y Win, Win+S y Win+Q para el buscador |
| [topbar.rs](src-tauri/src/topbar.rs) | La [barra superior](#barra-superior), como la de Ubuntu: su sitio en la ventana del escritorio, la franja que reserva y el teclado, los escritorios y la red |
| [quick.rs](src-tauri/src/quick.rs) | Sus ajustes rápidos: idioma del teclado, escritorios virtuales, red, Wi-Fi y Bluetooth, salida y micrófono, modo oscuro de Windows |
| [wallpaper.rs](src-tauri/src/wallpaper.rs) | La captura del fondo de pantalla para el tema [Vidrio Esmerilado](#tema-vidrio-esmerilado) |
| [search.rs](src-tauri/src/search.rs), [search_index.rs](src-tauri/src/search_index.rs), [search_watch.rs](src-tauri/src/search_watch.rs) | Buscador: índice propio de archivos (de todos los discos) y programas, qué discos hay y qué cambió, y abrir lo que encuentra |
| [hue.rs](src-tauri/src/hue.rs) | Servicio de la luz Hue |
| [tray.rs](src-tauri/src/tray.rs) | Icono en la bandeja del sistema |
| [store.rs](src-tauri/src/store.rs), [single_instance.rs](src-tauri/src/single_instance.rs) | Ajustes y una sola instancia |

### Instalación y datos

- `dist:tauri` empaqueta el helper de `helper\bin` y `hue\*.py` (ver [tauri.bundle.conf.json](src-tauri/tauri.bundle.conf.json)), así que compila antes el helper. Va aparte de [tauri.conf.json](src-tauri/tauri.conf.json) para que `desktop:tauri` funcione sin el helper compilado.
- Se instala como *My Dock* (`com.mydock.app`) en `%LOCALAPPDATA%\My Dock`, con su acceso directo e inicio con Windows. Al desinstalarla se quita también su inicio con Windows.
- Los datos (ajustes, iconos de las notificaciones, token de las notificaciones de la red local, monitor, barra de tareas, buscador y escenas de Hue) van en `%APPDATA%\My Dock`. La primera vez que falta un archivo se copia de la carpeta de una versión anterior, si lo tiene: `%APPDATA%\my-dock-tauri-spike` (cuando esta versión era una prueba) y, si no, `%APPDATA%\my-dock` (la de Electron). Esas carpetas no se tocan.
- Antes de esta versión se instalaba como *My Dock Tauri* (`com.mydock.tauri`): es otra app para Windows, así que hay que desinstalarla aparte (*Configuración de Windows › Aplicaciones*). Después, vuelve a registrar la identidad del helper en *Configuración › Notificaciones*, porque apuntaba a su carpeta.
- En desarrollo, `desktop:tauri` cierra un dock que ya esté abierto y ocupa su lugar; el inicio con Windows solo se puede activar en la versión instalada.
- Instalador: 7,3 MB; instalado: 38 MB (25 MB son el helper .NET). `.\scripts\measure-memory.ps1` suma la memoria de todo el árbol de procesos del dock (WebView2, el helper y Python).

### Actualizaciones

El dock se actualiza solo desde [GitHub Releases](https://github.com/ConfleisX01/My-Dock/releases) ([updater.rs](src-tauri/src/updater.rs), `tauri-plugin-updater`). Comprueba al arrancar y cada 6 horas, descarga la versión nueva en segundo plano y la isla de actividad avisa: «Actualización lista · Reiniciar». Al pulsarla, el dock se cierra de forma ordenada (ajustes, barra de tareas de Windows, helper y Hue), el instalador hace su trabajo y lo vuelve a abrir. En *Configuración › Inicio y actualizaciones* se ve la versión instalada, se busca a mano y se desactiva la comprobación automática.

**Publicar una versión:**

1. Sube la versión en `package.json` (`npm version 1.3.0 --no-git-tag-version`), haz commit y push.
2. Crea y sube la etiqueta igual a esa versión: `git tag v1.3.0 && git push origin v1.3.0`.
3. [release.yml](.github/workflows/release.yml) compila el helper y el instalador en GitHub Actions, los firma y publica la versión con `latest.json`, que es lo que consultan los docks instalados.

**Clave de firma:** el actualizador solo instala lo firmado con la clave privada cuya parte pública está en [tauri.conf.json](src-tauri/tauri.conf.json) (`plugins.updater.pubkey`). La privada está en `%USERPROFILE%\.tauri\my-dock.key` (sin contraseña) y nunca va al repositorio. GitHub Actions la lee del secreto `TAURI_SIGNING_PRIVATE_KEY` (*Settings › Secrets and variables › Actions*). **Guarda una copia de la clave:** sin ella, los docks instalados no aceptarán más actualizaciones y habría que reinstalarlos a mano con una clave nueva.

`dist:tauri` compila sin firmar (no necesita la clave). Para probar en local lo mismo que hace GitHub Actions, con la firma y los archivos del actualizador: define `TAURI_SIGNING_PRIVATE_KEY` con el contenido de la clave y añade `--config src-tauri/tauri.release.conf.json`.

## Helper nativo

`NotificationHelper.exe` ([helper/](helper/)) es un proceso de consola en C# que el dock lanza con `--all`: un solo proceso con todos los módulos funcionando a la vez. Se comunica por líneas JSON en stdout (cada mensaje lleva `source` con su módulo) y recibe órdenes por stdin con el módulo delante (`media toggle`, `notifications remove 12`…). Si el dock se cierra, stdin se cierra y el helper termina solo.

| Módulo | Archivo | Qué hace |
| --- | --- | --- |
| `notifications` | [NotificationsMode.cs](helper/NotificationsMode.cs) | Lee y descarta notificaciones del centro de Windows (necesita identidad) |
| `media` | [MediaMode.cs](helper/MediaMode.cs), [AudioVolume.cs](helper/AudioVolume.cs), [PrivacyWatcher.cs](helper/PrivacyWatcher.cs), [SystemStats.cs](helper/SystemStats.cs) | Lo que suena y sus controles, volumen y salida de audio, uso de micrófono y cámara, CPU/RAM/GPU/red |
| `window` | [WindowMode.cs](helper/WindowMode.cs) | Ventana activa y pantalla completa, para colocar el dock |
| `apps` | [AppsMode.cs](helper/AppsMode.cs), [RunningApps.cs](helper/RunningApps.cs) | Apps instaladas con su icono, ventanas abiertas y traerlas al frente |
| `clipboard` | [ClipboardMode.cs](helper/ClipboardMode.cs) | Cambios del portapapeles y pegar (respeta las exclusiones de los gestores de contraseñas) |

### Compilar

```powershell
.\helper\build.ps1
```

Ejecuta `dotnet publish -c Release -r win-x64 --self-contained false` hacia `helper\bin`. Antes cierra los `NotificationHelper.exe` que estén bloqueando la carpeta, pero si el dock sigue abierto los vuelve a lanzar: **cierra el dock antes de compilar**. `npm run dist:tauri` empaqueta lo que haya en `helper\bin`, así que compílalo antes de generar el instalador.

Si tu SDK es más nuevo y no tienes el runtime 8, cambia el `TargetFramework` de [NotificationHelper.csproj](helper/NotificationHelper.csproj) (por ejemplo a `net9.0-windows10.0.19041.0`).

### Identidad de paquete (notificaciones)

Windows solo deja leer el centro de notificaciones (`UserNotificationListener`) a apps con **identidad de paquete**. Para no tener que empaquetar el helper como MSIX se registra un *sparse package*: [AppxManifest.xml](helper/AppxManifest.xml) declara la identidad `MyDock.NotificationHelper` con la capacidad `userNotificationListener` y apunta a la carpeta donde está el `.exe`.

- **En desarrollo:** `.\helper\register-identity.ps1` (registra `helper\bin`). Puedes lanzarlo desde PowerShell 7: se relanza solo en Windows PowerShell 5.1, que es el que tiene `Add-AppxPackage`.
- **Desde el dock** (también en la app instalada): *Configuración › Notificaciones › Registrar identidad*. Ejecuta el mismo script contra la carpeta del helper que corresponda y reinicia el helper al terminar.
- Volver a compilar **no** obliga a registrarla otra vez; mover la carpeta del helper o instalar en otra ruta, sí. La identidad solo puede apuntar a una carpeta: registrarla desde la app instalada se la quita a `helper\bin`.
- La primera vez, Windows pide permiso para acceder a las notificaciones. Si lo deniegas, se cambia en *Configuración de Windows › Privacidad › Notificaciones*.
- Para quitarla: `Get-AppxPackage -Name MyDock.NotificationHelper | Remove-AppxPackage`.

### Diagnóstico

El estado del lector aparece en *Configuración › Notificaciones*:

| Estado | Causa habitual | Solución |
| --- | --- | --- |
| Lector no disponible | No existe `helper\bin\NotificationHelper.exe` | `.\helper\build.ps1` |
| El lector falló al iniciar | Falta la identidad o el Modo de desarrollador | Activar el modo y registrar la identidad |
| Permiso denegado | Windows no concede acceso a las notificaciones | Privacidad › Notificaciones en Windows |

Otras ayudas:

- `.\helper\send-test-toast.ps1 -Title "Hola" -Message "Prueba"` envía una notificación de Windows de prueba (en Windows PowerShell 5.1).
- Cada módulo se puede ejecutar suelto para ver su salida: `helper\bin\NotificationHelper.exe --media` (también `--window`, `--apps`, `--clipboard`; sin argumentos, notificaciones). En modo suelto las órdenes van sin prefijo (`toggle`, `next`…) y el código de salida 2 significa permiso denegado.

## El teléfono en la red local: archivos, textos, botones y avisos

El dock abre un servidor en el puerto `47200` para el teléfono (que tiene que estar en la misma red Wi-Fi). En `GET /` sirve una página con cuatro pestañas, **Archivos**, **Texto**, **Botones** y **Aviso**; la app de Android usa las mismas rutas y, además, controla la luz Hue (ver [Desde el teléfono](#desde-el-teléfono)). Todo se configura en *Configuración › Teléfono*:

- **Conexión:** el estado del servidor con la IP de la PC (o el motivo si no pudo abrir el puerto), la regla del firewall y un **código QR** con la página y el token. Se escanea con la cámara del teléfono y el token queda guardado en él. También están la URL y el token para copiarlos, y un botón para cambiar el token.
- **Si la PC cambia de IP** (el router le da otra al reiniciar), la app del teléfono la busca sola: cuando no responde, prueba el puerto 47200 en las demás direcciones de su red (la misma /24 en la que estaba la PC; en otra red no prueba nada) y se queda con la que responde bien a `GET /hello?nonce=…`, que devuelve `HMAC-SHA256(token, "my-dock-hello:<nonce>:<IP de la PC>")`. Así demuestra saber el token sin enviarlo, y otro equipo no puede hacerse pasar por la PC. Si no la encuentra, vuelve a intentarlo cada vez más espaciado (de 30 s a 30 min). Un envío solo se repite si la PC resultó estar en otra IP.
- **Firewall de Windows:** sin una regla de entrada, Windows bloquea lo que llega del teléfono. *Permitir* crea la regla `My Dock - notificaciones del telefono` (TCP 47200, solo redes privadas) con `netsh`, y Windows pide permiso de administrador. Si tu red figura como pública, cámbiala a privada en la configuración de Windows.

El token se guarda en `remote-notifications.json` dentro de la carpeta de datos del dock.

### Compartir con el teléfono

Viene desactivado: se activa en *Configuración › Teléfono › Compartir con el teléfono*. Ese interruptor abre los archivos, los textos, los enlaces y el portapapeles; los avisos van aparte.

#### Archivos

- **Del teléfono a la PC:** en la pestaña *Archivos*, *Elegir archivos* sube uno o varios de cualquier tipo, con su progreso. Las imágenes van a `Imágenes\My Dock` y el resto a `Descargas\My Dock` (las dos carpetas se pueden cambiar). Lo que llega junto se avisa en una sola notificación; un clic abre el archivo o, si son varios, muestra el último en su carpeta.
- **De la PC al teléfono:** en *Para el teléfono*, *Añadir…* elige archivos de la PC y *Pegar* ofrece lo que haya en el portapapeles (una captura o archivos copiados en el Explorador). Aparecen en la pestaña *Archivos* del teléfono: las imágenes se ven y se descargan, el resto se descarga al tocarlo. Los archivos no se copian ni se mueven: quitarlos de la lista no los borra.
- **Seguridad:**
  - Las imágenes se reconocen por su contenido, no por el nombre.
  - El resto conserva su extensión y llega marcado como **descargado de internet** (`Zone.Identifier`, como los navegadores): Windows avisa antes de abrirlo y Office lo abre en vista protegida.
  - Los **programas y scripts** (`.exe`, `.msi`, `.bat`, `.ps1`, `.lnk`…) se rechazan, salvo que se permitan en los ajustes; abrirlos desde el dock solo los muestra en su carpeta.
  - Al teléfono, lo que no es imagen, audio, vídeo o texto le llega siempre como descarga, y nada se abre con el origen de la página (`Content-Security-Policy: sandbox`).
- **Ajustes:** las dos carpetas, el tamaño máximo por archivo (25 MB a 2 GB), aceptar programas, avisar al recibir, copiar al portapapeles lo último recibido (una imagen se pega como imagen; otro archivo, en el Explorador o en un chat) y cuánto tiempo siguen disponibles en el teléfono los de la PC (1 hora a siempre). Se guardan en `remote-share.json`.

#### Textos, enlaces y portapapeles

En la pestaña *Texto* de la página:

- **Copiar en la PC:** el texto queda en el portapapeles de la PC (y en el historial del dock), listo para `Ctrl+V`. El aviso dice qué llegó («Enlace de youtube.com», «Texto de 120 caracteres»), nunca el texto, porque el historial de avisos se guarda en disco.
- **Abrir en la PC:** abre en el navegador de la PC el primer enlace `http(s)` del texto («Mira esto: https://…» también vale). Otros esquemas (`file:`, `javascript:`…) se rechazan.
- **Portapapeles de la PC:** *Traer lo copiado* muestra el texto o la imagen que tengas copiados en la PC, con *Copiar*, *Abrir enlace* o *Descargar*. Viene **apagado**, y lo que una app pidió no guardar (gestores de contraseñas: los formatos `ExcludeClipboardContentFromMonitorProcessing` y `CanIncludeInClipboardHistory`) nunca se entrega.

Cada parte tiene su interruptor en *Configuración › Teléfono › Textos y enlaces* (recibir textos y abrir enlaces vienen encendidos; leer el portapapeles, apagado).

#### Desde el menú Compartir de Android

Con la app gratuita [HTTP Shortcuts](https://play.google.com/store/apps/details?id=ch.rmy.android.http_shortcuts), My Dock aparece al compartir desde cualquier app, sin abrir la página:

| Atajo | Qué hace |
|---|---|
| Enviar a la PC | Al compartir fotos o cualquier archivo: los envía todos en una sola petición («✓ 3 archivos enviados a la PC») |
| Copiar en la PC | Al compartir un enlace o un texto (p. ej. desde Chrome): lo copia en la PC |
| Abrir en la PC | Al compartir un enlace: lo abre en el navegador de la PC |
| Portapapeles de la PC | Se abre desde la app o la pantalla de inicio: copia en el teléfono el texto copiado en la PC |

Los atajos se importan ya configurados (dirección y token) con el QR de *Configuración › Teléfono › Desde el menú Compartir* o con *Añadir los atajos* en la página del teléfono, que abren `https://http-shortcuts.rmy.ch/import?url=…`. Las respuestas salen en un aviso. Los textos llegan por una variable global de HTTP Shortcuts marcada para recibir lo compartido; abiertos a mano, «Copiar» y «Abrir» piden el texto. Si cambias el token o la IP de la PC (o tenías solo «Enviar a la PC»), se vuelven a importar y se actualizan los mismos atajos.

#### Rutas

Todas con el token, **también desde la propia PC**: así una web abierta en la PC no puede escribir en las carpetas ni en el portapapeles.

| Ruta | Qué hace |
|---|---|
| `GET /share` | `{ enabled, maxBytes, items, texts, blocked }`: lo que ofrece la PC, qué partes de *Texto* están activas y las extensiones que rechaza |
| `POST /share/upload` | Sube archivos: uno con el cuerpo en bruto (el nombre en `X-File-Name`, con `encodeURIComponent`) o varios como `multipart/form-data` (cada parte con `filename`, como `curl -F`) |
| `GET /share/file/<id>` | Uno de los ofrecidos; `?thumb=1` da la miniatura de una imagen y `?download=1` lo descarga con su nombre |
| `POST /share/copy` | El cuerpo (texto UTF-8, hasta 256 KB) al portapapeles de la PC |
| `POST /share/open` | Abre en el navegador de la PC el primer enlace `http(s)` del cuerpo |
| `GET /share/clipboard` | Lo copiado en la PC: `{ kind: "text", text }`, `{ kind: "image", width, height }`, `{ kind: "private" }` o `{ kind: "empty" }` |
| `GET /share/clipboard.png` | La imagen copiada en la PC |
| `GET /share/http-shortcuts.zip` | Los atajos de HTTP Shortcuts con la dirección que usó el teléfono y el token ([http_shortcuts.rs](src-tauri/src/http_shortcuts.rs)) |

Con `?reply=text` responden una línea de texto en vez de JSON (lo que muestra el aviso de HTTP Shortcuts); `/share/clipboard?reply=text` responde el texto copiado tal cual.

Una imagen se reconoce por sus primeros bytes (JPEG, PNG, GIF, WebP, BMP, HEIC o AVIF) y su extensión sale de ahí, no del nombre que manda el teléfono; el resto conserva la suya si es razonable (letras y números, hasta 16). El nombre se limpia (sin carpetas, caracteres inválidos, flujos de NTFS ni nombres reservados de Windows) y no pisa nada: si ya existe, se guarda como `foto (1).jpg`. Al teléfono solo se le dan ids, nunca rutas. El código está en [share.rs](src-tauri/src/share.rs) (archivos), [share_text.rs](src-tauri/src/share_text.rs) (textos, enlaces y portapapeles) y la página en [remote-page.html](src-tauri/src/remote-page.html).

### Botones (como un Stream Deck)

La pestaña *Botones* es una botonera: cada botón hace algo en la PC. Viene desactivada; se activa y se arma en *Configuración › Teléfono › Botones del teléfono*, que muestra la botonera como se verá en el teléfono. Allí se toca un botón para cambiarlo o *Añadir* para crear uno, con su nombre, un icono (o el logo de la app) y un color. Al pulsarlo puede:

| Acción | Qué hace |
|---|---|
| **Atajo** | Una combinación de teclas en la ventana activa (`Ctrl+Shift+M`, `F13`…), grabada pulsándola o escrita. Se mantiene apretada un momento para que OBS y los juegos la vean. F13–F24 no las tiene casi ningún teclado, así que no chocan con nada: para asignarlas en OBS o Discord, deja seleccionado el campo de su atajo y pulsa el botón en el teléfono |
| **Multimedia** | Play/pausa, anterior, siguiente, subir o bajar el volumen y silenciar (lo que suene en Windows) |
| **App** | Una de las fijadas o instaladas, o un programa: como un clic en la barra de apps (la abre o la trae al frente; si ya está al frente, la minimiza) |
| **Abrir** | Una web en el navegador o un archivo o carpeta con su programa |
| **Texto** | Lo escribe en la ventana activa, sin tocar el portapapeles (los saltos de línea como Mayús+Enter), y si quieres pulsa Enter al final: mensajes para el chat |
| **Dock** | No molestar, el temporizador, mostrar u ocultar el dock, encender o apagar la luz Hue o bloquear la PC. Ninguna le da el foco al dock |

**Iconos.** Unos 230 de [Lucide](https://lucide.dev) (la librería de iconos del dock) por categorías: directo, multimedia, PC, web y apps, juegos, reacciones y símbolos. Se buscan en español o en inglés, con o sin tildes («micrófono», «escena», «luz»). Lucide no tiene logos de marcas: para Discord, Spotify y las demás, una acción *App* pone el logo de la app. La lista sale de [scripts/deck-icons.mjs](scripts/deck-icons.mjs) (`npm run deck-icons` la regenera en [deck-icons.json](src-tauri/src/deck-icons.json)): un icono más es su nombre en lucide.dev y unas palabras para buscarlo. Los emojis que proponía la versión anterior pasan solos a su icono.

**Temas.** Encima de la vista previa se elige cómo se ven los botones y el fondo, y en el teléfono se ve igual (comparten [deck-themes.css](src-tauri/src/deck-themes.css)):

- **Botones:** *Sólidos* (rellenos de su color), *Cristal* (translúcidos, con el fondo desenfocado detrás) o *Neón* (negros, con el borde y el icono de su color brillando).
- **Fondo:** *Clásico* (el gris del resto de la página) o, para pantallas AMOLED, *Negro*, *Aurora*, *Nebulosa*, *Atardecer*, *Océano* y *Rejilla*: negro puro con algo de color, porque en AMOLED los píxeles negros van apagados y no gastan batería. Mientras se ve la pestaña, el fondo ocupa toda la página, y la barra del navegador también se pone negra.

En el teléfono un botón se ilumina en verde o en rojo según cómo fue, y vibra; si algo falla, debajo sale el motivo. *Pantalla completa* deja solo los botones, todo lo grandes que quepan (en horizontal también). Las columnas (de 3 a 6) valen para el teléfono en vertical. Los cambios en la PC aparecen solos en unos segundos. *Probar*, en el editor, hace lo que diga el botón guardado sin el teléfono (salvo atajos y textos, que llegarían a la propia ventana de Configuración).

El teléfono solo dice qué botón pulsó, nunca qué hacer: lo que hace cada uno se guarda en la PC (`phone-deck.json`, en la carpeta de datos) y la página no lo ve. Con el token se puede pulsar lo que hayas configurado, nada más. Las rutas también piden el token desde la propia PC:

| Ruta | Qué hace |
|---|---|
| `GET /deck` | `{ enabled, columns, background, keys, rev, buttons: [{ id, label, icon, glyph, color, image }] }` (`glyph`: el dibujo del icono); con `?rev=<rev>`, `304` si no cambió nada |
| `POST /deck/press/<id>` | Pulsa el botón: `{ ok, message }`, o el motivo si falla; con `?reply=text`, una línea |
| `GET /deck/icon/<id>` | El logo de la app del botón (PNG) |

Windows no deja que las teclas simuladas lleguen a una app abierta como administrador si el dock no lo está, ni a nada con la PC bloqueada. El código está en [deck.rs](src-tauri/src/deck.rs) (botones y rutas) y [keys.rs](src-tauri/src/keys.rs) (teclas), y el editor en [PhoneDeck.tsx](src/components/sections/PhoneDeck.tsx).

### Avisos

`POST /notify` con `Authorization: Bearer <token>` y un JSON `{ "title", "message", "source", "variant" }` (desde la propia PC no hace falta el token). La pestaña *Aviso* de la página los envía a mano.

Para el **reenvío automático**: con *Enlace Móvil* los avisos del teléfono pasan por el centro de notificaciones de Windows y el dock los muestra sin usar este servidor. En Android también vale una app de automatización (MacroDroid, Tasker…) con «Notificación recibida» → «Petición HTTP»; *Configuración › Teléfono* muestra los datos que hay que copiar.

### Movimientos del banco (Nu y Klar)

Las compras, cargos y transferencias de **Nu** y **Klar** no se quedan en un aviso más: salen en una tarjeta del color del banco (morada la de Nu, gris oscuro la de Klar) en el centro de la pantalla, con el monto en grande, qué fue (compra, cargo, transferencia recibida o enviada, compra rechazada o por confirmar, retiro, reembolso, pago de la tarjeta, rendimiento de las Cajitas), con quién y con qué tarjeta. El icono sale del comercio (Amazon, Netflix, Steam, Oxxo, Uber…) o del tipo de movimiento.

Cada tipo tiene su propia animación, para reconocerlo de reojo sin leer ([effects.tsx](src/alert/effects.tsx); entradas y colores en [card-motion.ts](src/alert/card-motion.ts)):

| Tipo | Animación |
| --- | --- |
| **Cargo** (suscripción, domiciliación) | La más llamativa: la tarjeta entra de golpe, salen aros rosas como sonar, el monto palpita con brillo y el icono del comercio suena como campana. Una «compra» en un servicio de suscripción (Netflix, Spotify, iCloud, Xbox Game Pass, ChatGPT, el gimnasio, el internet…) cuenta como cargo. |
| **Compra** | El monto se imprime de izquierda a derecha y del icono salen ondas de pago sin contacto. |
| **Por confirmar** | Un escáner ámbar pasa por el monto, aros ámbar salen de la tarjeta y el icono tiembla. |
| **Rechazada** | Entra de golpe, el monto niega con la cabeza y una raya lo tacha. |
| **Recibida** | Sube suave, cuenta de $0 al monto, se pone verde y suben chispas. |
| **Enviada** | El monto entra disparado y la flecha sale y vuelve. |
| **Retiro** | Se abre la ranura del cajero y el monto baja por ella. |
| **Reembolso** | Los dígitos giran como un marcador de aeropuerto y quedan en verde; el icono da una vuelta hacia atrás. |
| **Pago de tarjeta** | Se dibuja la palomita de «pagado» junto al monto. |
| **Rendimiento** | El monto sube y debajo se dibuja una gráfica que crece. |
| **Tarjeta temporal que expiró** (las de Nu duran 24 horas) | Sale la tarjeta con su terminación, se agrieta, se parte en dos y las mitades caen. Este aviso no trae monto: se reconoce por «tarjeta temporal» junto a «expiró», «venció», «ya no está disponible»… Un aviso previo («expira en 1 hora») no cuenta. |

La barra de tiempo de abajo toma el color del tipo (rosa el cargo, ámbar por confirmar, verde lo que entra). Para verlas todas sin Tauri: `npm run dev` y abre `http://127.0.0.1:5173/bank-preview.html`, con un botón para repetir cada una.

Con «Efectos de animación» desactivado en Windows no hay movimientos ni escalas: quedan los cambios de color y de opacidad (el depósito sale directo en verde y la tarjeta se parte sin moverse).

- **Cómo se reconoce.** El reenvío de Android manda los avisos de Nu con el origen «Nubank» y los de Klar con «Klar». [bank-movements.ts](src/lib/bank-movements.ts) busca en el texto un monto con su moneda y el tipo de movimiento. Las promociones y los recordatorios sin monto llegan como avisos normales. Ni Nu ni Klar publican una lista de sus textos, así que se reconocen por palabras clave. Si alguno no se reconoce, pega su texto en *Configuración › Tarjetas del centro › Movimientos del banco* (con su banco en *Banco de la prueba*) y verás qué entiende el dock.
- **Cuánto llevas.** Si la categoría del movimiento (o el mes) tiene presupuesto en *Gastos*, la tarjeta lo dice abajo, con una barra que se pone amarilla al 80 % y rosa al pasarte.
- **Encima del juego.** La tarjeta es una ventana aparte ([alert.rs](src-tauri/src/alert.rs)) siempre encima, que no toma el foco ni los clics: el juego sigue recibiendo el teclado y el ratón. Sale en el monitor del dock (el que elijas en *Configuración › Pantalla*; por defecto, un secundario), no donde esté el cursor, para no tapar el juego del monitor principal, y se va sola (6, 10, 15 o 30 s). Si llegan varias, se muestran una tras otra. Con un juego en pantalla completa exclusiva no se ve (Windows no deja dibujar encima): usa ventana sin bordes.
- **No molestar.** El modo juego activa No molestar, así que por defecto la tarjeta sale igual. Se puede desactivar en la misma sección. Si la regla de la app es *Silencio* o *Ignorar*, no sale.
- **Prueba sin mover la cuenta.** En la misma sección hay botones con movimientos de ejemplo. Muestran la tarjeta marcada como prueba y no entran en la lista de avisos ni en tus gastos. Para probar el camino completo desde el teléfono: en la pestaña *Aviso* de su página pon «Nubank» o «Klar» como origen y un mensaje como «Compraste $100.00 en OXXO» (este sí se apunta en tus gastos: bórralo después en *Configuración › Gastos*).

### Gastos

En *Configuración › Gastos* ves lo que gastas en el mes sin apuntar nada a mano: cada aviso de un movimiento de **Nu** o **Klar** que llega del teléfono se guarda como gasto o ingreso, con el comercio o la persona, la categoría, la cuenta y la hora ([expenses.ts](src/lib/expenses.ts), [expenses.store.ts](src/stores/expenses.store.ts), [useExpenses.ts](src/hooks/useExpenses.ts)). Se apuntan aunque la regla del banco sea *Silencio* o *Ignorar*. Lo que pagas en efectivo lo apuntas tú, en la misma página o desde el buscador.

- **El mes.** Lo gastado (contra el mes anterior en el mismo punto), lo que entró y el balance; una gráfica con lo gastado cada día y la línea del ritmo de tu presupuesto (o de tu promedio); en qué categorías se fue, y los movimientos por día, con buscador y filtros por tipo, cuenta, categoría y día. Un clic en un día de la gráfica o en una categoría filtra la lista. Con ‹ › ves los meses anteriores ([ExpensesSection.tsx](src/components/sections/ExpensesSection.tsx), [src/components/expenses/](src/components/expenses/)).
- **Categorías.** 16 de gasto y 3 de ingreso (ingresos, reembolsos y rendimientos). Salen del comercio (Oxxo y Walmart van a *Súper y tiendas*; Uber y Pemex, a *Transporte*; Netflix y Spotify, a *Suscripciones*; CFE y Telcel, a *Servicios*…) o del tipo de movimiento (un retiro va a *Retiros de efectivo*, y lo que le mandas a alguien, a *Transferencias*). Si cambias la de un movimiento con *también para los demás* marcado, el dock la aprende para ese comercio: cambian los que ya tienes (menos los que cambiaste a mano) y los que lleguen. Lo aprendido sale en *Lo que aprendió*, donde se puede olvidar.
- **Lo que no cuenta.** Pasar dinero entre tus cuentas no es gasto ni ingreso: se reconoce por el nombre del otro banco en el aviso («Enviaste $3,000.00 a Klar») o porque sale una transferencia de una cuenta y entra el mismo monto en la otra en menos de 30 minutos. El pago de tu tarjeta de crédito tampoco cuenta, porque sus compras ya contaron. Salen tachados en la lista, y con *Cuenta en los totales* decides tú. Si el mismo aviso llega dos veces (el mismo texto en la misma cuenta en menos de 5 minutos), se apunta una vez.
- **Presupuestos.** Uno para todo el mes y, si quieres, uno por categoría. Al llegar al 80 % y al pasarte te avisa la isla (una vez en cada caso por mes), y la tarjeta del banco dice cuánto llevas de la categoría del movimiento, o del mes si la categoría no tiene: «Comida · te quedan $359.50 — $2,141 de $2,500». Las dos cosas se apagan en *Cómo se apuntan*.
- **Tu mes.** Si cobras a mitad de mes, puede empezar otro día, del 1 al 28 («15 nov – 14 dic»).
- **Dólares.** Lo que pagas en dólares (Steam, una app) se suma en pesos con el tipo de cambio que pongas (18 por defecto). En la lista sale el monto en dólares y, debajo, cuánto es en pesos.
- **Píldora *Gastos*.** Lo gastado en el mes, del color de tu presupuesto (o solo el icono). Al abrirla: el total, lo de hoy, las tres categorías en las que más gastas y los últimos movimientos ([ExpensesWidget.tsx](src/widgets/pill/ExpensesWidget.tsx)). Solo sale si el mes tiene movimientos.
- **Desde el buscador.** «gasto 120 tacos», «gasté $85.50 en uber» o «ingreso 500 venta» apuntan un movimiento en efectivo con `↵`, con la categoría que aprendió o que adivina por el texto. `Ctrl+↵` abre tus gastos.
- **Exportar.** El mes o todo, a un CSV que abre Excel, con el monto en pesos y si cuenta en los totales. El diálogo *Guardar como* se abre en Descargas ([expenses.rs](src-tauri/src/expenses.rs)).
- **Solo en este equipo.** Se guardan en los ajustes del dock (los 4000 más recientes), pero no van al respaldo de Supabase.
- **Si uno no se apunta bien.** Pega el texto del aviso en *Configuración › Tarjetas del centro › Movimientos del banco*, con su banco en *Banco de la prueba*: dice qué entiende el dock y en qué categoría lo pondría. Los botones de prueba no apuntan nada; un aviso de prueba desde el teléfono, sí.
- **Sin Tauri.** `npm run dev` y abre `http://127.0.0.1:5173/expenses-preview.html` (movimientos de ejemplo de este mes y del anterior). Con `?empty` sale vacío y con `?cards`, la tarjeta del banco con el presupuesto.

### Suscripciones

En *Configuración › Tarjetas del centro* apuntas tus suscripciones: nombre (como sale en el banco), precio, cada cuánto se cobra, la fecha del próximo cobro y, si quieres, la hora, el plan, con qué pagas, el color y el icono. Arriba sale lo que pagas al mes en total. Antes de cada cobro te avisa la misma tarjeta del centro de la pantalla que los movimientos del banco, del color del servicio ([SubscriptionCard.tsx](src/alert/SubscriptionCard.tsx)):

| Tarjeta | Cuándo | Animación |
| --- | --- | --- |
| **Renovación** | 1, 2, 3 o 7 días antes (lo eliges en cada una), a la hora de avisar (9:00 por defecto) | Entra suave. |
| **Sube el precio** | Igual, si el precio cambió desde el último cobro | La hoja del calendario se levanta y deja ver el día del cobro; el precio de antes se va hacia arriba, entra el nuevo y salta la etiqueta «+$20». |
| **Se cobra hoy** | El día del cobro (3 h antes si tiene hora) | Entra de golpe, con un borde ámbar del que salen ondas y un reloj que suena. Con hora, un anillo con la cuenta atrás («Se cobra en 3 h 20 min»). |
| **Prueba gratis** | 2 días antes de que termine (si es una prueba) | Una barra de días: los usados en blanco y los que quedan en ámbar, que destellan. |
| **Resumen de la semana** | Los lunes, si hay 2 o más cobros en los próximos 7 días | Tarjeta oscura con el total; las filas entran una a una. |

- **Botones.** Las de antes del cobro llevan *Recordar mañana* (la tarjeta se recoge hacia arriba, queda un momento una píldora y vuelve a avisar al día siguiente a la hora de avisar) y *Está bien*. Solo los botones reciben el ratón: el resto de la tarjeta lo deja pasar al juego, como el dock ([click_through.rs](src-tauri/src/click_through.rs)).
- **Jugando.** Con No molestar (el modo juego lo activa) los avisos esperan a que termine, salvo el del día del cobro, que sale sin botones (se puede desactivar).
- **Con Nu o Klar.** Cuando llega un cargo o una compra de Nu o Klar con el nombre de una suscripción (±5 días de su fecha), la suscripción pasa sola a la siguiente fecha. Si el monto cambió, el próximo aviso es el de *Sube el precio*. También si cambias el precio a mano. Si el dock estuvo cerrado, las fechas pasadas avanzan solas al abrirlo.
- **Prueba.** En la misma sección hay botones para ver cada tarjeta con servicios de ejemplo, y en cada suscripción uno para ver su aviso (de prueba: sus botones no cambian nada). Para verlas todas sin Tauri: `npm run dev` y abre `http://127.0.0.1:5173/subscription-preview.html`.
- Las suscripciones se guardan solo en este equipo (no se sincronizan con Supabase).

#### Suscripciones desde el correo (Gmail)

Un Google Apps Script ([correo.gs](scripts/apps-script/correo.gs)) revisa tu Gmail cada hora, en los servidores de Google (aunque la PC esté apagada). Busca los correos de suscripciones (de Netflix, Spotify, Apple, Xbox, ChatGPT… o con «suscripción», «renovación», «recibo», «prueba gratis» en el asunto) y se los manda al dock por la Edge Function `dock-send`, con el origen «Correo». El mismo script lee los correos de tus compras en Mercado Libre y Amazon (ver [Paquetes](#paquetes-mercado-libre-y-amazon)). No hace falta tocar Supabase: usa la misma función y el mismo token que la app del teléfono. De cada correo solo manda el remitente, la fecha, el asunto y las frases con montos, fechas o palabras clave (máx. 300 caracteres). Los enlaces, saludos y demás no salen de Google.

El dock los entiende ([subscription-email.ts](src/lib/subscription-email.ts)):

| Correo | Qué hace |
| --- | --- |
| Recibo de pago | Pone la fecha del próximo cobro (la del correo o, si no viene, un ciclo después; no si Nu ya la pasó) y apunta el precio si cambió. |
| «Se renovará el…» | Corrige la fecha del próximo cobro y el precio. |
| Cambio de precio | Apunta el precio nuevo: el próximo aviso es el de *Sube el precio*. |
| Fin de la prueba gratis | La marca como prueba (con sus días, si los dice) y pone la fecha en que termina. |
| Cancelación | Pone la suscripción en pausa. |

Si el servicio no está en tu lista, sale en *Configuración › Tarjetas del centro › Encontradas en tu correo*: *Añadir* abre el editor ya relleno (revisa la fecha) y *No es mía* hace que no vuelva a salir. Las compras normales (Amazon, una app de Apple), las promociones y los correos de seguridad se ignoran. Los correos van al historial de avisos sin aviso emergente (en *Notificaciones › Reglas* puedes cambiar la regla de «Correo»). En la misma sección hay una prueba: pegas el texto de un correo y ves qué entiende el dock.

**Instalación** (una vez, con Supabase ya conectado en *Configuración › Nube y cuenta*):

1. Entra a [script.google.com](https://script.google.com) con tu cuenta de Gmail y crea un **Proyecto nuevo**. Ponle un nombre (por ejemplo, «My Dock · suscripciones»).
2. Borra el código de ejemplo y pega el script (*Configuración › Tarjetas del centro › Copiar el script*, o el archivo de arriba). Guarda (Ctrl+S).
3. En **Configuración del proyecto** (el engrane de la izquierda) › **Propiedades del script** › *Añadir propiedad del script*:
   - `DOCK_URL`: `https://<tu-proyecto>.supabase.co/functions/v1/dock-send` (botón *Copiar DOCK_URL*).
   - `DOCK_TOKEN`: tu `DOCK_SEND_TOKEN`, el mismo que pusiste en la app del teléfono.
4. Vuelve al **Editor**, elige `probarConexion` en la lista de funciones y pulsa **Ejecutar**. La primera vez Google pide permiso: *Revisar permisos* › tu cuenta › *Configuración avanzada* › *Ir a My Dock (no seguro)* › *Permitir*. Sale «no seguro» porque el script es tuyo y Google no lo ha revisado; solo tú lo usas. En el registro debe decir «Conexión correcta» y en el historial del dock aparece la prueba (origen «Correo»).
5. Ejecuta `instalar`: desde ahora revisa el correo cada hora.
6. Opcional: ejecuta `importarHistorial` para mandar lo de los últimos 60 días (hasta 100 correos; de las compras, solo las de las últimas 2 semanas) y descubrir tus suscripciones.

**¿Ya lo tenías instalado?** La versión anterior (`suscripciones-correo.gs`) solo leía suscripciones. Copia el script de nuevo, bórralo todo en el editor de Apps Script, pega el nuevo y guarda: el disparador de cada hora y las propiedades siguen igual. Hazlo también cuando el script cambie con una versión del dock: ahora, de cada correo de Mercado Libre manda además los últimos 4 del número de la compra, con los que el dock la encuentra en tu lista (y su mapa).

Para pararlo, ejecuta `desinstalar` (o borra el proyecto). El permiso se quita en [myaccount.google.com/permissions](https://myaccount.google.com/permissions). Si el dock está cerrado, los correos esperan en Supabase y se aplican al abrirlo.

**Desde otra cuenta (Outlook u otro Gmail).** Haz que esos correos lleguen a este Gmail con una regla. En Outlook.com: *Configuración › Correo › Reglas › Agregar nueva regla*, condición *La dirección del remitente incluye* (`netflix.com`, `spotify.com`… los de `REMITENTES` en el script; para los paquetes, `mercadolibre.com.mx` y `amazon.com.mx`) y acción *Redirigir a* o *Reenviar a* tu Gmail.

- Con *Redirigir* el correo llega tal cual, con su remitente original.
- Con *Reenviar* llega con «RV:», «FW:» o «Fwd:» y el script lee la cabecera del original (*De*, *Asunto*, *Enviado*): el dock recibe el servicio y la fecha del original, y nunca tu dirección de Outlook. Los reenviados que no son de un remitente de la lista ni tienen esas palabras en el asunto se ignoran.
- Para los servicios que no están en la lista, haz otra regla con *El asunto incluye* (suscripción, renovación, recibo…). Si pones las dos condiciones en una sola regla, Outlook pide que se cumplan ambas.
- En una cuenta del trabajo o la escuela, el administrador suele bloquear el reenvío fuera de la organización.

### Paquetes (Mercado Libre y Amazon)

Con el script de Gmail de arriba, los correos de tus compras en Mercado Libre y Amazon (México, y `amazon.com`) se convierten en tarjetas en el centro de la pantalla, como las de las suscripciones. El color va por el estado, no por la tienda ([PackageCard.tsx](src/alert/PackageCard.tsx), diseño del artefacto «Tarjetas de paquetería»):

| Tarjeta | Cuándo | Animación |
| --- | --- | --- |
| **En camino** (azul) | Cuando se envía (o al comprar, si lo eliges) | Sube suave y se llena el paso en el que va: Preparado, Enviado, En reparto, Entregado. Dice cuándo llega y la guía (los últimos 4). |
| **Llega hoy** (naranja) | Con el correo de «en reparto» o, el día de la entrega, a la hora de avisar (9:00 por defecto) | Cae de golpe con un halo que late tres veces. El horario en grande («2:00 – 6:00 p. m.») y, si el correo lo pide, «Alguien tiene que estar para recibirlo». Si es para recoger, dónde. |
| **Ya está cerca** (morado) | Si el correo, el WhatsApp o el aviso de la app dice cuántas paradas o minutos faltan, o que el repartidor está cerca | El camión avanza por la ruta hasta su parada. Si el aviso anterior decía otras, el número cambia («3» → «2»). |
| **Entregado** (verde) | Al entregarse | La palomita se dibuja; dice quién lo recibió o dónde se dejó. |
| **Un problema** (rojo) | No se pudo entregar, se retrasó, se canceló o regresa a la tienda | Se sacude y la etiqueta parpadea; el día del nuevo intento en grande. Con *Ver detalles* (abre tus compras en la página de la tienda, o la de su compra si el paquete ya la tiene) y *Recordar mañana* (o *Está bien*, si ya no tiene arreglo). |
| **Varios paquetes** (oscura) | Si llegan 2 o más avisos a la vez | «Llegan hoy: 2 de 3» y una fila por paquete. |

- **Guardar en el dock.** Las que dicen el día de llegada se recogen hacia arriba al terminar, en una píldora con el producto y el día. La píldora *Paquetes* de la barra de arriba se ve mientras algo va en camino; abierta, tiene la lista, y cada uno abre tus compras en la tienda (o la página de su compra, si ya la tiene: *Tus compras de Mercado Libre*, abajo).
- **Solo lo reciente.** Las tarjetas salen con los correos de las últimas 12 horas. Si el dock estuvo cerrado o importas el historial, solo se llena la lista.
- **En tu puerta.** La tarjeta de *Está en tu puerta* no se va sola (no tiene la barra del tiempo): se queda hasta que la cierras con su botón o hasta que el paquete se entrega (o tiene un problema), y entonces sale la tarjeta de lo que pasó. Mientras se ve, las demás tarjetas esperan detrás; no entra en la tarjeta de *Varios paquetes*.
- **Solo desde el correo.** Los paquetes nacen con los correos de las tiendas. Los WhatsApp, los avisos de la app y tu lista de Mercado Libre ponen al día los que ya están, pero no crean otros.
- **Jugando.** Con No molestar (el modo juego lo activa) esperan a que termine, salvo *Llega hoy* y *Ya está cerca* (se puede desactivar).
- **Cómo junta los correos.** Por el número de pedido (llega como una clave que no lo revela), la guía o el nombre del producto. Un correo atrasado no cambia el estado: un «en camino» después de un «entregado» no lo desentrega. Los entregados se archivan a los 3 días y se olvidan al mes.
- **Configuración › Paquetes.** Tu lista (ver su tarjeta, abrir la tienda o su compra, *Ya llegó* y quitar; con tu sesión de Mercado Libre, *Actualizar desde Mercado Libre*), los ajustes de los avisos, botones para ver cada tarjeta con una tienda de ejemplo y la prueba del correo: pegas uno y ves qué entiende el dock ([package-email.ts](src/lib/package-email.ts)). Para verlas sin Tauri: `npm run dev` y abre `http://127.0.0.1:5173/package-preview.html` (con `?settings`, la página y la píldora con paquetes de ejemplo).
- Los paquetes se guardan solo en este equipo. Sus correos van al historial sin aviso emergente (la regla de «Paquetes» en *Notificaciones › Reglas*); el aviso es la tarjeta.

**Desde WhatsApp.** Mercado Libre, Amazon y las paqueterías también avisan por WhatsApp («¡Hoy llega tu compra!», «El repartidor está a 10 minutos», «Entregamos tu paquete»), y esos mensajes cambian el estado del paquete al momento, sin esperar al script de cada hora ([package-chat.ts](src/lib/package-chat.ts)). Llegan como las demás notificaciones: de la app del teléfono (*Reenviar mis notificaciones*) o de WhatsApp para Windows.

Mercado Libre manda tres, con el producto cortado en la línea 📦 (que se junta con el del correo por cómo empieza):

| Mensaje | Tarjeta |
| --- | --- |
| «¡Comenzamos el recorrido! … Tendrás que darle la palabra clave *LIMA* a tu transportista» | *Llega hoy*, con la clave |
| «¡Prepárate, estamos cerca! Tu compra llega antes de las 21:10 hs.» | *Ya está cerca*, «Llega antes de las 9:10 p. m.» |
| «¡Hola, llegué! Estamos en la puerta … Clave para recibir: LIMA» | *Está en tu puerta*: el camión llega a la casa y la casa late |

La palabra clave sale en un recuadro blanco en la tarjeta y en la fila de la píldora *Paquetes* mientras va en reparto; se borra al entregarse. La línea 📍 (tu dirección) no se lee.

- **Qué chats.** Solo los de Mercado Libre, Mercado Envíos, Amazon y las paqueterías (Estafeta, DHL, FedEx, UPS, Redpack, Paquetexpress, 99 Minutos, J&T, iMile, iVoy, Sendex, Correos de México, Castores y Tresguerras), por el nombre del chat. Mercado Pago no, y tus chats tampoco: no se leen. Se ignoran los códigos de verificación, la publicidad, las preguntas («¿Ya recibiste tu compra?»), las devoluciones y tus ventas.
- **Qué paquete.** El de la guía (las paqueterías la mandan entera; cuenta con sus últimos 4), el del producto que nombra o, si no dice ninguno, el único que le queda (un «está cerca» al que va en reparto, un «llega hoy» al que llega estos días). Un chat de paquetería solo toca los que van con ella. Si dos le quedan igual, o no es de ninguno, no se cambia nada y el mensaje sale como cualquier WhatsApp.
- **Si no llegó el correo.** Un WhatsApp no crea paquetes: si el envío no es de ninguno de los tuyos, el mensaje sale como cualquier WhatsApp. Cuando llega el correo, el paquete nace con él y los siguientes mensajes lo cambian.
- **El aviso.** Si cambia el estado, sale la tarjeta del paquete en lugar del aviso de WhatsApp (el mensaje va al historial, como la tarjeta del banco). El mismo aviso por dos caminos (el teléfono y Windows, o el WhatsApp y la app de la tienda) avisa una vez, si dice lo mismo y llega con pocos minutos de diferencia. Si trae un código que no se entiende como clave, el WhatsApp sale también, para tenerlo a la mano. Lo que llega por la nube cuenta con la hora en que se mandó, así un mensaje viejo no pisa un correo más nuevo.
- Se apaga en *Configuración › Paquetes › Desde WhatsApp*, donde también hay una prueba: escribes el chat y el mensaje, y dice qué entendería y qué paquete cambiaría (sin cambiarlo).

**Desde la app de Mercado Libre.** La app del teléfono también avisa de cada cambio del envío («¡En camino!» con «Llega mañana. Lámpara De Escrit... y 1 más.», «¡Llega hoy!», «Entregamos tu paquete»), y esos avisos cambian el paquete igual que un WhatsApp de la tienda ([package-push.ts](src/lib/package-push.ts)): el mismo lector y el mismo `applyChatEvent`. Llegan con *Reenviar mis notificaciones* de la app del teléfono, con el nombre de la app («Mercado Libre»; la de Mercado Pago no se lee).

- **El producto.** Viene cortado a unas 20 letras y con «...»: se junta con el del correo o el del WhatsApp por cómo empieza, y «y 1 más» cuenta como 2 productos en el envío. Un nombre corto llega entero: se toma la última frase si tiene «y N más» o va con mayúsculas como los de la tienda («Funda Para Celular»).
- **Si no es de ninguno.** Un aviso de la app no crea paquetes (como el WhatsApp): si no es de ninguno de los tuyos, sale como cualquier aviso.
- **Lo que no se lee.** La publicidad («Hasta 40% de descuento», «Llega mañana si lo compras hoy», tu carrito, lo que viste, «Bajó de precio»), las preguntas y las calificaciones. Un aviso sin producto solo cuenta si dice que es tuyo («Tu compra llega antes de las 21:10 hs.»): «Llega mañana» a secas no se sabe de qué es.
- **Con la PC apagada.** Si el teléfono manda por la nube, los avisos esperan en Supabase. Los de más de 12 horas no pasan por la isla ni sacan tarjeta, pero cambian su paquete igual (`noteLatePackage`, también para los WhatsApp).
- Se apaga en *Configuración › Paquetes › Desde la app de Mercado Libre*, con su prueba: el título en la primera línea y el texto debajo.

**La cámara de la entrada.** Con un XVR o NVR Dahua en la red de la casa, *Ya está cerca* muestra la cámara de la entrada debajo de la ruta, y *Está en tu puerta* la pone grande, arriba de la tarjeta, mientras la tarjeta se queda ([camera.rs](src-tauri/src/camera.rs), [CameraView.tsx](src/alert/CameraView.tsx)).

- **Cómo se ve.** Mientras la tarjeta está en pantalla, el dock pide una foto tras otra a `/cgi-bin/snapshot.cgi`. Un XVR prepara poco más de una por segundo (tarda unos 0.75 s en cada una, aunque se pidan dos a la vez), así que se ve a saltos; el video de verdad (RTSP en H.265) no lo reproduce la vista web sin un programa aparte. La foto viene aplastada (352×240 de una cámara 16:9) y se muestra en 16:9. Cada foto nueva se decodifica antes de cambiarla, sin un cuadro en blanco entre las dos. Pasados 3 minutos (la de *Está en tu puerta* puede quedarse mucho rato), pide una cada 5 segundos.
- **El acceso.** Digest (MD5 o SHA-256, con el de Windows) o básico, sin el proxy del sistema. El XVR no acepta reusar un reto, así que cada foto son dos peticiones: una sin credenciales, que trae el reto (no cuenta como un intento fallido), y la de verdad. Si no acepta el usuario o la contraseña, el dock deja de intentar hasta que se cambien: los Dahua bloquean la cuenta tras varios fallos.
- **Los datos.** En *Configuración › Paquetes › Cámara de la entrada*: la dirección, el puerto, el usuario, la contraseña y el canal, con una foto de prueba. Se guardan en `camera.json`, con la contraseña cifrada con DPAPI (solo tu usuario de Windows, en esta PC, la puede leer); la UI nunca la recibe de vuelta. En desarrollo, sin datos guardados, se usan los de `.env.local` (`DAHUA_HOST`, `DAHUA_PORT`, `DAHUA_USER`, `DAHUA_PASSWORD`, `DAHUA_CHANNEL`): no se sube a git (`*.local`) y la versión instalada no lo lee.
- **Probarla.** *Probar las tarjetas* tiene *Cámara: ya está cerca* y *Cámara: en tu puerta*, que salen con la cámara aunque esté apagada para las tarjetas de verdad. Con la cámara, la tarjeta tiene un botón para cerrarla y la de *Ya está cerca* dura al menos 15 segundos.
- **Con el mapa del repartidor** (abajo), la cámara de *Ya está cerca* va chica, junto al producto.

**El mapa del repartidor.** Mercado Libre no le da a otras apps dónde va tu repartidor, pero tu lista de compras y la página de cada compra lo muestran en un mapa mientras viene. Con tu sesión iniciada, *Ya está cerca* de un paquete de Mercado Libre pone ese mapa arriba, en vivo ([mercadolibre.rs](src-tauri/src/mercadolibre.rs), [ml-page.js](src-tauri/src/ml-page.js), [DeliveryMap.tsx](src/alert/DeliveryMap.tsx)). *Está en tu puerta* sigue solo con la cámara.

- **La sesión.** En *Configuración › Paquetes › Mercado Libre*, *Iniciar sesión* abre Mercado Libre en una ventana del dock: entras como siempre y, cuando ya se ve tu cuenta, se cierra sola. La sesión queda en un perfil de WebView2 aparte (la carpeta `mercadolibre` de los datos locales del dock), sin mezclarse con las ventanas del dock, y *Cerrar sesión* lo borra. Si caduca, el dock lo nota en la siguiente tarjeta (o al leer tu lista) y deja de usarla hasta que vuelvas a entrar.
- **Cómo sale.** Con la tarjeta, el dock abre tus compras en una ventana invisible y busca la del paquete. Cada compra de la lista es un renglón (`<li>`) cuya foto lleva a la página de la compra (`…/my-purchases/<número>/status?packId=…&orderId=…`): la reconoce por ese número, si el paquete ya tiene su compra (abajo); por los últimos 4 del número que trae su correo; por el producto o, si no, por la única de la lista que lleva el mapa. Si esa compra tiene su mapa en la lista, se usa ese; si no, entra en la página de la compra y busca ahí el mapa: el marco (`iframe`) de la página o un Google Maps dentro de ella. Solo se ve el mapa, en el hueco de la tarjeta: la ventana es transparente y más grande que el hueco (así la página se arma como en una PC), no toma el foco y el ratón la atraviesa. Va siempre encima de la tarjeta y se cierra con ella, al recogerse o al cerrarla.
- **Si no hay mapa.** Solo existe mientras el repartidor viene. Si no encuentra la compra en 20 segundos o el mapa en 20, la tarjeta queda como siempre (con la cámara debajo de la ruta). La de prueba dice por qué, con cuántos marcos tenía la página y de qué sitios.
- **Lo que no sale de ahí.** El script solo mira la página para encontrar el mapa (o, en tu lista, tus compras: abajo), y nada de lo que lee sale de la PC. Esas ventanas no tienen acceso a los comandos del dock, solo navegan por `mercadolibre.com.mx` (https) y no abren otras. La compra donde salió el mapa (la de su renglón de la lista o la de su página) se guarda con su paquete, para reconocerla directo la siguiente vez.
- **Probarlo.** *Mapa: ya está cerca* en *Probar las tarjetas* (con la sesión iniciada) usa la compra de tu lista que lleva el mapa o, si no hay, la que llega hoy o la que va en camino. *Probar el mapa* hace lo mismo y acepta el enlace de una compra (el de su foto en tu lista o el de su página, `https://myaccount.mercadolibre.com.mx/…`) para ir directo a ella. Con el mapa, la tarjeta dura al menos 30 segundos y tiene un botón para cerrarla.
- Se apaga con *Mostrar el mapa*.

**Tus compras de Mercado Libre.** Para ir directo al mapa (y a tu compra desde *Ver detalles*), cada paquete de Mercado Libre guarda la página de su compra, que el dock saca de tu lista de compras con la misma sesión ([ml-purchases.ts](src/lib/ml-purchases.ts), [useMercadoLibreLinks.ts](src/hooks/useMercadoLibreLinks.ts)).

- **Con cada aviso.** Si un aviso (un correo, un WhatsApp o la app) deja un paquete de Mercado Libre sin su compra, el dock lee tu lista en una ventana que no se ve y el paquete toma la suya: por su número, si ya la tenía; por los últimos 4 del número de la compra, que el script manda con cada correo de Mercado Libre; o por el producto, con su nombre completo (el de la app viene cortado). En la lista de ahora las compras no dicen el producto (solo tienen su foto), así que lo que cuenta es el número: los paquetes de antes de esta versión, sin él, se enlazan cuando llega su siguiente correo o, para el mapa, con la única compra de la lista que lo lleva. Solo la enlaza: el estado sigue siendo el de los avisos. Espera 20 segundos después del aviso (suelen llegar varios juntos), no lee la lista sola más de una vez cada 10 minutos y, si la compra de un paquete no salió, no la vuelve a buscar en una hora.
- **Actualizar desde Mercado Libre.** El botón de arriba de *Tus paquetes* (con la sesión iniciada) lee la lista y trae además el estado de cada compra, sin ir para atrás: un *en camino* de la lista no le quita a un paquete el *a 3 paradas* de un WhatsApp, pero un problema o una entrega sí cuentan. Las compras que no son de ninguno de tus paquetes no se agregan (los paquetes nacen con los correos). No saca tarjetas (se ve en la lista, con una nota de qué cambió); el *Llega hoy* de la mañana sí sale el día de la entrega.
- **Cuál es de cuál.** Una compra que sigue en camino no se junta con un paquete del mismo producto que ya se entregó, ni con uno que ya tiene otra compra: es otra. De las que tienen el mismo número o el mismo producto van primero las que siguen en camino (`applyListedPurchase` en [packages.ts](src/lib/packages.ts)).
- **Lo que se guarda.** Con cada paquete, en esta PC: la página de su compra, el producto y el estado. Del resto de la lista no se guarda nada, y nada sale de la PC. La ventana de la lista no tiene los comandos del dock y se cierra al terminar; Rust solo deja pasar páginas de compras de `myaccount.mercadolibre.com.mx`, hasta 60 compras y 16 renglones de cada una.
- **Hasta dónde llega.** Se lee la primera página de tu lista, tal como la arma Mercado Libre: de cada renglón, el enlace de su compra, lo que dice, el nombre de su foto y si lleva el mapa (los textos del mapa de Google no cuentan). Si la página cambia, puede dejar de entender alguna: la nota del botón dice cuántas compras encontró.
- Se apaga con *Enlazar cada aviso con su compra*, en *Configuración › Paquetes › Mercado Libre* (el botón sigue).

**Qué manda el script.** De los correos de las tiendas cuyo asunto habla de un pedido o un envío manda, con el origen «Paquetes»: el dominio, la fecha y la hora, el nombre del producto, la clave del pedido (de Mercado Libre, también los últimos 4 del número de la compra) y las frases del envío (cuándo llega, la paquetería, las paradas, quién lo recibió, el motivo de un problema), en 300 caracteres como máximo. Los números largos (pedido, guía, teléfono) van tapados salvo los últimos 4, y las líneas de tu dirección no salen de Google. No manda tus ventas, las peticiones de reseñas, las preguntas ni las ofertas. Los de membresías (Prime, Meli+) siguen yendo como suscripciones. Los textos de las tiendas cambian: si un correo no se entiende, pégalo en la prueba para ver qué lee el dock.

### Widgets del escritorio (paquetes y finanzas)

Dos cuadros de 168 × 168 en una esquina de arriba del monitor principal, sobre el fondo de pantalla ([desktop_widgets.rs](src-tauri/src/desktop_widgets.rs), [DesktopWidgets.tsx](src/desktop/DesktopWidgets.tsx), con la lógica en [desktop-widgets.ts](src/lib/desktop-widgets.ts); diseño del artefacto «Widget de paquetes del Dock»). Se encienden en *Configuración › Widgets › Widgets del escritorio*, con la esquina y el cristal.

- **Paquetes.** Con uno, su estado en grande (el día, «Hoy», las paradas, la clave en tu puerta, «Entregado»…) con el color y los cuatro pasos de las tarjetas. Con varios, cuántos son, cuántos llegan hoy y un segmento del color de cada uno. Salen los que van en camino, lo entregado hoy y lo devuelto en los últimos 3 días.
- **Finanzas.** Lo gastado en el mes contra el presupuesto total (índigo; ámbar desde el 80 %; rojo al pasarte) y, abajo, lo más urgente: un cobro de hoy, una subida de precio, un cobro de mañana o una categoría al límite.
- **El detalle.** Un clic en un cuadro abre su detalle debajo: el paquete más urgente con su seguimiento y su clave, y los demás (cada uno abre su compra); o el mes día por día, los cobros de los próximos 7 días, los presupuestos y los últimos movimientos. Otro clic lo cierra.
- **Complementan.** Las tarjetas del centro y los avisos salen igual que siempre. Lo que se va, para ganar espacio, son las píldoras *Paquetes* y *Gastos* de la barra de arriba (se quedan si apagas *Quitar sus píldoras del dock*).
- **La ventana.** Van en la del escritorio ([desk.rs](src-tauri/src/desk.rs)), con la barra superior y la barra de tareas: transparente, siempre encima, sin foco y sin botón en la barra de tareas; el ratón la atraviesa fuera de los cuadros y del detalle. Como está encima de todo, el escritorio se hace a mano: Rust mira cada 250 ms qué ventanas se ven en el monitor (también Configuración y la de entrar a Mercado Libre) y, mientras una pisa los cuadros o el detalle, se desvanecen y dejan pasar el ratón; al apartarla vuelven. Con Win+D ya no desaparecen, y con un juego en pantalla completa la ventana entera se aparta. No escriben nada: leen los ajustes del dock y se actualizan cuando cambian.
- **Cristal.** Una ventana transparente no puede desenfocar el fondo de pantalla, así que el cristal es más oscuro que en el diseño: 60 % por defecto, de 20 a 85 % en *Cristal*.
- **A la vista.** Los montos y los productos se ven en el escritorio para quien esté frente a la PC.

## Apps por probar (desde el teléfono, fuera de casa)

*Productividad › Apps por probar* guarda las apps que te recomiendan para instalarlas luego. Se envían desde el teléfono **por internet**, aunque no esté en la red de la PC, a través de un canal de [ntfy](https://ntfy.sh) (servicio de mensajes gratuito, sin cuenta):

1. En la sección, *Crear mi canal* genera un canal con un nombre aleatorio (`mydock-…`) y muestra su código QR.
2. En el teléfono, escanéalo: se abre la página del canal en ntfy.sh, donde *Publish* envía al dock (guárdala en la pantalla de inicio). También vale la app ntfy suscrita al canal (en Android se puede compartir desde Play Store hacia ntfy) o cualquier petición `POST https://ntfy.sh/<canal>` con el texto en el cuerpo.
3. Escribe `Nombre - para qué sirve https://enlace` (o `Nombre: …`; el título del mensaje de ntfy, si lo pones, es el nombre). Un enlace de Play Store o App Store solo también vale: el nombre sale del enlace.

La app aparece en la lista y avisa en la isla. Cada una se marca como instalada o descartada, y el enlace se abre en el navegador (solo `http(s)`, con el comando `open_link`). También se pueden añadir a mano desde el dock y desde el buscador («Apps por probar»).

- [useAppInbox.ts](src/hooks/useAppInbox.ts) escucha el canal (`/<canal>/sse`) mientras el dock está abierto y se reconecta solo pidiendo los mensajes desde el último recibido, así no se repiten ni se pierden. ntfy.sh guarda los mensajes **12 horas**: lo enviado con la PC apagada llega al encenderla si no ha pasado más tiempo.
- El nombre del canal es la única protección: quien lo conozca puede leer y escribir en él. No lo compartas; en *Avanzado* se crea otro o se usa un servidor ntfy propio.
- El parseo de los mensajes está en [app-inbox.ts](src/lib/app-inbox.ts) y la lista en `my-dock:app-inbox`.

## Avisos por internet (Supabase)

Los avisos del teléfono también llegan **fuera de casa**, sin la red local, a través de un proyecto gratuito de [Supabase](https://supabase.com). El teléfono llama a una Edge Function con un token solo para enviar; el aviso queda en la tabla `dock_messages` y el dock, que entra con tu usuario, lo recibe en tiempo real y lo marca como entregado. Lo que llega con la PC apagada se recoge al encenderla (lo de más de 12 horas va al historial sin avisar, pero sus movimientos del banco sí se apuntan en *Gastos*).

**Puesta en marcha (una vez):**

1. Crea el proyecto en Supabase. En *SQL Editor* pega y ejecuta, en orden, [0001_dock_messages.sql](supabase/migrations/0001_dock_messages.sql), [0002_dock_data.sql](supabase/migrations/0002_dock_data.sql) y [0003_grants.sql](supabase/migrations/0003_grants.sql). La última da permiso a la API sobre las tablas: los proyectos nuevos de Supabase ya no lo dan solos y sin ella todo responde «permission denied for table…».
2. En *Authentication › Users › Add user* crea tu usuario (correo y contraseña). Copia su id.
3. Despliega la función con la [CLI de Supabase](https://supabase.com/docs/guides/cli):
   ```sh
   supabase link --project-ref <ref>
   supabase secrets set DOCK_SEND_TOKEN=<token largo y aleatorio> DOCK_OWNER_ID=<id de tu usuario>
   supabase functions deploy dock-send --no-verify-jwt
   ```
4. En el dock, *Configuración › Nube y cuenta*: la URL del proyecto y la anon key (*Project Settings › API*), y entra con tu usuario. *Enviar prueba* comprueba la tabla y el tiempo real.
5. En el teléfono (MacroDroid, Tasker, HTTP Shortcuts): `POST https://<ref>.supabase.co/functions/v1/dock-send` con `Authorization: Bearer <DOCK_SEND_TOKEN>` y el mismo JSON que `/notify`.

**Seguridad.** La tabla tiene RLS: con la anon key sola no se lee ni se escribe nada, y el dock solo ve los avisos de su usuario y solo puede cambiar `delivered_at`. El token del teléfono solo sirve para enviar. La contraseña no se guarda; la sesión sí, en `dock-store.json` (`my-dock:supabase-auth`), como el resto de los ajustes.

**Sincronización.** Con sesión iniciada, las notas, tareas, recordatorios y apps por probar se cargan del servidor al abrir el dock y se suben solos un momento después de cada cambio; lo que cambie en otro dispositivo (o en el panel de Supabase) llega en tiempo real. Los borrados viajan en los dos sentidos (`deleted_at`). Si lo mismo cambió en los dos lados, en las notas gana la edición más reciente y en lo demás el servidor. Para no perder nada, el dock recuerda qué sabe del servidor *por proyecto y usuario*: con otro proyecto u otra cuenta, o si la tabla aparece vacía, sube lo local en vez de borrarlo. Se desactiva en *Configuración › Nube y cuenta › Sincronización*.

**Ajustes.** Tema, reloj, apps fijadas, calendarios, modo juego, No molestar y la configuración general se guardan en `dock_settings` con *Respaldar* y se recuperan con *Restaurar* (reemplaza los de esta PC). Es a mano a propósito.

**Plan gratuito.** Supabase pausa un proyecto gratuito tras una semana sin peticiones a la base de datos; el dock hace una consulta cada 6 horas mientras está abierto, así que solo se pausaría si la PC pasa una semana apagada (se reactiva desde el panel).

| Archivo | Qué hace |
| --- | --- |
| [src/lib/cloud.ts](src/lib/cloud.ts) | Cliente de Supabase, sesión y conversión de filas a avisos |
| [src/hooks/useCloudInbox.ts](src/hooks/useCloudInbox.ts) | Pendientes al conectar, tiempo real y marcar como entregados |
| [src/lib/cloud-sync.ts](src/lib/cloud-sync.ts) · [src/hooks/useCloudSync.ts](src/hooks/useCloudSync.ts) | Sincronización de notas, tareas, recordatorios y apps por probar |
| [src/lib/cloud-backup.ts](src/lib/cloud-backup.ts) | Respaldar y restaurar ajustes |
| [src/components/sections/CloudSection.tsx](src/components/sections/CloudSection.tsx) | *Configuración › Nube y cuenta* |
| [supabase/functions/dock-send](supabase/functions/dock-send/index.ts) | La Edge Function que llama el teléfono |

---

## Luz Philips Hue (Bluetooth)

La píldora de la luz controla un foco Hue por Bluetooth, sin puente. **Solo aparece mientras el foco está conectado**: un servicio en Python lo busca, se reconecta solo si se corta (un corte breve no la oculta) y la píldora se esconde cuando deja de estar disponible. Abierta tiene encendido, brillo, colores y blancos, escenas (y guardar el color actual como escena propia), efectos del foco, animaciones, apagado programado, amanecer y modo dormir. Sobre la píldora, la rueda cambia el brillo y el clic central enciende o apaga.

| Archivo | Qué hace |
| --- | --- |
| [hue/hue_controller.py](hue/hue_controller.py) | El controlador (`HueController`, escenas, efectos, animaciones); también se puede usar solo por consola (`python hue/hue_controller.py`) |
| [hue/hue_service.py](hue/hue_service.py) | Envuelve el controlador y habla con el dock por líneas JSON (stdin/stdout); vigila la conexión |
| [src-tauri/src/hue.rs](src-tauri/src/hue.rs) | Lanza el servicio, valida los comandos de la UI y lo reinicia si falla |

- **Requisitos:** Python 3 en el `PATH` (o `py -3`; otro intérprete con la variable `MY_DOCK_PYTHON`) y `pip install HueBLE`. Sin ellos la píldora simplemente no aparece y la consola del dock dice qué falta.
- **El foco** se elige en *Configuración › Foco Hue*: «Buscar focos» lista los Hue que se anuncian cerca (unos 10 s, con `hue_service.py --scan`) y también se puede escribir su dirección Bluetooth (`AA:BB:CC:DD:EE:FF`). Se guarda con los ajustes y el servicio se relanza con él al momento. Un foco conectado a otro dispositivo (la app de Hue en el móvil) no se anuncia: ciérrala para encontrarlo.
- Sin foco elegido se usa la variable de entorno `MY_DOCK_HUE_ADDRESS` (`setx MY_DOCK_HUE_ADDRESS "AA:BB:CC:DD:EE:FF"` y vuelve a abrir el dock; en desarrollo, también la terminal desde la que lo lanzas), o `--address` al lanzar el servicio a mano. Sin ninguna de las dos la píldora no aparece y Configuración dice qué falta.
- El servicio **solo corre con la píldora activada** en *Configuración › Píldoras*; desactivarla libera el Bluetooth del foco (por ejemplo, para usar la app de Hue).
- Las escenas propias se guardan en `%APPDATA%\My Dock\hue-scenes.json`.
- Si la búsqueda no encuentra nunca el foco y la consola muestra `module 'winrt._winrt' has no attribute '_C_API'`, hay paquetes `winrt-*` de versiones mezcladas: actualiza el que falle (p. ej. `pip install -U winrt-Windows.Storage`).

### Desde el teléfono

La app de Android controla la luz **a través de la PC**: el foco sigue conectado al Bluetooth de la PC y el teléfono solo le pide cada cambio por la red local, así que no hace falta el Bluetooth del teléfono ni soltar el foco. En la app, *Inicio* tiene la fila **Luz Hue** (el color de la luz, qué tiene puesto y el brillo), que abre su pantalla: el dial del brillo, encender y apagar, y las pestañas Color, Escenas (también guardar la luz actual y borrar las propias), Efectos y Más (apagado programado, amanecer y dormir). Usa la misma conexión que el resto de la app (*Configuración › Teléfono*), y *Configuración › Foco Hue* lo recuerda.

| Ruta | Qué hace |
|---|---|
| `GET /hue` | `{ status, message, state, catalog, error, rev, now }`: el estado del servicio (`connected`, `searching`, `unavailable` u `off` si la píldora está desactivada), el del foco (encendido, brillo, color o blanco, la escena o el color con nombre que puso el dock, efecto, animación, amanecer o dormir en marcha y cuándo se apaga), el catálogo (escenas, efectos, animaciones y colores) y el último error del servicio con su número (`{ id, message }`). `now` es el reloj de la PC, para la cuenta atrás. Con `?rev=<rev>`, `304` si no cambió nada |
| `POST /hue` | Un comando en JSON, el mismo que manda la píldora (`{ "cmd": "brightness", "value": 40 }`, `power`, `color`, `temperature`, `random`, `scene`, `effect`, `animation`, `stop`, `timer`, `timer_cancel`, `wake`, `sleep`, `save_scene`, `delete_scene`), con la misma lista blanca de [hue.rs](src-tauri/src/hue.rs). Responde `{ ok: true }`; `400` si no es válido, `413` si pasa de 2 KB y `503` con el motivo si la luz no está conectada. Con `?reply=text`, una línea |

Las dos piden el token siempre, también desde la propia PC. Con la pantalla de la luz abierta, el teléfono pregunta cada segundo (casi siempre recibe `304`) y, mientras se arrastra el dial, manda el brillo como mucho cada 120 ms.

## Buscador

Sustituye al de Windows, que es lento y no encuentra muchas apps: apps (también las que no salen en el menú Inicio), archivos y carpetas de todos tus discos, páginas de la Configuración de Windows, comandos del sistema, acciones del dock, cálculos y la web en una sola caja. Se abre con la tecla Windows (pulsarla y soltarla sola), Win+S, Win+Q, los botones *Inicio* y *Buscar* de la barra de tareas propia o `Ctrl+Alt+Espacio` (se cambia en *Configuración › Teclado*).

- **Dónde sale:** como el de Windows, encima de la barra de tareas del monitor principal, centrado a lo largo de ella y a 12 px ([DeskSearch.tsx](src/desk/DeskSearch.tsx), [search-place.ts](src/desk/search-place.ts)). Va en la ventana del escritorio, así que sigue a la barra si está arriba o en un lado; si la barra se oculta sola, queda junto a ese borde y, sin la barra del dock en ese monitor, encima de la de Windows (lo que reserva el área de trabajo). Con una app o un juego en pantalla completa en el monitor principal (una ventana a la vista que lo tapa entero sin estar maximizada, aunque no sea la activa: `fullscreen_on` en [taskbar.rs](src-tauri/src/taskbar.rs)) sale en el monitor del dock, para no tapar el juego; también desde la barra de tareas de otro monitor. La ventana del escritorio no guarda nada: lo que cambia cosas del dock (sus acciones y comandos, fijar o quitar una app, el gasto rápido) se lo pide a él con el resultado y la acción elegidos (`search-run` en [remote.ts](src/lib/search/remote.ts)), y si algo sale mal el aviso va a la isla del dock. Mientras está abierto, la ventana toma el foco para poder escribir y, al cerrarlo, la app de antes lo recupera.
- **Pestañas:** *Todo*, *Apps*, *Archivos*, *Sistema*, *Dock* y *Web*; `Tab` y `Mayús+Tab` las recorren. *Todo* pone arriba el mejor resultado y como mucho 4 de cada tipo. Sin escribir nada salen las apps fijadas en el dock y lo que abriste hace poco. Las ventanas abiertas entran en *Apps* (y en *Todo* al escribir): se buscan por su título o por el nombre de la app.
- **Teclas:** `↑` `↓` para moverse y `↵` para abrir. `Ctrl+↵` abre como administrador (apps y programas) o con *Abrir con…* (archivos); `Alt+↵` enseña el archivo o el programa en su carpeta; `Ctrl+P` fija o quita la app del dock; `Ctrl+C` copia la ruta del archivo, el enlace del ajuste o, en *Web*, el texto. `Esc` borra el texto y, con la caja vacía, cierra. En una ventana abierta, `↵` cambia a ella (y la restaura si estaba minimizada), `Alt+↵` la cierra (hay que pulsarlo dos veces), `Ctrl+P` fija su app en el dock y `Ctrl+C` copia el título. El panel de la derecha muestra todas las acciones del resultado elegido con su tecla.
- **Cálculos y conversiones:** `128*3+40`, `5 km a mi`, `70 kg en lb`, `30 c a f` (longitud, peso, volumen y temperatura; nada que necesite internet). `↵` copia el resultado y `Ctrl+↵` abre la Calculadora.
- **Sistema:** 60 páginas de la Configuración de Windows (se abren con `ms-settings:`), bloquear, suspender, reiniciar, apagar y vaciar la papelera, y *Menú Inicio de Windows* (como `Ctrl+Esc`). Reiniciar y apagar piden un segundo `↵`.
- **Acciones rápidas:** *Encender el foco Hue* y *Apagar el foco Hue*, mientras la luz está conectada (`quickResults` en [results.ts](src/lib/search/results.ts)). Con la caja vacía van arriba, debajo de las apps fijadas, y la que cambia algo va primero (con la luz encendida, *Apagar*), así que `↵` nada más abrir el buscador apaga o enciende la luz. También salen al escribir *encender*, *prender*, *apagar*, *luz*, *foco*…, justo después del mejor resultado (con «apagar», el mejor es el comando de Windows que se llama así, y la del foco va debajo). `Ctrl+↵` abre el foco en Configuración y, si la luz no responde, un aviso lo dice.
- **Aspecto:** sigue el tema elegido, como las píldoras y los menús de la barra: su color, degradado, borde y cristal, y el acento en el icono del resultado elegido. Debajo lleva el fondo opaco de Configuración (sale del mismo tema): la ventana del dock no puede desenfocar lo que hay detrás y, con un tema transparente como *Cristal*, el texto se mezclaría con el de la ventana de detrás. Con [Vidrio Esmerilado](#tema-vidrio-esmerilado), lo de detrás es el fondo de pantalla desenfocado.
- **La tecla Windows** ([win_keys.rs](src-tauri/src/win_keys.rs)) se lee con un gancho de teclado de bajo nivel. Solo Win sola, Win+S y Win+Q abren el buscador; las demás combinaciones (Win+E, Win+D, Win+L, Win+Mayús+S…) siguen siendo de Windows. Windows nunca ve una Win sola, así que no abre Inicio ni su búsqueda: al bajarla se pulsa una tecla sin uso (`0xE8`) y, al soltarla sin otra tecla de por medio, el soltar real se cambia por `0xE8` y un soltar simulado (también si se dejó pulsada y se repitió). Lo simulado pasa sin mirarlo. Los botones *Inicio* y *Buscar* de la barra propia también abren el buscador; `Ctrl+Esc` y el resultado *Menú Inicio de Windows* abren el menú Inicio. El gancho va con prioridad alta y se renueva cada 30 s con el teclado quieto, porque Windows quita sin avisar los que tardan en responder. Con una app abierta como administrador en primer plano, Windows no le pasa las teclas al gancho y la tecla Windows abre Inicio como siempre. Mientras se graba un atajo en Configuración, la tecla Windows no abre el buscador.
- **El índice** ([search_index.rs](src-tauri/src/search_index.rs), [search.rs](src-tauri/src/search.rs), [search_watch.rs](src-tauri/src/search_watch.rs)) es propio y está en memoria (no usa Windows Search). Solo guarda nombres, tamaños y fechas, nunca el contenido:
  - Archivos y carpetas de las carpetas elegidas (al empezar: Escritorio, Documentos, Descargas, Imágenes, Vídeos y Música; hasta 24) y de los discos enteros encendidos en *Configuración › Buscador › Discos* (al empezar, todos menos las unidades de red; los USB, mientras están conectados). Hasta 1 500 000 entre todo, unos 90 bytes de memoria cada uno. Lo de una carpeta sale con su nombre («Documentos › Trabajo») y un poco por delante; lo de un disco, con su letra («D: › Fotos»). Una carpeta que queda dentro de otra raíz (Documentos dentro de C:) se recorre una sola vez, como la suya.
  - Se salta las carpetas ocultas o del sistema, los enlaces, lo que generan las herramientas de programación (`node_modules`, `.git`… y toda carpeta con `CACHEDIR.TAG`, como el `target` de Rust) y las bibliotecas de juegos (`steamapps`, `XboxGames`, *Epic Games*…: los juegos ya salen en *Apps*). En un disco entero, además, Windows, *Archivos de programa*, `ProgramData` y lo demás que deja Windows en su raíz, y toda carpeta que empieza por punto (`.rustup`, `.vscode`…: datos de herramientas). Los archivos se buscan desde 2 letras.
  - Programas: los `.exe` de *Archivos de programa* (también los de los otros discos encendidos) y de `AppData\Local\Programs` que no están en el menú Inicio, sin desinstaladores, actualizadores ni ayudantes, con el nombre de su descripción («Visual Studio Code»).
  - Cada carpeta y cada disco es un árbol aparte, y solo se recorre de nuevo el que lo necesita, en segundo plano y con prioridad baja (también para el disco). Los discos internos se vigilan con `ReadDirectoryChangesW`, que avisa de los cambios de nombre sin recorrer nada: uno se recorre si cambió algo que está en el índice, al abrir el buscador (pasados 30 s) o cada 20 min. Los USB, los discos externos y la red no se vigilan (con una carpeta abierta para vigilarla, Windows no deja expulsarlos): se recorren al conectarlos, al abrir el buscador si pasaron 3 min y cada 20 min. Todo, cada 6 h (tamaños y fechas). Cuando termina uno, el buscador abierto vuelve a buscar. La primera vuelta empieza 20 s después de arrancar.
  - Lo que se busca se encuentra de una pasada entre todos los nombres seguidos (`memchr`), separados por `\0` para que nada case a caballo entre dos: unos 30 ms entre 330 000 entradas con la compilación de desarrollo, que no está optimizada.
- **Apps:** las instaladas (menú Inicio y Microsoft Store), las fijadas en el dock, los juegos de Steam, Epic y GOG y los programas del índice. Un acceso directo con el nombre de una app de la lista no se repite en *Archivos*. Los iconos de archivos y programas son los de Windows ([icons.ts](src/lib/search/icons.ts)).
- **Ajustes** en *Configuración › Buscador* ([SearchSection.tsx](src/components/sections/SearchSection.tsx)): la tecla Windows (apagada, Win y los botones *Inicio* y *Buscar* vuelven a ser de Windows y el buscador queda en su atajo), los programas, los discos (uno por letra), las carpetas (añadir, quitar o volver a las de siempre) y el estado del índice con *Actualizar ahora*. Se guardan en `%APPDATA%\My Dock\search.json`.
- **Sin Tauri:** `npm run dev` y abre `http://127.0.0.1:5173/search-preview.html` (datos de demostración). `?theme=` con el id de un tema (`light`, `glass`, `neon`…) lo pone junto a unas píldoras y una barra de ejemplo con ese tema, `?desk=busy` pone detrás una ventana con texto, `?settings` enseña la página de ajustes, `?appearance` la de los temas y `?hue` conecta un foco de mentira (para las acciones rápidas). Desde la consola, `__type("texto")` escribe y `__key("Tab")` pulsa una tecla. Si sale «Invalid hook call», el optimizador de Vite dejó dos copias de React: `npm run dev -- --force`. Con `tauri dev` abierto no hace falta otro `npm run dev` (la vista previa sale del mismo servidor), y no conviene: falla por el puerto, pero antes vacía la caché de dependencias (`node_modules/.vite`).

| Archivo | Qué hace |
| --- | --- |
| [SearchPanel.tsx](src/components/search/SearchPanel.tsx) | La ventana: caja, pestañas, teclas y qué pasa al elegir un resultado |
| [SearchList.tsx](src/components/search/SearchList.tsx), [SearchPreview.tsx](src/components/search/SearchPreview.tsx) | La lista de resultados y el panel de la derecha con las acciones |
| [results.ts](src/lib/search/results.ts) | Cada fuente (apps, archivos, Windows, dock, acciones rápidas, cálculos, web) convertida en resultados con sus acciones |
| [arrange.ts](src/lib/search/arrange.ts) | Puntuación, orden y grupos (mejor resultado, acciones rápidas, recientes, sugerencias) |
| [windows.ts](src/lib/search/windows.ts), [convert.ts](src/lib/search/convert.ts) | Páginas de la Configuración de Windows y comandos; conversiones de unidades |

## Barra superior

Una franja de lado a lado arriba del monitor, como la de GNOME en Ubuntu ([topbar.rs](src-tauri/src/topbar.rs), [quick.rs](src-tauri/src/quick.rs), [src/topbar/](src/topbar/); solo con Tauri). Va siempre en el monitor principal. Se enciende en *Configuración › Barra superior* ([TopBarSection.tsx](src/components/sections/TopBarSection.tsx)), con el tamaño (28, 32 o 38 px), si reserva su franja y qué enseña.

- **Izquierda:** *Actividades* abre el buscador del dock. Al lado, los escritorios virtuales: una píldora por escritorio (la del que ves, más larga); clic en una para ir a él, clic en el grupo para ver todas las ventanas (Win+Tab), la rueda para pasar al de al lado y, con el puntero encima, + para crear otro.
- **Centro:** la fecha y la hora (con segundos, si quieres). Abre el calendario, los avisos del dock (descartar uno o *Limpiar*) y lo que suena, con sus controles.
- **Derecha:** los módulos del dock que enciendas (paquetes, gastos del mes, la luz Hue en su color y la cámara de la entrada, cada uno con su menú), CPU y RAM (su menú añade los gráficos y la red), la cámara o el micrófono en uso (en naranja), el idioma del teclado (clic para elegir otro), el botón de la [IA local](#el-botón-de-la-ia-y-tu-script) (la chispa le pregunta ya; la flecha abre su menú), los iconos en segundo plano y el grupo del sistema, una píldora partida en dos: la configuración del dock (un clic la abre) y los ajustes rápidos, con la red, el volumen (la rueda encima lo cambia), la batería si la hay (en rojo por debajo del 20 % si no está cargando) y apagar.
- **Iconos en segundo plano:** la bandeja de Windows ([tray_icons.rs](src-tauri/src/tray_icons.rs)), en una lista que se despliega hacia abajo en vez de una fila de iconos sueltos (`TrayPanel` en [ModulePanels.tsx](src/topbar/ModulePanels.tsx)). En la barra, un botón con hasta tres de los que Windows tiene a la vista y la flecha; al abrirlo, todos por grupos (*A la vista*, *Ocultos* y *De Windows*, los del propio Explorador, sin la red ni el volumen, que ya están en los ajustes rápidos), cada uno con su icono, su nombre y lo que dice al pasar el ratón. Pulsar la fila es el clic de siempre (abre la app o su ventana) y el botón ⋮ de la derecha, o el clic derecho, saca el menú de opciones de la propia app. Abajo, *Bandeja de Windows…* por si falta alguno. Con *A la derecha › También sueltos en la barra* (`trayInline`), los que están a la vista salen además sueltos, como antes. Si no se pueden leer (Windows 11), la flecha hace asomar la de Windows. Se quitan en *A la derecha › Iconos en segundo plano*.
- **Ajustes rápidos** (el grupo del sistema): el volumen de la salida y del micrófono, cada uno con su lista para cambiar el dispositivo predeterminado; Wi-Fi, Bluetooth y modo oscuro; Configuración del dock (la general, como el engranaje de la barra), el [salvapantallas](#salvapantallas) (sin bloquear el equipo), bloquear y el menú de apagar (suspender, cerrar la sesión, reiniciar y apagar; los tres últimos piden confirmarlo). El modo oscuro cambia el de Windows (apps y sistema) y el dock lo sigue si lleva uno de sus temas: a *Claro* desde uno oscuro y, al volver, al oscuro que tenías; un tema personalizado o el de Windows se queda como está.
- **La ventana** es la del escritorio ([desk.rs](src-tauri/src/desk.rs), [DeskApp.tsx](src/desk/DeskApp.tsx)): una sola de lado a lado del monitor principal con la barra superior, los widgets, la barra de tareas principal (si va en ese monitor) y el buscador, así que con Win+D vuelve encima entera. Es transparente, siempre encima y no se activa al hacerle clic: la activa sigue siendo la tuya (salvo con el buscador abierto, para poder escribir), y elegir otro idioma del teclado se lo pide a ella. Debajo de la barra tiene sitio para sus menús y deja pasar el ratón fuera de lo que enseña. Una ventana solo puede reservar un borde (appbar con `SHAppBarMessage`), así que cada franja (la de la barra superior y la de la barra de tareas) la reserva una ventana invisible suya: las ventanas maximizadas quedan entre las dos. Al reservar la franja cambia el área de trabajo y Windows corre la ventana, que cubre el monitor entero, a (-8, -8) y la hace 16 px más grande (como una maximizada, con el marco fuera de la pantalla): todo se veía 8 px más arriba y a la izquierda, y a la barra le faltaba su parte de arriba. Por eso el escritorio mira cada 250 ms dónde está su ventana y, si la movieron, la devuelve a su sitio (`keep_in_place`; queda en el registro como «se había movido a…»). Se aparta de una ventana en pantalla completa. De los bordes del tema, la barra solo lleva el de abajo.
- **Lo que mira Rust:** el idioma del teclado y los escritorios cada 250 ms y la red cada 3 s, y se lo manda a la barra solo cuando cambia. Windows no tiene una API pública para los escritorios virtuales: cuántos hay y cuál se ve se leen del registro (lo que guarda el Explorador) y se cambia de uno a otro con sus atajos (Ctrl+Win+←/→, Win+Tab y Ctrl+Win+D). Los radios, el sonido y el modo oscuro se leen al abrir su menú. La salida y el micrófono predeterminados se cambian con `IPolicyConfig`, la interfaz sin documentar del propio panel de sonido.
- **Sin repetir:** en su monitor, la barra de tareas propia se queda como el dock de Ubuntu: las apps, la papelera y el botón de Inicio al final, como *Mostrar aplicaciones* (se cambia de lado en *Configuración › Barra de apps › Elementos*). El reloj, la búsqueda (Actividades), la bandeja, la batería y la configuración están aquí arriba, y abajo ya no se leen. En los otros monitores, o con la barra superior apagada, la barra de tareas los sigue llevando.
- **Animaciones:** la barra baja desde arriba al aparecer, los menús crecen desde su botón, el resaltado del botón abierto se desliza al siguiente y lo que entra o sale de la barra (un módulo, el punto de los avisos) lo hace con un fundido corto. Con las animaciones de Windows apagadas, solo fundidos.
- **Ajustes:** si está encendida y si reserva su franja van en `%APPDATA%\My Dock\dock-topbar.json`, porque los usa Rust; lo que se ve en la barra, con los demás ajustes del dock. La barra no guarda nada: los avisos y el tema son del dock, y se los pide a él.
- **Sin Tauri:** `npm run dev` y abre `http://127.0.0.1:5173/topbar-preview.html`: la ventana del escritorio entera (la barra superior, los widgets y la barra de tareas) con datos de demostración sobre un paisaje de mentira. Lleva apps, iconos de la bandeja y una papelera inventados ([fake-icons.ts](src/preview/fake-icons.ts)) y se hace pasar por la ventana `desk`, así que la barra de tareas sabe que la barra superior está encima; los ajustes se quedan en memoria. `?theme=` con el id de un tema, `?panel=quick` (o `clock`, `hue`, `keyboard`, `stats`, `tray`, `ai`) abre ese menú, `?binmenu` el de la papelera, `?notopbar` la enseña sin barra superior, `?emptybin` con la papelera vacía, `?covered` pone una ventana de mentira encima de los widgets (se esconden), `?settings` enseña la página de ajustes (`?settings=bar`, la de la barra de apps) `?bg=plain` deja el fondo negro (con `frost`, la barra sigue enseñando el paisaje: es su captura) y `?search` abre el buscador encima de la barra de tareas. El [salvapantallas](#salvapantallas) y los [avisos de IA](#avisos-de-ia) tienen los suyos.

## Tema Vidrio Esmerilado

*Configuración › Apariencia › Temas › Vidrio Esmerilado* (o *Personalizar › Material › Esmerilado*, con los colores que quieras): las píldoras, las barras, sus menús, el buscador y Configuración llevan detrás el fondo de pantalla desenfocado, con grano, un brillo arriba y el color del tema encima ([wallpaper.rs](src-tauri/src/wallpaper.rs), [useFrostBackdrop.ts](src/hooks/useFrostBackdrop.ts) y `[data-material="frost"]` en [index.css](src/index.css)).

- **Por qué una captura:** el contenido web de una ventana transparente no ve lo que hay detrás de ella: `backdrop-filter` solo desenfoca la propia página. Así que, al elegir el tema, el dock captura el fondo de cada monitor y lo pinta debajo de cada superficie, en su sitio exacto (`background-attachment: fixed`, movido según dónde está la ventana), y eso es lo que desenfoca una capa `::after` (`blur(26px) saturate(1.6)`; 34 px en los paneles grandes).
- **La captura:** primero, lo que se ve en la ventana del fondo del escritorio, aunque la tapen otras (`PrintWindow`, sin los iconos ni las ventanas de encima): es donde dibujan los fondos animados (Wallpaper Engine, Lively…), y con ellos el fondo de Windows es una imagen negra de relleno. Si no hay esa ventana o sale negra, el fondo de cada monitor como lo pinta Windows (`IDesktopWallpaper`: su imagen, su ajuste y el color de detrás). Va en memoria a media resolución (1280 px el lado largo, JPEG) y se sirve en `http://dockwall.localhost/<monitor>?v=<versión>`, solo a las ventanas del dock.
- **Al día:** con el tema puesto se mira cada 8 s si cambió la imagen, la presentación o las pantallas, y se vuelve a dibujar. Un fondo animado no avisa al cambiar: *Capturar otra vez*, debajo de los temas, lo vuelve a sacar. Con otro tema se suelta todo.
- **Límite:** un `transform` en la superficie o en un antepasado (aunque sea `translateX(0)`) rompe `background-attachment: fixed`, y se ve la esquina de la imagen en vez de lo que hay detrás. Las animaciones lo usan solo mientras se mueven y, quietas, lo dejan en `none`; `filter` y `opacity` no lo rompen.
- **Los temas** se eligen en píldoras con el aspecto de cada uno (su color, borde y material, y el punto del acento), en 4 columnas (2 si Configuración es estrecha).

## Salvapantallas

Como los de Linux: tras 2 horas sin usar el equipo, o cuando lo pides, un reloj grande en el centro de cada monitor sobre el fondo de pantalla esmerilado y, debajo, lo que importa en poco espacio ([screensaver.rs](src-tauri/src/screensaver.rs), [src/saver/](src/saver/), [ScreensaverSection.tsx](src/components/sections/ScreensaverSection.tsx)). No bloquea el equipo: lo que dejaste corriendo sigue igual. Se configura en *Configuración › Salvapantallas*, con una vista previa y *Probar*.

- **Cuándo sale:** tras el rato elegido sin tocar el teclado ni el ratón (de 5 min a 4 h; 2 h al empezar), que Rust mira cada 5 s (`GetLastInputInfo`). No cuenta con una app o un juego en pantalla completa en algún monitor (un mando no es «usar» para Windows), si algo pide que la pantalla siga encendida (un vídeo, una presentación: `ES_DISPLAY_REQUIRED`) ni con el equipo bloqueado; las dos primeras se pueden quitar. También sale al momento con el botón *Salvapantallas* de los ajustes rápidos de la barra superior y, si lo eliges, con Win+L.
- **Lo que enseña:** la hora (24 o 12 h, con segundos si quieres) y la fecha sobre la captura del fondo de pantalla (la de [Vidrio Esmerilado](#tema-vidrio-esmerilado), aunque no lleves ese tema), con el desenfoque y el oscurecido que elijas; sin captura, un degradado. El reloj se mueve despacio para no marcar la pantalla. Debajo, en una fila de fichas: lo que suena, lo próximo (el Pomodoro en marcha, el siguiente evento de las próximas 12 h o recordatorio y los paquetes que llegan hoy), los programas que siguen trabajando (los 3 que más CPU usan, desde el 5 %, cada 5 s: [processes.rs](src-tauri/src/processes.rs)) y los avisos que llegaron mientras no estabas, por app (su texto, solo si lo eliges). En los otros monitores, un reloj pequeño o nada; también puede salir solo en el principal.
- **Al volver:** una tecla, un clic, la rueda o mover el ratón lo quitan de todos los monitores y la app de antes recupera el foco; la tecla no le llega a la app de debajo. Al sacarlo con un clic o con Win+L, soltar el botón o las teclas no cuenta.
- **Win+L** (apagado al empezar): Windows bloquea antes de que un gancho de teclado pueda impedirlo, así que, mientras el dock está abierto, se pone la directiva que quita el bloqueo (`DisableLockWorkstation` en `HKCU\Software\Microsoft\Windows\CurrentVersion\Policies\System`) y el gancho de [win_keys.rs](src-tauri/src/win_keys.rs) abre el salvapantallas. Se deja como estaba al apagarlo, al cerrar el dock y, si el dock se cerró de golpe, al volver a abrirlo (lo que había antes se guarda en `lockPolicy`). Con la directiva puesta tampoco bloquea el *Bloquear* de Ctrl+Alt+Supr; el del dock (los ajustes rápidos, el buscador, la botonera del teléfono) la quita un momento, bloquea y la vuelve a poner a los 3 s (`lock_workstation`).
- **Ajustes:** cuándo sale, en qué monitores y Win+L van en `%APPDATA%\My Dock\screensaver.json`, porque los usa Rust; cómo se ve y qué lleva debajo, con los demás ajustes del dock (`screensaver` en [settings.store.ts](src/stores/settings.store.ts)).
- **Sin Tauri:** `topbar-preview.html?saver`, con avisos, un Pomodoro, un evento y un paquete de mentira (`&secondary`, el de los otros monitores), y `?settings=screensaver`.

## IA local

Una API de solo lectura con lo que sabe el dock, en JSON, para que una IA de la propia PC (Ollama u otra) lo entienda y te sugiera cosas ([ai_api.rs](src-tauri/src/ai_api.rs), [ai-snapshot.ts](src/lib/ai-snapshot.ts), [useAiApi.ts](src/hooks/useAiApi.ts), [AiApiSection.tsx](src/components/sections/AiApiSection.tsx)). Está apagada hasta que la enciendes en *Configuración › IA local*, que enseña la dirección, el token, qué se comparte y lo que ve la IA (el resumen y el JSON, tal cual).

| Petición | Qué devuelve |
| --- | --- |
| `GET /api/health` | Si está encendida y la versión del dock (sin token) |
| `GET /api` | Qué hay y cómo pedirlo |
| `GET /api/state` | Todo el estado (`?pretty=1`, con sangría) |
| `GET /api/state/<sección>` | Una sección: `time`, `weather`, `packages`, `finances`, `focus`, `agenda`, `notifications`, `media`, `system`, `settings` o `ai` |
| `GET /api/summary` | Un resumen en texto, en español, para ponerlo en el prompt |
| `GET /api/processes` | Los programas que más CPU usan ahora |
| `POST /api/notify` | Un [aviso de la IA](#avisos-de-ia) |

- **Dónde:** `http://127.0.0.1:47210`, solo en 127.0.0.1 (nada de fuera de la PC llega), con el token de Configuración en `Authorization: Bearer <token>` (o `X-Dock-Token`, o `?token=`); *Cambiar el token* deja fuera al anterior. No atiende a los navegadores (con `Origin`, un 403) ni a otro nombre que apunte a 127.0.0.1 (mira el `Host`), para que una página web no pueda leerlo. Como mucho 120 peticiones cada 10 s y 20 avisos por minuto. Si está encendida y el token van en `%APPDATA%\My Dock\ai-api.json`. Si el puerto está ocupado, Configuración lo dice.
- **El estado** lo arma la UI del dock con lo que tienen sus stores (`buildAiSnapshot`) y se lo manda a Rust cuando algo cambia (como mucho cada 3 s) y cada minuto; Rust le añade lo del momento en que se pide: la hora (`time.now`), hace cuánto se armó (`meta.snapshotAgeSeconds`), la batería y los programas que más trabajan. Las fechas van en ISO 8601 con la zona, los montos en pesos y, en `meta.sections`, una frase por sección dice qué es, para que la IA no tenga que adivinar. Con la API encendida, si el clima lleva más de 30 min sin pedirse, el dock lo pide.
- **Qué comparte** (cada sección se apaga en Configuración): la hora, siempre; el clima (la ciudad, sin coordenadas), los paquetes (producto, tienda, estado y cuándo llegan; sin guía, clave de entrega, dirección ni enlaces), las finanzas (el mes, el anterior, presupuestos, suscripciones y próximos cobros; los movimientos, aparte), el foco (el Hue sin su dirección Bluetooth, No molestar, el Pomodoro y el Modo juego), la agenda (los eventos de 7 días sin el lugar, recordatorios, tareas y títulos de notas), las notificaciones (la app, el título y cuándo; el texto, solo si lo eliges), lo que suena, el sistema y cómo está configurado el dock. Nunca van tokens, contraseñas ni claves: cada sección copia a mano los campos que comparte y al final todo el texto pasa por un filtro (`scrubText`) que tapa enlaces, correos, números largos (guías, tarjetas, teléfonos), terminaciones de tarjeta, códigos de verificación y claves de entrega.
- **Con Ollama:** el [script de ejemplo](#el-botón-de-la-ia-y-tu-script) lee el estado, se lo cuenta a tu modelo y te manda su aviso; lo ejecuta el botón de la barra superior o el Programador de tareas.
- **Sin Tauri:** `topbar-preview.html?settings=ai-api` (`&aion`, como si estuviera encendida), con gastos, una suscripción y una tarea de mentira.

### El botón de la IA y tu script

Un botón en la [barra superior](#barra-superior) que ejecuta tu script de Python cuando quieres y enseña lo que contestó la IA ([ai_script.rs](src-tauri/src/ai_script.rs), [ai-script.py](src-tauri/src/ai-script.py), [AiPanel.tsx](src/topbar/AiPanel.tsx), [ai-script.ts](src/lib/ai-script.ts), [AiScriptSettings.tsx](src/components/sections/AiScriptSettings.tsx)). Se quita en *Configuración › Barra superior › A la derecha › IA local*.

- **En la barra:** una píldora partida en dos. La chispa le pregunta ya con el último modo y abre el menú para ver cómo va; la flecha abre el menú sin preguntar. Mientras piensa, la chispa gira; si termina con el menú cerrado, deja un punto (ámbar si salió mal) hasta que lo abras.
- **El menú:** qué le pides (*Lo más útil*, *Mi día*, *Dinero*, *Agenda*, *Paquetes*, *La PC* o *Descanso*), *Preguntar ahora* o *Detener* con lo que lleva, la última línea que escribió el script mientras corre, la respuesta como su tarjeta (el color y el icono de la categoría, la prioridad, lo segura que está, el modelo y su botón, que abre ese sitio del dock) y si salió también en la tarjeta. Debajo, lo que escribió el script (lo de stderr, en ámbar) y un interruptor para las tarjetas de la IA. Si falta algo, lo dice con su arreglo: crear el script de ejemplo, buscar Python o encender la API.
- **Configuración › IA local › Tu script:** el script (elegirlo en el diálogo de Windows, mostrarlo en su carpeta, editarlo en el Bloc de notas), el de ejemplo (crearlo o restaurarlo), Python (el que se encontró o uno elegido), el tiempo máximo (5 min al empezar), el modo del botón y *Probar ahora*. *Cada hora, solo* trae el comando de PowerShell para el Programador de tareas (`schtasks --% /Create /TN "My Dock\Sugerencia IA" /SC HOURLY …` con `pythonw.exe`, sin ventana).
- **Cómo lo ejecuta Rust:** solo un script a la vez, con el Python que encuentra (el elegido; `py.exe` del PATH; `python.exe` del PATH sin el de la Tienda, que puede abrir Microsoft Store; el del instalador de Python en `%LOCALAPPDATA%\Python\bin` y las carpetas de siempre, lo más nuevo primero). A cada uno se le pregunta `sys.executable` y la versión (como mucho 20 s), y se ejecuta ese. Sin ventana, en la carpeta del script, con `PYTHONIOENCODING=utf-8` y `PYTHONUNBUFFERED=1`, y con `MYDOCK_MANUAL=1` y `MYDOCK_MODO=<modo>` en el entorno (no como argumentos: un script tuyo no se rompe con ellos). Guarda las últimas 80 líneas (hasta 400 letras cada una). *Detener* o el tiempo máximo terminan el árbol entero con `taskkill /T /F`; sin un Job Object, porque cerrarlo mataría también un Ollama que haya abierto el script. El error es la última línea de stderr, o el código de salida.
- **Seguridad:** la página nunca manda una ruta: el script y Python se eligen en el diálogo nativo (solo `.py`, `.pyw` o un `.exe` que responda como Python 3) o es el de ejemplo, y solo las ventanas del dock lo pueden ejecutar. *Editar* abre el Bloc de notas de `System32`: abrir un `.py` con su programa lo ejecutaría. La configuración va en `%APPDATA%\My Dock\ai-script.json`.
- **Los avisos que pediste:** mientras corre el script que lanzó el dock, lo que llega a `POST /api/notify` lleva `requested` y sale sin los filtros de *Avisos de IA* (horas de silencio, máximo por hora…; solo lo calla tener las tarjetas apagadas) y no como prueba. Como los demás, va a la lista de notificaciones (si lo eliges) y cuenta para el máximo por hora, y el menú lo enseña con lo que hizo el dock (`shown` y `reason`). Lo que lanza el Programador de tareas no cambia: pasa por los filtros.
- **El de ejemplo** (*Crear el de ejemplo* lo deja en `%APPDATA%\My Dock\ia\sugerencia.py`; si ya había uno distinto, el tuyo queda como `sugerencia.py.bak`): Python sin dependencias. Lee el token de `ai-api.json` y `/api/state`, y lo convierte en líneas en español para el modelo (AHORA, AGENDA, DINERO, PAQUETES, EQUIPO, YA AVISADO…, con las horas en palabras: «hoy 5:00 p. m. (en 1 h 20 min)»); cada modo se queda con sus secciones. Si Ollama está cerrado, lo abre y lo espera. Le pregunta en `/api/chat` con un esquema JSON (`format`) cuyo primer campo, `analisis`, obliga al modelo a decir qué datos vio antes de escribir el aviso, y con las instrucciones (`INSTRUCCIONES`: qué elegir por orden, las reglas, cada campo y cuatro ejemplos inventados). Si no sale JSON, lo vuelve a pedir pensando (`think`). Recorta y comprueba el aviso y se lo manda al dock. Lanzado a mano, la IA siempre contesta; el Programador de tareas no gasta la tarjeta gráfica si los avisos están apagados, si ya salió el máximo de la hora o si estás jugando, y le cuenta a la IA las horas de silencio, las categorías calladas y la prioridad mínima. Arriba se cambian `MODELO` (`qwen3.5:9b` al empezar; si no lo tienes, el primero que haya), `PENSAR`, `TEMPERATURA` (0.6) y lo demás. `--manual --modo resumen` y `--prueba` (lo enseña sin mandarlo) para probarlo a mano; deja un registro sin el contenido de los avisos en `sugerencia.log`, junto a él.
- **Sin Tauri:** `topbar-preview.html?panel=ai&aion` (`&ai=setup`, `nopython`, `running` o `error`), con una respuesta inventada; *Preguntar ahora* la simula en unos segundos.

### Avisos de IA

Lo que la IA te quiere decir, en una tarjeta como las del banco y las de los paquetes, en el monitor del dock ([ai-notifications.ts](src/lib/ai-notifications.ts), [AiCard.tsx](src/alert/AiCard.tsx), [useAiNotifications.ts](src/hooks/useAiNotifications.ts), [AiNotificationsSection.tsx](src/components/sections/AiNotificationsSection.tsx)). El dock las recibe, decide si salen y las enseña; las escribe tu IA, como el [script de ejemplo](#el-botón-de-la-ia-y-tu-script).

- **La tarjeta:** oscura, con el color y el icono de su categoría (*Finanzas*, *Paquetes*, *Hogar*, *Descanso*, *Agenda*, *Clima*, *Sistema* u *Otro*), «IA local» con el modelo, el título, el mensaje, lo segura que está la IA (si lo dice) y, si trae una acción, un botón que abre ese sitio del dock (su píldora, si está, o su página de Configuración); *Ahora no* la descarta. Las de prioridad alta llevan un anillo y dicen *Importante*. Se va sola a los 12 s (se cambia), con sonido si lo eliges, y queda en la lista de notificaciones con «IA local» de app.
- **Cuáles salen** (*Configuración › Avisos de IA*): encendidos o no, la prioridad y la confianza mínimas, las categorías en silencio, cuántos por hora (6 al empezar), No molestar y unas horas de silencio (de 23:00 a 08:00 al empezar) en las que solo pasan los de prioridad alta. Lo que no sale por No molestar, por las horas de silencio o por el máximo por hora queda en la lista. Un aviso con `ttlMinutes` que ya caducó no sale.
- **El formato** (`POST /api/notify`, hasta 8 KB): `title` (hasta 90 letras) y `message` (hasta 320), obligatorios; `category` (si falta, `otro`) y `priority` (`baja`, `normal` o `alta`; si falta, `normal`), que también se entienden en inglés; `model`, `confidence` (de 0 a 1), `ttlMinutes` y `action` con `label` y `open`, uno de los sitios del dock: `expenses`, `packages`, `hue`, `calendar`, `timer`, `weather`, `notifications`, `productivity`, `media` o `system`. La respuesta dice si salió y, si no, por qué (`shown` y `reason`), para que la IA no lo repita; si el dock no contesta en 4 s, un 202 con `shown: null`. En `/api/state`, la sección `ai` trae los límites y los últimos avisos que salieron.
- **Probarlos:** Configuración trae siete de ejemplo (uno por categoría) y un formulario para escribir el tuyo. Salen marcados como prueba («no es real») y, con *Con los filtros* apagado, aunque los filtros no los dejarían pasar. Sin Tauri: `topbar-preview.html?aicard=finanzas` (o cualquier otra categoría; `&test`, como prueba) y `?settings=ai-notifications`.

## Hoja de ruta

Marca cada casilla al terminarla. Las fases están ordenadas por relación esfuerzo/impacto: conviene seguirlas en orden, pero los puntos dentro de una fase son independientes salvo que se indique lo contrario.

### Fase 1 · Terminar lo que está a medias

#### 1.1 Orden, zona y visibilidad de las píldoras persistentes

Hoy `WidgetsSection.tsx` (ahora [PillsSection.tsx](src/components/sections/PillsSection.tsx)) permite reordenar, mover de zona y ocultar píldoras, pero es un `useState` local marcado como "Próximamente"; [App.tsx](src/App.tsx) usa el orden fijo de [registry.ts](src/widgets/registry.ts).

- [x] Añadir `pillLayout: { id, zone, visible }[]` a [settings.store.ts](src/stores/settings.store.ts) con su valor por defecto derivado de `PILL_WIDGETS`.
- [x] En el `merge` del store, conservar el orden guardado y añadir al final las píldoras nuevas que no estén en la lista guardada (y descartar las que ya no existan).
- [x] Sustituir el `useState` de `WidgetsSection` por el store y quitar el chip "Próximamente".
- [x] En `App.tsx`, calcular `LEFT/RIGHT` a partir de `pillLayout` (filtrando `visible`) en lugar de las constantes.
- [x] Respetar el caso especial de `settings` (`locked`) y de `privacy` (solo aparece con mic/cámara en uso).
- [x] Opcional: arrastrar y soltar en lugar de botones subir/bajar.

#### 1.2 Decidir qué hacer con `WidgetGrid`

`WidgetGrid.tsx` se montaba oculto (`hidden`) con datos de maqueta ("Noviembre 2026", "hace 2 s"…) y `QuickTogglesTile.tsx` era falso.

- [x] Decidir: **convertirlo en "modo panel"** (vista a pantalla completa con un atajo) o **eliminarlo**. → **Eliminado**: la paleta de comandos y las vistas previas de las píldoras ya cubren ese papel.
- [x] ~~Si se mantiene: no montarlo mientras está oculto (render condicional, no `hidden`).~~ No aplica: ya no se monta.
- [x] ~~Conectar cada tile a su store real (calendario, sistema, timer, notificaciones, juegos).~~ No aplica.
- [x] ~~Añadir el atajo en [lib/shortcuts.ts](src/lib/shortcuts.ts) y un comando en la paleta.~~ No aplica.

#### 1.3 Documentación

- [x] Sustituir el README de la plantilla de Vite por uno propio.
- [x] Documentar cómo compilar el helper y registrar su identidad ([register-identity.ps1](helper/register-identity.ps1)).
- [x] Añadir capturas o un GIF del dock. (Capturas en [docs/screenshots/](docs/screenshots/); el GIF queda pendiente.)

### Fase 2 · Infraestructura de una app distribuida

#### 2.1 Icono en la bandeja del sistema

Hecho ([tray.rs](src-tauri/src/tray.rs)).

- [x] Icono con menú: Ocultar/Mostrar el dock, Configuración…, Reiniciar, Salir. Clic izquierdo: ocultar o mostrar.
- [x] Usa el icono de la app ([src-tauri/icons/icon.ico](src-tauri/icons/icon.ico)).
- [x] Ocultar a mano no se guarda (al reiniciar vuelve a verse) y gana al monitor: si el elegido se desconecta y vuelve, sigue oculto. Un atajo global lo vuelve a mostrar.
- [x] Reiniciar lanza una instancia nueva que toma el relevo de la actual (como `desktop:tauri`), sin un momento con dos docks.

#### 2.2 Actualizaciones automáticas

- [x] Añadir el actualizador de Tauri (`tauri-plugin-updater`) con GitHub Releases ([updater.rs](src-tauri/src/updater.rs), [release.yml](.github/workflows/release.yml)).
- [x] Comprobar actualizaciones al iniciar y cada 6 horas; descargar en segundo plano ([useUpdater.ts](src/hooks/useUpdater.ts)).
- [x] Avisar en la isla de actividad ("Actualización lista · Reiniciar").
- [x] Opción en Configuración → Inicio y actualizaciones para desactivarlo ([UpdateSettings.tsx](src/components/sections/UpdateSettings.tsx)).

#### 2.3 Exportar e importar ajustes

- [ ] Comandos para exportar e importar en [store.rs](src-tauri/src/store.rs), con los diálogos de guardar y abrir (JSON).
- [ ] Validar claves conocidas (`my-dock:*`) al importar y recargar la ventana.
- [ ] Botones en la configuración (nueva sección "General" o en "Pantalla").

#### 2.4 Primer arranque guiado

- [ ] Detectar primer arranque (flag en el store).
- [ ] Pasos: permiso de notificaciones → registrar identidad del helper → inicio con Windows → elegir tema.
- [ ] Reutilizar `ScreenPanel` como contenedor del asistente.

#### 2.5 Tests y CI

- [ ] Añadir Vitest (`npm run test`).
- [ ] Tests de la lógica pura de [src/lib/](src/lib/):
  - [ ] [calendar/ics.ts](src/lib/calendar/ics.ts) (eventos recurrentes, zonas horarias, todo el día)
  - [ ] [palette/calc.ts](src/lib/palette/calc.ts), [search/arrange.ts](src/lib/search/arrange.ts) y [search/convert.ts](src/lib/search/convert.ts)
  - [ ] [timer.ts](src/lib/timer.ts), [reminders.ts](src/lib/reminders.ts), [dnd.ts](src/lib/dnd.ts)
- [ ] GitHub Actions: `lint` + `tsc -b` + `test` + compilación del helper en `windows-latest`.

### Fase 3 · Funciones nuevas

#### 3.1 Centro de control (Quick settings)

Sustituye a los antiguos QuickToggles de maqueta (eliminados en 1.2). Empezar por lo que el helper ya casi tiene.

- [x] **Salida de audio:** listar dispositivos y cambiar el predeterminado (`IPolicyConfig`), también el del micrófono. Se hizo en Rust ([quick.rs](src-tauri/src/quick.rs)), no en el helper.
- [ ] Brillo del monitor (WMI `WmiMonitorBrightnessMethods` en portátiles; DDC/CI en externos).
- [x] Wi-Fi y Bluetooth (APIs `Windows.Devices.Radios`) y modo oscuro de Windows.
- [ ] Luz nocturna.
- [ ] Interruptor de No molestar y de "modo juego" (ver 3.3).
- [x] UI: los ajustes rápidos de la [barra superior](#barra-superior).
- [ ] Acciones en el buscador: de momento, solo encender y apagar el foco Hue.

#### 3.2 Mezclador de volumen por app

- [x] En el helper, enumerar sesiones de audio (`IAudioSessionManager2`) con nombre y volumen, agrupadas por ejecutable ([AudioSessions.cs](helper/AudioSessions.cs)). El icono lo saca la parte de Rust del ejecutable, y la ruta no llega a la interfaz.
- [x] Órdenes `media sessions-get`, `media session-volume <id> <0-100>` y `media session-mute <id>` (el id es un hash del ejecutable, no el pid: una app con varios procesos sale una sola vez).
- [x] Lista plegable "Volumen por app" al pie de la píldora de música abierta ([Mixer.tsx](src/components/media/Mixer.tsx)); de momento solo en la versión con Tauri.

#### 3.3 Modo juego automático

Hecho en la versión con Tauri: [game_mode.rs](src-tauri/src/game_mode.rs) detecta y [lib/game-mode.ts](src/lib/game-mode.ts) actúa.

- [x] Detección: la ventana activa ([WindowMode.cs](helper/WindowMode.cs)) es de un ejecutable dentro de la carpeta de un juego de Steam, Epic o GOG; opcionalmente, cualquier app en pantalla completa (salvo navegadores, vídeo y presentaciones). Termina al cerrarse el juego o tras 10 min en segundo plano (p. ej. Wallpaper Engine, que vive en la bandeja); Alt+Tab no la corta.
- [x] Al entrar: No molestar (si no estaba ya) y, opcional, una escena de la luz Hue. No se oculta el dock: la capa de la ventana ya lo pone detrás del juego.
- [x] Al salir: resumen en la isla de actividad ("Jugaste 1 h 20 min · 3 avisos", partidas de más de 2 min) y se deshace lo anterior (la luz vuelve a como estaba). Sobrevive a reiniciar el dock a mitad de partida.
- [x] Ajustes en *Configuración › Concentración › Modo juego*: activar, pantalla completa, No molestar, escena de la luz, resumen y lista de "no son juegos" (con un botón en la partida en curso).
- [x] Píldoras fluidas mientras juegas ([priority.rs](src-tauri/src/priority.rs)): el dock no toma el foco, así que el juego sigue siendo la ventana activa y Windows le da preferencia en la CPU y la GPU. Durante la partida, el dock y sus procesos de WebView2 suben a prioridad *por encima de lo normal* en la CPU y *alta* en la GPU, y al terminar vuelven a como estaban. Se desactiva en la misma sección.

#### 3.4 Perfiles o escenas

Depende de **1.1**.

- [ ] Modelo `Profile { name, theme, dnd, pillLayout, appBarVisible }` en un store nuevo.
- [ ] Guardar el estado actual como perfil y aplicarlo con un clic, desde el buscador o con un atajo.
- [ ] Opcional: aplicar un perfil automáticamente por horario o al entrar en modo juego.

#### 3.5 "Próxima reunión" en la isla de actividad

- [ ] Detectar enlaces de Meet / Teams / Zoom en `URL`, `LOCATION` y `DESCRIPTION` de los eventos ([ics.ts](src/lib/calendar/ics.ts)).
- [ ] X minutos antes, mostrar en [ActivityIsland.tsx](src/components/ActivityIsland.tsx) una cuenta atrás con botón "Unirse".
- [ ] Nuevo interruptor en `ActivitySettings` y en la sección de Widgets.

#### 3.6 Monitor del sistema más completo

- [ ] Ampliar `SystemStats` ([types/media.ts](src/types/media.ts) y [SystemStats.cs](helper/SystemStats.cs)) con batería %, disco (uso/actividad) y temperatura si está disponible.
- [ ] Top 5 procesos por CPU/RAM con opción de cerrarlos.
- [ ] Mostrarlo en [SystemWidget.tsx](src/widgets/pill/SystemWidget.tsx) y en su peek.

#### 3.7 Paleta de comandos más potente

La paleta pasó a ser el [buscador](#buscador) ([src/lib/search/](src/lib/search/)); las acciones del dock siguen en [palette/commands.ts](src/lib/palette/commands.ts).

- [x] Cambiar a una ventana abierta (datos de [RunningApps.cs](helper/RunningApps.cs)).
- [x] Comandos de sistema: bloquear, suspender, reiniciar, apagar (con confirmación) y vaciar la papelera ([windows.ts](src/lib/search/windows.ts)).
- [x] Conversor de unidades junto a la calculadora: longitud, peso, volumen y temperatura ([convert.ts](src/lib/search/convert.ts)).
- [ ] Divisas y zonas horarias.
- [ ] Selector de emoji.
- [x] Búsqueda de archivos: con un índice propio ([search_index.rs](src-tauri/src/search_index.rs)) en vez de Windows Search.
- [x] En todos los discos (los USB, mientras están conectados); los internos se vigilan para no recorrerlos sin necesidad ([search_watch.rs](src-tauri/src/search_watch.rs)).

#### 3.8 Portapapeles avanzado

- [ ] Fragmentos fijos (snippets) con nombre, que salgan en el buscador.
- [ ] OCR de imágenes copiadas (`Windows.Media.Ocr` en [ClipboardMode.cs](helper/ClipboardMode.cs)).
- [ ] "Pegar como texto sin formato".

#### 3.9 Barra de tareas propia (solo Tauri)

La barra de apps hace de barra de tareas en su propia ventana o, en el monitor principal, en la del escritorio con la barra superior y los widgets ([taskbar.rs](src-tauri/src/taskbar.rs), [TaskbarApp.tsx](src/taskbar/TaskbarApp.tsx), [desk.rs](src-tauri/src/desk.rs)); se configura en *Configuración › Barra de apps* ([BarSection.tsx](src/components/sections/BarSection.tsx)).

- [x] Cualquier monitor y borde (abajo, arriba, izquierda, derecha) y alineación de los iconos; el aspecto (tamaño, lupa, ocultación) pasa de *Apps* a esta sección.
- [x] Ocultar la barra de Windows de ese monitor. Pone la ocultación automática de Windows (es global) y la devuelve al cerrar el dock, al arrancar si quedó oculta (`taskbar-restore.json`) y, si el dock muere, desde el helper ([TaskbarGuard.cs](helper/TaskbarGuard.cs)).
- [x] Reservar espacio (appbar con `SHAppBarMessage`) para que las ventanas maximizadas no queden debajo. Solo se aparta de una ventana en pantalla completa en su monitor.
- [x] Ventanas abiertas de las apps sin fijar ([RunningApps.cs](helper/RunningApps.cs)): clic para traerla o minimizarla, lista de ventanas si tiene varias, y fijar, minimizar o cerrar con clic derecho.
- [x] Botón de Inicio (tecla Windows, o el [buscador del dock](#buscador) si tiene la tecla Windows) y de la bandeja: la barra de Windows asoma con el foco en sus iconos (Win+B) y se oculta sola al dejar de usarla.
- [x] Búsqueda (Win+S, o el [buscador del dock](#buscador) si tiene la tecla Windows), reloj y fecha (clic: calendario y notificaciones de Windows, Win+Alt+D), batería si la hay y franja de *Mostrar escritorio* (Win+D) al final; cada uno se puede quitar en *Elementos* ([SystemItems.tsx](src/widgets/taskbar/SystemItems.tsx)).
- [x] Arrastrar los iconos para reordenarlos ([useReorder.ts](src/widgets/taskbar/useReorder.ts)): el orden de las fijadas se guarda (también en el dock); el de las abiertas sin fijar dura mientras sigan abiertas.
- [x] Contador de notificaciones también en las apps abiertas sin fijar (por el nombre de la app).
- [x] Importar las apps fijadas en la barra de Windows (*Apps*): sus accesos directos de `User Pinned\TaskBar`. Las de la Store no dejan acceso directo ahí y no se importan.
- [x] Vistas previas de las ventanas al pasar el puntero por un icono (fijado o no) con alguna abierta ([WindowPreviews.tsx](src/widgets/taskbar/WindowPreviews.tsx), [thumbnails.rs](src-tauri/src/thumbnails.rs)): miniaturas en vivo de DWM pintadas en los huecos de cada tarjeta; clic para ir a ella y X para cerrarla. Las minimizadas enseñan el icono (DWM no tiene su imagen).
- [x] Bandeja dentro de la barra ([tray_icons.rs](src-tauri/src/tray_icons.rs), [TrayItems.tsx](src/widgets/taskbar/TrayItems.tsx)): los iconos que Windows tiene a la vista, en la barra; los ocultos, en la flecha. Se leen de la bandeja del Explorador (sus ToolbarWindow32, con un búfer en su proceso) sin sustituirla, y los clics le llegan a cada app con los mismos mensajes que manda Windows, según la versión con la que registró el icono (mismo protocolo que PixelPerch, MIT). Solo Windows 10: si no se pueden leer, la flecha hace asomar la bandeja de Windows, como antes.
- [x] Forma notch (*Aspecto › Forma*): la barra pegada al borde, redondeada solo por dentro y con "hombros" curvos donde se une al borde. Vale también para la barra del dock.
- [x] Soltar archivos ([open_with.rs](src-tauri/src/open_with.rs)): sobre un icono se abren con esa app (su programa; las de la Store, con IApplicationActivationManager); quieto un momento sobre una app abierta, su ventana viene al frente para soltarlos dentro; en la barra fuera de los iconos, los programas y accesos directos se fijan. Mismo enfoque que PixelPerch (MIT). Para recibirlos, la barra deja de dejar pasar el ratón cuando un arrastre que viene de fuera entra en ella (y vuelve a dejarlo pasar si sale).
- [x] Contenedor fijo: al pasar el ratón la barra no cambia de tamaño; solo los iconos crecen (escala desde el borde) y lo que se abre encima (nombres, menús, vistas previas) se aparta lo que pueden crecer.
- [x] Vistas previas al momento: se abren casi al llegar al icono y, con unas abiertas, pasar a otra app cambia sin esperar.
- [ ] Listas de accesos (jump lists).
- [x] Una barra en cada monitor (*En todos los monitores*): ventanas `taskbar-<monitor>` además de la principal (`taskbar`, o `desk` en el monitor principal), que es la del monitor elegido. Oculta la barra de Windows de cada uno y reserva en cada uno. Todas muestran las mismas apps y ventanas.
- [x] Apartarse de las ventanas: se esconde (queda la pestaña) con una ventana maximizada en su monitor o con una que pise su franja; con el puntero encima sigue a la vista. Mientras está puesto no se reserva espacio.
- [x] Win+1…9 abren las apps de la barra en su orden (con Mayús, otra instancia) con un gancho de teclado de bajo nivel ([win_keys.rs](src-tauri/src/win_keys.rs)): la barra de Windows se queda esas teclas aunque esté oculta. Mismo enfoque que PixelPerch (MIT). Solo los atiende la barra principal.
- [x] Sin repetir lo de la [barra superior](#barra-superior) en su monitor: allí solo quedan las apps, la papelera e Inicio; el reloj, la búsqueda, la bandeja, la batería y la configuración van arriba. En la flecha de la barra superior van también los iconos del propio Explorador (`system` en [tray_icons.rs](src-tauri/src/tray_icons.rs): el dueño del icono es el proceso del Explorador).
- [x] El botón de Inicio, al principio o al final (al empezar, al final, junto a la papelera, como *Mostrar aplicaciones* en Ubuntu).
- [x] Con la forma del dock de Ubuntu ([AppBar.tsx](src/widgets/taskbar/AppBar.tsx), [bar-size.ts](src/widgets/taskbar/bar-size.ts)): huecos que llenan la barra (casi sin relleno y con las esquinas poco redondeadas), los iconos al 72 % del hueco, un punto del color de acento por ventana abierta (hasta 4) dentro del hueco, la app en primer plano con su hueco resaltado y una raya fina solo entre las fijadas y las abiertas sin fijar. Al pasar el puntero el hueco se aclara en vez de saltar. Sin el botón «+»: las apps se añaden en *Configuración › Barra de apps* (con la barra vacía, su aviso lleva ahí).
- [x] Papelera al final, junto a Inicio ([recycle_bin.rs](src-tauri/src/recycle_bin.rs)): con los iconos de Windows (vacía o llena); clic para abrirla, clic derecho para abrirla o vaciarla (lo confirma Windows). Si tiene algo lo dice el icono de la papelera del escritorio, que Explorer cambia en el registro al tirar algo o vaciarla: leerlo cuesta 0,2 ms y la barra lo pregunta cada 5 s. `SHQueryRecycleBinW` recorre la papelera de cada unidad (unos 150 ms en esta PC): solo si el registro no lo dice, y como mucho una vez por minuto. Se quita en *Elementos › Papelera*.

La ventana de la barra no guarda ajustes: refleja lo que guarda el dock (evento `store:changed`) y le pide a él abrir la configuración o fijar una app.

---

### Registro de avances

| Fecha | Punto | Notas |
| --- | --- | --- |
| 2026-11-29 | 1.1 | Distribución en `settings.store` (`pillLayout`) con lógica en [pill-layout.ts](src/widgets/pill-layout.ts); el interruptor del monitor del sistema pasa a ser su visibilidad (se migra); abrir una píldora oculta se ignora. Falta el arrastrar y soltar (opcional). |
| 2026-11-29 | 1.2 | Eliminados `src/widgets/grid/` (10 archivos) y `GridCard`: eran maqueta y se renderizaban ocultos. El bundle baja ~14 kB (~3,6 kB gzip). |
| 2026-11-29 | 1.3 | Secciones "Puesta en marcha" y "Helper nativo" (módulos, compilación, identidad, diagnóstico) y 6 capturas con datos de demostración. Corregido de paso "Dom 29 De Nov" en la píldora del calendario. |
| 2026-12-09 | 2.1 | Bandeja del sistema en la versión con Tauri. "Configuración…" abre el panel sin cerrarlo si ya estaba abierto (`openSettings` en [keyboard-mode.ts](src/lib/keyboard-mode.ts)). |
| 2026-12-09 | 3.3 | Modo juego en la versión con Tauri. La duración cuenta desde que se abrió el juego si fue hace menos de 3 min (la carga también es jugar) y, si termina por inactividad, hasta que dejó de ser la ventana activa. |
| 2026-12-09 | 3.2 | Mezclador de volumen por app en la versión con Tauri. La lista se pide al abrirlo y cada 2 s mientras está abierto; tras mover una barra, durante 1,5 s manda el valor puesto a mano sobre el que llegue. |
| 2026-12-09 | 3.9 | Barra de tareas propia en la versión con Tauri, en tres pasos: ventana propia con monitor, borde y alineación (y la barra de Windows oculta), ventanas abiertas y botones de Inicio y bandeja. Corregido de paso: una ventana maximizada ya no cuenta como pantalla completa (con la barra de Windows en ocultación automática cubre todo el monitor). |
| 2026-12-10 | 3.9 | Barra de tareas: búsqueda, reloj y fecha, batería y mostrar escritorio; arrastrar para reordenar; contador de notificaciones en las apps sin fijar; importar las fijadas de la barra de Windows. Ideas tomadas de PixelPerch (MIT), sin copiar código. |
| 2026-12-10 | 3.9 | Barra de tareas: una en cada monitor, apartarse de las ventanas (maximizadas o que la pisen) y Win+1…9. La lista de ventanas abiertas lleva la cuenta de qué barras la usan (cerrar una no se la apaga a las demás). |
| 2026-12-10 | 3.9 | Barra de tareas: vistas previas de las ventanas con miniaturas en vivo de DWM. DWM las pinta encima de todo el HTML de la ventana, así que se piden con la tarjeta ya quieta y se recolocan si la lupa mueve el icono; sobre un menú o las vistas previas la lupa no se mueve. |
| 2026-12-10 | 3.9 | Barra de tareas: bandeja dentro de la barra. La ficha de cada icono en el Explorador no está documentada: su versión (0 o 4) se dedujo leyéndola (Steam y otras con la API antigua dan 0). Si la app ya destruyó el HICON que le dio al Explorador, se usa el icono de su programa. |
| 2026-12-10 | 3.9 | Barra de tareas: forma notch y soltar archivos sobre las apps. Las rutas solo pasan a un programa si son completas y existen, cada una entre comillas (nunca un modificador). |
| 2026-12-10 | 3.9 | Barra de tareas: contenedor fijo al ampliar los iconos y vistas previas al momento. |
| 2026-12-24 | 1.1 | Configuración reorganizada en 16 páginas y 5 grupos, con menú lateral y buscador (Ctrl+K) ([ScreenPanel.tsx](src/components/ScreenPanel.tsx), [settings-pages.ts](src/lib/settings-pages.ts)). Widgets se reparte entre Píldoras, Concentración, Actividades en vivo, Portapapeles y Foco Hue; Apps y Barra de tareas se juntan en Barra de apps. Las píldoras se ordenan y cambian de lado arrastrándolas, con eventos de puntero: el arrastre HTML5 no funciona en la ventana del dock porque Tauri tiene el drop de archivos activado. |
| 2026-12-24 | Hue | La luz se controla desde la app del teléfono a través de la PC: `GET` y `POST /hue` en el servidor del teléfono ([hue.rs](src-tauri/src/hue.rs), [remote.rs](src-tauri/src/remote.rs)), con la misma lista blanca de comandos que la píldora. El servicio dice ahora qué escena o color con nombre tiene puesto la luz y si hay un amanecer o un dormir en marcha, y la píldora marca la escena puesta. Las claves de las escenas propias quedan en ASCII («Noche cálida» → `custom-noche-calida`): con tildes, el dock las rechazaba y no se podían poner ni borrar. |
| 2026-12-24 | Paquetes | Tarjetas de tus compras de Mercado Libre y Amazon desde el correo ([PackageCard.tsx](src/alert/PackageCard.tsx), [package-email.ts](src/lib/package-email.ts), [packages.ts](src/lib/packages.ts)) y la píldora *Paquetes*. Las lee el mismo script de Gmail que las suscripciones, que pasa a llamarse [correo.gs](scripts/apps-script/correo.gs); las fechas y el texto plano de los correos se comparten en [email-text.ts](src/lib/email-text.ts). El resumen viaja con los totales aparte y como mucho 12 filas, porque Rust no acepta tarjetas de más de 8 KB. En las fotos de Edge sin ventana con `--virtual-time-budget`, las animaciones de opacidad con retraso se quedan a medias: se sacaron en tiempo real por el protocolo de DevTools. |
| 2026-12-24 | Paquetes por WhatsApp | Los WhatsApp de Mercado Libre, Amazon y las paqueterías cambian el estado de los paquetes ([package-chat.ts](src/lib/package-chat.ts), `applyChatEvent` en [packages.ts](src/lib/packages.ts)), con el mismo lector que los correos (`parseShipping`, con las frases de los chats aparte para no cambiar cómo se leen los correos). Solo actualizan paquetes conocidos y, si hay duda de cuál, ninguno. *Ya está cerca* también sale sin paradas («a 10 minutos», «está cerca», con la hora límite) y como *Está en tu puerta*, con la palabra clave para recibirlo (los formatos de Mercado Libre: «Comenzamos el recorrido», «Prepárate, estamos cerca», «Llegué, estamos en la puerta»). Las notificaciones de la nube guardan `sentAt` (cuándo se mandaron): con la PC apagada, un WhatsApp de la mañana llegaba con la hora de encenderla y le ganaba al correo de «entregado». |
| 2026-12-25 | Buscador | Buscador propio en lugar de la paleta de comandos y del de Windows ([SearchPanel.tsx](src/components/search/SearchPanel.tsx), [src/lib/search/](src/lib/search/), [search.rs](src-tauri/src/search.rs), [search_index.rs](src-tauri/src/search_index.rs)): apps, programas fuera del menú Inicio, archivos, ajustes y comandos de Windows, acciones del dock, cálculos y la web, con pestañas y un panel con las acciones de cada resultado. La tecla Windows va en el gancho de Win+1…9, que pasa a llamarse [win_keys.rs](src-tauri/src/win_keys.rs): al bajar Win se pulsa una tecla sin significado (`0xE8`), así Windows no la ve sola y no abre Inicio al soltarla; lo simulado pasa sin mirarlo para que `Ctrl+Esc` siga abriendo Inicio. Las letras en orden con saltos metían ruido («code» encontraba «Opciones de inicio de sesión»): ahora solo cuentan las iniciales (cada letra empieza una palabra). `run_as_admin` no espera a UAC, así que cancelarlo no sale como fallo. Se quitaron `palette/match.ts` y los comandos de apps, juegos, calculadora y web de la paleta. Con Vite 8, el optimizador de dependencias puede dejar dos copias de React («Invalid hook call»): `npm run dev -- --force`. |
| 2026-12-25 | Buscador: Inicio y temas | Windows aún abría Inicio, con su búsqueda y su barra encima de la propia: con Win pulsada un rato, la tecla se repite después de `0xE8`, así que lo último que Windows veía al soltarla era Win, y el botón Inicio de la barra propia simulaba Win. Ahora, al soltar una Win sin otra tecla que Windows viera, el gancho se traga el soltar real y manda `0xE8` y un soltar simulado en una sola llamada a `SendInput` (si falla, deja pasar el real para que Win no se quede pulsada), y los botones Inicio y Buscar abren el buscador del dock; `Ctrl+Esc` y el resultado *Menú Inicio de Windows* abren el de Windows. Un gancho de bajo nivel que tarda más de `LowLevelHooksTimeout` en responder (como mucho 1 s desde Windows 10 1709) se quita sin avisar: el hilo del gancho va con prioridad alta y lo renueva cada 30 s con el teclado quieto, poniendo el nuevo antes de quitar el viejo. El panel sigue el tema ([SearchPanel.tsx](src/components/search/SearchPanel.tsx)): `pill-surface` (color, degradado, borde y cristal) sobre el fondo opaco de Configuración; al 72 % y al 95 % todavía se leía el texto de una ventana clara de detrás. Con `tauri dev` abierto, otro `npm run dev` falla por el puerto, pero antes vacía la caché de dependencias de Vite. |
| 2026-12-25 | Buscador: todos los discos | El índice busca también en los demás discos ([search_watch.rs](src-tauri/src/search_watch.rs)): uno por letra en *Configuración › Buscador › Discos*, todos encendidos menos la red. Medido en la PC de desarrollo (cinco discos, contando sin nombres): las bibliotecas de juegos eran casi nueve de cada diez entradas de un disco, y C: entero, un millón, con 700 000 de Windows y los programas y 150 000 en carpetas con punto (`.rustup`, `.vscode`, `.nuget`); sin ellas, todo queda en unas 330 000 entradas. Cada carpeta y cada disco es un árbol aparte para recorrer solo el que cambió, y los internos se vigilan con `ReadDirectoryChangesW` (un hilo con E/S superpuesta, solo cambios de nombre; lo oculto se mira con `GetFileAttributesW`). Los USB y discos externos no se vigilan: con su carpeta abierta, Windows no deja expulsarlos. Un disco fijo que va por USB se distingue por `IOCTL_STORAGE_QUERY_PROPERTY`, sin ser administrador. Leer la MFT o el diario USN, como Everything, sí pediría administrador. Con `SEM_FAILCRITICALERRORS`, un lector de tarjetas vacío no saca el aviso de Windows. Con todos los discos, buscar nombre a nombre tardaba 55-86 ms en la compilación de desarrollo; con `memchr` sobre todos seguidos, 29-38 ms. |
| 2026-12-26 | Paquetes: el WhatsApp como respaldo | Mercado Libre no manda correo al comprar, solo cuando cambia el envío, y hasta ahora un WhatsApp solo cambiaba paquetes que ya existían. Ahora el de la tienda crea el paquete si no es de ninguno (`newFromChat` en [packages.ts](src/lib/packages.ts)), con cuidado de no duplicarlo. Se probó la API oficial de Mercado Libre (una app del DevCenter, OAuth con PKCE) y se quitó: pedía una app aparte y su revisión, y los correos de compra se arreglan desde la cuenta. |
| 2026-12-26 | Buscador: cambiar a una ventana abierta | Las ventanas de la barra de tareas salen en el buscador (`windowResults` en [results.ts](src/lib/search/results.ts), con la misma lista que usa la barra). Pesan un poco más que las apps (32 frente a 30): si coinciden igual de bien, gana la ventana; al escribir solo el nombre de la app, la app suele quedar arriba y su ventana justo debajo. Se activan 150 ms después de cerrar el panel: al cerrarse el dock devuelve el foco a la ventana anterior y, si se activara antes, se lo quitaría. No entran en *Usado hace poco*, porque al cerrarlas ya no existen. |
| 2026-12-26 | Gastos | Control de gastos con los avisos de Nu y Klar ([expenses.ts](src/lib/expenses.ts), [expenses.store.ts](src/stores/expenses.store.ts), [useExpenses.ts](src/hooks/useExpenses.ts), [ExpensesSection.tsx](src/components/sections/ExpensesSection.tsx), [ExpensesWidget.tsx](src/widgets/pill/ExpensesWidget.tsx)): cada movimiento que entiende [bank-movements.ts](src/lib/bank-movements.ts) se apunta antes de mirar la regla de la app, como el cobro de las suscripciones, así que se guarda aunque el banco esté en *Silencio*. Klar entra como segundo banco (su color, el origen «Klar» y sus frases), pero sus textos no son públicos y los pocos avisos que llegaron a esta PC ya no estaban en el historial: se leen de forma genérica (el monto, el verbo y el comercio después de «en», «de» o «a»), así que conviene revisar los primeros de verdad. El mismo texto en la misma cuenta en menos de 5 minutos se apunta una vez, y una transferencia que sale de una cuenta y entra en la otra con el mismo monto en menos de 30 minutos queda como *Entre tus cuentas*; el pago de la tarjeta tampoco cuenta, porque sus compras ya contaron. Los dólares se pasan a pesos con un tipo de cambio fijo que se cambia a mano (18 por defecto): el aviso no trae el que usó el banco. En el CSV, los textos que empiezan con `=`, `+`, `-` o `@` llevan una comilla delante para que Excel no los lea como fórmula; los montos no, porque con ella un gasto quedaba como texto y no se podía sumar. Los avisos de la nube de más de 12 horas (la PC apagada) entran al historial sin pasar por `useIncomingNotifications`, así que se apuntan aparte (`noteLateExpense` en [useCloudInbox.ts](src/hooks/useCloudInbox.ts)); y los pendientes que se recogen juntos pueden compartir el milisegundo de `receivedAt`: con `>` solo contaba el primero, y ahora cuentan todos (los ya vistos con esa hora se recuerdan, así que descartar uno no repite el anterior). Un mismo aviso que llegue por dos caminos (mismo id y misma hora) se apunta una vez. |
| 2026-12-26 | Modo juego: prioridad | Con un juego abierto, las píldoras iban lentas aunque el Administrador de tareas no mostrara falta de recursos. La causa más probable (falta probarlo con un juego): el dock es `WS_EX_NOACTIVATE`, así que al usarlo la ventana activa sigue siendo el juego, y Windows reparte la CPU y la GPU a favor de la app activa; lo que dibuja WebView2 espera su turno en cada fotograma (hay reportes de lo mismo con un navegador en el segundo monitor mientras se juega en el principal, «solo con el juego en primer plano»). Ahora, durante la partida, el dock y los `msedgewebview2.exe` que cuelgan de él (comprobando que cada uno nació después que su padre, porque los pid se reutilizan) suben a `ABOVE_NORMAL_PRIORITY_CLASS` y a la clase de GPU alta (`D3DKMTSetProcessSchedulingPriorityClass`, de gdi32), y se repasan cada 30 s por si WebView2 crea procesos nuevos. Sin ser administrador, Windows deja pedir hasta tiempo real, pero no se usa: puede colgar el driver y quitarle demasiado al juego. El proceso de la GPU de WebView2 ya va por encima de lo normal en la CPU: se le sube solo la GPU, y al terminar cada proceso vuelve a lo que tenía. |
| 2026-12-26 | Paquetes: los avisos de la app | Los push de la app de Mercado Libre (la app del teléfono los reenvía con su nombre) cambian los paquetes como un WhatsApp de la tienda ([package-push.ts](src/lib/package-push.ts), `notePackagePush` en [usePackageAlerts.ts](src/hooks/usePackageAlerts.ts)). Traen el estado en el título y el producto cortado a 20 letras con «...» y «y N más» en el texto: se separa el producto y se le pasa a `parseShipping` como «Producto: …», como lo manda el script de los correos, así que no hizo falta tocar el lector. Si no es de ninguno de tus paquetes, lo crea (`newFromChat`). Se ignora la publicidad de la app sobre lo que viste o dejaste en el carrito, que también dice «llega mañana». El recuerdo de «esta tarjeta ya salió» pasó de ser por mensaje a ser por paquete: otro aviso del mismo paquete que no cambia lo que dice la tarjeta (el estado, la hora, la clave, quién lo recibió) y es de pocos minutos después no vuelve a salir en la isla, así que el WhatsApp y el push de lo mismo avisan una vez (uno con un código que no se entiende como clave sale siempre, para tenerlo a la mano). Los WhatsApp y los avisos de la nube de más de 12 horas no cambiaban sus paquetes (no pasan por `useIncomingNotifications`): ahora sí, sin tarjeta (`noteLatePackage`). |
| 2026-12-27 | Paquetes: la cámara de la entrada | *Ya está cerca* y *Está en tu puerta* muestran la cámara de un XVR Dahua de la casa ([camera.rs](src-tauri/src/camera.rs), [CameraView.tsx](src/alert/CameraView.tsx), [CameraSettings.tsx](src/components/sections/CameraSettings.tsx)). Medido con un DH-XVR1B04-I: la foto (`snapshot.cgi`) sale de 352×240 en unos 0.75 s, también pidiendo dos a la vez (da las mismas), y el MJPEG del substream da menos (0.6 por segundo); el video principal es H.265, que la vista web no reproduce. El XVR rechaza un reto digest reusado, así que cada foto pide uno nuevo sin credenciales; si rechaza el usuario o la contraseña, no se insiste (`rejected`), para no bloquear la cuenta. El MD5 y el SHA-256 son los de Windows (CNG) y la contraseña va cifrada con DPAPI y la entropía del dock: sin crates nuevos, solo la función `Win32_Security_Cryptography` de `windows`. La ventana de la tarjeta crece a 820 de alto para las de la cámara (`height_of` en [alert.rs](src-tauri/src/alert.rs)), y la píldora de «guardado en el dock» se coloca respecto al centro, donde termina la tarjeta al recogerse. Pruebas con los ejemplos de los RFC 2617 y 7616 (MD5 y SHA-256), el cifrado de ida y vuelta y una foto real (`camera::tests::real_camera`, con `--ignored`). |
| 2026-12-27 | Paquetes: el mapa del repartidor | *Ya está cerca* de Mercado Libre muestra el mapa de la página de la compra ([mercadolibre.rs](src-tauri/src/mercadolibre.rs), [ml-page.js](src-tauri/src/ml-page.js), [DeliveryMap.tsx](src/alert/DeliveryMap.tsx), [MercadoLibreSettings.tsx](src/components/sections/MercadoLibreSettings.tsx)). Mercado Libre no tiene una API con la ubicación del repartidor, y la clave del pedido que manda el script de Gmail no deja saber cuál es la compra: se busca en la lista por el producto. La página va en una ventana propia con la tarjeta de dueña (`owner`, así queda encima de ella y Windows la cierra con ella), transparente, sin foco y que el ratón atraviesa, de 1280×900 (o el monitor, si es más chico) y centrada en el hueco, para que se arme como en una PC; el mapa queda fijo en el hueco, achicado hasta un 70 % si es más ancho. El script oculta la página con `adoptedStyleSheets`, sin tocar el HTML que arma React. Un `position: fixed` queda dentro del primer antepasado con `transform`, `filter` o `contain`: a los del mapa se les quitan. Ocultar solo `<html>` no basta, porque lo que pide `visibility: visible` para sí le gana a lo heredado: se oculta cada elemento menos el mapa. Rust le pregunta el estado cada 400 ms (`eval_with_callback`; lo que hace con la respuesta va fuera del hilo principal). Probado en Edge sin ventana con páginas de mentira en 127.0.0.1, con datos inventados (14 casos: el producto cortado, sin producto, textos partidos, un Google Maps que React cambia por otro, un marco sin nombre, sin mapa, la sesión). La primera vuelta encontró un aviso de la página que se veía encima del mapa y el chat de ayuda (un marco fijo) tomado por el mapa. Falta probarlo con la página de verdad. |
| 2026-12-27 | Paquetes: tus compras de Mercado Libre | Para ir directo al mapa hacía falta el número de la compra, y ni la clave del script de Gmail ni los avisos lo traen. Con la sesión del mapa, el dock lee tu lista de compras en una ventana que no se ve (`ml_purchases` en [mercadolibre.rs](src-tauri/src/mercadolibre.rs) y el modo `list` de [ml-page.js](src-tauri/src/ml-page.js)) y cada paquete guarda la página de su compra ([ml-purchases.ts](src/lib/ml-purchases.ts), `applyListedPurchase` en [packages.ts](src/lib/packages.ts), [useMercadoLibreLinks.ts](src/hooks/useMercadoLibreLinks.ts)): solo, con cada aviso de uno que no la tiene (nada más la enlaza), o con *Actualizar desde Mercado Libre* (también el estado y las compras nuevas, sin tarjetas). Cada tarjeta de la lista se lee como un aviso de la tienda, con `parseShipping` y el producto como «Producto: …», así que no hizo falta otro lector. En la lista no se oculta la página como en el mapa: `innerText` no lee lo que tiene `visibility: hidden`. Rust solo deja pasar páginas de compras de `myaccount.mercadolibre.com.mx` con su número (hasta 60, con 16 renglones de 160 letras) y cierra la ventana siempre. El grupo de Configuración pasó a llamarse *Mercado Libre* ([MercadoLibreSettings.tsx](src/components/sections/MercadoLibreSettings.tsx)). Probado con las páginas de mentira (18 casos, 4 de la lista: con el texto partido, vacía y sin sesión), 20 pruebas de la lógica con lo que leyó el script (que no vaya para atrás, otra compra del mismo producto, la lista dos veces) y la página de Configuración del build en Edge sin ventana, con datos inventados. Falta probarlo con tu lista de verdad y ver que WebView2 arme la página con la ventana oculta. |
| 2026-12-28 | Widgets del escritorio | Los cuadros de paquetes y de finanzas del artefacto «Widget de paquetes del Dock» en el monitor principal ([desktop_widgets.rs](src-tauri/src/desktop_widgets.rs), [DesktopApp.tsx, hoy DesktopWidgets.tsx](src/desktop/DesktopWidgets.tsx), [desktop-widgets.ts](src/lib/desktop-widgets.ts), [DesktopWidgetsSection.tsx](src/components/sections/DesktopWidgetsSection.tsx)); con ellos encendidos, las píldoras *Paquetes* y *Gastos* se quitan de la barra. La ventana usa un modo nuevo de [window_layer.rs](src-tauri/src/window_layer.rs), `Desktop`: en vez de `HWND_BOTTOM` (con un fondo animado o una app debajo del escritorio quedaría oculta) se pone justo encima de la ventana visible más baja que no es el escritorio, y con Win+D pasa arriba. De paso, los protocolos `dockstore`, `dockshare` y el de las portadas de los juegos solo responden a las ventanas del dock (`own_view` en [lib.rs](src-tauri/src/lib.rs)): antes respondían a cualquier webview, también a las páginas de Mercado Libre que abre el dock. Probado con datos inventados (la lógica, Rust y la vista en un Edge sin ventana); falta verlo en el monitor de verdad, con Win+D y con un juego abierto. |
| 2026-12-29 | Paquetes: el mapa desde tu lista | En la lista de compras de verdad, la compra que va en camino es un `<li>` con el mapa del repartidor (un Google Maps) y, debajo, la foto con el enlace a su compra; no dice el producto. Por eso el mapa no la encontraba (la buscaba por el producto) y la lectura de la lista tomaba los textos del mapa («Google», «Combinaciones de teclas»…) por el producto. Ahora [ml-page.js](src-tauri/src/ml-page.js) lee la lista por `<li>`, deja fuera el mapa al leerla y muestra el de la compra ahí mismo (si no lo tiene, entra en su página). La reconoce por su número, por los últimos 4 del número de la compra, que ahora manda el script de Gmail ([correo.gs](scripts/apps-script/correo.gs), que hay que volver a pegar), o por la única que lleva mapa. Los paquetes nacen solo con los correos: el WhatsApp, la app y la lista ya no los crean (se quitó `newFromChat`). La tarjeta de *Está en tu puerta* se queda hasta cerrarla o hasta que el paquete se entrega (`alert_retire` y `alert_alive` en [alert.rs](src-tauri/src/alert.rs)), y la cámara pide una foto cada 5 s pasados 3 minutos. La ventana de Configuración va sin el marco de Windows: se mueve desde su cabecera (`data-tauri-drag-region`) y tiene sus propios botones de minimizar, maximizar y cerrar ([ScreenPanel.tsx](src/components/ScreenPanel.tsx), [capabilities/settings.json](src-tauri/capabilities/settings.json)). |
| 2026-12-29 | Barra superior, Vidrio Esmerilado y acciones rápidas | Una [barra superior](#barra-superior) como la de Ubuntu ([topbar.rs](src-tauri/src/topbar.rs), [quick.rs](src-tauri/src/quick.rs), [src/topbar/](src/topbar/), [TopBarSection.tsx](src/components/sections/TopBarSection.tsx)): escritorios y *Actividades*, la hora con el calendario, los avisos y lo que suena, los módulos del dock, CPU y RAM, la privacidad, el teclado y los ajustes rápidos (sonido con sus dispositivos, Wi-Fi, Bluetooth, modo oscuro y apagar). Windows no tiene API pública para los escritorios virtuales: se leen del registro del Explorador y se cambian con sus atajos; la salida y el micrófono predeterminados, con `IPolicyConfig` (sin documentar, la que usan EarTrumpet y SoundSwitch). En su monitor, la barra de tareas no repite el reloj ni la búsqueda, y los iconos del propio Explorador en la bandeja van a la flecha (se reconocen porque su dueño es el proceso del Explorador); el botón de Inicio pasa al final. Tema [Vidrio Esmerilado](#tema-vidrio-esmerilado) ([wallpaper.rs](src-tauri/src/wallpaper.rs), [useFrostBackdrop.ts](src/hooks/useFrostBackdrop.ts)): WebView2 no desenfoca lo que hay detrás de una ventana transparente, así que se captura el fondo (la ventana del escritorio con `PrintWindow`, que también ve los fondos animados; si no, `IDesktopWallpaper`) y se pinta debajo de cada superficie con `background-attachment: fixed`, que un `transform` en un antepasado rompe (se ve la esquina de la imagen; `filter` y `opacity`, no). Los temas pasan de tarjetas con un degradado a píldoras de 4 columnas con su aspecto. En el buscador, acciones rápidas para encender y apagar el foco Hue. Probado con datos inventados (tipos, ESLint, 167 pruebas de Rust y las vistas previas en un Edge sin ventana); falta probar en la PC de verdad los radios, el cambio de dispositivo, el modo oscuro, los escritorios, la reserva y el esmerilado dentro de Tauri. |
| 2026-12-30 | Una sola ventana para el escritorio | La barra superior, los widgets y la barra de tareas del monitor principal viven ahora en una sola ventana, `desk` ([desk.rs](src-tauri/src/desk.rs), [DeskApp.tsx](src/desk/DeskApp.tsx)): cubre el monitor, va siempre encima y deja pasar el clic fuera de sus partes. Los widgets se perdían con Win+D porque su ventana iba debajo de las demás (el modo `Desktop` de [window_layer.rs](src-tauri/src/window_layer.rs)) y el escritorio la tapaba; ese modo se quitó. Como ya no van abajo, se desvanecen y dejan de recibir clics (`inert`) mientras una ventana tapa uno de sus cuadros o su panel: Rust manda cada 250 ms dónde están las ventanas visibles (`desk:windows`), también Configuración y el inicio de sesión de Mercado Libre. Una ventana solo puede reservar un borde de la pantalla, así que la franja de abajo y la de arriba las reserva cada una su propia ventana invisible. La barra superior va siempre en el monitor principal (se quitó el selector) y pierde el filo de luz del cristal y su brillo por dentro: solo le queda el borde de abajo (`border-b`). Que no llegara arriba del todo era otra cosa: al reservar la franja de arriba cambia el área de trabajo y Windows corre la ventana, que cubre el monitor, a (-8, -8) y la hace 16 px más grande, así que todo quedaba 8 px más arriba y a la izquierda (se vio midiendo la ventana: su área cliente y el webview estaban ahí). Ahora el escritorio mira cada 250 ms dónde está su ventana y la devuelve a su sitio (`keep_in_place`); en la PC de verdad ya lo hizo una vez al arrancar y quedó en 2560x1440 en (0, 0). En los otros monitores las barras de tareas siguen siendo ventanas aparte. Probado con datos inventados (tipos, ESLint, 170 pruebas de Rust y la vista previa en un Edge sin ventana, también con una ventana encima de los widgets, `?covered`); en la PC de verdad ya se vio la franja de arriba reservada (el área de trabajo empieza en y=32) y la ventana en su sitio; falta probar Win+D, la franja de abajo (con «reservar espacio» encendido) y un juego en pantalla completa. |
| 2026-12-30 | La barra de tareas como el dock de Ubuntu | La barra de tareas toma la forma del dock de Ubuntu ([AppBar.tsx](src/widgets/taskbar/AppBar.tsx)): huecos que llenan la barra, esquinas poco redondeadas, iconos más grandes, un punto del color de acento por ventana dentro del hueco, el hueco de la app en primer plano resaltado y una raya fina solo entre las fijadas y las abiertas sin fijar. Sale el botón «+» (las apps se añaden en *Configuración › Barra de apps*) y llega la papelera al final, junto a Inicio ([recycle_bin.rs](src-tauri/src/recycle_bin.rs)): los iconos de Windows, clic para abrirla y clic derecho para vaciarla (lo confirma Windows). Si tiene algo se lee del icono del escritorio en el registro (0,2 ms) y no con `SHQueryRecycleBinW`, que aquí tardaba 150 ms por pregunta; en la PC los dos dicen lo mismo. Bajo la barra superior, la de tareas se queda en fijadas, raya, abiertas, papelera e Inicio: la configuración, la bandeja y la batería suben a la barra superior, que gana su sección de iconos en segundo plano (los visibles en la barra; en la flecha, los ocultos y los del Explorador, [ModulePanels.tsx](src/topbar/ModulePanels.tsx)) y, junto a la red, el volumen y apagar, un engranaje que abre la Configuración del dock ([Bar.tsx](src/topbar/Bar.tsx)); el de los ajustes rápidos también abre ya la general. En los otros monitores, o sin la barra superior, la barra de tareas sigue con su engranaje, su bandeja y su reloj. Lo que leen las dos barras de Windows (bandeja, batería, papelera) está en [useSystemFeeds.ts](src/hooks/useSystemFeeds.ts). La vista previa trae apps, bandeja y papelera inventadas (`?panel=tray`, `?binmenu`, `?notopbar`, `?settings=bar`). Probado con tipos, ESLint, el build, 171 pruebas de Rust y la vista previa en un Edge sin ventana; en la PC de verdad solo se leyó la papelera, sin tocarla. Falta verlo en la barra de verdad: los clics de la bandeja desde arriba y abrir y vaciar la papelera. |
| 2026-12-31 | Buscador encima de la barra de tareas | La tecla Windows, Win+S, *Actividades* y los botones de la barra del monitor principal abren el buscador en la ventana del escritorio, pegado a la barra de tareas como el de Windows ([DeskSearch.tsx](src/desk/DeskSearch.tsx), [search-place.ts](src/desk/search-place.ts)); el escritorio sabe ahora el área de trabajo (`work`) para quedar encima de lo que reservan las barras. Con una app o un juego en pantalla completa en ese monitor (`fullscreen_on` en [taskbar.rs](src-tauri/src/taskbar.rs)) sale en el dock. Lo que cambia cosas del dock se lo pide a él (`search-run`, [remote.ts](src/lib/search/remote.ts)). La ventana del escritorio toma el foco solo con el buscador abierto y, al perderlo, vuelve a no activarse; al devolver el foco, la app de antes ya no se confunde con el dock ni con el escritorio. El atajo lo recibe solo la ventana a la que Rust se lo manda (`subscribeHere` en [tauri-bridge.ts](src/lib/tauri-bridge.ts)): en Tauri 2, un `listen` sin destino recibe también lo que va a otra ventana, y el buscador salía a la vez en los dos monitores. |
| 2026-12-31 | Barra superior: la bandeja en una lista | Los iconos en segundo plano dejan la fila de iconos al estilo de Windows por una lista que se despliega, por grupos, con el nombre de cada uno, lo que dice y sus opciones a un clic (⋮ o clic derecho: el menú de la propia app) ([ModulePanels.tsx](src/topbar/ModulePanels.tsx), [Bar.tsx](src/topbar/Bar.tsx)). Sueltos en la barra, solo si se elige (`trayInline`, apagado al empezar). |
| 2026-12-31 | IA local | [API de solo lectura](#ia-local) en `127.0.0.1:47210` para una IA local como Ollama ([ai_api.rs](src-tauri/src/ai_api.rs), [ai-snapshot.ts](src/lib/ai-snapshot.ts), [processes.rs](src-tauri/src/processes.rs)), apagada al empezar y con token. El estado lo arma la UI (es la que tiene los stores) y Rust solo lo sirve con la hora, la batería y los procesos del momento, así que lo que enseña Configuración es lo mismo que recibe la IA. Probada con la vista previa (datos de mentira) y las pruebas de Rust; falta probarla en la app con Ollama de verdad. |
| 2026-12-31 | Salvapantallas | [Salvapantallas](#salvapantallas) tras 2 h sin usar el equipo, desde los ajustes rápidos o con Win+L ([screensaver.rs](src-tauri/src/screensaver.rs), [src/saver/](src/saver/), [ScreensaverSection.tsx](src/components/sections/ScreensaverSection.tsx)), en una ventana `saver-N` por monitor. Win+L no se puede parar con un gancho de teclado (Windows bloquea antes), así que se usa la directiva `DisableLockWorkstation` mientras el dock está abierto, con lo que había antes guardado para dejarla igual aunque el dock se cierre de golpe; viene apagado. Lo que suena llega también a sus ventanas (`emit_views` en [media.rs](src-tauri/src/media.rs)). Falta probar en la app las ventanas, Win+L y el rato sin usar. |
| 2026-12-31 | Avisos de IA | Una categoría nueva de tarjetas en el monitor del dock ([AiCard.tsx](src/alert/AiCard.tsx), [ai-notifications.ts](src/lib/ai-notifications.ts)), con su página de ajustes para filtrarlas y probarlas ([AiNotificationsSection.tsx](src/components/sections/AiNotificationsSection.tsx)). Si un aviso sale lo decide el dock (tiene No molestar y la lista de notificaciones), y la respuesta de `/api/notify` espera hasta 4 s a que lo diga. |
| 2027-01-01 | IA local: el botón de la barra | Un [botón en la barra superior](#el-botón-de-la-ia-y-tu-script) que ejecuta tu script de Python y un menú con la respuesta ([ai_script.rs](src-tauri/src/ai_script.rs), [AiPanel.tsx](src/topbar/AiPanel.tsx), [AiScriptSettings.tsx](src/components/sections/AiScriptSettings.tsx)). Rust busca Python, lo ejecuta sin ventana con el modo en `MYDOCK_MODO`, guarda lo que escribe y lo manda a las ventanas (como mucho cada 200 ms); *Detener* usa `taskkill /T` y no un Job Object, que al cerrarse mataría un Ollama abierto por el script. La página no manda rutas: el script y Python salen del diálogo nativo. Mientras corre, los avisos que llegan a la API llevan `requested` y salen sin filtros. `python -I` no hace caso de `PYTHONIOENCODING`, así que la salida llegaba en cp1252: el script pone UTF-8 en stdout y stderr él mismo. |
| 2027-01-01 | IA local: el script de ejemplo | [sugerencia.py](src-tauri/src/ai-script.py) sustituye al ejemplo de Configuración (pedía `/api/summary` a `/api/generate` con llama3.2): lee `/api/state` y lo cuenta en líneas en español con las horas en palabras, pregunta en `/api/chat` con un esquema JSON cuyo primer campo (`analisis`) hace que el modelo diga qué vio antes de escribir, y trae unas instrucciones con el orden de lo que importa, reglas contra lo genérico y lo inventado, el tono y cuatro ejemplos con datos inventados. Con qwen3.5 en Ollama 0.17.6, `think: false` con `format` podía no devolver JSON ([ollama#14645](https://github.com/ollama/ollama/issues/14645)): si pasa, lo pide otra vez pensando. Probado con un dock y un Ollama de mentira (manual, automático jugando, modo *Mi día* y el reintento). |
