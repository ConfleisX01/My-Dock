import { useEffect } from "react";
import type { BankMovement } from "@/lib/bank-movements";
import { isDndActive } from "@/stores/dnd.store";
import { playNotificationSound } from "@/lib/sound";
import { formatTime, isoDate, matchCharge, plan, snoozed, type SubscriptionAlert } from "@/lib/subscriptions";
import { applyEmailEvent, describeEmailEvent, parseSubscriptionEmail, splitEmailMessage } from "@/lib/subscription-email";
import { useSettingsStore } from "@/stores/settings.store";
import { useSubscriptionsStore } from "@/stores/subscriptions.store";

// Los avisos de los cobros de las suscripciones (src/lib/subscriptions.ts): mira cada minuto qué
// toca, lo muestra en la tarjeta del centro (src/alert/SubscriptionCard.tsx) y atiende sus botones

const TICK_MS = 60_000;

/** «Mañana, 9:00 a. m.» */
const snoozeLabel = (hour: number) => `Mañana, ${formatTime(`${String(hour).padStart(2, "0")}:00`)}`;

/**
 * Muestra la tarjeta de una suscripción en el centro de la pantalla. false si no se puede (fuera
 * de la app de escritorio). `test`: la de la prueba de Configuración, que lo dice en la tarjeta
 * (y sus botones no cambian nada).
 */
export function showSubscriptionAlert(card: Omit<SubscriptionAlert, "at" | "durationMs">, test = false): boolean {
    const api = window.dockApi?.alert;
    if (!api) return false;
    const { durationMs, hour } = useSubscriptionsStore.getState().settings;
    // Con botones, un poco más de tiempo para pulsarlos
    const alert: SubscriptionAlert = {
        ...card,
        at: Date.now(),
        durationMs: card.interactive ? durationMs + 4000 : durationMs,
        snoozeLabel: snoozeLabel(hour),
        test,
    };
    api.show(alert).catch((err) => console.error("[suscripciones]", err));
    return true;
}

/** Un cobro del banco: si es de una suscripción, su fecha pasa al siguiente ciclo (y se apunta si cambió el precio) */
export function noteSubscriptionCharge(movement: BankMovement) {
    if (movement.amount === null || !movement.counterpart || (movement.kind !== "charge" && movement.kind !== "purchase")) return;
    const { subscriptions, replace } = useSubscriptionsStore.getState();
    const matched = matchCharge(subscriptions, movement.counterpart, movement.amount, movement.currency, new Date(movement.receivedAt));
    if (matched) replace([matched]);
}

/**
 * Un correo de suscripción que mandó el Apps Script (src/lib/subscription-email.ts): cambia la
 * suscripción o la propone. Devuelve el texto para el historial (lo entendido, o el extracto).
 */
export function noteSubscriptionEmail(title: string, message: string): string {
    const email = splitEmailMessage(message);
    if (!email) return message;
    const event = parseSubscriptionEmail({ subject: title, text: email.text, domain: email.domain, sender: email.sender, date: email.date });
    if (!event) return email.text;
    const store = useSubscriptionsStore.getState();
    const { update, suggestion } = applyEmailEvent(store.subscriptions, event, isoDate(new Date()));
    if (update) store.replace([update]);
    if (suggestion) store.suggest(suggestion);
    return describeEmailEvent(event);
}

export function useSubscriptionReminders() {
    const subscriptions = useSubscriptionsStore((s) => s.subscriptions);
    const settings = useSubscriptionsStore((s) => s.settings);

    // Cada minuto (y al cambiar la lista o los ajustes)
    useEffect(() => {
        const check = () => {
            const store = useSubscriptionsStore.getState();
            const dnd = isDndActive();
            const result = plan(store.subscriptions, store.settings, new Date(), { dnd, summaryShown: store.summaryShown });
            store.replace(result.updates);
            if (result.summaryShown) store.setSummaryShown(result.summaryShown);
            if (result.show.length === 0 || !window.dockApi?.alert) return;

            const notifications = useSettingsStore.getState().notifications;
            if (!dnd && notifications.soundEnabled) void playNotificationSound(notifications);
            // Con No molestar no se pulsa nada: la del día sale sin botones
            for (const card of result.show) showSubscriptionAlert(card);
        };
        check();
        const timer = setInterval(check, TICK_MS);
        return () => clearInterval(timer);
    }, [subscriptions, settings]);

    // Los botones de las tarjetas
    useEffect(() => {
        const unsubscribe = window.dockApi?.alert?.onAction((action) => {
            if (action?.type !== "subscription" || action.action !== "snooze") return; // «Está bien»: ya quedó avisado
            const store = useSubscriptionsStore.getState();
            const sub = store.subscriptions.find((s) => s.id === action.id);
            if (sub) store.replace([snoozed(sub, store.settings.hour)]);
        });
        return () => unsubscribe?.();
    }, []);
}
