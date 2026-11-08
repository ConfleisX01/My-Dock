const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("dockApi", {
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

    getGames: () => ipcRenderer.invoke("launcher:get-games"),
    launchGame: (appid) => ipcRenderer.invoke("launcher:launch", appid),
});