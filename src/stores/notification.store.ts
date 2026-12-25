import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import { appKey, type DockNotification } from "@/types/notification";
import { useSettingsStore } from "@/stores/settings.store";

const MAX_NOTIFICATIONS = 50;
const MAX_APPS = 60;

const sameContent = (a: DockNotification, b: DockNotification) =>
    a.source === b.source && a.title === b.title && a.message === b.message;

export interface KnownApp {
    name: string;
    appId?: string;
    lastSeen: number;
    total: number;
}

// Con la sincronización activa, lo que se descarta en el dock también se quita del centro de Windows
function removeFromWindows(items: DockNotification[]) {
    if (!useSettingsStore.getState().notifications.syncWithWindows) return;
    const ids = items.flatMap((n) => n.windowsIds ?? []);
    if (ids.length) window.dockApi?.removeWindowsNotifications(ids);
}

interface NotificationState {
    notifications: DockNotification[];
    apps: Record<string, KnownApp>; // apps que han enviado algo: base de las reglas por app
    addNotification: (notification: DockNotification) => void;
    recordApp: (notification: DockNotification) => void;
    forgetApp: (key: string) => void;
    dismissNotification: (id: string) => void;
    clearNotifications: () => void;
    // Sincronización desde Windows
    removeWindowsId: (windowsId: string) => void;
    keepWindowsIds: (ids: string[]) => void;
}

export const useNotificationStore = create<NotificationState>()(
    persist(
        (set, get) => ({
            notifications: [],
            apps: {},

            // Una notificación con el mismo contenido sube al inicio con el contador incrementado
            addNotification: (notification) =>
                set((s) => {
                    const existing = s.notifications.find((n) => sameContent(n, notification));

                    if (existing) {
                        const merged: DockNotification = {
                            ...existing,
                            count: (existing.count ?? 1) + 1,
                            receivedAt: notification.receivedAt,
                            sentAt: notification.sentAt,
                            windowsIds: [...(existing.windowsIds ?? []), ...(notification.windowsIds ?? [])],
                        };
                        return {
                            notifications: [merged, ...s.notifications.filter((n) => n.id !== existing.id)],
                        };
                    }

                    return {
                        notifications: [{ ...notification, count: 1 }, ...s.notifications].slice(0, MAX_NOTIFICATIONS),
                    };
                }),

            recordApp: (n) =>
                set((s) => {
                    const key = appKey(n);
                    const prev = s.apps[key];
                    const apps = {
                        ...s.apps,
                        [key]: {
                            name: n.source || prev?.name || key,
                            appId: n.appId,
                            lastSeen: n.receivedAt,
                            total: (prev?.total ?? 0) + 1,
                        },
                    };
                    // Límite: se olvidan las que hace más tiempo que no envían nada
                    const keys = Object.keys(apps);
                    if (keys.length > MAX_APPS) {
                        keys.sort((a, b) => apps[a].lastSeen - apps[b].lastSeen)
                            .slice(0, keys.length - MAX_APPS)
                            .forEach((k) => delete apps[k]);
                    }
                    return { apps };
                }),

            forgetApp: (key) =>
                set((s) => {
                    const apps = { ...s.apps };
                    delete apps[key];
                    return { apps };
                }),

            dismissNotification: (id) => {
                const target = get().notifications.find((n) => n.id === id);
                if (!target) return;
                removeFromWindows([target]);
                set((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) }));
            },

            clearNotifications: () => {
                removeFromWindows(get().notifications);
                set({ notifications: [] });
            },

            // Desapareció de Windows (descartada allí, en el teléfono o retirada por la propia app)
            removeWindowsId: (windowsId) =>
                set((s) => ({
                    notifications: s.notifications.flatMap((n) => {
                        if (!n.windowsIds?.includes(windowsId)) return [n];
                        const windowsIds = n.windowsIds.filter((id) => id !== windowsId);
                        if (windowsIds.length === 0) return [];
                        return [{ ...n, windowsIds, count: Math.max(1, (n.count ?? 1) - 1) }];
                    }),
                })),

            // Al arrancar: se quitan las de Windows que ya no existen (descartadas con el dock cerrado)
            keepWindowsIds: (ids) =>
                set((s) => {
                    const present = new Set(ids);
                    return {
                        notifications: s.notifications.flatMap((n) => {
                            if (n.origin !== "windows" || !n.windowsIds?.length) return [n];
                            const windowsIds = n.windowsIds.filter((id) => present.has(id));
                            if (windowsIds.length === 0) return [];
                            return [{ ...n, windowsIds, count: Math.min(n.count ?? 1, windowsIds.length) }];
                        }),
                    };
                }),
        }),
        {
            name: "my-dock:notifications",
            storage: dockStorage,
            partialize: (s) => ({ notifications: s.notifications, apps: s.apps }),
            // Lo guardado puede venir de versiones anteriores (p. ej. sin receivedAt): se repara al cargar
            // para que un dato viejo nunca tumbe la interfaz
            merge: (persisted, current) => {
                const p = (persisted ?? {}) as Partial<Pick<NotificationState, "notifications" | "apps">>;
                const finite = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

                const notifications = (Array.isArray(p.notifications) ? p.notifications : [])
                    .filter((n) => n && typeof n.id === "string" && typeof n.title === "string")
                    .map((n) => ({ ...n, message: n.message ?? "", receivedAt: finite(n.receivedAt, 0) }));

                const apps = Object.fromEntries(
                    Object.entries(p.apps && typeof p.apps === "object" ? p.apps : {}).map(([key, a]) => [
                        key,
                        { ...a, name: a?.name || key, lastSeen: finite(a?.lastSeen, 0), total: finite(a?.total, 1) },
                    ])
                );

                return { ...current, notifications, apps };
            },
        }
    )
);
