const { helperPath, spawnHelper, fs } = require("./helper-process.cjs");

const MODULES = new Set(["notifications", "media", "window", "apps", "clipboard"]);

/**
 * Un solo proceso del helper .NET ("--all") para todos los módulos nativos, en lugar de uno por
 * módulo: un runtime de .NET en memoria en vez de tres.
 *
 * Cada mensaje del helper trae "source" con su módulo y se entrega a quien se suscribió a él.
 * Las órdenes se envían con el módulo delante ("media toggle").
 *
 * Devuelve { available, on(module, fn) -> off, send(module, command), restart(), stop() }.
 */
function startHelperHub() {
    const listeners = new Map([...MODULES].map((m) => [m, new Set()]));

    const on = (module, fn) => {
        listeners.get(module)?.add(fn);
        return () => listeners.get(module)?.delete(fn);
    };

    if (process.platform !== "win32") {
        return { available: false, on, send() {}, restart() {}, stop() {} };
    }

    const exe = helperPath();
    if (!fs.existsSync(exe)) {
        console.warn(`[dock] helper no encontrado: ${exe} (¿ejecutaste helper/build.ps1?)`);
        return { available: false, on, send() {}, restart() {}, stop() {} };
    }

    const helper = spawnHelper({
        exe,
        args: ["--all"],
        label: "helper",
        fatalCodes: [], // en --all un módulo que falla no cierra el proceso; si cae entero, se reintenta
        onMessage(msg) {
            const subscribers = listeners.get(msg.source);
            if (!subscribers) return;
            for (const fn of subscribers) {
                try {
                    fn(msg);
                } catch (err) {
                    console.error(`[dock] error procesando un mensaje de ${msg.source}:`, err);
                }
            }
        },
    });

    return {
        available: true,
        on,
        send(module, command) {
            if (MODULES.has(module) && typeof command === "string" && !/[\r\n]/.test(command)) {
                helper.send(`${module} ${command}`);
            }
        },
        restart: () => helper.restart(),
        stop: () => helper.stop(),
    };
}

module.exports = { startHelperHub };
