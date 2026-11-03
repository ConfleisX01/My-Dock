import { create } from "zustand";
import type { DockNotification } from "@/features/dock/types";

export const TOAST_ID = "notification-toast";

interface ToastState {
    current: DockNotification | null;
    seq: number; // cambia con cada aviso, aunque sea la misma notificación repetida
    show: (notification: DockNotification) => void;
    hide: () => void;
};

export const useToastStore = create<ToastState>((set) => ({
    current: null,
    seq: 0,
    show: (current) => set((s) => ({ current, seq: s.seq + 1 })),
    hide: () => set({ current: null }),
}));
