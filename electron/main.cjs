const { app, BrowserWindow, screen, ipcMain, globalShortcut } = require("electron");
const path = require("path");
const { startNotificationServer, registerTestShortcut } = require("./notifications.cjs");
const { startWindowsNotifications } = require("./windows-notifications.cjs");
const { keepVisible } = require("./keep-visible.cjs");
const { startWindowsMedia } = require("./windows-media.cjs");

let dockWindow = null;
let server = null;
let winListener = null;
let media = null;

function sendToDock(channel, payload) {
    if (dockWindow && !dockWindow.isDestroyed()) dockWindow.webContents.send(channel, payload);
}

function createWindow() {
    const display = screen.getAllDisplays()[0] ?? screen.getPrimaryDisplay();
    const { x, y, width } = display.workArea;

    const dockWidth = width;
    const dockHeight = 600;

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

    keepVisible(dockWindow);

    dockWindow.setIgnoreMouseEvents(true, { forward: true });

    dockWindow.loadURL("http://127.0.0.1:5173");

    dockWindow.once("ready-to-show", () => dockWindow.show());
    dockWindow.on("closed", () => (dockWindow = null));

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

ipcMain.handle("dock:media-get", () => media?.getLast() ?? null);

app.whenReady().then(() => {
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
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
});