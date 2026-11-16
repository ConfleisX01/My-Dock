import { create } from "zustand";
import type { DockNotification } from "@/types/notification";

export const TOAST_ID = "notification-toast";

interface ToastState {
    current: DockNotification | null;
    sticky: boolean; // prioridad: no se cierra sola
    seq: number; // cambia con cada aviso, aunque sea la misma notificación repetida
    show: (notification: DockNotification, options?: { sticky?: boolean }) => void;
    hide: () => void;
}

export const useToastStore = create<ToastState>((set) => ({
    current: null,
    sticky: false,
    seq: 0,
    show: (current, options) => set((s) => ({ current, sticky: options?.sticky ?? false, seq: s.seq + 1 })),
    hide: () => set({ current: null, sticky: false }),
}));
