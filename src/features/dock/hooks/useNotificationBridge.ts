import { useEffect } from "react";
import { useDockStore } from "../store/dock.store";

const AUTO_COLLAPSE_MS = 5000;
const AFTER_HOVER_MS = 2000;

/**
 * Escucha notificaciones del main process. Al llegar una:
 *  - la guarda en el store,
 *  - expande el dock y abre el panel,
 *  - lo colapsa solo a los 5 s, salvo que el mouse esté encima
 *    (en ese caso espera 2 s después de que el mouse salga).
 */
export function useNotificationBridge() {
    useEffect(() => {
        let timer: number | undefined;
        let autoPending = false;

        const clear = () => {
            if (timer !== undefined) window.clearTimeout(timer);
            timer = undefined;
        };

        const schedule = (ms: number) => {
            clear();
            timer = window.setTimeout(() => {
                const { hovering, collapse } = useDockStore.getState();
                if (hovering) return; // se reprograma cuando el mouse salga
                autoPending = false;
                collapse();
            }, ms);
        };

        const unsubscribeIpc = window.dockApi?.onNotification((notification) => {
            const { addNotification, openPanel } = useDockStore.getState();
            addNotification(notification);
            openPanel();
            autoPending = true;
            schedule(AUTO_COLLAPSE_MS);
        });

        // Cuando el mouse sale del dock y había un auto-colapso pendiente
        const unsubscribeStore = useDockStore.subscribe((state, prev) => {
            if (prev.hovering && !state.hovering && autoPending) schedule(AFTER_HOVER_MS);
            if (!state.expanded) {
                autoPending = false;
                clear();
            }
        });

        return () => {
            clear();
            unsubscribeIpc?.();
            unsubscribeStore();
        };
    }, []);
}