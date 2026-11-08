const { app, BrowserWindow, screen, ipcMain, globalShortcut, protocol, net } = require("electron");
const { startNotificationServer, registerTestShortcut } = require("./notifications.cjs");
const { startWindowsNotifications } = require("./windows-notifications.cjs");
const { keepVisible } = require("./keep-visible.cjs");
const { startWindowsMedia } = require("./windows-media.cjs");
const { startWindowLayer } = require("./window-layer.cjs");
const steam = require("./steam.cjs");

const path = require("path");
const { pathToFileURL } = require("url");

let dockWindow = null;
let server = null;
let winListener = null;
let media = null;
let layer = null;

function sendToDock(channel, payload) {
    if (dockWindow && !dockWindow.isDestroyed()) dockWindow.webContents.send(channel, payload);
}

function createWindow() {
    const display = screen.getAllDisplays()[0] ?? screen.getPrimaryDisplay();
    const { x, y, width, height } = display.workArea;

    const dockWidth = width;
    const dockHeight = height;

    dockWindow = new BrowserWindow({
        width: dockWidth,
        height: dockHeight,
        x: Math.round(x + (width - dockWidth) / 2),
        y,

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

    dockWindow.setIgnoreMouseEvents(true, { forward: true });

    // El foco se presta solo mientras se escribe (ver dock:request-focus); al perderlo se devuelve
    dockWindow.on("blur", () => dockWindow?.setFocusable(false));

    dockWindow.loadURL("http://127.0.0.1:5173");

    dockWindow.once("ready-to-show", () => dockWindow.show());

    // Se queda detrás de ventanas en pantalla completa o que tapan las islas
    layer = startWindowLayer(dockWindow);
    dockWindow.on("closed", () => {
        layer?.stop();
        layer = null;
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

/// Protocolo para los juegos
protocol.registerSchemesAsPrivileged([
    { scheme: "steam-cover", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

ipcMain.handle("launcher:get-games", () => steam.getGames());
ipcMain.handle("launcher:launch", (_event, appid) => steam.launch(appid));

app.whenReady().then(() => {
    protocol.handle("steam-cover", async (request) => {
        const appid = new URL(request.url).pathname.replace("/", "");
        if (!/^\d+$/.test(appid)) return new Response("Bad request", { status: 400 });

        const file = await steam.findCover(appid);
        if (!file) return new Response("Not found", { status: 404 });

        return net.fetch(pathToFileURL(file).toString());
    });
    
    createWindow();
    server = startNotificationServer(pushNotification);
    registerTestShortcut(pushNotification);

    winListener = startWindowsNotifications(pushNotification);

    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });

    media = startWindowsMedia((state) => sendToDock("dock:media", state));
});

app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    winListener?.stop();
    server?.close();
    media?.stop();
    layer?.stop();
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
});