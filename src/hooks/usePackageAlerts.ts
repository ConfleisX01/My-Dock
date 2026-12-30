import { useEffect } from "react";
import { DOOR_CAMERA_MS, NEAR_CAMERA_MS, cameraFor, cameraReady, refreshCamera } from "@/lib/camera";
import { MAP_MS, mapFor, mapReady, noteSession, refreshSession } from "@/lib/delivery-map";
import { isDndActive } from "@/stores/dnd.store";
import { playNotificationSound } from "@/lib/sound";
import { plain } from "@/lib/email-text";
import { parsePackageChat, type ChatEvent } from "@/lib/package-chat";
import { describePackageEvent, ordersUrl, parsePackageEmail, splitPackageMessage } from "@/lib/package-email";
import { parsePackagePush } from "@/lib/package-push";
import { planPackages, snoozeUntil, stateKey, type PackageAction, type PackageAlert, type TrackedPackage } from "@/lib/packages";
import { formatTime } from "@/lib/subscriptions";
import { usePackagesStore } from "@/stores/packages.store";
import { useSettingsStore } from "@/stores/settings.store";
import type { DockNotification } from "@/types/notification";

// Los avisos de tus paquetes (src/lib/packages.ts): cada correo, WhatsApp o aviso de la app nuevo y,
// el día de la entrega, el «llega hoy». Mira cada minuto qué toca, lo muestra en la tarjeta del centro
// (src/alert/PackageCard.tsx) y atiende sus botones

const TICK_MS = 60_000;

/** «Mañana, 9:00 a. m.» */
const snoozeLabel = (hour: number) => `Mañana, ${formatTime(`${String(hour).padStart(2, "0")}:00`)}`;

/** Los paquetes con su tarjeta de «en tu puerta» en pantalla (o esperando su turno): se quita cuando dejan de estar en tu puerta */
const atDoor = new Set<string>();

/** Cuánto se queda en pantalla: con botones, un poco más para pulsarlos; con la cámara o el mapa, lo que tarda en verse quién llegó o por dónde viene */
function durationOf(card: Omit<PackageAlert, "at" | "durationMs">, durationMs: number) {
    if (card.map) return Math.max(durationMs, MAP_MS);
    if (card.camera === "door") return Math.max(durationMs, DOOR_CAMERA_MS);
    if (card.camera === "near") return Math.max(durationMs, NEAR_CAMERA_MS);
    return card.interactive ? durationMs + 4000 : durationMs;
}

/**
 * Muestra la tarjeta de un paquete en el centro de la pantalla. false si no se puede (fuera de la
 * app de escritorio). `test`: la de la prueba de Configuración (lo dice la tarjeta y sus botones
 * no cambian nada). La de «ya está cerca» o «en tu puerta» lleva la cámara de la entrada si está
 * activada y tiene sus datos (`camera`: con la cámara aunque esté apagada, para probarla); la de «ya
 * está cerca» de Mercado Libre, el mapa del repartidor si hay sesión (`map`: igual, para probarlo).
 * La de «en tu puerta» se queda hasta que la cierras o el paquete deja de estar en tu puerta.
 */
export function showPackageAlert(card: Omit<PackageAlert, "at" | "durationMs">, test = false, opts: { camera?: boolean; map?: boolean } = {}): boolean {
    const api = window.dockApi?.alert;
    if (!api) return false;
    const { durationMs, hour, camera: cameraOn, map: mapOn } = usePackagesStore.getState().settings;
    const camera = (opts.camera ?? cameraOn) && cameraReady() ? cameraFor(card.variant, card.pkg.door) : undefined;
    // La página de su compra, si el paquete ya la tiene, o los últimos 4 de su número (de su correo):
    // con eso el mapa encuentra su item en tu lista
    const pkg = test ? undefined : usePackagesStore.getState().packages.find((p) => p.id === card.pkg.id);
    const map = (opts.map ?? mapOn) && mapReady() ? mapFor(card, test, pkg?.url ?? null, pkg?.orders?.at(-1) ?? null) : undefined;
    // En tu puerta: sin tiempo, y no se guarda en el dock al cerrarla
    const sticky = card.variant === "near" && card.pkg.door === true;
    if (sticky && !test) atDoor.add(card.pkg.id);
    // Con la cámara, el mapa o en tu puerta, con su botón de cerrar
    const withCamera = { ...card, camera, map, interactive: card.interactive || !!camera || !!map || sticky, ...(sticky ? { sticky, tuck: false } : null) };
    const alert: PackageAlert = {
        ...withCamera,
        at: Date.now(),
        durationMs: durationOf(withCamera, durationMs),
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
    const event = parsePackageEmail({ subject: title, text: email.text, domain: email.domain, at: email.at, key: email.key, order: email.order });
    if (!event) return email.text;
    usePackagesStore.getState().apply(event);
    return describePackageEvent(event);
}

// Las tarjetas que acaban de salir por un mensaje: otro que llega enseguida y no cambia lo que dicen
// (el mismo WhatsApp por el teléfono y por WhatsApp para Windows, o el WhatsApp y el aviso de la app
// de lo mismo) no vuelve a avisar en la isla
const CARD_MEMORY_MS = 3 * 60_000;
const recentCards = new Map<string, { at: number; news: string }>();
/** Lo que cuenta la tarjeta de un paquete: el estado y lo que dice de él (la hora, la clave, quién lo recibió…) */
const cardNews = (p: TrackedPackage) => JSON.stringify([stateKey(p), p.window, p.minutes, p.deliveryKey ?? null, p.receivedBy, p.reason]);
// Un código para recibirlo que no se entendió (la tarjeta muestra la clave si la encuentra): ese mensaje se ve también, tal cual
const DELIVERY_CODE = /\b(codigo|clave|pin|nip)\b\D{0,40}\d{4,8}\b/;

/**
 * Un mensaje de un envío (un WhatsApp o un aviso de la app de la tienda): cambia el estado de su
 * paquete, si se sabe cuál, o crea el de un envío nuevo. true si su tarjeta es el aviso (sale por
 * este cambio, o acaba de salir por otro mensaje de lo mismo): entonces la notificación va al
 * historial sin la isla.
 */
function noteShippingMessage(n: DockNotification, event: ChatEvent | null): boolean {
    if (!event) return false;
    const now = Date.now();
    for (const [id, seen] of recentCards) if (now - seen.at > CARD_MEMORY_MS) recentCards.delete(id);
    const id = usePackagesStore.getState().applyChat(event);
    if (!id) return false;
    const { packages, settings } = usePackagesStore.getState();
    const pkg = packages.find((p) => p.id === id);
    if (!pkg || (!event.deliveryKey && DELIVERY_CODE.test(plain(n.message)))) return false;
    // Lo mismo que dijo la tarjeta que acaba de salir: esa es el aviso
    const news = cardNews(pkg);
    if (recentCards.get(id)?.news === news) return true;
    const card = settings.enabled && !!window.dockApi?.alert && pkg.announced !== stateKey(pkg) && !(pkg.status === "ordered" && !settings.onOrder);
    if (!card) return false;
    recentCards.set(id, { at: now, news });
    return true;
}

/** Una notificación de WhatsApp de Mercado Libre, Amazon o una paquetería (src/lib/package-chat.ts). true si su tarjeta es el aviso */
export function notePackageChat(n: DockNotification): boolean {
    if (!usePackagesStore.getState().settings.whatsapp) return false;
    return noteShippingMessage(n, parsePackageChat(n));
}

/** Un aviso de la app de Mercado Libre del teléfono (src/lib/package-push.ts). true si su tarjeta es el aviso */
export function notePackagePush(n: DockNotification): boolean {
    if (!usePackagesStore.getState().settings.push) return false;
    return noteShippingMessage(n, parsePackagePush(n));
}

/**
 * Un WhatsApp o un aviso de la app que llegó tarde (los pendientes viejos de la nube, que no son una
 * llegada): solo cambia su paquete; la tarjeta no sale (es de hace más de 12 horas).
 */
export function noteLatePackage(n: DockNotification) {
    const { settings, applyChat } = usePackagesStore.getState();
    const event = (settings.whatsapp ? parsePackageChat(n) : null) ?? (settings.push ? parsePackagePush(n) : null);
    if (event) applyChat(event);
}

/** «Ver detalles»: la página de su compra (si ya la tiene, de tu lista de Mercado Libre) o tus compras en la tienda */
export function openPackageOrders(id: string) {
    const pkg = usePackagesStore.getState().packages.find((p) => p.id === id);
    const url = pkg ? (pkg.url ?? ordersUrl(pkg.store, pkg.domain)) : null;
    if (url) void window.dockApi?.openLink?.(url);
}

export function usePackageAlerts() {
    const packages = usePackagesStore((s) => s.packages);
    const settings = usePackagesStore((s) => s.settings);

    // Si la cámara de la entrada tiene sus datos y si hay sesión de Mercado Libre: las tarjetas lo preguntan sin esperar
    useEffect(() => {
        void refreshCamera();
        void refreshSession();
        return window.dockApi?.mercadolibre?.onSession(noteSession);
    }, []);

    // La de «en tu puerta» se va sola cuando el paquete deja de estar en tu puerta (lo entregaron, no
    // se pudo entregar…): antes de que salga la tarjeta de lo que pasó
    useEffect(() => {
        for (const id of atDoor) {
            const p = packages.find((pkg) => pkg.id === id);
            if (p && p.status === "out" && p.door === true) continue;
            atDoor.delete(id);
            void window.dockApi?.alert?.retire(id).catch(() => undefined);
        }
    }, [packages]);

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
            if (action.action === "dismiss") atDoor.delete(id);
            else if (action.action === "details") openPackageOrders(id);
            else if (action.action === "snooze") usePackagesStore.getState().snooze(id, snoozeUntil(usePackagesStore.getState().settings.hour));
        });
        return () => unsubscribe?.();
    }, []);
}
