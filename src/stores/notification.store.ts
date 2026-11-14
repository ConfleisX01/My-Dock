import { create } from "zustand";
import type { DockNotification } from "@/types/notification";

const MAX_NOTIFICATIONS = 50;

const sameContent = (a: DockNotification, b: DockNotification) =>
    a.source === b.source && a.title === b.title && a.message === b.message;

interface NotificationState {
    notifications: DockNotification[];
    addNotification: (notification: DockNotification) => void;
    dismissNotification: (id: string) => void;
    clearNotifications: () => void;
}

export const useNotificationStore = create<NotificationState>((set) => ({
    notifications: [],

    // Una notificación con el mismo contenido sube al inicio con el contador incrementado
    addNotification: (notification) =>
        set((s) => {
            const existing = s.notifications.find((n) => sameContent(n, notification));

            if (existing) {
                const merged: DockNotification = { ...existing, count: (existing.count ?? 1) + 1 };
                return {
                    notifications: [merged, ...s.notifications.filter((n) => n.id !== existing.id)],
                };
            }

            return {
                notifications: [{ ...notification, count: 1 }, ...s.notifications].slice(0, MAX_NOTIFICATIONS),
            };
        }),

    dismissNotification: (id) =>
        set((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) })),

    clearNotifications: () => set({ notifications: [] }),
}));
