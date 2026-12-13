const { app, BrowserWindow, ipcMain, globalShortcut, protocol, net, dialog, shell, systemPreferences } = require("electron");
const { spawn } = require("child_process");
const { startNotificationServer, registerTestShortcut } = require("./notifications.cjs");
const { startWindowsNotifications } = require("./windows-notifications.cjs");
const { startWindowsMedia } = require("./windows-media.cjs");
const { startWindowLayer } = require("./window-layer.cjs");
const { startHelperHub } = require("./helper-hub.cjs");
const { startApps } = require("./apps.cjs");
const { startClipboard } = require("./clipboard.cjs");
const { startDisplayManager } = require("./display.cjs");
const { startShortcuts } = require("./shortcuts.cjs");
const { startHue } = require("./hue.cjs");
const { registerStore } = require("./store.cjs");
const steam = require("./steam.cjs");
const games = require("./games.cjs");

const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");

let dockWindow = null;
let server = null;
let winListener = null;
let media = null;
let apps = null; // barra de apps: lista de instaladas, iconos y lanzamiento
let clip = null; // historial del portapapeles (solo en memoria)
let hub = null; // único proceso del helper .NET (notificaciones, multimedia y ventana activa)
let layer = null;
let display = null;
let hue = null; // luz Philips Hue por Bluetooth (servicio en Python, ver hue.cjs)

// `electron . --dev` carga el servidor de Vite (npm run desktop); sin él se usa la UI compilada
// de dist/ (npm run build), sin Vite ni recarga en caliente consumiendo recursos
const DEV = process.argv.includes("--dev");
const DEV_URL = "http://127.0.0.1:5173";
const DIST_DIR = path.join(__dirname, "..", "dist");
const APP_URL = "app://dock/index.html";

// Inicio con Windows: sin empaquetar se registra electron.exe con la carpeta del proyecto
// Misma carpeta de datos en desarrollo y en la app instalada: con productName "My Dock" Electron
// usaría %APPDATA%\My Dock y se perderían ajustes, historial e iconos. --user-data-dir sigue
// permitiendo otra carpeta (útil para probar una build sin chocar con el dock abierto)
if (!app.commandLine.hasSwitch("user-data-dir")) {
    app.setPath("userData", path.join(app.getPath("appData"), "my-dock"));
}

const LOGIN_ITEM = { path: process.execPath, args: app.isPackaged ? [] : [path.resolve(__dirname, "..")] };

// Atajos globales (configurables en Configuración › Teclado). Al pulsar uno el dock toma el
// foco, para que Escape funcione; la UI lo devuelve si la acción no lo necesita
const shortcuts = startShortcuts((action) => {
    if (!dockWindow || dockWindow.isDestroyed()) return;
    dockWindow.setFocusable(true);
    dockWindow.focus(); // window-layer lo vuelve a poner encima al ser la ventana activa
    sendToDock("dock:shortcut", action);
});

ipcMain.handle("dock:shortcuts-set", (_event, map) => shortcuts.set(map));
ipcMain.handle("dock:shortcuts-suspend", (_event, value) => shortcuts.suspend(value));

function sendToDock(channel, payload) {
    if (dockWindow && !dockWindow.isDestroyed()) dockWindow.webContents.send(channel, payload);
}

function createWindow() {
    dockWindow = new BrowserWindow({

        frame: false,
        hasShadow: false,
        transparent: true,
        backgroundMaterial: "acrylic",

        resizable: false,
        maximizable: false,
        minimizable: false,
        fullscreenable: false,
        
        alwaysOnTop: true,
        skipTaskbar: true,
        focusable: false,
        show: false,

        webPreferences: {
            preload: path.join(__dirname, "preload.cjs"),
            contextIsolation: true,
            nodeIntegration: false,
        },
    });

    // Monitor del dock: se elige en Configuración → Pantalla y se reajusta al cambiar las pantallas
    display = startDisplayManager(dockWindow, { onChange: (state) => sendToDock("dock:display", state) });
    const { bounds, hidden } = display.initial();
    dockWindow.setBounds(bounds);

    dockWindow.setIgnoreMouseEvents(true, { forward: true });

    // El foco se presta solo mientras se escribe (ver dock:request-focus); al perderlo se devuelve
    dockWindow.on("blur", () => dockWindow?.setFocusable(false));

    dockWindow.loadURL(DEV ? DEV_URL : APP_URL);

    // showInactive: el dock nunca le quita el foco a la app activa
    dockWindow.once("ready-to-show", () => !hidden && dockWindow.showInactive());

    // Se queda detrás de ventanas en pantalla completa o que tapan las islas
    layer = startWindowLayer(dockWindow, hub);
    dockWindow.on("closed", () => {
        layer?.stop();
        layer = null;
        display = null;
        dockWindow = null;
    });

    dockWindow.webContents.on("did-finish-load", () => {
        // Reenvía el estado tras recargar la UI
        if (media) {
            sendToDock("dock:media", media.getLast());
            sendToDock("dock:media-timeline", media.getTimeline());
            sendToDock("dock:privacy", media.getPrivacy());
        }
    });
}

function pushNotification(notification) {
    if (dockWindow && !dockWindow.isDestroyed()) {
        dockWindow.webContents.send("dock:notification", notification);
    }
}

// Ajustes de la UI (tema, notificaciones, clima, tareas) en userData/dock-store.json
registerStore();

ipcMain.on("dock:media-command", (_event, command) => media?.send(command));

ipcMain.on("dock:set-ignore-mouse", (event, ignore) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    win?.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
});

// La ventana es focusable: false para no robar el foco a otras apps; un campo de texto
// lo pide al activarse y lo libera al salir, si no el teclado nunca llega al dock
ipcMain.on("dock:request-focus", (event, focus) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;

    if (focus) {
        win.setFocusable(true);
        win.focus();
    } else if (win.isFocused()) {
        win.blur(); // el evento "blur" vuelve a poner focusable: false
    } else {
        win.setFocusable(false);
    }
});

ipcMain.on("dock:islands", (_event, rects) => layer?.setIslands(rects));

ipcMain.handle("dock:media-get", () => media?.getLast() ?? null);
ipcMain.handle("dock:media-timeline-get", () => media?.getTimeline() ?? null);

// --- Notificaciones de Windows: iconos, sincronización y abrir la app de origen ---

ipcMain.handle("dock:notifications-info", () => ({
    status: winListener?.status() ?? "starting",
    windowsIds: winListener?.currentIds() ?? null,
    icons: winListener?.icons() ?? {},
}));

ipcMain.on("dock:notifications-remove", (_event, ids) => winListener?.remove(ids));

// Solo se abren apps que el propio helper ha reportado (nunca una ruta arbitraria de la UI)
ipcMain.on("dock:open-app", (_event, appId) => {
    if (typeof appId !== "string" || !winListener?.isKnownApp(appId)) return;
    spawn("explorer.exe", [`shell:AppsFolder\\${appId}`], { detached: true, stdio: "ignore" }).unref();
});

const SETTINGS_PAGES = {
    notifications: "ms-settings:notifications",
    privacy: "ms-settings:privacy-notifications",
    focus: "ms-settings:quiethours",
    microphone: "ms-settings:privacy-microphone",
    camera: "ms-settings:privacy-webcam",
};
// Identidad de paquete del helper: Windows solo deja leer las notificaciones a apps con identidad.
// Se registra un "sparse package" que apunta a la carpeta del helper (requiere el Modo de desarrollador).
ipcMain.handle("dock:register-helper-identity", () => {
    const helperDir = app.isPackaged ? path.join(process.resourcesPath, "helper") : path.join(__dirname, "..", "helper", "bin");
    const script = app.isPackaged
        ? path.join(process.resourcesPath, "helper-identity", "register-identity.ps1")
        : path.join(__dirname, "..", "helper", "register-identity.ps1");

    return new Promise((resolve) => {
        const ps = spawn(
            "powershell.exe",
            ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-ExternalLocation", helperDir],
            { windowsHide: true }
        );
        let output = "";
        ps.stdout.on("data", (d) => (output += d));
        ps.stderr.on("data", (d) => (output += d));
        ps.on("error", (err) => resolve({ ok: false, message: err.message }));
        ps.on("close", (code) => {
            if (code === 0) hub?.restart(); // el helper necesita arrancar de nuevo para tener la identidad
            const message = output.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" ").slice(0, 400);
            resolve({ ok: code === 0, message: code === 0 ? "Identidad registrada" : message || `PowerShell terminó con código ${code}` });
        });
    });
});

// --- Barra de apps ---
ipcMain.handle("apps:list", async (_event, refresh) => {
    try {
        return { ok: true, apps: (await apps?.list({ refresh: Boolean(refresh) })) ?? [] };
    } catch (err) {
        return { ok: false, apps: [], message: err.message };
    }
});
ipcMain.handle("apps:icon", (_event, id) => apps?.appIcon(id) ?? null);
ipcMain.handle("apps:pick-file", (event) => apps?.pickFile(BrowserWindow.fromWebContents(event.sender)) ?? null);
ipcMain.handle("apps:launch", (_event, item) => apps?.launch(item) ?? { ok: false, message: "No disponible" });
ipcMain.on("apps:watch", (_event, targets) => apps?.watch(targets));
ipcMain.handle("apps:activate", (_event, item) => apps?.activate(item) ?? { ok: false, message: "No disponible" });

// --- Historial del portapapeles ---
const isClipId = (id) => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id);
ipcMain.handle("clipboard:list", () => clip?.list() ?? []);
ipcMain.on("clipboard:enable", (_event, enabled) => clip?.setEnabled(Boolean(enabled)));
ipcMain.handle("clipboard:copy", (_event, id) => (isClipId(id) ? clip?.copy(id) ?? false : false));
ipcMain.handle("clipboard:paste", (_event, id, delayMs) =>
    isClipId(id) ? clip?.paste(id, Number.isFinite(delayMs) ? delayMs : 0) ?? false : false
);
ipcMain.on("clipboard:pin", (_event, id, pinned) => isClipId(id) && clip?.pin(id, Boolean(pinned)));
ipcMain.on("clipboard:remove", (_event, id) => isClipId(id) && clip?.remove(id));
ipcMain.on("clipboard:clear", () => clip?.clear());

// --- Luz Hue: la UI enciende el servicio si la píldora está activada y manda comandos validados ---
ipcMain.on("hue:enable", (_event, enabled) => hue?.setEnabled(Boolean(enabled)));
ipcMain.handle("hue:get", () => hue?.snapshot() ?? null);
ipcMain.handle("hue:command", (_event, command) => hue?.command(command) ?? false);
ipcMain.handle("hue:set-address", (_event, address) => hue?.setAddress(address) ?? false);
ipcMain.handle("hue:scan", () => hue?.scan() ?? { ok: false, devices: [], error: "La luz no está disponible" });

// Calendarios suscritos (.ics): webcal:// es https:// con otro nombre. Con tiempo y tamaño límite
const MAX_ICS_BYTES = 5 * 1024 * 1024;
ipcMain.handle("calendar:fetch", async (_event, rawUrl) => {
    let url;
    try {
        url = new URL(String(rawUrl).trim().replace(/^webcals?:\/\//i, "https://"));
    } catch {
        return { ok: false, message: "La dirección no es válida" };
    }
    if (!["https:", "http:"].includes(url.protocol)) return { ok: false, message: "Solo direcciones http(s) o webcal" };
    try {
        const response = await net.fetch(url.toString(), { signal: AbortSignal.timeout(15_000) });
        if (!response.ok) return { ok: false, message: `El servidor respondió ${response.status}` };
        const text = await response.text();
        if (text.length > MAX_ICS_BYTES) return { ok: false, message: "El calendario es demasiado grande" };
        if (!text.includes("BEGIN:VCALENDAR")) return { ok: false, message: "No es un calendario iCal (.ics)" };
        return { ok: true, text };
    } catch (err) {
        return { ok: false, message: err?.name === "TimeoutError" ? "Tardó demasiado en responder" : "No se pudo descargar" };
    }
});

// Paleta de comandos: la UI solo manda el texto; la URL se arma aquí (nunca una URL de fuera)
ipcMain.on("dock:web-search", (_event, query) => {
    if (typeof query !== "string" || !query.trim()) return;
    void shell.openExternal(`https://www.google.com/search?q=${encodeURIComponent(query.trim().slice(0, 500))}`);
});

ipcMain.on("dock:open-settings", (_event, page) => {
    if (Object.hasOwn(SETTINGS_PAGES, page)) void shell.openExternal(SETTINGS_PAGES[page]);
});

ipcMain.handle("dock:display-get", () => display?.getState() ?? null);
ipcMain.handle("dock:display-set", (_event, patch) =>
    patch && typeof patch === "object" ? display?.update(patch) ?? null : null
);

// Color de acento de Windows ("RRGGBBAA") como "#rrggbb", o null si no se puede leer
function systemAccent(raw) {
    try {
        const value = typeof raw === "string" ? raw : systemPreferences.getAccentColor();
        return /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value) ? `#${value.slice(0, 6).toLowerCase()}` : null;
    } catch {
        return null;
    }
}

ipcMain.handle("dock:accent-get", () => systemAccent());
// Cambiado en Configuración de Windows › Personalización › Colores (o automático según el fondo)
void app.whenReady().then(() => {
    systemPreferences.on("accent-color-changed", (_event, color) => sendToDock("dock:accent", systemAccent(color)));
});

ipcMain.handle("dock:login-get", () => ({
    openAtLogin: app.getLoginItemSettings(LOGIN_ITEM).openAtLogin,
    dev: DEV,
}));
ipcMain.handle("dock:login-set", (_event, openAtLogin) => {
    app.setLoginItemSettings({ ...LOGIN_ITEM, openAtLogin: Boolean(openAtLogin) });
    return { openAtLogin: app.getLoginItemSettings(LOGIN_ITEM).openAtLogin, dev: DEV };
});

/// Protocolo para los juegos
protocol.registerSchemesAsPrivileged([
    { scheme: "steam-cover", privileges: { standard: true, secure: true, supportFetchAPI: true } },
    // UI compilada: origen propio (app://dock) en vez de file://, para que fetch, localStorage y los módulos funcionen igual que en desarrollo
    { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

/** Sirve dist/ bajo app://dock/, sin permitir salir de la carpeta */
function serveDist(request) {
    const { pathname } = new URL(request.url);
    const file = path.normalize(path.join(DIST_DIR, decodeURIComponent(pathname)));
    if (!file.startsWith(DIST_DIR + path.sep)) return new Response("Forbidden", { status: 403 });
    return net.fetch(pathToFileURL(file).toString()).catch(() => new Response("Not found", { status: 404 }));
}

// Lanzador: juegos de Steam, Epic y GOG (la UI solo manda el id; ver games.cjs)
ipcMain.handle("launcher:get-games", () => games.getGames());
ipcMain.handle("launcher:launch", (_event, id) => games.launch(id));

// Una sola instancia: con el inicio automático es fácil abrir el dock dos veces
// (dos ventanas encima, el puerto 47200 ocupado, helpers duplicados).
// Relevo en desarrollo: `npm run desktop` con el dock ya abierto (p. ej. el que inicia con
// Windows, o uno de desarrollo anterior que se quedó sin Vite) le pide que se cierre y ocupa
// su lugar. Una segunda instancia normal (doble clic, inicio automático) solo se cierra.
const TAKEOVER_TIMEOUT_MS = 8000; // margen para que la otra pare helpers, servidor y ventana
const TAKEOVER_RETRY_MS = 250;

function acquireSingleInstance() {
    const request = () => app.requestSingleInstanceLock({ takeover: DEV });
    if (request()) return Promise.resolve(true);
    if (!DEV) return Promise.resolve(false);

    console.log("[my-dock] Hay otro dock abierto: pidiéndole que se cierre para tomar su lugar…");
    return new Promise((resolve) => {
        const deadline = Date.now() + TAKEOVER_TIMEOUT_MS;
        const retry = () => {
            if (request()) return resolve(true);
            if (Date.now() > deadline) return resolve(false);
            setTimeout(retry, TAKEOVER_RETRY_MS);
        };
        setTimeout(retry, TAKEOVER_RETRY_MS);
    });
}

const singleInstance = acquireSingleInstance().then((locked) => {
    if (locked) return true;
    if (DEV) {
        // Sin esto, `npm run desktop` terminaría en silencio y concurrently cerraría también Vite
        console.error(
            "\n[my-dock] El otro dock no se cerró a tiempo (puede ser una versión anterior sin relevo)." +
            "\n[my-dock] Ciérralo a mano y vuelve a ejecutar \"npm run desktop\".\n"
        );
        app.exit(1);
    } else {
        app.quit();
    }
    return false;
});

// Somos la instancia abierta y otra de desarrollo pide el relevo
app.on("second-instance", (_event, _argv, _cwd, data) => {
    if (!data?.takeover) return;
    console.log("[my-dock] Una instancia de desarrollo toma el relevo: cerrando este dock.");
    app.quit(); // will-quit detiene helpers y servidor antes de liberar el bloqueo
});

app.whenReady().then(async () => {
    if (!(await singleInstance)) return;

    protocol.handle("steam-cover", async (request) => {
        const appid = new URL(request.url).pathname.replace("/", "");
        if (!/^\d+$/.test(appid)) return new Response("Bad request", { status: 400 });

        const file = await steam.findCover(appid);
        if (!file) return new Response("Not found", { status: 404 });

        return net.fetch(pathToFileURL(file).toString());
    });
    
    if (!DEV) {
        if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
            dialog.showErrorBox("My Dock", "No se encontró la UI compilada (dist/). Ejecuta \"npm run build\" o usa \"npm run desktop\" para desarrollo.");
            app.quit();
            return;
        }
        protocol.handle("app", serveDist);
    }

    // Antes que la ventana: la capa de ventana, multimedia y notificaciones se suscriben a él.
    // Las suscripciones se hacen en este mismo tick, así que no se pierde ningún mensaje inicial.
    hub = startHelperHub();
    apps = startApps(hub, (running) => sendToDock("apps:running", running));
    clip = startClipboard(hub, (list) => sendToDock("clipboard:changed", list));
    hue = startHue({
        onStatus: (status) => sendToDock("hue:status", status),
        onState: (state) => sendToDock("hue:state", state),
        onCatalog: (catalog) => sendToDock("hue:catalog", catalog),
        onError: (message) => sendToDock("hue:error", message),
    });

    createWindow();
    server = startNotificationServer(pushNotification);
    registerTestShortcut(pushNotification);

    winListener = startWindowsNotifications(hub, {
        onNotification: pushNotification,
        onRemoved: (id) => sendToDock("dock:notification-removed", id),
        onIds: (ids) => sendToDock("dock:notification-ids", ids),
        onIcon: (appId, icon) => sendToDock("dock:app-icon", { appId, icon }),
        onStatus: (status) => sendToDock("dock:notifications-status", status),
    });

    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });

    media = startWindowsMedia(
        hub,
        (state) => sendToDock("dock:media", state),
        (timeline) => sendToDock("dock:media-timeline", timeline),
        (volume) => sendToDock("dock:media-volume", volume),
        (device) => sendToDock("dock:audio-device", device),
        (privacy) => sendToDock("dock:privacy", privacy),
        (stats) => sendToDock("dock:stats", stats)
    );
});

app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    winListener?.stop();
    server?.close();
    media?.stop();
    hue?.stop();
    layer?.stop();
    hub?.stop();
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
});