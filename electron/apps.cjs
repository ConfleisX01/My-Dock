const { dialog, shell } = require("electron");
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

// Barra de apps: lista de apps instaladas, iconos y lanzamiento.
// Se apoya en el módulo "apps" del helper .NET (ver helper/AppsMode.cs).

const LIST_TTL_MS = 10 * 60 * 1000; // la lista de apps instaladas cambia poco
const REQUEST_TIMEOUT_MS = 20_000;
const PINNED_ICON_SIZE = 96;
const FILE_EXTENSIONS = new Set([".exe", ".lnk", ".url", ".appref-ms", ".bat", ".cmd"]);

// Un id de AppsFolder es un AppUserModelId o una ruta de la app; nunca lleva saltos ni comillas
const isAppId = (id) => typeof id === "string" && id.length > 0 && id.length <= 512 && !/[\0-\x1f"<>|]/.test(id);

const isLaunchableFile = (file) =>
    typeof file === "string" &&
    path.isAbsolute(file) &&
    FILE_EXTENSIONS.has(path.extname(file).toLowerCase()) &&
    fs.existsSync(file);

// Target de una app fijada que se puede vigilar: id de AppsFolder o ruta absoluta (sin saltos)
const isWatchTarget = (t) => isAppId(t) || (typeof t === "string" && t.length <= 1024 && path.isAbsolute(t) && !/[\0-\x1f]/.test(t));

/** Qué apps abiertas informa el helper: { target: { windows, active } } */
function sanitizeRunning(apps) {
    const out = {};
    if (!apps || typeof apps !== "object") return out;
    for (const [target, info] of Object.entries(apps).slice(0, 64)) {
        if (!isWatchTarget(target) || !info || typeof info !== "object") continue;
        const windows = Number.isInteger(info.windows) && info.windows > 0 ? Math.min(info.windows, 99) : 0;
        if (windows) out[target] = { windows, active: Boolean(info.active) };
    }
    return out;
}

function startApps(hub, onRunning = () => {}) {
    const pending = new Map(); // req -> { resolve, timer }
    let cache = null; // { at, apps }
    let listing = null; // petición de lista en curso (se comparte)
    let watched = []; // apps fijadas que se vigilan (se reenvían si el helper se reinicia)

    hub.on("apps", (msg) => {
        if (msg.type === "running") return onRunning(sanitizeRunning(msg.apps));
        // Helper (re)iniciado: vuelve a vigilar las apps fijadas
        if (msg.type === "status" && msg.status === "ready" && watched.length) {
            hub.send("apps", `watch ${JSON.stringify(watched)}`);
            return;
        }
        const waiter = pending.get(msg.req);
        if (!waiter) return;
        pending.delete(msg.req);
        clearTimeout(waiter.timer);
        waiter.resolve(msg);
    });

    const request = (command) =>
        new Promise((resolve) => {
            if (!hub.available) return resolve({ type: "error", message: "Helper no disponible" });
            const req = crypto.randomUUID();
            const timer = setTimeout(() => {
                pending.delete(req);
                resolve({ type: "error", message: "El helper no respondió" });
            }, REQUEST_TIMEOUT_MS);
            pending.set(req, { resolve, timer });
            hub.send("apps", command.replace("{req}", req));
        });

    const icon = async (parsingName, size = PINNED_ICON_SIZE) => {
        const msg = await request(`icon {req} ${size} ${parsingName}`);
        return msg.type === "icon" ? msg.icon ?? null : null;
    };

    return {
        /** Vigila qué apps fijadas están abiertas; el resultado llega por onRunning */
        watch(targets) {
            watched = Array.isArray(targets) ? targets.filter(isWatchTarget).slice(0, 64) : [];
            // JSON en una línea: JSON.stringify escapa cualquier salto que pudiera colarse
            if (hub.available) hub.send("apps", `watch ${JSON.stringify(watched)}`);
        },

        /** Apps instaladas: [{ id, name, icon }] ordenadas por nombre */
        async list({ refresh = false } = {}) {
            if (!refresh && cache && Date.now() - cache.at < LIST_TTL_MS) return cache.apps;
            listing ??= request("list {req}").then((msg) => {
                listing = null;
                if (msg.type !== "list" || !Array.isArray(msg.apps)) throw new Error(msg.message || "No se pudo leer la lista de apps");
                const apps = msg.apps
                    .filter((a) => isAppId(a.id) && typeof a.name === "string")
                    .sort((a, b) => a.name.localeCompare(b.name, "es"));
                cache = { at: Date.now(), apps };
                return apps;
            });
            return listing;
        },

        /** Icono grande de una app instalada, para fijarla en la barra */
        appIcon: (id) => (isAppId(id) ? icon(`shell:AppsFolder\\${id}`) : Promise.resolve(null)),

        /** Diálogo para elegir un ejecutable o acceso directo; devuelve el elemento listo para fijar */
        async pickFile(win) {
            const result = await dialog.showOpenDialog(win, {
                title: "Añadir a la barra de apps",
                properties: ["openFile"],
                filters: [{ name: "Aplicaciones y accesos directos", extensions: ["exe", "lnk", "url", "appref-ms", "bat", "cmd"] }],
            });
            const file = result.filePaths[0];
            if (result.canceled || !isLaunchableFile(file)) return null;
            return {
                kind: "file",
                target: file,
                name: path.basename(file, path.extname(file)),
                icon: await icon(file),
            };
        },

        /**
         * Clic en la barra: como la barra de tareas de Windows. Si ya está abierta, el helper la trae
         * al frente (o la minimiza / pasa a su siguiente ventana); si no, se lanza.
         * Devuelve { ok, action: "focused" | "minimized" | "cycled" | "launched" }
         */
        async activate(item) {
            if (hub.available && isWatchTarget(item?.target)) {
                const msg = await request(`focus {req} ${item.target}`);
                if (msg.type === "focus" && ["focused", "minimized", "cycled"].includes(msg.result)) {
                    return { ok: true, action: msg.result };
                }
                // "not-running", "failed" (Windows no dejó cambiar el foco) o error: se lanza
            }
            const result = await this.launch(item);
            return { ...result, action: "launched" };
        },

        /** Lanza una app fijada. Solo ids de AppsFolder o archivos ejecutables existentes */
        async launch(item) {
            if (item?.kind === "app" && isAppId(item.target)) {
                spawn("explorer.exe", [`shell:AppsFolder\\${item.target}`], { detached: true, stdio: "ignore" }).unref();
                return { ok: true };
            }
            if (item?.kind === "file" && isLaunchableFile(item.target)) {
                const error = await shell.openPath(item.target);
                return error ? { ok: false, message: error } : { ok: true };
            }
            return { ok: false, message: "No se encontró la aplicación" };
        },
    };
}

module.exports = { startApps };
