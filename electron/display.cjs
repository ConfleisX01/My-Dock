const { app, screen } = require("electron");
const fs = require("fs");
const path = require("path");

/**
 * Elige en qué monitor vive el dock y lo mantiene ahí cuando cambian las pantallas
 * (conectar/desconectar, apagar el monitor, cambiar resolución o escala).
 *
 * Los ajustes se guardan en userData/dock-display.json porque se necesitan antes de
 * crear la ventana (el localStorage de la UI aún no existe en ese momento).
 */

const DEFAULTS = {
    displayId: null, // null = automático: el primer monitor secundario, o el principal si no hay
    displayLabel: null, // nombre del monitor elegido, por si Windows le cambia el id
    fallback: "move", // si el monitor elegido no está: "move" a otro | "hide" hasta que vuelva
    returnOnReconnect: true, // al reconectar el monitor elegido, volver a él
    respectTaskbar: true, // usar el área de trabajo (sin barra de tareas) o la pantalla completa
};

const FALLBACKS = new Set(["move", "hide"]);
const SETTLE_MS = 400; // Windows emite varios eventos seguidos al cambiar de pantallas

const settingsFile = () => path.join(app.getPath("userData"), "dock-display.json");

function loadSettings() {
    try {
        const saved = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
        return sanitize({ ...DEFAULTS, ...saved });
    } catch {
        return { ...DEFAULTS };
    }
}

function saveSettings(settings) {
    try {
        fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
        fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
    } catch (err) {
        console.error("[dock] no se pudo guardar la configuración de pantalla:", err.message);
    }
}

function sanitize(s) {
    return {
        displayId: Number.isFinite(s.displayId) ? s.displayId : null,
        displayLabel: typeof s.displayLabel === "string" ? s.displayLabel.slice(0, 120) : null,
        fallback: FALLBACKS.has(s.fallback) ? s.fallback : DEFAULTS.fallback,
        returnOnReconnect: typeof s.returnOnReconnect === "boolean" ? s.returnOnReconnect : DEFAULTS.returnOnReconnect,
        respectTaskbar: typeof s.respectTaskbar === "boolean" ? s.respectTaskbar : DEFAULTS.respectTaskbar,
    };
}

const describe = (d, primaryId) => ({
    id: d.id,
    label: d.label || `Pantalla ${d.id}`,
    bounds: d.bounds,
    scaleFactor: d.scaleFactor,
    // Resolución real en píxeles (bounds está en DIP)
    width: Math.round(d.bounds.width * d.scaleFactor),
    height: Math.round(d.bounds.height * d.scaleFactor),
    primary: d.id === primaryId,
});

function autoDisplay(displays, primary) {
    // El secundario más a la izquierda, para que el resultado sea estable
    const secondary = displays.filter((d) => d.id !== primary.id).sort((a, b) => a.bounds.x - b.bounds.x)[0];
    return secondary ?? primary;
}

/**
 * Coloca `win` según los ajustes. Devuelve { getState(), update(patch), refreshTarget() }.
 * `onChange(state)` se llama cuando cambian las pantallas o el monitor donde está el dock.
 */
function startDisplayManager(win, { onChange } = {}) {
    let settings = loadSettings();
    let currentId = null; // monitor donde está el dock ahora (null = oculto)
    let hidden = false;
    let timer = null;

    const preferred = (displays) => {
        if (settings.displayId === null) return null;
        return (
            displays.find((d) => d.id === settings.displayId) ??
            // Windows puede renumerar los monitores: se busca por nombre como respaldo
            (settings.displayLabel ? displays.find((d) => d.label === settings.displayLabel) : undefined) ??
            null
        );
    };

    // Monitor que debería usar el dock ahora mismo; null = ocultarlo
    const resolveTarget = ({ reconnect = false } = {}) => {
        const displays = screen.getAllDisplays();
        const primary = screen.getPrimaryDisplay();

        if (settings.displayId === null) return autoDisplay(displays, primary);

        const wanted = preferred(displays);
        if (wanted) {
            // Volvió el monitor elegido pero el usuario prefiere no moverse: se queda donde está
            const current = displays.find((d) => d.id === currentId);
            if (reconnect && !settings.returnOnReconnect && current && current.id !== wanted.id) return current;
            return wanted;
        }

        if (settings.fallback === "hide") return null;
        return autoDisplay(displays, primary);
    };

    const place = (display) => {
        if (win.isDestroyed()) return;

        if (!display) {
            if (!hidden) win.hide();
            hidden = true;
            currentId = null;
            return;
        }

        const area = settings.respectTaskbar ? display.workArea : display.bounds;
        // Con resizable: false algunas versiones de Windows ignoran setBounds
        win.setResizable(true);
        win.setBounds(area);
        // Al pasar entre monitores con distinta escala, el primer setBounds usa la escala anterior
        setTimeout(() => !win.isDestroyed() && win.setBounds(area), 50);
        win.setResizable(false);

        currentId = display.id;
        if (hidden) {
            win.showInactive(); // no le quita el foco a la app activa
            hidden = false;
        }
    };

    const getState = () => {
        const primary = screen.getPrimaryDisplay();
        return {
            settings,
            currentId,
            displays: screen.getAllDisplays().map((d) => describe(d, primary.id)),
        };
    };

    const apply = (opts) => {
        place(resolveTarget(opts));
        onChange?.(getState());
    };

    // Agrupa ráfagas de eventos de pantalla en una sola recolocación
    const schedule = (opts) => {
        clearTimeout(timer);
        timer = setTimeout(() => apply(opts), SETTLE_MS);
    };

    const onAdded = () => schedule({ reconnect: true });
    const onRemoved = () => schedule();
    const onMetrics = () => schedule();

    screen.on("display-added", onAdded);
    screen.on("display-removed", onRemoved);
    screen.on("display-metrics-changed", onMetrics);

    win.on("closed", () => {
        clearTimeout(timer);
        screen.off("display-added", onAdded);
        screen.off("display-removed", onRemoved);
        screen.off("display-metrics-changed", onMetrics);
    });

    return {
        getState,
        // Posición inicial, antes de mostrar la ventana. hidden = el monitor elegido no está
        // y el ajuste pide esperar a que vuelva
        initial() {
            const target = resolveTarget();
            const display = target ?? autoDisplay(screen.getAllDisplays(), screen.getPrimaryDisplay());
            hidden = target === null;
            currentId = hidden ? null : display.id;
            return { bounds: settings.respectTaskbar ? display.workArea : display.bounds, hidden };
        },
        update(patch) {
            const next = sanitize({ ...settings, ...patch });
            // Al elegir un monitor se guarda también su nombre
            if ("displayId" in patch) {
                const d = screen.getAllDisplays().find((x) => x.id === next.displayId);
                if (next.displayId === null) next.displayLabel = null;
                else if (d) next.displayLabel = d.label || null;
                else {
                    // id que ya no existe: se ignora el cambio de monitor
                    next.displayId = settings.displayId;
                    next.displayLabel = settings.displayLabel;
                }
            }
            settings = next;
            saveSettings(settings);
            apply();
            return getState();
        },
    };
}

module.exports = { startDisplayManager };
