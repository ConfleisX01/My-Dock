# My Dock

Dock de islas para Windows hecho con Electron + React: píldoras superiores (reloj, calendario, clima, sistema, música, luz Hue, juegos, productividad, portapapeles, notificaciones), barra de apps inferior, isla de actividad, isla de notificaciones y paleta de comandos (`Ctrl+Alt+Espacio`). Un helper nativo en .NET ([helper/](helper/)) lee notificaciones, multimedia, ventana activa, apps instaladas, portapapeles, privacidad y estadísticas del sistema.

![Barra superior con píldoras y barra de apps](docs/screenshots/dock.jpg)

| Reproductor | Calendario |
| --- | --- |
| ![Píldora del reproductor abierta](docs/screenshots/player.jpg) | ![Píldora del calendario abierta](docs/screenshots/calendar.jpg) |
| **Isla de notificaciones** | **Paleta de comandos** |
| ![Notificación en la isla central](docs/screenshots/toast.jpg) | ![Paleta de comandos buscando "nota"](docs/screenshots/palette.jpg) |

<details>
<summary>Configuración › Widgets</summary>

![Configuración de las píldoras: orden, zona y visibilidad](docs/screenshots/settings.jpg)

</details>

> Capturas hechas con datos de demostración.

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm run desktop` | Vite + Electron en modo desarrollo (recarga en caliente) |
| `npm run desktop:prod` | Compila la UI y abre Electron con `dist/` |
| `npm run dist` | Genera el instalador NSIS en `release/` |
| `npm run lint` | ESLint |
| `helper/build.ps1` | Compila el helper .NET en `helper/bin` (necesario antes de `dist`) |

## Puesta en marcha

### Requisitos

- Windows 10 (19041 / 2004) o Windows 11.
- Node.js 22.12+ (o 20.19+), lo que pide Vite 8.
- **.NET SDK 8** o posterior para compilar el helper. El helper se publica *framework-dependent*, así que el equipo donde se ejecute necesita el **runtime de .NET 8** (también vale para la app instalada).
- **Modo de desarrollador** de Windows activado, solo para registrar la identidad del helper (ver más abajo): *Configuración › Sistema › Para programadores* (en Windows 10: *Actualización y seguridad › Para programadores*).

### Primera vez

```powershell
npm install
.\helper\build.ps1               # compila el helper en helper\bin
.\helper\register-identity.ps1   # una sola vez: identidad para leer notificaciones
npm run desktop
```

Sin el helper el dock arranca igual, pero sin notificaciones, multimedia, barra de apps ni el resto de datos del sistema. Sin la identidad todo funciona salvo la lectura de notificaciones de Windows.

## Helper nativo

`NotificationHelper.exe` ([helper/](helper/)) es un proceso de consola en C# que Electron lanza con `--all`: un solo proceso con todos los módulos funcionando a la vez. Se comunica por líneas JSON en stdout (cada mensaje lleva `source` con su módulo) y recibe órdenes por stdin con el módulo delante (`media toggle`, `notifications remove 12`…). Si el dock se cierra, stdin se cierra y el helper termina solo.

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

Ejecuta `dotnet publish -c Release -r win-x64 --self-contained false` hacia `helper\bin`. Antes cierra los `NotificationHelper.exe` que estén bloqueando la carpeta, pero si el dock sigue abierto Electron los vuelve a lanzar: **cierra el dock antes de compilar**. `npm run dist` empaqueta lo que haya en `helper\bin`, así que compílalo antes de generar el instalador.

Si tu SDK es más nuevo y no tienes el runtime 8, cambia el `TargetFramework` de [NotificationHelper.csproj](helper/NotificationHelper.csproj) (por ejemplo a `net9.0-windows10.0.19041.0`).

### Identidad de paquete (notificaciones)

Windows solo deja leer el centro de notificaciones (`UserNotificationListener`) a apps con **identidad de paquete**. Para no tener que empaquetar el helper como MSIX se registra un *sparse package*: [AppxManifest.xml](helper/AppxManifest.xml) declara la identidad `MyDock.NotificationHelper` con la capacidad `userNotificationListener` y apunta a la carpeta donde está el `.exe`.

- **En desarrollo:** `.\helper\register-identity.ps1` (registra `helper\bin`). Puedes lanzarlo desde PowerShell 7: se relanza solo en Windows PowerShell 5.1, que es el que tiene `Add-AppxPackage`.
- **Desde el dock** (también en la app instalada): *Configuración › Notificaciones › Registrar identidad*. Ejecuta el mismo script contra la carpeta del helper que corresponda y reinicia el helper al terminar.
- Volver a compilar **no** obliga a registrarla otra vez; mover la carpeta del helper o instalar en otra ruta, sí.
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

---

## Luz Philips Hue (Bluetooth)

La píldora de la luz controla un foco Hue por Bluetooth, sin puente. **Solo aparece mientras el foco está conectado**: un servicio en Python lo busca, se reconecta solo si se corta (un corte breve no la oculta) y la píldora se esconde cuando deja de estar disponible. Abierta tiene encendido, brillo, colores y blancos, escenas (y guardar el color actual como escena propia), efectos del foco, animaciones, apagado programado, amanecer y modo dormir. Sobre la píldora, la rueda cambia el brillo y el clic central enciende o apaga.

| Archivo | Qué hace |
| --- | --- |
| [hue/hue_controller.py](hue/hue_controller.py) | El controlador (`HueController`, escenas, efectos, animaciones); también se puede usar solo por consola (`python hue/hue_controller.py`) |
| [hue/hue_service.py](hue/hue_service.py) | Envuelve el controlador y habla con el dock por líneas JSON (stdin/stdout); vigila la conexión |
| [electron/hue.cjs](electron/hue.cjs) | Lanza el servicio, valida los comandos de la UI y lo reinicia si falla |

- **Requisitos:** Python 3 en el `PATH` (o `py -3`; otro intérprete con la variable `MY_DOCK_PYTHON`) y `pip install HueBLE`. Sin ellos la píldora simplemente no aparece y la consola del dock dice qué falta.
- **El foco** se elige con `ADDRESS` en [hue_controller.py](hue/hue_controller.py) (o `--address` al lanzar el servicio). Tiene que estar emparejado con Windows.
- El servicio **solo corre con la píldora activada** en *Configuración › Widgets*; desactivarla libera el Bluetooth del foco (por ejemplo, para usar la app de Hue).
- Las escenas propias se guardan en `%APPDATA%\my-dock\hue-scenes.json`.
- Si la búsqueda no encuentra nunca el foco y la consola muestra `module 'winrt._winrt' has no attribute '_C_API'`, hay paquetes `winrt-*` de versiones mezcladas: actualiza el que falle (p. ej. `pip install -U winrt-Windows.Storage`).

## Hoja de ruta

Marca cada casilla al terminarla. Las fases están ordenadas por relación esfuerzo/impacto: conviene seguirlas en orden, pero los puntos dentro de una fase son independientes salvo que se indique lo contrario.

### Fase 1 · Terminar lo que está a medias

#### 1.1 Orden, zona y visibilidad de las píldoras persistentes

Hoy [WidgetsSection.tsx](src/components/sections/WidgetsSection.tsx) permite reordenar, mover de zona y ocultar píldoras, pero es un `useState` local marcado como "Próximamente"; [App.tsx](src/App.tsx) usa el orden fijo de [registry.ts](src/widgets/registry.ts).

- [x] Añadir `pillLayout: { id, zone, visible }[]` a [settings.store.ts](src/stores/settings.store.ts) con su valor por defecto derivado de `PILL_WIDGETS`.
- [x] En el `merge` del store, conservar el orden guardado y añadir al final las píldoras nuevas que no estén en la lista guardada (y descartar las que ya no existan).
- [x] Sustituir el `useState` de `WidgetsSection` por el store y quitar el chip "Próximamente".
- [x] En `App.tsx`, calcular `LEFT/RIGHT` a partir de `pillLayout` (filtrando `visible`) en lugar de las constantes.
- [x] Respetar el caso especial de `settings` (`locked`) y de `privacy` (solo aparece con mic/cámara en uso).
- [ ] Opcional: arrastrar y soltar en lugar de botones subir/bajar.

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

- [ ] Crear `electron/tray.cjs` con `Tray` y menú: Mostrar/ocultar dock, Abrir configuración, Reiniciar, Salir.
- [ ] Usar [build/icon.png](build/icon.png) (versión pequeña para la bandeja).
- [ ] Integrarlo en [main.cjs](electron/main.cjs) y destruirlo en `before-quit`.

#### 2.2 Actualizaciones automáticas

- [ ] Añadir `electron-updater` y `publish` (GitHub Releases) en la sección `build` de `package.json`.
- [ ] Comprobar actualizaciones al iniciar y cada X horas; descargar en segundo plano.
- [ ] Avisar en la isla de actividad ("Actualización lista · Reiniciar").
- [ ] Opción en Configuración → Pantalla para desactivarlo.

#### 2.3 Exportar e importar ajustes

- [ ] IPC `store:export` / `store:import` en [store.cjs](electron/store.cjs) con `dialog.showSaveDialog` / `showOpenDialog` (JSON).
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

- [ ] En el helper, enumerar sesiones de audio (`IAudioSessionManager2`) con nombre, icono y volumen.
- [ ] Órdenes `media session-volume <pid> <0-100>` y `media session-mute <pid>`.
- [ ] Lista de sliders en la píldora de música, bajo el volumen general ([Volume.tsx](src/components/media/Volume.tsx)).

#### 3.3 Modo juego automático

- [ ] Reutilizar la detección de pantalla completa de [window-layer.cjs](electron/window-layer.cjs) / [WindowMode.cs](helper/WindowMode.cs).
- [ ] Al entrar: activar No molestar, ocultar el dock (opcional) y apuntar la hora de inicio.
- [ ] Al salir: resumen en la isla de actividad ("Jugaste 1 h 20 min a X") y resumen de avisos de No molestar.
- [ ] Ajustes: activar/desactivar, lista de apps excluidas.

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

---

### Registro de avances

| Fecha | Punto | Notas |
| --- | --- | --- |
| 2026-11-29 | 1.1 | Distribución en `settings.store` (`pillLayout`) con lógica en [pill-layout.ts](src/widgets/pill-layout.ts); el interruptor del monitor del sistema pasa a ser su visibilidad (se migra); abrir una píldora oculta se ignora. Falta el arrastrar y soltar (opcional). |
| 2026-11-29 | 1.2 | Eliminados `src/widgets/grid/` (10 archivos) y `GridCard`: eran maqueta y se renderizaban ocultos. El bundle baja ~14 kB (~3,6 kB gzip). |
| 2026-11-29 | 1.3 | Secciones "Puesta en marcha" y "Helper nativo" (módulos, compilación, identidad, diagnóstico) y 6 capturas con datos de demostración. Corregido de paso "Dom 29 De Nov" en la píldora del calendario. |
