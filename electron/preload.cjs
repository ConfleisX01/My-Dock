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
    onMediaTimeline: (callback) => {
        const handler = (_event, timeline) => callback(timeline);
        ipcRenderer.on("dock:media-timeline", handler);
        return () => ipcRenderer.removeListener("dock:media-timeline", handler);
    },
    getMediaTimeline: () => ipcRenderer.invoke("dock:media-timeline-get"),
    // Volumen general: llega como respuesta a mediaCommand("volume-get" | "volume +2" | ...)
    // Monitor del sistema: llega al ritmo pedido con mediaCommand("stats <ms>")
    onSystemStats: (callback) => {
        const handler = (_event, stats) => callback(stats);
        ipcRenderer.on("dock:stats", handler);
        return () => ipcRenderer.removeListener("dock:stats", handler);
    },

    // Apps usando el micrófono o la cámara ({ microphone: [{ id, name }], camera: [...] })
    onPrivacy: (callback) => {
        const handler = (_event, privacy) => callback(privacy);
        ipcRenderer.on("dock:privacy", handler);
        return () => ipcRenderer.removeListener("dock:privacy", handler);
    },

    // Nueva salida de audio predeterminada ({ name } o null): actividad en vivo
    onAudioDevice: (callback) => {
        const handler = (_event, device) => callback(device);
        ipcRenderer.on("dock:audio-device", handler);
        return () => ipcRenderer.removeListener("dock:audio-device", handler);
    },
    onMediaVolume: (callback) => {
        const handler = (_event, volume) => callback(volume);
        ipcRenderer.on("dock:media-volume", handler);
        return () => ipcRenderer.removeListener("dock:media-volume", handler);
    },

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
    registerHelperIdentity: () => ipcRenderer.invoke("dock:register-helper-identity"),

    // Barra de apps
    listApps: (refresh) => ipcRenderer.invoke("apps:list", Boolean(refresh)),
    getAppIcon: (id) => ipcRenderer.invoke("apps:icon", id),
    pickAppFile: () => ipcRenderer.invoke("apps:pick-file"),
    launchApp: (item) => ipcRenderer.invoke("apps:launch", item),
    // Apps fijadas abiertas: la UI dice cuáles vigilar y recibe { target: { windows, active } }
    watchApps: (targets) => ipcRenderer.send("apps:watch", targets),
    // Clic en la barra: trae al frente la app si ya está abierta (o la minimiza); si no, la lanza
    activateApp: (item) => ipcRenderer.invoke("apps:activate", item),

    // Calendarios suscritos: descarga el .ics (en el proceso principal: sin CORS y con límites)
    fetchCalendar: (url) => ipcRenderer.invoke("calendar:fetch", String(url)),

    // Paleta de comandos: buscar en la web con el navegador predeterminado
    webSearch: (query) => ipcRenderer.send("dock:web-search", String(query)),

    // Historial del portapapeles (solo en memoria, en el proceso principal)
    clipboard: {
        list: () => ipcRenderer.invoke("clipboard:list"),
        setEnabled: (enabled) => ipcRenderer.send("clipboard:enable", Boolean(enabled)),
        copy: (id) => ipcRenderer.invoke("clipboard:copy", id),
        paste: (id, delayMs) => ipcRenderer.invoke("clipboard:paste", id, delayMs),
        pin: (id, pinned) => ipcRenderer.send("clipboard:pin", id, Boolean(pinned)),
        remove: (id) => ipcRenderer.send("clipboard:remove", id),
        clear: () => ipcRenderer.send("clipboard:clear"),
        onChange: (callback) => {
            const handler = (_event, list) => callback(list);
            ipcRenderer.on("clipboard:changed", handler);
            return () => ipcRenderer.removeListener("clipboard:changed", handler);
        },
    },
    // Luz Philips Hue (Bluetooth): estado en vivo y comandos (ver electron/hue.cjs)
    hue: {
        setEnabled: (enabled) => ipcRenderer.send("hue:enable", Boolean(enabled)),
        setAddress: (address) => ipcRenderer.invoke("hue:set-address", address ?? null),
        scan: () => ipcRenderer.invoke("hue:scan"),
        get: () => ipcRenderer.invoke("hue:get"),
        command: (command) => ipcRenderer.invoke("hue:command", command),
        onStatus: (callback) => listen("hue:status", callback),
        onState: (callback) => listen("hue:state", callback),
        onCatalog: (callback) => listen("hue:catalog", callback),
        onError: (callback) => listen("hue:error", callback),
    },
    onAppsRunning: (callback) => {
        const handler = (_event, running) => callback(running);
        ipcRenderer.on("apps:running", handler);
        return () => ipcRenderer.removeListener("apps:running", handler);
    },

    getDisplay: () => ipcRenderer.invoke("dock:display-get"),
    setDisplay: (patch) => ipcRenderer.invoke("dock:display-set", patch),
    onDisplay: (callback) => {
        const handler = (_event, state) => callback(state);
        ipcRenderer.on("dock:display", handler);
        return () => ipcRenderer.removeListener("dock:display", handler);
    },

    getLoginItem: () => ipcRenderer.invoke("dock:login-get"),

    // Atajos globales: la UI envía cuáles quiere y recibe la acción al pulsarlos
    setShortcuts: (map) => ipcRenderer.invoke("dock:shortcuts-set", map),
    suspendShortcuts: (value) => ipcRenderer.invoke("dock:shortcuts-suspend", Boolean(value)),
    onShortcut: (callback) => {
        const handler = (_event, action) => callback(action);
        ipcRenderer.on("dock:shortcut", handler);
        return () => ipcRenderer.removeListener("dock:shortcut", handler);
    },

    // Color de acento de Windows ("#rrggbb" o null)
    getSystemAccent: () => ipcRenderer.invoke("dock:accent-get"),
    onSystemAccent: (callback) => {
        const handler = (_event, color) => callback(color);
        ipcRenderer.on("dock:accent", handler);
        return () => ipcRenderer.removeListener("dock:accent", handler);
    },
    setLoginItem: (openAtLogin) => ipcRenderer.invoke("dock:login-set", Boolean(openAtLogin)),

    getGames: () => ipcRenderer.invoke("launcher:get-games"),
    launchGame: (id) => ipcRenderer.invoke("launcher:launch", String(id)),
});