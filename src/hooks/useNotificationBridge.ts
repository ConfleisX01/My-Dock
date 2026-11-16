import { useEffect } from "react";
import { useNotificationStore } from "@/stores/notification.store";
import { useNotificationMetaStore } from "@/stores/notification-meta.store";
import { useSettingsStore } from "@/stores/settings.store";
import { appKey, type DockNotification } from "@/types/notification";

const syncEnabled = () => useSettingsStore.getState().notifications.syncWithWindows;

// Aplica la regla de la app: "ignore" ni se guarda; el resto entra al historial
function receive(notification: DockNotification) {
    const store = useNotificationStore.getState();
    store.recordApp(notification); // aunque se ignore, para poder cambiar su regla después

    const level = useSettingsStore.getState().notifications.rules[appKey(notification)] ?? "normal";
    if (level === "ignore") return;

    store.addNotification(notification);
}

/**
 * Conecta las notificaciones del proceso principal con los stores: llegadas, iconos de apps,
 * estado del lector de Windows y la sincronización del descarte con el centro de notificaciones.
 */
export function useNotificationBridge() {
    useEffect(() => {
        const api = window.dockApi;
        if (!api) return;

        const meta = useNotificationMetaStore.getState();
        const store = useNotificationStore.getState();

        api.getNotificationsInfo()
            .then((info) => {
                meta.setIcons(info.icons);
                meta.setStatus(info.status);
                if (info.windowsIds && syncEnabled()) store.keepWindowsIds(info.windowsIds);
            })
            .catch(() => {});

        const unsubscribers = [
            api.onNotification(receive),
            api.onNotificationRemoved((id) => syncEnabled() && store.removeWindowsId(id)),
            // El helper (re)arrancó: se olvidan las que se descartaron mientras no escuchaba
            api.onNotificationIds((ids) => syncEnabled() && store.keepWindowsIds(ids)),
            api.onAppIcon(({ appId, icon }) => meta.setIcon(appId, icon)),
            api.onNotificationsStatus(meta.setStatus),
        ];

        return () => unsubscribers.forEach((off) => off());
    }, []);
}
