import { useNotificationStore } from "@/stores/notification.store";
import type { DockNotification } from "@/types/notification";

/** Abre la app de origen (si Windows la identificó) y da la notificación por atendida. */
export function openNotificationApp(notification: DockNotification) {
    if (notification.appId) window.dockApi?.openApp(notification.appId);
    useNotificationStore.getState().dismissNotification(notification.id);
}
