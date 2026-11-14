import { useEffect } from "react";
import { useNotificationStore } from "@/stores/notification.store";
import { playNotificationSound } from "@/lib/sound";
import { useSettingsStore } from "@/stores/settings.store";
import { TOAST_ID, useToastStore } from "@/stores/toast.store";
import { useWidgetsStore } from "@/stores/widgets.store";

/**
 * Detecta notificaciones nuevas en el store de notificaciones y las anuncia:
 * reproduce el sonido configurado y abre la píldora momentánea del aviso.
 *
 * Una notificación repetida (mismo contenido) sube al inicio con un count mayor,
 * así que también se anuncia. Descartar o borrar no cuenta como llegada.
 */
export function useIncomingNotifications() {
    useEffect(() => {
        const unsubscribeNotifications = useNotificationStore.subscribe((state, prev) => {
            const head = state.notifications[0];
            if (!head || head === prev.notifications[0]) return;
            if (state.notifications.length < prev.notifications.length) return;

            const settings = useSettingsStore.getState().notifications;
            if (settings.soundEnabled) void playNotificationSound(settings);
            if (!settings.toastEnabled) return;

            useToastStore.getState().show(head);
            useWidgetsStore.getState().open(TOAST_ID);
        });

        // Cuando la píldora del aviso se cierra (timeout, clic u otra píldora), se olvida el aviso
        const unsubscribeWidgets = useWidgetsStore.subscribe((state, prev) => {
            if (prev.activeId === TOAST_ID && state.activeId !== TOAST_ID) useToastStore.getState().hide();
        });

        return () => {
            unsubscribeNotifications();
            unsubscribeWidgets();
        };
    }, []);
}
