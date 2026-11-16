const { app, BrowserWindow, ipcMain, globalShortcut, protocol, net, dialog, shell } = require("electron");
const { spawn } = require("child_process");
const { startNotificationServer, registerTestShortcut } = require("./notifications.cjs");
const { startWindowsNotifications } = require("./windows-notifications.cjs");
const { startWindowsMedia } = require("./windows-media.cjs");
const { startWindowLayer } = require("./window-layer.cjs");
const { startHelperHub } = require("./helper-hub.cjs");
const { startDisplayManager } = require("./display.cjs");
const { registerStore } = require("./store.cjs");
const steam = require("./steam.cjs");

const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");

let dockWindow = null;
let server = null;
let winListener = null;
let media = null;
let hub = null; // único proceso del helper .NET (notificaciones, multimedia y ventana activa)
let layer = null;
let display = null;

// `electron . --dev` carga el servidor de Vite (npm run desktop); sin él se usa la UI compilada
// de dist/ (npm run build), sin Vite ni recarga en caliente consumiendo recursos
const DEV = process.argv.includes("--dev");
const DEV_URL = "http://127.0.0.1:5173";
const DIST_DIR = path.join(__dirname, "..", "dist");
const APP_URL = "app://dock/index.html";

// Inicio con Windows: sin empaquetar se registra electron.exe con la carpeta del proyecto
const LOGIN_ITEM = { path: process.execPath, args: app.isPackaged ? [] : [path.resolve(__dirname, "..")] };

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
        if (media) sendToDock("dock:media", media.getLast()); // reenvía el estado tras recargar la UI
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
};
ipcMain.on("dock:open-settings", (_event, page) => {
    if (Object.hasOwn(SETTINGS_PAGES, page)) void shell.openExternal(SETTINGS_PAGES[page]);
});

ipcMain.handle("dock:display-get", () => display?.getState() ?? null);
ipcMain.handle("dock:display-set", (_event, patch) =>
    patch && typeof patch === "object" ? display?.update(patch) ?? null : null
);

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

ipcMain.handle("launcher:get-games", () => steam.getGames());
ipcMain.handle("launcher:launch", (_event, appid) => steam.launch(appid));

// Una sola instancia: con el inicio automático es fácil abrir el dock dos veces
// (dos ventanas encima, el puerto 47200 ocupado, helpers duplicados)
if (!app.requestSingleInstanceLock()) app.quit();

app.whenReady().then(() => {
    if (!app.hasSingleInstanceLock()) return;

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

    media = startWindowsMedia(hub, (state) => sendToDock("dock:media", state));
});

app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    winListener?.stop();
    server?.close();
    media?.stop();
    layer?.stop();
    hub?.stop();
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
});