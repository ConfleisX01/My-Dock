import { useEffect } from "react";
import { isDndActive } from "@/stores/dnd.store";
import { playNotificationSound } from "@/lib/sound";
import { plain } from "@/lib/email-text";
import { parsePackageChat } from "@/lib/package-chat";
import { describePackageEvent, ordersUrl, parsePackageEmail, splitPackageMessage } from "@/lib/package-email";
import { planPackages, snoozeUntil, stateKey, type PackageAction, type PackageAlert } from "@/lib/packages";
import { formatTime } from "@/lib/subscriptions";
import { usePackagesStore } from "@/stores/packages.store";
import { useSettingsStore } from "@/stores/settings.store";
import type { DockNotification } from "@/types/notification";

// Los avisos de tus paquetes (src/lib/packages.ts): cada correo o WhatsApp nuevo y, el día de la
// entrega, el «llega hoy». Mira cada minuto qué toca, lo muestra en la tarjeta del centro
// (src/alert/PackageCard.tsx) y atiende sus botones

const TICK_MS = 60_000;

/** «Mañana, 9:00 a. m.» */
const snoozeLabel = (hour: number) => `Mañana, ${formatTime(`${String(hour).padStart(2, "0")}:00`)}`;

/**
 * Muestra la tarjeta de un paquete en el centro de la pantalla. false si no se puede (fuera de la
 * app de escritorio). `test`: la de la prueba de Configuración (lo dice la tarjeta y sus botones
 * no cambian nada).
 */
export function showPackageAlert(card: Omit<PackageAlert, "at" | "durationMs">, test = false): boolean {
    const api = window.dockApi?.alert;
    if (!api) return false;
    const { durationMs, hour } = usePackagesStore.getState().settings;
    const alert: PackageAlert = {
        ...card,
        at: Date.now(),
        // Con botones, un poco más de tiempo para pulsarlos
        durationMs: card.interactive ? durationMs + 4000 : durationMs,
        snoozeLabel: snoozeLabel(hour),
        test,
    };
    api.show(alert).catch((err) => console.error("[paquetes]", err));
    return true;
}

/**
 * Un correo de una compra que mandó el Apps Script (src/lib/package-email.ts): cambia su paquete o
 * crea uno (la tarjeta la decide el planificador). Devuelve el texto para el historial.
 */
export function notePackageEmail(title: string, message: string): string {
    const email = splitPackageMessage(message);
    if (!email) return message;
    const event = parsePackageEmail({ subject: title, text: email.text, domain: email.domain, at: email.at, key: email.key });
    if (!event) return email.text;
    usePackagesStore.getState().apply(event);
    return describePackageEvent(event);
}

// Los WhatsApp cuya tarjeta ya salió: el mismo mensaje por el teléfono y por WhatsApp para Windows
// no vuelve a avisar (si el paquete sigue como lo dejó)
const CHAT_MEMORY_MS = 3 * 60_000;
const recentChats = new Map<string, { at: number; id: string; state: string }>();
// Un código para recibirlo que no se entendió (la tarjeta muestra la clave si la encuentra): ese mensaje se ve también, tal cual
const DELIVERY_CODE = /\b(codigo|clave|pin|nip)\b\D{0,40}\d{4,8}\b/;

/**
 * Una notificación de WhatsApp de Mercado Libre, Amazon o una paquetería (src/lib/package-chat.ts):
 * cambia el estado de su paquete, si se sabe cuál. true si su tarjeta es el aviso (sale por este
 * cambio, o ya salió por este mismo mensaje): entonces la notificación va al historial sin la isla.
 */
export function notePackageChat(n: DockNotification): boolean {
    const { settings } = usePackagesStore.getState();
    if (!settings.whatsapp) return false;
    const event = parsePackageChat(n);
    if (!event) return false;
    const now = Date.now();
    for (const [key, seen] of recentChats) if (now - seen.at > CHAT_MEMORY_MS) recentChats.delete(key);
    // Por el chat ya limpio: el teléfono dice «Mercado Libre (2 mensajes)» y Windows, «Mercado Libre»
    const key = `${event.chat}\n${n.message.trim()}`;
    // Ya se aplicó y salió su tarjeta (llegó por el teléfono y por Windows)
    const seen = recentChats.get(key);
    const before = seen && usePackagesStore.getState().packages.find((p) => p.id === seen.id);
    if (before && stateKey(before) === seen.state) return true;

    const id = usePackagesStore.getState().applyChat(event);
    if (!id) return false;
    const pkg = usePackagesStore.getState().packages.find((p) => p.id === id);
    const card = !!pkg && settings.enabled && !!window.dockApi?.alert && pkg.announced !== stateKey(pkg) && !(pkg.status === "ordered" && !settings.onOrder);
    if (!pkg || !card || (!event.deliveryKey && DELIVERY_CODE.test(plain(n.message)))) return false;
    recentChats.set(key, { at: now, id, state: stateKey(pkg) });
    return true;
}

/** «Ver detalles»: tus compras en la página de la tienda */
export function openPackageOrders(id: string) {
    const pkg = usePackagesStore.getState().packages.find((p) => p.id === id);
    const url = pkg ? ordersUrl(pkg.store, pkg.domain) : null;
    if (url) void window.dockApi?.openLink?.(url);
}

export function usePackageAlerts() {
    const packages = usePackagesStore((s) => s.packages);
    const settings = usePackagesStore((s) => s.settings);

    // Cada minuto (y al llegar un correo o cambiar los ajustes)
    useEffect(() => {
        const check = () => {
            const store = usePackagesStore.getState();
            const dnd = isDndActive();
            const result = planPackages(store.packages, store.settings, new Date(), { dnd });
            store.replace(result.updates);
            store.drop(result.remove);
            if (result.show.length === 0 || !window.dockApi?.alert) return;

            const notifications = useSettingsStore.getState().notifications;
            if (!dnd && notifications.soundEnabled) void playNotificationSound(notifications);
            for (const card of result.show) showPackageAlert(card);
        };
        check();
        const timer = setInterval(check, TICK_MS);
        return () => clearInterval(timer);
    }, [packages, settings]);

    // Los botones de las tarjetas
    useEffect(() => {
        const unsubscribe = window.dockApi?.alert?.onAction((action) => {
            if (action?.type !== "package") return;
            const { id } = action as PackageAction;
            // Las de la prueba no son paquetes de verdad
            if (id.startsWith("test-")) return;
            if (action.action === "details") openPackageOrders(id);
            else if (action.action === "snooze") usePackagesStore.getState().snooze(id, snoozeUntil(usePackagesStore.getState().settings.hour));
        });
        return () => unsubscribe?.();
    }, []);
}
