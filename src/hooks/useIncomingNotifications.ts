import { useEffect } from "react";
import { showBankAlert } from "@/lib/bank-alert";
import { parseBankMovement } from "@/lib/bank-movements";
import { useNotificationStore } from "@/stores/notification.store";
import { recordSuppressed } from "@/lib/dnd";
import { REMINDER_SOURCE } from "@/lib/reminders";
import { playNotificationSound } from "@/lib/sound";
import { isDndActive } from "@/stores/dnd.store";
import { useSettingsStore } from "@/stores/settings.store";
import { TOAST_ID, useToastStore } from "@/stores/toast.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import { appKey, type DockNotification } from "@/types/notification";
import { noteSubscriptionCharge } from "@/hooks/useSubscriptionReminders";
import { noteExpense } from "@/hooks/useExpenses";
import { notePackageChat, notePackagePush } from "@/hooks/usePackageAlerts";
import { PACKAGE_SOURCE } from "@/lib/package-email";
import { EMAIL_SOURCE } from "@/lib/subscription-email";
import { AI_SOURCE } from "@/lib/ai-notifications";

/**
 * Detecta notificaciones nuevas en el store de notificaciones y las anuncia:
 * reproduce el sonido configurado y abre la píldora momentánea del aviso.
 *
 * Una notificación repetida (mismo contenido) sube al inicio con un count mayor,
 * así que también se anuncia. Descartar o borrar no cuenta como llegada.
 *
 * Si estás usando una píldora (puntero encima o escribiendo), el aviso suena pero espera a que
 * esa píldora se cierre en lugar de cerrarla; los de prioridad sí interrumpen.
 *
 * Un movimiento del banco (una compra, una transferencia…) no va a la isla: sale una tarjeta en
 * el centro de la pantalla, encima de todo, también de un juego (src/lib/bank-movements.ts), y se
 * apunta en tus gastos (src/lib/expenses.ts).
 * Igual un WhatsApp de Mercado Libre, Amazon o una paquetería, o un aviso de la app de Mercado
 * Libre, que cambia un paquete: sale la tarjeta del paquete (src/lib/package-chat.ts y
 * src/lib/package-push.ts).
 */
export function useIncomingNotifications() {
    useEffect(() => {
        // Solo se anuncia lo que llega después de lo último anunciado: la sincronización con Windows
        // y el historial guardado también modifican la lista, pero no son llegadas
        let lastAnnounced = useNotificationStore.getState().notifications[0]?.receivedAt ?? 0;
        // Las que ya contaron con esa misma hora: los pendientes de la nube llegan en un solo bucle y
        // pueden compartir el milisegundo (con «>» solo contaba la primera)
        const arrivalKey = (n: DockNotification) => `${n.id}:${n.count ?? 1}`;
        let sameMs = new Set<string>(useNotificationStore.getState().notifications.slice(0, 1).map(arrivalKey));
        let pending: { notification: DockNotification; sticky: boolean } | null = null;

        const present = (notification: DockNotification, sticky: boolean) => {
            useToastStore.getState().show(notification, { sticky });
            useWidgetsStore.getState().open(TOAST_ID);
        };

        const unsubscribeNotifications = useNotificationStore.subscribe((state) => {
            const head = state.notifications[0];
            // Escrito en positivo: una hora ausente o inválida (NaN) nunca cuenta como llegada nueva
            if (!head || !(head.receivedAt >= lastAnnounced)) return;
            if (head.receivedAt > lastAnnounced) sameMs = new Set();
            else if (sameMs.has(arrivalKey(head))) return;
            sameMs.add(arrivalKey(head));
            lastAnnounced = head.receivedAt;
            // Los de la IA local ya salieron en su tarjeta (o se callaron por sus filtros): solo al historial
            if (head.source === AI_SOURCE && head.origin === "local") return;

            // Un cobro de una suscripción la pasa a su siguiente fecha, y todo movimiento va a tus gastos
            // (aunque el banco esté en silencio)
            const parsed = parseBankMovement(head);
            if (parsed) noteSubscriptionCharge(parsed);
            const budget = parsed ? noteExpense(parsed, head) : undefined;
            // Un WhatsApp de la tienda o la paquetería, o un aviso de la app de la tienda, cambia su paquete
            // (aunque esa app esté en silencio)
            const packageCard = notePackageChat(head) || notePackagePush(head);

            const settings = useSettingsStore.getState().notifications;
            // Los recordatorios son tuyos: prioritarios por defecto (salvo que les pongas otra regla)
            // Los correos de las suscripciones y de las compras solo actualizan sus listas (de los paquetes avisa
            // su tarjeta): al historial, sin avisar (salvo otra regla)
            const fromEmail = head.source === EMAIL_SOURCE || head.source === PACKAGE_SOURCE;
            const level = settings.rules[appKey(head)] ?? (head.source === REMINDER_SOURCE && head.origin === "local" ? "priority" : fromEmail ? "quiet" : "normal");
            if (level === "quiet" || level === "ignore") return; // al historial, sin avisar
            // … y si sale la tarjeta del paquete, esa es el aviso (como la del banco)
            if (packageCard) return;

            // Movimiento del banco: la tarjeta del centro, también con No molestar si así se eligió
            // (el modo juego lo activa al jugar, que es cuando más se escapan)
            const movement = settings.bankCard && window.dockApi?.alert ? parsed : null;
            if (movement) {
                const dnd = isDndActive();
                if (dnd && !settings.bankCardInDnd) {
                    recordSuppressed(head.id);
                    return;
                }
                if (!dnd && settings.soundEnabled) void playNotificationSound(settings);
                showBankAlert(movement, false, budget);
                return;
            }

            // No molestar: al historial sin sonido ni isla (se cuenta para el resumen al terminar),
            // salvo las apps de prioridad si así se eligió
            if (isDndActive() && !(level === "priority" && settings.dndAllowPriority)) {
                recordSuppressed(head.id);
                return;
            }

            if (settings.soundEnabled) void playNotificationSound(settings);
            // La prioridad se muestra aunque los avisos emergentes estén desactivados
            if (!settings.toastEnabled && level !== "priority") return;

            const sticky = level === "priority";
            const { activeId, engagedId } = useWidgetsStore.getState();
            const busy = activeId !== null && activeId !== TOAST_ID && engagedId === activeId;
            if (busy && !sticky) {
                pending = { notification: head, sticky }; // el último que llegue es el que se muestra
                return;
            }

            pending = null;
            present(head, sticky);
        });

        // Cuando la píldora del aviso se cierra (timeout, clic u otra píldora), se olvida el aviso
        const unsubscribeWidgets = useWidgetsStore.subscribe((state, prev) => {
            if (prev.activeId === TOAST_ID && state.activeId !== TOAST_ID) useToastStore.getState().hide();

            // La píldora que se estaba usando se cerró: ahora sí se muestra el aviso que esperaba
            if (pending && prev.activeId !== null && state.activeId === null) {
                const { notification, sticky } = pending;
                pending = null;
                // Solo si sigue en el historial (no se descartó mientras tanto, p. ej. desde Windows)
                // (se toma la versión actual: pudo agruparse con repeticiones y tener otro contador)
                const current = useNotificationStore.getState().notifications.find((n) => n.id === notification.id);
                if (current) present(current, sticky);
            }
        });

        return () => {
            unsubscribeNotifications();
            unsubscribeWidgets();
        };
    }, []);
}
