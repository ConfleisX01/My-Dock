import { useNotificationStore } from "@/stores/notification.store";
import type { DockNotification } from "@/types/notification";

/** ¿Tiene algo que abrir? La app de origen (si Windows la identificó) o lo recibido del teléfono */
export const canOpenNotification = (n: DockNotification) => Boolean(n.appId || n.share);

/** Texto para el botón o la ayuda de "abrir" */
export function openNotificationLabel(n: DockNotification) {
    if (n.share) {
        if (!n.share.id) return "Clic para abrir la carpeta";
        if (n.share.reveal) return "Clic para verlo en su carpeta";
        return n.share.image === false ? "Clic para abrir el archivo" : "Clic para ver la imagen";
    }
    return `Clic para abrir ${n.source ?? "la app"}`;
}

/** Abre la app de origen (o lo que llegó del teléfono) y da la notificación por atendida. */
export function openNotificationApp(notification: DockNotification) {
    if (notification.share) window.dockApi?.share?.open(notification.share.id, notification.share.reveal ?? false);
    else if (notification.appId) window.dockApi?.openApp(notification.appId);
    useNotificationStore.getState().dismissNotification(notification.id);
}
