const { app } = require("electron");
const { spawn } = require("child_process");
const readline = require("readline");
const path = require("path");

// Luz Philips Hue por Bluetooth: un servicio en Python (hue/hue_service.py, que usa el
// controlador hue/hue_controller.py) habla por líneas JSON. Solo corre mientras la píldora de
// la luz está activada en Configuración › Widgets; la UI la muestra cuando el foco se conecta.

const RESTART_DELAY_MS = 5000;
const MAX_QUICK_CRASHES = 5; // seguidos y antes de conectar: después se deja de reintentar
const STOP_KILL_MS = 6000; // margen para que se desconecte del foco antes de matarlo
const EXIT_UNAVAILABLE = 3; // falta Python o HueBLE: reintentar no sirve

function scriptPath() {
    return app.isPackaged
        ? path.join(process.resourcesPath, "hue", "hue_service.py")
        : path.join(__dirname, "..", "hue", "hue_service.py");
}

// Intérpretes a probar, en orden. MY_DOCK_PYTHON permite indicar uno concreto
function pythonCandidates() {
    const list = [];
    if (process.env.MY_DOCK_PYTHON) list.push([process.env.MY_DOCK_PYTHON, []]);
    list.push(["python", []], ["py", ["-3"]]);
    return list;
}

// --- Validación de comandos (la UI nunca manda texto libre al proceso) ---

const num = (v, min, max) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : null);
const key = (v) => (typeof v === "string" && /^[a-z0-9-]{1,48}$/.test(v) ? v : null);

const COMMANDS = {
    power: (c) => ({ on: Boolean(c.on), ...(num(c.fade, 0, 60) !== null && { fade: num(c.fade, 0, 60) }) }),
    toggle: () => ({}),
    brightness: (c) => (num(c.value, 1, 100) === null ? null : { value: Math.round(num(c.value, 1, 100)) }),
    color: (c) => (typeof c.color === "string" && /^#[0-9a-f]{6}$/i.test(c.color) ? { color: c.color } : null),
    temperature: (c) => (num(c.kelvin, 2000, 6500) === null ? null : { kelvin: Math.round(num(c.kelvin, 2000, 6500)) }),
    random: () => ({}),
    scene: (c) => (key(c.key) ? { key: c.key } : null),
    effect: (c) => (key(c.key) ? { key: c.key, speed: num(c.speed, 1, 10) ?? 5 } : null),
    animation: (c) => (key(c.key) ? { key: c.key, speed: num(c.speed, 1, 10) ?? 5 } : null),
    stop: () => ({}),
    wake: (c) => (num(c.minutes, 1, 120) === null ? null : { minutes: num(c.minutes, 1, 120) }),
    sleep: (c) => (num(c.minutes, 1, 120) === null ? null : { minutes: num(c.minutes, 1, 120) }),
    timer: (c) => (num(c.minutes, 1, 1440) === null ? null : { minutes: num(c.minutes, 1, 1440) }),
    timer_cancel: () => ({}),
    save_scene: (c) => (typeof c.name === "string" && c.name.trim() ? { name: c.name.trim().slice(0, 40) } : null),
    delete_scene: (c) => (key(c.key) ? { key: c.key } : null),
    refresh: () => ({}),
};

function sanitize(command) {
    if (!command || typeof command !== "object" || !Object.hasOwn(COMMANDS, command.cmd)) return null;
    const args = COMMANDS[command.cmd](command);
    return args ? { cmd: command.cmd, ...args } : null;
}

/**
 * Arranca el gestor del servicio (apagado hasta que la UI llame a setEnabled(true)).
 * Avisa con onStatus({ status, message }), onState(state), onCatalog(catalog) y onError(message).
 */
function startHue({ onStatus, onState, onCatalog, onError }) {
    let child = null;
    let enabled = false;
    let quickCrashes = 0;
    let restartTimer = null;
    let status = { status: "off", message: "" };
    let state = null;
    let catalog = null;

    const setStatus = (next, message = "") => {
        if (status.status === next && status.message === message) return;
        status = { status: next, message };
        if (next !== "connected") state = null; // sin conexión no hay estado que mostrar
        onStatus?.(status);
    };

    const handleLine = (line) => {
        let msg;
        try {
            msg = JSON.parse(line);
        } catch {
            return;
        }
        if (msg.type === "status" && typeof msg.status === "string") {
            if (msg.status === "connected") quickCrashes = 0;
            if (msg.status !== "searching" || status.status !== "searching") {
                console.log(`[dock] hue (${msg.status})${msg.message ? `: ${msg.message}` : ""}`);
            }
            setStatus(msg.status, typeof msg.message === "string" ? msg.message : "");
        } else if (msg.type === "state") {
            delete msg.type;
            state = msg;
            onState?.(state);
        } else if (msg.type === "catalog") {
            delete msg.type;
            catalog = msg;
            onCatalog?.(catalog);
        } else if (msg.type === "error" && typeof msg.message === "string") {
            onError?.(msg.message);
        }
    };

    const launch = (candidates = pythonCandidates()) => {
        restartTimer = null;
        if (!enabled || child) return;
        const [exe, prefix] = candidates[0];
        const proc = spawn(exe, [...prefix, "-u", scriptPath(), "--scenes", path.join(app.getPath("userData"), "hue-scenes.json")], {
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true,
            env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
        });
        child = proc;
        let spawned = false;

        proc.on("spawn", () => (spawned = true));
        proc.stdin.on("error", () => {}); // EPIPE si el proceso ya terminó
        readline.createInterface({ input: proc.stdout }).on("line", handleLine);
        proc.stderr.on("data", (d) => {
            const text = d.toString().trim();
            if (text) console.error("[hue]", text);
        });

        proc.on("error", (err) => {
            if (spawned) return console.error("[dock] hue:", err.message);
            // Ese intérprete no existe: se prueba el siguiente
            if (child === proc) child = null;
            if (candidates.length > 1) return launch(candidates.slice(1));
            setStatus("unavailable", "No se encontró Python (instálalo o define MY_DOCK_PYTHON)");
        });

        proc.on("exit", (code) => {
            if (!spawned) return; // lo gestiona "error"
            if (child === proc) child = null;
            if (!enabled) return setStatus("off");
            if (code === EXIT_UNAVAILABLE) {
                if (status.status !== "unavailable") setStatus("unavailable", "Falta HueBLE en Python");
                return;
            }
            setStatus("searching", "El servicio de la luz se reinicia");
            if (++quickCrashes > MAX_QUICK_CRASHES) {
                setStatus("unavailable", "El servicio de la luz falla al arrancar (ver la consola)");
                return;
            }
            restartTimer = setTimeout(launch, RESTART_DELAY_MS);
        });
    };

    // Cierra stdin: el servicio se desconecta del foco y termina; si no lo hace, se mata
    const shutdown = () => {
        if (restartTimer) clearTimeout(restartTimer);
        restartTimer = null;
        const proc = child;
        child = null;
        if (!proc) return;
        proc.stdin.end();
        setTimeout(() => proc.exitCode === null && proc.kill(), STOP_KILL_MS).unref();
    };

    return {
        setEnabled(value) {
            value = Boolean(value);
            if (value === enabled) return;
            enabled = value;
            if (enabled) {
                quickCrashes = 0;
                if (status.status === "off" || status.status === "unavailable") setStatus("searching");
                launch();
            } else {
                shutdown();
                setStatus("off");
            }
        },
        command(raw) {
            const command = sanitize(raw);
            if (!command) return false;
            if (!child?.stdin.writable) return false;
            child.stdin.write(`${JSON.stringify(command)}\n`);
            return true;
        },
        snapshot: () => ({ ...status, state, catalog }),
        stop() {
            enabled = false;
            shutdown();
        },
    };
}

module.exports = { startHue };
