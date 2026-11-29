const { app } = require("electron");
const { spawn } = require("child_process");
const readline = require("readline");
const path = require("path");
const fs = require("fs");

function helperPath() {
    return app.isPackaged
        ? path.join(process.resourcesPath, "helper", "NotificationHelper.exe")
        : path.join(__dirname, "..", "helper", "bin", "NotificationHelper.exe");
}

/**
 * Lanza el helper .NET con `args`, lee su stdout como líneas JSON y lo reinicia si falla.
 * Devuelve { send(line), stop() }.
 */
function spawnHelper({
    exe,
    args = [],
    label = "helper",
    onMessage,
    fatalCodes = [2, 3], // códigos con los que reintentar no sirve
    maxRestarts = 5,
    restartDelayMs = 3000,
}) {
    let child = null;
    let stopped = false;
    let restarts = 0;
    let restartTimer = null;

    const handleLine = (line) => {
        let msg;
        try {
            msg = JSON.parse(line);
        } catch {
            return;
        }

        if (msg.type === "status") {
            console.log(`[dock] ${msg.source ?? label} (${msg.status}): ${msg.message}`);
            if (msg.status === "ready") restarts = 0;
        }
        onMessage?.(msg);
    };

    const launch = () => {
        child = spawn(exe, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });

        child.stdin.on("error", () => {}); // evita EPIPE si el helper ya cerró
        readline.createInterface({ input: child.stdout }).on("line", handleLine);
        child.stderr.on("data", (d) => console.error(`[${label}]`, d.toString().trim()));
        child.on("error", (err) => console.error(`[dock] no se pudo iniciar ${label}:`, err.message));

        child.on("exit", (code) => {
            child = null;
            if (stopped) return;

            if (fatalCodes.includes(code)) {
                console.warn(`[dock] ${label} terminó con código ${code}; no se reintenta.`);
                return;
            }
            if (restarts++ < maxRestarts) {
                restartTimer = setTimeout(launch, restartDelayMs);
            }
        });
    };

    launch();

    return {
        send(line) {
            if (child?.stdin.writable) child.stdin.write(`${line}\n`);
        },
        // Vuelve a lanzar el proceso (p. ej. tras registrar su identidad de paquete)
        restart() {
            if (stopped) return;
            restarts = 0;
            if (restartTimer) clearTimeout(restartTimer);
            if (child) child.kill(); // el manejador de "exit" lo relanza
            else launch();
        },
        stop() {
            stopped = true;
            if (restartTimer) clearTimeout(restartTimer);
            child?.kill();
        },
    };
}

module.exports = { helperPath, spawnHelper, fs };
