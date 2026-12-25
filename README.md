# My Dock

Dock de islas para Windows hecho con [Tauri 2](https://v2.tauri.app/) + React: píldoras superiores (reloj, calendario, clima, sistema, música, luz Hue, juegos, productividad, portapapeles, notificaciones), barra de apps inferior o barra de tareas propia, isla de actividad, isla de notificaciones y paleta de comandos (`Ctrl+Alt+Espacio`). La UI corre sobre WebView2 con un backend en Rust ([src-tauri/](src-tauri/)), y un helper nativo en .NET ([helper/](helper/)) lee notificaciones, multimedia, ventana activa, apps instaladas, portapapeles, privacidad y estadísticas del sistema.

![Barra superior con píldoras y barra de apps](docs/screenshots/dock.jpg)

| Reproductor | Calendario |
| --- | --- |
| ![Píldora del reproductor abierta](docs/screenshots/player.jpg) | ![Píldora del calendario abierta](docs/screenshots/calendar.jpg) |
| **Isla de notificaciones** | **Paleta de comandos** |
| ![Notificación en la isla central](docs/screenshots/toast.jpg) | ![Paleta de comandos buscando "nota"](docs/screenshots/palette.jpg) |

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
| [apps.rs](src-tauri/src/apps.rs), [clipboard.rs](src-tauri/src/clipboard.rs) | Barra de apps e historial del portapapeles |
| [shortcuts.rs](src-tauri/src/shortcuts.rs), [display.rs](src-tauri/src/display.rs) | Atajos globales y monitor del dock |
| [window_layer.rs](src-tauri/src/window_layer.rs) | Ponerse detrás de la ventana que tapa las islas |
| [games.rs](src-tauri/src/games.rs) | Juegos de Steam, Epic y GOG |
| [taskbar.rs](src-tauri/src/taskbar.rs) | Barra de tareas propia, en lugar de la de Windows (3.9) |
| [thumbnails.rs](src-tauri/src/thumbnails.rs) | Vistas previas de las ventanas en la barra de tareas (3.9) |
| [open_with.rs](src-tauri/src/open_with.rs) | Abrir archivos soltados en la barra de tareas con una app (3.9) |
| [tray_icons.rs](src-tauri/src/tray_icons.rs) | Iconos de la bandeja de Windows en la barra de tareas (3.9) |
| [win_numbers.rs](src-tauri/src/win_numbers.rs) | Win+1…9 para las apps de la barra de tareas (3.9) |
| [hue.rs](src-tauri/src/hue.rs) | Servicio de la luz Hue |
| [tray.rs](src-tauri/src/tray.rs) | Icono en la bandeja del sistema |
| [store.rs](src-tauri/src/store.rs), [single_instance.rs](src-tauri/src/single_instance.rs) | Ajustes y una sola instancia |

### Instalación y datos

- `dist:tauri` empaqueta el helper de `helper\bin` y `hue\*.py` (ver [tauri.bundle.conf.json](src-tauri/tauri.bundle.conf.json)), así que compila antes el helper. Va aparte de [tauri.conf.json](src-tauri/tauri.conf.json) para que `desktop:tauri` funcione sin el helper compilado.
- Se instala como *My Dock* (`com.mydock.app`) en `%LOCALAPPDATA%\My Dock`, con su acceso directo e inicio con Windows. Al desinstalarla se quita también su inicio con Windows.
- Los datos (ajustes, iconos de las notificaciones, token de las notificaciones de la red local, monitor, barra de tareas y escenas de Hue) van en `%APPDATA%\My Dock`. La primera vez que falta un archivo se copia de la carpeta de una versión anterior, si lo tiene: `%APPDATA%\my-dock-tauri-spike` (cuando esta versión era una prueba) y, si no, `%APPDATA%\my-dock` (la de Electron). Esas carpetas no se tocan.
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

### Movimientos del banco (Nu)

Las compras, cargos y transferencias de **Nu** no se quedan en un aviso más: salen en una tarjeta del color del banco en el centro de la pantalla, con el monto en grande, qué fue (compra, cargo, transferencia recibida o enviada, compra rechazada o por confirmar, retiro, reembolso, pago de la tarjeta, rendimiento de las Cajitas), con quién y con qué tarjeta. El icono sale del comercio (Amazon, Netflix, Steam, Oxxo, Uber…) o del tipo de movimiento.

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

- **Cómo se reconoce.** El reenvío de Android manda los avisos de Nu con el origen «Nubank». [bank-movements.ts](src/lib/bank-movements.ts) busca en el texto un monto con su moneda y el tipo de movimiento. Las promociones y los recordatorios sin monto llegan como avisos normales. No hay una lista pública de los textos de Nu, así que se reconocen por palabras clave. Si alguno no se reconoce, pega su texto en *Configuración › Tarjetas del centro › Movimientos del banco* y verás qué entiende el dock.
- **Encima del juego.** La tarjeta es una ventana aparte ([alert.rs](src-tauri/src/alert.rs)) siempre encima, que no toma el foco ni los clics: el juego sigue recibiendo el teclado y el ratón. Sale en el monitor del dock (el que elijas en *Configuración › Pantalla*; por defecto, un secundario), no donde esté el cursor, para no tapar el juego del monitor principal, y se va sola (6, 10, 15 o 30 s). Si llegan varias, se muestran una tras otra. Con un juego en pantalla completa exclusiva no se ve (Windows no deja dibujar encima): usa ventana sin bordes.
- **No molestar.** El modo juego activa No molestar, así que por defecto la tarjeta sale igual. Se puede desactivar en la misma sección. Si la regla de la app es *Silencio* o *Ignorar*, no sale.
- **Prueba sin mover la cuenta.** En la misma sección hay botones con movimientos de ejemplo. Muestran la tarjeta marcada como prueba y no entran en la lista de avisos. Para probar el camino completo desde el teléfono: en la pestaña *Aviso* de su página pon «Nubank» como origen y un mensaje como «Compraste $100.00 en OXXO».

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
- **Con Nu.** Cuando llega un cargo o una compra de Nu con el nombre de una suscripción (±5 días de su fecha), la suscripción pasa sola a la siguiente fecha. Si el monto cambió, el próximo aviso es el de *Sube el precio*. También si cambias el precio a mano. Si el dock estuvo cerrado, las fechas pasadas avanzan solas al abrirlo.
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

**¿Ya lo tenías instalado?** La versión anterior (`suscripciones-correo.gs`) solo leía suscripciones. Copia el script de nuevo, bórralo todo en el editor de Apps Script, pega el nuevo y guarda: el disparador de cada hora y las propiedades siguen igual.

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
| **Ya está cerca** (morado) | Si el correo o el WhatsApp dice cuántas paradas o minutos faltan, o que el repartidor está cerca | El camión avanza por la ruta hasta su parada. Si el aviso anterior decía otras, el número cambia («3» → «2»). |
| **Entregado** (verde) | Al entregarse | La palomita se dibuja; dice quién lo recibió o dónde se dejó. |
| **Un problema** (rojo) | No se pudo entregar, se retrasó, se canceló o regresa a la tienda | Se sacude y la etiqueta parpadea; el día del nuevo intento en grande. Con *Ver detalles* (abre tus compras en la página de la tienda) y *Recordar mañana* (o *Está bien*, si ya no tiene arreglo). |
| **Varios paquetes** (oscura) | Si llegan 2 o más avisos a la vez | «Llegan hoy: 2 de 3» y una fila por paquete. |

- **Guardar en el dock.** Las que dicen el día de llegada se recogen hacia arriba al terminar, en una píldora con el producto y el día. La píldora *Paquetes* de la barra de arriba se ve mientras algo va en camino; abierta, tiene la lista, y cada uno abre tus compras en la tienda.
- **Solo lo reciente.** Las tarjetas salen con los correos de las últimas 12 horas. Si el dock estuvo cerrado o importas el historial, solo se llena la lista.
- **Jugando.** Con No molestar (el modo juego lo activa) esperan a que termine, salvo *Llega hoy* y *Ya está cerca* (se puede desactivar).
- **Cómo junta los correos.** Por el número de pedido (llega como una clave que no lo revela), la guía o el nombre del producto. Un correo atrasado no cambia el estado: un «en camino» después de un «entregado» no lo desentrega. Los entregados se archivan a los 3 días y se olvidan al mes.
- **Configuración › Paquetes.** Tu lista (ver su tarjeta, abrir la tienda, *Ya llegó* y quitar), los ajustes de los avisos, botones para ver cada tarjeta con una tienda de ejemplo y la prueba del correo: pegas uno y ves qué entiende el dock ([package-email.ts](src/lib/package-email.ts)). Para verlas sin Tauri: `npm run dev` y abre `http://127.0.0.1:5173/package-preview.html` (con `?settings`, la página y la píldora con paquetes de ejemplo).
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
- **Qué paquete.** Solo los que ya conoces por el correo: el de la guía (las paqueterías la mandan entera; cuenta con sus últimos 4), el del producto que nombra o, si no dice ninguno, el único que le queda (un «está cerca» al que va en reparto, un «llega hoy» al que llega estos días). Un chat de paquetería solo toca los que van con ella. Si dos le quedan igual, o no es de ninguno, no se cambia nada y el mensaje sale como cualquier WhatsApp. Nunca crea un paquete: sin el correo no se sabe qué compraste.
- **El aviso.** Si cambia el estado, sale la tarjeta del paquete en lugar del aviso de WhatsApp (el mensaje va al historial, como la tarjeta del banco). El mismo mensaje por el teléfono y por Windows avisa una vez. Si trae un código que no se entiende como clave, el WhatsApp sale también, para tenerlo a la mano. Lo que llega por la nube cuenta con la hora en que se mandó, así un mensaje viejo no pisa un correo más nuevo.
- Se apaga en *Configuración › Paquetes › Desde WhatsApp*, donde también hay una prueba: escribes el chat y el mensaje, y dice qué entendería y qué paquete cambiaría (sin cambiarlo).

**Qué manda el script.** De los correos de las tiendas cuyo asunto habla de un pedido o un envío manda, con el origen «Paquetes»: el dominio, la fecha y la hora, el nombre del producto, la clave del pedido y las frases del envío (cuándo llega, la paquetería, las paradas, quién lo recibió, el motivo de un problema), en 300 caracteres como máximo. Los números largos (pedido, guía, teléfono) van tapados salvo los últimos 4, y las líneas de tu dirección no salen de Google. No manda tus ventas, las peticiones de reseñas, las preguntas ni las ofertas. Los de membresías (Prime, Meli+) siguen yendo como suscripciones. Los textos de las tiendas cambian: si un correo no se entiende, pégalo en la prueba para ver qué lee el dock.

## Apps por probar (desde el teléfono, fuera de casa)

*Productividad › Apps por probar* guarda las apps que te recomiendan para instalarlas luego. Se envían desde el teléfono **por internet**, aunque no esté en la red de la PC, a través de un canal de [ntfy](https://ntfy.sh) (servicio de mensajes gratuito, sin cuenta):

1. En la sección, *Crear mi canal* genera un canal con un nombre aleatorio (`mydock-…`) y muestra su código QR.
2. En el teléfono, escanéalo: se abre la página del canal en ntfy.sh, donde *Publish* envía al dock (guárdala en la pantalla de inicio). También vale la app ntfy suscrita al canal (en Android se puede compartir desde Play Store hacia ntfy) o cualquier petición `POST https://ntfy.sh/<canal>` con el texto en el cuerpo.
3. Escribe `Nombre - para qué sirve https://enlace` (o `Nombre: …`; el título del mensaje de ntfy, si lo pones, es el nombre). Un enlace de Play Store o App Store solo también vale: el nombre sale del enlace.

La app aparece en la lista y avisa en la isla. Cada una se marca como instalada o descartada, y el enlace se abre en el navegador (solo `http(s)`, con el comando `open_link`). También se pueden añadir a mano desde el dock y desde la paleta de comandos («Apps por probar»).

- [useAppInbox.ts](src/hooks/useAppInbox.ts) escucha el canal (`/<canal>/sse`) mientras el dock está abierto y se reconecta solo pidiendo los mensajes desde el último recibido, así no se repiten ni se pierden. ntfy.sh guarda los mensajes **12 horas**: lo enviado con la PC apagada llega al encenderla si no ha pasado más tiempo.
- El nombre del canal es la única protección: quien lo conozca puede leer y escribir en él. No lo compartas; en *Avanzado* se crea otro o se usa un servidor ntfy propio.
- El parseo de los mensajes está en [app-inbox.ts](src/lib/app-inbox.ts) y la lista en `my-dock:app-inbox`.

## Avisos por internet (Supabase)

Los avisos del teléfono también llegan **fuera de casa**, sin la red local, a través de un proyecto gratuito de [Supabase](https://supabase.com). El teléfono llama a una Edge Function con un token solo para enviar; el aviso queda en la tabla `dock_messages` y el dock, que entra con tu usuario, lo recibe en tiempo real y lo marca como entregado. Lo que llega con la PC apagada se recoge al encenderla (lo de más de 12 horas va al historial sin avisar).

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
  - [ ] [palette/calc.ts](src/lib/palette/calc.ts) y [palette/match.ts](src/lib/palette/match.ts)
  - [ ] [timer.ts](src/lib/timer.ts), [reminders.ts](src/lib/reminders.ts), [dnd.ts](src/lib/dnd.ts)
- [ ] GitHub Actions: `lint` + `tsc -b` + `test` + compilación del helper en `windows-latest`.

### Fase 3 · Funciones nuevas

#### 3.1 Centro de control (Quick settings)

Sustituye a los antiguos QuickToggles de maqueta (eliminados en 1.2). Empezar por lo que el helper ya casi tiene.

- [ ] **Salida de audio:** listar dispositivos y cambiar el predeterminado desde [AudioVolume.cs](helper/AudioVolume.cs) (`IPolicyConfig`).
- [ ] Brillo del monitor (WMI `WmiMonitorBrightnessMethods` en portátiles; DDC/CI en externos).
- [ ] Luz nocturna, Wi-Fi y Bluetooth (APIs `Windows.Devices.Radios`).
- [ ] Interruptor de No molestar y de "modo juego" (ver 3.3).
- [ ] UI: nueva píldora o sección dentro de la píldora de Sistema; comandos en la paleta.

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

#### 3.4 Perfiles o escenas

Depende de **1.1**.

- [ ] Modelo `Profile { name, theme, dnd, pillLayout, appBarVisible }` en un store nuevo.
- [ ] Guardar el estado actual como perfil y aplicarlo con un clic, desde la paleta o con un atajo.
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

Todo en [palette/commands.ts](src/lib/palette/commands.ts):

- [ ] Cambiar a una ventana abierta (datos de [RunningApps.cs](helper/RunningApps.cs)).
- [ ] Comandos de sistema: bloquear, suspender, reiniciar, apagar (con confirmación).
- [ ] Conversor de unidades, divisas y zonas horarias junto a la calculadora.
- [ ] Selector de emoji.
- [ ] Opcional: búsqueda de archivos con Windows Search.

#### 3.8 Portapapeles avanzado

- [ ] Fragmentos fijos (snippets) con nombre, buscables desde la paleta.
- [ ] OCR de imágenes copiadas (`Windows.Media.Ocr` en [ClipboardMode.cs](helper/ClipboardMode.cs)).
- [ ] "Pegar como texto sin formato".

#### 3.9 Barra de tareas propia (solo Tauri)

La barra de apps hace de barra de tareas en su propia ventana ([taskbar.rs](src-tauri/src/taskbar.rs), [TaskbarApp.tsx](src/taskbar/TaskbarApp.tsx)); se configura en *Configuración › Barra de apps* ([BarSection.tsx](src/components/sections/BarSection.tsx)).

- [x] Cualquier monitor y borde (abajo, arriba, izquierda, derecha) y alineación de los iconos; el aspecto (tamaño, lupa, ocultación) pasa de *Apps* a esta sección.
- [x] Ocultar la barra de Windows de ese monitor. Pone la ocultación automática de Windows (es global) y la devuelve al cerrar el dock, al arrancar si quedó oculta (`taskbar-restore.json`) y, si el dock muere, desde el helper ([TaskbarGuard.cs](helper/TaskbarGuard.cs)).
- [x] Reservar espacio (appbar con `SHAppBarMessage`) para que las ventanas maximizadas no queden debajo. Solo se aparta de una ventana en pantalla completa en su monitor.
- [x] Ventanas abiertas de las apps sin fijar ([RunningApps.cs](helper/RunningApps.cs)): clic para traerla o minimizarla, lista de ventanas si tiene varias, y fijar, minimizar o cerrar con clic derecho.
- [x] Botón de Inicio (tecla Windows) y de la bandeja: la barra de Windows asoma con el foco en sus iconos (Win+B) y se oculta sola al dejar de usarla.
- [x] Búsqueda (Win+S), reloj y fecha (clic: calendario y notificaciones de Windows, Win+Alt+D), batería si la hay y franja de *Mostrar escritorio* (Win+D) al final; cada uno se puede quitar en *Elementos* ([SystemItems.tsx](src/widgets/taskbar/SystemItems.tsx)).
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
- [x] Una barra en cada monitor (*En todos los monitores*): ventanas `taskbar-<monitor>` además de la principal (`taskbar`), que es la del monitor elegido. Oculta la barra de Windows de cada uno y reserva en cada uno. Todas muestran las mismas apps y ventanas.
- [x] Apartarse de las ventanas: se esconde (queda la pestaña) con una ventana maximizada en su monitor o con una que pise su franja; con el puntero encima sigue a la vista. Mientras está puesto no se reserva espacio.
- [x] Win+1…9 abren las apps de la barra en su orden (con Mayús, otra instancia) con un gancho de teclado de bajo nivel ([win_numbers.rs](src-tauri/src/win_numbers.rs)): la barra de Windows se queda esas teclas aunque esté oculta. Mismo enfoque que PixelPerch (MIT). Solo los atiende la barra principal.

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
