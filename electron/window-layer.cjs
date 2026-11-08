const { screen } = require("electron");
const { helperPath, spawnHelper, fs } = require("./helper-process.cjs");

// Escritorio y barra de tareas: con ellos activos el dock vuelve a estar encima
const SHELL_CLASSES = new Set(["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"]);

// Interfaz pasajera del sistema (Alt+Tab, vista de tareas, menú Inicio, búsqueda...):
// no cambia nada, para que el dock no parpadee mientras cambias de ventana
const TRANSIENT_CLASSES = new Set([
    "MultitaskingViewFrame",
    "XamlExplorerHostIslandWindow",
    "ForegroundStaging",
    "Windows.UI.Core.CoreWindow",
    "TaskListThumbnailWnd",
    "NotifyIconOverflowWindow",
    "TopLevelWindowForOverflowXamlIsland",
]);

const intersects = (a, b) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Manda el dock detrás de la ventana activa cuando está en pantalla completa o tapa alguna isla,
 * y lo devuelve encima cuando esa ventana se mueve, se cierra o se activa otra que no estorba.
 *
 * Devuelve { setIslands(rects), stop() }. `rects` son las islas en coordenadas del contenido
 * de la ventana (DIP), tal como las da getBoundingClientRect en la UI.
 */
function startWindowLayer(win) {
    const noop = { setIslands() {}, stop() {} };

    if (process.platform !== "win32") return noop;

    const exe = helperPath();
    if (!fs.existsSync(exe)) {
        console.warn(`[dock] helper no encontrado: ${exe} (¿ejecutaste helper/build.ps1?)`);
        return noop;
    }

    const dockHwnd = win.getNativeWindowHandle().readBigUInt64LE(0).toString();

    let islands = []; // en coordenadas de pantalla (DIP)
    let foreground = null; // última ventana activa que informó el helper
    let behind = false;
    let behindOf = null; // hwnd de la ventana detrás de la que está el dock

    const shouldGoBehind = (fg) => {
        if (fg.fullscreen) return true;
        const rect = screen.screenToDipRect(null, fg.rect); // el helper da píxeles físicos
        return islands.some((island) => intersects(rect, island));
    };

    const apply = () => {
        if (win.isDestroyed()) return;

        const fg = foreground;
        let goBehind;

        if (!fg || fg.pid === process.pid || SHELL_CLASSES.has(fg.className)) {
            goBehind = false; // nada activo, el escritorio, la barra de tareas o el propio dock
        } else if (fg.minimized || fg.cloaked || TRANSIENT_CLASSES.has(fg.className)) {
            return; // estado de paso: llegará otro evento enseguida
        } else {
            goBehind = shouldGoBehind(fg);
        }

        if (goBehind) {
            if (behind && behindOf === fg.hwnd) return;
            win.setAlwaysOnTop(false);
            helper.send(`below ${dockHwnd} ${fg.hwnd}`); // sin esto quedaría encima de la ventana activa
            behind = true;
            behindOf = fg.hwnd;
        } else if (behind) {
            win.setAlwaysOnTop(true);
            behind = false;
            behindOf = null;
        }
    };

    const helper = spawnHelper({
        exe,
        args: ["--window"],
        label: "window",
        onMessage(msg) {
            if (msg.type !== "foreground") return;
            foreground = msg.window && typeof msg.window === "object" ? msg.window : null;
            apply();
        },
    });

    return {
        setIslands(rects) {
            if (!Array.isArray(rects) || win.isDestroyed()) return;
            const { x, y } = win.getContentBounds();
            islands = rects
                .slice(0, 50)
                .filter((r) => r && [r.x, r.y, r.width, r.height].every(Number.isFinite))
                .map((r) => ({ x: x + r.x, y: y + r.y, width: r.width, height: r.height }));
            apply();
        },
        stop: () => helper.stop(),
    };
}

module.exports = { startWindowLayer };
