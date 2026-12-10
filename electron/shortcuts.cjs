const { globalShortcut } = require("electron");

// Acciones que la UI puede asociar a un atajo global (ver src/lib/shortcuts.ts)
const ACTIONS = new Set([
    "keyboard", "notifications", "player", "launcher", "productivity", "weather", "calendar", "clock", "settings", "dnd", "timer", "clipboard", "palette",
]);

// Formato de acelerador de Electron ("CommandOrControl+Alt+D"): solo lo que la UI sabe generar.
// Hasta 8 letras para la tecla ("PageDown")
const ACCELERATOR = /^(?:(?:CommandOrControl|Alt|Shift|Super)\+){1,4}[A-Za-z0-9]{1,8}$/;

/**
 * Atajos globales del dock, configurables desde la UI. Funcionan aunque otra app tenga el foco:
 * al pulsarlos el dock toma el foco (para que Escape funcione) y avisa con onAction(action).
 *
 * Devuelve { set(map) -> estado, suspend(bool), stop() }. El estado de cada acción es
 *   "ok" | "taken" (otra app ya lo usa) | "invalid" | "duplicate" (repetido en otra acción)
 */
function startShortcuts(onAction) {
    let map = {}; // acción -> acelerador
    let registered = []; // solo los del dock: la notificación de prueba va aparte
    let suspended = false; // mientras la UI graba un atajo nuevo
    let status = {};

    const unregister = () => {
        for (const accelerator of registered) globalShortcut.unregister(accelerator);
        registered = [];
    };

    const apply = () => {
        unregister();
        status = {};
        if (suspended) return status;

        for (const [action, accelerator] of Object.entries(map)) {
            if (!accelerator) continue;
            if (registered.includes(accelerator)) {
                status[action] = "duplicate";
                continue;
            }
            let ok = false;
            try {
                ok = globalShortcut.register(accelerator, () => onAction(action));
            } catch {
                status[action] = "invalid";
                continue;
            }
            if (ok) registered.push(accelerator);
            status[action] = ok ? "ok" : "taken";
        }
        return status;
    };

    return {
        set(next) {
            map = {};
            if (next && typeof next === "object") {
                for (const [action, accelerator] of Object.entries(next)) {
                    if (!ACTIONS.has(action)) continue;
                    map[action] = typeof accelerator === "string" && ACCELERATOR.test(accelerator) ? accelerator : null;
                }
            }
            return apply();
        },
        // Al grabar un atajo hay que soltar los registrados: si no, pulsar uno que ya existe lo
        // ejecutaría en vez de llegar a la UI
        suspend(value) {
            suspended = Boolean(value);
            return apply();
        },
        stop: unregister,
    };
}

module.exports = { startShortcuts };
