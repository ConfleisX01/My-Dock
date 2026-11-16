import { create } from "zustand";
import type { NotificationsStatus } from "@/types/notification";

// Datos que el proceso principal envía en cada arranque: no hace falta persistirlos aquí
interface NotificationMetaState {
    icons: Record<string, string>; // appId -> data URL del logo
    status: NotificationsStatus;
    setIcons: (icons: Record<string, string>) => void;
    setIcon: (appId: string, icon: string) => void;
    setStatus: (status: NotificationsStatus) => void;
}

export const useNotificationMetaStore = create<NotificationMetaState>((set) => ({
    icons: {},
    status: "starting",
    setIcons: (icons) => set((s) => ({ icons: { ...s.icons, ...icons } })),
    setIcon: (appId, icon) => set((s) => ({ icons: { ...s.icons, [appId]: icon } })),
    setStatus: (status) => set({ status }),
}));
