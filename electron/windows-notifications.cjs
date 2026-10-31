const { app } = require("electron");
const { spawn } = require("child_process");
const readline = require("readline");
const path = require("path");
const fs = require("fs");
const { normalize } = require("./notifications.cjs");

// Apps cuyas notificaciones no quieres ver en el dock, ej: ["Spotify"]
const IGNORED_SOURCES = [];

const MAX_RESTARTS = 5;
const RESTART_DELAY_MS = 3000;

function helperPath() {
    return app.isPackaged
        ? path.join(process.resourcesPath, "helper", "NotificationHelper.exe")
        : path.join(__dirname, "..", "helper", "bin", "NotificationHelper.exe");
}

/**
 * Lanza el helper .NET y reenvía cada notificación de Windows a `onNotification`.
 * Devuelve { stop() } para cerrarlo al salir de la app.
 */
function startWindowsNotifications(onNotification) {
    const noop = { stop() {} };

    if (process.platform !== "win32") return noop;

    const exe = helperPath();
    if (!fs.existsSync(exe)) {
        console.warn(`[dock] helper de Windows no encontrado: ${exe} (¿ejecutaste helper/build.ps1?)`);
        return noop;
    }

    let child = null;
    let stopped = false;
    let restarts = 0;
    let restartTimer = null;

    const handleLine = (line) => {
        let msg;
        try {
            msg = JSON.parse(line);
        } catch {
            return; // línea que no es JSON: se ignora
        }

        if (msg.type === "status") {
            console.log(`[dock] helper (${msg.status}): ${msg.message}`);
            if (msg.status === "ready") restarts = 0;
            return;
        }

        if (msg.type === "notification") {
            if (IGNORED_SOURCES.includes(msg.source)) return;

            const notification = normalize({
                title: msg.title,
                message: msg.message,
                source: msg.source,
                variant: msg.variant,
            });
            if (notification) onNotification(notification);
        }
    };

    const launch = () => {
        child = spawn(exe, [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });

        readline.createInterface({ input: child.stdout }).on("line", handleLine);
        child.stderr.on("data", (d) => console.error("[helper]", d.toString().trim()));
        child.on("error", (err) => console.error("[dock] no se pudo iniciar el helper:", err.message));

        child.on("exit", (code) => {
            child = null;
            if (stopped) return;

            // 2 = permiso denegado, 3 = error al iniciar (sin identidad): reintentar no sirve
            if (code === 2 || code === 3) {
                console.warn(`[dock] helper terminó con código ${code}; no se reintenta.`);
                return;
            }
            if (restarts++ < MAX_RESTARTS) {
                restartTimer = setTimeout(launch, RESTART_DELAY_MS);
            }
        });
    };

    launch();

    return {
        stop() {
            stopped = true;
            if (restartTimer) clearTimeout(restartTimer);
            child?.kill();
        },
    };
}

module.exports = { startWindowsNotifications };
