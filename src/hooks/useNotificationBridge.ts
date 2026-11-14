import { useEffect } from "react";
import { useNotificationStore } from "@/stores/notification.store";

/** Escucha las notificaciones del proceso principal y las guarda en el store. */
export function useNotificationBridge() {
    useEffect(() => {
        return window.dockApi?.onNotification((notification) => {
            useNotificationStore.getState().addNotification(notification);
        });
    }, []);
}
