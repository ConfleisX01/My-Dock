import { useEffect } from "react";
import { APP_INBOX_SOURCE, parseAppMessage, streamUrl, type NtfyMessage } from "@/lib/app-inbox";
import { useAppInboxStore } from "@/stores/app-inbox.store";
import { useNotificationStore } from "@/stores/notification.store";

// Reintentos tras un corte (sin red, la PC despertando…): 5 s, 10 s, 20 s… hasta 5 min
const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
// Al reconectar llegan otra vez los mensajes guardados: solo se avisa de los recientes
const ANNOUNCE_WITHIN_MS = 24 * 60 * 60_000;

function announce(name: string, note: string, receivedAt: number) {
    const notification = {
        id: `app-inbox-${receivedAt}-${name}`,
        variant: "info" as const,
        title: name,
        source: APP_INBOX_SOURCE,
        message: note || "Nueva app por probar, enviada desde el teléfono",
        receivedAt: Date.now(),
        origin: "network" as const,
    };
    const notifications = useNotificationStore.getState();
    notifications.recordApp(notification); // para que aparezca en las reglas por app
    // La isla, el sonido y la prioridad los pone useIncomingNotifications, como a cualquier aviso
    notifications.addNotification(notification);
}

function receive(data: string) {
    let msg: NtfyMessage;
    try {
        msg = JSON.parse(data) as NtfyMessage;
    } catch {
        return;
    }
    if (msg.event !== "message" || !msg.id) return;
    const store = useAppInboxStore.getState();
    store.setLastMessageId(msg.id);

    const app = parseAppMessage(msg.title, msg.message, msg.click);
    if (!app) return;
    const receivedAt = (msg.time || Date.now() / 1000) * 1000;
    const added = store.add(app, { from: "phone", messageId: msg.id, receivedAt });
    if (added && Date.now() - receivedAt < ANNOUNCE_WITHIN_MS) announce(app.name, app.note, receivedAt);
}

/**
 * Escucha el canal de ntfy de «Apps por probar» mientras haya canal y esté activado. Se reconecta
 * sola pidiendo los mensajes desde el último recibido, así no se pierden ni se repiten.
 */
export function useAppInbox() {
    const enabled = useAppInboxStore((s) => s.enabled);
    const server = useAppInboxStore((s) => s.server);
    const topic = useAppInboxStore((s) => s.topic);

    useEffect(() => {
        const { setConnection } = useAppInboxStore.getState();
        if (!enabled || !topic || typeof EventSource === "undefined") {
            setConnection("off");
            return;
        }

        let source: EventSource | null = null;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let delay = RETRY_MIN_MS;
        let stopped = false;

        const connect = () => {
            setConnection("connecting");
            // La URL lleva el último id: el reintento automático de EventSource repetiría la original
            source = new EventSource(streamUrl(server, topic, useAppInboxStore.getState().lastMessageId));
            source.onopen = () => {
                delay = RETRY_MIN_MS;
                setConnection("connected");
            };
            source.onmessage = (e) => receive(e.data as string);
            source.onerror = () => {
                source?.close();
                if (stopped) return;
                setConnection("error");
                retry = setTimeout(connect, delay);
                delay = Math.min(delay * 2, RETRY_MAX_MS);
            };
        };

        // Al volver la red no hay que esperar al siguiente reintento
        const onOnline = () => {
            if (useAppInboxStore.getState().connection !== "error") return;
            clearTimeout(retry);
            delay = RETRY_MIN_MS;
            connect();
        };

        connect();
        window.addEventListener("online", onOnline);
        return () => {
            stopped = true;
            clearTimeout(retry);
            source?.close();
            window.removeEventListener("online", onOnline);
            setConnection("off");
        };
    }, [enabled, server, topic]);
}
