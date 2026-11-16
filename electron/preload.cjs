const { contextBridge, ipcRenderer } = require("electron");

// Ajustes guardados por el proceso principal; se leen una vez (síncrono) antes de que arranque la UI
// para que los stores se hidraten en el primer render. Las escrituras actualizan la copia local
// y se envían al proceso principal sin esperar respuesta.
const stored = new Map(Object.entries(ipcRenderer.sendSync("store:get-all") ?? {}));

// Suscripción a un canal del proceso principal; devuelve la función para cancelarla
const listen = (channel, callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("dockApi", {
    storage: {
        getItem: (key) => stored.get(String(key)) ?? null,
        setItem: (key, value) => {
            stored.set(String(key), String(value));
            ipcRenderer.send("store:set", String(key), String(value));
        },
        removeItem: (key) => {
            stored.delete(String(key));
            ipcRenderer.send("store:remove", String(key));
        },
    },

    setIgnoreMouseEvents: (ignore) => ipcRenderer.send("dock:set-ignore-mouse", Boolean(ignore)),
    requestFocus: (focus) => ipcRenderer.send("dock:request-focus", Boolean(focus)),
    setIslands: (rects) => ipcRenderer.send("dock:islands", rects),

    onMedia: (callback) => {
        const handler = (_event, state) => callback(state);
        ipcRenderer.on("dock:media", handler);
        return () => ipcRenderer.removeListener("dock:media", handler);
    },
    mediaCommand: (command) => ipcRenderer.send("dock:media-command", command),

    onNotification: (callback) => {
        const handler = (_event, notification) => callback(notification);
        ipcRenderer.on("dock:notification", handler);
        return () => ipcRenderer.removeListener("dock:notification", handler);
    },

    getMedia: () => ipcRenderer.invoke("dock:media-get"),

    // Notificaciones de Windows: estado del helper, iconos de apps y sincronización del descarte
    getNotificationsInfo: () => ipcRenderer.invoke("dock:notifications-info"),
    removeWindowsNotifications: (ids) => ipcRenderer.send("dock:notifications-remove", ids),
    onNotificationRemoved: (callback) => listen("dock:notification-removed", callback),
    onNotificationIds: (callback) => listen("dock:notification-ids", callback),
    onAppIcon: (callback) => listen("dock:app-icon", callback),
    onNotificationsStatus: (callback) => listen("dock:notifications-status", callback),
    openApp: (appId) => ipcRenderer.send("dock:open-app", appId),
    openSettings: (page) => ipcRenderer.send("dock:open-settings", page),

    getDisplay: () => ipcRenderer.invoke("dock:display-get"),
    setDisplay: (patch) => ipcRenderer.invoke("dock:display-set", patch),
    onDisplay: (callback) => {
        const handler = (_event, state) => callback(state);
        ipcRenderer.on("dock:display", handler);
        return () => ipcRenderer.removeListener("dock:display", handler);
    },

    getLoginItem: () => ipcRenderer.invoke("dock:login-get"),
    setLoginItem: (openAtLogin) => ipcRenderer.invoke("dock:login-set", Boolean(openAtLogin)),

    getGames: () => ipcRenderer.invoke("launcher:get-games"),
    launchGame: (appid) => ipcRenderer.invoke("launcher:launch", appid),
});