const { app } = require("electron");
const fs = require("fs");
const path = require("path");
const { normalize } = require("./notifications.cjs");

const ID_PATTERN = /^\d{1,10}$/; // ids de Windows: uint32
const MAX_APP_ID = 260;
const MAX_ICON = 400_000; // data URL de un logo de 64 px
const MAX_ICONS = 200;

const iconsFile = () => path.join(app.getPath("userData"), "dock-app-icons.json");

const cleanAppId = (value) =>
    typeof value === "string" && value.length <= MAX_APP_ID && !/[\0-\x1f"<>|]/.test(value) ? value : "";

/**
 * Logos de las apps que han enviado notificaciones, por AppUserModelId.
 * Se guardan en disco para tener iconos en el historial nada más arrancar.
 */
function createIconCache() {
    let icons = {};
    try {
        const saved = JSON.parse(fs.readFileSync(iconsFile(), "utf8"));
        for (const [id, icon] of Object.entries(saved ?? {})) {
            if (cleanAppId(id) && typeof icon === "string" && icon.startsWith("data:image/")) icons[id] = icon;
        }
    } catch {
        // primera ejecución o archivo dañado
    }

    let timer = null;
    const save = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            try {
                fs.writeFileSync(iconsFile(), JSON.stringify(icons));
            } catch (err) {
                console.error("[dock] no se pudieron guardar los iconos:", err.message);
            }
        }, 1000);
    };

    return {
        all: () => icons,
        has: (id) => id in icons,
        set(id, icon) {
            if (icons[id] === icon) return false;
            const ids = Object.keys(icons);
            if (!(id in icons) && ids.length >= MAX_ICONS) delete icons[ids[0]];
            icons[id] = icon;
            save();
            return true;
        },
    };
}

/**
 * Lee el centro de notificaciones de Windows (módulo "notifications" del helper compartido).
 *
 * Eventos:
 *   onNotification(notification)  -> llega una nueva (con windowsIds y appId)
 *   onRemoved(windowsId)          -> desapareció de Windows
 *   onIds(ids)                    -> ids presentes en Windows al (re)arrancar el helper
 *   onIcon(appId, icon)           -> logo nuevo de una app
 *   onStatus(status)              -> "starting" | "ready" | "denied" | "error" | "missing"
 *
 * Devuelve { remove(ids), currentIds(), isKnownApp(id), icons(), status(), stop() }.
 */
function startWindowsNotifications(hub, { onNotification, onRemoved, onIds, onIcon, onStatus }) {
    const icons = createIconCache();
    const knownApps = new Set(Object.keys(icons.all())); // apps vistas: las únicas que se pueden abrir
    let status = "starting";
    let ids = null; // ids presentes en Windows; null hasta que el helper esté listo

    const setStatus = (value) => {
        status = value;
        onStatus?.(value);
    };

    const noop = {
        remove() {}, currentIds: () => null, isKnownApp: () => false, icons: () => icons.all(), status: () => status, stop() {},
    };

    if (!hub.available) {
        status = "missing";
        return noop;
    }

    const off = hub.on("notifications", (msg) => {
        switch (msg.type) {
            case "status":
                if (msg.status === "denied") setStatus("denied");
                else if (msg.status === "error") setStatus("error");
                else if (msg.status === "ready") setStatus("ready");
                break;

            case "snapshot":
                if (!Array.isArray(msg.ids)) return;
                ids = new Set(msg.ids.filter((id) => ID_PATTERN.test(id)));
                onIds?.([...ids]);
                break;

            case "removed":
                if (!ID_PATTERN.test(msg.id)) return;
                ids?.delete(msg.id);
                onRemoved?.(msg.id);
                break;

            case "icon": {
                const appId = cleanAppId(msg.appId);
                if (!appId || typeof msg.icon !== "string" || !msg.icon.startsWith("data:image/") || msg.icon.length > MAX_ICON) return;
                knownApps.add(appId);
                if (icons.set(appId, msg.icon)) onIcon?.(appId, msg.icon);
                break;
            }

            case "notification": {
                const windowsId = ID_PATTERN.test(msg.id) ? msg.id : null;
                const appId = cleanAppId(msg.appId);
                const notification = normalize(
                    { title: msg.title, message: msg.message, source: msg.app, variant: msg.variant },
                    { source: "Windows" }
                );
                if (!notification) return;
                if (windowsId) ids?.add(windowsId);
                if (appId) knownApps.add(appId);
                onNotification({
                    ...notification,
                    origin: "windows",
                    ...(windowsId && { windowsIds: [windowsId] }),
                    ...(appId && { appId }),
                });
                break;
            }
        }
    });

    return {
        // Quita notificaciones del centro de Windows (sincronización del descarte)
        remove(list) {
            if (!Array.isArray(list)) return;
            for (const id of list.slice(0, 100)) if (ID_PATTERN.test(id)) hub.send("notifications", `remove ${id}`);
        },
        currentIds: () => (ids ? [...ids] : null),
        isKnownApp: (id) => knownApps.has(id),
        icons: () => icons.all(),
        status: () => status,
        stop: off,
    };
}

module.exports = { startWindowsNotifications };
