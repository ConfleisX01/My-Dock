const { app, ipcMain } = require("electron");
const fs = require("fs");
const path = require("path");

/**
 * Almacén de ajustes de la UI (tema, ajustes, tareas...) en userData/dock-store.json.
 *
 * Sustituye al localStorage del renderer, que depende del origen: en desarrollo
 * (http://127.0.0.1:5173) y en la versión compilada (app://dock) serían dos almacenes distintos.
 * Aquí ambos comparten el mismo archivo.
 *
 * Formato: { "<clave>": "<valor serializado>" }, igual que localStorage.
 */

const KEY_PATTERN = /^my-dock:[\w:-]{1,64}$/;
const MAX_VALUE = 6 * 1024 * 1024; // el sonido de notificación (2 MB) va como data URL en base64
const WRITE_DELAY_MS = 300; // agrupa escrituras seguidas (p. ej. arrastrar un slider)

const file = () => path.join(app.getPath("userData"), "dock-store.json");

let data = null;
let timer = null;

function load() {
    if (data) return data;
    try {
        const parsed = JSON.parse(fs.readFileSync(file(), "utf8"));
        data = Object.fromEntries(
            Object.entries(parsed ?? {}).filter(([k, v]) => KEY_PATTERN.test(k) && typeof v === "string")
        );
    } catch (err) {
        data = {};
        if (err.code !== "ENOENT") {
            // Archivo dañado: se aparta para no perderlo y se empieza de cero
            console.error("[dock] dock-store.json ilegible, se guarda copia en .bak:", err.message);
            try { fs.renameSync(file(), `${file()}.bak`); } catch { /* sin copia */ }
        }
    }
    return data;
}

// Escritura atómica: si se corta a medias, el archivo anterior sigue intacto
function flush() {
    clearTimeout(timer);
    timer = null;
    if (!data) return;
    try {
        fs.mkdirSync(path.dirname(file()), { recursive: true });
        const tmp = `${file()}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data));
        fs.renameSync(tmp, file());
    } catch (err) {
        console.error("[dock] no se pudieron guardar los ajustes:", err.message);
    }
}

const scheduleFlush = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, WRITE_DELAY_MS);
};

function registerStore() {
    // Síncrono a propósito: el preload lo lee antes de que arranque React, así los stores
    // se hidratan en el primer render sin mostrar los valores por defecto
    ipcMain.on("store:get-all", (event) => {
        event.returnValue = load();
    });

    ipcMain.on("store:set", (_event, key, value) => {
        if (typeof key !== "string" || !KEY_PATTERN.test(key)) return;
        if (typeof value !== "string" || value.length > MAX_VALUE) return;
        load()[key] = value;
        scheduleFlush();
    });

    ipcMain.on("store:remove", (_event, key) => {
        if (typeof key !== "string" || !(key in load())) return;
        delete data[key];
        scheduleFlush();
    });

    app.on("will-quit", flush); // no perder la última escritura pendiente
}

module.exports = { registerStore };
