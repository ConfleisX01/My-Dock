# My Dock

Dock de islas para Windows hecho con Electron + React: píldoras superiores (reloj, calendario, clima, sistema, música, juegos, productividad, portapapeles, notificaciones), barra de apps inferior, isla de actividad, isla de notificaciones y paleta de comandos (`Ctrl+Alt+Espacio`). Un helper nativo en .NET ([helper/](helper/)) lee notificaciones, multimedia, ventana activa, apps instaladas, portapapeles, privacidad y estadísticas del sistema.

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm run desktop` | Vite + Electron en modo desarrollo (recarga en caliente) |
| `npm run desktop:prod` | Compila la UI y abre Electron con `dist/` |
| `npm run dist` | Genera el instalador NSIS en `release/` |
| `npm run lint` | ESLint |
| `helper/build.ps1` | Compila el helper .NET en `helper/bin` (necesario antes de `dist`) |

---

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
- [ ] Documentar cómo compilar el helper y registrar su identidad ([register-identity.ps1](helper/register-identity.ps1)).
- [ ] Añadir capturas o un GIF del dock.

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
