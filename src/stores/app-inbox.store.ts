import { create } from "zustand";
import { persist } from "zustand/middleware";
import { DEFAULT_NTFY_SERVER, type ParsedApp } from "@/lib/app-inbox";
import { dockStorage } from "@/lib/storage";

export type AppStatus = "pending" | "installed" | "dismissed";
/** off: sin canal o desactivado · connecting · connected · error (se reintenta solo) */
export type InboxConnection = "off" | "connecting" | "connected" | "error";

export interface InboxApp extends ParsedApp {
    id: string;
    status: AppStatus;
    receivedAt: number;
    from: "phone" | "dock";
    messageId?: string; // id del mensaje de ntfy, para no repetirlo
}

interface AppInboxState {
    apps: InboxApp[];
    enabled: boolean;
    server: string;
    topic: string | null;
    lastMessageId: string | null; // el último mensaje recibido: al reconectar se pide desde ahí
    connection: InboxConnection; // no se guarda
    /** Añade una app; false si ese mensaje ya había llegado */
    add: (app: ParsedApp, options?: { from?: InboxApp["from"]; messageId?: string; receivedAt?: number }) => boolean;
    setStatus: (id: string, status: AppStatus) => void;
    remove: (id: string) => void;
    clearDone: () => void;
    setEnabled: (enabled: boolean) => void;
    /** Canal y servidor nuevos: se empieza a leer desde cero */
    setChannel: (server: string, topic: string | null) => void;
    setLastMessageId: (id: string) => void;
    setConnection: (connection: InboxConnection) => void;
}

const MAX_APPS = 300;

export const useAppInboxStore = create<AppInboxState>()(
    persist(
        (set, get) => ({
            apps: [],
            enabled: true,
            server: DEFAULT_NTFY_SERVER,
            topic: null,
            lastMessageId: null,
            connection: "off",
            add: (app, { from = "dock", messageId, receivedAt = Date.now() } = {}) => {
                if (messageId && get().apps.some((a) => a.messageId === messageId)) return false;
                const item: InboxApp = { ...app, id: crypto.randomUUID(), status: "pending", receivedAt, from, messageId };
                set((s) => ({ apps: [item, ...s.apps].slice(0, MAX_APPS) }));
                return true;
            },
            setStatus: (id, status) => set((s) => ({ apps: s.apps.map((a) => (a.id === id ? { ...a, status } : a)) })),
            remove: (id) => set((s) => ({ apps: s.apps.filter((a) => a.id !== id) })),
            clearDone: () => set((s) => ({ apps: s.apps.filter((a) => a.status === "pending") })),
            setEnabled: (enabled) => set({ enabled }),
            setChannel: (server, topic) => set({ server, topic, lastMessageId: null }),
            setLastMessageId: (lastMessageId) => set({ lastMessageId }),
            setConnection: (connection) => set({ connection }),
        }),
        {
            name: "my-dock:app-inbox",
            storage: dockStorage,
            partialize: ({ apps, enabled, server, topic, lastMessageId }) => ({ apps, enabled, server, topic, lastMessageId }),
        }
    )
);
